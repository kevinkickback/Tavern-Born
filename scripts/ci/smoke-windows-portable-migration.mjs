import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../../', import.meta.url))
const backupFolder = 'Tavern Born Electron Backups'

async function requireAbsent(path) {
  await assert.rejects(stat(path), { code: 'ENOENT' })
}

async function seedElectron(source, work) {
  const fixture = JSON.parse(await readFile(join(root, 'tests/fixtures/equipment-e2e.tbc'), 'utf8'))
  const character = { ...fixture, name: 'Windows Portable Migration Hero' }
  await mkdir(source)
  await writeFile(join(work, 'fixture.html'), '<!doctype html><meta charset="utf-8">')
  await writeFile(
    join(work, 'seed.cjs'),
    `const { app, BrowserWindow } = require('electron');
      const { join } = require('node:path');
      const saved = ${JSON.stringify(character)};
      app.setPath('userData', process.argv[2]);
      app.setPath('sessionData', process.argv[2]);
      app.whenReady().then(async () => {
        const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
        await win.loadFile(join(__dirname, 'fixture.html'));
        await win.webContents.executeJavaScript(\`(async () => {
          const request = indexedDB.open('keyval-store');
          request.onupgradeneeded = () => request.result.createObjectStore('keyval');
          const db = await new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const transaction = db.transaction('keyval', 'readwrite');
          const store = transaction.objectStore('keyval');
          store.put({ version: 0, state: { characters: [\${JSON.stringify(saved)}] } }, 'character-storage');
          store.put('portable-original-revision', 'character-storage-revision');
          await new Promise((resolve, reject) => {
            transaction.oncomplete = resolve;
            transaction.onabort = () => reject(transaction.error);
          });
          db.close();
          localStorage.setItem('tb.theme.accent', 'rose');
        })()\`);
        win.webContents.session.flushStorageData();
        setTimeout(() => app.exit(0), 600);
      }).catch(error => { console.error(error); app.exit(1); });`,
  )
  const electron = join(root, 'node_modules/electron/dist/electron.exe')
  await run(electron, [join(work, 'seed.cjs'), source], { windowsHide: true, timeout: 30_000 })
  return { characters: [character], revision: 'portable-original-revision', accent: 'rose' }
}

async function checkLaunch(executable, completed) {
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
      if (diagnostics.includes('Tavern Born paused the portable save transfer')) {
        throw new Error(diagnostics)
      }
      if (
        await stat(completed).then(
          () => true,
          () => false,
        )
      ) {
        const { stdout } = await run(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `$app = Get-Process -Id ${child.pid}; if ($app.MainWindowTitle -eq 'Tavern Born') { if ($app.CloseMainWindow()) { 'closed' } }`,
          ],
          { windowsHide: true, timeout: 10_000 },
        )
        if (stdout.trim() === 'closed') {
          const timeout = setTimeout(() => child.kill(), 10_000)
          try {
            assert.deepEqual(await closed, [0, null], diagnostics)
          } finally {
            clearTimeout(timeout)
          }
          return
        }
      }
      await delay(400)
    }
    throw new Error(`The ordinary Windows launch did not finish the save transfer. ${diagnostics}`)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed.catch(() => {})
  }
}

