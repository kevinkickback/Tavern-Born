import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readWindowsSetupReceiver } from './windows-nsis-receiver.mjs'

const bridgeName = 'electron-bridge'
const exeName = 'Tavern-Born.exe'
const installerName = 'tauri-setup.exe'
const publisherName = 'Tavern-Born-Machine-Update.exe'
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
  const embedded = await readWindowsSetupReceiver(target, (stream) =>
    readDigest(stream, receiver.bytes),
  )
  if (embedded.bytes !== receiver.bytes || embedded.sha256 !== receiver.sha256) {
    throw new Error('The installer does not contain the exact Setup receiver.')
  }
  return installer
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

const args = process.argv.slice(2)
const unsigned = args.at(-1) === '--unsigned'
if (unsigned) args.pop()
const [bridgeArg, receiverArg, installerArg, publisherArg, ...extra] = args
if (
  process.platform !== 'win32' ||
  process.arch !== 'x64' ||
  !bridgeArg ||
  !receiverArg ||
  installerArg?.trim() === '' ||
  publisherArg?.trim() === '' ||
  (unsigned && (!installerArg || !publisherArg)) ||
  extra.length
) {
  throw new Error(
    'Pass the Windows bridge, matching receiver, optional NSIS installer and optional shared publisher.',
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
  const machine_publisher = publisherArg
    ? await stagedFile(
        await realpath(resolve(publisherArg)),
        join(stage, publisherName),
        maxInstallerBytes,
      )
    : undefined
  if (machine_publisher && (!installer || !machine_publisher.bytes)) {
    throw new Error('The shared publisher requires the paired Windows Setup payload.')
  }
  const signature = publisherArg && !unsigned ? `${publisherArg}.sig` : undefined
  let publisher_signature
  if (signature) {
    const info = await lstat(signature)
    if (!info.isFile() || !info.size || info.size > 4096) {
      throw new Error('The shared publisher requires a bounded, version-bound updater signature.')
    }
    publisher_signature = (await readFile(signature, 'utf8')).trim()
    if (!publisher_signature) throw new Error('The shared publisher signature is empty.')
  }
  const manifest = JSON.stringify(
    installer
      ? {
          version: machine_publisher ? 3 : 2,
          files,
          installer,
          machine_publisher,
          publisher_signature,
        }
      : { version: 1, files },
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
