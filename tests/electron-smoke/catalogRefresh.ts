import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { _electron as electron, expect, type Page, test } from '@playwright/test'
import { readPersistedCharacters } from '../e2e/helpers/startup'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  authorManagedClassSpellFixture,
  makeManagedClassSpellFixtures,
} from '../fixtures/managedClassSpellFixtures'

const source = 'https://catalog-refresh.example.test/rules'
const unreachable = 'https://catalog-offline.example.test/rules'
const characterName = 'Saved Catalog Worker Hero'

interface RefreshFixture {
  start: () => void
  requested: Promise<void>
  release: () => void
}
const fixtureKey = '__catalogRefreshFixture'

function catalogStamp(page: Page, damage = false) {
  return page.evaluate(
    (damage) =>
      new Promise<{
        generation: string
        contentFingerprint: string
        hasLookups: boolean
      }>((resolve, reject) => {
        const open = indexedDB.open('keyval-store')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const database = open.result
          const transaction = database.transaction('keyval', damage ? 'readwrite' : 'readonly')
          const store = transaction.objectStore('keyval')
          const key = 'tb:game-data-cache'
          const read = store.get(key)
          read.onsuccess = () => {
            const entry = read.result
            if (!entry) {
              reject(new Error('No accepted catalog cache.'))
              return
            }
            const { generation, contentFingerprint } = entry
            const { lookups, ...data } = entry.data
            if (damage) {
              store.put(
                { ...entry, data, generation: undefined, contentFingerprint: undefined },
                key,
              )
              store.delete('tb:game-data-cache-generation')
            }
            transaction.oncomplete = () =>
              resolve({ generation, contentFingerprint, hasLookups: Boolean(lookups) })
          }
          transaction.onabort = () => reject(transaction.error)
          transaction.addEventListener('complete', () => database.close())
        }
      }),
    damage,
  )
}

async function holdCatalogDatabase(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('keyval-store')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('keyval', 'readwrite')
          const store = tx.objectStore('keyval')
          let held = true
          Reflect.set(window, 'releaseCatalogDatabase', () => {
            held = false
          })
          tx.oncomplete = () => db.close()
          const hold = () => {
            const request = store.get('tb:game-data-cache-generation')
            request.onsuccess = () => {
              if (held) hold()
              resolve()
            }
          }
          hold()
        }
      }),
  )
  return () => page.evaluate(() => Reflect.get(window, 'releaseCatalogDatabase')())
}

test.skip(!existsSync(resolve('resources/srd/manifest.json')), 'requires the Included SRD')

function launchCatalogApp(userDataDirectory: string) {
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[0] !== 'ELECTRON_RUN_AS_NODE' && entry[1] !== undefined,
    ),
  )
  return electron.launch({
    chromiumSandbox: process.platform === 'win32',
    args: ['.', `--user-data-dir=${userDataDirectory}`],
    env: environment,
  })
}

test('reports a moved local folder and keeps the accepted catalog', async ({
  browserName: _browserName,
}, testInfo) => {
  test.setTimeout(60_000)
  const root = testInfo.outputPath('rules')
  await mkdir(root, { recursive: true })
  await writeFile(
    join(root, 'feats.json'),
    JSON.stringify({ feat: [{ name: 'Local Feat', source: 'TEST' }] }),
  )
  const app = await launchCatalogApp(testInfo.outputPath('user-data'))
  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] })
    }, root)
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Get started' }).click({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('link', { name: 'Game Data', exact: true }).click()
    await page.getByRole('button', { name: 'Add additional content' }).click()
    await page.getByRole('tab', { name: 'This Computer' }).click()
    await page.getByRole('button', { name: 'Browse folders' }).click()
    await expect(page.getByText('Found 1 feat.')).toBeVisible()
    await page.getByRole('button', { name: 'Add additional content' }).click()
    await expect(page.getByTestId('game-data-status')).toHaveText('Additional Content Loaded')
    const accepted = await catalogStamp(page)

    await rename(root, testInfo.outputPath('moved-rules'))
    await page.getByRole('button', { name: 'Check for updates' }).click()
    await expect(
      page.getByText('The selected data folder is unavailable.', { exact: true }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Apply game data update' })).toHaveCount(0)
    expect(await catalogStamp(page)).toEqual(accepted)
  } finally {
    await app.close()
  }
})

