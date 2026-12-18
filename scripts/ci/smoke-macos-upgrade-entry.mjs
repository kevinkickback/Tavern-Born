import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { profileSnapshotSource } from '../esbuild-snapshot-source.mjs'
import { stageChromiumSnapshot } from '../package-appimage-reader.mjs'
import { seedReleasedElectronSave } from './seed-released-electron-save.mjs'

const [installer, receiver, released, firstRelease, ...extra] = process.argv.slice(2)
const sourceRoot = fileURLToPath(new URL('../../', import.meta.url))
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert.equal(process.platform, 'darwin')
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted')
assert(installer && receiver && released && firstRelease && !extra.length && RUNNER_TEMP)
const run = promisify(execFile)
const home = await realpath(homedir())
const scratch = await mkdtemp(join(await realpath(RUNNER_TEMP), 'tavern-born-installer-entry-'))
const config = join(home, 'Library', 'Application Support')
const profile = join(config, 'tavern-born')
const applications = join(home, 'Applications')
const personal = join(applications, 'Tavern-Born.app')
const shared = '/Applications/Tavern-Born.app'
const installerBundle = dirname(dirname(dirname(installer)))
const binary = 'Contents/MacOS/Tavern-Born'
const renderer = 'Contents/Resources/app.asar'
const getInode = async (path) => (await lstat(path, { bigint: true })).ino.toString()

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

// This test owns these exact paths only on GitHub's disposable macOS runner.
async function archiveNativeData(label) {
  for (const folder of ['Application Support', 'WebKit']) {
    const prior = join(home, 'Library', folder, 'com.tavernborn.app')
    const stat = await lstat(prior).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (stat) {
      assert(stat.isDirectory() && stat.uid === process.getuid())
      assert.equal(await realpath(prior), prior)
      await rename(prior, join(scratch, `${label}-${folder}`))
    }
  }
}

async function install(expectSource = false) {
  const child = spawn(await realpath(installer), [], { stdio: ['ignore', 'pipe', 'inherit'] })
  const marker = 'Browser-free macOS source retained for native transfer.'
  let observedSource = false
  let tail = ''
  child.stdout.setEncoding('utf8').on('data', (text) => {
    process.stdout.write(text)
    const output = tail + text
    observedSource ||= output.includes(marker)
    tail = output.slice(-(marker.length - 1))
  })
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => child.kill('SIGKILL'), 180_000)
    child.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('close', (code, signal) => {
      clearTimeout(timeout)
      if (code === 0) resolve()
      else reject(new Error(`The macOS migration installer exited with ${signal ?? code}.`))
    })
  })
  assert.equal(
    observedSource,
    expectSource,
    'The installer must use the browser-free source only for pending transfers.',
  )
}

async function installedProcesses(installed) {
  const result = await run('/usr/sbin/lsof', ['-a', '-d', 'txt', '-t', join(installed, binary)], {
    timeout: 10_000,
  }).catch((error) => {
    if (error.code !== 1) throw error
  })
  return (result?.stdout ?? '')
    .split('\n')
    .filter((line) => /^\d+$/.test(line))
    .map(Number)
}

async function verifyAndClose(installed) {
  assert.equal(await digest(join(installed, binary)), await digest(receiver))
  let pids = []
  for (let attempt = 0; attempt < 30 && !pids.length; attempt += 1) {
    pids = await installedProcesses(installed)
    if (!pids.length) await delay(500)
  }
  assert.equal(
    pids.length,
    1,
    'LaunchServices did not start the verified app at its installed path.',
  )
  process.kill(pids[0], 'SIGTERM')
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (!(await installedProcesses(installed)).length) return
    await delay(500)
  }
  assert.fail('The installed app did not quit.')
}

async function seed(bundle, schemaVersion, beforeQuit) {
  await mkdir(profile, { mode: 0o700 })
  const original = JSON.parse(
    await readFile(new URL('../../tests/fixtures/equipment-e2e.tbc', import.meta.url), 'utf8'),
  )
  return seedReleasedElectronSave(
    join(bundle, binary),
    profile,
    { ...original, name: 'Éowyn / 雪', schemaVersion },
    process.env,
    undefined,
    { offline: true, macQuit: bundle === shared, beforeQuit },
  )
}

