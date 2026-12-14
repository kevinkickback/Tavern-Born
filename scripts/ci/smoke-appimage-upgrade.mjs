import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { access, constants, mkdir, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { chromium, expect } from '@playwright/test'
import { build } from 'esbuild'
import { fixtureProxyEnv, rehearseSignedUpdate } from './smoke-tauri-appimage-update.mjs'

const [legacyPath, legacyLauncher, upgradePath, imagePath, successor, feed, ...extra] =
  process.argv.slice(2)
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert(process.platform === 'linux' && GITHUB_ACTIONS === 'true')
assert(RUNNER_ENVIRONMENT === 'github-hosted' && RUNNER_TEMP && !extra.length)
assert(legacyPath && legacyLauncher && upgradePath && imagePath)
assert(Boolean(successor) === Boolean(feed))
const legacy = await realpath(legacyPath)
const upgrade = await realpath(upgradePath)
const image = await realpath(imagePath)
const scratch = await realpath(RUNNER_TEMP)
const home = await mkdtemp(join(scratch, 'tavern-born-appimage-upgrade-'))
const env = {
  ...process.env,
  ...(successor && fixtureProxyEnv('http://127.0.0.1:9')),
  APPIMAGE_EXTRACT_AND_RUN: '1',
  GDK_BACKEND: 'x11',
  HOME: home,
  XDG_CONFIG_HOME: join(home, 'config'),
  XDG_DATA_HOME: join(home, 'data'),
  XDG_CACHE_HOME: join(home, 'cache'),
  TMPDIR: home,
}
const installed = join(env.XDG_DATA_HOME, 'tavern-born', 'Tavern-Born.AppImage')
const exec = promisify(execFile)
const name = 'Released AppImage Upgrade Hero'
const legacyOnlyName = 'Legacy-only AppImage Hero'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

function start(executable, args, childEnv, timeout) {
  const child = spawn(executable, args, { env: childEnv, stdio: 'inherit', detached: true })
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
      ...(successor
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
    const sourceLocale = await page.evaluate(() => new Intl.Collator().resolvedOptions().locale)
    const devtools = await browser.newBrowserCDPSession()
    void devtools.send('Browser.close').catch(() => undefined)
    assert.deepEqual(await old.closed, [0, null])
    return { sourceProfile, sourceLocale }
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
        variables.includes(`XDG_DATA_HOME=${env.XDG_DATA_HOME}`)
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

let upgradeStarted = false
let installedGroup
let installedSessionVerified = false
try {
  await Promise.all(
    [env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.XDG_CACHE_HOME].map((path) =>
      mkdir(path, { mode: 0o700 }),
    ),
  )
  const original = hash(await readFile(legacy))
  const { sourceProfile, sourceLocale } = await createReleasedSave()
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
