import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  writeFile,
} from 'node:fs/promises'
import { delimiter, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import {
  listWindowsNsisEntries,
  readWindowsNsisEntry,
  readWindowsSetupReceiver,
} from './windows-nsis-receiver.mjs'

const args = process.argv.slice(2)
const unsigned = args.at(-1) === '--shared-unsigned'
const includeShared = unsigned || args.at(-1) === '--shared-preview'
const [compilerOverride, ...extra] = includeShared ? args.slice(0, -1) : args
if (
  process.platform !== 'win32' ||
  process.arch !== 'x64' ||
  extra.length ||
  compilerOverride?.startsWith('--')
) {
  throw new Error('Use the native Windows x64 candidate build. Pass makensis.exe to override NSIS.')
}
const source = process.env.CUTOVER_SOURCE
if (unsigned && (!compilerOverride || !/^[a-f0-9]{40}$/.test(source ?? ''))) {
  throw new Error(
    'Unsigned release assembly requires the pinned NSIS compiler and release source SHA.',
  )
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
const publisher = includeShared ? await buildSharedPublisher() : undefined

async function sha256(stream) {
  const digest = createHash('sha256')
  for await (const chunk of stream) digest.update(chunk)
  return digest.digest('hex')
}

async function buildThinMachineInstaller(output, stockInstaller) {
  const directory = join(output, 'nsis', 'x64')
  const thinName = 'shared-setup-thin.exe'
  const scriptName = 'shared-setup-thin.nsi'
  const generated = await readFile(join(directory, 'installer.nsi'), 'utf8')
  const mainFile = `  File "\${MAINBINARYSRCPATH}"`
  const outFile = '!define OUTFILE "nsis-output.exe"'
  if (generated.split(mainFile).length !== 2 || generated.split(outFile).length !== 2) {
    throw new Error('The Tauri NSIS template changed. Recheck the shared installer copy step.')
  }
  // Use the exact app already pinned by the publisher. This instruction stays
  // before Tauri writes the uninstaller, install registration, or shortcuts.
  const copyReceiver = [
    '  Push $0',
    '  StrCpy $0 0',
    `  System::Call 'kernel32::CopyFileW(w "$EXEDIR\\shared-receiver.exe", w "$INSTDIR\\\${MAINBINARYNAME}.exe", i 0) i .r0'`,
    `  \${If} $0 == 0`,
    '    Pop $0',
    '    SetErrorLevel 2',
    '    Abort',
    `  \${EndIf}`,
    '  Pop $0',
  ].join('\n')
  await writeFile(
    join(directory, scriptName),
    generated
      .replace(outFile, `!define OUTFILE "${thinName}"`)
      .replace(mainFile, () => copyReceiver),
    { flag: 'wx' },
  )
  await promisify(execFile)(compiler, ['/V2', '/INPUTCHARSET', 'UTF8', scriptName], {
    cwd: directory,
    timeout: 60_000,
    windowsHide: true,
  })
  const thinInstaller = join(directory, thinName)
  const [stockEntries, thinEntries] = await Promise.all(
    [stockInstaller, thinInstaller].map(listWindowsNsisEntries),
  )
  const expected = stockEntries.filter((name) => name !== 'Tavern-Born.exe').sort()
  if (
    expected.length !== stockEntries.length - 1 ||
    thinEntries.sort().join('\n') !== expected.join('\n')
  ) {
    throw new Error('The thin shared installer must omit only the native receiver.')
  }
  return thinInstaller
}

async function buildSharedPublisher() {
  const publicKey = process.env.TAVERN_BORN_UPDATER_PUBLIC_KEY?.trim()
  if (!publicKey || !(await readFile(bridgeReceiver)).includes(Buffer.from(publicKey))) {
    throw new Error('The Windows receiver must embed the key that authorizes the shared publisher.')
  }
  const shared = join(work, 'shared')
  const output = join(shared, target, 'release')
  await mkdir(output, { recursive: true })
  await copyFile(receiver, join(output, 'Tavern-Born.exe'), constants.COPYFILE_EXCL)
  const configs = [
    '--config',
    'src-tauri/tauri.windows-candidate.conf.json',
    '--config',
    'src-tauri/tauri.windows-setup-candidate.conf.json',
  ]
  // This internal installer runs under alternate UAC credentials, where an
  // initiating user's WebView2 registration is not visible. No network
  // bootstrapper belongs in the elevated file-publication step.
  const machineConfig = JSON.stringify({
    bundle: {
      windows: { nsis: { installMode: 'perMachine' }, webviewInstallMode: { type: 'skip' } },
    },
  })
  await run(
    ['scripts/run-tauri.mjs', 'bundle', '--target', target, ...configs, '--config', machineConfig],
    {
      ...env,
      CARGO_TARGET_DIR: shared,
    },
  )
  const directory = join(output, 'bundle', 'nsis')
  const candidates = (await readdir(directory)).filter((name) => name.endsWith('-setup.exe'))
  if (candidates.length !== 1 || !candidates[0].startsWith(`Tavern-Born_${version}_`)) {
    throw new Error('Expected one shared Windows installer for the current version.')
  }
  const installer = join(directory, candidates[0])
  const expectedDigest = await sha256(createReadStream(bridgeReceiver))
  if ((await readWindowsSetupReceiver(installer, sha256)) !== expectedDigest) {
    throw new Error('The shared and per-user installers must contain the exact same receiver.')
  }
  const thinInstaller = await buildThinMachineInstaller(output, installer)
  // Shared successors replace the two installed files without running the
  // stock installer, which would overwrite the protected cutover registration.
  const uninstaller = join(shared, 'uninstall.exe')
  await readWindowsNsisEntry(thinInstaller, 'uninstall.exe', (input) =>
    pipeline(input, createWriteStream(uninstaller, { flags: 'wx' })),
  )

  // The publisher is another build of the same crate. Keep its build directory
  // separate so a cancelled job cannot replace the ordinary Setup receiver.
  const publisherTarget = join(root, '.tmp', 'windows-machine-publisher-target')
  const publisher = join(work, 'Tavern-Born-Machine-Update.exe')
  await run(
    [
      'scripts/run-tauri.mjs',
      'build',
      '--target',
      target,
      ...configs,
      '--no-bundle',
      '--',
      '--locked',
    ],
    {
      ...env,
      CARGO_TARGET_DIR: publisherTarget,
      TAVERN_BORN_MACHINE_PUBLISHER_SETUP: thinInstaller,
      TAVERN_BORN_MACHINE_PUBLISHER_RECEIVER_SHA256: expectedDigest,
      TAVERN_BORN_MACHINE_PUBLISHER_UNINSTALLER: uninstaller,
    },
  )
  await copyFile(
    join(publisherTarget, target, 'release', 'Tavern-Born.exe'),
    publisher,
    constants.COPYFILE_EXCL,
  )
  if (!unsigned) {
    await run(['scripts/run-tauri.mjs', 'signer', 'sign', '--app-version', version, publisher])
  }
  return publisher
}

const stageReport = await run(
  [
    'scripts/stage-windows-setup-preflight.mjs',
    bridgeReceiver,
    setup,
    ...(publisher ? [publisher] : []),
    ...(unsigned ? ['--unsigned'] : []),
  ],
  process.env,
  '{',
)
const { directory: stage, bridgeManifestSha256 } = JSON.parse(stageReport)
if (unsigned) {
  await writeFile(
    join(stage, 'release-source.json'),
    JSON.stringify({ source, version, bridgeManifestSha256 }),
    { flag: 'wx' },
  )
  const destination = join(scratch, 'windows-shared-release')
  await rename(stage, destination)
  console.log(`Staged the unsigned shared Windows update for ${source}.`)
} else {
  await run(['scripts/package-windows-cutover.mjs', stage, compiler])
}
