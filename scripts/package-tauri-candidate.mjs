import { execFile, spawn } from 'node:child_process'
import {
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { buildAppImageReader } from './package-appimage-reader.mjs'
import { updaterConfig } from './tauri-update-public-key.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = join(root, '.tmp')
const tauri = 'scripts/run-tauri.mjs'
const exec = promisify(execFile)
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

async function linkDebianPythonAliases(packagePath) {
  const work = await mkdtemp(join(dirname(packagePath), '.python-links-'))
  const contents = join(work, 'contents')
  const python = join(contents, 'usr/lib/tavern-born/debian-migration/python')
  const output = join(work, 'linked.deb')
  try {
    await run('dpkg-deb', ['--raw-extract', packagePath, contents])
    // Tauri copies these CPython aliases as separate files. Hard links keep
    // each executable path and its package checksum valid for dpkg and AppArmor.
    for (const [name, aliases] of [
      ['bin/python3.14', ['bin/python', 'bin/python3']],
      ['lib/libpython3.14.so.1.0', ['lib/libpython3.14.so']],
    ]) {
      const target = join(python, name)
      const targetInfo = await lstat(target)
      if (!targetInfo.isFile()) throw new Error(`Expected a packaged regular file at ${name}.`)
      const targetBytes = await readFile(target)
      for (const alias of aliases) {
        const path = join(python, alias)
        const info = await lstat(path)
        if (
          !info.isFile() ||
          info.mode !== targetInfo.mode ||
          !targetBytes.equals(await readFile(path))
        ) {
          throw new Error(`The packaged Python alias ${alias} does not match ${name}.`)
        }
        await unlink(path)
        await link(target, path)
      }
    }
    await run('dpkg-deb', ['--root-owner-group', '-Zgzip', '--build', contents, output])
    await rename(output, packagePath)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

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
  const shimDirectory = await mkdtemp(join(scratch, 'debian-relaunch-'))
  const shim = join(shimDirectory, 'electron-relaunch')
  await copyFile(join(root, 'build/debian/electron-relaunch'), shim)
  await chmod(shim, 0o755)
  const readerConfig = JSON.stringify({
    bundle: {
      createUpdaterArtifacts: false,
      linux: {
        deb: {
          files: {
            '/etc/apparmor.d/tavern-born-legacy-reader': join(
              root,
              'build/debian/apparmor-legacy-reader',
            ),
            '/opt/Tavern-Born/tavern-born': shim,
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
    // Release and rehearsal signing both consume the finished package separately.
    const packageVersion =
      version ?? JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
    const { stdout: targetDirectory } = await exec(
      process.execPath,
      [tauri, '--print-cargo-target-directory'],
      { cwd: root },
    )
    const packagePath = join(
      JSON.parse(targetDirectory),
      triple,
      'release',
      'bundle',
      'deb',
      `tavern-born_${packageVersion}_amd64.deb`,
    )
    await linkDebianPythonAliases(packagePath)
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
