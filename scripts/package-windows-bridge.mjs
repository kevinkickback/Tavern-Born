import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Arch, build, Platform } from 'electron-builder'
import { checkBundleBudget } from './check-bundle-budget.mjs'
import { stageMacSnapshotReader } from './package-appimage-reader.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const npm = process.env.npm_execpath
const [argument, payloadPath, legacyRendererDigests, ...extra] = process.argv.slice(2)
const appImageUpgrade = argument === '--linux-appimage-upgrade'
const macUpgrade = argument === '--macos-upgrade'
const sourceOnly = argument === '--source-only' || appImageUpgrade || macUpgrade
const platform = {
  'win32-x64': Platform.WINDOWS,
  'darwin-arm64': Platform.MAC,
  'linux-x64': Platform.LINUX,
}[`${process.platform}-${process.arch}`]
const supported =
  (macUpgrade &&
    platform === Platform.MAC &&
    payloadPath &&
    /^(?:[a-f0-9]{64},)*[a-f0-9]{64}$/.test(legacyRendererDigests ?? '')) ||
  (!legacyRendererDigests &&
    ((appImageUpgrade && platform === Platform.LINUX && payloadPath) ||
      (argument === '--source-only' &&
        !payloadPath &&
        (platform === Platform.MAC || platform === Platform.LINUX)) ||
      (!sourceOnly && platform === Platform.WINDOWS && !payloadPath)))
if (!argument || extra.length || !npm || !supported) {
  throw new Error(
    'Select a Windows bridge receiver, a legacy source bridge, a Linux upgrade AppImage or a macOS upgrade bundle and released renderer digest.',
  )
}

const receiverName = 'tavern-born-tauri-preview.exe'
const scratch = join(root, '.tmp')
await mkdir(scratch, { recursive: true })
const work = await mkdtemp(
  join(
    scratch,
    appImageUpgrade
      ? 'appimage-upgrade-'
      : macUpgrade
        ? 'macos-upgrade-'
        : sourceOnly
          ? 'electron-source-bridge-'
          : 'windows-bridge-',
  ),
)
const receiver = join(work, receiverName)
const nativeImage = join(work, 'Tavern-Born.AppImage')
const nativeMacArchive = join(work, 'Tavern-Born.app.zip')
const macSourceReader = join(work, 'macos-source-reader')
const compiled = join(work, 'build-output')

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function runNpm(args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npm, ...args], { cwd: root, env, stdio: 'inherit' })
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`npm ${args.join(' ')} exited with code ${code}.`))
    })
  })
}

