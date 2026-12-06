import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { appendCharacterHistory } from '@/lib/character/characterSpellHistory'
import type { PendingCharacterHistoryEntry } from '@/types/characterHistory'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { seedAppState, selectCharacterFromHome } from './helpers/startup'

test('Build History orders saved operations and expands their changes in the right pane', async ({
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
  const rows = history.getByRole('button', { expanded: false })
  const levelUp = history.getByRole('button', { name: /^Fighter reached level 4/ })
  const catalogUpdate = history.getByRole('button', {
    name: /^Shield Study \(TCE\) became unavailable/,
  })
  await expect(levelUp).toBeVisible()
  await expect(catalogUpdate).toBeVisible()
  expect((await levelUp.boundingBox())!.y).toBeLessThan((await catalogUpdate.boundingBox())!.y)
  await expect(history.locator('time')).toHaveCount(0)
  await levelUp.press('Enter')
  const changes = history.getByRole('list', { name: 'Recorded changes' })
  await expect(changes.getByRole('listitem')).toHaveText([
    'Class progressionBeforeFighter (PHB) · Level 3AfterFighter (PHB) · Level 4',
    'Changed level 4 ability score improvementBeforeNoneAfterStrength +2',
  ])
  await expect(history.locator('time')).toHaveAttribute('datetime', entries[2].at)
  await page.screenshot({ path: info.outputPath('build-history.png'), animations: 'disabled' })
  await catalogUpdate.click()
  await expect(levelUp).toHaveAttribute('aria-expanded', 'false')
  await expect(history.locator('time')).toHaveAttribute('datetime', entries[1].at)
  await expect(catalogUpdate).toContainText('Catalog update')

  const filter = history.getByRole('combobox', { name: 'Filter history' })
  await filter.click()
  await page.getByRole('option', { name: 'Choices', exact: true }).click()
  await expect(catalogUpdate).toHaveCount(0)
  await levelUp.click()
  await expect(changes.getByRole('listitem')).toHaveCount(2)
  await expect(changes.getByText('Strength +2')).toBeVisible()
  await filter.click()
  await page.getByRole('option', { name: 'Equipment', exact: true }).click()
  await expect(history.getByText('No history matches this filter.')).toBeVisible()
  await filter.click()
  await page.getByRole('option', { name: 'All activity', exact: true }).click()
  await expect(rows).toHaveCount(2)

  await page.setViewportSize({ width: 900, height: 720 })
  await page.getByRole('tab', { name: 'History', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Build selections' })).toBeHidden()
  await levelUp.click()
  await history.getByRole('link', { name: 'Open Class', exact: true }).click()
  await expect(page).toHaveURL(/#\/build\/class$/)
})
