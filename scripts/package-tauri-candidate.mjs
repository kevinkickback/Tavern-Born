import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { cp, mkdir, mkdtemp, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = join(root, '.tmp')
const tauri = 'scripts/run-tauri.mjs'
const windowsConfig = 'src-tauri/tauri.windows-candidate.conf.json'
const windowsSetupConfig = 'src-tauri/tauri.windows-setup-candidate.conf.json'
const macConfig = 'src-tauri/tauri.macos-candidate.conf.json'
const linuxConfig = 'src-tauri/tauri.linux-candidate.conf.json'

function run(file, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: root, env, stdio: 'inherit', windowsHide: true })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`${file} stopped with ${signal ?? `exit code ${code}`}`))
    })
  })
}

const runTauri = (...args) => run(process.execPath, [tauri, ...args])

async function portableReaderManifest(directory) {
  const files = Object.create(null)
  async function addTree(path, prefix) {
    const entries = await readdir(path, { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const file = join(path, entry.name)
      const name = `${prefix}${entry.name}`
      if (entry.isDirectory()) {
        await addTree(file, `${name}/`)
      } else if (entry.isFile()) {
        const hash = createHash('sha256')
        for await (const chunk of createReadStream(file)) hash.update(chunk)
        files[name] = { bytes: (await stat(file)).size, sha256: hash.digest('hex') }
      } else {
        throw new Error('The portable migration reader contains a nonregular entry.')
      }
    }
  }
  await addTree(directory, '')
  return JSON.stringify({ version: 1, files })
}

const [flavor, ...extraArgs] = process.argv.slice(2)
const windowsFlavor = ['--zip', '--current-user-setup'].includes(flavor)
const targets = {
  'win32-x64': 'x86_64-pc-windows-msvc',
  'darwin-arm64': 'aarch64-apple-darwin',
  'linux-x64': 'x86_64-unknown-linux-gnu',
}
const triple = targets[`${process.platform}-${process.arch}`]
if (
  extraArgs.length ||
  (flavor !== undefined && (!windowsFlavor || process.platform !== 'win32')) ||
  !triple
) {
  throw new Error('Use a native Windows x64, macOS arm64 or Linux x64 host for this package.')
}

// Run candidate builds sequentially in a checkout. They share Vite's output.
const build = ['build', '--target', triple]
if (process.platform === 'darwin') {
  const icons = join(scratch, 'tauri-package-icons')
  await mkdir(icons, { recursive: true })
  await runTauri('icon', 'build/icon-mac.png', '--output', icons)
  await runTauri('--unsigned-macos-candidate', ...build, '--config', macConfig, '--', '--locked')
} else if (process.platform === 'linux') {
  await runTauri(...build, '--config', linuxConfig, '--', '--locked')
} else if (flavor === '--current-user-setup') {
  const override = JSON.stringify({ bundle: { windows: { nsis: { installMode: 'currentUser' } } } })
  await run(
    process.execPath,
    [
      tauri,
      ...build,
      '--config',
      windowsConfig,
      '--config',
      windowsSetupConfig,
      '--config',
      override,
      '--',
      '--locked',
    ],
    { ...process.env, CARGO_TARGET_DIR: join(scratch, 'tauri-windows-current-user-target') },
  )
} else if (flavor === undefined) {
  await runTauri(
    ...build,
    '--config',
    windowsConfig,
    '--config',
    windowsSetupConfig,
    '--',
    '--locked',
  )
} else {
  const target = join(scratch, 'tauri-windows-zip-target')
  const { buildWindowsSnapshotReader } = await import('./package-windows-snapshot-reader.mjs')
  const reader = await buildWindowsSnapshotReader()
  const manifest = await portableReaderManifest(reader)
  await run(
    process.execPath,
    [tauri, ...build, '--config', windowsConfig, '--no-bundle', '--', '--locked'],
    {
      ...process.env,
      CARGO_TARGET_DIR: target,
      TAVERN_BORN_PORTABLE_READER_DIGEST: createHash('sha256').update(manifest).digest('hex'),
    },
  )
  await mkdir(scratch, { recursive: true })
  const output = await mkdtemp(join(scratch, 'tauri-windows-zip-'))
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const archive = join(output, `Tavern-Born-${version}-windows-x64.zip`)
  const instructions = join(output, 'Read me.txt')
  await cp(reader, join(output, 'migration-reader'), {
    recursive: true,
    errorOnExist: true,
    force: false,
  })
  await writeFile(join(output, 'migration-reader.json'), manifest, { flag: 'wx' })
  await writeFile(
    instructions,
    'Extract the ZIP and open Tavern-Born.exe. Tavern Born requires the Microsoft Edge WebView2 Runtime.\r\n' +
      'Keep the migration-reader folder and migration-reader.json beside the app for automatic backup and transfer of Electron saves.\r\n' +
      'This build stores saves in your Windows user profile, so replacing the extracted files keeps your saves.\r\n' +
      'This package is a migration candidate for testing.\r\n',
  )
  try {
    await run('tar.exe', [
      '-a',
      '-cf',
      archive,
      '-C',
      join(target, triple, 'release'),
      'Tavern-Born.exe',
      '-C',
      root,
      'LICENSE',
      '-C',
      output,
      'Read me.txt',
      'migration-reader.json',
      'migration-reader',
    ])
  } catch (error) {
    await unlink(archive).catch(() => undefined)
    throw error
  } finally {
    await unlink(instructions)
  }
  console.log(`Created the Windows no-install candidate at ${archive}`)
}
