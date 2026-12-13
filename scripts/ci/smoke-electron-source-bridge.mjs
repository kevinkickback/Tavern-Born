import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  access,
  mkdir,
  mkdtemp,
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
import { seedReleasedElectronSave } from './seed-released-electron-save.mjs'

const [argument, deployedReceiver, publishedSource, ...extra] = process.argv.slice(2)
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert(process.platform === 'linux' || process.platform === 'darwin')
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted')
assert(argument && RUNNER_TEMP && !extra.length)
const executable = resolve(argument)
const scratch = await realpath(RUNNER_TEMP)
const mac = process.platform === 'darwin'
const macConfigPath = mac ? join(homedir(), 'Library', 'Application Support') : null
if (macConfigPath) await mkdir(macConfigPath, { recursive: true })
const macConfig = macConfigPath ? await realpath(macConfigPath) : null
const run = await mkdtemp(join(scratch, 'tavern-born-source-bridge-'))
const config = macConfig ?? run
const profile = join(config, 'tavern-born')
const env = mac ? process.env : { ...process.env, XDG_CONFIG_HOME: run }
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

async function checkCapture(expected) {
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
  assert.equal(captured.backup.file, 'library-backup.json')
  const backupPath = join(profile, 'tauri-migration', captured.backup.file)
  const backup = await readFile(backupPath)
  assert.equal(digest(backup), captured.backup.sha256)
  const { payload } = JSON.parse(backup)
  assert.deepEqual(payload.characters, [fixture])
  assert.equal(digest(JSON.stringify(payload)), captured.transfer.digest)
  if (expected) assert.deepEqual(captured, expected)
  else {
    await checkRefusal()
    if (deployedReceiver) {
      const rehearsal = fileURLToPath(new URL('./smoke-tauri-receiver.mjs', import.meta.url))
      const receiver = spawn(
        process.execPath,
        [rehearsal, deployedReceiver, backupPath, '--held-source'],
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

try {
  await mkdir(profile)
  ownsProfile = true
  if (publishedSource) {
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
  const expected = await checkCapture()
  await checkCapture(expected)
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
