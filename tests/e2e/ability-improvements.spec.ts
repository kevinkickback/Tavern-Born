import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { parseFeats } from '@/lib/5etools/parsers/basic'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import type { Class5e, ClassFeature, Feat5e } from '@/types/5etools'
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
  const addImprovement = improvements.getByRole('button', { name: 'Add improvement' })
  const sectionBox = (await improvements.boundingBox())!
  const buttonBox = (await addImprovement.boundingBox())!
  expect(sectionBox.y + sectionBox.height - buttonBox.y - buttonBox.height).toBeGreaterThanOrEqual(
    12,
  )
  await addImprovement.click()
  const picker = page.getByRole('dialog', { name: 'Ability Score Improvement — Fighter · Level 4' })
  await picker.getByRole('button', { name: /^STR\b/ }).click()
  await picker.getByRole('button', { name: 'Assign', exact: true }).click()
  await expect(improvements.getByText('STR +2')).toBeVisible()
  await expect(improvements.getByRole('button', { name: 'Add improvement' })).toHaveCount(0)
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
  const remove = page.getByRole('alertdialog', { name: 'Remove ability score improvement?' })
  await expect(remove.getByText(/frees the ASI slot at Fighter · Level 4/)).toBeVisible()
  await remove.getByRole('button', { name: 'Remove improvement', exact: true }).click()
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

test('Class replaces an applied improvement only when the alternate choice is confirmed', async ({
  page,
}) => {
  const file = 'resources/srd/data/class/class-fighter.json'
  const fighter = parseClassDocument(JSON.parse(readFileSync(file, 'utf8')), file)
  const bundledFeats = JSON.parse(readFileSync('resources/srd/data/feats.json', 'utf8')).feat
  const feats = parseFeats([
    bundledFeats.find(
      ({ name, source }: { name: string; source: string }) =>
        name === 'Grappler' && source === 'XPHB',
    ),
    {
      name: 'Balance Training',
      source: 'XPHB',
      category: 'G',
      prerequisite: [{ level: 4 }],
      ability: [{ choose: { from: ['wis'] } }],
      entries: [],
    },
  ]) as Feat5e[]
  const base = makeCharacterFixture()
  const other = {
    id: 'other-improvement',
    className: 'Fighter',
    classSource: 'XPHB',
    level: 6,
    abilityChanges: { intelligence: 2 as const },
  }
  const character = makeCharacterFixture({
    name: 'Improvement Replacement',
    originSystem: '2024',
    allowedSources: ['XPHB'],
    variantRules: { abilityScoreMethod: 'custom' },
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 6 }],
    abilityScores: { ...base.abilityScores, strength: 12, dexterity: 12, wisdom: 19 },
    asiChoices: [
      {
        id: 'first-improvement',
        className: 'Fighter',
        classSource: 'XPHB',
        level: 4,
        abilityChanges: { strength: 2 },
      },
      other,
    ],
  })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-improvement-replacement',
    gameData: {
      ...MINIMAL_GAME_DATA,
      classes: fighter.classes as Class5e[],
      classFeatures: fighter.classFeatures as ClassFeature[],
      feats,
    },
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const row = page
    .getByRole('region', { name: 'Level 4 options' })
    .getByRole('group', { name: 'Ability Score Improvement', exact: true })
  const type = row.getByRole('combobox', { name: 'Improvement type' })
  const chooseType = async (name: string) => {
    await type.click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  const read = async () =>
    characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  const feat = page.getByRole('dialog', { name: 'Choose a feat' })
  const confirm = feat.getByRole('button', { name: 'Confirm', exact: true })
  await expect(type).toHaveText('Ability Score Increase')
  await chooseType('Take a Feat')
  await feat
    .getByRole('switch', { name: 'Show feats with unmet or unverified prerequisites' })
    .click()
  await expect(feat.getByRole('button', { name: /Grappler/ })).toBeDisabled()
  await expect(confirm).toBeDisabled()
  await feat.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(row.getByRole('button', { name: 'STR +2' })).toBeVisible()
  await expect(save).toBeDisabled()
  await chooseType('Take a Feat')
  await feat.getByRole('button', { name: /Balance Training/ }).click()
  await confirm.click()
  const setup = page.getByRole('dialog', { name: 'Configure: Balance Training' })
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(type).toHaveText('Take a Feat')
  await expect(row.getByRole('button', { name: 'Balance Training', exact: true })).toBeVisible()
  await save.click()
  await expect.poll(async () => (await read()).asiChoices).toEqual([other])
  expect((await read()).feats).toEqual([
    expect.objectContaining({
      name: 'Balance Training',
      className: 'Fighter',
      classSource: 'XPHB',
      classLevel: 4,
    }),
  ])

  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Ability Scores', exact: true }).click()
  const wisdom = page.getByRole('button', { name: 'Show wisdom details' })
  await expect(wisdom.getByText('Bonus +1', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await chooseType('Ability Score Increase')
  const ability = page.getByRole('dialog', { name: 'Ability Score Increase — Level 4' })
  const pickWisdom = ability.getByRole('button', { name: /^WIS\b/ })
  await expect(pickWisdom).toBeEnabled()
  await pickWisdom.click()
  await expect(pickWisdom.getByText('19 +2 → 20', { exact: true })).toBeVisible()
  await ability.getByRole('button', { name: 'Assign', exact: true }).click()
  await expect(type).toHaveText('Ability Score Increase')
  await expect(row.getByRole('button', { name: 'WIS +2' })).toBeVisible()
  await save.click()
  await expect.poll(async () => (await read()).feats).toEqual([])
  expect((await read()).asiChoices).toEqual([
    other,
    expect.objectContaining({ level: 4, abilityChanges: { wisdom: 2 } }),
  ])
})
