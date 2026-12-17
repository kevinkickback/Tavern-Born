import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  copyFile,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  stat,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { profileSnapshotSource } from './esbuild-snapshot-source.mjs'
import { extractPinnedTar, stageMacSnapshotReader } from './package-appimage-reader.mjs'

const root = dirname(import.meta.dirname)
const run = promisify(execFile)
const appName = 'Tavern Born Installer'
const minMacOS = '13.0'
// Node 22's supported Apple Silicon archive retains the Ventura deployment
// floor of the previous installer. The project still builds with Node 24.
const runtimeVersion = '22.24.0'
const runtime = [
  `https://nodejs.org/dist/v${runtimeVersion}/node-v${runtimeVersion}-darwin-arm64.tar.gz`,
  '3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b',
]

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function bundleCoordinator(resources, digests) {
  const result = await build({
    absWorkingDir: root,
    alias: { '@': './src' },
    entryPoints: ['migration/macosInstallerCoordinator.ts'],
    outfile: join(resources, 'macos-installer.mjs'),
    platform: 'node',
    target: 'node22',
    format: 'esm',
    bundle: true,
    minifySyntax: true,
    metafile: true,
    define: {
      __TAVERN_BORN_MAC_INSTALLER_DIGESTS__: JSON.stringify(digests),
      'process.versions.electron': 'undefined',
    },
    plugins: [profileSnapshotSource],
  })
  for (const { imports, inputs } of Object.values(result.metafile.outputs)) {
    if (
      imports.some(({ path }) => !path.startsWith('node:')) ||
      Object.entries(inputs).some(
        ([path, { bytesInOutput }]) =>
          basename(path) === 'profileHandoffSnapshot.js' && bytesInOutput > 0,
      )
    ) {
      throw new Error('The macOS coordinator bundled an unexpected runtime dependency.')
    }
  }
}

async function sign(path) {
  await run('/usr/bin/codesign', ['--force', '--sign', '-', path], { timeout: 60_000 })
}

async function signPython(directory) {
  // Sign nested native code before sealing the app. The upstream archive
  // includes relative symlinks, so walk the physical files once.
  const magics = [
    0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca,
  ]
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      await signPython(path)
    } else if (entry.isFile()) {
      const file = await open(path, 'r')
      const header = Buffer.alloc(4)
      let machO
      try {
        const { bytesRead } = await file.read(header)
        machO = bytesRead === 4 && magics.includes(header.readUInt32BE())
      } finally {
        await file.close()
      }
      if (machO) await sign(path)
    }
  }
}

const [payload, rendererList, ...extra] = process.argv.slice(2)
const electronRenderers = rendererList?.split(',') ?? []
if (
  process.platform !== 'darwin' ||
  process.arch !== 'arm64' ||
  !payload ||
  extra.length ||
  !electronRenderers.length ||
  new Set(electronRenderers).size !== electronRenderers.length ||
  electronRenderers.some((hash) => !/^[a-f0-9]{64}$/.test(hash))
) {
  throw new Error(
    'Use an Apple Silicon host and supply the native app and released renderer digests.',
  )
}
const source = await realpath(resolve(payload))
if (basename(source) !== 'Tavern-Born.app' || !(await stat(source)).isDirectory()) {
  throw new Error('Choose the sealed native Tavern-Born.app bundle.')
}
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid installer version.')
const scratch = join(root, '.tmp')
await mkdir(scratch, { recursive: true })
const work = await mkdtemp(join(scratch, 'macos-upgrade-'))
const staging = join(work, 'image')
const output = join(work, 'package')
const bundle = join(staging, `${appName}.app`)
const contents = join(bundle, 'Contents')
const resources = join(contents, 'Resources')
const binaries = join(contents, 'MacOS')
const launcher = join(binaries, 'TavernBornInstaller')
const node = join(binaries, 'installer-node')
const migration = join(resources, 'tauri-migration')
const python = join(migration, 'macos-source-reader')
const archive = join(migration, 'Tavern-Born.app.zip')
const unpackedRuntime = join(work, 'node')
await Promise.all([
  mkdir(binaries, { recursive: true }),
  mkdir(migration, { recursive: true }),
  mkdir(output),
])
await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', source], { timeout: 60_000 })
await run('/usr/bin/ditto', ['-c', '-k', '--keepParent', source, archive], { timeout: 120_000 })
const { stdout } = await run('/usr/bin/plutil', [
  '-extract',
  'CFBundleIconFile',
  'raw',
  '-o',
  '-',
  join(source, 'Contents/Info.plist'),
])
const iconName = stdout.trim()
if (!/^[a-zA-Z0-9_-]+(?:\.icns)?$/.test(iconName)) throw new Error('Invalid app icon.')
const icon = iconName.endsWith('.icns') ? iconName : `${iconName}.icns`
const digests = {
  archive: await digest(archive),
  electronRenderers,
  nativeExecutable: await digest(join(source, 'Contents/MacOS/Tavern-Born')),
}
await Promise.all([
  extractPinnedTar(work, 'node-macos', runtime, unpackedRuntime),
  stageMacSnapshotReader(work, python),
  bundleCoordinator(resources, digests),
  copyFile(join(source, 'Contents/Resources', icon), join(resources, 'Installer.icns')),
  run(
    '/usr/bin/xcrun',
    [
      '--sdk',
      'macosx',
      'swiftc',
      '-target',
      `arm64-apple-macos${minMacOS}`,
      '-parse-as-library',
      '-O',
      join(root, 'build/macos/Installer.swift'),
      '-o',
      launcher,
    ],
    { timeout: 120_000 },
  ),
])
await Promise.all([
  copyFile(join(unpackedRuntime, 'bin/node'), node),
  copyFile(join(unpackedRuntime, 'LICENSE'), join(resources, 'Node-LICENSE')),
  copyFile(join(root, 'node_modules/zod/LICENSE'), join(resources, 'Zod-LICENSE')),
  copyFile(join(root, 'LICENSE'), join(resources, 'Tavern-Born-LICENSE')),
  writeFile(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>TavernBornInstaller</string>
  <key>CFBundleIconFile</key><string>Installer.icns</string>
  <key>CFBundleIdentifier</key><string>com.tavernborn.macos-installer</string>
  <key>CFBundleName</key><string>${appName}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>${minMacOS}</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`,
  ),
])
await run(node, [
  '--no-global-search-paths',
  '--no-addons',
  '--check',
  join(resources, 'macos-installer.mjs'),
])
await sign(node)
await signPython(join(python, 'python'))
await sign(bundle)
await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 60_000 })
const image = join(output, `Tavern-Born-${version}-arm64.dmg`)
await run(
  '/usr/bin/hdiutil',
  ['create', '-srcfolder', staging, '-volname', appName, '-format', 'UDZO', image],
  { timeout: 180_000 },
)
console.log(`One-time macOS upgrade candidate: ${image}`)