function backupBytes() {
  return readFile(join(profile, 'tauri-migration', 'library-backup.json'), 'utf8')
}

async function verifyBackup(fixture) {
  const backup = await backupBytes()
  assert.deepEqual(JSON.parse(backup).payload.characters, [fixture])
  return backup
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function verifyColdSave(installed, backup) {
  const { payload } = JSON.parse(backup)
  async function receive(flag, request) {
    const child = spawn(join(installed, binary), [flag], { stdio: ['pipe', 'pipe', 'inherit'] })
    const closed = new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    })
    const timeout = setTimeout(() => child.kill('SIGKILL'), 90_000)
    try {
      const output = []
      const bytes = Buffer.from(request)
      const length = Buffer.alloc(4)
      length.writeUInt32BE(bytes.length)
      child.stdin.end(Buffer.concat([length, bytes]))
      for await (const chunk of child.stdout) output.push(chunk)
      assert.equal(await closed, 0)
      return Buffer.concat(output).toString('utf8')
    } finally {
      clearTimeout(timeout)
    }
  }
  const probe = '{"committed":true}'
  const expectedDigest = hash(JSON.stringify(payload))
  const prefix = `TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${hash(probe)} ${payload.id} ${expectedDigest} `
  const observed = await receive('--probe-electron-profile', probe)
  assert(observed.startsWith(prefix) && observed.endsWith('\n'))
  const revision = observed.slice(prefix.length, -1)
  assert.match(revision, /^[0-9a-f-]{36}$/)
}

await archiveNativeData('previous-rehearsal')
await mkdir(applications, { recursive: true, mode: 0o700 })
assert.equal(await realpath(applications), applications)
await assert.rejects(lstat(personal), { code: 'ENOENT' })
await assert.rejects(lstat(shared), { code: 'ENOENT' })
await assert.rejects(lstat(profile), { code: 'ENOENT' })

const blocked = join(applications, `.tavern-born-upgrade-${randomUUID()}`)
const blockedApp = join(blocked, 'Tavern-Born.app')
await mkdir(blocked, { mode: 0o700 })
await mkdir(personal)
const blockedDestination = await getInode(personal)
await run('/usr/bin/ditto', [dirname(dirname(dirname(receiver))), blockedApp], { timeout: 120_000 })
await assert.rejects(run(join(blockedApp, binary), ['--place-macos-bundle'], { timeout: 30_000 }), {
  code: 1,
})
assert.equal(await getInode(personal), blockedDestination)
assert.equal(await digest(join(blockedApp, binary)), await digest(receiver))
const stagedReceiver = join(blockedApp, binary)
assert.equal(
  (await run(stagedReceiver, ['--check-macos-upgrade-launch'], { timeout: 30_000 })).stdout,
  'TAVERN_BORN_MAC_LAUNCH_OK\n',
)
await run(stagedReceiver, [], { timeout: 30_000 })
for (const folder of ['Application Support', 'WebKit']) {
  await assert.rejects(lstat(join(home, 'Library', folder, 'com.tavernborn.app')), {
    code: 'ENOENT',
  })
}
await rename(personal, join(scratch, 'occupied-app-directory'))
await rename(blocked, join(scratch, 'blocked-stage'))

// Fresh launch exercises exclusive placement without creating legacy state.
await install()
await verifyAndClose(personal)
await assert.rejects(lstat(profile), { code: 'ENOENT' })
await rename(personal, join(scratch, 'fresh-Tavern-Born.app'))
await archiveNativeData('fresh')
console.log('A fresh Mac installed and opened without creating Electron state.')

// A returning user can still have saves after removing their old application.
const { fixture: orphanedSave } = await seed(released, 18)
await install(true)
await verifyAndClose(personal)
const orphanedBackup = await verifyBackup(orphanedSave)
await verifyColdSave(personal, orphanedBackup)
const orphanedInode = await getInode(personal)
await install()
await verifyAndClose(personal)
assert.equal(await getInode(personal), orphanedInode)
assert.equal(await backupBytes(), orphanedBackup)
await rename(personal, join(scratch, 'orphaned-Tavern-Born.app'))
await rename(profile, join(scratch, 'orphaned-electron'))
await archiveNativeData('orphaned')
console.log(
  'The installer recovered the orphaned Electron saves and reopened without replacing their backup.',
)

