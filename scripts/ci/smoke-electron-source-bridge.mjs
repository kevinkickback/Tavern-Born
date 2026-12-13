import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { _electron } from '@playwright/test'
import { runPosixHandoffReceiver } from '../../electron/posixHandoffReceiver.ts'
import { seedReleasedElectronSave } from './seed-released-electron-save.mjs'

const [argument, deployedReceiver, publishedSource, linuxFixture, ...extra] = process.argv.slice(2)
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert(process.platform === 'linux' || process.platform === 'darwin')
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted')
assert(argument && RUNNER_TEMP && !extra.length)
const executable = resolve(argument)
const scratch = await realpath(RUNNER_TEMP)
const mac = process.platform === 'darwin'
assert(!linuxFixture || (!mac && publishedSource && deployedReceiver))
const installedFixture = linuxFixture ? await realpath(linuxFixture) : null
if (installedFixture) assert.equal(dirname(installedFixture), scratch)
const macConfigPath = mac ? join(homedir(), 'Library', 'Application Support') : null
if (macConfigPath) await mkdir(macConfigPath, { recursive: true })
const macConfig = macConfigPath ? await realpath(macConfigPath) : null
const run = await mkdtemp(join(scratch, 'tavern-born-source-bridge-'))
const stagedReceiptPath = join(run, 'verified-initial-tauri-stage.json')
const config = macConfig ?? installedFixture ?? run
const profile = join(config, 'tavern-born')
const env = mac
  ? process.env
  : {
      ...process.env,
      XDG_CONFIG_HOME: config,
      ...(installedFixture && { XDG_DATA_HOME: run }),
    }
let fixture = JSON.parse(
  await readFile(new URL('../../tests/fixtures/equipment-e2e.tbc', import.meta.url), 'utf8'),
)
let revision = randomUUID()
const digest = (data) => createHash('sha256').update(data).digest('hex')
const children = new Set()
let ownsProfile = false

function startCapture(name = 'tavern-born') {
  const child = spawn(executable, ['--capture-electron-profile', `--legacy-profile-name=${name}`], {
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  children.add(child)
  const timeout = setTimeout(() => child.kill('SIGKILL'), 150_000)
  child.stdin.on('error', () => undefined)
  const close = once(child, 'close').finally(() => {
    clearTimeout(timeout)
    children.delete(child)
  })
  const report = new Promise((resolve, reject) => {
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (Buffer.byteLength(output) > 32 * 1024)
        reject(new Error('The source capture report exceeded its size limit.'))
      else if (output.endsWith('\n')) {
        try {
          resolve(JSON.parse(output))
        } catch (error) {
          reject(error)
        }
      }
    })
  })
  return { child, close, report }
}

async function checkRefusal(name) {
  const capture = startCapture(name)
  void capture.report.catch(() => undefined)
  assert.deepEqual(await capture.close, [1, null])
}

async function checkCapture(expected, phase) {
  const { child, close, report } = startCapture()
  const captured = await Promise.race([
    report,
    close.then(() => {
      throw new Error('The source bridge exited before releasing a report.')
    }),
  ])
  assert.equal(captured.kind, 'tavern-born-electron-source-capture')
  assert.equal(captured.version, 1)
  assert.deepEqual(captured.source, { profile, revision })
  assert.equal(
    captured.backup.file,
    phase === 'retry' ? `library-backup-${captured.transfer.digest}.json` : 'library-backup.json',
  )
  const backupPath = join(profile, 'tauri-migration', captured.backup.file)
  const backup = await readFile(backupPath)
  assert.equal(digest(backup), captured.backup.sha256)
  const { payload } = JSON.parse(backup)
  assert.deepEqual(payload.characters, [fixture])
  assert.equal(digest(JSON.stringify(payload)), captured.transfer.digest)
  if (expected) assert.deepEqual(captured, expected)
  else {
    await checkRefusal()
    if (deployedReceiver && !installedFixture) {
      const rehearsal = fileURLToPath(new URL('./smoke-tauri-receiver.mjs', import.meta.url))
      const captureReport = join(run, `released-electron-capture-${phase ?? 'current'}.json`)
      const coordinator =
        mac && publishedSource
          ? [
              captureReport,
              phase,
              stagedReceiptPath,
              ...(phase === 'retry' ? [await realpath(publishedSource)] : []),
            ]
          : []
      if (coordinator.length)
        await writeFile(captureReport, JSON.stringify(captured), { flag: 'wx', mode: 0o600 })
      const receiver = spawn(
        process.execPath,
        [rehearsal, deployedReceiver, backupPath, '--held-source', ...coordinator],
        { stdio: ['inherit', 'inherit', 'inherit', child.stdin] },
      )
      assert.deepEqual(await once(receiver, 'close'), [0, null])
    }
    assert.equal(child.exitCode, null)
  }
  child.stdin.end('TAVERN_BORN_RELEASE_SOURCE_V1\n')
  assert.deepEqual(await close, [0, null])
  return captured
}

