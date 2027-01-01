import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, expectTypeOf, test } from 'vitest'
import { getEffectiveCharacterMovement } from '@/lib/calculations/movement'
import { resolveProficiencyChoiceCommand } from '@/lib/character/commands/featCommands'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { getManualCompanionStatBlockOptions } from '@/lib/character/companionBestiary'
import {
  getCharacterCompanionRoster,
  getManualCompanionRow,
} from '@/lib/character/companionDetails'
import { getCompanionPreset } from '@/lib/character/companionPresets'
import {
  changeManualCompanionSaveProficiency,
  getManualCompanionSaveTraining,
} from '@/lib/character/companionSavingThrows'
import {
  companionGearEntries,
  getCompanionHpDefaults,
  initialManualStatDraft,
  manualStatDefaults,
  readManualStatDraft,
} from '@/lib/character/manualCompanionStats'
import { applyRaceGrants } from '@/lib/provenance'
import { CURRENT_CHARACTER_SCHEMA_VERSION } from '@/lib/schema/characterSchemaVersion'
import type { Creature5e, Race5e } from '@/types/5etools'
import {
  type CharacterSchemaOutputContract,
  characterPersistenceSchema,
  readSavedCharacter,
} from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

describe('characterPersistenceSchema', () => {
  test('migrates format 17 without inventing printed HP and preserves an entered zero', () => {
    const legacy = {
      ...makeCharacterFixture(),
      schemaVersion: 17,
      customCompanions: [
        {
          id: '5b831c9a-5f31-4d27-8f6f-81803afe4760',
          name: 'Ash',
          size: 'T',
          companionType: 'pet',
          preset: '2014:cat',
          statistics: { currentHp: 0, abilities: { wis: 18 } },
        },
      ],
    }
    expect(characterPersistenceSchema.safeParse(legacy).success).toBe(false)
    const upgraded = readSavedCharacter(legacy)
    expect(upgraded.success).toBe(true)
    if (!upgraded.success || !upgraded.data.customCompanions?.[0]) return
    expect(upgraded.data.schemaVersion).toBe(CURRENT_CHARACTER_SCHEMA_VERSION)
    expect(legacy.schemaVersion).toBe(17)
    expect(readSavedCharacter({ ...legacy, unsupportedField: true }).success).toBe(false)
    expect(
      readSavedCharacter({
        ...legacy,
        customCompanions: [{ ...legacy.customCompanions[0], rulesBasis: '2024' }],
      }).success,
    ).toBe(false)
    expect(
      readSavedCharacter({
        ...legacy,
        customCompanions: [
          { ...legacy.customCompanions[0], statistics: { skillTraining: { perception: true } } },
        ],
      }).success,
    ).toBe(false)
    const row = getManualCompanionRow(upgraded.data.customCompanions[0], '2014')
    expect(row.currentHp).toBe(0)
    expect(row.temporaryHp).toBeUndefined()
    expect(row.creature).toMatchObject({ wis: 18, skill: { perception: '+6' }, passive: 16 })
  })

  test('uses only the exact enabled bestiary printing and suspends an ambiguous reference', () => {
    const companion = characterPersistenceSchema.parse({
      ...makeCharacterFixture(),
      customCompanions: [
        {
          id: '5b831c9a-5f31-4d27-8f6f-81803afe4760',
          name: 'Bramble',
          size: 'S',
          companionType: 'pet',
          bestiary: { name: 'Wolf', source: 'XMM' },
        },
      ],
    }).customCompanions![0]
    const legacy = { name: 'Wolf', source: 'MM', hp: { average: 11 } }
    const revised = { name: 'Wolf', source: 'XMM', hp: { average: 16 } }
    expect(getManualCompanionRow(companion, '2024', [legacy]).creature).toBeUndefined()
    expect(
      getManualCompanionRow(companion, '2024', [revised, { ...revised }]).creature,
    ).toBeUndefined()
    expect(getManualCompanionRow(companion, '2024', [legacy, revised]).creature?.hp?.average).toBe(
      16,
    )
  })

  test('uses 2014 rules for a classic owner with a previously saved revised override', () => {
    const [companion] = characterPersistenceSchema.parse({
      ...makeCharacterFixture(),
      customCompanions: [
        {
          id: '5b831c9a-5f31-4d27-8f6f-81803afe4760',
          name: 'Ash',
          size: 'T',
          companionType: 'pet',
          preset: '2024:cat',
          rulesBasis: '2024',
        },
      ],
    }).customCompanions!
    expect(getManualCompanionRow(companion, '2014')).toMatchObject({
      ruleset: '2014',
      source: 'SRD 5.2.1',
    })
    expect(getManualCompanionRow(companion, '2024').ruleset).toBe('2024')
    expect(getManualCompanionRow({ ...companion, rulesBasis: '2014' }, '2024').ruleset).toBe('2014')
  })
  test('derives trained preset saves from the edited score and monster challenge', () => {
    const character = makeCharacterFixture()
    const cat = {
      id: '5b831c9a-5f31-4d27-8f6f-81803afe4760',
      name: 'Ash',
      size: 'T',
      companionType: 'pet',
      preset: '2024:cat',
    }
    const read = (companion: unknown) =>
      getCharacterCompanionRoster(
        characterPersistenceSchema.parse({ ...character, customCompanions: [companion] }),
        [],
        undefined,
      ).managed[0]?.creature
    expect(read(cat)?.save).toEqual({ dex: '+4' })
    const statistics = { challenge: '5', abilities: { dex: 18 } }
    expect(read({ ...cat, statistics })).toMatchObject({ save: { dex: '+7' }, pb: 3 })
    expect(
      read({ ...cat, statistics: { ...statistics, saveTraining: { dex: { proficient: false } } } })
        ?.save,
    ).toBeUndefined()
    expect(read({ ...cat, statistics: { challenge: '4.5' } })).toMatchObject({
      cr: '4.5',
      save: { dex: '+4' },
    })
    const source = getCompanionPreset('2024:cat').creature
    const unchecked = changeManualCompanionSaveProficiency({}, source, 'dex', false)
    const restored = changeManualCompanionSaveProficiency(unchecked, source, 'dex', true)
    expect(restored).toEqual({})
    expect(
      read({ ...cat, preset: '2024:wolf', statistics: { saveTraining: restored } })?.save,
    ).toBeUndefined()
  })

  test('carries legacy save adjustments and explicit untrained choices through a stat edit', () => {
    const character = makeCharacterFixture()
    const [cat] = characterPersistenceSchema.parse({
      ...character,
      customCompanions: [
        {
          id: '5b831c9a-5f31-4d27-8f6f-81803afe4760',
          name: 'Ash',
          size: 'T',
          companionType: 'pet',
          preset: '2024:cat',
          statistics: { abilities: { wis: 14, con: null }, saves: { dex: null, wis: 3, con: 2 } },
        },
      ],
    }).customCompanions!
    const original = getCharacterCompanionRoster(
      { ...character, customCompanions: [cat] },
      [],
      undefined,
    )
    expect(original.managed[0]?.creature?.save).toEqual({ wis: '+3', con: '+2' })
    const training = getManualCompanionSaveTraining(
      getCompanionPreset('2024:cat').creature,
      cat.statistics,
    )
    const draft = { ...initialManualStatDraft(cat), 'abilities.wis': '18', challenge: '5' }
    const saved = characterPersistenceSchema.parse({
      ...character,
      customCompanions: [{ ...cat, ...readManualStatDraft(draft, cat.statistics, training) }],
    })
    expect(saved.customCompanions?.[0]?.statistics?.saves).toBeUndefined()
    expect(getCharacterCompanionRoster(saved, [], undefined).managed[0]?.creature?.save).toEqual({
      wis: '+6',
      con: '+3',
    })
  })

  test('scopes companion rule replacements and explicit removals to the exact preset', () => {
    const character = makeCharacterFixture()
    const wolf = {
      id: '5b831c9a-5f31-4d27-8f6f-81803afe4760',
      name: 'Ash',
      size: 'M',
      companionType: 'pet',
      preset: '2024:wolf',
      actions: [{ name: 'Bite', description: 'A second, independently authored bite.' }],
      presetRuleEdits: {
        preset: '2024:wolf',
        actions: [{ originalName: 'Bite', replacement: null }],
        traits: [{ originalName: 'Pack Tactics', replacement: null }],
      },
    }
    const saved = characterPersistenceSchema.parse({ ...character, customCompanions: [wolf] })
    const [row] = getCharacterCompanionRoster(saved, [], undefined).managed
    expect(row?.creature?.action).toEqual([
      {
        name: 'Bite',
        entries: ['A second, independently authored bite.'],
      },
    ])
    expect(row?.creature?.trait).toEqual([])

    const changedPreset = characterPersistenceSchema.parse({
      ...character,
      customCompanions: [{ ...wolf, preset: '2014:wolf' }],
    })
    const [older] = getCharacterCompanionRoster(changedPreset, [], undefined).managed
    expect(older?.creature?.action?.map(({ name }) => name)).toEqual(['Bite', 'Bite'])
    expect(older?.creature?.trait?.map(({ name }) => name)).toContain('Pack Tactics')
  })

  test('keeps qualified defenses intact when adding a resistance to imported companion stats', () => {
    const character = makeCharacterFixture()
    const [companion] = characterPersistenceSchema.parse({
      ...character,
      customCompanions: [
        {
          id: '5b831c9a-5f31-4d27-8f6f-81803afe4760',
          name: 'Ash',
          size: 'M',
          companionType: 'pet',
          statistics: { resist: ['Fire, except sunlight'] },
        },
      ],
    }).customCompanions!
    const [qualified] =
      manualStatDefaults(
        {
          name: 'Severin',
          source: 'RoT',
          resist: [
            {
              preNote: 'While wearing the mask of the Dragon Queen:',
              resist: [
                'acid',
                'cold',
                'lightning',
                'poison',
                'bludgeoning',
                'piercing',
                'slashing',
              ],
              note: 'from nonmagical attacks',
            },
          ],
        },
        '2014',
      ).resist ?? []
    if (!qualified) throw new Error('Expected a qualified resistance')
    expect(qualified).toBe(
      'While wearing the mask of the Dragon Queen: acid, cold, lightning, poison, bludgeoning, piercing, slashing from nonmagical attacks',
    )
    const draft = initialManualStatDraft(companion)
    const stats = readManualStatDraft(
      {
        ...draft,
        resist: [...(draft.resist ?? []), qualified, 'Cold'],
      },
      companion.statistics,
    )
    const edited = characterPersistenceSchema.parse({
      ...character,
      customCompanions: [{ ...companion, ...stats }],
    })
    expect(getCharacterCompanionRoster(edited, [], undefined).managed[0]?.creature?.resist).toEqual(
      ['Fire, except sunlight', qualified, 'Cold'],
    )
  })

  test('recalculates chosen skills and inherited expertise while retaining unrelated legacy values', () => {
    const base = {
      name: 'Giant Owl',
      source: 'MM',
      cr: '1/4',
      wis: 13,
      passive: 15,
      hp: { average: 19 },
      skill: { perception: '+5', stealth: '+4 (+6 while hidden)' },
      languages: ["understands Common, Elvish, and Sylvan but can't speak them"],
    }
    const [owl] = characterPersistenceSchema.parse({
      ...makeCharacterFixture(),
      customCompanions: [
        {
          id: '5b831c9a-5f31-4d27-8f6f-81803afe4760',
          name: 'Ash',
          size: 'L',
          companionType: 'pet',
          bestiary: { name: base.name, source: base.source },
          statistics: { ownerScaling: { maxHp: 'character-level' }, skills: { history: 0 } },
        },
      ],
    }).customCompanions!
    const next = readManualStatDraft(
      {
        ...initialManualStatDraft(owl),
        challenge: '5',
        'abilities.wis': '14',
        skillTraining: { insight: true },
        languages: [...base.languages, 'River Cant, quiet dialect'],
        gear: 'Rope, 50 ft.\nRations | as needed',
      },
      owl.statistics,
    )
    const [saved] = characterPersistenceSchema.parse({
      ...makeCharacterFixture(),
      customCompanions: [{ ...owl, ...next }],
    }).customCompanions!
    expect(saved.statistics).toMatchObject({
      ownerScaling: { maxHp: 'character-level' },
      skills: { history: 0 },
      skillTraining: { insight: true },
      gear: ['Rope, 50 ft.', 'Rations | as needed'],
    })
    expect(getManualCompanionRow(saved, '2014', [base]).creature).toMatchObject({
      hp: { average: 19 },
      skill: { history: '+0', insight: '+5', perception: '+8', stealth: '+4 (+6 while hidden)' },
      passive: 18,
      languages: [...base.languages, 'River Cant, quiet dialect'],
    })
    const cleared = {
      ...saved,
      statistics: { ...saved.statistics, skillTraining: { perception: false } },
    }
    const untrained = getManualCompanionRow(cleared, '2014', [base]).creature
    expect(untrained?.skill?.perception).toBeUndefined()
    expect(untrained?.passive).toBe(12)
    const emptyGear = { ...saved, statistics: { gear: [] } }
    expect(
      readManualStatDraft(initialManualStatDraft(emptyGear), emptyGear.statistics).statistics?.gear,
    ).toEqual([])
    expect(
      companionGearEntries({
        name: 'Knight',
        source: 'EFA',
        freeTextGear: true,
        gear: ['Kit|Spare'],
      }),
    ).toEqual(['Kit|Spare'])
    expect(
      manualStatDefaults(
        { name: 'Animated Object (Tiny)', source: 'PHB', hp: { special: '20' } },
        '2014',
      ).maxHp,
    ).toBe('20')
    expect(
      manualStatDefaults(
        { name: 'Animated Object (Tiny)', source: 'PHB', hp: { special: '5 + PB' } },
        '2014',
      ).maxHp,
    ).toBeUndefined()
    expect(
      manualStatDefaults({ name: 'Guard', source: 'XMM', gear: ['chain shirt|xphb'] }, '2024').gear,
    ).toBe('{@item chain shirt|xphb}')
    expect(getCompanionHpDefaults('19')).toEqual({ currentHp: '19', temporaryHp: '0' })
    expect(getCompanionHpDefaults('0', 3)).toEqual({ currentHp: '0', temporaryHp: '3' })
    expect(
      companionGearEntries({
        name: 'Knight',
        source: 'EFA',
        gear: [{ item: 'javelin|PHB', quantity: 5 }, 'Rations | as needed'],
      }),
    ).toEqual(['{@item javelin|PHB} × 5', 'Rations | as needed'])
  })

  test('leaves an authored creature type choice intact without using it as text input', () => {
    const source = {
      name: 'Empyrean',
      source: 'XMM',
      type: { type: { choose: ['celestial', 'fiend'] }, tags: ['titan'] },
    } as unknown as Creature5e
    expect(manualStatDefaults(source, '2024').creatureType).toBeUndefined()
    expect(
      manualStatDefaults({ ...source, type: { type: 'celestial', tags: ['titan'] } }, '2024')
        .creatureType,
    ).toBe('celestial')
  })

  test('admits independent manual companions and rejects class claims or duplicate IDs', () => {
    const character = makeCharacterFixture()
    const companion = {
      id: '5b831c9a-5f31-4d27-8f6f-81803afe4760',
      name: ' Pebble ',
      size: 'S',
      creatureType: ' Construct ',
      armorClass: 12,
      walkingSpeed: 0,
    }
    const reopened = characterPersistenceSchema.parse({
      ...character,
      customCompanions: [
        companion,
        {
          id: 'bc8223e2-b7b3-4ebf-b72a-8fe1a80e5d43',
          name: 'Willow',
          size: 'S',
          companionType: 'familiar',
        },
      ],
    })
    expect(reopened.customCompanions).toEqual([
      { ...companion, name: 'Pebble', creatureType: 'Construct' },
      {
        id: 'bc8223e2-b7b3-4ebf-b72a-8fe1a80e5d43',
        name: 'Willow',
        size: 'S',
        companionType: 'familiar',
      },
    ])
    expect(reopened.classChoiceSelections).toEqual(character.classChoiceSelections)
    expect(characterPersistenceSchema.parse(character).customCompanions).toBeUndefined()
    for (const customCompanions of [
      [companion, { ...companion, id: companion.id.toUpperCase() }],
      [{ ...companion, className: 'Ranger' }],
      [{ ...companion, companionType: 'steel-defender' }],
      [{ ...companion, creatureType: undefined }],
      [{ ...companion, walkingSpeed: Number.MAX_SAFE_INTEGER + 1 }],
    ]) {
      expect(characterPersistenceSchema.safeParse({ ...character, customCompanions }).success).toBe(
        false,
      )
    }
  })

  test('keeps normalized persistence output compatible with the runtime Character type', () => {
    expectTypeOf<CharacterSchemaOutputContract>().toEqualTypeOf<true>()
  })

  test('persists built-in covers for exact companion owners and rejects orphaned manual covers', () => {
    const character = makeCharacterFixture()
    const id = '5b831c9a-5f31-4d27-8f6f-81803afe4760'
    const manualKey = `custom:${id}`
    const sourceKey = JSON.stringify([
      'grant',
      '["ranger|phb","drakewarden|ftd"]',
      'subclass-feature|drake companion|ranger|phb|drakewarden|ftd|3|ftd',
      'creature|drake companion|ftd',
    ])
    const saved = {
      ...character,
      customCompanions: [{ id, name: 'Pebble', size: 'S', companionType: 'pet' }],
      companionCovers: { [manualKey]: 'dog', [sourceKey]: 'drake' },
    }
    expect(characterPersistenceSchema.parse(saved).companionCovers).toEqual(saved.companionCovers)
    expect(characterPersistenceSchema.parse(character).companionCovers).toBeUndefined()

    const orphan = characterPersistenceSchema.safeParse({ ...saved, customCompanions: [] })
    expect(orphan.error?.issues[0]?.path).toEqual(['companionCovers', manualKey])
    const unsafeValue = characterPersistenceSchema.safeParse({
      ...saved,
      companionCovers: { [manualKey]: 'https://example.com/cover.png' },
    })
    expect(unsafeValue.error?.issues[0]?.path).toEqual(['companionCovers', manualKey])
    const incompleteKey = '["grant","owner"]'
    const malformedOwner = characterPersistenceSchema.safeParse({
      ...saved,
      companionCovers: { [incompleteKey]: 'drake' },
    })
    expect(malformedOwner.error?.issues[0]?.path).toEqual(['companionCovers', incompleteKey])
    const olderDetails = { [incompleteKey]: { name: 'Ember' } }
    const earnedDetails = {
      [sourceKey]: { name: 'Ember', overrides: { statistics: { currentHp: 0 } } },
    }
    expect(
      characterPersistenceSchema.parse({ ...saved, companionDetails: earnedDetails })
        .companionDetails,
    ).toEqual(earnedDetails)
    expect(
      characterPersistenceSchema.parse({ ...saved, companionDetails: olderDetails })
        .companionDetails,
    ).toEqual(olderDetails)
    const malformedDetails = characterPersistenceSchema.safeParse({
      ...saved,
      companionDetails: { [incompleteKey]: earnedDetails[sourceKey] },
    })
    expect(malformedDetails.error?.issues[0]).toMatchObject({
      path: ['companionDetails'],
      message: 'Companion overrides require an exact earned companion identity.',
    })
  })

  test('upgrades the released v18 exported fixture without changing its saved choices', () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve('tests/fixtures/equipment-e2e.tbc'), 'utf8'),
    ) as { schemaVersion?: unknown }
    const result = readSavedCharacter(fixture)

    expect(fixture.schemaVersion).toBe(18)
    expect(result.success ? [] : result.error.issues).toEqual([])
    if (result.success)
      expect(result.data).toEqual({ ...fixture, schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION })
  })

  test('pairs optional cover art and bounded framing under the same exact companion owner', () => {
    const key = 'custom:5b831c9a-5f31-4d27-8f6f-81803afe4760'
    const character = {
      ...makeCharacterFixture(),
      customCompanions: [{ id: key.slice(7), name: 'Ash', size: 'S', companionType: 'pet' }],
    }
    const transform = { zoom: 125, panX: 30, panY: -15, rotation: 0 }
    for (const assignment of [{ transform }, { cover: 'raven', transform }]) {
      expect(
        characterPersistenceSchema.parse({
          ...character,
          companionCovers: { [key]: assignment },
        }).companionCovers,
      ).toEqual({ [key]: assignment })
    }
    for (const assignment of [
      { transform: { ...transform, zoom: 401 } },
      { cover: 'https://example.com/cover.png', transform },
    ]) {
      expect(
        characterPersistenceSchema.safeParse({
          ...character,
          companionCovers: { [key]: assignment },
        }).success,
      ).toBe(false)
    }
  })

  test('keeps edition-qualified starting stats for manual companions without a bestiary', () => {
    const character = makeCharacterFixture()
    const horses = [
      { id: '5b831c9a-5f31-4d27-8f6f-81803afe4760', preset: '2014:riding-horse' },
      { id: 'bc8223e2-b7b3-4ebf-b72a-8fe1a80e5d43', preset: '2024:riding-horse' },
    ].map((preset) => ({ ...preset, name: 'Scout', size: 'L', companionType: 'mount' }))
    const saved = characterPersistenceSchema.parse({ ...character, customCompanions: horses })
    const roster = getCharacterCompanionRoster(saved, [], undefined)
    expect(
      roster.managed.map(({ id, baseName, creature }) => [id, baseName, creature?.ac]),
    ).toEqual([
      [`custom:${horses[0].id}`, 'Riding Horse', [10]],
      [`custom:${horses[1].id}`, 'Riding Horse', [11]],
    ])
    expect(
      characterPersistenceSchema.safeParse({
        ...character,
        customCompanions: [{ ...horses[0], preset: '2014:unknown' }],
      }).error?.issues[0]?.path,
    ).toEqual(['customCompanions', 0, 'preset'])
  })

  test('offers an exact catalog form next to an already edited bundled stat block', () => {
    const cat = { name: 'Cat', source: 'MM' }
    const optionsFor = (formEdits?: Parameters<typeof getManualCompanionStatBlockOptions>[3]) =>
      getManualCompanionStatBlockOptions([cat], '2014', [], formEdits).filter(({ label }) =>
        label.startsWith('Cat ·'),
      )
    expect(optionsFor()).toEqual([
      { value: 'bestiary:["cat","mm"]', label: 'Cat · MM', bestiary: cat },
    ])
    expect(optionsFor({ 'preset:2014:cat': { size: 'T', armorClass: 15 } })).toEqual([
      { value: 'bestiary:["cat","mm"]', label: 'Cat · MM', bestiary: cat },
      { value: 'preset:2014:cat', label: 'Cat · SRD 5.1', preset: '2014:cat' },
    ])
  })

  test('rejects oversized or incomplete embedded JPEGs when importing a companion cover', () => {
    const character = makeCharacterFixture()
    const id = '5b831c9a-5f31-4d27-8f6f-81803afe4760'
    const key = `custom:${id}`
    for (const hex of [
      'ffd8ffc00011080001040003011100021100031100ffda000c03010002000300003f0000ffd9',
      'ffd8ffc00011080001000103011100021100031100ffd9',
    ]) {
      const encoded = Buffer.from(hex, 'hex').toString('base64')
      const parsed = characterPersistenceSchema.safeParse({
        ...character,
        customCompanions: [{ id, name: 'Pebble', size: 'S', companionType: 'pet' }],
        companionCovers: { [key]: `data:image/jpeg;base64,${encoded}` },
      })
      expect(parsed.error?.issues[0]?.path).toEqual(['companionCovers', key])
    }
  })

  test('preserves sparse current-format records and existing spell-slot normalization', () => {
    const character = makeCharacterFixture()
    const largeInteger = Number.MAX_SAFE_INTEGER + 1
    const stored = JSON.parse(
      JSON.stringify({
        ...character,
        currency: undefined,
        experiencePoints: largeInteger,
        details: { ...character.details, age: largeInteger },
        movement: { speeds: { swim: 30 }, source: { kind: 'manual', name: 'Table ruling' } },
        spells: {
          ...character.spells,
          spellSlots: { '02': { max: 2, used: 1 } },
          pactSpellSlots: undefined,
        },
      }),
    )
    const reopened = characterPersistenceSchema.parse(stored)

    expect(reopened).not.toHaveProperty('currency')
    expect(reopened.experiencePoints).toBe(largeInteger)
    expect(reopened.details.age).toBe(largeInteger)
    expect(reopened.movement?.speeds).toEqual({ swim: 30 })
    expect(reopened.spells.spellSlots).toEqual({
      ...character.spells.spellSlots,
      2: { max: 2, used: 1 },
    })
    expect(reopened.spells.pactSpellSlots).toEqual(character.spells.spellSlots)
  })

  test.each([
    { bladesingerAnyRace: true },
    { battleragerAnyRace: false },
    { anyRaceSubclasses: true, unknownRule: false },
  ])('rejects discontinued or unknown variant rules without conversion: %j', (variantRules) => {
    const character = { ...makeCharacterFixture(), variantRules }
    const before = structuredClone(character)

    expect(characterPersistenceSchema.safeParse(character).success).toBe(false)
    expect(character).toEqual(before)
  })

  test.each([
    ['2014', false],
    ['2014', true],
    ['2024', false],
    ['2024', true],
  ] as const)('Finish and strict reopen retain canonical settings for %s with any-race %s', (originSystem, anyRaceSubclasses) => {
    const variantRules = {
      optionalClassFeatures: true,
      averageHitPoints: false,
      abilityScoreMethod: 'custom' as const,
      anyRaceSubclasses,
      preferNewerPrintings: false,
      ignoreEquipRestrictions: true,
    }
    const character = buildInitialCharacter(
      { initial: { name: 'Canonical settings', originSystem, variantRules } },
      new Map(),
      () => [],
    )
    const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(character)))

    expect(reopened.schemaVersion).toBe(CURRENT_CHARACTER_SCHEMA_VERSION)
    expect(reopened.variantRules).toEqual(variantRules)
  })

  test('preserves optional current variant-rule defaults without introducing discontinued settings', () => {
    expect(
      characterPersistenceSchema.parse(makeCharacterFixture({ variantRules: undefined }))
        .variantRules,
    ).toBeUndefined()
    expect(
      characterPersistenceSchema.parse(makeCharacterFixture({ variantRules: {} })).variantRules,
    ).toEqual({
      optionalClassFeatures: false,
      averageHitPoints: true,
      anyRaceSubclasses: false,
      ignoreEquipRestrictions: false,
    })
  })

  test('requires an exact source for every selected subclass', () => {
    const character = makeCharacterFixture({
      classProgression: [
        {
          name: 'Rogue',
          source: 'PHB',
          levels: 3,
          subclass: 'Arcane Trickster',
        },
      ],
    })

    const result = characterPersistenceSchema.safeParse(character)

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['classProgression', 0, 'subclassSource'],
          }),
        ]),
      )
    }
  })

  test('rejects malformed spell profiles in persisted data', () => {
    const character = makeCharacterFixture({
      spells: {
        spellProfiles: [
          {
            id: 'class:Wizard|PHB',
            type: 'class',
            label: 'Wizard (Lv 1)',
            cantrips: [],
            spellsKnown: [],
            preparedSpells: [],
          },
        ],
        spellSlots: {
          1: { max: 0, used: 0 },
          2: { max: 0, used: 0 },
          3: { max: 0, used: 0 },
          4: { max: 0, used: 0 },
          5: { max: 0, used: 0 },
          6: { max: 0, used: 0 },
          7: { max: 0, used: 0 },
          8: { max: 0, used: 0 },
          9: { max: 0, used: 0 },
        },
      },
    })

    const result = characterPersistenceSchema.safeParse(character)
    expect(result.success).toBe(false)
  })

  test.each([
    true,
    false,
  ])('keeps structured movement and discards a retired hover override of %s', (retiredOverride) => {
    const baseHover = !retiredOverride
    const character = makeCharacterFixture({
      movement: {
        speeds: { walk: 25, swim: 30, fly: 30 },
        hover: baseHover,
        other: { phase: 10, glide: true },
        source: { kind: 'race', name: 'River Dwarf', source: 'HB' },
      },
      movementAdjustments: [
        {
          id: 'training',
          label: 'Training',
          mode: 'walk',
          amount: 5,
          sourceType: 'manual',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      movementOverrides: { fly: 40, phase: 15 },
    })

    const result = characterPersistenceSchema.parse(
      JSON.parse(
        JSON.stringify({ ...character, movementHoverOverride: retiredOverride }),
      ) as unknown,
    )

    expect(result.movement).toEqual(character.movement)
    expect(result.movementAdjustments).toEqual(character.movementAdjustments)
    expect(result.movementOverrides).toEqual({ fly: 40, phase: 15 })
    expect(result).not.toHaveProperty('movementHoverOverride')
    expect(getEffectiveCharacterMovement(result).hover).toBe(baseHover)
  })

  test('round-trips source-qualified class choice selections and slot ownership', () => {
    const character = makeCharacterFixture({
      classChoiceSelections: [
        {
          choiceId: 'class:sorcerer|xphb|choice:metamagic|2',
          label: 'Metamagic',
          kind: 'optional-feature',
          className: 'Sorcerer',
          classSource: 'XPHB',
          classLevel: 2,
          selected: [
            {
              entityType: 'optionalFeature',
              name: 'Quickened Spell',
              source: 'XPHB',
              slotLevel: 2,
            },
          ],
        },
      ],
    })

    const result = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify(character)) as unknown,
    )

    expect(result.classChoiceSelections).toEqual(character.classChoiceSelections)
  })

  test('round-trips provenance ability-choice amounts', () => {
    const character = makeCharacterFixture({ race: 'Test Race', raceSource: 'TEST' })
    character.provenance.choices = [
      {
        id: 'race:test%20race|test:abilityBonuses:choose:0',
        domain: 'abilityBonuses',
        sourceTag: {
          sourceType: 'race',
          sourceName: 'Test Race',
          sourceRef: 'TEST',
          grantType: 'placeholder',
          label: 'Test Race',
        },
        chooseCount: 1,
        amount: 2,
        optionPool: ['strength', 'dexterity'],
        selected: ['strength'],
        status: 'resolved',
      },
    ]
    character.raceAsiChoices = [['strength']]

    const result = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify(character)) as unknown,
    )

    expect(result.provenance.choices[0]?.amount).toBe(2)
  })

  function abilityCharacter() {
    return buildInitialCharacter(
      {
        initial: { name: 'Native block references', originSystem: '2014' },
        race: {
          name: ' Parent|With:% escapes ',
          source: ' TEST|:% ',
          ability: [
            { choose: { from: ['str', 'dex', 'wis'], amount: 2 } },
            { choose: { from: ['str', 'dex', 'wis'], amount: 1 } },
          ],
        } as Race5e,
        raceAsiChoices: [
          ['str', 'invalid', 'wis'],
          ['dex', 'str'],
        ],
      },
      new Map(),
      () => [],
    )
  }

  test('canonical full owner references preserve bounded raw slots across array permutations and case refresh', () => {
    const character = abilityCharacter()
    character.race = 'pARENT|wITH:% ESCAPES'
    character.raceSource = 'test|:%'
    character.provenance!.choices.reverse()
    const before = structuredClone(character)
    const saved = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(character)))
    expect(saved.raceAsiChoices).toEqual([
      ['str', 'invalid', 'wis'],
      ['dex', 'str'],
    ])
    expect(
      saved.provenance.choices.map((c) => ({ id: c.id, selected: c.selected, status: c.status })),
    ).toEqual([
      {
        id: 'race:parent%7Cwith%3A%25%20escapes|test%7C%3A%25:abilityBonuses:choose:1',
        selected: ['dexterity'],
        status: 'resolved',
      },
      {
        id: 'race:parent%7Cwith%3A%25%20escapes|test%7C%3A%25:abilityBonuses:choose:0',
        selected: ['strength'],
        status: 'resolved',
      },
    ])
    expect(character).toEqual(before)
  })

  test.each([
    'opaque',
    'wrong-type',
    'wrong-name',
    'wrong-source',
    'wrong-domain',
    'negative',
    'fractional',
    'leading-zero',
    'unsafe',
    'duplicate',
    'gap',
    'missing-amount',
    'wrong-selected',
    'wrong-status',
    'malformed-unicode',
  ])('rejects ambiguous or incoherent current racial ability blocks: %s', (defect) => {
    const character = abilityCharacter()
    const record = character.provenance!.choices[0]
    if (defect === 'opaque') record.id = 'old-opaque-id'
    if (defect === 'wrong-type') record.id = record.id.replace(/^race:/, 'subrace:')
    if (defect === 'wrong-name') record.id = record.id.replace('parent%7Cwith', 'different')
    if (defect === 'wrong-source') record.id = record.id.replace('|test', '|other')
    if (defect === 'wrong-domain') record.id = record.id.replace(':abilityBonuses:', ':skills:')
    if (defect === 'negative') record.id = record.id.replace(/:0$/, ':-1')
    if (defect === 'fractional') record.id = record.id.replace(/:0$/, ':0.5')
    if (defect === 'leading-zero') record.id = record.id.replace(/:0$/, ':00')
    if (defect === 'unsafe') record.id = record.id.replace(/:0$/, ':9007199254740992')
    if (defect === 'duplicate') character.provenance!.choices.push(structuredClone(record))
    if (defect === 'gap') record.id = record.id.replace(/:0$/, ':2')
    if (defect === 'missing-amount') delete record.amount
    if (defect === 'wrong-selected') record.selected = ['wisdom']
    if (defect === 'wrong-status') record.status = 'pending'
    if (defect === 'malformed-unicode') {
      record.sourceTag.sourceName = '\uD800'
      character.race = '\uD800'
    }
    const before = structuredClone(character)
    expect(characterPersistenceSchema.safeParse(character).success).toBe(false)
    expect(character).toEqual(before)
  })

  test('unrelated domains and manual/class choices may share a racial block ID without consuming its slots', () => {
    const character = abilityCharacter()
    const record = character.provenance!.choices[0]
    const unrelated = [
      { ...record, domain: 'languages' as const },
      { ...record, sourceTag: { ...record.sourceTag, sourceType: 'manual' as const } },
      { ...record, sourceTag: { ...record.sourceTag, sourceType: 'class' as const } },
    ]
    character.provenance!.choices.unshift(...unrelated)
    const saved = characterPersistenceSchema.parse(character)
    expect(saved.provenance.choices.slice(0, 3)).toEqual(unrelated)
  })

  test('qualifies a subrace proficiency by parent printing and requires a unique live address', () => {
    const parent = { name: 'Parent', source: 'TB|one' }
    const child = {
      name: 'Child',
      source: 'TB',
      skillProficiencies: [{ choose: { from: ['arcana'], count: 1 } }],
    }
    const character = makeCharacterFixture({
      race: parent.name,
      raceSource: parent.source,
      subrace: child.name,
      subraceSource: child.source,
    })
    character.provenance = applyRaceGrants(parent, child, character.provenance)
    const choice = character.provenance.choices[0]
    expect(characterPersistenceSchema.safeParse(character).success).toBe(true)
    expect(choice.id).toBe(
      JSON.stringify(['subrace', 'child', 'tb', ['parent', 'tb|one'], 'skills', 'choose:0']),
    )
    expect(
      characterPersistenceSchema.safeParse({ ...character, raceSource: 'TB|two' }).success,
    ).toBe(false)

    character.provenance.choices.push({ ...choice, domain: 'languages' })
    expect(characterPersistenceSchema.safeParse(character).success).toBe(false)
    expect(
      resolveProficiencyChoiceCommand(
        character,
        character.provenance,
        'skills',
        'arcana',
        true,
        choice.id,
      ).provenanceUpdate,
    ).toBe(character.provenance)
  })

  test.each([
    false,
    true,
  ])('2024 rejects retained racial blocks, whether their slots are coherent: %s', (coherent) => {
    const character = abilityCharacter()
    character.originSystem = '2024'
    if (!coherent) {
      character.provenance!.choices[0].selected = ['wisdom']
      character.provenance!.choices[0].status = 'pending'
    }
    const before = structuredClone(character)
    expect(characterPersistenceSchema.safeParse(character).success).toBe(false)
    expect(character).toEqual(before)
  })

  test.each([
    'race',
    'subrace',
  ] as const)('2024 rejects fixed racial ability grants from %s while retaining independent ability owners', (sourceType) => {
    const current = buildInitialCharacter(
      {
        initial: { name: 'Revised origin', originSystem: '2024' },
        race: { name: 'Parent', source: 'TEST', ability: [{ con: 2 }] } as Race5e,
        subrace: { name: 'Child', source: 'TEST', ability: [{ dex: 1 }] } as Race5e,
      },
      new Map(),
      () => [],
    )
    const independent = ['manual', 'class', 'background'].map((owner) => ({
      ability: 'wisdom',
      value: 1,
      sourceTag: {
        sourceType: owner as 'manual' | 'class' | 'background',
        sourceName: 'Independent',
        sourceRef: 'TEST',
        grantType: 'fixed' as const,
        label: 'Independent',
      },
    }))
    current.provenance!.abilityBonuses.push(...independent)
    expect(
      characterPersistenceSchema.parse(JSON.parse(JSON.stringify(current))).provenance
        .abilityBonuses,
    ).toEqual(independent)
    const malformed = structuredClone(current)
    malformed.provenance!.abilityBonuses.push({
      ability: 'constitution',
      value: 2,
      sourceTag: {
        sourceType,
        sourceName: sourceType === 'race' ? 'Parent' : 'Child',
        sourceRef: 'TEST',
        grantType: 'fixed',
        label: 'Retained racial grant',
      },
    })
    expect(characterPersistenceSchema.safeParse(malformed).success).toBe(false)
    expect(characterPersistenceSchema.safeParse(current).success).toBe(true)
  })

  test('round-trips typed manual effects and their activation state', () => {
    const character = makeCharacterFixture({
      manualEffects: [
        {
          id: 'manual-speed',
          label: 'Situational speed adjustment',
          target: { kind: 'speed', mode: 'walk' },
          operation: { kind: 'add', value: 5 },
          source: {
            kind: 'manual',
            name: 'User adjustment',
            provenance: { choiceId: 'manual-choice' },
          },
          requirements: [{ kind: 'flag', key: 'active', expected: true }],
          condition: 'Applies while the declared condition is met.',
        },
        {
          id: 'manual-arcana',
          label: 'Intelligence (Arcana) adjustment',
          target: { kind: 'skill-modifier', skill: 'arcana', ability: 'intelligence' },
          operation: { kind: 'add', value: 2 },
          source: { kind: 'manual', name: 'User adjustment' },
        },
        {
          id: 'manual-religion',
          label: 'Religion adjustment',
          target: { kind: 'skill-modifier', skill: 'religion' },
          operation: { kind: 'add', value: 1 },
          source: { kind: 'manual', name: 'User adjustment' },
        },
      ],
      suppressedEffectIds: ['source-effect'],
      effectFlags: { active: true },
    })

    const result = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify(character)) as unknown,
    )

    expect(result.manualEffects).toEqual(character.manualEffects)
    expect(result.suppressedEffectIds).toEqual(['source-effect'])
    expect(result.effectFlags).toEqual({ active: true })
  })

  test('rejects an operation that does not match its typed effect target', () => {
    const character = makeCharacterFixture({
      manualEffects: [
        {
          id: 'invalid-effect',
          label: 'Invalid effect',
          target: { kind: 'damage-resistance', damageType: 'test' },
          operation: { kind: 'add', value: 1 },
          source: { kind: 'manual', name: 'User adjustment' },
        } as never,
      ],
    })

    expect(characterPersistenceSchema.safeParse(character).success).toBe(false)
  })

  test('round-trips manual structured actions and rejects source-derived snapshots', () => {
    const action = {
      id: 'manual-action',
      name: 'Test action',
      kind: 'bonus-action' as const,
      description: 'Test description.',
      source: { kind: 'manual' as const, name: 'Test action' },
      active: true,
      attackBonus: 3,
      range: 'Test range',
      damage: [{ dice: '1d6', bonus: 1, damageType: 'test damage' }],
      resourceCost: { resourceId: 'test-resource', amount: 1 },
      recharge: { rest: 'long' as const, note: 'Test recharge.' },
    }
    const character = makeCharacterFixture({ manualActions: [action] })

    expect(characterPersistenceSchema.parse(character).manualActions).toEqual([action])
    expect(
      characterPersistenceSchema.safeParse({
        ...character,
        manualActions: [{ ...action, source: { kind: 'class', name: 'Test source' } }],
      }).success,
    ).toBe(false)
  })
})

test.each([
  'choices',
  'racial',
  'raceName',
  'raceSource',
  'castingAbilityOptions',
])('current nonracial profiles reject native racial field %s', (field) => {
  const character = makeCharacterFixture()
  const profile = character.spells.spellProfiles.find((profile) => profile.type === 'special')!
  const values = {
    choices: [
      {
        id: 'injected',
        level: 0,
        source: 'known',
        usage: 'direct',
        count: 1,
        isCantrip: true,
        selected: [],
        filter: { level: 0, classes: ['Wizard'] },
      },
    ],
    racial: {
      context: { parent: { name: character.race, source: character.raceSource } },
      ownerType: 'race',
      mode: 'alternative',
      fixed: [],
    },
    raceName: character.race,
    raceSource: character.raceSource,
    castingAbilityOptions: ['int'],
  }
  Object.assign(profile, { [field]: values[field as keyof typeof values] })
  const before = structuredClone(character)
  expect(characterPersistenceSchema.safeParse(character).success).toBe(false)
  expect(character).toEqual(before)
})
