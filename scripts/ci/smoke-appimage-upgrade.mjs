import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  access,
  chmod,
  constants,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { chromium, expect } from '@playwright/test'
import { build } from 'esbuild'
import {
  fixtureProxyEnv,
  rehearseSignedUpdate,
  startDriver,
  textVisible,
} from './smoke-tauri-appimage-update.mjs'

const args = process.argv.slice(2)
const standard = args[0] === '--standard'
if (standard) {
  args.shift()
  args.splice(2, 0, undefined)
}
const [legacyPath, legacyLauncher, upgradePath, imagePath, successor, feed, ...extra] = args
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert(process.platform === 'linux' && GITHUB_ACTIONS === 'true')
assert(RUNNER_ENVIRONMENT === 'github-hosted' && RUNNER_TEMP && !extra.length)
assert(legacyPath && legacyLauncher && imagePath && (standard || upgradePath))
assert(Boolean(successor) === Boolean(feed))
const legacy = await realpath(legacyPath)
const schemaVersion = new Map([
  ['Tavern-Born-1.0.0.AppImage', 17],
  ['Tavern-Born-1.1.0.AppImage', 18],
]).get(basename(legacy))
assert(schemaVersion, 'The old AppImage must be an explicitly supported released fixture.')
const upgrade = standard ? undefined : await realpath(upgradePath)
const image = await realpath(imagePath)
const scratch = await realpath(RUNNER_TEMP)
const home = await mkdtemp(join(scratch, 'tavern-born-appimage-upgrade-'))
const privateHome = standard && !successor
const local = join(home, '.local')
const dataHome = privateHome ? join(local, 'share') : join(home, 'data')
const env = {
  ...process.env,
  ...(successor && fixtureProxyEnv('http://127.0.0.1:9')),
  APPIMAGE_EXTRACT_AND_RUN: '1',
  GDK_BACKEND: 'x11',
  HOME: home,
  XDG_CONFIG_HOME: join(home, 'config'),
  XDG_DATA_HOME: dataHome,
  XDG_CACHE_HOME: join(home, 'cache'),
  TMPDIR: home,
}
if (privateHome) delete env.XDG_DATA_HOME
const installed = privateHome ? image : join(dataHome, 'tavern-born', 'Tavern-Born.AppImage')
const exec = promisify(execFile)
const name = 'Released AppImage Upgrade Hero'
const legacyOnlyName = 'Legacy-only AppImage Hero'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

