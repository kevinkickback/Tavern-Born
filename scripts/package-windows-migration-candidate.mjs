import { execFile, spawn } from 'node:child_process'
import { constants, createWriteStream } from 'node:fs'
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
} from 'node:fs/promises'
import { delimiter, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { readWindowsSetupReceiver } from './windows-nsis-receiver.mjs'

const [compilerOverride, ...extra] = process.argv.slice(2)
const npm = process.env.npm_execpath
if (process.platform !== 'win32' || process.arch !== 'x64' || !npm || extra.length) {
  throw new Error('Use the native Windows x64 candidate build. Pass makensis.exe to override NSIS.')
}

const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = join(root, '.tmp')
const target = 'x86_64-pc-windows-msvc'
const receiver = join(root, 'src-tauri/target', target, 'release', 'Tavern-Born.exe')
const native = await lstat(receiver).catch(() => undefined)
if (!native?.isFile() || native.size === 0) {
  throw new Error('Build the native Windows Setup candidate before assembling its upgrade package.')
}
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const { stdout: receiverVersion } = await promisify(execFile)(
  'powershell.exe',
  [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    '[System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:TAVERN_BORN_SETUP_RECEIVER).ProductVersion',
  ],
  { env: { ...process.env, TAVERN_BORN_SETUP_RECEIVER: receiver }, windowsHide: true },
)
if (receiverVersion.trim() !== version) {
  throw new Error(`Rebuild the Windows Setup candidate with version ${version} before assembly.`)
}

function run(args, env = process.env, report) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env,
      stdio: ['ignore', report ? 'pipe' : 'inherit', 'inherit'],
      windowsHide: true,
    })
    const reported = []
    if (report) {
      const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
      lines.on('line', (line) => {
        console.log(line)
        if (line.startsWith(report)) reported.push(line)
      })
    }
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code !== 0) reject(new Error(`${args[0]} stopped with ${signal ?? `exit code ${code}`}.`))
      else if (!report) resolve(undefined)
      else if (reported.length !== 1) reject(new Error(`${args[0]} did not report one output.`))
      else resolve(reported[0])
    })
  })
}

async function findCompiler(output) {
  const paths = [
    compilerOverride,
    process.env.NSIS_PATH && join(process.env.NSIS_PATH, 'makensis.exe'),
    ...(process.env.PATH ?? '')
      .split(delimiter)
      .filter(Boolean)
      .map((path) => join(path, 'makensis.exe')),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'tauri/NSIS-3.13/makensis.exe'),
    join(output, '.tauri/NSIS-3.13/makensis.exe'),
  ].filter(Boolean)
  for (const path of compilerOverride ? paths.slice(0, 1) : paths) {
    if (
      await access(path, constants.F_OK).then(
        () => true,
        () => false,
      )
    )
      return realpath(path)
  }
  throw new Error('Could not locate the NSIS compiler used for the paired installer.')
}

await mkdir(scratch, { recursive: true })
const work = await mkdtemp(join(scratch, 'windows-migration-pair-'))
const release = join(work, target, 'release')
await mkdir(release, { recursive: true })
const packagedReceiver = join(release, 'Tavern-Born.exe')
await copyFile(receiver, packagedReceiver, constants.COPYFILE_EXCL)
const override = JSON.stringify({ bundle: { windows: { nsis: { installMode: 'currentUser' } } } })
const env = { ...process.env, CARGO_TARGET_DIR: work }
if (compilerOverride) env.NSIS_PATH = dirname(await realpath(resolve(compilerOverride)))
await run(
  [
    'scripts/run-tauri.mjs',
    'bundle',
    '--target',
    target,
    '--config',
    'src-tauri/tauri.windows-candidate.conf.json',
    '--config',
    'src-tauri/tauri.windows-setup-candidate.conf.json',
    '--config',
    override,
  ],
  env,
)

const setupDirectory = join(release, 'bundle', 'nsis')
const setups = (await readdir(setupDirectory)).filter((name) => name.endsWith('-setup.exe'))
if (setups.length !== 1 || !setups[0].startsWith(`Tavern-Born_${version}_`)) {
  throw new Error('The assembler expected one current-user Setup for this version.')
}
const compiler = await findCompiler(release)
const setup = join(setupDirectory, setups[0])
const bridgeReceiver = join(work, 'tavern-born-tauri-preview.exe')
// Tauri adds its NSIS bundle marker to the embedded executable and restores
// the build output afterward. Use the packaged bytes for both migration paths.
await readWindowsSetupReceiver(setup, (input) =>
  pipeline(
    input,
    async function* (chunks) {
      let bytes = 0
      for await (const chunk of chunks) {
        bytes += chunk.length
        if (bytes > native.size) throw new Error('Setup embedded an oversized native receiver.')
        yield chunk
      }
      if (bytes !== native.size)
        throw new Error('Setup did not embed the complete native receiver.')
    },
    createWriteStream(bridgeReceiver, { flags: 'wx' }),
  ),
)
const electron = join(root, 'node_modules/electron/dist/electron.exe')
if (!(await lstat(electron).catch(() => undefined))?.isFile()) {
  await run([npm, 'exec', '--no', '--', 'install-electron'])
}
const bridgePrefix = 'Windows bridge package: '
const bridgeReport = await run(
  [npm, 'run', 'package:windows-bridge', '--', bridgeReceiver],
  process.env,
  bridgePrefix,
)
const stageReport = await run(
  [
    'scripts/stage-windows-setup-preflight.mjs',
    bridgeReport.slice(bridgePrefix.length),
    bridgeReceiver,
    setup,
  ],
  process.env,
  '{',
)
const stage = JSON.parse(stageReport).directory
await run(['scripts/package-windows-cutover.mjs', stage, compiler])
