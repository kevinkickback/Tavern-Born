import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const bridgeName = 'electron-bridge'
const exeName = 'Tavern-Born.exe'
const installerName = 'tauri-setup.exe'
const receiverPath = 'resources/tauri-migration/tavern-born-tauri-preview.exe'
const rendererPath = 'resources/app.asar'
const maxEntries = 2048
const maxBytes = 768 * 1024 * 1024
const maxInstallerBytes = 256 * 1024 * 1024

async function readDigest(stream, limit) {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of stream) {
    bytes += chunk.length
    if (bytes > limit) throw new Error('The staged payload exceeds its expected size.')
    hash.update(chunk)
  }
  return { bytes, sha256: hash.digest('hex') }
}

async function stagedFile(source, target, limit) {
  await copyFile(source, target, constants.COPYFILE_EXCL)
  return readDigest(createReadStream(target), limit)
}

async function stageInstaller(source, target, receiver) {
  const path = await realpath(resolve(source))
  const info = await lstat(path)
  if (path.startsWith('\\\\') || !info.isFile() || !info.size || info.size > maxInstallerBytes) {
    throw new Error('Select a local NSIS installer within the package size limit.')
  }
  const installer = await stagedFile(path, target, maxInstallerBytes)
  const defaultExtractor = join(process.env.ProgramFiles ?? 'C:\\Program Files', '7-Zip', '7z.exe')
  const extractor = await access(defaultExtractor).then(
    () => defaultExtractor,
    () => '7z.exe',
  )
  const child = spawn(extractor, ['x', '-tNsis', '-so', '-bse0', target, exeName], {
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 60_000,
    windowsHide: true,
  })
  const completion = new Promise((resolve, reject) => {
    let launchError
    child.once('error', (error) => {
      launchError = error
    })
    child.once('close', (code) => {
      if (code === 0) resolve()
      else
        reject(launchError ?? new Error('7-Zip could not extract the native receiver from Setup.'))
    })
  })
  try {
    const [embedded] = await Promise.all([readDigest(child.stdout, receiver.bytes), completion])
    if (embedded.bytes !== receiver.bytes || embedded.sha256 !== receiver.sha256) {
      throw new Error('The installer does not contain the exact Setup receiver.')
    }
    return installer
  } catch (error) {
    child.kill()
    await completion.catch(() => undefined)
    throw error
  }
}

async function stageTree(source, target, prefix, depth, files, budget) {
  if (depth > 16) throw new Error('The Electron bridge directory has too many nested levels.')
  const names = await readdir(source)
  for (const name of names.sort()) {
    budget.entries -= 1
    if (budget.entries < 0) throw new Error('The Electron bridge directory has too many files.')
    const from = join(source, name)
    const to = join(target, name)
    const info = await lstat(from)
    const relative = `${prefix}${name}`
    if (info.isDirectory()) {
      await mkdir(to)
      await stageTree(from, to, `${relative}/`, depth + 1, files, budget)
    } else {
      if (!info.isFile()) throw new Error(`Unsupported Electron bridge entry ${relative}.`)
      budget.bytes -= info.size
      if (budget.bytes < 0) throw new Error('The Electron bridge exceeds its packaging size limit.')
      const copied = await stagedFile(from, to, info.size)
      if (copied.bytes !== info.size) throw new Error(`Electron bridge entry changed ${relative}.`)
      files[relative] = copied
    }
  }
}

const [bridgeArg, receiverArg, installerArg, ...extra] = process.argv.slice(2)
if (
  process.platform !== 'win32' ||
  process.arch !== 'x64' ||
  !bridgeArg ||
  !receiverArg ||
  installerArg?.trim() === '' ||
  extra.length
) {
  throw new Error(
    'Pass the packaged Windows bridge directory, matching receiver and optional NSIS installer.',
  )
}
const bridge = await realpath(resolve(bridgeArg))
const receiver = await realpath(resolve(receiverArg))
if (
  bridge.startsWith('\\\\') ||
  receiver.startsWith('\\\\') ||
  !(await lstat(bridge)).isDirectory() ||
  !(await lstat(receiver)).isFile()
) {
  throw new Error('Select a local packaged bridge directory and native receiver.')
}
const scratch = fileURLToPath(new URL('../.tmp/', import.meta.url))
await mkdir(scratch, { recursive: true })
const privateRoot = await realpath(scratch)
const stage = await mkdtemp(join(privateRoot, 'windows-setup-preflight-'))
try {
  const tree = join(stage, bridgeName)
  await mkdir(tree)
  const launcher = await stagedFile(receiver, join(stage, exeName), maxInstallerBytes)
  const files = Object.create(null)
  await stageTree(bridge, tree, '', 0, files, { entries: maxEntries, bytes: maxBytes })
  if (!files[exeName] || !files[rendererPath] || files[receiverPath]?.sha256 !== launcher.sha256) {
    throw new Error('The packaged bridge and its embedded receiver must match the Setup receiver.')
  }
  const installer =
    installerArg === undefined
      ? undefined
      : await stageInstaller(installerArg, join(stage, installerName), launcher)
  const manifest = JSON.stringify(
    installer ? { version: 2, files, installer } : { version: 1, files },
  )
  if (Buffer.byteLength(manifest) > 256 * 1024) {
    throw new Error('The bridge manifest exceeds its size limit.')
  }
  await writeFile(join(stage, 'bridge-manifest.json'), manifest, { flag: 'wx' })
  console.log(
    JSON.stringify({
      directory: stage,
      bridgeManifestSha256: createHash('sha256').update(manifest).digest('hex'),
    }),
  )
} catch (error) {
  const resolved = await realpath(stage).catch(() => undefined)
  if (resolved === stage && dirname(resolved) === privateRoot) {
    await rm(resolved, { recursive: true }).catch(() => undefined)
  }
  throw error
}
