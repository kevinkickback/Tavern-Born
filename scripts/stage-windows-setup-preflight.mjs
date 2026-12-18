import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  readWindowsSetupReceiver,
  requireReceiverlessWindowsSetup,
} from './windows-nsis-receiver.mjs'

const exeName = 'Tavern-Born.exe'
const installerName = 'tauri-setup.exe'
const publisherName = 'Tavern-Born-Machine-Update.exe'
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

async function localInstaller(source) {
  const path = await realpath(resolve(source))
  const info = await lstat(path)
  if (path.startsWith('\\\\') || !info.isFile() || !info.size || info.size > maxInstallerBytes) {
    throw new Error('Select a local NSIS installer within the package size limit.')
  }
  return path
}

async function stageInstaller(source, target, receiver, stock) {
  const installer = await stagedFile(await localInstaller(source), target, maxInstallerBytes)
  // The stock output proves which receiver Tauri originally embedded.
  const reference = stock ? await localInstaller(stock) : target
  const embedded = await readWindowsSetupReceiver(reference, (stream) =>
    readDigest(stream, receiver.bytes),
  )
  if (embedded.bytes !== receiver.bytes || embedded.sha256 !== receiver.sha256) {
    throw new Error('The installer does not contain the exact Setup receiver.')
  }
  if (stock) await requireReceiverlessWindowsSetup(target, reference)
  return installer
}

const args = process.argv.slice(2)
const externalReceiver = args[0] === '--stock-installer'
const stockInstaller = externalReceiver ? args.splice(0, 2)[1] : undefined
const unsigned = args.at(-1) === '--unsigned'
if (unsigned) args.pop()
const [receiverArg, installerArg, publisherArg, ...extra] = args
if (
  process.platform !== 'win32' ||
  process.arch !== 'x64' ||
  !receiverArg ||
  !installerArg ||
  (externalReceiver && !stockInstaller) ||
  publisherArg?.trim() === '' ||
  (unsigned && (!installerArg || !publisherArg)) ||
  extra.length
) {
  throw new Error(
    'Pass the native Windows receiver, paired NSIS installer and optional signed shared publisher.',
  )
}
const receiver = await realpath(resolve(receiverArg))
if (receiver.startsWith('\\\\') || !(await lstat(receiver)).isFile()) {
  throw new Error('Select a local native Setup receiver.')
}
const scratch = fileURLToPath(new URL('../.tmp/', import.meta.url))
await mkdir(scratch, { recursive: true })
const privateRoot = await realpath(scratch)
const stage = await mkdtemp(join(privateRoot, 'windows-setup-preflight-'))
try {
  const launcher = await stagedFile(receiver, join(stage, exeName), maxInstallerBytes)
  const installer = await stageInstaller(
    installerArg,
    join(stage, installerName),
    launcher,
    stockInstaller,
  )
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
  const manifest = JSON.stringify({
    version: machine_publisher ? 5 : 4,
    receiver: launcher,
    installer,
    machine_publisher,
    publisher_signature,
  })
  if (Buffer.byteLength(manifest) > 256 * 1024) {
    throw new Error('The native payload manifest exceeds its size limit.')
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