function start(executable, args, childEnv, timeout, onStderr) {
  const child = spawn(executable, args, {
    env: childEnv,
    stdio: onStderr ? ['inherit', 'inherit', 'pipe'] : 'inherit',
    detached: true,
  })
  if (onStderr) {
    child.stderr.on('data', onStderr)
    child.stderr.pipe(process.stderr, { end: false })
  }
  function stop() {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  const timer = setTimeout(stop, timeout)
  const closed = once(child, 'close').finally(() => clearTimeout(timer))
  return { closed, stop }
}

async function waitFor(read, message, pending = () => true) {
  const deadline = Date.now() + 45_000
  while (pending() && Date.now() < deadline) {
    const result = await read()
    if (result) return result
    await delay(100)
  }
  throw new Error(message)
}

async function createReleasedSave(fixtureName = name, existingProfile) {
  const previousReport = existingProfile
    ? await readFile(join(existingProfile, 'DevToolsActivePort'), 'utf8')
    : ''
  const old = start(
    resolve(legacyLauncher),
    [
      '--remote-debugging-port=0',
      ...(standard || successor
        ? ['--proxy-server=http://127.0.0.1:9', '--disable-background-networking']
        : []),
    ],
    { ...env, APPIMAGE: legacy },
    90_000,
  )
  let browser
  let running = true
  try {
    void old.closed.then(
      () => {
        running = false
      },
      () => {
        running = false
      },
    )
    const { port, sourceProfile } = await waitFor(
      async () => {
        const candidates = []
        for (const name of ['tavern-born', 'Tavern-Born']) {
          const sourceProfile = join(env.XDG_CONFIG_HOME, name)
          const report = await readFile(join(sourceProfile, 'DevToolsActivePort'), 'utf8').catch(
            (error) => {
              if (error.code !== 'ENOENT') throw error
              return ''
            },
          )
          const [line] = report.split('\n')
          if (report !== previousReport && /^\d+$/.test(line)) {
            candidates.push({ port: Number(line), sourceProfile })
          }
        }
        assert(candidates.length < 2, 'The released package created conflicting profiles.')
        return candidates[0]
      },
      'The released package did not load its standard profile.',
      () => running,
    )
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 30_000 })
    const context = browser.contexts()[0]
    const page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 30_000 }))
    if (existingProfile) {
      assert.equal(sourceProfile, existingProfile)
      await expect(page.getByRole('heading', { level: 3, name, exact: true })).toBeVisible()
    } else {
      await page
        .getByRole('button', { name: 'Get started', exact: true })
        .click({ timeout: 30_000 })
    }
    const fixture = JSON.parse(
      await readFile(new URL('../../tests/fixtures/equipment-e2e.tbc', import.meta.url), 'utf8'),
    )
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 30_000 }),
      page.getByRole('button', { name: 'Import' }).first().click({ timeout: 30_000 }),
    ])
    await chooser.setFiles({
      name: 'upgrade.tbc',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          ...fixture,
          schemaVersion,
          ...(existingProfile && { id: randomUUID() }),
          name: fixtureName,
          background: 'Acolyte',
          equipment: [],
        }),
      ),
    })
    await expect(
      page.getByRole('heading', { level: 3, name: fixtureName, exact: true }),
    ).toBeVisible({
      timeout: 30_000,
    })
    if (existingProfile) {
      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              const db = await new Promise((resolve, reject) => {
                const open = indexedDB.open('keyval-store')
                open.onsuccess = () => resolve(open.result)
                open.onerror = () => reject(open.error)
              })
              try {
                return await new Promise((resolve, reject) => {
                  const row = db
                    .transaction('keyval')
                    .objectStore('keyval')
                    .get('character-storage')
                  row.onsuccess = () =>
                    resolve(row.result?.state?.characters.map((character) => character.name).sort())
                  row.onerror = () => reject(row.error)
                })
              } finally {
                db.close()
              }
            }),
          { timeout: 15_000 },
        )
        .toEqual([name, legacyOnlyName].sort())
    }
    const sourceRevision = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('keyval-store')
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      try {
        return await new Promise((resolve, reject) => {
          const request = db
            .transaction('keyval')
            .objectStore('keyval')
            .get('character-storage-revision')
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      } finally {
        db.close()
      }
    })
    const sourceLocale = await page.evaluate(() => new Intl.Collator().resolvedOptions().locale)
    const devtools = await browser.newBrowserCDPSession()
    void devtools.send('Browser.close').catch(() => undefined)
    assert.deepEqual(await old.closed, [0, null])
    return { sourceProfile, sourceLocale, sourceRevision }
  } finally {
    old.stop()
    await old.closed.catch(() => undefined)
    await browser?.close().catch(() => undefined)
  }
}

async function diagnoseFixtureCatalog(sourceProfile, sourceLocale) {
  const { payload } = JSON.parse(
    await readFile(join(sourceProfile, 'tauri-migration', 'library-backup.json'), 'utf8'),
  )
  assert.deepEqual(
    payload.characters.map((character) => character.name),
    [name],
  )
  const catalog = JSON.parse(
    gunzipSync(Buffer.from(payload.catalog, 'base64'), { maxOutputLength: 48 * 1024 * 1024 }),
  )
  assert.equal(catalog['game-data-storage'].state.dataSourceConfig.type, 'bundled')
  const cache = catalog['tb:game-data-cache']
  const { lookups: _lookups, ...data } = cache.data
  const matchesOrder = (ordered) =>
    hash(JSON.stringify(Object.fromEntries(ordered))) === cache.contentFingerprint
  const matches = (locale) => {
    const ordered = Object.entries(data).sort(([a], [b]) => a.localeCompare(b, locale))
    return matchesOrder(ordered)
  }
  const root = new URL('../../src/', import.meta.url)
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('lib/character/catalogHandoff.ts', root))],
    alias: { '@': fileURLToPath(root) },
    define: { 'import.meta.env': '{}' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  })
  const module = Buffer.from(outputFiles[0].contents).toString('base64')
  const { readCatalogHandoff } = await import(`data:text/javascript;base64,${module}`)
  let stage = 'accepted'
  try {
    await readCatalogHandoff(payload.catalog, (next) => {
      stage = next
    })
    stage = 'accepted'
  } catch {
    // Restrict this report to stage labels and the known synthetic profile.
  }
  console.log(
    'Released fixture catalog diagnostic',
    JSON.stringify({
      nodeAdmission: stage,
      producerCollation: sourceLocale,
      producerDigestMatches: matches(sourceLocale),
      defaultDigestMatches: matches(undefined),
      englishDigestMatches: matches('en-US'),
      posixDigestMatches: matches('en-US-u-va-posix'),
      codeUnitDigestMatches: matchesOrder(
        Object.entries(data).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
    }),
  )
}

