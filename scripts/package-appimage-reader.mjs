import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, copyFile, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const source = fileURLToPath(new URL('../build/linux/appimage-migration/', import.meta.url))
const runtime = [
  'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.14.11%2B20261215-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz',
  'af8720bd1e0d71d84f3da6cbf0d8ac93fc1bc381e868f173c880a3f134bd0b19',
]
const macRuntime = [
  'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.14.11%2B20261215-aarch64-apple-darwin-install_only_stripped.tar.gz',
  '31560ea435133f1f81691492e56a84471e618ce242a835eb87e24c79c57c993c',
]
const decoder = [
  'https://codeload.github.com/cclgroupltd/ccl_chromium_reader/tar.gz/9e02ddf7492c5b98d833a40ece8b46d345be0ba6',
  '8e3bf2ba33ea884de473170757e6ce57749763228960f07fe45a74a9e5222026',
]
const snappy = [
  'https://codeload.github.com/cclgroupltd/ccl_simplesnappy/tar.gz/3d085230baa8c46cf2090ebba29bf6e8eab31087',
  '0d7558f81dff6b62d6177569fdeaaa8ed9fdeac2c3c473696f34f4dd5c3d6ca7',
]

export async function extractPinnedTar(work, name, [url, expected], destination) {
  const archive = join(work, `${name}.tar.gz`)
  await exec('curl', [
    '--proto',
    '=https',
    '--fail',
    '--location',
    '--retry',
    '3',
    '--max-time',
    '180',
    '--silent',
    '--show-error',
    '--output',
    archive,
    url,
  ])
  const hash = createHash('sha256')
  for await (const data of createReadStream(archive)) hash.update(data)
  if (hash.digest('hex') !== expected) throw new Error(`${name} archive checksum did not match.`)
  await mkdir(destination)
  await exec('tar', ['-xf', archive, '-C', destination, '--strip-components=1', '--no-same-owner'])
}

export async function stageChromiumSnapshot(work, reader) {
  const modules = {
    ccl_chromium_reader: join(work, 'chromium'),
    ccl_simplesnappy: join(work, 'snappy'),
  }
  await Promise.all([
    extractPinnedTar(work, 'chromium', decoder, modules.ccl_chromium_reader),
    extractPinnedTar(work, 'snappy', snappy, modules.ccl_simplesnappy),
  ])
  for (const [module, origin] of Object.entries(modules)) {
    await cp(join(origin, module), join(reader, module), { recursive: true })
    await copyFile(join(origin, 'LICENSE'), join(reader, `${module}-LICENSE`))
  }
  // The upstream package eagerly imports unrelated forensic parsers. Load
  // only the bundled storage modules without changing their decoder code.
  await writeFile(join(reader, 'ccl_chromium_reader', '__init__.py'), '')
  const snapshot = join(reader, 'chromium_snapshot.py')
  await copyFile(join(source, 'chromium_snapshot.py'), snapshot)
  await chmod(snapshot, 0o644)
}

export async function stageMacSnapshotReader(work, reader) {
  await mkdir(reader)
  await Promise.all([
    extractPinnedTar(work, 'python-macos', macRuntime, join(reader, 'python')),
    stageChromiumSnapshot(work, reader),
  ])
  await copyFile(join(source, 'migrate.py'), join(reader, 'migrate.py'))
  await copyFile(
    fileURLToPath(new URL('../build/macos/migration/macos_source.py', import.meta.url)),
    join(reader, 'macos_source.py'),
  )
  await exec(join(reader, 'python/bin/python3'), [
    '-I',
    '-B',
    '-c',
    'import sys; sys.path.insert(0, sys.argv[1]); import macos_source',
    reader,
  ])
}

export async function buildAppImageReader(scratch) {
  await mkdir(scratch, { recursive: true })
  const work = await mkdtemp(join(scratch, 'appimage-migration-'))
  const reader = join(work, 'reader')
  try {
    await mkdir(reader)
    await Promise.all([
      extractPinnedTar(work, 'python', runtime, join(reader, 'python')),
      stageChromiumSnapshot(work, reader),
    ])
    const migration = join(reader, 'migrate.py')
    await copyFile(join(source, 'migrate.py'), migration)
    await chmod(migration, 0o644)
    const python = join(reader, 'python/bin/python3')
    await exec(python, [
      '-I',
      '-B',
      '-c',
      'import sys; sys.path.insert(0, sys.argv[1]); import migrate',
      reader,
    ])
    return reader
  } catch (error) {
    await rm(work, { recursive: true, force: true })
    throw error
  }
}
