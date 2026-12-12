import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Arch, build, Platform } from 'electron-builder'
import { checkBundleBudget } from './check-bundle-budget.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const npm = process.env.npm_execpath
const [argument, ...extra] = process.argv.slice(2)
const sourceOnly = argument === '--source-only'
const platform = {
  'win32-x64': Platform.WINDOWS,
  'darwin-arm64': Platform.MAC,
  'linux-x64': Platform.LINUX,
}[`${process.platform}-${process.arch}`]
const supported = sourceOnly
  ? platform === Platform.MAC || platform === Platform.LINUX
  : platform === Platform.WINDOWS
if (!argument || extra.length || !npm || !supported) {
  throw new Error(
    'Package the Windows bridge with its receiver, or the source bridge on macOS arm64 or Linux x64.',
  )
}

const receiverName = 'tavern-born-tauri-preview.exe'
const scratch = join(root, '.tmp')
await mkdir(scratch, { recursive: true })
const work = await mkdtemp(
  join(scratch, sourceOnly ? 'electron-source-bridge-' : 'windows-bridge-'),
)
const receiver = join(work, receiverName)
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
if (sourceOnly) {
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
  TAVERN_BORN_BUILD_PROFILE_CAPTURE: sourceOnly ? '1' : undefined,
  TAVERN_BORN_ELECTRON_BRIDGE_OUTPUT: compiled,
})
await checkBundleBudget(join(compiled, 'dist'), {
  resourceDirectory: join(root, 'resources/srd'),
  requireBundledSrd: true,
  windowsBridge: !sourceOnly,
})
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const output = join(work, 'package')
await build({
  projectDir: root,
  targets: platform.createTarget('dir', process.arch === 'arm64' ? Arch.arm64 : Arch.x64),
  publish: 'never',
  config: {
    ...manifest.build,
    electronDist: join(root, 'node_modules', 'electron', 'dist'),
    ...(platform === Platform.MAC && { mac: { ...manifest.build.mac, identity: '-' } }),
    directories: { ...manifest.build.directories, output },
    files: ['dist', 'dist-electron'].map((name) => ({ from: join(compiled, name), to: name })),
    extraResources: [
      ...manifest.build.extraResources,
      ...(sourceOnly ? [] : [{ from: receiver, to: `tauri-migration/${receiverName}` }]),
    ],
  },
})

if (sourceOnly) {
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
