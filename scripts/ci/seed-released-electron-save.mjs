import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'

export async function seedReleasedElectronSave(executable, profile, fixture, env) {
  const boot = spawn(executable, [`--user-data-dir=${profile}`, '--remote-debugging-port=0'], {
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const closed = once(boot, 'close')
  void closed.catch(() => undefined)
  const timer = setTimeout(() => boot.kill('SIGKILL'), 120_000)
  let browser
  try {
    const deadline = Date.now() + 30_000
    let port
    while (Date.now() < deadline && boot.exitCode === null && boot.signalCode === null) {
      const report = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error
        return ''
      })
      const [line] = report.split('\n')
      if (/^\d+$/.test(line)) {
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
    await page.getByRole('button', { name: 'Get started', exact: true }).click({ timeout: 30_000 })
    const name = 'Released Apple Silicon Migration Hero'
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Import' }).first().click({ timeout: 30_000 }),
    ])
    await chooser.setFiles({
      name: 'published-dmg.tbc',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ ...fixture, name, background: 'Acolyte', equipment: [] }),
      ),
    })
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
    const devtools = await browser.newBrowserCDPSession()
    void devtools.send('Browser.close').catch(() => undefined)
    assert.deepEqual(await closed, [0, null])
    return { fixture: saved.characters[0], revision: saved.revision }
  } finally {
    clearTimeout(timer)
    if (boot.exitCode === null && boot.signalCode === null) boot.kill('SIGKILL')
    await closed.catch(() => undefined)
    await browser?.close().catch(() => undefined)
  }
}
