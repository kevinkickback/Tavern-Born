import { readFile, writeFile } from 'node:fs/promises'
import { PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import { expect, test } from '@playwright/test'
import type { Spell5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { homebrewPackFixture } from '../fixtures/homebrewPackFixture'
import { openCharacterFromHome, seedAppState } from './helpers/startup'

test('large homebrew library opens, switches details, searches and previews bundle contents', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1500, height: 950 })
  await page.goto('/')
  const character = makeCharacterFixture({
    name: 'Homebrew spell check',
    originSystem: '2024',
    raceSource: 'XPHB',
    backgroundSource: 'XPHB',
    classProgression: [{ name: 'Wizard', source: 'XPHB', levels: 20 }],
    allowedSources: [],
  })
  await seedAppState(page, {
    sourcePath: 'large-homebrew',
    currentCache: true,
    characters: [character],
    gameData: process.env.TB_HOMEBREW_BASE_FILE
      ? JSON.parse(await readFile(process.env.TB_HOMEBREW_BASE_FILE, 'utf8'))
      : makeGameDataFixture({ classes: [makeClassFixture({ source: 'XPHB' })] }),
  })
  await page.reload()
  if (process.env.TB_HOMEBREW_WORKER) {
    await page.evaluate(async () => {
      const path = '/src/lib/5etools/catalogWebTransport.ts'
      const { installWebCatalogWorker } = await import(/* @vite-ignore */ path)
      const unavailable = () => Promise.reject(new Error('No native reads in this browser fixture'))
      installWebCatalogWorker({
        readBundled: unavailable,
        readLocal: unavailable,
        begin: unavailable,
        verify: unavailable,
        end() {},
      })
      // Measure steady-state edit work separately from cold worker/module startup.
      const clientPath = '/src/lib/5etools/catalogClient.ts'
      const client = await import(/* @vite-ignore */ clientPath)
      await client.warmHomebrewPreparation(new AbortController().signal)
    })
  }
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  const library = page.getByRole('region', { name: 'My homebrew' })
  const raw = process.env.TB_HOMEBREW_PROFILE_FILE
    ? await readFile(process.env.TB_HOMEBREW_PROFILE_FILE, 'utf8')
    : JSON.stringify({
        _meta: homebrewPackFixture._meta,
        spell: Array.from({ length: 618 }, (_, index) => ({
          ...homebrewPackFixture.spell[0],
          name: `Large Spell ${String(index).padStart(4, '0')}`,
          entries: [
            `Description for spell ${index}. ${'Original performance fixture prose. '.repeat(40)}`,
          ],
        })),
      })
  const document = JSON.parse(raw) as { _meta: { sources: { full: string }[] }; spell: Spell5e[] }
  const client = await page.context().newCDPSession(page)
  await client.send('Profiler.enable')
  await client.send('Profiler.start')
  const times: Record<string, number> = {}
  let started = performance.now()
  const chooser = page.waitForEvent('filechooser')
  await library.getByRole('button', { name: 'Import', exact: true }).click()
  await (await chooser).setFiles({
    name: 'large-spells.json',
    mimeType: 'application/json',
    buffer: Buffer.from(raw),
  })
  const dialog = page.getByRole('dialog', { name: 'Review homebrew import' })
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(library.getByRole('heading', { name: 'Spells (618)', exact: true })).toBeVisible()
  await expect(
    library.getByRole('list', { name: 'Homebrew content packs' }).locator('img'),
  ).toHaveCount(0)
  await expect(library).not.toContainText('618 reference-only')
  times.importAndBundleMs = performance.now() - started
  started = performance.now()
  await library.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  const list = library.getByRole('list', { name: 'Homebrew entries' })
  await expect(library.getByRole('status').filter({ hasText: '618 entries' })).toBeVisible()
  expect(await list.getByRole('listitem').count()).toBeLessThan(80)
  times.entriesMs = performance.now() - started
  for (const index of [0, 1, 2]) {
    started = performance.now()
    const row = list
      .getByRole('listitem')
      .filter({ has: page.locator('[data-entry-name]', { hasText: document.spell[index].name }) })
    await row.locator('button[aria-pressed]').click()
    await expect(
      library
        .getByRole('region', { name: 'Homebrew details' })
        .getByText(document.spell[index].name, { exact: true }),
    ).toBeVisible()
    times[`selection${index}Ms`] = performance.now() - started
  }
  const edge = list.locator('li[data-index]').last()
  const edgeIndex = Number(await edge.getAttribute('data-index'))
  await edge.locator('button[aria-pressed]').focus()
  for (let step = 0; step < 8; step++) {
    await page.keyboard.press('Tab')
    const current = await page.evaluate(() =>
      window.document.activeElement?.closest('li')?.getAttribute('data-index'),
    )
    if (Number(current) === edgeIndex + 1) break
  }
  await expect
    .poll(() =>
      page.evaluate(() =>
        Number(window.document.activeElement?.closest('li')?.getAttribute('data-index')),
      ),
    )
    .toBe(edgeIndex + 1)
  const scroll = list.locator('..')
  await scroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  const finalName = [...document.spell]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    .slice(-1)[0].name
  await expect(list.locator('[data-entry-name]').filter({ hasText: finalName })).toBeVisible()
  await expect(
    library
      .getByRole('region', { name: 'Homebrew details' })
      .getByText(document.spell[2].name, { exact: true }),
  ).toBeVisible()
  const search = library.getByRole('searchbox', { name: 'Search homebrew' }).first()
  await search.fill(document.spell[617].name)
  await expect(
    list.locator('[data-entry-name]').filter({ hasText: document.spell[617].name }),
  ).toBeVisible()
  await search.fill('')
  started = performance.now()
  await page.reload()
  if (process.env.TB_HOMEBREW_WORKER) {
    await page.evaluate(async () => {
      const path = '/src/lib/5etools/catalogWebTransport.ts'
      const { installWebCatalogWorker } = await import(/* @vite-ignore */ path)
      const unavailable = () => Promise.reject(new Error('No native reads in this browser fixture'))
      installWebCatalogWorker({
        readBundled: unavailable,
        readLocal: unavailable,
        begin: unavailable,
        verify: unavailable,
        end() {},
      })
      // Measure steady-state edit work separately from cold worker/module startup.
      const clientPath = '/src/lib/5etools/catalogClient.ts'
      const client = await import(/* @vite-ignore */ clientPath)
      await client.warmHomebrewPreparation(new AbortController().signal)
    })
  }
  await expect(library.getByRole('status').filter({ hasText: '618 entries' })).toBeVisible()
  await expect(list.locator('[data-entry-name]').first()).toBeVisible()
  times.persistedReloadMs = performance.now() - started
  const firstRow = list
    .getByRole('listitem')
    .filter({ has: page.locator('[data-entry-name]', { hasText: document.spell[0].name }) })
  await firstRow.locator('[data-homebrew-action="edit"]').click()
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  await editor.getByRole('tab', { name: 'JSON', exact: true }).click()
  const entryJson = JSON.parse(
    await editor.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  expect(entryJson.spell).toHaveLength(1)
  expect(entryJson.spell[0].name).toBe(document.spell[0].name)
  expect(Object.keys(entryJson).sort()).toEqual(['_meta', 'spell'])
  const { profile } = await client.send('Profiler.stop')
  await testInfo.attach('cpu-profile', {
    body: JSON.stringify(profile),
    contentType: 'application/json',
  })
  await testInfo.attach('interaction-timings', {
    body: JSON.stringify(times, null, 2),
    contentType: 'application/json',
  })
  await writeFile(testInfo.outputPath('cpu-profile.json'), JSON.stringify(profile))
  await writeFile(testInfo.outputPath('interaction-timings.json'), JSON.stringify(times, null, 2))
  await page.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await library.getByRole('button', { name: 'New spell', exact: true }).click()
  const newEditor = page.getByRole('region', { name: 'Homebrew editor' })
  await newEditor.getByLabel('Name', { exact: true }).fill('Library Performance Spark')
  await newEditor
    .getByLabel('Rules text', { exact: true })
    .fill('A spark checks adding to a large library.')
  // The new spell starts with no class list; assign it through the scoped JSON editor.
  await newEditor.getByRole('tab', { name: 'JSON', exact: true }).click()
  const jsonInput = newEditor.getByRole('textbox', { name: 'Entry JSON text' })
  const newJson = JSON.parse(await jsonInput.inputValue())
  newJson.spell[0].classes = { fromClassList: [{ name: 'Wizard', source: 'XPHB' }] }
  await jsonInput.fill(JSON.stringify(newJson, null, 2))
  await expect(newEditor.getByText('Saved on this device', { exact: true })).toBeVisible()
  started = performance.now()
  await client.send('Profiler.start')
  await newEditor.getByRole('button', { name: 'Add spell', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Updating content', exact: true })).toBeVisible()
  await expect(newEditor.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled({
    timeout: 15000,
  })
  const addProfile = await client.send('Profiler.stop')
  await writeFile(testInfo.outputPath('add-cpu-profile.json'), JSON.stringify(addProfile.profile))
  times.addEntryMs = performance.now() - started
  expect(times.addEntryMs).toBeLessThan(15000)
  await page.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await search.fill('Library Performance Spark')
  const added = list.getByRole('listitem').filter({ hasText: 'Library Performance Spark' })
  await expect(added).toBeVisible()
  started = performance.now()
  await added.getByRole('button', { name: 'Delete Library Performance Spark', exact: true }).click()
  const deletion = page.getByRole('alertdialog')
  await page.evaluate(() => {
    const state = window as Window & { contentUpdatePainted?: boolean }
    const observer = new MutationObserver(() => {
      if (window.document.querySelector('[data-content-update]'))
        requestAnimationFrame(() => {
          state.contentUpdatePainted = !!window.document.querySelector('[data-content-update]')
        })
    })
    observer.observe(window.document.body, { childList: true, subtree: true })
  })
  await deletion.getByRole('button', { name: 'Delete entry', exact: true }).click()
  await expect(deletion).toHaveCount(0, { timeout: 15000 })
  await expect(page.getByRole('dialog', { name: 'Updating content', exact: true })).toHaveCount(0)
  times.deleteEntryMs = performance.now() - started
  expect(
    await page.evaluate(
      () => (window as Window & { contentUpdatePainted?: boolean }).contentUpdatePainted,
    ),
  ).toBe(true)
  await expect(added).toHaveCount(0)
  await search.fill('')
  await expect(library.getByRole('status').filter({ hasText: '618 entries' })).toBeVisible()
  await writeFile(testInfo.outputPath('mutation-timings.json'), JSON.stringify(times, null, 2))
  await page.goto('/#/')
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/sources?view=homebrew')
  const enabled = page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button')
    .filter({ hasText: document._meta.sources[0].full })
  await expect(enabled).toHaveAttribute('aria-pressed', 'false')
  await enabled.click()
  await expect(enabled).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/#/spells')
  await page.getByRole('tab', { name: /Bonus/ }).click()
  await page.getByRole('button', { name: /^Add spells/ }).click()
  const picker = page.getByRole('dialog', { name: 'Add bonus spells' })
  const candidates = [
    document.spell.find((row) => row.subschools?.includes('ritual')),
    document.spell.find((row) =>
      row.duration?.some((duration) => duration.duration?.type === 'week'),
    ),
  ].filter(Boolean)
  const selected = candidates.length
    ? candidates.filter((spell): spell is Spell5e => !!spell)
    : [document.spell[617]]
  for (const spell of selected) {
    await picker.getByRole('textbox', { name: /Search/ }).fill(spell.name)
    await picker.getByText(spell.name, { exact: true }).click()
  }
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  for (const spell of selected)
    await expect(
      page
        .getByRole('region', { name: /Bonus Spells/ })
        .getByRole('button', { name: spell.name, exact: true }),
    ).toBeVisible()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await page.goto('/#/character-sheet/2024/official')
  await page.getByRole('button', { name: 'Generate preview', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const pdf = await PDFDocument.load(await readFile((await (await download).path())!))
  const printed = pdf
    .getForm()
    .getFields()
    .filter((field): field is PDFTextField => field instanceof PDFTextField)
    .map((field) => field.getText())
    .join('\n')
  for (const spell of selected) expect(printed).toContain(spell.name)
  console.log(JSON.stringify(times))
})
