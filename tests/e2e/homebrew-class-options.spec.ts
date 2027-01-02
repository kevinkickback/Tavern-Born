import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { composeGameDataLayers } from '@/lib/5etools/contentLayers'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import type { GameData } from '@/types/5etools'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeSpellFixture } from '../fixtures/gameDataFixtures'
import {
  makeOptionalDeclarationLayer,
  type OptionalDeclarationDocument,
} from '../fixtures/optionalClassDeclarationFixtures'
import { applyHomebrewEntry, createHomebrewBundle, newHomebrewEntry } from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { seedAppState } from './helpers/startup'

test('authors a maneuver and a fixed-spell invocation in one pack', async ({ page }) => {
  test.setTimeout(60_000)
  const classes = composeGameDataLayers([
    makeOptionalDeclarationLayer('class/class-fighter.json', (document) => {
      const bundled = JSON.parse(
        readFileSync('resources/srd/data/class/class-fighter.json', 'utf8'),
      ) as OptionalDeclarationDocument
      const gain = bundled.classFeature.find(
        (row) => row.name === 'Martial Archetype' && row.source === 'PHB' && row.level === 3,
      )
      if (!gain) throw new Error('The bundled Fighter is missing its level 3 subclass gain.')
      document.classFeature.push(gain)
    }),
    makeBundledClassCastingLayer('class/class-warlock.json'),
  ])
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-class-options',
    characters: [],
    gameData: {
      ...classes,
      sources: [{ abbreviation: 'PHB', group: 'core', name: 'Player’s Handbook' }],
      spells: parseSpells([
        makeSpellFixture({ name: 'Shield', source: 'PHB', level: 1 }),
      ]) as GameData['spells'],
    },
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  await createHomebrewBundle(page, 'Guild Options', 'GO', '2014')
  await page.getByRole('link', { name: 'Class Options', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')
  await newHomebrewEntry(page, 'New class option')
  await editor.getByLabel('Name', { exact: true }).fill('Harbor Riposte')
  await editor.getByLabel('Minimum class level').fill('3')
  await editor.getByLabel('Rules text').fill('You draw your foe out of position.')
  await newHomebrewEntry(page, 'New class option')
  await editor.getByLabel('Name', { exact: true }).fill('Guild Ward')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Option type' }),
    'Eldritch Invocation',
  )
  await editor.getByLabel('Minimum class level').fill('2')
  await editor.getByRole('combobox', { name: 'Spell printing' }).fill('Shield')
  await page.getByRole('option', { name: 'Shield (PHB)', exact: true }).click()
  await editor.getByRole('button', { name: 'Add spell', exact: true }).click()
  await expect(preview.getByText(/at will without expending a spell slot/)).toBeVisible()
  await applyHomebrewEntry(page, 'Add class option')
  await newHomebrewEntry(page, 'New class option')
  await editor.getByLabel('Name', { exact: true }).fill('Harbor Footwork')
  await editor.getByLabel('Option type codes (comma separated)').fill('HARBOR:T')
  await editor.getByLabel('Minimum class level').fill('2')
  await editor.getByLabel('Rules text').fill('You move carefully along the harbor.')
  await expect(preview.getByText(/HARBOR:T/)).toBeVisible()
  await applyHomebrewEntry(page, 'Add class option')
  await page.getByRole('link', { name: 'My homebrew', exact: true }).click()
  const contents = page.getByRole('list', { name: 'Homebrew entries' })
  await expect(contents.getByRole('button', { name: /Harbor Riposte In library/ })).toBeVisible()
  await expect(contents.getByRole('button', { name: /Guild Ward In library/ })).toBeVisible()
  await expect(contents.getByRole('button', { name: /Harbor Footwork In library/ })).toBeVisible()
})
