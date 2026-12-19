import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { decodeUpdaterPublicKey } from './tauri-update-public-key.mjs'

const [version, source, directory, ...extra] = process.argv.slice(2)
if (
  !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version ?? '') ||
  !/^[a-f0-9]{40}$/.test(source ?? '') ||
  !directory ||
  extra.length
) {
  throw new Error('Pass a stable version, tested source SHA and verified cutover directory.')
}
const publicKey = decodeUpdaterPublicKey(process.env.TAVERN_BORN_UPDATER_PUBLIC_KEY)
const {
  TAURI_SIGNING_PRIVATE_KEY: privateKey,
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password,
  ...safeEnv
} = process.env
if (!privateKey || !password) {
  throw new Error(
    'Configure the encrypted Tauri updater key and its password in the release environment.',
  )
}

const root = resolve(directory)
const inventoryPath = join(root, 'inventory.json')
const inventory = JSON.parse(await readFile(inventoryPath, 'utf8'))
const assets = join(root, 'release-assets')
// Windows reaches the cutover via Electron's Setup feed. Installed Tauri
// builds use the Windows entry in the first successor's manifest.
const updateFiles = [
  ['appimage', `Tavern-Born-${version}-linux-x64.AppImage`],
  ['deb', `Tavern-Born-${version}-linux-x64.deb`],
]
const expectedNames = [
  ...updateFiles.map(([, name]) => name),
  `Tavern-Born-${version}-win-x64-setup.exe`,
  `Tavern-Born-${version}-win-x64-portable.zip`,
  `Tavern-Born-${version}-mac-arm64.dmg`,
  'latest.yml',
  'latest-linux.yml',
].sort()
if (
  inventory.version !== version ||
  inventory.source !== source ||
  !Array.isArray(inventory.files) ||
  JSON.stringify(inventory.files.map((file) => file?.name).sort()) !==
    JSON.stringify(expectedNames) ||
  JSON.stringify((await readdir(assets)).sort()) !== JSON.stringify(expectedNames)
) {
  throw new Error('Expected exactly the verified cutover packages and legacy update feeds.')
}
const run = promisify(execFile)
const tauri = fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url))
const writer = fileURLToPath(new URL('./write-tauri-update-manifest.mjs', import.meta.url))

async function summarize(path, name) {
  const file = await lstat(path)
  if (!file.isFile() || !file.size) throw new Error(`Invalid cutover asset ${name}.`)
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return { name, size: file.size, sha256: hash.digest('hex') }
}

for (const { name, size, sha256 } of inventory.files) {
  const summary = await summarize(join(assets, name), name)
  if (size !== summary.size || sha256 !== summary.sha256) {
    throw new Error(`The release inventory does not match ${name}.`)
  }
}

const staging = await mkdtemp(join(root, '.tauri-signing-'))
const keyPath = join(staging, 'updater.pub')
const signed = []
try {
  await writeFile(keyPath, publicKey, { flag: 'wx' })
  const options = ['--version', version, '--output', join(staging, 'tauri-updates.json')]
  for (const [option, name] of updateFiles) {
    const path = join(assets, name)
    const signature = `${path}.sig`
    await run(process.execPath, [tauri, 'signer', 'sign', '--app-version', version, path], {
      env: {
        ...safeEnv,
        TAURI_SIGNING_PRIVATE_KEY: privateKey,
        TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password,
      },
      timeout: 120_000,
    }).catch(() => {
      throw new Error(`Tauri failed to sign ${name} with the release environment key.`)
    })
    signed.push(signature)
    const rawSignature = join(staging, `${option}.minisig`)
    const encoded = (await readFile(signature, 'utf8')).trim()
    await writeFile(rawSignature, Buffer.from(encoded, 'base64'), { flag: 'wx' })
    await run('minisign', ['-Vm', path, '-p', keyPath, '-x', rawSignature], {
      env: safeEnv,
      timeout: 120_000,
    }).catch(() => {
      throw new Error(`The signature for ${name} failed verification with the embedded public key.`)
    })
    options.push(`--${option}`, path)
  }
  await run(process.execPath, [writer, ...options], { env: safeEnv, timeout: 30_000 })
  const manifest = 'tauri-updates.json'
  inventory.files.push(await summarize(join(staging, manifest), manifest))
  inventory.files.sort((a, b) => a.name.localeCompare(b.name, 'en-US'))
  const signedInventory = join(staging, 'inventory.json')
  await writeFile(signedInventory, `${JSON.stringify(inventory, null, 2)}\n`, { flag: 'wx' })
  await rename(join(staging, manifest), join(assets, manifest))
  await rename(signedInventory, inventoryPath)
  console.log('Verified the signed Linux AppImage and Debian updater artifacts.')
} finally {
  await Promise.all(signed.map((signature) => rm(signature, { force: true })))
  await rm(staging, { recursive: true, force: true })
}