const checkBrowserFree = process.env.CHECK_BROWSER_FREE_MACOS_SOURCE === 'true'
const snapshotReader = join(scratch, 'snapshot-reader')
if (checkBrowserFree) {
  await mkdir(snapshotReader, { mode: 0o700 })
  await stageChromiumSnapshot(scratch, snapshotReader)
}
const snapshotProbe = fileURLToPath(new URL('./probe-macos-chromium-snapshot.py', import.meta.url))
const introPreference = 'tb:bundled-srd-intro:v1'

async function probeSnapshot(mode) {
  const { stdout } = await run(
    'python3',
    ['-I', '-B', snapshotProbe, snapshotReader, config, mode],
    { timeout: 30_000 },
  )
  return JSON.parse(stdout)
}

async function prepareInterruptedUpgrade(rendererHash) {
  const { outputFiles } = await build({
    entryPoints: [join(sourceRoot, 'scripts/ci/stageInterruptedMacUpgrade.ts')],
    alias: { '@': join(sourceRoot, 'src') },
    define: { 'import.meta.env': '{}' },
    plugins: [profileSnapshotSource],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  })
  const module = Buffer.from(outputFiles[0].contents).toString('base64')
  const { stageInterruptedMacUpgrade } = await import(`data:text/javascript;base64,${module}`)
  return stageInterruptedMacUpgrade(
    shared,
    dirname(dirname(dirname(receiver))),
    rendererHash,
    await digest(receiver),
    join(installerBundle, 'Contents/Resources'),
    config,
    await mkdtemp(join(scratch, 'held-interruption-')),
  )
}

async function upgradeShared(release, version, schemaVersion, interrupted = false) {
  await assert.rejects(lstat(shared), { code: 'ENOENT' })
  await assert.rejects(lstat(profile), { code: 'ENOENT' })
  await run('/usr/bin/ditto', [release, shared], { timeout: 120_000 })
  const electronInode = await getInode(shared)
  const rendererHash = await digest(join(release, renderer))
  const preexisting = new Set(await readdir('/Applications'))
  let liveSnapshotSource
  let releasedCatalog
  let originalSource
  const { fixture: sharedSave, revision } = await seed(
    shared,
    schemaVersion,
    checkBrowserFree
      ? async (page) => {
          const introSeen = await page.evaluate((key) => localStorage.getItem(key), introPreference)
          assert.equal(introSeen, '1')
          releasedCatalog = await page.evaluate(
            () =>
              new Promise((resolve, reject) => {
                const opening = indexedDB.open('keyval-store')
                opening.onerror = () => reject(opening.error)
                opening.onsuccess = () => {
                  const db = opening.result
                  const request = db
                    .transaction('keyval', 'readonly')
                    .objectStore('keyval')
                    .get('game-data-storage')
                  request.onerror = () => {
                    db.close()
                    reject(request.error)
                  }
                  request.onsuccess = () => {
                    db.close()
                    resolve(request.result)
                  }
                }
              }),
          )
          assert(releasedCatalog?.state?.dataSourceConfig)
          const live = await probeSnapshot('held')
          assert.deepEqual(live.occupied, ['IndexedDB', 'Local Storage'])
          liveSnapshotSource = live.source
        }
      : undefined,
  )
  if (checkBrowserFree) {
    const snapshot = await probeSnapshot('closed')
    originalSource = snapshot
    assert.deepEqual(snapshot.source, liveSnapshotSource)
    assert.equal(snapshot.revision, revision)
    assert.deepEqual(snapshot.characters, [sharedSave])
    assert.equal(snapshot.preferences[introPreference], '1')
    console.log(
      `Browser-free snapshot passed for v${version}: both live locks, exact save and revision, Local Storage, unchanged source.`,
    )
  }
  const interruptedUpgrade = interrupted ? await prepareInterruptedUpgrade(rendererHash) : null
  if (interruptedUpgrade) {
    assert.equal(await getInode(shared), electronInode)
    assert.equal(await digest(join(shared, renderer)), rendererHash)
    await assert.rejects(
      lstat(join(config, 'com.tavernborn.app', 'electron-library-activation.json')),
      { code: 'ENOENT' },
    )
  }
  await install(true)
  await verifyAndClose(shared)
  assert.notEqual(await getInode(shared), electronInode)
  await assert.rejects(lstat(personal), { code: 'ENOENT' })
  const archives = (await readdir('/Applications')).filter(
    (name) => name.startsWith('.tavern-born-upgrade-') && !preexisting.has(name),
  )
  assert.equal(archives.length, 1)
  const publication = join('/Applications', archives[0])
  const archived = join(publication, 'Tavern-Born.app')
  assert.equal(await getInode(archived), electronInode)
  assert.equal(await digest(join(archived, renderer)), rendererHash)
  const sharedBackup = await verifyBackup(sharedSave)
  const { revision: backupRevision, payload } = JSON.parse(sharedBackup)
  assert.equal(backupRevision, revision)
  assert.equal(payload.playerState['desktop-migration-local-preferences-v1'][introPreference], '1')
  if (checkBrowserFree) {
    assert.deepEqual(await probeSnapshot('closed'), originalSource)
    assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(payload.catalog, 'base64'))), {
      'game-data-storage': releasedCatalog,
    })
  }
  await verifyColdSave(shared, sharedBackup)
  if (interruptedUpgrade) {
    assert.equal(archived, interruptedUpgrade.archived)
    assert.equal(sharedBackup, interruptedUpgrade.backup)
    assert.equal(await readFile(interruptedUpgrade.path, 'utf8'), interruptedUpgrade.intent)
    console.log(
      'The mounted installer recovered an interrupted version-1 intent with its exact backup and rollback.',
    )
  }
  console.log(
    `The installer backed up the released v${version} save and replaced the app in shared Applications.`,
  )
  return { archived, electronInode, publication, sharedBackup }
}

