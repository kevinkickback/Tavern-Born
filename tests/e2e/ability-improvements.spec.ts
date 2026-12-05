import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import type { Class5e, ClassFeature } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  MINIMAL_GAME_DATA,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

test('Ability Scores applies class improvements to totals and keeps Class in sync', async ({
  page,
}, info) => {
  const file = 'resources/srd/data/class/class-fighter.json'
  const fighter = parseClassDocument(JSON.parse(readFileSync(file, 'utf8')), file)
  const character = makeCharacterFixture({
    name: 'Ability Improvements',
    race: 'Trailborn',
    raceSource: 'PHB',
    allowedSources: ['PHB'],
    classProgression: [{ name: 'Fighter', source: 'PHB', levels: 4 }],
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-ability-improvement',
    gameData: {
      ...MINIMAL_GAME_DATA,
      races: [
        {
          name: 'Trailborn',
          source: 'PHB',
          ability: [{ con: 1, choose: { from: ['dex', 'wis'], count: 1, amount: 1 } }],
        },
      ],
      backgrounds: [
        {
          name: 'Soldier',
          source: 'PHB',
          startingEquipment: [{ a: [{ value: 100 }], b: [{ value: 200 }] }],
        },
      ],
      classes: fighter.classes as Class5e[],
      classFeatures: fighter.classFeatures as ClassFeature[],
    },
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  const abilityScores = page.getByRole('link', { name: 'Ability Scores', exact: true })
  await abilityScores.click()
  const racial = page.getByRole('region', { name: 'Racial bonuses' })
  await expect(racial.getByText('CON +1')).toBeVisible()
  await racial.getByRole('combobox', { name: /^Racial ability bonus/ }).click()
  await page.getByRole('option', { name: 'DEX', exact: true }).click()
  await expect(racial.getByRole('combobox', { name: /^Racial ability bonus/ })).toHaveText('DEX')

  const improvements = page.getByRole('region', { name: 'Ability Score Improvements' })
  await expect(improvements.getByText('1 ASI slot available')).toBeVisible()
  await improvements.getByRole('button', { name: 'Add Improvement' }).click()
  const picker = page.getByRole('dialog', { name: 'Ability Score Improvement — Fighter · Level 4' })
  await picker.getByRole('button', { name: /^STR\b/ }).click()
  await picker.getByRole('button', { name: 'Assign', exact: true }).click()
  await expect(improvements.getByText('STR +2')).toBeVisible()
  await expect(improvements.getByRole('button', { name: 'Add Improvement' })).toHaveCount(0)
  await expect(improvements.getByText('All earned ASI slots are in use.')).toHaveCount(0)
  const strength = page.getByRole('button', { name: 'Show strength details' })
  await expect(strength.getByText('Bonus +2')).toBeVisible()
  await improvements.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('class-improvements.png') })

  const classPage = page.getByRole('link', { name: 'Class', exact: true })
  await classPage.click()
  const classOptions = page.getByRole('region', { name: 'Class Options' })
  await expect(classOptions.getByRole('button', { name: 'STR +2' })).toBeVisible()
  await abilityScores.click()

  await improvements.getByRole('button', { name: /Remove Fighter · Level 4 improvement/ }).click()
  const remove = page.getByRole('alertdialog', { name: 'Remove Ability Score Improvement?' })
  await expect(remove.getByText(/frees the ASI slot at Fighter · Level 4/)).toBeVisible()
  await remove.getByRole('button', { name: 'Remove Improvement', exact: true }).click()
  await expect(improvements.getByText('1 ASI slot available')).toBeVisible()
  await expect(strength.getByText('Bonus +2')).toHaveCount(0)
  await classPage.click()
  await expect(classOptions.getByRole('button', { name: 'STR +2' })).toHaveCount(0)
  await expect(classOptions.getByRole('combobox', { name: 'Improvement type' })).toBeVisible()

  await abilityScores.click()
  await page.getByRole('tab', { name: 'Custom', exact: true }).click()
  const charisma = page.getByRole('spinbutton', { name: 'charisma base score' })
  await charisma.fill('12')
  await charisma.fill(String(character.abilityScores.charisma))
  const read = async () =>
    characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
  expect((await read()).history).toBeUndefined()
  await page.getByRole('button', { name: 'Save character' }).click()
  await expect.poll(async () => (await read()).history?.entries.length).toBe(6)
  const slot = { name: 'Fighter', source: 'PHB', level: 4 }
  const original = {
    method: character.variantRules?.abilityScoreMethod ?? null,
    scores: character.abilityScores,
  }
  const custom = { method: 'custom', scores: character.abilityScores }
  const raised = { method: 'custom', scores: { ...character.abilityScores, charisma: 12 } }
  expect((await read()).history?.entries).toMatchObject([
    {
      kind: 'origin-racial-abilities',
      race: { parent: { name: 'Trailborn', source: 'PHB' } },
      before: { distribution: 0, choices: [] },
      after: { distribution: 0, choices: [['dexterity']] },
    },
    { kind: 'ability-improvement', slot, before: null, after: { strength: 2 } },
    { kind: 'ability-improvement', slot, before: { strength: 2 }, after: null },
    { kind: 'base-ability-assignment', before: original, after: custom },
    { kind: 'base-ability-assignment', before: custom, after: raised },
    { kind: 'base-ability-assignment', before: raised, after: custom },
  ])

  const openOptions = async (name: string) => {
    await page.getByRole('link', { name, exact: true }).click()
    const grip = page.getByRole('separator', { name: `Resize ${name} Options` })
    await expect(grip).toHaveAttribute('aria-valuenow', /^\d+$/)
    return grip
  }
  const savedHeights = new Map<string, string>()
  for (const [name, key] of [
    ['Race', 'End'],
    ['Class', 'Home'],
    ['Background', 'ArrowUp'],
  ]) {
    const grip = await openOptions(name)
    const automatic = await grip.getAttribute('aria-valuenow')
    await grip.press(key)
    await expect(grip).not.toHaveAttribute('aria-valuenow', automatic!)
    savedHeights.set(name, (await grip.getAttribute('aria-valuenow'))!)
  }
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  for (const [name, value] of savedHeights) {
    await expect(await openOptions(name)).toHaveAttribute('aria-valuenow', value)
  }
})
