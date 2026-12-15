import { expect, test } from '@playwright/test'
import { refreshNativeRacialSpellState } from '@/lib/calculations/nativeRacialSpells'
import { prepareCharacterDownload, prepareLibraryDownload } from '@/lib/character/characterTransfer'
import type { Race5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { selectBonusSpellFixture } from '../fixtures/bonusSpellSelection'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeManagedClassSpellBrowserFixtures } from '../fixtures/managedClassSpellBrowserFixtures'
import { authorManagedClassSpellFixture } from '../fixtures/managedClassSpellFixtures'
import { prepareCharacterImport } from '../fixtures/validatedCharacterTransfer'
import {
  ensureStartupPromptResolved,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

test('spell levels stack independently as the spell pane changes width', async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener('error', (event) => {
      if (event.message.includes('ResizeObserver loop')) {
        document.documentElement.dataset.resizeObserverError = event.message
      }
    })
  })
  const fixture = makeManagedClassSpellBrowserFixtures()
  let character = makeCharacterFixture({ id: 'spell-level-layout', name: 'Spell Level Layout' })
  const names = ['Light', 'Alarm', 'Bless', 'Bane', 'Command', 'Aid', 'Counterspell']
  for (const name of names) {
    const spell = fixture.spells.find((spell) => spell.name === name && spell.source === 'PHB')
    if (!spell) throw new Error(`Missing PHB spell fixture for ${name}`)
    const selection = selectBonusSpellFixture(
      character,
      `${spell.name}|${spell.source}`,
      spell.level === 0 ? 'cantrip' : 'spell',
      fixture.lookups.spellsByKey,
    )
    character = {
      ...character,
      ...selection.characterPatch,
      provenance: selection.provenanceUpdate,
    }
  }
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-spell-level-layout',
    gameData: fixture.gameData,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Spells', exact: true }).click()

  const list = page.getByRole('region', { name: 'All spells', exact: true })
  const groups = list.getByRole('region')
  await expect(groups).toHaveCount(4)
  const positions = () =>
    groups.evaluateAll((elements) =>
      elements.map((group) => {
        const { x, top, bottom } = group.getBoundingClientRect()
        return { x, top, bottom }
      }),
    )
  const stackedWith = (columnCount: number) =>
    expect
      .poll(async () => {
        const bounds = await positions()
        return bounds.map((group, index) => {
          if (index < columnCount) return group.top === bounds[0].top
          const previous = bounds[index - columnCount]
          return group.x === previous.x && Math.abs(group.top - previous.bottom - 16) < 1
        })
      })
      .toEqual([true, true, true, true])

  await stackedWith(2)
  const [cantrips, first, second] = await positions()
  expect(first.x).toBeGreaterThan(cantrips.x)
  expect(second.top).toBeLessThan(first.bottom)
  await list.getByRole('button', { name: /^Level 1/ }).click()
  await stackedWith(2)

  await page.setViewportSize({ width: 2400, height: 1080 })
  await stackedWith(3)
  const [, firstWide, secondWide] = await positions()
  expect(secondWide.x).toBeGreaterThan(firstWide.x)

  await page.setViewportSize({ width: 1280, height: 800 })
  await stackedWith(1)
  const firstLevel = list.getByRole('button', { name: /^Level 1/ })
  await expect(firstLevel).toHaveAttribute('aria-expanded', 'false')
  await firstLevel.click()
  await stackedWith(1)
  await expect(page.locator('html[data-resize-observer-error]')).toHaveCount(0)
})