test('records exact spell withdrawal and restoration only on approved catalog activation', async ({
  browserName: _browserName,
}, testInfo) => {
  test.setTimeout(75_000)
  const spell = JSON.parse(readFileSync('tests/fixtures/managedClassSourceSpell.json', 'utf8'))
  const app = await launchCatalogApp(testInfo.outputPath('user-data'))
  try {
    await app.evaluate(
      ({ session }, { source, spell }) => {
        let included = true
        Reflect.set(globalThis, 'setMindSliverAvailable', (available: boolean) => {
          included = available
        })
        session.defaultSession.protocol.handle('https', (request) => {
          const root = `${source}/data/`
          const headers = { 'access-control-allow-origin': '*' }
          if (request.url === `${root}spells/index.json`)
            return Response.json({ TCE: 'spells-tce.json' }, { headers })
          if (request.url === `${root}spells/spells-tce.json`)
            return Response.json({ spell: included ? [spell] : [] }, { headers })
          if (request.url === `${root}feats.json`)
            return Response.json(
              { feat: [{ name: 'Persistent Catalog Feat', source: 'TEST' }] },
              { headers },
            )
          return new Response(null, { headers, status: 404 })
        })
      },
      { source, spell },
    )
    const page = await app.firstWindow()
    page.setDefaultTimeout(10_000)
    await page.getByRole('button', { name: 'Get started' }).click({ timeout: 30_000 })
    const openSettings = async () => {
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.getByRole('link', { name: 'Game Data', exact: true }).click()
    }
    await openSettings()
    await page.getByRole('button', { name: 'Add additional content' }).click()
    await page.getByLabel('Web Address').fill(source)
    await expect(page.getByText(/Found .*1 spell/)).toBeVisible()
    await page.getByRole('button', { name: 'Add additional content' }).click()
    await expect(page.getByTestId('game-data-status')).toHaveText('Additional Content Loaded')

    const wizard = { name: 'Wizard', source: 'PHB', levels: 1 }
    const character = authorManagedClassSpellFixture(
      makeCharacterFixture({
        name: 'Sage of the Catalog',
        background: 'Acolyte',
        classProgression: [wizard],
        allowedSources: ['PHB', 'TCE'],
      }),
      makeManagedClassSpellFixtures(),
      [
        {
          owner: wizard,
          domain: 'class-cantrip',
          gain: 1,
          policy: 'ignore-class-list',
          targets: [{ name: 'Mind Sliver', source: 'TCE' }],
        },
      ],
    )
    await page.getByRole('button', { name: 'Characters', exact: true }).click()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Import' }).first().click()
    await (await chooser).setFiles({
      name: 'catalog-sage.tbc',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(character)),
    })
    await page.getByRole('heading', { level: 3, name: character.name }).click()
    const limited = page.getByRole('dialog', { name: 'Additional content unavailable' })
    const activeName = page.getByRole('banner').getByText(character.name, { exact: true })
    await expect(activeName.or(limited).first()).toBeVisible()
    if (await limited.isVisible())
      await limited.getByRole('button', { name: 'Open with limited access' }).click()
    await expect(activeName).toBeVisible()
    await openSettings()
    const apply = page.getByRole('button', { name: 'Apply game data update' })
    const save = page.getByRole('button', { name: 'Save character' })
    const editor = page.getByRole('button', { name: 'Editor', exact: true })
    const editName = async (name: string) => {
      await editor.click()
      await page.getByRole('link', { name: 'Characteristics', exact: true }).click()
      await page.getByPlaceholder('Character name').fill(name)
    }
    for (const [available, order] of [
      [false, 1],
      [true, 2],
    ] as const) {
      const before = await catalogStamp(page)
      await app.evaluate(
        (_electron, available) => Reflect.get(globalThis, 'setMindSliverAvailable')(available),
        available,
      )
      await page.getByRole('button', { name: 'Check for updates' }).click()
      await expect(apply).toBeVisible()
      expect(await catalogStamp(page)).toEqual(before)
      const [staged] = (await readPersistedCharacters(page)) as Array<typeof character>
      expect(staged.history?.entries.length ?? 0).toBe(order - 1)
      if (!available) {
        await editName('Sage before withdrawal')
        await openSettings()
        await expect(apply).toBeDisabled()
        const release = await holdCatalogDatabase(page)
        try {
          await save.click()
          await expect(apply).toBeDisabled()
        } finally {
          await release()
        }
        await expect(apply).toBeEnabled()
        await apply.click()
      } else {
        const release = await holdCatalogDatabase(page)
        try {
          await apply.click()
          await page.evaluate(() => {
            window.location.hash = '/details/characteristics'
          })
          await expect(
            page
              .locator('#app-interactive-content')
              .getByText('Applying game data…', { exact: true }),
          ).toBeAttached()
          await expect(page.getByPlaceholder('Character name')).toHaveCount(0)
        } finally {
          await release()
        }
        await page.getByPlaceholder('Character name').fill('Sage after restoration')
        await save.click()
        await expect(save).toBeDisabled()
      }
      await expect
        .poll(async () => (await catalogStamp(page)).generation)
        .not.toBe(before.generation)
      const [saved] = (await readPersistedCharacters(page)) as Array<typeof character>
      expect(saved.name).toBe(available ? 'Sage after restoration' : 'Sage before withdrawal')
      expect(saved.managedClassSpellChoices).toEqual(character.managedClassSpellChoices)
      expect(saved.history?.entries).toHaveLength(order)
      expect(saved.history?.entries[order - 1]).toMatchObject({
        actor: 'catalog',
        order,
        before: { name: 'Mind Sliver', source: 'TCE', available: !available },
        after: { name: 'Mind Sliver', source: 'TCE', available },
      })
    }
  } finally {
    await app.close()
  }
})

