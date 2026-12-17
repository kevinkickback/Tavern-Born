import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'

export async function seedReleasedElectronSave(
  executable,
  profile,
  fixture,
  env,
  prior,
  {
    portableWindows = false,
    reopenOnly = false,
    offline = false,
    fixtureName,
    macQuit = false,
    importFile,
    beforeQuit,
  } = {},
) {
  const readDevToolsReport = () =>
    readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch((error) => {
      if (error.code !== 'ENOENT' && !(portableWindows && error.code === 'EBUSY')) throw error
      return ''
    })
  const previousEndpoint = await readDevToolsReport()
  const profileArguments = portableWindows
    ? [
        '--proxy-server=http://127.0.0.1:9',
        '--disable-background-networking',
        '--disable-backgrounding-occluded-windows',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
      ]
    : [
        `--user-data-dir=${profile}`,
        ...(offline
          ? ['--proxy-server=http://127.0.0.1:9', '--disable-background-networking']
          : []),
      ]
  const boot = spawn(executable, [...profileArguments, '--remote-debugging-port=0'], {
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const closed = once(boot, 'close')
  void closed.catch(() => undefined)
  let timedOut = false
  const timer = setTimeout(
    () => {
      timedOut = true
      boot.kill('SIGKILL')
    },
    portableWindows ? 150_000 : 120_000,
  )
  let browser
  try {
    const deadline = Date.now() + 30_000
    let port
    while (Date.now() < deadline && boot.exitCode === null && boot.signalCode === null) {
      const report = await readDevToolsReport()
      const [line, socket] = report.split('\n')
      if (
        report !== previousEndpoint &&
        /^\d+$/.test(line) &&
        socket?.startsWith('/devtools/browser/')
      ) {
        port = Number(line)
        break
      }
      await delay(100)
    }
    assert(
      port > 0 && port < 65_536,
      'The published Electron app did not open its fixture profile.',
    )
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 30_000 })
    const context = browser.contexts()[0]
    const page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 30_000 }))
    await expect(page).toHaveTitle(/Tavern Born/i, { timeout: 30_000 })
    assert.match(await page.evaluate(() => location.href), /\/Resources\/app\.asar\/dist\//i)
    let name = 'Released Apple Silicon Migration Hero'
    if (portableWindows) name = 'Released Windows Portable Migration Hero'
    if (prior) name = 'Revised Apple Silicon Migration Hero'
    if (fixtureName) name = fixtureName
    if (reopenOnly || importFile) name = fixture.name
    if (prior || reopenOnly) {
      await expect(
        page.getByRole('heading', { level: 3, name: fixture.name, exact: true }),
      ).toBeVisible({ timeout: 30_000 })
      if (!reopenOnly) {
        await reviseFixtureInReleasedApp(page, { id: fixture.id, prior, name })
        await page.reload()
      }
    } else {
      const welcome = page.getByRole('button', { name: 'Get started', exact: true })
      const importButton = page.getByRole('button', { name: 'Import', exact: true }).first()
      if (portableWindows) {
        try {
          await page.bringToFront()
          await welcome.click({ timeout: 60_000 })
        } catch (error) {
          const startup = await Promise.race([
            page
              .evaluate(async () => ({
                visibility: document.visibilityState,
                desktopBridge: Boolean(window.electronAPI),
                bundledManifest: await Promise.race([
                  window.electronAPI?.getBundledManifest().then(
                    (manifest) => manifest.packId,
                    (error) => String(error).slice(0, 300),
                  ),
                  new Promise((resolve) => setTimeout(() => resolve('unavailable'), 500)),
                ]),
                databaseNames: (await indexedDB.databases()).map(({ name }) => name),
                welcomeSeen: localStorage.getItem('tb:bundled-srd-intro:v1') === '1',
                dialogs: [...document.querySelectorAll('[role="dialog"]')].map((dialog) => ({
                  heading: dialog.querySelector('h1,h2')?.textContent?.trim(),
                  busy: dialog.getAttribute('aria-busy'),
                  status: dialog.querySelector('[role="status"]')?.textContent?.trim(),
                })),
              }))
              .catch(() => null),
            delay(3_000, null, { ref: false }),
          ])
          throw new Error(
            `The released Windows app did not reach its library: ${JSON.stringify(startup)}`,
            {
              cause: error,
            },
          )
        }
      } else {
        await welcome.click({ timeout: 30_000 })
      }
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        importButton.click({ timeout: 30_000 }),
      ])
      await chooser.setFiles(
        importFile ?? {
          name: portableWindows ? 'published-portable.tbc' : 'published-dmg.tbc',
          mimeType: 'application/json',
          buffer: Buffer.from(
            JSON.stringify({ ...fixture, name, background: 'Acolyte', equipment: [] }),
          ),
        },
      )
      if (importFile) {
        const report = page.getByRole('dialog', { name: 'Character import' })
        await expect(report).toContainText('1 imported · 0 failed.', { timeout: 30_000 })
        await report.getByRole('button', { name: 'Done', exact: true }).click()
      }
    }
    await expect(page.getByRole('heading', { level: 3, name, exact: true })).toBeVisible({
      timeout: 30_000,
    })
    let saved
    await expect
      .poll(
        async () => {
          saved = await page.evaluate(async () => {
            const db = await new Promise((resolve, reject) => {
              const request = indexedDB.open('keyval-store')
              request.onsuccess = () => resolve(request.result)
              request.onerror = () => reject(request.error)
            })
            try {
              const store = db.transaction('keyval', 'readonly').objectStore('keyval')
              const read = (key) =>
                new Promise((resolve, reject) => {
                  const request = store.get(key)
                  request.onsuccess = () => resolve(request.result)
                  request.onerror = () => reject(request.error)
                })
              const [library, revision] = await Promise.all([
                read('character-storage'),
                read('character-storage-revision'),
              ])
              return { characters: library?.state?.characters, revision }
            } finally {
              db.close()
            }
          })
          return saved?.characters?.map((character) => character.name)
        },
        { timeout: 15_000 },
      )
      .toEqual([name])
    assert.equal(typeof saved.revision, 'string')
    if (prior) {
      assert.notEqual(saved.revision, prior)
      assert.equal(saved.characters[0].id, fixture.id)
    }
    if (portableWindows && !reopenOnly) {
      await page.evaluate(() => localStorage.setItem('tb.theme.accent', 'rose'))
    }
    if (macQuit) await page.evaluate(() => window.electronAPI.setUnsavedChanges(false))
    await beforeQuit?.(page)
    const devtools = await browser.newBrowserCDPSession()
    void devtools.send('Browser.close').catch(() => undefined)
    let terminatedFixture = false
    if (macQuit) {
      assert.equal(process.platform, 'darwin')
      // A shared macOS app may remain resident after closing its window.
      // The fixture is already persisted and the installer must recover it
      // from disk after the exact spawned process has exited.
      await Promise.race([closed, delay(4_000, undefined, { ref: false })])
      if (boot.exitCode === null && boot.signalCode === null) {
        terminatedFixture = boot.kill('SIGKILL')
      }
    }
    const exit = await closed
    assert(!timedOut, 'The released fixture exceeded its runtime limit.')
    if (terminatedFixture && exit[1] === 'SIGKILL') {
      console.log('Stopped the disposable Mac fixture after verifying its saved library.')
    } else {
      assert.deepEqual(exit, [0, null])
    }
    return { fixture: saved.characters[0], revision: saved.revision }
  } finally {
    clearTimeout(timer)
    if (boot.exitCode === null && boot.signalCode === null) boot.kill('SIGKILL')
    await closed.catch(() => undefined)
    await browser?.close().catch(() => undefined)
  }
}

function reviseFixtureInReleasedApp(page, expected) {
  return page.evaluate(async ({ id, prior, name }) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('keyval-store')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const transaction = db.transaction('keyval', 'readwrite')
      const finished = new Promise((resolve, reject) => {
        transaction.oncomplete = resolve
        transaction.onabort = () => reject(transaction.error)
      })
      void finished.catch(() => undefined)
      const store = transaction.objectStore('keyval')
      const read = (key) =>
        new Promise((resolve, reject) => {
          const request = store.get(key)
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const [library, revision] = await Promise.all([
        read('character-storage'),
        read('character-storage-revision'),
      ])
      const [saved, ...other] = library?.state?.characters ?? []
      if (revision !== prior || saved?.id !== id || other.length) {
        throw new Error('The released app did not reopen the exact staged source character.')
      }
      store.put(
        { ...library, state: { ...library.state, characters: [{ ...saved, name }] } },
        'character-storage',
      )
      store.put(crypto.randomUUID(), 'character-storage-revision')
      await finished
    } finally {
      db.close()
    }
  }, expected)
}
