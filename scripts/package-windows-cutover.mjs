import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readWindowsNsisEntry } from './windows-nsis-receiver.mjs'

const [staged, compiler, mode, ...extra] = process.argv.slice(2)
if (
  process.platform !== 'win32' ||
  process.arch !== 'x64' ||
  !staged ||
  !compiler ||
  (mode !== undefined && mode !== '--require-shared') ||
  extra.length
) {
  throw new Error('Pass the staged Windows Setup payload directory and the pinned makensis.exe.')
}

const root = fileURLToPath(new URL('../', import.meta.url))
const source = await realpath(resolve(staged))
const makensis = await realpath(resolve(compiler))
if (!makensis.toLowerCase().endsWith('\\makensis.exe') || !(await lstat(makensis)).isFile()) {
  throw new Error('Choose the native NSIS compiler executable.')
}
const manifestPath = join(source, 'bridge-manifest.json')
const manifestInfo = await lstat(manifestPath)
if (!manifestInfo.isFile() || !manifestInfo.size || manifestInfo.size > 256 * 1024) {
  throw new Error('The staged payload manifest is missing or too large.')
}
const manifestBytes = await readFile(manifestPath)
const manifest = JSON.parse(manifestBytes)
if (
  ![2, 3].includes(manifest.version) ||
  (mode === '--require-shared' && manifest.version !== 3) ||
  (manifest.version === 3) !== Boolean(manifest.machine_publisher) ||
  (manifest.version === 3) !== Boolean(manifest.publisher_signature) ||
  !manifest.installer ||
  !Object.hasOwn(manifest.files ?? {}, 'Tavern-Born.exe')
) {
  throw new Error('The staged payload must include the paired per-user installer and bridge.')
}
const digest = createHash('sha256').update(manifestBytes).digest('hex')
const files = ['Tavern-Born.exe', 'tauri-setup.exe', 'bridge-manifest.json']
const folders = new Set()
const expected = new Map([
  ['Tavern-Born.exe', manifest.files['resources/tauri-migration/tavern-born-tauri-preview.exe']],
  ['tauri-setup.exe', manifest.installer],
  ['bridge-manifest.json', { bytes: manifestBytes.length, sha256: digest }],
])
if (manifest.version === 3) {
  const publisher = 'Tavern-Born-Machine-Update.exe'
  files.push(publisher)
  expected.set(publisher, manifest.machine_publisher)
}
const bridgePaths = new Set()
for (const name of Object.keys(manifest.files)) {
  const components = name.split('/')
  if (
    components.some(
      (component) =>
        !/^[a-z0-9_@ .-]+$/i.test(component) || component === '.' || component === '..',
    ) ||
    bridgePaths.has(name.toLowerCase())
  ) {
    throw new Error('The staged bridge contains an unexpected file name.')
  }
  bridgePaths.add(name.toLowerCase())
  files.push(`electron-bridge/${name}`)
  expected.set(`electron-bridge/${name}`, manifest.files[name])
  for (let depth = 0; depth < components.length; depth++) {
    folders.add(['electron-bridge', ...components.slice(0, depth)].join('/'))
  }
}
const commandPath = (path) => `"$Workspace\\${path.replaceAll('/', '\\')}"`
const payload = []
for (const file of files) {
  const absolute = join(source, file)
  const artifact = expected.get(file)
  const metadata = await lstat(absolute)
  if (
    !artifact ||
    !metadata.isFile() ||
    metadata.size !== artifact.bytes ||
    (await realpath(absolute)).toLowerCase() !== absolute.toLowerCase()
  )
    throw new Error('A staged input does not match the paired payload.')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(absolute)) hash.update(chunk)
  if (hash.digest('hex') !== artifact.sha256)
    throw new Error('A staged input digest does not match the paired payload.')
  const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
  payload.push(`SetOutPath ${folder ? commandPath(folder) : '"$Workspace"'}`)
  payload.push(`File "${absolute.replaceAll('$', '$$')}"`)
}
const cleanup = [
  ...files.map((path) => `Delete ${commandPath(path)}`),
  ...[...folders].sort((a, b) => b.length - a.length).map((path) => `RMDir ${commandPath(path)}`),
].join('\n')

const scratch = join(root, '.tmp')
await mkdir(scratch, { recursive: true })
const output = await mkdtemp(join(scratch, 'windows-electron-upgrade-'))
const payloadPath = join(output, 'payload.nsh')
const cleanupPath = join(output, 'cleanup.nsh')
await writeFile(payloadPath, `${payload.join('\n')}\n`, { flag: 'wx' })
await writeFile(cleanupPath, `${cleanup}\n`, { flag: 'wx' })
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Select a stable desktop release version.')
const asset = `Tavern-Born-Electron-Upgrade-${version}.exe`
const filename = join(output, asset)

await new Promise((resolve, reject) => {
  const child = spawn(
    makensis,
    [
      '/V3',
      `/DOUTPUT_FILE=${filename}`,
      `/DPAYLOAD_FILE=${payloadPath}`,
      `/DPAYLOAD_DIGEST=${digest}`,
      `/DPRODUCT_VERSION=${version}`,
      `/DCLEANUP_FILE=${cleanupPath}`,
      join(root, 'build', 'windows-electron-upgrade.nsi'),
    ],
    { stdio: 'inherit', cwd: dirname(source), windowsHide: true },
  )
  child.once('error', reject)
  child.once('exit', (code) =>
    code === 0 ? resolve() : reject(new Error(`NSIS exited with code ${code}.`)),
  )
})
if (manifest.version === 3) {
  for (const entry of [
    'bridge-manifest.json',
    'Tavern-Born.exe',
    'tauri-setup.exe',
    'Tavern-Born-Machine-Update.exe',
  ]) {
    const { bytes, sha256 } = expected.get(entry)
    const digest = await readWindowsNsisEntry(filename, `$_0_\\${entry}`, async (stream) => {
      const hash = createHash('sha256')
      let size = 0
      for await (const chunk of stream) {
        size += chunk.length
        if (size > bytes) throw new Error(`Setup embedded unexpected bytes for ${entry}.`)
        hash.update(chunk)
      }
      if (size !== bytes) throw new Error(`Setup did not embed ${entry} in full.`)
      return hash.digest('hex')
    })
    if (digest !== sha256) throw new Error(`Setup embedded the wrong ${entry}.`)
  }
}
const sha512 = createHash('sha512')
for await (const chunk of createReadStream(filename)) sha512.update(chunk)
const checksum = sha512.digest('base64')
const { size } = await lstat(filename)
await writeFile(
  join(output, 'latest.yml'),
  `version: ${version}\nfiles:\n  - url: ${asset}\n    sha512: ${checksum}\n    size: ${size}\npath: ${asset}\nsha512: ${checksum}\nreleaseDate: '${new Date().toISOString()}'\n`,
  { flag: 'wx' },
)
console.log(`Windows Electron upgrade package: ${filename}`)
