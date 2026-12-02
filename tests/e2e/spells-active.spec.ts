import { expect, test } from '@playwright/test'
import { refreshNativeRacialSpellState } from '@/lib/calculations/nativeRacialSpells'
import type { Race5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { selectBonusSpellFixture } from '../fixtures/bonusSpellSelection'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeManagedClassSpellBrowserFixtures } from '../fixtures/managedClassSpellBrowserFixtures'
import { authorManagedClassSpellFixture } from '../fixtures/managedClassSpellFixtures'
import {
  ensureStartupPromptResolved,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

test('@focused active-character spell workflow: profile switch, independent removal, prepared toggle', async ({
  page,
}) => {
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
  await entangle.getByTitle('Not prepared — click to prepare').click()
  await expect(entangle.getByTitle('Prepared — click to unprepare')).toBeVisible()
  await wizardTab.click()
  await expect(wizardTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: 'Wizard spells' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Cleric spells' })).toHaveCount(0)
  const wizardSpells = page.getByRole('region', { name: /Wizard/ })
  const spellName = wizardSpells.getByRole('button', { name: 'Magic Missile', exact: true })
  const grid = wizardSpells.locator('[data-slot="spell-level-grid"]')
  const columns = () => grid.evaluate((element) => Number(getComputedStyle(element).columnCount))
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
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect.poll(columns).toBe(1)
  await wizardSpells.getByRole('button', { name: 'Prepare Magic Missile', pressed: false }).click()
  await expect(
    wizardSpells.getByRole('button', { name: 'Prepare Magic Missile', pressed: true }),
  ).toBeVisible()
  const spellSearch = page.getByRole('searchbox', { name: 'Search spells' })
  await spellSearch.fill('Magic')
  const preparedFilter = page.getByRole('button', { name: 'Prepared', exact: true })
  await preparedFilter.click()
  const level = wizardSpells.getByRole('button', { name: /^Level 1/ })
  await level.click()
  const routes = page.getByRole('button', { name: 'Choose spell acquisition source' })
  const openWizardSpellbook = async () => {
    await routes.click()
    await page.getByRole('menuitem', { name: /Wizard · Lv 1 Spells/ }).click()
    return page.getByRole('dialog', { name: /^Choose up to \d+ spells/ })
  }
  let picker = await openWizardSpellbook()
  await picker.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: /^Add spells/ })).toBeFocused()
  await expect(spellSearch).toHaveValue('Magic')
  await expect(preparedFilter).toHaveAttribute('aria-pressed', 'true')
  await expect(level).toHaveAttribute('aria-expanded', 'false')
  picker = await openWizardSpellbook()
  await picker.getByRole('textbox', { name: /Search/ }).fill('Shield')
  await picker.getByText('Shield', { exact: true }).click()
  await picker.getByRole('textbox', { name: /Search/ }).fill('Mage Armor')
  await picker.getByText('Mage Armor', { exact: true }).click()
  await picker.getByRole('button', { name: 'Confirm' }).click()
  await expect(picker).toHaveCount(0)
  await expect(spellSearch).toHaveValue('Magic')
  await expect(preparedFilter).toHaveAttribute('aria-pressed', 'true')
  await expect(level).toHaveAttribute('aria-expanded', 'false')
  await spellSearch.clear()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await level.click()
  await expect(wizardSpells.getByRole('button', { name: 'Shield', exact: true })).toBeVisible()
  await expect(wizardSpells.getByRole('button', { name: 'Mage Armor', exact: true })).toBeVisible()
  const bonusTab = spellViewTabs.getByRole('tab', { name: /Bonus/ })
  await bonusTab.click()
  const bonusSpells = page.getByRole('region', { name: /Bonus Spells/ })
  await bonusSpells.getByRole('button', { name: /Remove Magic Missile/ }).click()
  await expect(bonusSpells.getByText('Magic Missile')).toHaveCount(0)
  await wizardTab.click()
  await expect(wizardSpells.getByText('Magic Missile', { exact: true })).toBeVisible()
  await expect(
    wizardSpells.getByRole('button', { name: 'Prepare Magic Missile', pressed: true }),
  ).toBeVisible()
  await druidTab.click()
  await expect(entangle.getByTitle('Prepared — click to unprepare')).toBeVisible()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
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
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Spells' }).click()
  await wizardTab.click()
  await expect(
    wizardSpells.getByRole('button', { name: 'Prepare Magic Missile', pressed: true }),
  ).toBeVisible()
  await druidTab.click()
  await expect(entangle.getByTitle('Prepared — click to unprepare')).toBeVisible()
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
