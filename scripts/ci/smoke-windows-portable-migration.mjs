import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { seedReleasedElectronSave } from './seed-released-electron-save.mjs'

const run = promisify(execFile)
const backupFolder = 'Tavern Born Electron Backups'
const pausedTransfer = 'Tavern Born paused the Windows save transfer'

const releases = [
  {
    version: '1.1.0',
    schemaVersion: 18,
    sha256: 'f8ac590f0b4dcbd1bacd01b7a1d5770b274b371a8088b880c249a77992a27804',
  },
  {
    version: '1.0.0',
    schemaVersion: 17,
    sha256: '543b0143c219f2e48a1b907cc296badfca2df93070d7f4313e5d3a74a3f14c98',
  },
]

async function checksum(path) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest('hex')
}

async function checkLaunch(executable, destination, name) {
  const completed = join(destination, '.electron-portable-migrated-v1')
  const child = spawn(executable, [], {
    cwd: dirname(executable),
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  const closed = once(child, 'exit')
  void closed.catch(() => {})
  let diagnostics = ''
  child.stderr.on('data', (bytes) => {
    diagnostics = (diagnostics + bytes).slice(-4096)
  })
  try {
    const deadline = Date.now() + 120_000
    while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
      if (diagnostics.includes(pausedTransfer)) {
        throw new Error(diagnostics)
      }
      if (
        await stat(completed).then(
          () => true,
          () => false,
        )
      ) {
        await run(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `
              $ErrorActionPreference = 'Stop'
              Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
              $app = Get-Process -Id ${child.pid}
              if ($app.Path -ine $env:TB_PORTABLE_TEST_EXE) { throw 'Unexpected Windows app process.' }
              $condition = [System.Windows.Automation.PropertyCondition]::new(
                [System.Windows.Automation.AutomationElement]::NameProperty, $env:TB_PORTABLE_TEST_CHARACTER
              )
              $clock = [Diagnostics.Stopwatch]::StartNew()
              do {
                $app.Refresh()
                if ($app.HasExited) { throw 'The Windows app closed before displaying the character.' }
                if ($app.MainWindowHandle -ne [IntPtr]::Zero) {
                  $window = [System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
                  $character = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
                  if ($character -and -not $character.Current.IsOffscreen) { break }
                }
                Start-Sleep -Milliseconds 300
              } while ($clock.Elapsed.TotalSeconds -lt 30)
              if (-not $character -or $character.Current.IsOffscreen) { throw 'The Windows app did not display the migrated character.' }
              $browsers = @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object {
                $_.CommandLine -and $_.CommandLine.IndexOf($env:TB_PORTABLE_TEST_PROFILE, [StringComparison]::OrdinalIgnoreCase) -ge 0
              })
              if (-not $browsers.Count) { throw 'Could not identify the WebView2 processes for the migrated profile.' }
              if (-not $app.CloseMainWindow() -or -not $app.WaitForExit(10000)) { throw 'The Windows app did not close.' }
              $clock.Restart()
              while (Get-Process -Id $browsers.ProcessId -ErrorAction SilentlyContinue | Where-Object ProcessName -eq 'msedgewebview2') {
                if ($clock.Elapsed.TotalSeconds -ge 15) { throw 'WebView2 did not exit for the migrated profile.' }
                Start-Sleep -Milliseconds 100
              }
            `,
          ],
          {
            env: {
              ...process.env,
              TB_PORTABLE_TEST_EXE: executable,
              TB_PORTABLE_TEST_CHARACTER: name,
              TB_PORTABLE_TEST_PROFILE: destination,
            },
            windowsHide: true,
            timeout: 60_000,
          },
        )
        assert.deepEqual(await closed, [0, null], diagnostics)
        return
      }
      await delay(400)
    }
    throw new Error(`The ordinary Windows launch did not finish the save transfer. ${diagnostics}`)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed.catch(() => {})
  }
}

