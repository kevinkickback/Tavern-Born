import { spawn } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildAppImageReader } from './package-appimage-reader.mjs'
import { buildDebianReader } from './package-debian-reader.mjs'
import { updaterConfig } from './tauri-update-public-key.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = join(root, '.tmp')
const tauri = 'scripts/run-tauri.mjs'
const windowsConfig = 'src-tauri/tauri.windows-candidate.conf.json'
const windowsSetupConfig = 'src-tauri/tauri.windows-setup-candidate.conf.json'
const macConfig = 'src-tauri/tauri.macos-candidate.conf.json'
const linuxConfig = 'src-tauri/tauri.linux-candidate.conf.json'
const debianConfig = 'src-tauri/tauri.debian-candidate.conf.json'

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

const [flavor, version, ...extraArgs] = process.argv.slice(2)
const windowsFlavor = ['--zip', '--current-user-setup'].includes(flavor)
const debOnly = flavor === '--deb-only' && process.platform === 'linux'
const appImageOnly = flavor === '--appimage-only' && process.platform === 'linux'
const targets = {
  'win32-x64': 'x86_64-pc-windows-msvc',
  'darwin-arm64': 'aarch64-apple-darwin',
  'linux-x64': 'x86_64-unknown-linux-gnu',
}
const triple = targets[`${process.platform}-${process.arch}`]
if (
  extraArgs.length ||
  (version !== undefined &&
    (!(debOnly || appImageOnly) || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(version))) ||
  (flavor !== undefined &&
    !debOnly &&
    !appImageOnly &&
    (!windowsFlavor || process.platform !== 'win32')) ||
  !triple
) {
  throw new Error('Use a native Windows x64, macOS arm64 or Linux x64 host for this package.')
}

const key = process.env.TAVERN_BORN_UPDATER_PUBLIC_KEY
const updates =
  key && process.platform !== 'darwin' && flavor !== '--zip' ? ['--config', updaterConfig(key)] : []
const versionOverride = version ? ['--config', JSON.stringify({ version })] : []

// Run candidate builds sequentially in a checkout. They share Vite's output.
const build = ['build', '--target', triple]
if (process.platform === 'darwin') {
  const icons = join(scratch, 'tauri-package-icons')
  await mkdir(icons, { recursive: true })
  await runTauri('icon', 'build/icon-mac.png', '--output', icons)
  await runTauri('--unsigned-macos-candidate', ...build, '--config', macConfig, '--', '--locked')
} else if (process.platform === 'linux') {
  const browserFreeReader = await buildAppImageReader(scratch)
  const appImageConfig = debOnly
    ? []
    : [
        '--config',
        JSON.stringify({
          bundle: {
            linux: {
              appimage: {
                files: {
                  '/usr/lib/tavern-born/appimage-migration': browserFreeReader,
                },
              },
            },
          },
        }),
      ]
  await runTauri(
    ...build,
    '--config',
    linuxConfig,
    ...updates,
    ...versionOverride,
    ...appImageConfig,
    ...(debOnly ? ['--no-bundle'] : []),
    '--',
    '--locked',
  )
  if (appImageOnly) process.exit(0)
  const reader = await buildDebianReader()
  const shim = join(dirname(reader), 'electron-relaunch')
  await copyFile(join(root, 'build/debian/electron-relaunch'), shim)
  await chmod(shim, 0o755)
  const readerConfig = JSON.stringify({
    bundle: {
      linux: {
        deb: {
          files: {
            '/etc/apparmor.d/tavern-born-legacy-reader': join(
              root,
              'build/debian/apparmor-legacy-reader',
            ),
            '/opt/Tavern-Born/tavern-born': shim,
            '/usr/lib/tavern-born/legacy-reader.asar': reader,
            '/usr/lib/tavern-born/debian-migration': browserFreeReader,
          },
        },
      },
    },
  })
  // Tauri archives custom directory modes created with the bundler's umask.
  const previousUmask = process.umask(0o022)
  try {
    await runTauri(
      'bundle',
      '--target',
      triple,
      '--config',
      linuxConfig,
      '--config',
      debianConfig,
      '--config',
      readerConfig,
      ...updates,
      ...versionOverride,
    )
  } finally {
    process.umask(previousUmask)
  }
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
      ...updates,
      '--',
      '--locked',
    ],
    {
      ...process.env,
      TAVERN_BORN_MACHINE_PROFILE_MIGRATION: '1',
      CARGO_TARGET_DIR: join(scratch, 'tauri-windows-current-user-target'),
    },
  )
} else if (flavor === undefined) {
  await run(
    process.execPath,
    [
      tauri,
      ...build,
      '--config',
      windowsConfig,
      '--config',
      windowsSetupConfig,
      ...updates,
      '--',
      '--locked',
    ],
    { ...process.env, TAVERN_BORN_MACHINE_PROFILE_MIGRATION: '1' },
  )
} else {
  const target = join(scratch, 'tauri-windows-zip-target')
  await run(
    process.execPath,
    [tauri, ...build, '--config', windowsConfig, '--no-bundle', '--', '--locked'],
    {
      ...process.env,
      CARGO_TARGET_DIR: target,
      TAVERN_BORN_PORTABLE_MIGRATION: '1',
    },
  )
  await mkdir(scratch, { recursive: true })
  const output = await mkdtemp(join(scratch, 'tauri-windows-zip-'))
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const archive = join(output, `Tavern-Born-${version}-windows-x64.zip`)
  const instructions = join(output, 'Read me.txt')
  await writeFile(
    instructions,
    'Extract the ZIP and open Tavern-Born.exe. Tavern Born requires the Microsoft Edge WebView2 Runtime.\r\n' +
      'Launch under the same Windows account to back up and transfer supported Electron saves automatically.\r\n' +
      'This build stores saves in your Windows user profile, so replacing the extracted files keeps your saves.\r\n' +
      'Download future Windows ZIP updates from Tavern Born Releases.\r\n' +
      'https://github.com/kevinkickback/Tavern-Born/releases\r\n',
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
    ])
  } catch (error) {
    await unlink(archive).catch(() => undefined)
    throw error
  } finally {
    await unlink(instructions)
  }
  console.log(`Created the Windows no-install candidate at ${archive}`)
}
