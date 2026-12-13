import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { seedReleasedElectronSave } from './seed-released-electron-save.mjs'

const [installer, receiver, released, ...extra] = process.argv.slice(2)
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert.equal(process.platform, 'darwin')
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted')
assert(installer && receiver && released && !extra.length && RUNNER_TEMP)
const run = promisify(execFile)
const home = await realpath(homedir())
const scratch = await mkdtemp(join(await realpath(RUNNER_TEMP), 'tavern-born-installer-entry-'))
const config = join(home, 'Library', 'Application Support')
const profile = join(config, 'tavern-born')
const applications = join(home, 'Applications')
const installed = join(applications, 'Tavern-Born.app')
const binary = 'Contents/MacOS/Tavern-Born'
const renderer = 'Contents/Resources/app.asar'
const getInode = async (path) => (await lstat(path, { bigint: true })).ino.toString()

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

// The preceding hosted rehearsal owns the native test state. Move those exact
// directories aside so the installer runs with a fresh destination.
for (const folder of ['Application Support', 'WebKit']) {
  const prior = join(home, 'Library', folder, 'com.tavernborn.app')
  const stat = await lstat(prior).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (stat) {
    assert(stat.isDirectory() && stat.uid === process.getuid())
    assert.equal(await realpath(prior), prior)
    await rename(prior, join(scratch, folder))
  }
}
await mkdir(applications, { recursive: true, mode: 0o700 })
assert.equal(await realpath(applications), applications)
await assert.rejects(lstat(installed), { code: 'ENOENT' })
await mkdir(profile, { mode: 0o700 })
await run('/usr/bin/ditto', [released, installed], { timeout: 120_000 })
const electronInode = await getInode(installed)
const rendererHash = await digest(join(released, renderer))
const original = JSON.parse(
  await readFile(new URL('../../tests/fixtures/equipment-e2e.tbc', import.meta.url), 'utf8'),
)
const { fixture } = await seedReleasedElectronSave(
  join(installed, binary),
  profile,
  original,
  process.env,
)

// No capture/testing switches. The mounted installer must run its ordinary entry.
const child = spawn(await realpath(installer), [], { stdio: ['ignore', 'inherit', 'inherit'] })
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

const nativeInode = await getInode(installed)
assert.notEqual(nativeInode, electronInode)
assert.equal(await digest(join(installed, binary)), await digest(receiver))
const archives = (await readdir(applications)).filter((name) =>
  name.startsWith('.tavern-born-upgrade-'),
)
assert.equal(archives.length, 1)
const archived = join(applications, archives[0], 'Tavern-Born.app')
assert.equal(await getInode(archived), electronInode)
assert.equal(await digest(join(archived, renderer)), rendererHash)
const backup = JSON.parse(
  await readFile(join(profile, 'tauri-migration', 'library-backup.json'), 'utf8'),
)
assert.deepEqual(backup.payload.characters, [fixture])

let opened = false
for (let attempt = 0; attempt < 30 && !opened; attempt += 1) {
  const result = await run('/usr/sbin/lsof', ['-a', '-d', 'txt', '-t', join(installed, binary)], {
    timeout: 10_000,
  }).catch((error) => {
    if (error.code !== 1) throw error
  })
  opened = /^\d+$/m.test(result?.stdout ?? '')
  if (!opened) await delay(500)
}
assert(opened, 'LaunchServices did not start the verified app at its installed path.')
console.log(
  'The mounted installer backed up the released save, replaced the app in place, and opened the verified native executable.',
)
