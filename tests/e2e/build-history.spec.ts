import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { appendCharacterHistory } from '@/lib/character/characterSpellHistory'
import type { PendingCharacterHistoryEntry } from '@/types/characterHistory'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { MINIMAL_GAME_DATA, seedAppState, selectCharacterFromHome } from './helpers/startup'

test('Build History shows individual saved changes in recorded order in the right pane', async ({
  page,
}, info) => {
  const progression = '28b2eac3-020c-4351-877a-d7d2d6d21c82'
  const catalog = randomUUID()
  const owner = { name: 'Fighter', source: 'PHB' }
  const event = (operationId: string, at: string) => ({ id: randomUUID(), operationId, at })
  const entries: PendingCharacterHistoryEntry[] = [
    {
      ...event(progression, '2026-09-01T12:00:00.000Z'),
      actor: 'player',
      kind: 'class-progression',
      ownerLabel: 'Fighter',
      before: { ...owner, levels: 3 },
      after: { ...owner, levels: 4 },
    },
    {
      ...event(catalog, '2026-10-01T12:00:00.000Z'),
      actor: 'catalog',
      kind: 'catalog-reference-status',
      ownerLabel: 'Shield Study',
      catalogBefore: 'a'.repeat(64),
      catalogAfter: 'b'.repeat(64),
      reference: { name: 'Shield Study', source: 'TCE', kind: 'feat' },
      before: true,
      after: false,
    },
    {
      ...event(progression.toUpperCase(), '2026-08-01T12:00:00.000Z'),
      actor: 'player',
      kind: 'ability-improvement',
      ownerLabel: 'Fighter',
      slot: { ...owner, level: 4 },
      before: null,
      after: { strength: 2 },
    },
    {
      ...event(randomUUID(), '2026-07-01T12:00:00.000Z'),
      actor: 'player',
      kind: 'hit-points',
      ownerLabel: 'Hit Points',
      before: { current: 8, temporary: 0, initialized: true },
      after: { current: 5, temporary: 0, initialized: true },
    },
  ]
  const character = characterPersistenceSchema.parse(
    makeCharacterFixture({
      name: 'Build History',
      history: appendCharacterHistory(undefined, entries),
    }),
  )
  await page.setViewportSize({ width: 1536, height: 900 })
  await page.goto('/')
  await seedAppState(page, { sourcePath: 'e2e-build-history', characters: [character] })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Build', exact: true }).click()

  const history = page
    .locator('[data-slot="split-pane-right"]')
    .getByRole('region', { name: 'Build history' })
  await expect(page.getByRole('region', { name: 'Build selections' })).toBeVisible()
  const timeline = history.getByRole('list', { name: 'History timeline' })
  const rows = timeline.getByRole('listitem')
  const levelUp = history.getByRole('button', { name: /^Fighter reached level 4/ })
  const improvement = history.getByRole('button', { name: /^Changed level 4 ability score/ })
  const catalogUpdate = history.getByRole('button', {
    name: /^Shield Study \(TCE\) became unavailable/,
  })
  await expect(rows).toContainText([
    'Changed hit points',
    'Changed level 4 ability score improvement',
    'Shield Study (TCE) became unavailable',
    'Fighter reached level 4',
  ])
  await expect(history.locator('time')).toHaveCount(0)
  await improvement.press('Enter')
  await expect(timeline.getByText('Strength +2', { exact: true })).toBeVisible()
  await expect(timeline.getByText('Fighter (PHB) · Level 4', { exact: true })).toHaveCount(0)
  await expect(history.locator('time')).toHaveAttribute('datetime', entries[2].at)
  await page.screenshot({ path: info.outputPath('build-history.png'), animations: 'disabled' })
  await catalogUpdate.click()
  await expect(improvement).toHaveAttribute('aria-expanded', 'false')
  await expect(history.locator('time')).toHaveAttribute('datetime', entries[1].at)
  await expect(catalogUpdate).toContainText('Catalog update')

  const filter = history.getByRole('combobox', { name: 'Filter history' })
  await filter.click()
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
    'All activity',
    'Progression',
    'Choices',
    'Spells',
    'Equipment',
  ])
  await page.getByRole('option', { name: 'Choices', exact: true }).click()
  await expect(rows).toHaveCount(1)
  await expect(improvement).toBeVisible()
  await improvement.click()
  await expect(timeline.getByText('Strength +2', { exact: true })).toBeVisible()
  await filter.click()
  await page.getByRole('option', { name: 'Equipment', exact: true }).click()
  await expect(history.getByText('No history matches this filter.')).toBeVisible()
  await filter.click()
  await page.getByRole('option', { name: 'All activity', exact: true }).click()
  await expect(rows).toHaveCount(4)
  await expect(history.getByRole('button', { name: /^Changed hit points/ })).toBeVisible()
  await expect(catalogUpdate).toBeVisible()

  await page.setViewportSize({ width: 900, height: 720 })
  await page.getByRole('tab', { name: 'History', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Build selections' })).toBeHidden()
  await levelUp.click()
  await history.getByRole('link', { name: 'Open Class', exact: true }).click()
  await expect(page).toHaveURL(/#\/build\/class$/)
})

test('Build History shows a race edit immediately and clears only the discarded draft', async ({
  page,
}, info) => {
  const character = makeCharacterFixture({ name: 'Draft History' })
  const neighbor = makeCharacterFixture({ id: 'draft-history-neighbor', name: 'Other character' })
  await page.setViewportSize({ width: 1536, height: 900 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-live-build-history',
    characters: [character, neighbor],
    gameData: {
      ...MINIMAL_GAME_DATA,
      races: ['Human', 'Dwarf', 'Elf'].map((name) => ({ name, source: 'PHB', size: ['M'] })),
      classes: [{ name: 'Fighter', source: 'PHB', hd: { faces: 10 } }],
      backgrounds: [{ name: 'Soldier', source: 'PHB' }],
      sources: [{ abbreviation: 'PHB', name: "Player's Handbook", group: 'core', year: 2014 }],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)

  const build = page.getByRole('link', { name: 'Build', exact: true })
  const changeRace = async (race: string) => {
    await page.getByRole('link', { name: 'Race', exact: true }).click()
    await page.getByRole('button', { name: race, exact: true }).click()
    await build.click()
  }
  const history = page.getByRole('region', { name: 'Build history' })
  const dwarf = history.getByRole('button', { name: /^Changed race Dwarf/ })
  const elf = history.getByRole('button', { name: /^Changed race Elf/ })

  await changeRace('Dwarf')
  await expect(dwarf).toContainText('Unsaved')
  await dwarf.click()
  await expect(history.getByText('Human (PHB)', { exact: true })).toBeVisible()
  await expect(history.getByText('Dwarf (PHB)', { exact: true })).toBeVisible()

  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  await expect(dwarf).not.toContainText('Unsaved')
  await expect(dwarf).toHaveAttribute('aria-expanded', 'true')
  await expect(dwarf).toHaveCount(1)

  await changeRace('Elf')
  const rows = history.getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(
    rows.first().getByRole('button', { name: /^Changed race Elf.*Unsaved/ }),
  ).toBeVisible()
  await expect(rows.last().getByRole('button', { name: /^Changed race Dwarf/ })).toBeVisible()
  await elf.click()
  await expect(history.getByText('Elf (PHB)', { exact: true })).toBeVisible()
  await history.getByRole('list', { name: 'History timeline' }).screenshot({
    path: info.outputPath('live-build-history.png'),
    animations: 'disabled',
  })

  const characters = page.getByRole('button', { name: 'Characters', exact: true })
  await characters.click()
  await page.getByRole('heading', { level: 3, name: neighbor.name, exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Save changes before switching?' })
    .getByRole('button', { name: 'Discard & Switch' })
    .click()
  await expect(page.getByRole('banner').getByText(neighbor.name, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await build.click()
  await expect(history.getByText('No history yet.')).toBeVisible()
  await characters.click()
  await selectCharacterFromHome(page, character.name)
  await build.click()
  await expect(elf).toHaveCount(0)
  await expect(dwarf).toBeVisible()
  await expect(dwarf).not.toContainText('Unsaved')
})