test('imports verified working content and keeps it when a strict refresh fails', async ({
  browserName: _browserName,
}, testInfo) => {
  test.setTimeout(60_000)
  const app = await launchCatalogApp(testInfo.outputPath('user-data'))
  try {
    await app.evaluate(({ session }, address) => {
      session.defaultSession.protocol.handle('https', (request) => {
        const root = `${address}/data/`
        if (!request.url.startsWith(root)) return new Response(null, { status: 404 })
        const resources: Record<string, unknown> = {
          'feats.json': { feat: [{ name: 'Working Feat', source: 'TEST' }] },
          'class/index.json': { Guardian: 'class-guardian.json' },
          'class/class-guardian.json': {
            class: [{ name: 'Guardian', source: 'TEST' }],
            subclass: [
              {
                name: 'Broken Order',
                shortName: 'Broken Order',
                source: 'TEST',
                className: 'Guardian',
                classSource: 'TEST',
                additionalSpells: [{ prepared: { 3: ['Absent Spell|TEST'] } }],
              },
            ],
          },
        }
        const headers = { 'access-control-allow-origin': '*' }
        const path = request.url.slice(root.length)
        return path in resources
          ? Response.json(resources[path], { headers })
          : new Response(null, { headers, status: 404 })
      })
    }, source)
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Get started' }).click({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('link', { name: 'Game Data', exact: true }).click()
    await page.getByRole('button', { name: 'Add additional content' }).click()
    await page.getByLabel('Web Address').fill(source)
    await expect(page.getByText('Found 1 class and 1 feat.')).toBeVisible()
    const includedFeat = page.getByText('1 feat', { exact: true })
    await expect(includedFeat).toBeHidden()
    await page.getByText('Show details', { exact: true }).click()
    await expect(includedFeat).toBeVisible()
    await expect(page.getByText('Some content has been skipped.')).toBeVisible()
    const reason = page.getByText(
      'Broken Order (TEST) for Guardian (TEST). Requires Absent Spell (TEST).',
    )
    await expect(reason).toBeHidden()
    await page.getByText('Skipped content', { exact: true }).click()
    await expect(reason).toBeVisible()
    const status = page.getByTestId('game-data-status')
    await expect(status).toHaveText('SRD Content Only')
    await page.getByRole('button', { name: 'Import working content' }).click()
    await expect(status).toHaveText('Additional Content Loaded')
    const accepted = await catalogStamp(page)
    await page.getByRole('button', { name: 'Check for updates' }).click()
    await expect(page.getByText('Source check failed', { exact: true })).toBeVisible()
    await expect(page.getByText(/Broken Order \(TEST\) needs the spell Absent Spell/)).toBeVisible()
    expect(await catalogStamp(page)).toEqual(accepted)
    await expect(page.getByRole('button', { name: 'Import working content' })).toHaveCount(0)

    const bell = page.getByRole('button', { name: /^Notifications(?:, new activity)?$/ })
    await bell.press('Enter')
    const history = page.getByRole('dialog', { name: 'Notifications', exact: true })
    await history.getByRole('button', { name: 'Details: Using saved game data' }).press('Enter')
    const details = page.getByRole('dialog', { name: 'Using saved game data', exact: true })
    await expect(details).toContainText('Your last loaded catalog is still available.')
    await details.getByRole('link', { name: 'Open Game Data' }).press('Enter')
    await expect(page).toHaveURL(/#\/settings\?section=data#game-data-update$/)
    await expect(details).toBeHidden()
    await expect(page.getByRole('region', { name: 'Game Data', exact: true })).toBeFocused()
    await page.getByRole('button', { name: 'Check for updates' }).click()
    await expect(page.getByText('Source check failed', { exact: true })).toBeVisible()
    await expect(bell).toHaveAccessibleName('Notifications')
    await bell.press('Enter')
    await expect(
      history.getByRole('button', { name: 'Details: Using saved game data' }),
    ).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('opens the wizard and a saved Builder character during catalog refresh', async ({
  browserName: _browserName,
}, testInfo) => {
  test.setTimeout(90_000)
  const app = await launchCatalogApp(testInfo.outputPath('user-data'))
  const original = { name: 'Catalog Worker Test Spell', source: 'PHB', level: 1 }
  const updated = Array.from({ length: 6000 }, (_, index) => ({
    name: `Catalog Worker Spell ${index}`,
    source: 'PHB',
    level: 1,
    entries: ['Added for the catalog refresh test.'],
  }))

  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(10_000)
    await app.evaluate(
      ({ session }, { fixtureKey, source, unreachable, original, updated }) => {
        let changed = false
        let release: () => void = () => {}
        let acknowledge: () => void = () => {}
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        const requested = new Promise<void>((resolve) => {
          acknowledge = resolve
        })
        const fixture: RefreshFixture = {
          start: () => {
            changed = true
          },
          requested,
          release,
        }
        Object.assign(globalThis, { [fixtureKey]: fixture })
        session.defaultSession.protocol.handle('https', async (request) => {
          if (request.url.startsWith(`${unreachable}/`)) return Response.error()
          const base = `${source}/data/`
          if (!request.url.startsWith(base)) return new Response(null, { status: 404 })
          const path = request.url.slice(base.length)
          const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' }
          if (path === 'spells/index.json')
            return Response.json({ PHB: 'spells-probe.json' }, { headers })
          if (path === 'spells/spells-probe.json') {
            if (changed) {
              acknowledge()
              await gate
            }
            return Response.json(
              { spell: changed ? [original, ...updated] : [original] },
              { headers },
            )
          }
          return new Response(null, { headers, status: 404 })
        })
      },
      { fixtureKey, source, unreachable, original, updated },
    )

    await page.getByRole('button', { name: 'Get started' }).click({ timeout: 30_000 })
    const status = page.getByTestId('game-data-status')
    await expect(status).toHaveText('SRD Content Only')
    expect(
      await app.evaluate(({ app }) =>
        app.getAppMetrics().some(({ name }) => name === 'Tavern Born Catalog'),
      ),
    ).toBe(true)

    const rejectedRoot = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const api = window.electronAPI
          const id = crypto.randomUUID()
          const unsubscribe = api.onCatalogMessage((message) => {
            if (message.kind !== 'error' || message.id !== id) return
            unsubscribe()
            resolve(message.error)
          })
          api.sendCatalogMessage({
            kind: 'run',
            id,
            command: {
              kind: 'prepare',
              config: { type: 'local', path: 'unapproved-catalog-root', isValid: false },
            },
          })
        }),
    )
    expect(rejectedRoot).toContain('Select the local data directory first.')

    const imported = JSON.parse(readFileSync('tests/fixtures/equipment-e2e.tbc', 'utf8'))
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Import' }).first().click()
    await (await chooser).setFiles({
      name: 'catalog-refresh-hero.tbc',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ ...imported, name: characterName, background: 'Acolyte', equipment: [] }),
      ),
    })
    await expect(page.getByRole('heading', { level: 3, name: characterName })).toBeVisible()

    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('link', { name: 'Game Data', exact: true }).click()
    await page.getByRole('button', { name: 'Add additional content' }).click()
    const address = page.getByLabel('Web Address')
    await address.fill(unreachable)
    await expect(page.getByText(/Couldn’t (check|find) game data at this address/)).toBeVisible()
    const failedFile = page.getByText('Could not read class/index.json — Failed to fetch')
    await expect(failedFile).toBeHidden()
    await page.getByText('Show details', { exact: true }).click()
    await expect(failedFile).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add additional content' })).toBeDisabled()
    await expect(status).toHaveText('SRD Content Only')
    await address.fill(source)
    await expect(page.getByText('Found 1 spell.')).toBeVisible()
    await expect(page.getByText('1 spell', { exact: true })).toBeHidden()
    await page.getByText('Show details', { exact: true }).click()
    await expect(page.getByText('1 spell', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Add additional content' }).click()
    await expect(status).toHaveText('Additional Content Loaded', { timeout: 30_000 })

    const accepted = await catalogStamp(page)
    await page.getByRole('button', { name: 'Check for updates' }).click()
    await expect(page.getByText('Game data is up to date')).toBeVisible()
    expect(await catalogStamp(page)).toEqual(accepted)

    await app.evaluate(
      (_electron, key) => (Reflect.get(globalThis, key) as RefreshFixture).start(),
      fixtureKey,
    )
    await page.reload()
    // The recent successful check is still fresh. Trigger a refresh without waiting a day.
    await expect(status).toHaveText('Additional Content Loaded')
    await page.getByRole('button', { name: 'Check for updates' }).click()
    await expect(status).toHaveText('Checking for game data updates')
    await app.evaluate(
      (_electron, key) => (Reflect.get(globalThis, key) as RefreshFixture).requested,
      fixtureKey,
    )
    await page.getByRole('button', { name: 'Characters' }).click()

    const wizardStarted = performance.now()
    await page.getByRole('button', { name: 'Create character' }).first().click()
    const wizard = page.getByRole('dialog', { name: 'Create new character' })
    await expect(wizard.getByLabel('Character Name')).toBeEditable()
    const wizardMs = performance.now() - wizardStarted
    await expect(status).toHaveText('Checking for game data updates')
    await page.keyboard.press('Escape')
    await expect(wizard).toBeHidden()

    const builderStarted = performance.now()
    await page.getByRole('heading', { level: 3, name: characterName }).click()
    await page.getByRole('button', { name: 'Editor', exact: true }).click()
    await expect(page.getByRole('complementary', { name: 'Editor navigation' })).toBeVisible()
    const builderMs = performance.now() - builderStarted
    await expect(
      page
        .getByRole('region', { name: 'Character overview' })
        .getByRole('heading', { name: characterName, exact: true }),
    ).toBeVisible()
    await expect(status).toHaveText('Checking for game data updates')
    await page.evaluate(() => {
      let previous = performance.now()
      let maximumGap = 0
      const timer = window.setInterval(() => {
        const now = performance.now()
        maximumGap = Math.max(maximumGap, now - previous)
        previous = now
      }, 16)
      Object.assign(window, {
        catalogRefreshFrameGap: () => {
          window.clearInterval(timer)
          return maximumGap
        },
      })
    })
    await app.evaluate(
      (_electron, key) => (Reflect.get(globalThis, key) as RefreshFixture).release(),
      fixtureKey,
    )

    const update = page.getByRole('link', { name: 'Game data update available' })
    await expect(update).toBeVisible({ timeout: 30_000 })
    const maximumTimerGapMs = await page.evaluate(() =>
      Reflect.get(window, 'catalogRefreshFrameGap')(),
    )
    expect(await catalogStamp(page)).toEqual(accepted)
    await expect(page.getByRole('complementary', { name: 'Editor navigation' })).toBeVisible()
    await update.click()
    await page.getByRole('button', { name: 'Apply game data update' }).click()
    await expect(status).toHaveText('Additional Content Loaded')
    await expect(update).toBeHidden()

    // Isolate cache repair on the final reload from another background update check.
    const startupCheck = page
      .getByRole('region', { name: 'Game Data', exact: true })
      .getByRole('switch')
    await expect(startupCheck).toBeChecked()
    await startupCheck.click()
    await expect(startupCheck).not.toBeChecked()

    const applied = await catalogStamp(page, true)
    expect(applied.contentFingerprint).not.toBe(accepted.contentFingerprint)
    await page.reload()
    await expect(status).toHaveText('Additional Content Loaded')
    const repaired = await catalogStamp(page)
    expect(repaired.hasLookups).toBe(true)
    expect(repaired.contentFingerprint).toBe(applied.contentFingerprint)
    expect(repaired.generation).not.toBe(applied.generation)
    await testInfo.attach('interaction-timings', {
      contentType: 'application/json',
      body: JSON.stringify({ wizardMs, builderMs, maximumTimerGapMs }),
    })
  } finally {
    await app
      .evaluate(
        (_electron, key) => (Reflect.get(globalThis, key) as RefreshFixture | undefined)?.release(),
        fixtureKey,
      )
      .catch(() => undefined)
    await app.close()
  }
})
