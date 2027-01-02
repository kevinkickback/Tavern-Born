import { readFile } from 'node:fs/promises'
import { PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import { expect, test } from '@playwright/test'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import { prepareToolProficiencySources } from '@/lib/5etools/toolProficiencySource'
import type { GameData } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeGameDataFixture, makeRaceFixture } from '../fixtures/gameDataFixtures'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
  openHomebrewSections,
  saveHomebrewDraft,
  waitForHomebrewWork,
} from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { openCharacterFromHome, readPersistedCharacters, seedAppState } from './helpers/startup'

test('incomplete casting JSON survives draft save and reopen and can be corrected without replacement', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 950 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'casting-draft-recovery',
    currentCache: true,
    characters: [],
    gameData: makeGameDataFixture(),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  await page.getByRole('link', { name: 'Classes', exact: true }).click()
  await newHomebrewEntry(page, 'New class')
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Recovery Adept')
  await editor.getByRole('button', { name: 'Create casting progression', exact: true }).click()
  await expect(editor.getByLabel('Total cantrips')).toHaveValue('0')
  const usable = () =>
    page.evaluate(async () => {
      const path = '/src/store/gameDataStore.ts'
      const { useGameDataStore } = await import(path)
      const state = useGameDataStore.getState()
      return {
        documents: state.homebrewLibrary?.packs.map((pack: { document: string }) => pack.document),
        classes: state.gameData?.classes.map((row: { name: string }) => row.name),
      }
    })
  const before = await usable()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const input = preview.getByRole('textbox', { name: 'Entry JSON text', exact: true })
  const document = JSON.parse(await input.inputValue())
  const safe = document.class[0].homebrewCasting
  const owner = document.class[0]
  const knownFeature = `Recovery Watch|${owner.name}|${owner.source}|1|${owner.source}`
  owner.classFeatures = [
    knownFeature,
    `Unresolved Watch|${owner.name}|${owner.source}|2|${owner.source}`,
  ]
  document.classFeature = [
    {
      name: 'Recovery Watch',
      className: owner.name,
      classSource: owner.source,
      source: owner.source,
      level: 1,
      page: 5,
      entries: ['Watch carefully.'],
    },
  ]
  document.class[0].homebrewCasting = {
    level: {},
    listBase: { name: {}, source: 'PHB' },
    extra: { retained: ['opaque'] },
  }
  const raw = JSON.stringify(document, null, 2)
  await input.fill(raw)
  const notice = 'Review this casting progression in JSON. Your draft is kept unchanged.'
  await expect(editor.getByText(notice, { exact: true })).toBeVisible()
  const featureNotice =
    'Review these class features in JSON. Their references cannot be safely edited in the form. Your references are kept unchanged.'
  await expect(editor.getByText(featureNotice, { exact: true })).toBeVisible()
  await expect(editor.getByRole('textbox', { name: 'Name', exact: true })).toBeDisabled()
  await expect(editor.getByRole('button', { name: 'Add feature', exact: true })).toBeDisabled()
  await expect(editor.getByRole('button', { name: 'Edit feature', exact: true })).toBeDisabled()
  await expect(
    editor.getByRole('button', { name: 'Create casting progression', exact: true }),
  ).toHaveCount(0)
  await expect(
    editor.getByRole('button', { name: 'Use casting template', exact: true }),
  ).toHaveCount(0)
  await saveHomebrewDraft(page)
  await expect(input).toHaveValue(raw)
  expect(await usable()).toEqual(before)
  await page.reload()
  await expect(editor.getByText(notice, { exact: true })).toBeVisible()
  await expect(editor.getByText(featureNotice, { exact: true })).toBeVisible()
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await expect(preview.getByText(notice, { exact: true })).toBeVisible()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  await expect(input).toHaveValue(raw)
  expect(await usable()).toEqual(before)
  document.class[0].homebrewCasting = { ...safe, extra: document.class[0].homebrewCasting.extra }
  owner.classFeatures = [knownFeature]
  await input.fill(JSON.stringify(document, null, 2))
  await expect(editor.getByLabel('Total cantrips')).toHaveValue('0')
  await expect(editor.getByText(notice, { exact: true })).toHaveCount(0)
  await expect(editor.getByText(featureNotice, { exact: true })).toHaveCount(0)
  await expect(editor.getByRole('textbox', { name: 'Name', exact: true })).toBeEnabled()
  await expect(editor.getByRole('button', { name: 'Edit feature', exact: true })).toBeEnabled()
  await editor.getByRole('button', { name: 'Remove spellcasting progression', exact: true }).click()
  await expect(
    editor.getByRole('button', { name: 'Create casting progression', exact: true }),
  ).toBeVisible()
  await expect
    .poll(async () => JSON.parse(await input.inputValue()).class[0].homebrewCasting ?? null)
    .toBeNull()
  expect(await usable()).toEqual(before)
  await waitForHomebrewWork(page)
})