// Give each release its own active source and receiver data. Keep the old
// Electron bundle and the completed placement record as evidence on the runner.
await upgradeShared(released, '1.1.0', 18)
await rename(shared, join(scratch, 'v1.1.0-migrated-Tavern-Born.app'))
await rename(profile, join(scratch, 'v1.1.0-electron'))
await archiveNativeData('v1.1.0-shared')

const { archived, electronInode, publication, sharedBackup } = await upgradeShared(
  firstRelease,
  '1.0.0',
  17,
)

// A previous Tauri install must accept the next DMG even with an Electron
// publication record referring to its inode. Re-sign the fixture with an older
// sealed bundle version to exercise a distinct, earlier native executable.
const previousNative = await getInode(shared)
const previousIntent = join(publication, 'bundle-swap.json')
const intent = await readFile(previousIntent, 'utf8')
await run('/usr/bin/plutil', [
  '-replace',
  'CFBundleShortVersionString',
  '-string',
  '0.0.1',
  join(shared, 'Contents/Info.plist'),
])
await run('/usr/bin/codesign', ['--force', '--sign', '-', shared], { timeout: 60_000 })
assert.notEqual(await digest(join(shared, binary)), await digest(receiver))
await install()
await verifyAndClose(shared)
assert.notEqual(await getInode(shared), previousNative)
assert.equal(await getInode(archived), electronInode)
assert.equal(await readFile(previousIntent, 'utf8'), intent)
assert.equal(await backupBytes(), sharedBackup)
await verifyColdSave(shared, sharedBackup)
const refreshed = await getInode(shared)
await run('/usr/bin/open', ['-n', '-W', '-a', installerBundle], { timeout: 180_000 })
await verifyAndClose(shared)
assert.equal(await getInode(shared), refreshed)
assert.equal(await backupBytes(), sharedBackup)
console.log('The same DMG updated an earlier native app without repeating the Electron transfer.')

await rename(shared, join(scratch, 'v1.0.0-migrated-Tavern-Born.app'))
await rename(profile, join(scratch, 'v1.0.0-electron'))
await archiveNativeData('v1.0.0-shared')
await upgradeShared(released, '1.1.0', 18, true)
