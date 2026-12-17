import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Arch, Platform, build as packageElectron } from 'electron-builder'
import { build as buildEntry } from 'vite'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const scratch = join(root, '.tmp')
export async function buildWindowsSnapshotReader() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('The Windows snapshot reader requires a Windows x64 build host.')
  }
  const electron = join(root, 'node_modules', 'electron')
  const { version: electronVersion } = JSON.parse(await readFile(join(electron, 'package.json')))
  const { author, version } = JSON.parse(await readFile(join(root, 'package.json')))
  await mkdir(scratch, { recursive: true })
  const work = await mkdtemp(join(scratch, 'windows-snapshot-reader-'))
  const application = join(work, 'app')

  // A CommonJS entry sets Electron's profile paths synchronously before it is ready.
  await buildEntry({
    configFile: false,
    root,
    publicDir: false,
    resolve: { alias: { '@': join(root, 'src') } },
    build: {
      outDir: application,
      emptyOutDir: true,
      target: 'node24',
      minify: false,
      lib: {
        entry: join(root, 'migration', 'windowsSnapshotReader.ts'),
        formats: ['cjs'],
        fileName: () => 'main.cjs',
      },
      rollupOptions: { external: [/^node:/, 'electron'] },
    },
  })
  await writeFile(join(application, 'snapshot.html'), '<!doctype html><meta charset="utf-8">')
  await writeFile(
    join(application, 'package.json'),
    JSON.stringify({
      name: 'tavern-born-snapshot-reader',
      description: 'Tavern Born migration snapshot reader',
      version,
      author,
      main: 'main.cjs',
      private: true,
    }),
  )

  const output = join(work, 'package')
  await packageElectron({
    projectDir: application,
    targets: Platform.WINDOWS.createTarget('dir', Arch.x64),
    publish: 'never',
    config: {
      appId: 'com.tavernborn.snapshot-reader',
      productName: 'Tavern Born Snapshot Reader',
      directories: { output },
      electronVersion,
      electronDist: join(electron, 'dist'),
      electronFuses: {
        runAsNode: false,
        enableCookieEncryption: true,
        enableNodeOptionsEnvironmentVariable: false,
        enableNodeCliInspectArguments: false,
        enableEmbeddedAsarIntegrityValidation: true,
        onlyLoadAppFromAsar: true,
      },
      npmRebuild: false,
      asar: true,
      files: ['main.cjs', 'snapshot.html'],
      win: { executableName: 'tavern-born-snapshot-reader', signExecutable: false },
    },
  })

  return join(output, 'win-unpacked')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(`Windows snapshot reader package: ${await buildWindowsSnapshotReader()}`)
}
