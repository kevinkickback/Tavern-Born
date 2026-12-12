import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const bridgeName = 'electron-bridge'
const exeName = 'Tavern-Born.exe'
const receiverPath = 'resources/tauri-migration/tavern-born-tauri-preview.exe'
const rendererPath = 'resources/app.asar'
const maxEntries = 2048
const maxBytes = 768 * 1024 * 1024

async function stagedFile(source, target) {
  await copyFile(source, target, constants.COPYFILE_EXCL)
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of createReadStream(target)) {
    bytes += chunk.length
    hash.update(chunk)
  }
  return { bytes, sha256: hash.digest('hex') }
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
      const copied = await stagedFile(from, to)
      if (copied.bytes !== info.size) throw new Error(`Electron bridge entry changed ${relative}.`)
      files[relative] = copied
    }
  }
}

const [bridgeArg, receiverArg, ...extra] = process.argv.slice(2)
if (
  process.platform !== 'win32' ||
  process.arch !== 'x64' ||
  !bridgeArg ||
  !receiverArg ||
  extra.length
) {
  throw new Error('Pass the packaged Windows bridge directory and the matching native receiver.')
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
  const launcher = await stagedFile(receiver, join(stage, exeName))
  const files = Object.create(null)
  await stageTree(bridge, tree, '', 0, files, { entries: maxEntries, bytes: maxBytes })
  if (!files[exeName] || !files[rendererPath] || files[receiverPath]?.sha256 !== launcher.sha256) {
    throw new Error('The packaged bridge and its embedded receiver must match the Setup receiver.')
  }
  const manifest = JSON.stringify({ version: 1, files })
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