let sha256
let imageSha256
let macArchiveSha256
let macExecutableSha256
if (sourceOnly) {
  if (appImageUpgrade) {
    const source = await realpath(resolve(payloadPath))
    if (!source.endsWith('.AppImage') || !(await stat(source)).isFile()) {
      throw new Error('Choose the packaged native Tauri AppImage.')
    }
    await copyFile(source, nativeImage)
    await chmod(nativeImage, 0o755)
    imageSha256 = await digest(nativeImage)
  } else if (macUpgrade) {
    const source = await realpath(resolve(payloadPath))
    if (!source.endsWith('/Tavern-Born.app') || !(await stat(source)).isDirectory()) {
      throw new Error('Choose the signed native Tavern-Born.app bundle.')
    }
    const run = promisify(execFile)
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', source], { timeout: 60_000 })
    await run('/usr/bin/ditto', ['-c', '-k', '--keepParent', source, nativeMacArchive], {
      timeout: 120_000,
    })
    macArchiveSha256 = await digest(nativeMacArchive)
    macExecutableSha256 = await digest(join(source, 'Contents/MacOS/Tavern-Born'))
    await stageMacSnapshotReader(work, macSourceReader)
  }
  // Electron fetches its version-pinned runtime separately from npm ci.
  await runNpm(['exec', '--no', '--', 'install-electron'])
} else {
  const source = await realpath(resolve(argument))
  if (
    source.startsWith('\\') ||
    !source.toLowerCase().endsWith(`\\${receiverName}`) ||
    !(await stat(source)).isFile()
  ) {
    throw new Error(`Select the Windows receiver named ${receiverName}.`)
  }
  await copyFile(source, receiver)
  sha256 = await digest(receiver)
}
await runNpm(['run', 'build'], {
  ...process.env,
  TAVERN_BORN_BUILD_BRIDGE_SHA256: sha256,
  TAVERN_BORN_BUILD_LINUX_APPIMAGE_SHA256: imageSha256,
  TAVERN_BORN_BUILD_MAC_INSTALLER_ARCHIVE_SHA256: macArchiveSha256,
  TAVERN_BORN_BUILD_MAC_INSTALLER_ELECTRON_SHA256: macUpgrade ? legacyRendererDigests : undefined,
  TAVERN_BORN_BUILD_MAC_INSTALLER_NATIVE_SHA256: macExecutableSha256,
  TAVERN_BORN_BUILD_PROFILE_CAPTURE: sourceOnly && !macUpgrade ? '1' : undefined,
  TAVERN_BORN_ELECTRON_BRIDGE_OUTPUT: compiled,
})
await checkBundleBudget(join(compiled, 'dist'), {
  resourceDirectory: join(root, 'resources/srd'),
  requireBundledSrd: true,
  windowsBridge: !sourceOnly,
})
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const output = join(work, 'package')
const installerName = 'Tavern Born Installer'
await build({
  projectDir: root,
  targets: platform.createTarget(
    appImageUpgrade ? 'AppImage' : macUpgrade ? 'dmg' : 'dir',
    process.arch === 'arm64' ? Arch.arm64 : Arch.x64,
  ),
  publish: 'never',
  config: {
    ...manifest.build,
    electronDist: join(root, 'node_modules', 'electron', 'dist'),
    ...(platform === Platform.MAC && { mac: { ...manifest.build.mac, identity: '-' } }),
    ...(appImageUpgrade && {
      appImage: { artifactName: `Tavern-Born-Electron-Upgrade-${manifest.version}.AppImage` },
      toolsets: { ...manifest.build.toolsets, appimage: '1.0.3' },
      publish: null,
    }),
    ...(macUpgrade && {
      appId: 'com.tavernborn.macos-installer',
      productName: installerName,
      dmg: {
        artifactName: `Tavern-Born-${manifest.version}-arm64.dmg`,
        contents: [{ x: 220, y: 145, type: 'file' }],
        writeUpdateInfo: false,
      },
      publish: null,
    }),
    directories: { ...manifest.build.directories, output },
    files: ['dist', 'dist-electron'].map((name) => ({ from: join(compiled, name), to: name })),
    // Electron Builder merges these with the shared resources from package.json.
    extraResources: [
      ...(appImageUpgrade
        ? [{ from: nativeImage, to: 'tauri-migration/Tavern-Born.AppImage' }]
        : macUpgrade
          ? [
              { from: nativeMacArchive, to: 'tauri-migration/Tavern-Born.app.zip' },
              { from: macSourceReader, to: 'tauri-migration/macos-source-reader' },
            ]
          : sourceOnly
            ? []
            : [{ from: receiver, to: `tauri-migration/${receiverName}` }]),
    ],
  },
})

if (macUpgrade) {
  const packaged = join(output, `mac-arm64/${installerName}.app`)
  const archive = join(packaged, 'Contents/Resources/tauri-migration/Tavern-Born.app.zip')
  if ((await digest(archive)) !== macArchiveSha256) {
    throw new Error('The packaged native macOS app did not match the embedded upgrade digest.')
  }
  await promisify(execFile)('/usr/bin/codesign', ['--verify', '--deep', '--strict', packaged], {
    timeout: 60_000,
  })
  console.log(`One-time macOS upgrade candidate: ${output}`)
} else if (appImageUpgrade) {
  const packaged = join(
    output,
    'linux-unpacked',
    'resources',
    'tauri-migration',
    'Tavern-Born.AppImage',
  )
  if ((await digest(packaged)) !== imageSha256) {
    throw new Error('The packaged native AppImage did not match the embedded upgrade digest.')
  }
  console.log(`One-time AppImage upgrade package: ${output}`)
} else if (sourceOnly) {
  const packaged = join(
    output,
    platform === Platform.MAC ? 'mac-arm64/Tavern-Born.app' : 'linux-unpacked',
  )
  if (!(await stat(packaged)).isDirectory())
    throw new Error('The Electron source package is missing.')
  console.log(`Electron source bridge package: ${packaged}`)
} else {
  const packaged = join(output, 'win-unpacked')
  if ((await digest(join(packaged, 'resources', 'tauri-migration', receiverName))) !== sha256) {
    throw new Error('The packaged receiver did not match the embedded bridge digest.')
  }
  console.log(`Windows bridge package: ${packaged}`)
}