test('reopens and exports an authored class with its same-pack subclass', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000)
  const phb = JSON.parse(await readFile('resources/srd/data/spells/spells-phb.json', 'utf8')) as {
    spell: { name: string; source: string }[]
  }
  const optionalData = JSON.parse(
    await readFile('resources/srd/data/optionalfeatures.json', 'utf8'),
  ) as {
    optionalfeature: { name: string; source: string }[]
  }
  const equipment: GameData['items'] = [
    { name: 'Flute', source: 'PHB', type: 'INS|PHB', rarity: 'none' },
    { name: 'Dice Set', source: 'PHB', type: 'GS|PHB', rarity: 'none' },
    { name: 'Rope', source: 'PHB', type: 'G' },
    { name: 'Arcane Focus', source: 'PHB', type: 'SCF', items: ['Crystal|PHB', 'Wand|PHB'] },
    { name: 'Crystal', source: 'PHB', type: 'SCF', rarity: 'none' },
    { name: 'Wand', source: 'PHB', type: 'SCF', rarity: 'none' },
    {
      name: 'Longbow',
      source: 'PHB',
      type: 'R|PHB',
      weapon: true,
      weaponCategory: 'martial',
      startingEquipmentCategory: 'Basic',
    },
  ]
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-classes',
    characters: [],
    gameData: makeGameDataFixture({
      ...makeBundledClassCastingLayer('class/class-wizard.json'),
      races: [makeRaceFixture({ name: 'Human', source: 'PHB' })],
      optionalfeatures: optionalData.optionalfeature.filter(
        (row) => row.name === 'Defense' && row.source === 'PHB',
      ),
      backgrounds: [{ name: 'Acolyte', source: 'PHB', edition: 'classic' }],
      items: prepareToolProficiencySources(equipment, equipment),
      spells: parseSpells(
        phb.spell.filter(({ name, source }) => name === 'Shield' && source === 'PHB'),
      ) as GameData['spells'],
      sources: [{ name: 'Player’s Handbook', abbreviation: 'PHB', group: 'core' }],
    }),
  })
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await createHomebrewBundle(page, 'Harbor Classes', 'HC', '2014')
  await page.getByRole('link', { name: 'Classes', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')
  await newHomebrewEntry(page, 'New class')
  await saveHomebrewDraft(page)
  await expect(preview.getByRole('alert')).toContainText('Enter a name for this entry.')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Harbor Sentinel')
  const introduction = editor.getByLabel('Class introduction', { exact: true })
  if (!(await introduction.isVisible()))
    await editor
      .locator('summary')
      .filter({ hasText: /^Class introduction$/ })
      .click()
  await introduction.fill('Harbor sentinels keep the watch.')
  await expect(preview.getByText('Harbor sentinels keep the watch.', { exact: true })).toBeVisible()
  await introduction.fill('')
  await expect(preview.getByText('Harbor sentinels keep the watch.', { exact: true })).toHaveCount(
    0,
  )
  await introduction.fill('Harbor sentinels keep the watch.')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Hit die' }), 'd10')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Primary ability' }), 'Strength')
  await editor.getByRole('checkbox', { name: 'Strength saving throw', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Constitution saving throw', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Light armor', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Simple weapons', exact: true }).check()
  const fixedWeapons = editor
    .getByRole('group', { name: 'Starting proficiencies', exact: true })
    .getByLabel('Fixed weapon proficiencies', { exact: true })
  await fixedWeapons.fill('{@item Longbow|PHB|longbows}')
  await fixedWeapons.fill('')
  await fixedWeapons.fill('{@item Longbow|PHB|longbows}')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Equipment setup', exact: true }),
    'Manual setup',
  )
  await editor
    .getByLabel('Starting equipment rules', { exact: true })
    .fill('Choose a harbor outfit and add it in Inventory.')
  await editor
    .getByLabel('Additional equipment rules', { exact: true })
    .fill('Keep a family keepsake.')
  await editor.getByLabel('Starting gold alternative', { exact: true }).fill('{@dice 4d4} gp')
  await expect(preview).toContainText('Choose a harbor outfit and add it in Inventory.')
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const manualJson = preview.getByRole('textbox', { name: 'Entry JSON text' })
  expect(JSON.parse(await manualJson.inputValue()).class[0].startingEquipment).not.toHaveProperty(
    'defaultData',
  )
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Equipment setup', exact: true }),
    'Automatic packages',
  )
  await editor.getByLabel('Starting items', { exact: true }).fill('Rope|PHB')
  await editor.getByLabel('Starting money (cp)', { exact: true }).fill('200')
  await editor.getByRole('button', { name: 'Configure equipment packages', exact: true }).click()
  await editor.getByRole('button', { name: 'Remove automatic packages', exact: true }).click()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  expect(JSON.parse(await manualJson.inputValue()).class[0].startingEquipment).toMatchObject({
    defaultData: [],
    default: ['Choose a harbor outfit and add it in Inventory.'],
    entries: ['Keep a family keepsake.'],
    goldAlternative: '{@dice 4d4} gp',
  })
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Equipment setup', exact: true }),
    'Manual setup',
  )
  await expect(editor.getByLabel('Starting equipment rules', { exact: true })).toHaveValue(
    'Choose a harbor outfit and add it in Inventory.',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Equipment setup', exact: true }),
    'Automatic packages',
  )
  await editor.getByLabel('Starting items', { exact: true }).fill('Rope|PHB')
  await editor.getByLabel('Starting money (cp)', { exact: true }).fill('200')

  await editor.getByLabel('Fixed tool proficiencies', { exact: true }).fill("Smith's Tools")
  const training = editor.getByRole('group', { name: 'Starting proficiencies', exact: true })
  await training.getByRole('button', { name: 'Add tool choice', exact: true }).click()
  await chooseSelectOption(
    training.getByRole('combobox', { name: 'Tool choice 1 category' }),
    'Musical instruments',
  )
  await expect(training.getByLabel('Tool choice 1 count', { exact: true })).toHaveValue('1')
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const trainingJson = preview.getByRole('textbox', { name: 'Entry JSON text' })
  const flatTraining = JSON.parse(await trainingJson.inputValue())
  flatTraining.class[0].startingProficiencies.tools = [
    "Smith's Tools",
    'one musical instrument or one gaming set of your choice',
  ]
  delete flatTraining.class[0].startingProficiencies.toolProficiencies
  await trainingJson.fill(JSON.stringify(flatTraining, null, 2))
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await expect(training.getByRole('button', { name: 'Add tool choice', exact: true })).toHaveCount(
    0,
  )
  await training.getByRole('button', { name: 'Edit tool choices', exact: true }).click()
  await expect(training.getByLabel('Fixed tool proficiencies', { exact: true })).toHaveValue(
    "Smith's Tools",
  )
  await expect(training.getByLabel('Tool choice 1 count', { exact: true })).toHaveValue('1')
  await expect(training.getByLabel('Tool choice 1 eligible tools', { exact: true })).toHaveValue(
    'musical instrument\ngaming set',
  )

  await training
    .getByRole('group', { name: 'Fixed skill proficiencies' })
    .getByRole('checkbox', { name: 'arcana', exact: true })
    .check()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Skill proficiency choices' }),
    'Choose any skill',
  )
  await expect(editor.getByLabel('Number of skill choices', { exact: true })).toHaveValue('2')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Skill proficiency choices' }),
    'None',
  )
  await expect(
    training
      .getByRole('group', { name: 'Fixed skill proficiencies' })
      .getByRole('checkbox', { name: 'arcana', exact: true }),
  ).toBeChecked()
  await editor.locator('summary').filter({ hasText: 'Multiclass rules' }).click()
  await editor.getByRole('button', { name: 'Add multiclass rules' }).click()
  await editor.getByLabel('CON minimum', { exact: true }).fill('13')
  await editor.getByLabel('STR alternative', { exact: true }).fill('13')
  await editor.getByLabel('DEX alternative', { exact: true }).fill('13')
  await editor.getByRole('button', { name: 'Add alternative group', exact: true }).click()
  await editor.getByLabel('Alternative 3 WIS minimum', { exact: true }).fill('13')
  await editor.getByRole('button', { name: 'Remove alternative 1', exact: true }).click()
  await expect(editor.getByLabel('Alternative 2 STR minimum', { exact: true })).toHaveValue('13')
  await expect(editor.getByLabel('Alternative 2 WIS minimum', { exact: true })).toHaveValue('13')

  const multiclassTraining = editor.getByRole('group', { name: 'Multiclass proficiencies' })
  await multiclassTraining.getByRole('checkbox', { name: 'Light armor', exact: true }).check()
  await multiclassTraining
    .getByRole('group', { name: 'Fixed skill proficiencies' })
    .getByRole('checkbox', { name: 'medicine', exact: true })
    .check()
  await chooseSelectOption(
    multiclassTraining.getByRole('combobox', { name: 'Skill proficiency choices' }),
    'Choose any skill',
  )
  await multiclassTraining.getByLabel('Number of skill choices', { exact: true }).fill('1')
  await multiclassTraining
    .getByRole('group', { name: 'Fixed skill proficiencies' })
    .getByRole('checkbox', { name: 'medicine', exact: true })
    .uncheck()
  await expect(
    multiclassTraining.getByLabel('Number of skill choices', { exact: true }),
  ).toHaveValue('1')
  await multiclassTraining
    .getByRole('group', { name: 'Fixed skill proficiencies' })
    .getByRole('checkbox', { name: 'medicine', exact: true })
    .check()
  await editor.getByRole('button', { name: 'Configure equipment packages' }).click()
  await editor.getByRole('button', { name: 'Add option', exact: true }).click()
  await editor.getByRole('button', { name: 'Add money', exact: true }).click()
  await editor.getByLabel('Entry 1 money (cp)', { exact: true }).fill('100')
  await editor.getByRole('button', { name: 'Add option', exact: true }).click()
  await editor.getByRole('button', { name: 'Add money', exact: true }).click()
  await editor.getByLabel('Entry 1 money (cp)', { exact: true }).fill('5000')
  await editor.getByRole('button', { name: 'Add option', exact: true }).click()
  await editor.getByRole('button', { name: 'Add item choice', exact: true }).click()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Entry 1 choice category' }),
    'Martial weapons',
  )
  await editor.getByLabel('Entry 1 quantity', { exact: true }).fill('2')
  const equipmentRules =
    '(a) One gold piece or (b) fifty gold pieces or (c) two {@filter martial weapons|items|source=PHB|category=basic|type=martial weapon}'
  await editor.getByLabel('Equipment block rules', { exact: true }).fill(equipmentRules)
  await editor.getByRole('button', { name: 'Add block', exact: true }).click()
  await expect(editor.getByLabel('Equipment block rules', { exact: true })).toHaveValue('')
  await editor.getByLabel('Equipment block rules', { exact: true }).fill('Temporary second block.')
  await editor.getByRole('button', { name: 'Remove block', exact: true }).click()
  await expect(editor.getByLabel('Equipment block rules', { exact: true })).toHaveValue(
    equipmentRules,
  )
  await editor.getByRole('button', { name: 'Add block', exact: true }).click()
  await editor.getByRole('button', { name: 'Add item', exact: true }).click()
  await editor.getByLabel('Entry 1 item printing', { exact: true }).fill('Arcane Focus|PHB')
  await editor.getByLabel('Equipment block rules', { exact: true }).fill('{@item Arcane Focus|PHB}')

  const addFeature = async (name: string, level: string, rules: string) => {
    await editor.getByRole('button', { name: 'Add feature', exact: true }).click()
    const feature = page.getByRole('dialog', { name: 'Add class feature' })
    await expect(
      feature.getByRole('heading', { name: 'Add class feature', exact: true }),
    ).toBeFocused()
    await feature.getByLabel('Feature name').fill(name)
    await chooseSelectOption(feature.getByRole('combobox', { name: 'Feature level' }), level)
    await feature.getByRole('button', { name: 'Save feature' }).click()
    await editor.getByLabel('Feature rules text').fill(rules)
  }
  await openHomebrewSections(page, ['Feat progression'])
  const featProgression = editor.getByRole('group', { name: 'Feat progression', exact: true })
  await featProgression.getByRole('button', { name: 'Add feat progression', exact: true }).click()
  await featProgression.getByLabel('Choice name', { exact: true }).fill('Harbor Training')
  await featProgression.getByLabel('Feat category codes (comma separated)').fill('G, HARBOR')
  await featProgression.getByLabel('Total options at level 1').fill('1')
  await addFeature('Watch the Tide', '1', 'You can read the {@b harbor currents} at a glance.')
  await openHomebrewSections(page, ['Feature choices'])
  const featureChoices = editor.getByRole('group', { name: 'Feature choices', exact: true })
  await featureChoices.getByRole('button', { name: 'Add option block', exact: true }).click()
  await featureChoices.getByLabel('Class option references', { exact: true }).fill('Defense')
  await featureChoices.getByLabel('Number of class options to choose', { exact: true }).fill('1')

  await addFeature('Lantern Watch', '2', 'Your lantern marks a safe way across the harbor.')
  await addFeature('Harbor Specialty', '2', 'Choose a harbor specialty.')
  await editor.getByRole('checkbox', { name: /grants a subclass feature/i }).check()
  await addFeature('Specialty Improvement', '3', 'Gain a feature from your specialty.')
  await editor.getByRole('checkbox', { name: /grants a subclass feature/i }).check()
  await editor.getByRole('button', { name: 'Create casting progression' }).click()
  await editor.getByLabel('Total spells learned').fill('1')
  await editor.getByLabel('Rank 1 slots').fill('2')
  await editor.getByRole('button', { name: 'Copy this row through level 20' }).click()
  await editor.getByLabel('Additional spell printings').fill('Shield|PHB')
  await editor.getByRole('button', { name: 'Add Spellcasting feature at level 1' }).click()
  await expect(preview.getByRole('heading', { name: 'Watch the Tide · Level 1' })).toBeVisible()
  await expect(preview.getByText('harbor currents', { exact: true })).toHaveJSProperty(
    'tagName',
    'STRONG',
  )
  await waitForHomebrewWork(page)
  await page.reload()
  await expect(preview.getByRole('heading', { name: 'Lantern Watch · Level 2' })).toBeVisible()
  await preview.getByRole('tab', { name: 'JSON' }).click()
  const pack = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  expect(pack.class[0].featProgression).toEqual([
    { name: 'Harbor Training', category: ['G', 'HARBOR'], progression: { '1': 1 } },
  ])
  const homebrewSourceId = pack._meta.sources[0].json
  expect(pack.class[0].startingEquipment.defaultData).toEqual([
    {
      _: ['Rope|PHB', { value: 200 }],
      A: [{ value: 100 }],
      B: [{ value: 5000 }],
      C: [{ equipmentType: 'weaponMartial', quantity: 2 }],
    },
    { _: ['Arcane Focus|PHB'] },
  ])
  expect(pack.class[0].startingEquipment.default).toEqual([
    equipmentRules,
    '{@item Arcane Focus|PHB}',
  ])
  expect(pack.class[0].entries).toEqual(['Harbor sentinels keep the watch.'])
  expect(pack.class[0].startingProficiencies.toolProficiencies).toEqual([
    { "smith's tools": true, choose: { from: ['musical instrument', 'gaming set'], count: 1 } },
  ])
  expect(pack.class[0].startingProficiencies.skills).toEqual([{ arcana: true }])
  expect(pack.class[0].multiclassing).toMatchObject({
    requirements: { con: 13, or: [{ dex: 13 }, { str: 13, wis: 13 }] },
    proficienciesGained: { armor: ['light'], skills: [{ medicine: true, any: 1 }] },
  })
  expect(pack.class[0].classFeatures).toEqual([
    `Watch the Tide|Harbor Sentinel|${homebrewSourceId}|1|${homebrewSourceId}`,
    `Lantern Watch|Harbor Sentinel|${homebrewSourceId}|2|${homebrewSourceId}`,
    {
      classFeature: `Harbor Specialty|Harbor Sentinel|${homebrewSourceId}|2|${homebrewSourceId}`,
      gainSubclassFeature: true,
    },
    {
      classFeature: `Specialty Improvement|Harbor Sentinel|${homebrewSourceId}|3|${homebrewSourceId}`,
      gainSubclassFeature: true,
    },
    `Spellcasting|Harbor Sentinel|${homebrewSourceId}|1|${homebrewSourceId}`,
  ])
  const alternativeSkills = structuredClone(pack)
  alternativeSkills.class[0].startingProficiencies.skills = [{ arcana: true }, { medicine: true }]
  const entryJson = preview.getByRole('textbox', { name: 'Entry JSON text' })
  await entryJson.fill(JSON.stringify(alternativeSkills, null, 2))
  await expect(training.getByText(/Skill proficiency choices is kept in JSON/)).toBeVisible()
  await expect(training.getByRole('group', { name: 'Fixed skill proficiencies' })).toHaveCount(0)
  await training.getByRole('checkbox', { name: 'Light armor', exact: true }).uncheck()
  expect(JSON.parse(await entryJson.inputValue()).class[0].startingProficiencies.skills).toEqual([
    { arcana: true },
    { medicine: true },
  ])
  alternativeSkills.class[0].startingProficiencies.skills = [null]
  await entryJson.fill(JSON.stringify(alternativeSkills, null, 2))
  await expect(training.getByText(/Skill proficiency choices is kept in JSON/)).toBeVisible()
  await expect(training.getByRole('group', { name: 'Fixed skill proficiencies' })).toHaveCount(0)
  await entryJson.fill(JSON.stringify(pack, null, 2))
  const fullProgression = structuredClone(pack)
  while (fullProgression.class[0].classFeatures.length < 64) {
    const index = fullProgression.class[0].classFeatures.length
    const feature = {
      name: `Additional training ${index + 1}`,
      className: 'Harbor Sentinel',
      classSource: homebrewSourceId,
      source: homebrewSourceId,
      level: 4 + (index % 17),
      entries: [`Additional training rules ${index + 1}.`],
    }
    fullProgression.classFeature.push(feature)
    fullProgression.class[0].classFeatures.push(
      `${feature.name}|${feature.className}|${feature.classSource}|${feature.level}|${feature.source}`,
    )
  }
  fullProgression.class[0].reprintedAs = [{ uid: 'Harbor Sentinel|NewHarbor', edition: 'one' }]
  await preview
    .getByRole('textbox', { name: 'Entry JSON text' })
    .fill(JSON.stringify(fullProgression, null, 2))
  await expect(editor.getByRole('button', { name: 'Add feature', exact: true })).toBeDisabled()
  await waitForHomebrewWork(page)
  await page.reload()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const restoredProgression = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  expect(restoredProgression.class[0].classFeatures).toHaveLength(64)
  expect(restoredProgression.class[0].reprintedAs).toEqual(fullProgression.class[0].reprintedAs)
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Feature', exact: true }),
    'Additional training 64 · Level 16',
  )
  await expect(editor.getByLabel('Feature rules text', { exact: true })).toHaveValue(
    'Additional training rules 64.',
  )
  await editor.getByRole('button', { name: 'Remove feature', exact: true }).click()
  await expect(editor.getByRole('button', { name: 'Add feature', exact: true })).toBeEnabled()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Feature', exact: true }),
    'Watch the Tide · Level 1',
  )
  const nativePack = structuredClone(pack)
  const nativeClass = nativePack.class[0]
  delete nativeClass.featProgression
  const nativeCasting = nativeClass.homebrewCasting
  delete nativeClass.homebrewCasting
  Object.assign(nativeClass, {
    spellcastingAbility: nativeCasting.ability,
    casterProgression: nativeCasting.progression,
    classSpells: ['Shield'],
    classTableGroups: [
      {
        title: 'Harbor Training',
        colLabels: ['Practice die'],
        rows: Array.from({ length: 20 }, () => [
          { type: 'dice', toRoll: [{ number: 1, faces: 6 }] },
        ]),
      },
      {
        colLabels: ['Cantrips Known', 'Spells Known', '{@filter 1st|spells|level=1}', 'Practice'],
        colStyles: ['cantrips', 'known', 'slots', 'practice'],
        rows: Array.from({ length: 20 }, (_, index) => ['—', index ? '2' : '1', '2', 'Study']),
      },
    ],
  })
  nativeClass.startingProficiencies.weaponProficiencies = [{ simple: true, 'Longbow|PHB': true }]
  nativePack.classFeature
    .find((feature: { name: string }) => feature.name === 'Spellcasting')
    .entries.push({ type: 'abilityDc', name: 'Spell', attributes: ['int'] })
  nativePack.classFeature[0].entries.push({
    type: 'table',
    rows: [[{ type: 'bonus', value: 2 }, 'Harbor practice']],
  })
  const json = preview.getByRole('textbox', { name: 'Entry JSON text' })
  await json.fill(JSON.stringify(nativePack, null, 2))
  const customize = editor.getByRole('button', { name: 'Customize casting progression' })
  await expect(customize).toBeVisible()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'View native casting at level' }),
    '2',
  )
  await expect(editor.getByLabel('Native casting totals')).toContainText('Rank 1: 2')
  await expect(
    editor.getByLabel('Native casting totals').getByText('2', { exact: true }),
  ).toBeVisible()
  await waitForHomebrewWork(page)
  await page.reload()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  expect(JSON.parse(await json.inputValue()).class[0].spellsKnownProgression).toBeUndefined()
  expect(JSON.parse(await json.inputValue()).class[0].classTableGroups[1].colLabels).toEqual(
    nativeClass.classTableGroups[1].colLabels,
  )
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await expect(preview.getByText('Harbor Training', { exact: true })).toBeVisible()
  await expect(preview.getByRole('cell', { name: '1d6', exact: true })).toHaveCount(20)
  await expect(preview.getByRole('cell', { name: '+2', exact: true })).toBeVisible()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  await editor
    .getByRole('group', { name: 'Starting proficiencies', exact: true })
    .getByRole('checkbox', { name: 'Simple weapons', exact: true })
    .uncheck()
  await editor
    .getByRole('group', { name: 'Starting proficiencies', exact: true })
    .getByRole('checkbox', { name: 'Simple weapons', exact: true })
    .check()
  await expect
    .poll(
      async () =>
        JSON.parse(await json.inputValue()).class[0].startingProficiencies.weaponProficiencies,
    )
    .toEqual([{ 'Longbow|PHB': true, simple: true }])
  await fixedWeapons.fill('Longbow')
  await expect
    .poll(
      async () =>
        JSON.parse(await json.inputValue()).class[0].startingProficiencies.weaponProficiencies,
    )
    .toBeUndefined()
  await fixedWeapons.fill('{@item Longbow|PHB|longbows}')
  await customize.click()
  await expect(editor.getByLabel('Total spells learned')).toHaveValue('1')
  await expect
    .poll(async () => JSON.parse(await json.inputValue()).class[0])
    .toMatchObject({
      homebrewCasting: { mode: 'known', spellList: ['Shield|PHB'] },
    })
  expect(JSON.parse(await json.inputValue()).class[0].spellcastingAbility).toBeUndefined()
  expect(JSON.parse(await json.inputValue()).class[0].classTableGroups[1]).toMatchObject({
    colLabels: ['Practice'],
    colStyles: ['practice'],
    rows: Array.from({ length: 20 }, () => ['Study']),
  })
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Edit casting at level' }), '2')
  await expect(editor.getByLabel('Total spells learned')).toHaveValue('2')
  await editor.getByLabel('Total spells learned').fill('3')
  await editor.getByRole('button', { name: 'Copy this row through level 20' }).click()
  await waitForHomebrewWork(page)
  await page.reload()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  expect(JSON.parse(await json.inputValue()).class[0].homebrewCasting.spells[1]).toBe(3)
  expect(JSON.parse(await json.inputValue()).class[0].homebrewCasting.spells[19]).toBe(3)
  await editor.getByRole('button', { name: 'Remove spellcasting progression' }).click()
  await waitForHomebrewWork(page)
  await page.reload()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const clearedCasting = JSON.parse(await json.inputValue()).class[0]
  expect(clearedCasting.homebrewCasting).toBeUndefined()
  expect(clearedCasting.classTableGroups[1].colLabels).toEqual(['Practice'])
  await expect(customize).toHaveCount(0)
  await openHomebrewSections(page, ['Spellcasting'])
  await expect(editor.getByRole('button', { name: 'Create casting progression' })).toBeVisible()
  const pactPack = structuredClone(nativePack)
  const pactClass = pactPack.class[0]
  pactClass.cantripProgression = nativeCasting.cantrips
  pactClass.spellsKnownProgression = nativeCasting.spells
  pactClass.casterProgression = 'pact'
  pactClass.classFeatures = pactClass.classFeatures.map(
    (reference: string | { classFeature: string }) => {
      if (typeof reference === 'string') return reference.replace(/^Spellcasting\|/, 'Pact Magic|')
      return {
        ...reference,
        classFeature: reference.classFeature.replace(/^Spellcasting\|/, 'Pact Magic|'),
      }
    },
  )
  const pactFeature = pactPack.classFeature.find(
    (feature: { name: string }) => feature.name === 'Spellcasting',
  )
  pactFeature.name = 'Pact Magic'
  pactClass.classTableGroups[1] = {
    title: 'Pact Magic',
    colLabels: ['Spell Slots', 'Slot Level', 'Invocations Known'],
    rows: Array.from({ length: 20 }, () => ['2', '1st', 0]),
  }
  await json.fill(JSON.stringify(pactPack, null, 2))
  await expect(editor.getByText(/Native Pact Magic spells-known progression/)).toBeVisible()
  await customize.click()
  const convertedPact = JSON.parse(await json.inputValue())
  expect(convertedPact.class[0].homebrewCasting.progression).toBe('pact')
  expect(convertedPact.class[0].classTableGroups[1].colLabels).toEqual(['Invocations Known'])
  expect(
    convertedPact.classFeature.filter((feature: { name: string }) => feature.name === 'Pact Magic'),
  ).toHaveLength(0)
  expect(
    convertedPact.classFeature.find((feature: { name: string }) => feature.name === 'Spellcasting')
      .entries,
  ).toEqual(pactFeature.entries)
  expect(
    convertedPact.class[0].classFeatures.some((reference: string | { classFeature: string }) =>
      (typeof reference === 'string' ? reference : reference.classFeature).startsWith(
        'Pact Magic|',
      ),
    ),
  ).toBe(false)
  // Native preparation and book fields share the existing editable controls after explicit conversion.
  const preparedPack = structuredClone(nativePack)
  delete preparedPack.class[0].spellsKnownProgression
  preparedPack.class[0].cantripProgression = nativeCasting.cantrips
  Object.assign(preparedPack.class[0], {
    preparedSpellsProgression: Array.from({ length: 20 }, () => 1),
    preparedSpellsChange: 'restLong',
  })
  await json.fill(JSON.stringify(preparedPack, null, 2))
  await expect(editor.getByText(/Native prepared-spell progression/)).toBeVisible()
  await customize.click()
  await expect(editor.getByRole('combobox', { name: 'Casting mode' })).toContainText(
    'Prepare from class list',
  )
  await expect(editor.getByLabel('Prepared spell limit', { exact: true })).toHaveValue('1')
  const levelPack = structuredClone(preparedPack)
  levelPack.class[0].preparedSpellsChange = 'level'
  await json.fill(JSON.stringify(levelPack, null, 2))
  await customize.click()
  await expect
    .poll(async () => JSON.parse(await json.inputValue()).class[0].homebrewCasting)
    .toMatchObject({ mode: 'known', preparedOnLevelUp: true })
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Casting mode' }),
    'Prepare from class list',
  )
  expect(
    JSON.parse(await json.inputValue()).class[0].homebrewCasting.preparedOnLevelUp,
  ).toBeUndefined()
  const bookPack = structuredClone(preparedPack)
  Object.assign(bookPack.class[0], {
    spellsKnownProgressionFixed: Array.from({ length: 20 }, (_, index) => (index < 2 ? 1 : 0)),
    spellsKnownProgressionFixedAllowLowerLevel: true,
  })
  await json.fill(JSON.stringify(bookPack, null, 2))
  await expect(editor.getByText(/Native spellbook progression/)).toBeVisible()
  await customize.click()
  await expect(editor.getByRole('combobox', { name: 'Casting mode' })).toContainText('Spellbook')
  await expect(editor.getByLabel('Total spells learned', { exact: true })).toHaveValue('1')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Edit casting at level' }), '2')
  await expect(editor.getByLabel('Total spells learned', { exact: true })).toHaveValue('2')
  await expect(editor.getByLabel('Prepared spell limit', { exact: true })).toHaveValue('1')
  const unsupportedPack = structuredClone(preparedPack)
  delete unsupportedPack.class[0].preparedSpellsChange
  await json.fill(JSON.stringify(unsupportedPack, null, 2))
  await expect(customize).toBeHidden()
  await expect(editor.getByText(/Declare when prepared spells can change/)).toBeVisible()
  await json.fill(JSON.stringify(nativePack, null, 2))
  await expect(customize).toBeVisible()
  await preview.getByRole('tab', { name: 'Preview' }).click()
  await expect(
    preview.getByText('Spell save DC = 8 + your proficiency bonus + your Intelligence modifier'),
  ).toBeVisible()
  await newHomebrewEntry(page, 'New class')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Lantern Adept')
  await editor.getByRole('checkbox', { name: 'Constitution saving throw', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Charisma saving throw', exact: true }).check()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Casting template' }),
    'Wizard (PHB)',
  )
  await editor.getByRole('button', { name: 'Use casting template', exact: true }).click()
  await expect(editor.getByLabel('Rank 1 slots')).toHaveValue('2')
  await expect(editor.getByLabel('Total spells learned')).toHaveValue('6')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Edit casting at level' }), '20')
  await expect(editor.getByLabel('Total spells learned')).toHaveValue('44')
  await editor.getByRole('button', { name: 'Add Spellcasting feature at level 1' }).click()
  await applyHomebrewEntry(page, 'Add class')
  await page.getByRole('link', { name: 'Subclasses', exact: true }).click()
  await newHomebrewEntry(page, 'New subclass')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Dock Runner')
  await editor.getByLabel('Short name').fill('Dock')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Parent class printing' }),
    `Harbor Sentinel (${homebrewSourceId})`,
  )
  for (const [name, level, prose] of [
    ['Dock Initiation', '2', 'You know the hidden paths between the piers.'],
    ['Highwater Step', '3', 'You can cross flooded docks without slowing down.'],
  ]) {
    await editor.getByRole('button', { name: 'Add feature', exact: true }).click()
    const feature = page.getByRole('dialog', { name: 'Add subclass feature', exact: true })
    await expect(
      feature.getByRole('heading', { name: 'Add subclass feature', exact: true }),
    ).toBeFocused()
    await feature.getByLabel('Feature name').fill(name)
    await chooseSelectOption(feature.getByRole('combobox', { name: 'Feature level' }), level)
    await feature.getByRole('button', { name: 'Save feature', exact: true }).click()
    await editor.getByLabel('Feature rules text').fill(prose)
  }
  await applyHomebrewEntry(page, 'Add subclass')

  await page.goto('/#/')
  await page.getByRole('button', { name: 'Create character', exact: true }).first().click()
  const wizard = page.getByRole('dialog', { name: 'Create new character' })
  const next = wizard.getByRole('button', { name: 'Next', exact: true })
  const name = 'Harbor Sentry'
  await wizard.getByLabel('Character Name').fill(name)
  await next.click()
  await wizard.getByRole('button', { name: /5e Legacy/ }).click()
  await next.click()
  const source = wizard.getByRole('button', { name: /Harbor Classes/ })
  await expect(source).toHaveAttribute('aria-pressed', 'false')
  await source.click()
  await next.click()
  await expect(wizard.getByRole('heading', { name: 'Choose a race' })).toBeVisible()
  await wizard.getByRole('button', { name: /^Human\s+PHB/ }).click()
  await next.click()
  await wizard
    .getByRole('button', { name: new RegExp(`^Harbor Sentinel\\s+${homebrewSourceId}`, 'i') })
    .click()
  await chooseSelectOption(
    wizard.getByRole('combobox', { name: /Choose arcane focus.*starting equipment choice 2/i }),
    'Crystal',
  )
  await wizard.getByRole('button', { name: 'Choose Watch the Tide', exact: true }).click()
  const optionPicker = page.getByRole('dialog', { name: 'Choose Watch the Tide', exact: true })
  await optionPicker.getByText('Defense', { exact: true }).click()
  await optionPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
  await wizard.getByRole('button', { name: 'Choose spells', exact: true }).click()
  const spellChoices = page.getByRole('dialog', { name: 'Harbor Sentinel spells at level 1' })
  await spellChoices
    .getByRole('group', { name: 'Spell 1', exact: true })
    .getByRole('button', { name: 'Choose', exact: true })
    .click()
  const spellPicker = page.getByRole('dialog', { name: 'Choose spell 1', exact: true })
  await spellPicker.getByText('Shield', { exact: true }).click()
  await spellPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
  await spellChoices.getByRole('button', { name: 'Apply spell choices', exact: true }).click()
  await next.click()
  await wizard.getByRole('button', { name: /^Acolyte\s+PHB/ }).click()
  await next.click()
  await wizard.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await wizard.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(wizard).toBeHidden()
  const persisted = async () =>
    characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
  await expect.poll(async () => (await persisted())?.name).toBe(name)
  expect(await persisted()).toMatchObject({
    initialClass: { name: 'Harbor Sentinel', source: homebrewSourceId },
    classProgression: [{ name: 'Harbor Sentinel', source: homebrewSourceId, levels: 1 }],
    equipment: expect.arrayContaining([
      expect.objectContaining({ name: 'Rope', source: 'PHB' }),
      expect.objectContaining({ name: 'Crystal', source: 'PHB' }),
    ]),
    proficiencies: {
      skills: expect.arrayContaining(['arcana']),
      armor: expect.arrayContaining(['light']),
      weapons: expect.arrayContaining(['simple', 'Longbow']),
      tools: expect.arrayContaining(["Smith's Tools"]),
    },
    classChoiceSelections: expect.arrayContaining([
      expect.objectContaining({
        kind: 'optional-feature',
        selected: [expect.objectContaining({ name: 'Defense', source: 'PHB' })],
      }),
    ]),
    managedClassSpellChoices: expect.arrayContaining([
      expect.objectContaining({ target: { name: 'Shield', source: 'PHB' } }),
    ]),
  })

  await page.goto('/#/')
  await page.reload()
  await openCharacterFromHome(page, name)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const features = page.getByRole('region', { name: 'Class features' })
  await page
    .getByRole('region', { name: 'Class Options', exact: true })
    .getByRole('group', { name: 'Watch the Tide', exact: true })
    .getByRole('button', { name: 'Watch the Tide', exact: true })
    .click()
  await expect(page.getByText(/You can read the harbor currents at a glance/)).toBeVisible()
  await expect(features.getByRole('button', { name: 'Lantern Watch', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Choose subclass', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Add a level to Harbor Sentinel', exact: true }).click()
  await expect(page.getByRole('status', { name: 'Class level', exact: true })).toHaveText('Level 2')
  await expect(features.getByRole('button', { name: 'Lantern Watch', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Choose subclass', exact: true }).click()
  const picker = page.getByRole('dialog')
  await picker.getByRole('button', { name: /^Dock Runner/ }).click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(features.getByRole('button', { name: 'Highwater Step', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Add a level to Harbor Sentinel', exact: true }).click()
  await expect(features.getByRole('button', { name: 'Highwater Step', exact: true })).toBeVisible()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  expect(await persisted()).toMatchObject({
    classProgression: [
      {
        name: 'Harbor Sentinel',
        source: homebrewSourceId,
        levels: 3,
        subclass: 'Dock Runner',
        subclassSource: homebrewSourceId,
      },
    ],
    hitPointGains: expect.arrayContaining([
      expect.objectContaining({
        className: 'Harbor Sentinel',
        classSource: homebrewSourceId,
        classLevel: 2,
        hitDie: 10,
        dieResult: 6,
      }),
    ]),
  })
  await page.goto('/#/')
  await page.reload()
  await openCharacterFromHome(page, name)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await features.getByRole('button', { name: 'Lantern Watch', exact: true }).click()
  await expect(
    page.getByText('Your lantern marks a safe way across the harbor.', { exact: true }),
  ).toBeVisible()
  await features.getByRole('button', { name: 'Highwater Step', exact: true }).click()
  await expect(
    page.getByText('You can cross flooded docks without slowing down.', { exact: true }),
  ).toBeVisible()
  for (const edition of ['2014', '2024']) {
    await page.goto(`/#/character-sheet/${edition}/official`)
    await page.getByRole('button', { name: 'Generate preview', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
    const file = testInfo.outputPath(`authored-class-official-${edition}.pdf`)
    await (await download).saveAs(file)
    const form = (await PDFDocument.load(await readFile(file))).getForm()
    if (edition === '2014') expect(form.getCheckBox('Check Box 25').isChecked()).toBe(true)
    const fields = form.getFields()
    const text = fields
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
      .join(' ')
    for (const phrase of [
      'harbor currents',
      'Harbor practice',
      'Choose a harbor specialty.',
      'hidden paths between the piers',
      'cross flooded docks',
      'Shield',
      'Longbow',
      'Crystal',
      'Defense',
    ]) {
      expect(text).toContain(phrase)
    }
  }
})