async function probe(executable) {
  const child = spawn(executable, ['--probe-electron-profile'], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const closed = once(child, 'close')
  void closed.catch(() => {})
  child.stdin.on('error', () => {})
  const frame = Buffer.from('{"committed":true}')
  const header = Buffer.alloc(4)
  header.writeUInt32BE(frame.length)
  child.stdin.end(Buffer.concat([header, frame]))
  const timeout = setTimeout(() => child.kill(), 25_000)
  try {
    const parts = []
    for await (const chunk of child.stdout) parts.push(chunk)
    assert.deepEqual(await closed, [0, null])
    const digest = createHash('sha256').update(frame).digest('hex')
    const receipt = new RegExp(
      `^TAVERN_BORN_HANDOFF_PROBE_V1 ${digest} ([a-f0-9-]{36}) ([a-f0-9]{64}) ([a-f0-9-]{36}) ([1-9][0-9]*)\\n$`,
    ).exec(Buffer.concat(parts).toString())
    assert(receipt, 'The native receiver did not reopen the committed transfer')
    await run(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$wait = [Diagnostics.Stopwatch]::StartNew(); while ((Get-Process -Id ${receipt[4]} -ErrorAction SilentlyContinue).ProcessName -eq 'msedgewebview2') { if ($wait.Elapsed.TotalSeconds -ge 15) { throw 'The WebView2 process did not exit.' }; Start-Sleep -Milliseconds 100 }`,
      ],
      { windowsHide: true, timeout: 20_000 },
    )
    return receipt.slice(1, 4)
  } finally {
    clearTimeout(timeout)
  }
}

export async function smokePortableMigration(
  executable,
  roaming,
  local,
  work,
  seed = seedElectron,
) {
  const source = join(roaming, 'tavern-born')
  const destination = join(local, 'com.tavernborn.app')
  const completed = join(destination, '.electron-portable-migrated-v1')
  const backups = join(local, backupFolder)
  for (const path of [source, destination, backups]) await requireAbsent(path)
  const expected = await seed(source, work)
  const database = join(source, 'IndexedDB', 'file__0.indexeddb.leveldb')
  const current = (await readFile(join(database, 'CURRENT'), 'utf8')).trim()
  const original = await readFile(join(database, current))

  await checkLaunch(executable, completed)
  const saved = (await readdir(backups)).filter((file) => file.startsWith('library-backup-'))
  assert.equal(saved.length, 1)
  const bytes = await readFile(join(backups, saved[0]), 'utf8')
  const backup = JSON.parse(bytes)
  assert.equal(backup.revision, expected.revision)
  assert.deepEqual(backup.payload.characters, expected.characters)
  if (expected.accent) {
    assert.equal(
      backup.payload.playerState['desktop-migration-local-preferences-v1']['tb.theme.accent'],
      expected.accent,
    )
  }
  const digest = createHash('sha256').update(JSON.stringify(backup.payload)).digest('hex')
  assert.equal(saved[0], `library-backup-${digest}.json`)

  // Run the normal entry twice and check the same committed library and retained backup.
  const first = await probe(executable)
  assert.deepEqual(first.slice(0, 2), [backup.payload.id, digest])
  await checkLaunch(executable, completed)
  assert.deepEqual(await probe(executable), first)
  assert.deepEqual(
    (await readdir(backups)).filter((file) => file.startsWith('library-backup-')),
    saved,
  )
  assert.equal(await readFile(join(backups, saved[0]), 'utf8'), bytes)
  assert.deepEqual(await readFile(join(database, current)), original)
  console.log(
    'The Windows ZIP backed up and reopened its Electron save through an ordinary launch.',
  )
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [archive, ...extra] = process.argv.slice(2)
  const { APPDATA, GITHUB_ACTIONS, LOCALAPPDATA, RUNNER_ENVIRONMENT } = process.env
  assert(
    process.platform === 'win32' &&
      GITHUB_ACTIONS === 'true' &&
      RUNNER_ENVIRONMENT === 'github-hosted',
  )
  assert(
    archive && !extra.length && [APPDATA, LOCALAPPDATA].every((path) => path && isAbsolute(path)),
  )
  const work = await mkdtemp(join(LOCALAPPDATA, 'tavern-born-portable-'))
  const extracted = join(work, 'archive')
  await mkdir(extracted)
  await run('tar.exe', ['-xf', resolve(archive), '-C', extracted], {
    windowsHide: true,
    timeout: 60_000,
  })
  await smokePortableMigration(join(extracted, 'Tavern-Born.exe'), APPDATA, LOCALAPPDATA, work)
}
