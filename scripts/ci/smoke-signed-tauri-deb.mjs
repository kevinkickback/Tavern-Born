import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { seedReleasedElectronSave } from './seed-released-electron-save.mjs'
import {
  exportEditedLibrary,
  fixtureProxyEnv,
  nativeWindow,
  rehearseSignedUpdate,
} from './smoke-tauri-appimage-update.mjs'

const [scratch, baseline, successor, feed, ...extra] = process.argv.slice(2)
assert(process.platform === 'linux' && process.getuid() !== 0)
assert(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted')
assert(process.env.GITHUB_EVENT_NAME === 'pull_request' && !extra.length)
assert.equal(dirname(await realpath(scratch)), await realpath(process.env.RUNNER_TEMP))
for (const path of [baseline, successor, feed]) assert.equal(dirname(await realpath(path)), scratch)

const run = promisify(execFile)
const native = '/usr/bin/tavern-born'
const released = '/opt/Tavern-Born/tavern-born'
const retained = '/var/lib/tavern-born/electron-rollback/1.1.0/opt/Tavern-Born/tavern-born'
const home = join(scratch, 'home')
const config = join(home, 'config')
const profile = join(config, 'tavern-born')
const data = join(home, 'data')
const cache = join(home, 'cache')
const temp = join(home, 'tmp')
const tools = join(home, 'bin')
const installLog = join(home, 'package-installed')
const marker = join(data, 'com.tavernborn.app', 'electron-debian-transfer-v1')
const sealPath = join(data, 'com.tavernborn.app', 'electron-library-activation.json')
await mkdir(home, { mode: 0o700 })
await Promise.all(
  [profile, data, cache, temp, tools].map((path) => mkdir(path, { recursive: true, mode: 0o700 })),
)
const offline = {
  ...process.env,
  ...fixtureProxyEnv('http://127.0.0.1:9'),
  HOME: home,
  XDG_CONFIG_HOME: config,
  XDG_DATA_HOME: data,
  XDG_CACHE_HOME: cache,
  TMPDIR: temp,
  GDK_BACKEND: 'x11',
}

async function installedVersion() {
  return (await run('/usr/bin/dpkg-query', ['-W', `-f=\${Version}`, 'tavern-born'])).stdout
}

async function packageVersion(path) {
  assert.equal(
    (await run('/usr/bin/dpkg-deb', ['-f', path, 'Package'])).stdout.trim(),
    'tavern-born',
  )
  return (await run('/usr/bin/dpkg-deb', ['-f', path, 'Version'])).stdout.trim()
}

const candidate = await packageVersion(baseline)
const next = await packageVersion(successor)
assert.equal(JSON.parse(await readFile(feed, 'utf8')).version, next)
assert.equal(await installedVersion(), '1.1.0')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const originalBinary = hash(await readFile(released))
const fixture = JSON.parse(await readFile('tests/fixtures/equipment-e2e.tbc', 'utf8'))
const saved = await seedReleasedElectronSave(released, profile, fixture, offline, undefined, {
  offline: true,
  fixtureName: 'Released Debian Migration Hero',
})
await run('/usr/bin/sudo', ['-n', '/usr/bin/dpkg', '-i', baseline], { timeout: 120_000 })
assert.equal(await installedVersion(), candidate)
assert.equal(hash(await readFile(retained)), originalBinary)

// Begin with the same no-argument launch the installed desktop entry uses.
const first = spawn(native, [], { env: offline, stdio: 'inherit' })
const closed = once(first, 'close')
void closed.catch(() => undefined)
try {
  assert.equal(await nativeWindow(native, offline, 'deb'), first.pid)
} finally {
  first.kill()
  const kill = setTimeout(() => first.kill('SIGKILL'), 5000)
  try {
    await closed
  } finally {
    clearTimeout(kill)
  }
}
assert.match(await readFile(marker, 'utf8'), /^\d+:\d+\n$/)
const fingerprint = async (path) => ({
  hash: hash(await readFile(path)),
  updated: (await stat(path, { bigint: true })).mtimeNs,
})
const originalMarker = await fingerprint(marker)
const { id } = JSON.parse(await readFile(sealPath, 'utf8'))
assert.match(id, /^[a-f0-9-]{36}$/)
const backup = join(dirname(sealPath), 'electron-debian-backups', `${id}.json`)
const originalSeal = await fingerprint(sealPath)
const originalBackup = await fingerprint(backup)
const { payload } = JSON.parse(await readFile(backup, 'utf8'))
assert.deepEqual(payload.characters, [saved.fixture])
const legacyOnlyName = 'Edited in Electron After the Debian Transfer'
const later = await seedReleasedElectronSave(
  retained,
  profile,
  saved.fixture,
  offline,
  saved.revision,
  { offline: true, fixtureName: legacyOnlyName },
)
assert.equal(later.fixture.id, saved.fixture.id)
assert.equal(later.fixture.name, legacyOnlyName)

const exported = join(home, 'after-migration.tbclib')
let restoredCharacter

// Exercise the native package-manager handoff with only the known successor admitted.
// GitHub's headless runner cannot answer the actual desktop PolicyKit prompt.
await writeFile(
  join(tools, 'pkexec'),
  [
    '#!/bin/sh',
    'set -eu',
    '{ [ "$#" -eq 3 ] && [ "$1" = dpkg ] && [ "$2" = -i ]; } || exit 1',
    'case "$3" in "$TMPDIR"/tauri_deb_update*/package.deb) ;; *) exit 1 ;; esac',
    '{ [ -f "$3" ] && [ ! -L "$3" ] && /usr/bin/cmp -s -- "$3" "$TB_REHEARSAL_DEB"; } || exit 1',
    '/usr/bin/sudo -n /usr/bin/dpkg -i "$TB_REHEARSAL_DEB"',
    'printf "installed\\n" >> "$TB_REHEARSAL_INSTALL_LOG"',
    '',
  ].join('\n'),
  { flag: 'wx', mode: 0o700 },
)
await Promise.all(
  ['sudo', 'zenity', 'kdialog'].map((name) =>
    writeFile(join(tools, name), '#!/bin/sh\nexit 1\n', { flag: 'wx', mode: 0o700 }),
  ),
)
await rehearseSignedUpdate({
  installed: native,
  baseline: join(scratch, `extracted-${candidate}`, native.slice(1)),
  successor,
  successorExecutable: join(scratch, `extracted-${next}`, native.slice(1)),
  feed,
  env: {
    ...offline,
    PATH: `${tools}:${process.env.PATH}`,
    TB_REHEARSAL_DEB: successor,
    TB_REHEARSAL_INSTALL_LOG: installLog,
    GTK_USE_PORTAL: '0',
  },
  home,
  character: saved.fixture,
  transfer: { id: payload.id, digest: hash(JSON.stringify(payload)) },
  legacyOnlyName,
  format: 'deb',
  async verifyInstall(updated) {
    assert.equal(await installedVersion(), updated ? next : candidate)
    if (updated) assert.equal(await readFile(installLog, 'utf8'), 'installed\n')
    else await assert.rejects(readFile(installLog), { code: 'ENOENT' })
  },
  async afterColdReopen(driver, receipt) {
    restoredCharacter = await exportEditedLibrary(
      driver,
      'Edited in Tauri After the Debian Transfer',
      exported,
      receipt,
    )
  },
})
assert.deepEqual(await fingerprint(marker), originalMarker)
assert.deepEqual(await fingerprint(sealPath), originalSeal)
assert.deepEqual(await fingerprint(backup), originalBackup)
assert.equal(hash(await readFile(retained)), originalBinary)
assert.equal(restoredCharacter?.id, saved.fixture.id)

const recoveryConfig = join(home, 'recovery-config')
const recoveryProfile = join(recoveryConfig, 'tavern-born')
await mkdir(recoveryProfile, { recursive: true, mode: 0o700 })
const recoveryEnv = { ...offline, XDG_CONFIG_HOME: recoveryConfig }
const restored = await seedReleasedElectronSave(
  retained,
  recoveryProfile,
  restoredCharacter,
  recoveryEnv,
  undefined,
  { offline: true, importFile: exported },
)
assert.equal(restored.fixture.id, restoredCharacter.id)
const reopened = await seedReleasedElectronSave(
  retained,
  recoveryProfile,
  restored.fixture,
  recoveryEnv,
  undefined,
  { offline: true, reopenOnly: true },
)
assert.deepEqual(reopened, restored)
console.log(
  'The original backup and transfer stayed intact. The later Tauri edit exported and cold-reopened in a separate released Electron v1.1.0 profile.',
)