test('@focused active-character spell workflow: profile switch, independent removal, prepared toggle', async ({
  page,
}) => {
  // The full editing and export journey also checks persistence after a cold reload.
  test.setTimeout(60_000)

  const fixture = makeManagedClassSpellBrowserFixtures()
  let initial = makeCharacterFixture({
    id: 'spell-e2e-1',
    name: 'Spell E2E',
    allowedSources: ['PHB'],
    classProgression: [
      { name: 'Wizard', source: 'PHB', levels: 2 },
      { name: 'Cleric', source: 'PHB', levels: 1 },
      { name: 'Druid', source: 'PHB', levels: 1 },
    ],
    abilityScores: { ...makeCharacterFixture().abilityScores, intelligence: 16, wisdom: 12 },
  })
  // The Bonus UI locks already-known names; this independent grant precedes class learning.
  const bonus = selectBonusSpellFixture(initial, 'Magic Missile|PHB', 'spell')
  initial = { ...initial, ...bonus.characterPatch, provenance: bonus.provenanceUpdate }
  const character = authorManagedClassSpellFixture(initial, fixture, [
    {
      owner: initial.classProgression[0],
      domain: 'class-spellbook',
      gain: 1,
      targets: [{ name: 'Magic Missile', source: 'PHB' }],
    },
  ])
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-spell-seed', fixture.gameData)
  await seedAppState(page, {
    sourcePath: 'e2e-spell-seed',
    gameData: fixture.gameData,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Spells' }).click()
  await expect(page).toHaveURL(/\/spells$/)
  await expect(page.getByRole('heading', { name: 'Spells', exact: true })).toBeVisible()
  const spellViewTabs = page.getByRole('tablist', { name: 'Spell view' })
  const wizardTab = spellViewTabs.getByRole('tab', { name: /Wizard/ })
  const clericTab = spellViewTabs.getByRole('tab', { name: /Cleric/ })
  const druidTab = spellViewTabs.getByRole('tab', { name: /Druid/ })
  await expect(wizardTab).toBeVisible()
  await expect(clericTab).toBeVisible()
  await expect(druidTab).toBeVisible()
  await expect(spellViewTabs.getByRole('tab', { name: /^Class(?:\s+\d+)?$/ })).toHaveCount(0)
  await clericTab.click()
  await expect(clericTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: 'Cleric spells' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Wizard spells' })).toHaveCount(0)
  await druidTab.click()
  await expect(druidTab).toHaveAttribute('aria-selected', 'true')
  const druidSpells = page.getByRole('region', { name: /Druid/ })
  const entangle = druidSpells
    .getByRole('button', { name: 'Entangle', exact: true })
    .locator('xpath=ancestor::li')
  await expect(entangle).toBeVisible()
  const preparationTip = page.getByRole('button', { name: 'Dismiss spell preparation hint' })
  const spellPane = page.locator('[data-slot="split-pane-left"]')
  await expect(preparationTip).toBeVisible()
  await expect
    .poll(async () => {
      const pane = (await spellPane.boundingBox())!
      const tip = (await preparationTip.locator('..').boundingBox())!
      return tip.x >= pane.x && tip.x + tip.width <= pane.x + pane.width
    })
    .toBe(true)
  await entangle.getByTitle('Not prepared — click to prepare').click()
  await expect(entangle.getByTitle('Prepared — click to unprepare')).toBeVisible()
  await wizardTab.click()
  await expect(wizardTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: 'Wizard spells' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Cleric spells' })).toHaveCount(0)
  const wizardSpells = page.getByRole('region', { name: /Wizard/ })
  const spellName = wizardSpells.getByRole('button', { name: 'Magic Missile', exact: true })
  const grid = wizardSpells.locator('[data-slot="spell-level-grid"]')
  const columns = () =>
    grid.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length)
  await expect.poll(columns).toBe(1)
  await spellName.hover()
  const spellPreview = page.getByRole('dialog', { name: 'Magic Missile preview' })
  await expect(spellPreview).toBeVisible()
  await page.waitForTimeout(300)
  await expect(spellPreview).toBeVisible()
  await page.mouse.move(1, 1)
  await expect(spellPreview).toBeHidden()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect.poll(columns).toBeGreaterThanOrEqual(2)
  const spellSearch = page.getByRole('searchbox', { name: 'Search spells' })
  const filterToggle = page.getByRole('button', { name: 'Filter spells' })
  expect((await spellSearch.boundingBox())!.width).toBeGreaterThan(288)
  const filters = page.getByRole('group', { name: 'Spell filters' })
  await expect(filters).toBeHidden()
  await filterToggle.click()
  await expect(filters).toBeVisible()
  await expect(filters.getByRole('combobox', { name: 'Preparation' })).toHaveText(
    'All preparation states',
  )
  await expect(filters.getByRole('combobox', { name: 'Level' })).toHaveText('All levels')
  await expect(filters.getByRole('combobox', { name: 'School' })).toHaveText('All schools')
  const searchBox = (await spellSearch.boundingBox())!
  expect((await filters.boundingBox())!.y).toBeGreaterThanOrEqual(searchBox.y + searchBox.height)
  const selectFilter = async (name: string, option: string) => {
    await filters.getByRole('combobox', { name, exact: true }).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect.poll(columns).toBe(1)
  await wizardSpells.getByRole('button', { name: 'Prepare Magic Missile', pressed: false }).click()
  await expect(
    wizardSpells.getByRole('button', { name: 'Prepare Magic Missile', pressed: true }),
  ).toBeVisible()
  await spellSearch.fill('Magic')
  await selectFilter('Preparation', 'Prepared')
  await selectFilter('Level', 'Level 1')
  await selectFilter('School', 'Evocation')
  await expect(spellName).toBeVisible()
  await filterToggle.click()
  await expect(filters).toBeHidden()
  await expect(filterToggle).toHaveAccessibleDescription('3 active filters')
  const level = wizardSpells.getByRole('button', { name: /^Level 1/ })
  await level.click()
  const routes = page.getByRole('button', { name: 'Choose spell acquisition source' })
  const openWizardSpellbook = async () => {
    await routes.click()
    await page.getByRole('menuitem', { name: /Wizard · Lv 1 Spells/ }).click()
    return page.getByRole('dialog', { name: /^Choose up to \d+ spells/ })
  }
  let picker = await openWizardSpellbook()
  const pickerSearch = picker.getByRole('textbox', { name: /Search/ })
  const schoolFilter = picker.getByRole('button', { name: 'School', exact: true })
  await expect(schoolFilter).toBeVisible()
  const pickerTitle = picker.getByRole('heading', { name: /^Choose up to \d+ spells/ })
  await expect(pickerTitle).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(picker.getByRole('button', { name: 'Close', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(picker.getByRole('button', { name: 'Hide filters' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(pickerSearch).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(schoolFilter).toBeFocused()
  await picker.getByRole('button', { name: 'Hide filters' }).click()
  await page.keyboard.press('Tab')
  await expect(pickerSearch).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(picker.locator('button[aria-pressed]').first()).toBeFocused()
  const accessibilitySession = await page.context().newCDPSession(page)
  try {
    const { nodes } = await accessibilitySession.send('Accessibility.getFullAXTree')
    expect(nodes.some((node) => !node.ignored && node.name?.value === 'School')).toBe(false)
  } finally {
    await accessibilitySession.detach()
  }
  await picker.getByRole('button', { name: 'Show filters' }).press('Space')
  await expect(schoolFilter).toBeVisible()
  await picker.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: /^Add spells/ })).toBeFocused()
  await expect(spellSearch).toHaveValue('Magic')
  await expect(filterToggle).toHaveAccessibleDescription('3 active filters')
  await expect(level).toHaveAttribute('aria-expanded', 'false')
  picker = await openWizardSpellbook()
  await picker.getByRole('textbox', { name: /Search/ }).fill('Shield')
  await picker.getByText('Shield', { exact: true }).click()
  await picker.getByRole('textbox', { name: /Search/ }).fill('Mage Armor')
  await picker.getByText('Mage Armor', { exact: true }).click()
  await picker.getByRole('button', { name: 'Confirm' }).click()
  await expect(picker).toHaveCount(0)
  await expect(spellSearch).toHaveValue('Magic')
  await expect(filterToggle).toHaveAccessibleDescription('3 active filters')
  await expect(level).toHaveAttribute('aria-expanded', 'false')
  const clearFilters = filters.getByRole('button', { name: 'All', exact: true })
  await filterToggle.click()
  await expect(filters.getByRole('combobox', { name: 'Preparation' })).toHaveText('Prepared')
  await clearFilters.click()
  await expect(spellSearch).toHaveValue('Magic')
  await spellSearch.clear()
  await level.click()
  await expect(wizardSpells.getByRole('button', { name: 'Shield', exact: true })).toBeVisible()
  await expect(wizardSpells.getByRole('button', { name: 'Mage Armor', exact: true })).toBeVisible()
  await filters.getByRole('button', { name: 'Components', exact: true }).click()
  const components = page.getByRole('menu')
  await components.getByRole('menuitemcheckbox', { name: 'Verbal (V)' }).click()
  await components.getByRole('menuitemcheckbox', { name: 'Somatic (S)' }).click()
  const material = components.getByRole('menuitemcheckbox', { name: 'Material (M)' })
  await material.click()
  await expect(material).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(wizardSpells.getByRole('button', { name: 'Mage Armor', exact: true })).toBeVisible()
  await expect(spellName).toHaveCount(0)
  await clearFilters.click()
  await druidTab.click()
  await selectFilter('Level', 'Level 1')
  await selectFilter('School', 'Divination')
  await filters.getByRole('button', { name: 'Tags', exact: true }).click()
  const tags = page.getByRole('menu')
  await tags.getByRole('menuitemcheckbox', { name: 'Ritual', exact: true }).click()
  await tags.getByRole('menuitemcheckbox', { name: 'Concentration', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(druidSpells.getByRole('button', { name: 'Detect Magic', exact: true })).toBeVisible()
  await expect(entangle).toHaveCount(0)
  await clearFilters.click()
  const bonusTab = spellViewTabs.getByRole('tab', { name: /Bonus/ })
  await bonusTab.click()
  const bonusSpells = page.getByRole('region', { name: /Bonus Spells/ })
  await bonusSpells.getByRole('button', { name: /Remove Magic Missile/ }).click()
  await expect(bonusSpells.getByText('Magic Missile')).toHaveCount(0)
  await page.getByRole('button', { name: /^Add spells/ }).click()
  const bonusPicker = page.getByRole('dialog', { name: 'Add bonus spells' })
  await bonusPicker.getByRole('textbox', { name: /Search/ }).fill('Fire Bolt')
  await bonusPicker.getByText('Fire Bolt', { exact: true }).click()
  await bonusPicker.getByRole('button', { name: 'Confirm' }).click()
  await expect(bonusSpells.getByRole('button', { name: 'Fire Bolt', exact: true })).toBeVisible()
  await bonusSpells.getByRole('button', { name: /Remove Fire Bolt/ }).click()
  await wizardTab.click()
  await expect(wizardSpells.getByText('Magic Missile', { exact: true })).toBeVisible()
  await expect(
    wizardSpells.getByRole('button', { name: 'Prepare Magic Missile', pressed: true }),
  ).toBeVisible()
  await druidTab.click()
  await expect(entangle.getByTitle('Prepared — click to unprepare')).toBeVisible()
  await entangle.getByTitle('Prepared — click to unprepare').click()
  await entangle.getByTitle('Not prepared — click to prepare').click()
  const read = async () =>
    characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
  expect((await read()).history).toBeUndefined()
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'character-storage') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Injected write failure', 'QuotaExceededError')
      }
      return put.call(this, value, key)
    }
  })
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(page.getByText('Could not save character', { exact: true })).toBeVisible()
  expect((await read()).history).toBeUndefined()
  await save.click()
  await expect
    .poll(async () => {
      const saved = characterPersistenceSchema.parse(
        (await readPersistedCharacters(page)).find((row) => (row as Character).id === character.id),
      )
      return [
        saved.managedClassSpellChoices?.[0]?.prepare,
        saved.spells.spellProfiles.find((profile) => profile.className === 'Druid')?.preparedSpells,
        saved.spells.spellProfiles.find((profile) => profile.type === 'special')?.spellsKnown,
      ]
    })
    .toEqual([true, ['Entangle|PHB'], []])
  const saved = await read()
  const daily = {
    kind: 'daily-spell-preparation',
    owner: { name: 'Druid', source: 'PHB' },
    declaration: 'class-feature|spellcasting|druid|phb|1|phb',
    spell: { name: 'Entangle', source: 'PHB' },
  }
  const fireBolt = {
    kind: 'bonus-spell',
    spellKind: 'cantrip',
    spell: { name: 'Fire Bolt', source: 'PHB' },
  }
  const independent = saved.history?.entries.filter(
    ({ kind }) => kind === 'daily-spell-preparation' || kind === 'bonus-spell',
  )
  expect(independent).toMatchObject([
    { ...daily, before: false, after: true },
    {
      kind: 'bonus-spell',
      spellKind: 'spell',
      spell: { name: 'Magic Missile', source: 'PHB' },
      before: true,
      after: false,
    },
    { ...fireBolt, before: false, after: true },
    { ...fireBolt, before: true, after: false },
    { ...daily, before: true, after: false },
    { ...daily, before: false, after: true },
  ])
  expect(new Set(independent?.map(({ operationId }) => operationId)).size).toBe(6)
  for (const file of [prepareCharacterDownload(saved), prepareLibraryDownload([saved])]) {
    const restored = prepareCharacterImport(
      file.text,
      file.filename,
      (value) => characterPersistenceSchema.safeParse(value).error?.message ?? null,
    )
    expect(restored.failures).toEqual([])
    expect(restored.characters[0].character.history).toEqual(saved.history)
  }
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Spells' }).click()
  await wizardTab.click()
  await expect(
    wizardSpells.getByRole('button', { name: 'Prepare Magic Missile', pressed: true }),
  ).toBeVisible()
  await druidTab.click()
  await expect(entangle.getByTitle('Prepared — click to unprepare')).toBeVisible()
  expect((await read()).history).toEqual(saved.history)
})

test('class and racial casting badges display the shared ability casing', async ({ page }) => {
  const { gameData } = makeManagedClassSpellBrowserFixtures()
  const race = {
    name: 'Racial caster',
    source: 'PHB',
    additionalSpells: [{ ability: 'wis', known: { 1: ['light#c'] } }],
  } as Race5e
  const character = refreshNativeRacialSpellState(
    makeCharacterFixture({
      id: 'spell-badge-e2e',
      name: 'Mixed casters',
      race: race.name,
      raceSource: race.source,
      allowedSources: ['PHB'],
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 1 }],
    }),
    { parentRace: race, subraceData: undefined, subraceIsNested: false },
  )
  const catalog = { ...gameData, races: [race], lookups: undefined }
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-casting-badge', catalog)
  await seedAppState(page, {
    sourcePath: 'e2e-casting-badge',
    gameData: catalog,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Spells' }).click()
  for (const label of ['Intelligence', 'Wisdom']) {
    const badge = page.locator('[data-slot="badge"]').filter({ hasText: new RegExp(`^${label}$`) })
    await expect(badge).toBeVisible()
    await expect(badge).toHaveCSS('text-transform', 'none')
  }
})
