import { existsSync, readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { parseFeats, parseOptionalFeatures } from '@/lib/5etools/parsers/basic'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import { ensureSpellProfiles } from '@/lib/calculations/spellProfiles.profiles'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  editFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
  replaceFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { makeWarriorSpellFixtures } from '../fixtures/warriorSpellFixtures'
import {
  ensureStartupPromptResolved,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

async function openSetup(page: Page, name: string) {
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const section = page
    .getByRole('region', { name: 'Level 2 options' })
    .getByRole('group', { name: 'Spell Selection', exact: true })
  await section.getByRole('button', { name: /^(Choose|Edit)$/ }).click()
  return page.getByRole('dialog', { name: `${name} spells at level 2`, exact: true })
}

test('Arcane Warrior replaces one cantrip per level through Guided and direct advancement', async ({
  page,
}) => {
  test.skip(!existsSync('data/class/class-fighter.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const doc = parseClassDocument(read('class/class-fighter'))
  const fighter = (doc.classes as GameData['classes']).find(({ source }) => source === 'XPHB')!
  const warrior = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Arcane Warrior' && source === 'AU',
  )!
  const cantrips = ['Fire Bolt', 'Chill Touch', 'Mage Hand']
  const gameData = makeGameDataFixture({
    classes: [fighter],
    classFeatures: doc.classFeatures as GameData['classFeatures'],
    feats: [warrior],
    spells: parseSpells(
      read('spells/spells-xphb').spell.filter(({ name }: { name: string }) =>
        cantrips.includes(name),
      ),
      { sourceLookup: read('generated/gendata-spell-source-lookup') },
    ) as GameData['spells'],
    sources: [
      { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
      { abbreviation: 'AU', name: 'Arcana Unleashed', group: 'supplement', year: 2026 },
    ],
  })
  const base = makeCharacterFixture({
    name: 'Arcane Warrior Level Gains',
    originSystem: '2024',
    allowedSources: ['XPHB', 'AU'],
    race: '',
    background: '',
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
  })
  const sourcePath = 'e2e-configured-arcane-warrior-levels'
  await page.goto('/')
  await ensureStartupPromptResolved(page, sourcePath, gameData)
  await seedAppState(page, {
    sourcePath,
    gameData,
    characters: [base],
    activeCharacterId: base.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, base.name)
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await page
    .getByRole('group', { name: 'Fighting Style', exact: true })
    .getByRole('button', { name: 'Choose', exact: true })
    .click()
  const stylePicker = page.getByRole('dialog', { name: 'Choose Fighting Style', exact: true })
  await stylePicker.getByText(warrior.name, { exact: true }).click()
  await stylePicker.getByRole('button', { name: 'Confirm', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Arcane Warrior', exact: true })
  for (const name of ['Fire Bolt', 'Chill Touch'])
    await setup.getByRole('checkbox', { name: new RegExp(`^${name}`) }).check()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()

  const chooseReplacement = async (from: string, to: string) => {
    await page.getByRole('combobox', { name: 'Arcane Warrior cantrip to replace' }).click()
    await page.getByRole('option', { name: `${from} (XPHB)`, exact: true }).click()
    await page.getByRole('combobox', { name: 'New Arcane Warrior cantrip' }).click()
    await page.getByRole('option', { name: `${to} (XPHB)`, exact: true }).click()
  }
  await page.getByRole('button', { name: 'Level up character' }).click()
  await chooseReplacement('Fire Bolt', 'Mage Hand')
  const wizard = page.getByRole('dialog', { name: 'Level Up', exact: true })
  await wizard.getByRole('button', { name: 'Next', exact: true }).click()
  await wizard.getByRole('button', { name: 'Review level' }).click()
  await wizard.getByRole('button', { name: 'Apply level' }).click()
  await expect(wizard).toBeHidden()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await page.getByRole('button', { name: 'Add a level to Fighter', exact: true }).first().click()
  await chooseReplacement('Chill Touch', 'Fire Bolt')
  await page.getByRole('button', { name: 'Confirm Level Up', exact: true }).click()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  const savedOptions = async () =>
    characterPersistenceSchema
      .array()
      .parse(await readPersistedCharacters(page))[0]
      ?.classFeatChoices?.flatMap(({ feats }) => feats)
      .find(({ name, source }) => name === warrior.name && source === warrior.source)?.options
  await expect.poll(savedOptions).toMatchObject({
    spells: ['Fire Bolt|XPHB', 'Chill Touch|XPHB'],
    spellcastingAbility: 'wis',
    arcaneWarriorReplacements: [
      {
        className: 'Fighter',
        classSource: 'XPHB',
        classLevel: 2,
        from: 'Fire Bolt|XPHB',
        to: 'Mage Hand|XPHB',
      },
      {
        className: 'Fighter',
        classSource: 'XPHB',
        classLevel: 3,
        from: 'Chill Touch|XPHB',
        to: 'Fire Bolt|XPHB',
      },
    ],
  })
  await page.reload()
  await selectCharacterFromHome(page, base.name)
  await page.getByRole('link', { name: 'Spells', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Mage Hand', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Fire Bolt', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Chill Touch', exact: true })).toHaveCount(0)
})

test('revised Magic Initiate replaces a cantrip and a first-level spell on separate level gains', async ({
  page,
}) => {
  test.skip(!existsSync('data/class/class-fighter.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const doc = parseClassDocument(read('class/class-fighter'))
  const fighter = (doc.classes as GameData['classes']).find(({ source }) => source === 'XPHB')!
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Magic Initiate' && source === 'XPHB',
  )!
  const picks = ['Druidcraft', 'Guidance', 'Shillelagh', 'Goodberry', 'Entangle']
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) => picks.includes(name)),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const gameData = makeGameDataFixture({
    classes: [fighter],
    classFeatures: doc.classFeatures as GameData['classFeatures'],
    feats: [feat],
    spells,
    sources: [
      { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
    ],
  })
  const base = makeCharacterFixture({
    name: 'Magic Initiate Level Gains',
    originSystem: '2024',
    allowedSources: ['XPHB'],
    race: '',
    background: '',
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }],
  })
  const owned = applyCharacterCommandResult(
    base,
    replaceFeatSelectionsCommand(base, base.provenance, [
      {
        name: feat.name,
        source: feat.source,
        className: 'Fighter',
        classSource: 'XPHB',
        classLevel: 4,
      },
    ]),
  )
  const original = {
    spellcastingClass: 'Druid Spells',
    spellcastingAbility: 'wis' as const,
    spells: ['Druidcraft|XPHB', 'Guidance|XPHB', 'Goodberry|XPHB'],
  }
  const character = characterPersistenceSchema.parse(
    applyCharacterCommandResult(
      owned,
      editFeatOptionsCommand(
        owned,
        owned.provenance,
        { ...owned.feats[0], selectionKind: 'ordinary' },
        {},
        original,
        spells,
      ),
    ),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-revised-magic-initiate-gain',
    gameData,
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  const replace = async (from: string, to: string, forbidden: string) => {
    await page
      .getByRole('combobox', { name: 'Magic Initiate (Druid) spell to replace', exact: true })
      .click()
    await page.getByRole('option', { name: `${from} (XPHB)`, exact: true }).click()
    await page
      .getByRole('combobox', { name: 'New Magic Initiate (Druid) spell', exact: true })
      .click()
    await expect(
      page.getByRole('option', { name: `${forbidden} (XPHB)`, exact: true }),
    ).toHaveCount(0)
    await page.getByRole('option', { name: `${to} (XPHB)`, exact: true }).click()
  }
  await page.getByRole('button', { name: 'Level up character' }).click()
  await replace('Druidcraft', 'Shillelagh', 'Entangle')
  const guided = page.getByRole('dialog', { name: 'Level Up', exact: true })
  await guided.getByRole('button', { name: 'Next', exact: true }).click()
  await guided.getByRole('button', { name: 'Review level' }).click()
  await guided.getByRole('button', { name: 'Apply level' }).click()
  await expect(guided).toBeHidden()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await page.getByRole('button', { name: 'Add a level to Fighter', exact: true }).first().click()
  await replace('Goodberry', 'Entangle', 'Druidcraft')
  await page.getByRole('button', { name: 'Confirm Level Up', exact: true }).click()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.feats[0].options).toMatchObject({
    ...original,
    magicInitiateReplacements: [
      expect.objectContaining({
        classLevel: 5,
        spellLevel: 0,
        from: 'Druidcraft|XPHB',
        to: 'Shillelagh|XPHB',
      }),
      expect.objectContaining({
        classLevel: 6,
        spellLevel: 1,
        from: 'Goodberry|XPHB',
        to: 'Entangle|XPHB',
      }),
    ],
  })
  await page.goto('/')
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Spells', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Shillelagh', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Entangle', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Goodberry', exact: true })).toHaveCount(0)
})

test('Metamagic Adept exchanges a stored option at an earned ASI through Class', async ({
  page,
}) => {
  test.skip(!existsSync('data/optionalfeatures.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const { classes, classFeatures, classCastingSources } = parseClassDocument(
    read('class/class-sorcerer'),
    'class/class-sorcerer.json',
  )
  const sorcerer = (classes as GameData['classes']).find(({ source }) => source === 'XPHB')!
  const fighter = (
    parseClassDocument(read('class/class-fighter')).classes as GameData['classes']
  ).find(({ source }) => source === 'XPHB')!
  const feats = parseFeats(read('feats')).filter(
    ({ name, source }) =>
      ['Fighting Initiate', 'Metamagic Adept'].includes(name) && source === 'TCE',
  )
  const gameData = makeGameDataFixture({
    classes: [sorcerer, fighter],
    classFeatures: classFeatures as GameData['classFeatures'],
    classCastingSources,
    feats,
    optionalfeatures: parseOptionalFeatures(read('optionalfeatures')),
    sources: [
      { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
      {
        abbreviation: 'TCE',
        name: 'Tasha’s Cauldron of Everything',
        group: 'supplement',
        year: 2020,
      },
    ],
  })
  const base = makeCharacterFixture({
    name: 'Metamagic Adept ASI',
    originSystem: '2024',
    allowedSources: ['XPHB', 'TCE'],
    race: '',
    background: '',
    classProgression: [{ name: 'Sorcerer', source: 'XPHB', levels: 7 }],
    proficiencies: { ...makeCharacterFixture().proficiencies, weapons: ['Martial weapons'] },
  })
  const selected = applyCharacterCommandResult(
    base,
    replaceBonusFeatSelectionsCommand(base, base.provenance, feats),
  )
  const character = characterPersistenceSchema.parse(
    selected.specialFeats!.reduce(
      (current, feat) =>
        applyCharacterCommandResult(
          current,
          editFeatOptionsCommand(
            current,
            current.provenance,
            { ...feat, selectionKind: 'bonus' },
            {},
            {
              optionalFeatures:
                feat.name === 'Metamagic Adept'
                  ? ['Quickened Spell|XPHB', 'Extended Spell|XPHB']
                  : ['Blind Fighting|TCE'],
            },
          ),
        ),
      selected,
    ),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-metamagic-adept-asi',
    gameData,
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await page.getByRole('button', { name: 'Multiclass', exact: true }).click()
  const addClass = page.getByRole('dialog', { name: 'Multiclass', exact: true })
  await addClass.getByRole('switch', { name: 'Ignore requirements' }).click()
  await addClass.getByRole('combobox', { name: 'Class to add' }).click()
  await page.getByRole('option', { name: 'Fighter (XPHB)', exact: true }).click()
  await addClass.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(addClass).toBeHidden()
  const classesForCharacter = page.getByRole('combobox', { name: 'Switch class' })
  await classesForCharacter.click()
  await page.getByRole('option', { name: 'Sorcerer · Level 7', exact: true }).click()
  await page.getByRole('button', { name: 'Add a level to Sorcerer', exact: true }).first().click()
  await page.getByRole('combobox', { name: /Metamagic Adept.*option to replace/ }).click()
  await page.getByRole('option', { name: 'Quickened Spell (XPHB)', exact: true }).click()
  await page.getByRole('combobox', { name: /New Metamagic Adept.*option/ }).click()
  await expect(
    page.getByRole('option', { name: 'Extended Spell (XPHB)', exact: true }),
  ).toHaveCount(0)
  await page.getByRole('option', { name: 'Subtle Spell (XPHB)', exact: true }).click()
  await page.getByRole('combobox', { name: /Fighting Initiate.*option to replace/ }).click()
  await page.getByRole('option', { name: 'Blind Fighting (TCE)', exact: true }).click()
  await page.getByRole('combobox', { name: /New Fighting Initiate.*option/ }).click()
  await page.getByRole('option', { name: 'Superior Technique (TCE)', exact: true }).click()
  const confirm = page.getByRole('button', { name: 'Confirm Level Up', exact: true })
  await expect(confirm).toBeDisabled()
  await page.getByRole('combobox', { name: /Fighting Initiate.*maneuver$/, exact: false }).click()
  await page.getByRole('option', { name: 'Trip Attack (XPHB)', exact: true }).click()
  await page.getByRole('combobox', { name: /Fighting Initiate.*maneuver save DC ability/ }).click()
  await page.getByRole('option', { name: 'Dexterity', exact: true }).click()
  await confirm.click()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.specialFeats?.find(({ name }) => name === 'Metamagic Adept')?.options).toEqual({
    optionalFeatures: ['Quickened Spell|XPHB', 'Extended Spell|XPHB'],
    optionalFeatureReplacements: [
      {
        className: 'Sorcerer',
        classSource: 'XPHB',
        classLevel: 8,
        from: 'Quickened Spell|XPHB',
        to: 'Subtle Spell|XPHB',
      },
    ],
  })
  expect(
    saved.specialFeats?.find(({ name }) => name === 'Fighting Initiate')?.options,
  ).toMatchObject({
    optionalFeatures: ['Blind Fighting|TCE'],
    optionalFeatureReplacements: [
      {
        className: 'Sorcerer',
        classSource: 'XPHB',
        classLevel: 8,
        from: 'Blind Fighting|TCE',
        to: 'Superior Technique|TCE',
        followUp: {
          parent: 'Superior Technique|TCE',
          choices: ['Trip Attack|XPHB'],
          ability: 'dex',
        },
      },
    ],
  })
})

for (const [name, source] of [
  ['Ranger', 'PHB'],
  ['Paladin', 'XPHB'],
] as const) {
  test(`@focused ${name} ${source} Warrior cantrips use shared Class setup and survive save/reopen`, async ({
    page,
  }) => {
    const fixture = makeWarriorSpellFixtures()
    const character = makeCharacterFixture({
      name: `Warrior ${name} ${source}`,
      originSystem: source === 'PHB' ? '2014' : '2024',
      classProgression: [{ name, source, levels: 2 }],
      variantRules: { optionalClassFeatures: true },
      allowedSources: source === 'PHB' ? ['PHB', 'TCE'] : ['XPHB'],
    })
    character.spells.spellProfiles = ensureSpellProfiles(character)
    const sourcePath = `e2e-warrior-${source}`
    await page.goto('/')
    await ensureStartupPromptResolved(page, sourcePath, fixture.data)
    await seedAppState(page, {
      sourcePath,
      gameData: fixture.data,
      characters: [character],
      activeCharacterId: character.id,
    })
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    await page.getByRole('link', { name: 'Class', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Level 2 options' })).toBeVisible()
    if (source === 'PHB')
      await page.getByRole('button', { name: /Add Fighting Style Options/ }).click()
    await page
      .getByRole('group', { name: 'Fighting Style', exact: true })
      .getByRole('button', { name: 'Choose', exact: true })
      .click()
    const stylePicker = page.getByRole('dialog', { name: 'Choose Fighting Style', exact: true })
    await stylePicker
      .getByRole('textbox', { name: /Search/ })
      .fill(name === 'Ranger' ? 'Druidic Warrior' : 'Blessed Warrior')
    await stylePicker
      .getByText(name === 'Ranger' ? 'Druidic Warrior' : 'Blessed Warrior', { exact: true })
      .click()
    await stylePicker.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(stylePicker).toHaveCount(0)
    let draft = await openSetup(page, name)
    for (const [index, target] of ['Guidance', 'Resistance'].entries()) {
      await draft
        .getByRole('group', { name: `Cantrip ${index + 1}`, exact: true })
        .getByRole('button', { name: 'Choose', exact: true })
        .click()
      const picker = page.getByRole('dialog', { name: `Choose cantrip ${index + 1}`, exact: true })
      await expect(
        picker.getByRole('switch', { name: 'Ignore class restrictions', exact: true }),
      ).toHaveCount(0)
      await picker.getByRole('textbox', { name: /Search/ }).fill(target)
      await picker.getByText(target, { exact: true }).click()
      await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
    }
    await draft.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(draft).toHaveCount(0)
    await page.getByRole('link', { name: 'Spells', exact: true }).click()
    const classSpells = page.getByRole('tab', { name: new RegExp('^' + name + ' ') })
    await classSpells.click()
    const profile = page.getByRole('region', { name: new RegExp('^' + name + ' spells$', 'i') })
    await expect(profile.getByRole('button', { name: 'Guidance', exact: true })).toBeVisible()
    await expect(profile.getByRole('button', { name: 'Resistance', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Save character', exact: true }).click()
    await expect
      .poll(async () => {
        const saved = characterPersistenceSchema.parse(
          (await readPersistedCharacters(page)).find(
            (row) => (row as Character).id === character.id,
          ),
        )
        return saved.managedClassSpellChoices
          ?.filter((choice) => choice.slot[1] === 'feature-cantrip')
          .map((choice) => `${choice.target.name}|${choice.target.source}`)
      })
      .toEqual([`Guidance|${source}`, `Resistance|${source}`])
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    draft = await openSetup(page, name)
    await expect(draft.getByText(`Guidance (${source})`, { exact: true })).toBeVisible()
    await draft
      .getByRole('group', { name: 'Cantrip 1', exact: true })
      .getByRole('button', { name: 'Clear', exact: true })
      .click()
    await draft.getByRole('button', { name: 'Cancel', exact: true }).click()
    draft = await openSetup(page, name)
    await expect(draft.getByText(`Guidance (${source})`, { exact: true })).toBeVisible()
    await draft.getByRole('button', { name: 'Cancel', exact: true }).click()
  })
}
