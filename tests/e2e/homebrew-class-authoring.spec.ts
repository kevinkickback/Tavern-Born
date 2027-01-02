import { readFile } from 'node:fs/promises'
import { PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import { expect, test } from '@playwright/test'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import type { GameData } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeGameDataFixture, makeRaceFixture } from '../fixtures/gameDataFixtures'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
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
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-classes',
    characters: [],
    gameData: makeGameDataFixture({
      ...makeBundledClassCastingLayer('class/class-wizard.json'),
      races: [makeRaceFixture({ name: 'Human', source: 'PHB' })],
      backgrounds: [{ name: 'Acolyte', source: 'PHB', edition: 'classic' }],
      items: [
        { name: 'Rope', source: 'PHB', type: 'G' },
        {
          name: 'Longbow',
          source: 'PHB',
          type: 'R|PHB',
          weapon: true,
          weaponCategory: 'martial',
          startingEquipmentCategory: 'Basic',
        },
      ],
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
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Hit die' }), 'd10')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Primary ability' }), 'Strength')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'First saving throw' }), 'Strength')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Second saving throw' }),
    'Constitution',
  )
  await editor.getByRole('checkbox', { name: 'Light armor', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Simple weapons', exact: true }).check()
  const fixedWeapons = editor
    .getByRole('group', { name: 'Starting proficiencies', exact: true })
    .getByLabel('Fixed weapon proficiencies', { exact: true })
  await fixedWeapons.fill('{@item Longbow|PHB|longbows}')
  await fixedWeapons.fill('')
  await fixedWeapons.fill('{@item Longbow|PHB|longbows}')
  await editor.getByLabel('Starting items', { exact: true }).fill('Rope|PHB')
  await editor.getByLabel('Starting money (cp)', { exact: true }).fill('200')
  await editor.getByLabel('Fixed tool proficiencies', { exact: true }).fill("Smith's Tools")
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Skill proficiency choices' }),
    'Choose any skill',
  )
  await expect(editor.getByLabel('Number of skill choices', { exact: true })).toHaveValue('2')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Skill proficiency choices' }),
    'None',
  )
  await editor.locator('summary').filter({ hasText: 'Multiclass rules' }).click()
  await editor.getByRole('button', { name: 'Add multiclass rules' }).click()
  await editor.getByLabel('CON minimum', { exact: true }).fill('13')
  await editor.getByLabel('STR alternative', { exact: true }).fill('13')
  await editor.getByLabel('DEX alternative', { exact: true }).fill('13')
  const multiclassTraining = editor.getByRole('group', { name: 'Multiclass proficiencies' })
  await multiclassTraining.getByRole('checkbox', { name: 'Light armor', exact: true }).check()
  await chooseSelectOption(
    multiclassTraining.getByRole('combobox', { name: 'Skill proficiency choices' }),
    'Choose any skill',
  )
  await multiclassTraining.getByLabel('Number of skill choices', { exact: true }).fill('1')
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
  await addFeature('Watch the Tide', '1', 'You can read the {@b harbor currents} at a glance.')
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
  const homebrewSourceId = pack._meta.sources[0].json
  expect(pack.class[0].startingEquipment.defaultData).toEqual([
    {
      _: ['Rope|PHB', { value: 200 }],
      A: [{ value: 100 }],
      B: [{ value: 5000 }],
      C: [{ equipmentType: 'weaponMartial', quantity: 2 }],
    },
  ])
  expect(pack.class[0].startingEquipment.default).toEqual([equipmentRules])
  expect(pack.class[0].multiclassing).toMatchObject({
    requirements: { con: 13, or: [{ str: 13 }, { dex: 13 }] },
    proficienciesGained: { armor: ['light'], skills: [{ any: 1 }] },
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
  const nativePack = structuredClone(pack)
  const nativeClass = nativePack.class[0]
  const nativeCasting = nativeClass.homebrewCasting
  delete nativeClass.homebrewCasting
  Object.assign(nativeClass, {
    spellcastingAbility: nativeCasting.ability,
    casterProgression: nativeCasting.progression,
    cantripProgression: nativeCasting.cantrips,
    spellsKnownProgression: nativeCasting.spells,
    classSpells: ['Shield'],
    classTableGroups: [
      { colLabels: ['1st'], rowsSpellProgression: Array.from({ length: 20 }, () => [2]) },
    ],
  })
  nativeClass.startingProficiencies.weaponProficiencies = [{ simple: true, 'Longbow|PHB': true }]
  nativePack.classFeature
    .find((feature: { name: string }) => feature.name === 'Spellcasting')
    .entries.push({ type: 'abilityDc', name: 'Spell', attributes: ['int'] })
  const json = preview.getByRole('textbox', { name: 'Entry JSON text' })
  await json.fill(JSON.stringify(nativePack, null, 2))
  const customize = editor.getByRole('button', { name: 'Customize casting progression' })
  await expect(customize).toBeVisible()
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
  // Native preparation and book fields share the existing editable controls after explicit conversion.
  const preparedPack = structuredClone(nativePack)
  delete preparedPack.class[0].spellsKnownProgression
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
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'First saving throw' }),
    'Constitution',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Second saving throw' }),
    'Charisma',
  )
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
    equipment: expect.arrayContaining([expect.objectContaining({ name: 'Rope', source: 'PHB' })]),
    proficiencies: {
      armor: expect.arrayContaining(['light']),
      weapons: expect.arrayContaining(['simple', 'Longbow']),
      tools: expect.arrayContaining(["Smith's Tools"]),
    },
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
  await features.getByRole('button', { name: 'Watch the Tide', exact: true }).click()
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
    const fields = (await PDFDocument.load(await readFile(file))).getForm().getFields()
    const text = fields
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
      .join(' ')
    for (const phrase of [
      'harbor currents',
      'Choose a harbor specialty.',
      'hidden paths between the piers',
      'cross flooded docks',
      'Shield',
      'Longbow',
    ]) {
      expect(text).toContain(phrase)
    }
  }
})
