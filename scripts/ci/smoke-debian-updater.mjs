import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { chromium, expect } from '@playwright/test'
import { startDriver, textVisible } from './smoke-tauri-appimage-update.mjs'

const [packagePath, seededProfile, mode, ...extra] = process.argv.slice(2)
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert(process.platform === 'linux' && process.getuid() !== 0)
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted')
assert(packagePath && seededProfile && RUNNER_TEMP && !extra.length)
assert(mode === undefined || mode === '--offline' || mode === '--private-home')
const privateHome = mode === '--private-home'
const empty = seededProfile === '--empty'
assert(!empty || privateHome)
const run = promisify(execFile)
const asset = await realpath(packagePath)
const work = await mkdtemp(join(await realpath(RUNNER_TEMP), 'tavern-born-debian-updater-'))
const legacy = '/opt/Tavern-Born/tavern-born'
const native = '/usr/bin/tavern-born'
const feedConfig = '/opt/Tavern-Born/resources/app-update.yml'
const local = join(work, '.local')
const config = join(work, privateHome ? '.config' : 'config')
const data = privateHome ? join(local, 'share') : join(work, 'data')
const cache = join(work, 'cache')
const tools = join(work, 'bin')
const profile = join(config, 'tavern-born')
if (privateHome) await mkdir(local, { mode: 0o700 })
await Promise.all([config, data, cache, tools].map((path) => mkdir(path, { mode: 0o700 })))
if (privateHome) {
  await chmod(config, 0o755)
  await Promise.all([local, data].map((path) => chmod(path, 0o775)))
}
async function checkPrivateHomeModes() {
  assert.equal((await stat(work)).mode & 0o777, 0o700)
  for (const path of [local, data]) assert.equal((await stat(path)).mode & 0o777, 0o775)
}
if (privateHome) await checkPrivateHomeModes()
let saved
if (!empty) {
  const fixture = await realpath(seededProfile)
  // Copy into a private profile even when the test runner uses umask 0002.
  await mkdir(profile, { mode: 0o700 })
  await cp(join(fixture, 'tavern-born'), profile, { recursive: true })
  saved = JSON.parse(await readFile(join(fixture, 'released-save.json'), 'utf8'))
}
const label = saved?.fixture.name ?? 'No Characters Yet'

async function packageField(file, field) {
  return (await run('/usr/bin/dpkg-deb', ['-f', file, field])).stdout.trim()
}

assert.equal(await packageField(asset, 'Package'), 'tavern-born')
assert.equal(await packageField(asset, 'Architecture'), 'amd64')
const version = await packageField(asset, 'Version')
const producer = await run('/usr/bin/dpkg-query', ['-W', `-f=\${Version}`, 'tavern-born'])
assert.match(version, /^\d+\.\d+\.\d+$/)
await run('/usr/bin/dpkg', ['--compare-versions', version, 'gt', producer.stdout.trim()])
const name = `tavern-born_${version}_amd64.deb`