async function checkLocalPreferencesOnly() {
  const savedProfile = join(config, `tavern-born-character-fixture-${randomUUID()}`)
  await rename(profile, savedProfile)
  try {
    const entry = join(run, 'local-preferences.cjs')
    await writeFile(
      entry,
      "const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => new BrowserWindow().loadFile(require('node:path').join(__dirname, 'local-preferences.html')))",
      { flag: 'wx' },
    )
    await writeFile(
      join(run, 'local-preferences.html'),
      '<title>Legacy local preferences</title>',
      {
        flag: 'wx',
      },
    )
    const seed = await _electron.launch({
      args: [entry, `--user-data-dir=${profile}`],
      env,
      chromiumSandbox: true,
    })
    try {
      const page = await seed.firstWindow()
      await page.waitForURL((url) => url.protocol === 'file:')
      await page.evaluate(() => localStorage.setItem('tb.theme.accent', 'rose'))
    } finally {
      await seed.close()
    }
    const indexedDb = join(profile, 'IndexedDB', 'file__0.indexeddb.leveldb')
    await assert.rejects(access(indexedDb), { code: 'ENOENT' })
    const { child, close, report } = startCapture()
    try {
      const captured = await Promise.race([
        report,
        close.then(() => {
          throw new Error('The source bridge closed before exporting standalone local preferences.')
        }),
      ])
      assert.equal(captured.backup.file, 'library-backup.json')
      const backup = await readFile(join(profile, 'tauri-migration', captured.backup.file))
      assert.equal(digest(backup), captured.backup.sha256)
      const saved = JSON.parse(backup)
      assert.equal(saved.revision, null)
      assert.equal(saved.payload.version, 3)
      assert.deepEqual(saved.payload.characters, [])
      assert.deepEqual(saved.payload.unsupportedCharacters, [])
      assert.deepEqual(saved.payload.playerState, {
        'desktop-migration-local-preferences-v1': { 'tb.theme.accent': 'rose' },
      })
      assert.equal(digest(JSON.stringify(saved.payload)), captured.transfer.digest)
      child.stdin.end('TAVERN_BORN_RELEASE_SOURCE_V1\n')
      assert.deepEqual(await close, [0, null])
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await close.catch(() => undefined)
    }
    await assert.rejects(access(indexedDb), { code: 'ENOENT' })
    const localDatabase = join(profile, 'Local Storage', 'leveldb')
    await writeFile(join(localDatabase, 'CURRENT'), 'MANIFEST-999999\n')
    const readFiles = async () =>
      Promise.all(
        (await readdir(localDatabase))
          .sort()
          .map(async (name) => [name, digest(await readFile(join(localDatabase, name)))]),
      )
    const corruptDatabase = await readFiles()
    await checkRefusal()
    assert.deepEqual(await readFiles(), corruptDatabase)
    await assert.rejects(access(indexedDb), { code: 'ENOENT' })
    console.log('Packaged Electron preserved local preferences without creating IndexedDB.')
  } finally {
    const ownedProfile = await realpath(profile).catch((error) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (ownedProfile) {
      assert.equal(ownedProfile, profile)
      assert.equal(dirname(ownedProfile), config)
      await rm(ownedProfile, { recursive: true, force: true })
    }
    await rename(savedProfile, profile)
  }
}

async function checkCorruptIndexedDb() {
  const database = join(profile, 'IndexedDB', 'file__0.indexeddb.leveldb')
  const marker = join(database, 'CURRENT')
  const original = await readFile(marker)
  const readFiles = async () =>
    Promise.all(
      (await readdir(database))
        .sort()
        .map(async (name) => [name, digest(await readFile(join(database, name)))]),
    )
  await writeFile(marker, 'MANIFEST-999999\n')
  try {
    const damaged = await readFiles()
    await checkRefusal()
    assert.deepEqual(await readFiles(), damaged)
    console.log('Packaged Electron left the damaged legacy IndexedDB unchanged.')
  } finally {
    await writeFile(marker, original)
  }
}

async function exerciseInstalledDebianTransfer(expected) {
  assert.equal(deployedReceiver, '/usr/bin/tavern-born')
  const { payload } = JSON.parse(
    await readFile(join(profile, 'tauri-migration', expected.backup.file)),
  )
  const previousDataHome = process.env.XDG_DATA_HOME

  async function withHeldSource(runReceiver) {
    const { child, report, close } = startCapture()
    try {
      assert.deepEqual(
        await Promise.race([
          report,
          close.then(() => {
            throw new Error('The Debian source bridge exited before the transfer.')
          }),
        ]),
        expected,
      )
      return await runReceiver((mode, bytes) =>
        runPosixHandoffReceiver(deployedReceiver, mode, bytes, child.stdin),
      )
    } finally {
      child.stdin.end('TAVERN_BORN_RELEASE_SOURCE_V1\n')
      assert.deepEqual(await close, [0, null])
    }
  }

  async function stage(library) {
    const bytes = Buffer.from(JSON.stringify(library))
    const result = await withHeldSource((receive) => receive('--stage-electron-profile', bytes))
    const prefix = `TAVERN_BORN_POSIX_HANDOFF_STAGE_V1 ${library.id} ${digest(bytes)} `
    assert(result.startsWith(prefix) && result.endsWith('\n'))
    const revision = result.slice(prefix.length, -1)
    assert.match(revision, /^[0-9a-f-]{36}$/)
    return revision
  }

  async function verify(library, revision, committed) {
    const expectedDigest = digest(Buffer.from(JSON.stringify(library)))
    await withHeldSource(async (receive) => {
      const probe = Buffer.from(committed ? '{"committed":true}' : '{}')
      const receipt = await receive('--probe-electron-profile', probe)
      const prefix = `TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${digest(probe)} ${library.id} ${expectedDigest} `
      assert(receipt.startsWith(prefix) && receipt.endsWith('\n'))
      const observed = receipt.slice(prefix.length, -1)
      assert.match(observed, /^[0-9a-f-]{36}$/)
      if (revision) assert.equal(observed, revision)
      const proof = Buffer.from(
        JSON.stringify({ payload: library, revision: observed, expectedDigest }),
      )
      const cold = await receive('--verify-electron-profile', proof)
      assert.equal(
        cold,
        `TAVERN_BORN_POSIX_HANDOFF_VERIFY_V1 ${library.id} ${digest(proof)} ${observed}\n`,
      )
    })
  }

  async function transfer(expectedExit) {
    const importer = spawn(executable, ['--migrate-installed-debian'], {
      env: { ...env, XDG_DATA_HOME: process.env.XDG_DATA_HOME },
      stdio: 'inherit',
    })
    children.add(importer)
    const timeout = setTimeout(() => importer.kill('SIGKILL'), 150_000)
    try {
      assert.deepEqual(await once(importer, 'close'), [expectedExit, null])
    } finally {
      clearTimeout(timeout)
      children.delete(importer)
    }
  }

  try {
    const fresh = join(run, 'fresh-debian-profile')
    await mkdir(fresh)
    process.env.XDG_DATA_HOME = fresh
    await transfer(0)
    await verify(payload, undefined, true)

    process.env.XDG_DATA_HOME = run
    const revision = await stage(payload)
    await transfer(0)
    await transfer(0)
    await verify(payload, revision, true)
    console.log(
      'The installed Debian transfer resumed a staged save, committed it, and reopened the same library on retry.',
    )

    const separate = join(run, 'independent-debian-profile')
    await mkdir(separate)
    process.env.XDG_DATA_HOME = separate
    const foreign = { ...payload, id: randomUUID() }
    const independentRevision = await stage(foreign)
    await transfer(1)
    await verify(foreign, independentRevision, false)
    console.log('The installed Debian transfer left the unrelated staged library intact.')
  } finally {
    if (previousDataHome === undefined) delete process.env.XDG_DATA_HOME
    else process.env.XDG_DATA_HOME = previousDataHome
  }
}

try {
  const testReleasedRetry = mac && Boolean(publishedSource && deployedReceiver)
  // The two launches share a native macOS profile on this disposable runner.
  // The runner owns cleanup of its default WebKit storage.
  if (testReleasedRetry)
    await assert.rejects(access(join(macConfig, 'com.tavernborn.app')), { code: 'ENOENT' })
  if (!installedFixture) await mkdir(profile)
  ownsProfile = true
  if (installedFixture) {
    assert.equal(await realpath(profile), profile)
    const expected = JSON.parse(
      await readFile(join(installedFixture, 'released-save.json'), 'utf8'),
    )
    const reopened = await seedReleasedElectronSave(
      await realpath(publishedSource),
      profile,
      expected.fixture,
      env,
      undefined,
      { reopenOnly: true, offline: true },
    )
    assert.deepEqual(reopened, expected)
    fixture = reopened.fixture
    revision = reopened.revision
    console.log('The retained Debian program reopened the save created before package replacement.')
  } else if (publishedSource) {
    const saved = await seedReleasedElectronSave(
      await realpath(publishedSource),
      profile,
      fixture,
      env,
    )
    fixture = saved.fixture
    revision = saved.revision
  } else {
    await writeFile(
      join(run, 'fixture.html'),
      '<!doctype html><title>Legacy profile fixture</title>',
    )
    await writeFile(
      join(run, 'fixture.cjs'),
      "const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => new BrowserWindow().loadFile(require('node:path').join(__dirname, 'fixture.html')))",
    )
    const seed = await _electron.launch({
      args: [join(run, 'fixture.cjs'), `--user-data-dir=${profile}`],
      env,
      chromiumSandbox: true,
    })
    try {
      const page = await seed.firstWindow()
      await page.waitForURL((url) => url.protocol === 'file:')
      await page.evaluate(
        async ({ fixture, revision }) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('keyval-store')
            request.onupgradeneeded = () => request.result.createObjectStore('keyval')
            request.onerror = () => reject(request.error)
            request.onsuccess = () => resolve(request.result)
          })
          try {
            await new Promise((resolve, reject) => {
              const transaction = db.transaction('keyval', 'readwrite')
              const store = transaction.objectStore('keyval')
              store.put(
                { state: { characters: [fixture], unsupportedCharacters: [] }, version: 0 },
                'character-storage',
              )
              store.put(revision, 'character-storage-revision')
              transaction.oncomplete = resolve
              transaction.onabort = () => reject(transaction.error)
            })
          } finally {
            db.close()
          }
        },
        { fixture, revision },
      )
    } finally {
      await seed.close()
    }
  }
  // The two shipping spellings can identify the same profile on macOS.
  const missingProfile = mac ? 'unknown-profile' : 'Tavern-Born'
  await checkRefusal(missingProfile)
  await assert.rejects(access(join(config, missingProfile)), { code: 'ENOENT' })
  const indexedDb = join(profile, 'IndexedDB')
  const redirected = join(profile, 'redirected-indexed-db')
  await rename(indexedDb, redirected)
  await symlink(redirected, indexedDb)
  await checkRefusal()
  await unlink(indexedDb)
  await rename(redirected, indexedDb)
  const backupDir = join(profile, 'tauri-migration')
  await mkdir(backupDir, { mode: 0o700 })
  const fifo = join(backupDir, 'library-backup.json')
  assert.deepEqual(await once(spawn('mkfifo', [fifo]), 'close'), [0, null])
  await checkRefusal()
  await unlink(fifo)
  const expected = await checkCapture(undefined, testReleasedRetry ? 'prepare-only' : undefined)
  await checkCapture(expected)
  if (installedFixture) await exerciseInstalledDebianTransfer(expected)
  if (testReleasedRetry) {
    const revised = await seedReleasedElectronSave(
      await realpath(publishedSource),
      profile,
      fixture,
      env,
      revision,
    )
    fixture = revised.fixture
    revision = revised.revision
    const retried = await checkCapture(undefined, 'retry')
    assert.notEqual(retried.transfer.id, expected.transfer.id)
    const prior = await readFile(join(profile, 'tauri-migration', expected.backup.file))
    assert.equal(digest(prior), expected.backup.sha256)
    console.log(
      'The released Electron save changed after staging and migrated exactly once on retry.',
    )
  }
  await checkCorruptIndexedDb()
  await checkLocalPreferencesOnly()
  console.log(
    'Packaged Electron kept the profile lock and reproduced the verified snapshot on retry.',
  )
} finally {
  for (const child of children) child.kill('SIGKILL')
  await delay(250)
  if (mac && ownsProfile) {
    const ownedProfile = await realpath(profile)
    assert.equal(ownedProfile, profile)
    assert.equal(dirname(ownedProfile), macConfig)
    await rm(ownedProfile, { recursive: true, force: true })
  }
  const owned = await realpath(run)
  assert.equal(dirname(owned), scratch)
  await rm(owned, { recursive: true, force: true })
}
