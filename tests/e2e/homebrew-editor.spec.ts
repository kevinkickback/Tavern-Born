import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeSpellFixture,
} from '../fixtures/gameDataFixtures'
import { homebrewPackFixture } from '../fixtures/homebrewPackFixture'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
  waitForHomebrewWork,
} from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { seedAppState } from './helpers/startup'

test('creates standalone entries, reopens local work, saves independently and manages optional bundles', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1450, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'entry-first-library',
    characters: [],
    gameData: makeGameDataFixture({
      classes: [makeClassFixture({ source: 'XPHB' })],
      spells: [makeSpellFixture({ name: 'Light', source: 'XPHB' })],
      itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }],
      sources: [{ abbreviation: 'XPHB', group: 'core', name: 'Player’s Handbook' }],
    }),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  const library = page.getByRole('region', { name: 'My homebrew' })
  const entries = library.getByRole('list', { name: 'Homebrew entries' })
  await expect(
    library.getByRole('tab', { name: 'Individual Entries', exact: true }),
  ).toHaveAttribute('aria-selected', 'true')
  await library.getByRole('button', { name: 'New spell', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const form = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')
  const name = form.getByLabel('Name', { exact: true })
  await name.fill('Lantern Spark')
  await form
    .getByLabel('Rules text', { exact: true })
    .fill('A {@b brilliant} spark lights the way. See {@spell Light|XPHB}.')
  await expect(preview.getByRole('heading', { name: 'Lantern Spark', exact: true })).toBeVisible()
  await expect(preview.getByText('brilliant', { exact: true })).toHaveJSProperty(
    'tagName',
    'STRONG',
  )
  await expect(preview.locator('[data-hover-type=spell]')).toHaveCSS(
    'text-decoration-style',
    'dotted',
  )
  await form.getByRole('combobox', { name: 'Search class printings' }).fill('Wizard')
  await page.getByRole('option', { name: 'Wizard (XPHB)', exact: true }).click()
  await form.getByRole('button', { name: 'Add class', exact: true }).click()
  await form.locator('summary').filter({ hasText: 'Authors and credits' }).click()
  await form.getByLabel('Authors', { exact: true }).fill('First author\nSecond author')
  await form.locator('summary').filter({ hasText: 'Source citation' }).click()
  const oversizedPage = '9'.repeat(400)
  await form.getByLabel('Page or section', { exact: true }).fill(oversizedPage)
  await workspace.getByRole('tab', { name: 'JSON', exact: true }).click()
  expect(
    JSON.parse(await workspace.getByRole('textbox', { name: 'Entry JSON text' }).inputValue())
      .spell[0].page,
  ).toBe(oversizedPage)
  await workspace.getByRole('tab', { name: 'Preview', exact: true }).click()
  await form.getByLabel('Page or section', { exact: true }).fill('24')
  await expect(preview).toContainText('p. 24')
  await form.getByLabel('Page or section', { exact: true }).fill('Revised Spells')
  await expect(preview).toContainText('Revised Spells')

  await workspace.getByRole('tab', { name: 'JSON', exact: true }).click()
  const creditsJson = workspace.getByRole('textbox', { name: 'Entry JSON text' })
  const credited = JSON.parse(await creditsJson.inputValue())
  expect(credited._meta.sources[0].authors).toEqual(['First author', 'Second author'])
  credited._meta.sources[0].authors = ['Revised author']
  expect(credited.spell[0].page).toBe('Revised Spells')
  credited.spell[0].page = '12–14'
  credited.spell[0].foundryAdvice = { ignored: true }
  credited.spell[0].conditionInflict = { ignoredIndex: true }
  const simpleEntries = credited.spell[0].entries
  credited.spell[0].entries = [
    ...simpleEntries,
    { type: 'image', href: { type: 'external', url: 'https://example.test/unused.webp' } },
    'Rules after the image.',
  ]
  credited.spell[0].fluff = {
    entries: ['Description beside ignored media.'],
    images: [{ ignored: true }],
  }
  await creditsJson.fill(JSON.stringify(credited, null, 2))
  await expect(form.getByLabel('Authors', { exact: true })).toHaveValue('Revised author')
  await expect(form.getByLabel('Page or section', { exact: true })).toHaveValue('12–14')
  await workspace.getByRole('tab', { name: 'Preview', exact: true }).click()
  await waitForHomebrewWork(page)
  await page.reload()
  await expect(name).toHaveValue('Lantern Spark')
  await expect(form.getByLabel('Page or section', { exact: true })).toHaveValue('12–14')
  await expect(preview).toContainText('Rules after the image.')
  await workspace.getByRole('tab', { name: 'JSON', exact: true }).click()
  const preserved = JSON.parse(await creditsJson.inputValue()).spell[0]
  expect(preserved.entries).toEqual(credited.spell[0].entries)
  expect(preserved.fluff).toEqual(credited.spell[0].fluff)
  // Return to simple rules for the form-edit/discard part of this journey.
  // Structured media stays editable through JSON rather than a lossy text field.
  const simpleDocument = JSON.parse(await creditsJson.inputValue())
  simpleDocument.spell[0].entries = simpleEntries
  await creditsJson.fill(JSON.stringify(simpleDocument, null, 2))
  await workspace.getByRole('tab', { name: 'Preview', exact: true }).click()
  await waitForHomebrewWork(page)
  await form.getByRole('button', { name: 'New spell', exact: true }).click()
  const leave = page.getByRole('alertdialog', { name: 'Save this spell before leaving?' })
  await leave.getByRole('button', { name: 'Save & leave', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Add this spell?' })
    .getByRole('button', { name: 'Add spell', exact: true })
    .click()
  await expect(name).toHaveValue('')
  await name.fill('Unfinished Ray')
  await form.getByLabel('Rules text', { exact: true }).fill('Not ready for the library.')
  await waitForHomebrewWork(page)
  await page
    .getByRole('complementary', { name: 'Homebrew navigation' })
    .getByRole('link', { name: 'My homebrew', exact: true })
    .click()
  await leave.getByRole('button', { name: 'Discard draft', exact: true }).click()
  await expect(entries.getByRole('listitem')).toHaveCount(1)
  // Retained recovery work can predate this explicit Save/Discard navigation policy.
  // Use current production draft creation to preserve the separate unfinished-row delete coverage.
  await page.evaluate(async () => {
    const draftPath = '/src/lib/homebrew/editorDraft.ts'
    const workflowPath = '/src/lib/homebrew/entryWorkflow.ts'
    const storePath = '/src/store/gameDataStore.ts'
    const { readEditorDrafts, saveEditorDraft } = await import(draftPath)
    const { startHomebrewEntry } = await import(workflowPath)
    const { useGameDataStore } = await import(storePath)
    const recovered = startHomebrewEntry(
      'spell',
      {
        name: 'Unfinished Ray',
        level: 1,
        school: 'A',
        time: [{ number: 1, unit: 'action' }],
        range: { type: 'point', distance: { type: 'self' } },
        duration: [{ type: 'instant' }],
        entries: ['Not ready for the library.'],
      },
      'one',
      useGameDataStore.getState().homebrewLibrary,
      await readEditorDrafts(),
    )
    await saveEditorDraft(recovered)
  })
  await page.reload()
  await expect(entries.getByRole('listitem')).toHaveCount(2)
  await expect(entries.getByRole('button', { name: /Lantern Spark In library/ })).toBeVisible()
  await expect(entries.getByRole('button', { name: /Unfinished Ray Draft/ })).toBeVisible()
  await entries.getByRole('button', { name: 'Edit Lantern Spark', exact: true }).click()
  await form.getByLabel('Rules text', { exact: true }).fill('Changed library text.')
  await waitForHomebrewWork(page)
  await page.reload()
  await expect(form.getByLabel('Rules text', { exact: true })).toHaveValue('Changed library text.')
  await workspace.getByRole('button', { name: 'Entry actions' }).click()
  await page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click()
  await expect(form.getByLabel('Rules text', { exact: true })).toHaveValue(
    'A {@b brilliant} spark lights the way. See {@spell Light|XPHB}.',
  )
  await form.getByLabel('Rules text', { exact: true }).fill('Updated spark.')
  await applyHomebrewEntry(page, 'Save changes')
  await page
    .getByRole('complementary', { name: 'Homebrew navigation' })
    .getByRole('link', { name: 'My homebrew', exact: true })
    .click()
  await entries.getByRole('button', { name: /Unfinished Ray Draft/ }).click()
  await expect(
    library
      .getByRole('region', { name: 'Homebrew details' })
      .getByRole('heading', { name: 'Unfinished Ray', exact: true })
      .first(),
  ).toBeVisible()
  await entries.getByRole('button', { name: 'Delete Unfinished Ray', exact: true }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Delete entry', exact: true })
    .click()
  await expect(entries.getByRole('listitem')).toHaveCount(1)
  await createHomebrewBundle(
    page,
    'Lantern Workshop',
    'LW',
    '2024',
    'Light and guidance for adventurous nights.',
  )
  await library.getByRole('button', { name: 'Choose homebrew type', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Spell', exact: true }).click()
  await name.fill('Bundle Beacon')
  await form.getByLabel('Rules text', { exact: true }).fill('A guiding beacon.')
  await form.getByRole('combobox', { name: 'Search class printings' }).fill('Wizard')
  await page.getByRole('option', { name: 'Wizard (XPHB)', exact: true }).click()
  await form.getByRole('button', { name: 'Add class', exact: true }).click()
  await applyHomebrewEntry(page, 'Add spell')
  await page
    .getByRole('complementary', { name: 'Homebrew navigation' })
    .getByRole('link', { name: 'My homebrew', exact: true })
    .click()
  await library.getByRole('tab', { name: 'Content Packs', exact: true }).click()
  const bundles = library.getByRole('list', { name: 'Homebrew content packs' })
  const bundle = bundles
    .locator('button[data-entry-selection]')
    .filter({ hasText: 'Lantern Workshop' })
  const row = bundle.locator('..')
  await expect(row).toContainText('Light and guidance for adventurous nights.')
  await expect(row.locator('[data-homebrew-action]')).toHaveCount(4)
  expect(
    await row
      .locator('[data-homebrew-action]')
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute('data-homebrew-action')),
      ),
  ).toEqual(['copy', 'export', 'edit', 'discard'])
  await expect(row.locator('img')).toHaveCount(0)
  await expect(bundle.locator('svg')).toBeVisible()
  await library.getByRole('searchbox', { name: 'Search content packs' }).fill('Beacon')
  await expect(bundles.getByRole('listitem')).toHaveCount(1)
  await library.getByRole('button', { name: 'Filter homebrew', exact: true }).click()
  await chooseSelectOption(library.getByRole('combobox', { name: 'Content type' }), 'Items')
  await expect(bundles.getByRole('listitem')).toHaveCount(0)
  await library
    .getByRole('group', { name: 'Homebrew filters' })
    .getByRole('button', { name: 'All', exact: true })
    .click()
  await expect(bundle).toBeVisible()
  await library.getByRole('button', { name: 'Filter homebrew', exact: true }).click()
  await library.getByRole('searchbox', { name: 'Search content packs' }).fill('')
  await bundle.click()
  await expect(library.getByRole('region', { name: 'Homebrew details' })).toContainText(
    'Light and guidance for adventurous nights.',
  )
  await page.screenshot({ path: testInfo.outputPath('my-homebrew-bundles.png') })
  const downloaded = page.waitForEvent('download')
  await row
    .getByRole('button', { name: 'Export content pack Lantern Workshop', exact: true })
    .click()
  await expect(
    page
      .getByRole('dialog', { name: 'Export Lantern Workshop' })
      .getByRole('heading', { name: 'Export Lantern Workshop', exact: true }),
  ).toBeFocused()
  await page
    .getByRole('dialog', { name: 'Export Lantern Workshop' })
    .getByRole('button', { name: 'Export saved versions' })
    .click()
  const file = await downloaded
  expect(JSON.parse(await readFile((await file.path())!, 'utf8')).spell[0].name).toBe(
    'Bundle Beacon',
  )
  await bundle.click()
  await library.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  await library.getByRole('button', { name: 'Filter homebrew', exact: true }).click()
  await chooseSelectOption(
    library.getByRole('combobox', { name: 'Content pack', exact: true }),
    'Lantern Workshop',
  )
  await library.getByRole('button', { name: 'Filter homebrew', exact: true }).click()
  await expect(entries.getByRole('listitem')).toHaveCount(1)
  await expect(entries).toContainText('Bundle Beacon')
  await library.getByRole('button', { name: 'Filter homebrew', exact: true }).click()
  await chooseSelectOption(
    library.getByRole('combobox', { name: 'Content pack', exact: true }),
    'All content packs',
  )
  await library.getByRole('button', { name: 'Filter homebrew', exact: true }).click()
  await entries.getByRole('button', { name: /Bundle Beacon In library/ }).click()
  await expect(
    library
      .getByRole('region', { name: 'Homebrew details' })
      .getByRole('heading', { name: 'Bundle Beacon', exact: true })
      .first(),
  ).toBeVisible()
  await page.setViewportSize({ width: 800, height: 900 })
  const compactTabs = library.getByRole('tablist', { name: 'Workspace pane' })
  await compactTabs.getByRole('tab', { name: 'My homebrew', exact: true }).click()
  await entries.getByRole('button', { name: /Bundle Beacon In library/ }).focus()
  await page.keyboard.press('Enter')
  await expect(library.getByRole('region', { name: 'Homebrew details' })).toBeFocused()
  await page.setViewportSize({ width: 1450, height: 900 })
  await page.screenshot({ path: testInfo.outputPath('my-homebrew-entries.png') })
  const bundleFilterLink = entries.getByRole('button', {
    name: 'Filter entries by Lantern Workshop content pack',
  })
  await bundleFilterLink.hover()
  await expect(bundleFilterLink).toHaveCSS('text-decoration-style', 'solid')
  await bundleFilterLink.click()
  await expect(
    library.getByRole('tab', { name: 'Individual Entries', exact: true }),
  ).toHaveAttribute('aria-selected', 'true')
  await expect(library.getByRole('tab', { name: 'Content Packs', exact: true })).toHaveAttribute(
    'aria-selected',
    'false',
  )
  await expect(entries.getByRole('listitem')).toHaveCount(1)
  await expect(entries).toContainText('Bundle Beacon')
  await expect(entries).not.toContainText('Lantern Spark')
  await expect(
    library.getByRole('button', { name: 'Clear bundle filter', exact: true }),
  ).toHaveCount(0)
  await expect(library.getByRole('button', { name: 'Source files', exact: true })).toHaveCount(0)
  await expect(entries.getByRole('listitem')).toHaveCount(1)
  await entries.getByRole('button', { name: 'Edit Bundle Beacon', exact: true }).click()
  await page.screenshot({ path: testInfo.outputPath('homebrew-spell-form.png') })
  await page.setViewportSize({ width: 800, height: 850 })
  await expect(
    workspace
      .getByRole('tablist', { name: 'Workspace pane' })
      .getByRole('tab', { name: 'Preview', exact: true }),
  ).toBeVisible()
  await workspace
    .getByRole('tablist', { name: 'Workspace pane' })
    .getByRole('tab', { name: 'Preview', exact: true })
    .click()
  await expect(preview.getByRole('heading', { name: 'Bundle Beacon', exact: true })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  )
  expect(overflow).toBe(false)
  await page.screenshot({ path: testInfo.outputPath('homebrew-form-compact.png') })
})

test('My homebrew pane header keeps actions inside its bounds at compact widths', async ({
  page,
}) => {
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'compact-homebrew-header',
    characters: [],
    gameData: makeGameDataFixture(),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  const library = page.getByRole('region', { name: 'My homebrew' })
  for (const width of [640, 480]) {
    await page.setViewportSize({ width, height: 900 })
    const header = library
      .getByRole('heading', { name: 'My homebrew view', level: 2, exact: true })
      .locator('..')
    const bounds = await header.boundingBox()
    expect(bounds).not.toBeNull()
    for (const label of ['Import', 'New spell', 'Choose homebrew type']) {
      const action = header.getByRole('button', { name: label, exact: true })
      await expect(action).toBeVisible()
      const box = await action.boundingBox()
      expect(box!.x).toBeGreaterThanOrEqual(bounds!.x)
      expect(box!.y).toBeGreaterThanOrEqual(bounds!.y)
      expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1)
      expect(box!.y + box!.height).toBeLessThanOrEqual(bounds!.y + bounds!.height + 1)
    }
    await header.getByRole('button', { name: 'Choose homebrew type', exact: true }).focus()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitem', { name: 'Spell', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(
      header.getByRole('button', { name: 'Choose homebrew type', exact: true }),
    ).toBeFocused()
  }
  await page.setViewportSize({ width: 800, height: 900 })
  const packsTab = library.getByRole('tab', { name: 'Content Packs', exact: true })
  await packsTab.click()
  const panel = library.getByRole('tabpanel', { name: 'Content Packs', exact: true })
  await expect(panel).toBeVisible()
  await expect(packsTab).toHaveAttribute('aria-controls', (await panel.getAttribute('id')) ?? '')
  const newPack = library.getByRole('button', { name: 'New content pack', exact: true })
  await newPack.focus()
  await page.keyboard.press('Enter')
  const create = page.getByRole('dialog', { name: 'Create content pack', exact: true })
  await expect(
    create.getByRole('heading', { name: 'Create content pack', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(create.getByLabel('Content pack name', { exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(newPack).toBeFocused()
})

test('opening editor pages does not create unfinished entries', async ({ page }) => {
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'editor-visit-no-draft',
    characters: [],
    gameData: makeGameDataFixture(),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  const navigation = page.getByRole('complementary', { name: 'Homebrew navigation' })
  for (const type of [
    'Spells',
    'Items',
    'Feats',
    'Backgrounds',
    'Species',
    'Subspecies',
    'Classes',
    'Subclasses',
    'Class Options',
    'Magic Variants',
    'Creatures',
    'Psionics',
  ]) {
    await navigation.getByRole('link', { name: type, exact: true }).click()
    await expect(
      page
        .getByRole('region', { name: 'Homebrew editor' })
        .getByRole('textbox', { name: 'Name', exact: true }),
    ).toHaveCount(0)
    await expect(
      page.getByRole('region', { name: 'Homebrew editor' }).getByRole('button', { name: /^New / }),
    ).toBeVisible()
  }
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await expect(
    page.getByRole('list', { name: 'Homebrew entries' }).getByRole('listitem'),
  ).toHaveCount(0)
  await page.reload()
  await expect(
    page.getByRole('list', { name: 'Homebrew entries' }).getByRole('listitem'),
  ).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Compendium references' })).toHaveCount(0)
})

test('bundle row editing manages membership, Undo and optional global deletion without preview controls', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'independent-memberships',
    characters: [],
    gameData: makeGameDataFixture({
      classes: [makeClassFixture({ source: 'XPHB' })],
      itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }],
    }),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  const library = page.getByRole('region', { name: 'My homebrew' })
  const picked = page.waitForEvent('filechooser')
  await library.getByRole('button', { name: 'Import', exact: true }).click()
  await (await picked).setFiles({
    name: 'workshop.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(homebrewPackFixture)),
  })
  const importing = page.getByRole('dialog', { name: 'Review homebrew import' })
  await expect(
    importing.getByRole('heading', { name: 'Review homebrew import', exact: true }),
  ).toBeFocused()
  await importing.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(importing).toBeHidden()
  const details = library.getByRole('region', { name: 'Homebrew details' })
  const bundleRows = library.getByRole('list', { name: 'Homebrew content packs' })
  const first = bundleRows.locator('button[data-entry-selection]').first()
  await first.click()
  await expect(details.getByRole('heading', { name: 'Details', exact: true })).toBeVisible()
  await expect(
    details.getByRole('button', {
      name: /^(Add existing entries|Create entry|Show bundle entries|Edit bundle)$/,
    }),
  ).toHaveCount(0)
  const firstName = await first.locator('[data-entry-name]').innerText()

  // Chained dialogs keep title focus and return to the stable page toolbar.
  await library.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  const individual = library
    .getByRole('list', { name: 'Homebrew entries' })
    .getByRole('listitem')
    .first()
  await individual.getByRole('button', { name: /^Add to content pack / }).click()
  const assigning = page.getByRole('dialog', { name: 'Add to content pack', exact: true })
  await expect(
    assigning.getByRole('heading', { name: 'Add to content pack', exact: true }),
  ).toBeFocused()
  await assigning.getByRole('button', { name: 'New content pack', exact: true }).click()
  const creating = page.getByRole('dialog', { name: 'Create content pack', exact: true })
  await expect(
    creating.getByRole('heading', { name: 'Create content pack', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(library.getByRole('button', { name: 'New spell', exact: true })).toBeFocused()
  await library.getByRole('tab', { name: 'Content Packs', exact: true }).click()
  await first.click()
  // Overflow menu actions must restore their persistent More trigger, not a removed menu item.
  await page.setViewportSize({ width: 480, height: 900 })
  await library
    .getByRole('tablist', { name: 'Workspace pane' })
    .getByRole('tab', { name: 'My homebrew', exact: true })
    .click()
  const more = first
    .locator('..')
    .getByRole('button', { name: `More actions for ${firstName}`, exact: true })
  for (const label of ['Edit content pack', 'Export content pack']) {
    await more.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: label, exact: true }).focus()
    await page.keyboard.press('Enter')
    const modal = page.getByRole('dialog', {
      name: label === 'Edit content pack' ? label : `Export ${firstName}`,
      exact: true,
    })
    await expect(
      modal.getByRole('heading', {
        name: label === 'Edit content pack' ? label : `Export ${firstName}`,
        exact: true,
      }),
    ).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
  }
  await page.setViewportSize({ width: 1600, height: 1000 })

  await first
    .locator('..')
    .getByRole('button', { name: `Duplicate ${firstName}`, exact: true })
    .click()
  await expect(bundleRows.getByRole('listitem')).toHaveCount(2)
  const edit = page.getByRole('dialog', { name: 'Edit content pack', exact: true })
  await first
    .locator('..')
    .getByRole('button', { name: `Edit content pack ${firstName}`, exact: true })
    .click()
  await expect(edit.getByRole('heading', { name: 'Edit content pack', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(edit.getByLabel('Content pack name', { exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  const editButton = first
    .locator('..')
    .getByRole('button', { name: `Edit content pack ${firstName}`, exact: true })
  await expect(editButton).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(edit.getByRole('heading', { name: 'Edit content pack', exact: true })).toBeFocused()
  await edit.getByRole('checkbox', { name: new RegExp(homebrewPackFixture.item[0].name) }).uncheck()
  await edit.getByRole('button', { name: 'Save content pack' }).click()
  await expect(edit).toBeHidden()
  await expect(
    details.getByRole('button', { name: homebrewPackFixture.item[0].name, exact: true }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(
    details.getByRole('button', { name: homebrewPackFixture.item[0].name, exact: true }),
  ).toBeVisible()
  await first
    .locator('..')
    .getByRole('button', { name: `Edit content pack ${firstName}`, exact: true })
    .click()
  await edit.getByLabel('Content pack name').fill('Travel collection')
  await edit.getByLabel('Description (optional)').fill('Saved entries for the road.')
  await edit.getByRole('checkbox', { name: new RegExp(homebrewPackFixture.item[0].name) }).uncheck()
  await edit.getByRole('button', { name: 'Save content pack' }).click()
  await expect(edit).toBeHidden()
  await expect(bundleRows).toContainText('Travel collection')
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = '/src/lib/storage/dataCache.ts'
        const { readStoredHomebrewLibrary } = await import(path)
        return (await readStoredHomebrewLibrary())?.bundles?.map(
          (bundle: { name: string }) => bundle.name,
        )
      }),
    )
    .toContain('Travel collection')
  await page.reload()
  const renamed = bundleRows
    .locator('button[data-entry-selection]')
    .filter({ hasText: 'Travel collection' })
  // The update overlay hides other dialogs before the durable save completes.
  await expect(renamed).toBeVisible()
  await expect(
    details.getByRole('button', { name: homebrewPackFixture.item[0].name, exact: true }),
  ).toHaveCount(0)
  await page.reload()
  await expect(renamed).toBeVisible()
  await renamed.click()
  await renamed
    .locator('..')
    .getByRole('button', { name: 'Edit content pack Travel collection', exact: true })
    .click()
  await expect(
    edit.getByRole('checkbox', { name: new RegExp(homebrewPackFixture.item[0].name) }),
  ).not.toBeChecked()
  await edit.getByRole('checkbox', { name: new RegExp(homebrewPackFixture.item[0].name) }).check()
  await edit.getByRole('button', { name: 'Save content pack' }).click()
  await expect(edit).toBeHidden()
  await renamed
    .locator('..')
    .getByRole('button', { name: 'Delete content pack Travel collection', exact: true })
    .click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm.getByRole('checkbox')).not.toBeChecked()
  await confirm.getByRole('button', { name: 'Delete content pack', exact: true }).click()
  await expect(confirm).toBeHidden()
  await expect(bundleRows.getByRole('listitem')).toHaveCount(1)
  await library.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  const entryRows = library.getByRole('list', { name: 'Homebrew entries' })
  await expect(entryRows.getByRole('listitem')).toHaveCount(2)
  await entryRows
    .getByRole('button', { name: `Delete ${homebrewPackFixture.item[0].name}`, exact: true })
    .click()
  await expect(confirm).toContainText('Content packs:')
  await confirm.getByRole('button', { name: 'Delete entry', exact: true }).click()
  await expect(confirm).toBeHidden()
  await expect(entryRows.getByRole('listitem')).toHaveCount(1)
  await page.reload()
  await expect(entryRows.getByRole('listitem')).toHaveCount(1)
  await library.getByRole('tab', { name: 'Content Packs', exact: true }).click()
  const last = bundleRows.locator('button[data-entry-selection]').first()
  const lastName = await last.locator('[data-entry-name]').innerText()
  await last
    .locator('..')
    .getByRole('button', { name: `Duplicate ${lastName}`, exact: true })
    .click()
  await expect(bundleRows.getByRole('listitem')).toHaveCount(2)
  await last
    .locator('..')
    .getByRole('button', { name: `Delete content pack ${lastName}`, exact: true })
    .click()
  await confirm.getByRole('checkbox').check()
  await expect(confirm).toContainText('Characters using this content:')
  await confirm
    .getByRole('button', { name: 'Delete content pack and entries', exact: true })
    .click()
  await expect(confirm).toBeHidden()
  await expect(bundleRows.getByRole('listitem')).toHaveCount(1)
  await library.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  await expect(entryRows.getByRole('listitem')).toHaveCount(0)
  await page.reload()
  await expect(entryRows.getByRole('listitem')).toHaveCount(0)
  await expect(library.getByRole('button', { name: 'Source files', exact: true })).toHaveCount(0)
  await expect(library.getByRole('button', { name: /Deleted entries/ })).toHaveCount(0)
  await page.reload()
  await expect(entryRows.getByRole('listitem')).toHaveCount(0)
  await expect(library.getByRole('button', { name: /Deleted entries/ })).toHaveCount(0)
})

test('keeps both typed feats visible with consistent bundle counts and working hover previews when one is reference-only', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 950 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'reported-reference-feat',
    characters: [],
    gameData: makeGameDataFixture(),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  const library = page.getByRole('region', { name: 'My homebrew' })
  const document = {
    _meta: {
      ...homebrewPackFixture._meta,
      sources: [
        { json: 'SampleFeats', full: 'Sample bundle', abbreviation: 'SF', version: '1.0.0' },
      ],
    },
    feat: [
      {
        name: 'Magically Gifted',
        source: 'SampleFeats',
        prerequisite: [{ spellcasting: true }],
        entries: ['A test of a spellcasting requirement.'],
      },
      {
        name: 'Whip Aficionado',
        source: 'SampleFeats',
        prerequisite: [{ other: 'Proficiency with whips' }],
        entries: ['A test of a preserved free-text requirement.'],
      },
    ],
  }
  const picked = page.waitForEvent('filechooser')
  await library.getByRole('button', { name: 'Import', exact: true }).click()
  await (await picked).setFiles({
    name: 'sample-feats.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(document)),
  })
  const importing = page.getByRole('dialog', { name: 'Review homebrew import' })
  await expect(importing).toContainText('1 feat')
  await expect(importing).toContainText('1 reference')
  await importing.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(importing).toBeHidden()
  const bundles = library.getByRole('list', { name: 'Homebrew content packs' })
  const bundle = bundles
    .locator('button[data-entry-selection]')
    .filter({ hasText: 'Sample bundle' })
  await expect(bundle).toContainText('2 feats')
  await bundle.click()
  const details = library.getByRole('region', { name: 'Homebrew details' })
  await expect(details.getByRole('heading', { name: 'Feats (2)', exact: true })).toBeVisible()
  await expect(details.getByRole('button', { name: 'Whip Aficionado', exact: true })).toHaveCount(1)
  await details.getByRole('button', { name: 'Whip Aficionado', exact: true }).hover()
  const hover = page.getByRole('dialog', { name: 'Whip Aficionado preview', exact: true })
  await expect(hover).toBeVisible()
  await expect(hover).toContainText('preserved free-text requirement')
  await expect(hover).toContainText('Reference only')
  await page.mouse.move(0, 0)
  await expect(hover).toBeHidden()
  await library.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  const entries = library.getByRole('list', { name: 'Homebrew entries' })
  await expect(entries.getByRole('listitem')).toHaveCount(2)
  await expect(
    entries.getByRole('button', { name: 'Whip Aficionado Reference only', exact: true }),
  ).toBeVisible()
  for (const [name, text] of [
    ['Magically Gifted', 'A test of a spellcasting requirement.'],
    ['Whip Aficionado', 'A test of a preserved free-text requirement.'],
  ]) {
    const summary = await entries
      .getByRole('listitem')
      .filter({ hasText: name })
      .locator('[data-entry-summary]')
      .boundingBox()
    if (!summary) throw new Error('Missing entry summary')
    // Use real pointer coordinates: the native selection button stretches over this text.
    await page.mouse.click(summary.x + 4, summary.y + 4)
    await expect(details).toContainText(text)
  }
  await expect(
    details.getByRole('button', { name: /^(Edit entry|View entry|Continue editing)$/ }),
  ).toHaveCount(0)
  const content = details.locator('article').first()
  const warning = details.getByText('This imported entry is preserved for reference.', {
    exact: false,
  })
  const contentBox = await content.boundingBox()
  const warningBox = await warning.boundingBox()
  expect(contentBox).not.toBeNull()
  expect(warningBox).not.toBeNull()
  expect(warningBox!.y).toBeGreaterThanOrEqual(contentBox!.y + contentBox!.height)
  await expect(warning).toBeVisible()
  await entries.getByRole('button', { name: 'View Whip Aficionado', exact: true }).click()
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  await expect(editor).toContainText('preserved as read-only')
  await expect(editor).toContainText('Proficiency with whips')
  await editor.getByRole('tab', { name: 'JSON', exact: true }).click()
  const json = editor.getByRole('textbox', { name: 'Entry JSON text' })
  const jsonPane = editor.getByRole('region', { name: 'Entry JSON', exact: true })
  const paneBox = await jsonPane.boundingBox()
  const textBox = await json.boundingBox()
  expect(textBox!.height).toBeGreaterThan(paneBox!.height * 0.6)
  await expect(jsonPane.locator('pre span.text-primary').first()).toBeVisible()
  const correctedJson = JSON.parse(await json.inputValue())
  delete correctedJson.feat[0].prerequisite
  correctedJson.feat[0].entries = ['A corrected reference entry.']
  await json.fill(JSON.stringify(correctedJson, null, 2))
  await expect(
    editor.getByRole('region', { name: 'Entry JSON', exact: true }).getByRole('status'),
  ).toContainText('homebrew checks passed')
  await editor.getByRole('tab', { name: 'Preview', exact: true }).click()
  await expect(editor).toContainText('A corrected reference entry.')
  await editor.getByRole('tab', { name: 'JSON', exact: true }).click()
  await json.fill('{')
  await expect(editor.getByRole('alert')).toContainText('last valid edit')
  await json.fill(JSON.stringify(correctedJson, null, 2))
  await applyHomebrewEntry(page, 'Save changes')
  await page
    .getByRole('complementary', { name: 'Homebrew navigation' })
    .getByRole('link', { name: 'My homebrew', exact: true })
    .click()
  await expect(
    entries.getByRole('button', { name: 'Edit Whip Aficionado', exact: true }),
  ).toBeVisible()
})

test('edits armor prerequisite alternatives in forms and JSON without losing weapon or other requirements', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1450, height: 950 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'armor-prerequisite-editor',
    characters: [],
    gameData: makeGameDataFixture(),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  await page
    .getByRole('complementary', { name: 'Homebrew navigation' })
    .getByRole('link', { name: 'Feats', exact: true })
    .click()
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  await editor.getByRole('button', { name: 'New feat', exact: true }).click()
  const form = editor.locator('[data-slot=split-pane-left]')
  await form.getByLabel('Name', { exact: true }).fill('Armored Sentinel')
  await form.getByLabel('Rules text', { exact: true }).fill('An armor prerequisite editor test.')
  await form.getByLabel('Minimum character level', { exact: true }).fill('4')
  await form.locator('summary').filter({ hasText: 'Additional requirements' }).click()
  await form.getByRole('button', { name: 'Add proficiency alternative', exact: true }).click()
  await chooseSelectOption(
    form.getByRole('combobox', { name: 'Armor proficiency alternative 1', exact: true }),
    'Medium armor',
  )
  await chooseSelectOption(
    form.getByRole('combobox', { name: 'Weapon proficiency alternative 1', exact: true }),
    'Martial weapons',
  )
  await form.getByRole('button', { name: 'Add proficiency alternative', exact: true }).click()
  await editor.getByRole('tab', { name: 'JSON', exact: true }).click()
  const json = editor.getByRole('textbox', { name: 'Entry JSON text' })
  await expect
    .poll(async () => JSON.parse(await json.inputValue()).feat[0].prerequisite)
    .toEqual([
      { level: 4, proficiency: [{ armor: 'medium', weapon: 'martial' }, { armor: 'shield' }] },
    ])
  const document = JSON.parse(await json.inputValue())
  document.feat[0].prerequisite[0].proficiency[0].armor = 'heavy'
  await json.fill(JSON.stringify(document, null, 2))
  await expect(
    form.getByRole('combobox', { name: 'Armor proficiency alternative 1', exact: true }),
  ).toContainText('Heavy armor')
  await editor.getByRole('tab', { name: 'Preview', exact: true }).click()
  await form.getByRole('button', { name: 'Remove proficiency alternative 2', exact: true }).click()
  await waitForHomebrewWork(page)
  await page.reload()
  await expect(
    form.getByRole('combobox', { name: 'Armor proficiency alternative 1', exact: true }),
  ).toContainText('Heavy armor')
  await expect(
    form.getByRole('combobox', { name: 'Weapon proficiency alternative 1', exact: true }),
  ).toContainText('Martial weapons')
  await expect(form.getByLabel('Minimum character level', { exact: true })).toHaveValue('4')
  await expect(editor.locator('[data-slot=split-pane-right]')).toContainText(
    'heavy armor and martial weapons',
  )
  await applyHomebrewEntry(page, 'Add feat')
  await page.reload()
  await editor.getByRole('tab', { name: 'JSON', exact: true }).click()
  await expect
    .poll(async () => JSON.parse(await json.inputValue()).feat[0].prerequisite)
    .toEqual([{ level: 4, proficiency: [{ armor: 'heavy', weapon: 'martial' }] }])
})

test('authors classless spells, fixed creatures and ordinary talents with form and JSON roundtrips', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000)
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ contentType: 'text/css', body: '' }),
  )
  await page.setViewportSize({ width: 1050, height: 780 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'spell-availability',
    characters: [],
    gameData: makeGameDataFixture({
      classes: [makeClassFixture({ source: 'XPHB' })],
      sources: [{ abbreviation: 'XPHB', name: 'Player’s Handbook', group: 'core' }],
    }),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  await page.getByRole('button', { name: 'New spell', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const form = workspace.locator('[data-slot=split-pane-left]')
  await form.getByLabel('Name', { exact: true }).fill('Open Lantern')
  await form.getByLabel('Rules text', { exact: true }).fill('A lantern shines.')
  await applyHomebrewEntry(page, 'Add spell')
  await form.getByRole('button', { name: 'Add reference', exact: true }).click()
  await form.getByLabel('Reference 1 name', { exact: true }).fill('Lantern Keeper')
  await form.getByLabel('Reference 1 source', { exact: true }).fill('OtherWorkshop')
  await chooseSelectOption(
    form.getByRole('combobox', { name: 'List type', exact: true }),
    'Variant class list',
  )
  await chooseSelectOption(
    form.getByRole('combobox', { name: 'Required source', exact: true }),
    'Player’s Handbook',
  )
  await form.getByRole('combobox', { name: 'Search class printings' }).fill('Wizard')
  await page.getByRole('option', { name: 'Wizard (XPHB)', exact: true }).click()
  await form.getByRole('button', { name: 'Add class', exact: true }).click()
  await workspace
    .getByRole('tablist', { name: 'Workspace pane' })
    .getByRole('tab', { name: 'Preview', exact: true })
    .click()
  await workspace
    .getByRole('tablist', { name: 'Homebrew preview' })
    .getByRole('tab', { name: 'JSON', exact: true })
    .click()
  const json = workspace.getByRole('textbox', { name: 'Entry JSON text' })
  const authored = JSON.parse(await json.inputValue()).spell[0]
  expect(authored.classes.fromClassListVariant).toEqual([
    { name: 'Wizard', source: 'XPHB', definedInSource: 'XPHB' },
  ])
  expect(authored.feats).toEqual([{ name: 'Lantern Keeper', source: 'OtherWorkshop' }])
  authored.backgrounds = [{ name: 'Lightkeeper', source: 'OtherWorkshop' }]
  const document = JSON.parse(await json.inputValue())
  document.spell[0] = authored
  await json.fill(JSON.stringify(document, null, 2))
  await workspace
    .getByRole('tablist', { name: 'Homebrew preview' })
    .getByRole('tab', { name: 'Preview', exact: true })
    .click()
  await workspace
    .getByRole('tablist', { name: 'Workspace pane' })
    .getByRole('tab', { name: 'Editor', exact: true })
    .click()
  await applyHomebrewEntry(page, 'Save changes')
  await page.reload()
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Open Lantern')
  await chooseSelectOption(
    form.getByRole('combobox', { name: 'List type', exact: true }),
    'Variant class list',
  )
  await expect(form.getByText('Wizard (XPHB) · requires XPHB', { exact: true })).toBeVisible()
  await chooseSelectOption(
    form.getByRole('combobox', { name: 'Reference type', exact: true }),
    'Backgrounds',
  )
  await expect(form.getByLabel('Reference 1 name', { exact: true })).toHaveValue('Lightkeeper')
  await form
    .getByRole('button', { name: 'Remove Wizard (XPHB) · requires XPHB', exact: true })
    .click()
  await applyHomebrewEntry(page, 'Save changes')
  await workspace
    .getByRole('tablist', { name: 'Workspace pane' })
    .getByRole('tab', { name: 'Preview', exact: true })
    .click()
  await workspace
    .getByRole('tablist', { name: 'Homebrew preview' })
    .getByRole('tab', { name: 'JSON', exact: true })
    .click()
  const classless = JSON.parse(await json.inputValue()).spell[0]
  expect(classless.classes?.fromClassListVariant).toBeUndefined()
  expect(classless.feats).toEqual(authored.feats)
  expect(classless.backgrounds).toEqual(authored.backgrounds)
  await page.screenshot({ path: testInfo.outputPath('spell-availability.png') })
  await page.setViewportSize({ width: 1450, height: 900 })
  await page
    .getByRole('complementary', { name: 'Homebrew navigation' })
    .getByRole('link', { name: 'Creatures', exact: true })
    .click()
  await newHomebrewEntry(page, 'New creature')
  await form.getByLabel('Name', { exact: true }).fill('Workshop Guardian')
  await form.getByLabel('Armor class', { exact: true }).fill('')
  await expect(form.getByLabel('Armor class', { exact: true })).toBeVisible()
  await form.getByLabel('Armor class', { exact: true }).fill('12')
  await form.getByLabel('Hit point average', { exact: true }).fill('26')
  await form.getByLabel('Strength', { exact: true }).fill('14')
  await form
    .locator('summary')
    .filter({ hasText: /^Action$/ })
    .click()
  await form.getByRole('button', { name: 'Add action', exact: true }).click()
  await form.getByLabel('Action name', { exact: true }).fill('Guard')
  await form.getByLabel('Action rules text', { exact: true }).fill('The guardian stands watch.')
  await form.getByLabel('Action rules text', { exact: true }).fill('')
  await expect(form.getByLabel('Action rules text', { exact: true })).toBeVisible()
  await form.getByLabel('Action rules text', { exact: true }).fill('The guardian stands watch.')
  await applyHomebrewEntry(page, 'Add creature')
  await workspace
    .getByRole('tablist', { name: 'Homebrew preview' })
    .getByRole('tab', { name: 'JSON', exact: true })
    .click()
  const creatureDocument = JSON.parse(await json.inputValue())
  expect(creatureDocument.monster).toHaveLength(1)
  expect(creatureDocument.spell).toBeUndefined()
  creatureDocument.monster[0].hp.average = 31
  creatureDocument.monster[0].action[0].entries = [
    { type: 'entries', name: 'Vigil', entries: ['The guardian remains watchful.'] },
  ]
  await json.fill(JSON.stringify(creatureDocument, null, 2))
  await workspace
    .getByRole('tablist', { name: 'Homebrew preview' })
    .getByRole('tab', { name: 'Preview', exact: true })
    .click()
  await expect(
    workspace.getByRole('region', { name: 'Workshop Guardian stat block' }),
  ).toContainText('31')
  await expect(form.getByLabel('Hit point average', { exact: true })).toHaveValue('31')
  await expect(
    form.getByText('Structured rules text is preserved. View it in Preview or JSON.'),
  ).toBeVisible()
  await form.getByLabel('Hit point average', { exact: true }).fill('32')
  await applyHomebrewEntry(page, 'Save changes')
  await page.reload()
  await expect(form.getByLabel('Hit point average', { exact: true })).toHaveValue('32')
  await expect(
    workspace.getByRole('region', { name: 'Workshop Guardian stat block' }),
  ).toContainText('The guardian remains watchful.')
  await page.screenshot({ path: testInfo.outputPath('creature-authoring.png') })
  await page
    .getByRole('complementary', { name: 'Homebrew navigation' })
    .getByRole('link', { name: 'Psionics', exact: true })
    .click()
  await newHomebrewEntry(page, 'New psionic entry')
  await form.getByLabel('Name', { exact: true }).fill('Workshop Insight')
  await form.getByLabel('Rules text', { exact: true }).fill('You notice a small change.')
  await applyHomebrewEntry(page, 'Add psionic entry')
  await workspace
    .getByRole('tablist', { name: 'Homebrew preview' })
    .getByRole('tab', { name: 'JSON', exact: true })
    .click()
  const talent = JSON.parse(await json.inputValue())
  expect(talent.psionic).toHaveLength(1)
  expect(talent.monster).toBeUndefined()
  talent.psionic[0].entries = ['You notice a hidden change.']
  await json.fill(JSON.stringify(talent, null, 2))
  await workspace
    .getByRole('tablist', { name: 'Homebrew preview' })
    .getByRole('tab', { name: 'Preview', exact: true })
    .click()
  await expect(form.getByLabel('Rules text', { exact: true })).toHaveValue(
    'You notice a hidden change.',
  )
  await applyHomebrewEntry(page, 'Save changes')
  await page.reload()
  await expect(form.getByLabel('Rules text', { exact: true })).toHaveValue(
    'You notice a hidden change.',
  )
})