async function probe(executable, installed = false) {
  const args = installed
    ? ['--windows-profile-migration-worker', '--probe-electron-profile']
    : ['--probe-electron-profile']
  const child = spawn(executable, args, {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const closed = once(child, 'close')
  void closed.catch(() => {})
  child.stdin.on('error', () => {})
  const frame = Buffer.from(installed ? '{"installed":true}' : '{"committed":true}')
  const header = Buffer.alloc(4)
  header.writeUInt32BE(frame.length)
  child.stdin.end(Buffer.concat([header, frame]))
  const timeout = setTimeout(() => child.kill(), 25_000)
  try {
    const parts = []
    for await (const chunk of child.stdout) parts.push(chunk)
    assert.deepEqual(await closed, [0, null])
    const digest = createHash('sha256').update(frame).digest('hex')
    const result = installed ? '(transferred)' : '([a-f0-9-]{36}) ([a-f0-9]{64}) ([a-f0-9-]{36})'
    const receipt = new RegExp(
      `^TAVERN_BORN_HANDOFF_PROBE_V1 ${digest} ${result} ([1-9][0-9]*)\\n$`,
    ).exec(Buffer.concat(parts).toString())
    assert(receipt, 'The native receiver did not reopen the committed transfer')
    const browser = receipt.at(-1)
    await run(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$wait = [Diagnostics.Stopwatch]::StartNew(); while ((Get-Process -Id ${browser} -ErrorAction SilentlyContinue).ProcessName -eq 'msedgewebview2') { if ($wait.Elapsed.TotalSeconds -ge 15) { throw 'The WebView2 process did not exit.' }; Start-Sleep -Milliseconds 100 }`,
      ],
      { windowsHide: true, timeout: 20_000 },
    )
    return receipt.slice(1, -1)
  } finally {
    clearTimeout(timeout)
  }
}

async function smokePortableMigration(
  executable,
  portable,
  release,
  { source, destination, backups },
  producerEnv,
) {
  for (const path of [source, destination, backups]) {
    await assert.rejects(lstat(path), { code: 'ENOENT' })
  }
  const character = JSON.parse(
    await readFile(new URL('../../tests/fixtures/equipment-e2e.tbc', import.meta.url), 'utf8'),
  )
  // The v1.0.0 tag has the same fixture fields at schema version 17.
  const expected = await seedReleasedElectronSave(
    portable,
    source,
    { ...character, schemaVersion: release.schemaVersion },
    producerEnv,
    undefined,
    { portableWindows: true },
  )
  const database = join(source, 'IndexedDB', 'file__0.indexeddb.leveldb')
  const current = (await readFile(join(database, 'CURRENT'), 'utf8')).trim()
  const original = await readFile(join(database, current))

  await checkLaunch(executable, destination, expected.fixture.name)
  const saved = (await readdir(backups)).filter((file) => file.startsWith('library-backup-'))
  assert.equal(saved.length, 1)
  const bytes = await readFile(join(backups, saved[0]), 'utf8')
  const backup = JSON.parse(bytes)
  assert.equal(backup.revision, expected.revision)
  assert.deepEqual(backup.payload.characters, [expected.fixture])
  assert.equal(
    backup.payload.playerState['desktop-migration-local-preferences-v1']['tb.theme.accent'],
    'rose',
  )
  const digest = createHash('sha256').update(JSON.stringify(backup.payload)).digest('hex')
  assert.equal(saved[0], `library-backup-${digest}.json`)

  // Run the normal entry twice and check the same committed library and retained backup.
  const first = await probe(executable)
  assert.deepEqual(first.slice(0, 2), [backup.payload.id, digest])
  await checkLaunch(executable, destination, expected.fixture.name)
  assert.deepEqual(await probe(executable), first)
  if (release === releases[0]) {
    // A library already migrated by the installer can lack the ZIP's completion marker.
    const marker = join(destination, '.electron-portable-migrated-v1')
    const heldMarker = join(destination, 'held-completion-for-installed-probe')
    await rename(marker, heldMarker)
    try {
      assert.deepEqual(await probe(executable, true), ['transferred'])
    } finally {
      await rename(heldMarker, marker)
    }
  }
  assert.deepEqual(
    (await readdir(backups)).filter((file) => file.startsWith('library-backup-')),
    saved,
  )
  assert.equal(await readFile(join(backups, saved[0]), 'utf8'), bytes)
  assert.deepEqual(await readFile(join(database, current)), original)
  const legacy = await seedReleasedElectronSave(
    portable,
    source,
    expected.fixture,
    producerEnv,
    undefined,
    { portableWindows: true, reopenOnly: true },
  )
  assert.deepEqual(legacy.fixture, expected.fixture)
  console.log(
    `The Windows ZIP migrated and reopened a save from released Portable v${release.version}.`,
  )
}

async function archiveProfiles(profiles, work, version, allowMissing = false) {
  const archive = join(work, `profiles-from-${version}`)
  await mkdir(archive)
  for (const [name, path] of Object.entries(profiles)) {
    const info = await lstat(path).catch((error) => {
      if (allowMissing && error.code === 'ENOENT') return null
      throw error
    })
    if (!info) continue
    assert(info.isDirectory() && !info.isSymbolicLink())
    assert.equal((await realpath(path)).toLowerCase(), path.toLowerCase())
    const deadline = Date.now() + 15_000
    while (true) {
      try {
        await rename(path, join(archive, name))
        break
      } catch (error) {
        if (!['EBUSY', 'EPERM'].includes(error.code) || Date.now() >= deadline) throw error
        await delay(200)
      }
    }
  }
  return archive
}

async function rejectRecreatedPreferences(executable, preservedProfile, profiles, work) {
  const { source, destination, backups } = profiles
  for (const path of [source, destination, backups]) {
    await assert.rejects(lstat(path), { code: 'ENOENT' })
  }
  await cp(preservedProfile, source, { recursive: true, errorOnExist: true, force: false })
  const leveldb = join(source, 'Local Storage', 'leveldb')
  const manifest = (await readFile(join(leveldb, 'CURRENT'), 'utf8')).trim()
  assert.match(manifest, /^MANIFEST-[0-9]+$/)
  const evidence = Buffer.from('damaged test preferences manifest')
  await writeFile(join(leveldb, manifest), evidence)

  const child = spawn(executable, [], {
    cwd: dirname(executable),
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  const closed = once(child, 'close')
  void closed.catch(() => {})
  let diagnostics = ''
  child.stderr.on('data', (bytes) => {
    diagnostics = (diagnostics + bytes).slice(-4096)
  })
  try {
    const deadline = Date.now() + 65_000
    while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
      if (diagnostics.includes(pausedTransfer)) break
      await delay(200)
    }
    assert.match(diagnostics, /WebView2 reset the copied Electron preferences store/)
    assert(diagnostics.includes(pausedTransfer), diagnostics)
    assert.deepEqual(
      (await readdir(backups)).filter((name) => name.startsWith('library-backup-')),
      [],
    )
    await assert.rejects(stat(join(destination, '.electron-portable-migrated-v1')), {
      code: 'ENOENT',
    })
    assert.deepEqual(await readFile(join(leveldb, manifest)), evidence)
    console.log(
      'The Windows ZIP refused a partially readable Electron save after the copied preferences store was reset.',
    )
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed.catch(() => {})
    await archiveProfiles(profiles, work, 'damaged-preferences', true)
  }
}

const [archive, ...extra] = process.argv.slice(2)
const { APPDATA, GITHUB_ACTIONS, LOCALAPPDATA, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert(
  process.platform === 'win32' &&
    GITHUB_ACTIONS === 'true' &&
    RUNNER_ENVIRONMENT === 'github-hosted',
)
assert(
  archive &&
    !extra.length &&
    [APPDATA, LOCALAPPDATA, RUNNER_TEMP].every((path) => path && isAbsolute(path)),
)
const roaming = await realpath(APPDATA)
const local = await realpath(LOCALAPPDATA)
// The released Portable self-extracts via TEMP. Use the hosted desktop package
// smoke's canonical scratch volume while leaving both Windows save paths at their defaults.
const portableTemp = await mkdtemp(join(await realpath(RUNNER_TEMP), 'tb-portable-'))
const producerEnv = { ...process.env, TEMP: portableTemp, TMP: portableTemp }
const work = await mkdtemp(join(local, 'tavern-born-portable-'))
const extracted = join(work, 'archive')
await mkdir(extracted)
await run('tar.exe', ['-xf', resolve(archive), '-C', extracted], {
  windowsHide: true,
  timeout: 60_000,
})
const profiles = {
  source: join(roaming, 'tavern-born'),
  destination: join(local, 'com.tavernborn.app'),
  backups: join(local, backupFolder),
}
const executable = join(extracted, 'Tavern-Born.exe')
let recentSource
for (const release of releases) {
  const name = `Tavern-Born-${release.version}-portable.exe`
  const portable = join(work, name)
  await run(
    'curl.exe',
    [
      '--proto',
      '=https',
      '--fail',
      '--location',
      '--retry',
      '2',
      '--max-time',
      '120',
      '--silent',
      '--show-error',
      `https://github.com/kevinkickback/Tavern-Born/releases/download/v${release.version}/${name}`,
      '--output',
      portable,
    ],
    { windowsHide: true, timeout: 245_000 },
  )
  assert.equal(await checksum(portable), release.sha256)
  console.log(`Starting released Windows Portable v${release.version} with a fresh profile.`)
  await smokePortableMigration(executable, portable, release, profiles, producerEnv)
  assert.equal(await checksum(portable), release.sha256)
  const archived = await archiveProfiles(profiles, work, release.version)
  if (release === releases[0]) recentSource = join(archived, 'source')
}
assert(recentSource, 'The published preferences fixture was not preserved.')
await rejectRecreatedPreferences(executable, recentSource, profiles, work)