const expected = createHash('sha512')
for await (const chunk of createReadStream(asset)) expected.update(chunk)
const size = (await stat(asset)).size
const date = new Date().toISOString()
const manifest = `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${expected.digest('base64')}\n    size: ${size}\nreleaseDate: '${date}'\n`
const requests = new Set()
let offerUpdate = false
const server = createServer((request, response) => {
  const path = request.url?.split('?', 1)[0]
  if (offerUpdate && request.method === 'GET' && path === '/latest-linux.yml') {
    requests.add('feed')
    response.writeHead(200, { 'Content-Type': 'text/yaml' }).end(manifest)
  } else if (request.method === 'GET' && path === `/${name}`) {
    requests.add('package')
    response.writeHead(200, { 'Content-Length': size, 'Content-Type': 'application/octet-stream' })
    createReadStream(asset).pipe(response)
  } else {
    response.writeHead(404).end()
  }
})
server.on('connect', (_request, socket) => socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
server.unref()
const endpoint = `http://127.0.0.1:${server.address().port}`
const originalFeed = join(work, 'original-app-update.yml')
const localFeed = join(work, 'local-app-update.yml')
const originalBytes = await readFile(feedConfig)
await writeFile(originalFeed, originalBytes, { flag: 'wx', mode: 0o600 })
const original = originalBytes.toString('utf8')
const cacheName = /^updaterCacheDirName: ([a-zA-Z0-9-]+)$/m.exec(original)?.[1]
assert(cacheName)
await writeFile(
  localFeed,
  `provider: generic\nurl: ${endpoint}\nupdaterCacheDirName: ${cacheName}\n`,
  {
    flag: 'wx',
    mode: 0o600,
  },
)
// The hosted desktop cannot display a PolicyKit authentication dialog. Admit
// only this package through the released updater's ordinary pkexec/DPKG route.
await writeFile(
  join(tools, 'pkexec'),
  '#!/bin/sh\nset -eu\n' +
    '[ "$#" -eq 4 ] && [ "$1" = --disable-internal-agent ] && [ "$2" = /bin/bash ] && [ "$3" = -c ]\n' +
    'cached="$XDG_CACHE_HOME/$TB_REHEARSAL_CACHE/pending/$TB_REHEARSAL_NAME"\n' +
    '[ "$4" = "dpkg -i $cached" ]\n' +
    '[ -f "$cached" ] && [ ! -L "$cached" ] && /usr/bin/cmp -s -- "$cached" "$TB_REHEARSAL_DEB"\n' +
    'exec /usr/bin/sudo -n /usr/bin/dpkg -i "$cached"\n',
  { flag: 'wx', mode: 0o700 },
)

const env = {
  ...process.env,
  ...(privateHome && { HOME: work }),
  PATH: `${tools}:${process.env.PATH}`,
  XDG_CONFIG_HOME: config,
  XDG_DATA_HOME: data,
  XDG_CACHE_HOME: cache,
  TB_REHEARSAL_CACHE: cacheName,
  TB_REHEARSAL_DEB: asset,
  TB_REHEARSAL_NAME: name,
  HTTP_PROXY: endpoint,
  HTTPS_PROXY: endpoint,
  ALL_PROXY: endpoint,
  http_proxy: endpoint,
  https_proxy: endpoint,
  all_proxy: endpoint,
  NO_PROXY: '127.0.0.1,localhost',
  no_proxy: '127.0.0.1,localhost',
}
if (privateHome) delete env.XDG_DATA_HOME
const installFeed = (path) =>
  run('/usr/bin/sudo', ['-n', '/usr/bin/install', '-m', '0644', path, feedConfig])
let restore = false
let electron
let browser
let nativePid
let direct
try {
  if (mode === '--offline') {
    await run('/usr/bin/sudo', ['-n', '/usr/bin/dpkg', '-i', asset], { timeout: 120_000 })
    direct = spawn(native, [], { env, stdio: 'inherit' })
    direct.on('error', (error) => console.error(error.message))
  } else {
    await installFeed(localFeed)
    restore = true
    const portFile = join(profile, 'DevToolsActivePort')
    const previous = await readFile(portFile, 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    electron = spawn(
      legacy,
      [
        '--remote-debugging-port=0',
        `--proxy-server=${endpoint}`,
        '--disable-background-networking',
      ],
      { env, stdio: ['ignore', 'inherit', 'inherit'] },
    )
    const closed = once(electron, 'close')
    void closed.catch(() => undefined)
    let port
    await expect
      .poll(
        async () => {
          const report = await readFile(portFile, 'utf8').catch((error) => {
            if (error.code !== 'ENOENT') throw error
            return null
          })
          const assigned = report && /^([0-9]+)\n\/devtools\/browser\//.exec(report)?.[1]
          if (assigned && report !== previous) port = Number(assigned)
          return port ?? 0
        },
        { timeout: 40_000 },
      )
      .toBeGreaterThan(0)
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 30_000 })
    const [context] = browser.contexts()
    const page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 30_000 }))
    if (empty) await page.getByRole('button', { name: 'Get started', exact: true }).click()
    await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible({
      timeout: 45_000,
    })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const automatic = page
      .getByText('Automatically check for updates', { exact: true })
      .locator('xpath=../..')
      .getByRole('switch')
    if (await automatic.isChecked()) await automatic.click()
    await page.evaluate(() => window.electronAPI.setAutoCheck(false))
    const check = page.getByRole('button', { name: 'Check Now', exact: true })
    await expect(check).toBeEnabled()
    assert(!requests.has('feed'))
    offerUpdate = true
    await check.click()
    await page.getByRole('button', { name: 'App update available' }).click({ timeout: 45_000 })
    const available = page.getByRole('dialog', { name: `Update Available — v${version}` })
    await available
      .getByRole('button', { name: 'Download', exact: true })
      .click({ timeout: 45_000 })
    const restart = page
      .getByRole('dialog', { name: 'Update Ready' })
      .getByRole('button', { name: 'Restart', exact: true })
    await expect(restart).toBeEnabled({ timeout: 120_000 })
    assert.deepEqual(requests, new Set(['feed', 'package']))

    await installFeed(originalFeed)
    restore = false
    assert.deepEqual(await readFile(feedConfig), originalBytes)
    await restart.click()
    assert.equal((await closed)[0], 0)
  }
  const migratedProfile = join(data, 'com.tavernborn.app')
  const marker = join(migratedProfile, 'electron-debian-transfer-v1')
  await expect
    .poll(
      async () => {
        try {
          return (await readFile(marker, 'utf8')).trim()
        } catch (error) {
          if (error.code !== 'ENOENT') throw error
          return ''
        }
      },
      { timeout: 180_000 },
    )
    .toMatch(/^\d+:\d+$/)
  assert.equal((await stat(migratedProfile)).mode & 0o777, 0o700)
  const installed = await run('/usr/bin/dpkg-query', ['-W', `-f=\${Version}`, 'tavern-born'])
  assert.equal(installed.stdout, version)
  const seal = JSON.parse(
    await readFile(join(migratedProfile, 'electron-library-activation.json'), 'utf8'),
  )
  assert.match(seal.id, /^[a-f0-9-]{36}$/)
  const backup = JSON.parse(
    await readFile(join(migratedProfile, 'electron-debian-backups', `${seal.id}.json`), 'utf8'),
  )
  if (saved) assert.equal(backup.revision, saved.revision)
  await assert.rejects(stat(join(profile, 'tauri-migration')), { code: 'ENOENT' })
  assert.deepEqual(backup.payload.characters, saved ? [saved.fixture] : [])
  const settings = JSON.parse(
    gunzipSync(Buffer.from(backup.payload.catalog, 'base64'), {
      maxOutputLength: 48 * 1024 * 1024,
    }),
  )
  assert.equal(settings['game-data-storage'].state.dataSourceConfig.type, 'bundled')
  const verification = await readFile(join(migratedProfile, 'electron-library-verification.json'))
  assert.equal(seal.id, backup.payload.id)
  assert.equal(seal.frameSha256, createHash('sha256').update(verification).digest('hex'))
  assert.deepEqual(JSON.parse(verification.toString('utf8')), {
    revision: seal.revision,
    payload: backup.payload,
    expectedDigest: seal.digest,
  })
  await expect
    .poll(
      async () => {
        const found = await run('/usr/bin/xdotool', [
          'search',
          '--onlyvisible',
          '--name',
          '^Tavern Born$',
        ]).catch(() => undefined)
        for (const window of (found?.stdout ?? '').trim().split('\n').filter(Boolean)) {
          const owner = await run('/usr/bin/xdotool', ['getwindowpid', window]).catch(
            () => undefined,
          )
          const pid = Number(owner?.stdout.trim())
          if (!(pid > 1) || (await realpath(`/proc/${pid}/exe`).catch(() => '')) !== native)
            continue
          const environment = await readFile(`/proc/${pid}/environ`, 'utf8')
          const profileEnv = privateHome ? `HOME=${work}` : `XDG_DATA_HOME=${data}`
          if (environment.split('\0').includes(profileEnv)) nativePid = pid
        }
        return nativePid ?? 0
      },
      { timeout: 45_000 },
    )
    .toBeGreaterThan(1)
  process.kill(nativePid, 'SIGTERM')
  await expect.poll(() => realpath(`/proc/${nativePid}/exe`).catch(() => '')).not.toBe(native)
  nativePid = undefined
  const driver = await startDriver(native, env)
  try {
    await expect
      .poll(() => textVisible(driver, empty ? 'h2' : 'h3', label), { timeout: 45_000 })
      .toBe(true)
  } finally {
    await driver.stop()
  }
  if (privateHome) await checkPrivateHomeModes()
  const route = mode === '--offline' ? 'offline installation' : 'in-app update'
  console.log(
    `Debian ${producer.stdout.trim()} completed the ${route} into ${basename(asset)} and cold-reopened ${empty ? 'the empty library' : 'the saved character'}.`,
  )
} finally {
  if (nativePid && (await realpath(`/proc/${nativePid}/exe`).catch(() => '')) === native) {
    process.kill(nativePid, 'SIGTERM')
  }
  direct?.kill('SIGTERM')
  electron?.kill('SIGTERM')
  await browser?.close().catch(() => undefined)
  if (restore) await installFeed(originalFeed)
  server.closeAllConnections()
  server.close()
}