function findInstalledWindow() {
  return waitFor(async () => {
    const report = await exec('xdotool', [
      'search',
      '--onlyvisible',
      '--name',
      '^Tavern Born$',
    ]).catch((error) => {
      if (error.code !== 1) throw error
      return null
    })
    for (const window of report?.stdout.trim().split('\n') ?? []) {
      if (!/^\d+$/.test(window)) continue
      const { stdout } = await exec('xdotool', ['getwindowpid', window])
      const pid = Number(stdout.trim())
      assert(Number.isInteger(pid) && pid > 1)
      const variables = (await readFile(`/proc/${pid}/environ`, 'utf8')).split('\0')
      if (
        variables.includes(`APPIMAGE=${installed}`) &&
        variables.includes(privateHome ? `HOME=${home}` : `XDG_DATA_HOME=${dataHome}`)
      ) {
        // The detached AppImage runtime and its WebKit workers share this session.
        const { stdout: identity } = await exec('ps', ['-p', String(pid), '-o', 'pgid=,sid='])
        const [group, session] = identity.trim().split(/\s+/).map(Number)
        assert(Number.isInteger(group) && group > 1 && group === session)
        return group
      }
    }
    return null
  }, 'The verified installed AppImage did not open its normal window.')
}

async function stopInstalledWindow(group) {
  function signal(value) {
    try {
      process.kill(-group, value)
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  async function hasWorkers() {
    const report = await exec('ps', ['-s', String(group), '-o', 'stat=']).catch((error) => {
      if (error.code !== 1 || error.stderr) throw error
      return null
    })
    return report?.stdout
      .trim()
      .split(/\s+/)
      .some((state) => state && !state.startsWith('Z'))
  }
  signal('SIGTERM')
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    if (!(await hasWorkers())) return
    await delay(100)
  }
  signal('SIGKILL')
  await waitFor(async () => !(await hasWorkers()), 'The installed AppImage session did not exit.')
}

async function fingerprintSource(directory) {
  const paths = (await readdir(directory, { recursive: true, withFileTypes: true })).filter(
    (entry) => entry.isFile() && entry.name !== 'LOCK',
  )
  return Object.fromEntries(
    await Promise.all(
      paths.map(async (entry) => {
        const path = join(entry.parentPath, entry.name)
        return [path, hash(await readFile(path))]
      }),
    ),
  )
}

async function verifyLockedSourcePauses(image, sourceProfile, data) {
  const lock = spawn(
    'python3',
    [
      '-c',
      [
        'import fcntl, sys',
        'with open(sys.argv[1], "r+b") as lock:',
        '  fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)',
        '  print("locked", flush=True)',
        '  sys.stdin.buffer.read()',
      ].join('\n'),
      join(sourceProfile, 'IndexedDB', 'file__0.indexeddb.leveldb', 'LOCK'),
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  const closed = once(lock, 'close')
  const timer = setTimeout(() => lock.kill(), 15_000)
  let app
  try {
    const [ready] = await Promise.race([
      once(lock.stdout, 'data'),
      closed.then(() => {
        throw new Error('Could not acquire the synthetic Electron database lock.')
      }),
    ])
    clearTimeout(timer)
    assert.equal(ready.toString('ascii').trim(), 'locked')
    let stderr = ''
    app = start(image, [], env, 90_000, (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-8192)
    })
    await Promise.race([
      waitFor(
        () =>
          stderr.includes('The Electron profile is locked or inaccessible.') &&
          stderr.includes('Tavern Born paused the AppImage save transfer:'),
        'Ordinary AppImage launch did not report the occupied Electron profile.',
      ),
      app.closed.then(() => {
        throw new Error('The AppImage exited before reporting the occupied Electron profile.')
      }),
    ])
    await assert.rejects(readFile(join(data, 'electron-library-activation.json')), {
      code: 'ENOENT',
    })
  } finally {
    try {
      app?.stop()
      await app?.closed
    } finally {
      clearTimeout(timer)
      lock.stdin.end()
      assert.deepEqual(await closed, [0, null])
    }
  }
}

async function rehearseStandardAppImage(sourceProfile, sourceRevision) {
  const before = await Promise.all(
    ['IndexedDB', 'Local Storage'].map((name) => fingerprintSource(join(sourceProfile, name))),
  )
  if (successor && feed) {
    await mkdir(dirname(installed), { recursive: true, mode: 0o700 })
    await copyFile(image, installed, constants.COPYFILE_EXCL)
    await chmod(installed, 0o700)
  }
  const data = join(dataHome, 'com.tavernborn.app')
  await verifyLockedSourcePauses(installed, sourceProfile, data)
  const app = start(installed, [], env, 180_000)
  try {
    const group = await findInstalledWindow()
    const seal = await waitFor(async () => {
      const bytes = await readFile(join(data, 'electron-library-activation.json'), 'utf8').catch(
        (error) => {
          if (error.code !== 'ENOENT') throw error
          return null
        },
      )
      return bytes && JSON.parse(bytes)
    }, 'Ordinary AppImage launch did not activate the Electron saves.')
    const backupPath = join(data, 'electron-appimage-backups', `${seal.id}.json`)
    const backup = JSON.parse(await readFile(backupPath, 'utf8'))
    assert.equal(backup.revision, sourceRevision)
    assert.deepEqual(
      backup.payload.characters.map((character) => character.name),
      [name],
    )
    const settings = JSON.parse(
      gunzipSync(Buffer.from(backup.payload.catalog, 'base64'), {
        maxOutputLength: 48 * 1024 * 1024,
      }),
    )
    assert.deepEqual(Object.keys(settings), ['game-data-storage'])
    assert.equal(settings['game-data-storage'].state.dataSourceConfig.type, 'bundled')
    app.stop()
    await app.closed
    await stopInstalledWindow(group)
    const committed = Buffer.from('{"committed":true}')
    const length = Buffer.alloc(4)
    length.writeUInt32BE(committed.length)
    const probe = spawn(installed, ['--probe-electron-profile'], {
      env,
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    const chunks = []
    probe.stdout.on('data', (chunk) => chunks.push(chunk))
    const finished = once(probe, 'close')
    const timer = setTimeout(() => probe.kill(), 120_000)
    try {
      probe.stdin.end(Buffer.concat([length, committed]))
      assert.deepEqual(await finished, [0, null])
    } finally {
      clearTimeout(timer)
    }
    assert.equal(
      Buffer.concat(chunks).toString('utf8').trim(),
      [
        'TAVERN_BORN_POSIX_HANDOFF_PROBE_V1',
        hash(committed),
        seal.id,
        seal.digest,
        seal.revision,
      ].join(' '),
    )
    const after = await Promise.all(
      ['IndexedDB', 'Local Storage'].map((name) => fingerprintSource(join(sourceProfile, name))),
    )
    assert.deepEqual(after, before)
    const driver = await startDriver(installed, env)
    try {
      await waitFor(
        () => textVisible(driver, 'button[data-slot="character-card-open"]', name),
        'The normally reopened AppImage did not show the migrated character.',
      )
    } finally {
      await driver.stop()
    }
    if (successor && feed) {
      const originalBackup = hash(await readFile(backupPath))
      await createReleasedSave(legacyOnlyName, sourceProfile)
      await rehearseSignedUpdate({
        installed,
        baseline: image,
        successor: await realpath(successor),
        feed: await realpath(feed),
        env,
        home,
        character: backup.payload.characters[0],
        transfer: { id: seal.id, digest: seal.digest },
        legacyOnlyName,
      })
      assert.equal(hash(await readFile(backupPath)), originalBackup)
    }
    console.log(
      'The standard AppImage automatically migrated the exact released save and source selection.',
    )
  } finally {
    app.stop()
    await app.closed.catch(() => undefined)
  }
}

let upgradeStarted = false
let installedGroup
let installedSessionVerified = false
async function checkPrivateHomeModes() {
  assert.equal((await stat(home)).mode & 0o777, 0o700)
  for (const path of [local, dataHome]) assert.equal((await stat(path)).mode & 0o777, 0o775)
}
try {
  if (privateHome) await mkdir(local, { mode: 0o700 })
  await Promise.all(
    [env.XDG_CONFIG_HOME, dataHome, env.XDG_CACHE_HOME].map((path) => mkdir(path, { mode: 0o700 })),
  )
  if (privateHome) {
    await Promise.all([local, dataHome].map((path) => chmod(path, 0o775)))
    await checkPrivateHomeModes()
  }
  const original = hash(await readFile(legacy))
  const { sourceProfile, sourceLocale, sourceRevision } = await createReleasedSave()
  if (standard) {
    await rehearseStandardAppImage(sourceProfile, sourceRevision)
    assert.equal(hash(await readFile(legacy)), original)
    if (privateHome) await checkPrivateHomeModes()
  } else {
    const launcher = start(upgrade, [], env, 120_000)
    upgradeStarted = true
    try {
      assert.deepEqual(await launcher.closed, [0, null])
    } catch (error) {
      await diagnoseFixtureCatalog(sourceProfile, sourceLocale).catch(() => {
        console.error('The released synthetic catalog diagnostic could not run.')
      })
      throw error
    } finally {
      launcher.stop()
    }
    installedGroup = await findInstalledWindow()
    installedSessionVerified = true
    await access(installed, constants.X_OK)
    assert.equal(hash(await readFile(installed)), hash(await readFile(image)))
    assert.equal(hash(await readFile(legacy)), original)
    const backup = JSON.parse(
      await readFile(join(sourceProfile, 'tauri-migration', 'library-backup.json'), 'utf8'),
    )
    assert.deepEqual(
      backup.payload.characters.map((character) => character.name),
      [name],
    )
    if (successor && feed) {
      await stopInstalledWindow(installedGroup)
      installedGroup = undefined
      const backedUp = join(sourceProfile, 'tauri-migration', 'library-backup.json')
      const fingerprint = async () => ({
        sha256: hash(await readFile(backedUp)),
        modified: (await stat(backedUp, { bigint: true })).mtimeNs,
      })
      const originalBackup = await fingerprint()
      await createReleasedSave(legacyOnlyName, sourceProfile)
      console.log(
        'The original library was migrated and a later save was persisted only in Electron.',
      )
      await rehearseSignedUpdate({
        installed,
        baseline: image,
        successor: await realpath(successor),
        feed: await realpath(feed),
        env,
        home,
        character: backup.payload.characters[0],
        transfer: { id: backup.payload.id, digest: hash(JSON.stringify(backup.payload)) },
        legacyOnlyName,
      })
      assert.deepEqual(await fingerprint(), originalBackup)
      assert.equal(hash(await readFile(legacy)), original)
      console.log(
        'The retained Electron backup and executable were unchanged after the Tauri update.',
      )
    }
  }
} finally {
  if (installedGroup) await stopInstalledWindow(installedGroup)
  // Leave cleanup to the disposable runner if the detached session could not be verified.
  if (!upgradeStarted || installedSessionVerified) {
    const owned = await realpath(home)
    assert.equal(dirname(owned), scratch)
    await rm(owned, { recursive: true, force: true })
  }
}
console.log(
  'The released Electron AppImage created a save, and the upgrade backed it up, verified it, and opened the installed native app.',
)
