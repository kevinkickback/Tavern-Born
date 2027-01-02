import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { buildClassLookup, buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseFeats } from '@/lib/5etools/parsers/basic'
import { buildItemLookup } from '@/lib/5etools/startingEquipment'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getClassChoiceGrantedFeature } from '@/lib/character/classChoiceIdentity'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceOptions'
import { reconcileClassChoiceSelectionGrants } from '@/lib/character/commands/classChoiceCommands'
import {
  addMulticlass,
  applyClassEquipmentChoiceCommand,
  applyClassProgressionUpdate,
  applyClassSelectionCommand,
  applyLevelDown,
  applyLevelUp,
  removeMulticlass,
  selectBaseClass,
  selectSubclass,
  updateCharacterLevel,
} from '@/lib/character/commands/classCommands'
import {
  commitFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
  replaceFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import { addGrant, makeSourceTag } from '@/lib/provenance'
import { emptyProvenance } from '@/store/characterStore'
import type { Item5e } from '@/types/5etools'
import type { Character, CharacterClassChoiceSelection } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture, makeProficienciesFixture } from '../fixtures/characterFixtures'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'

function applyChange(character: Character, result: ReturnType<typeof applyClassProgressionUpdate>) {
  return { ...character, ...result.characterPatch, provenance: result.provenanceUpdate }
}

describe('Class Commands', () => {
  test('replacing one class printing preserves the other printing’s proficiency grants', () => {
    const oldTag = makeSourceTag('class', 'Druid', 'fixed', 'SETTING')
    const retainedTag = makeSourceTag('class', 'Druid', 'fixed', 'XPHB')
    const legacyTag = makeSourceTag('class', 'Druid', 'fixed')
    let ledger = addGrant(emptyProvenance(), 'armor', 'light', oldTag)
    ledger = addGrant(ledger, 'armor', 'light', retainedTag)
    ledger = addGrant(ledger, 'tools', 'herbalism kit', oldTag)
    ledger = addGrant(ledger, 'weapons', 'simple', legacyTag)
    const character = makeCharacterFixture({
      originSystem: '2024',
      classProgression: [
        { name: 'Druid', source: 'SETTING', levels: 1 },
        { name: 'Druid', source: 'XPHB', levels: 1 },
      ],
      provenance: ledger,
    })
    const current = {
      ...character,
      proficiencies: {
        ...character.proficiencies,
        armor: ['light'],
        tools: ['Herbalism Kit'],
        weapons: ['simple'],
      },
    }
    const result = applyClassSelectionCommand(
      current,
      ledger,
      { name: 'Wizard', source: 'XPHB' },
      undefined,
      new Map(),
    )
    expect(result.characterPatch.classProgression?.[1]).toMatchObject({
      name: 'Druid',
      source: 'XPHB',
    })
    expect(result.characterPatch.proficiencies).toMatchObject({
      armor: ['light'],
      tools: [],
      weapons: ['simple'],
    })
    expect(result.provenanceUpdate.proficiencies.armor.light).toEqual([retainedTag])
    expect(result.provenanceUpdate.proficiencies.weapons.simple).toEqual([legacyTag])
  })

  test('starting tool display text and structured proficiency give one fixed tool', () => {
    const character = makeCharacterFixture({ classProgression: [] })
    const result = applyClassSelectionCommand(
      character,
      character.provenance,
      {
        name: 'Herbalist',
        source: 'SETTING',
        startingProficiencies: {
          tools: ['{@item Herbalism Kit|XPHB}'],
          toolProficiencies: [{ 'herbalism kit': true }],
          skills: [{ survival: true, any: 1 }],
        },
      },
      undefined,
      new Map(),
    )
    expect(result.characterPatch.proficiencies?.tools).toEqual(['Herbalism Kit'])
    expect(result.provenanceUpdate.proficiencies.tools['herbalism kit']).toHaveLength(1)
    expect(result.characterPatch.proficiencies?.skills).toContain('survival')
    expect(result.provenanceUpdate.proficiencies.skills.survival).toMatchObject([
      { sourceType: 'class', sourceName: 'Herbalist', sourceRef: 'SETTING' },
    ])
  })

  test('alternative starting tool categories offer one shared choice', () => {
    const character = makeCharacterFixture({ classProgression: [] })
    const result = applyClassSelectionCommand(
      character,
      character.provenance,
      {
        name: 'Apprentice',
        source: 'SETTING',
        startingProficiencies: {
          toolProficiencies: [{ anyArtisansTool: 1 }, { anyMusicalInstrument: 1 }],
        },
      },
      undefined,
      new Map(),
    )
    expect(result.provenanceUpdate.choices.filter((choice) => choice.domain === 'tools')).toEqual([
      expect.objectContaining({
        chooseCount: 1,
        optionPool: ["artisan's tools", 'musical instrument'],
        sourceTag: expect.objectContaining({ sourceName: 'Apprentice', sourceRef: 'SETTING' }),
      }),
    ])
  })

  test('selectBaseClass updates top-level class fields and progression', () => {
    const character = makeCharacterFixture({
      classProgression: [],
      proficiencies: makeProficienciesFixture(),
    })

    const ledger = character.provenance ?? emptyProvenance()

    const result = selectBaseClass(
      character,
      ledger,
      'Wizard',
      {
        name: 'Wizard',
        source: 'PHB',
        startingProficiencies: {
          armor: [],
          weapons: ['dagger'],
          tools: [],
          skills: [{ arcana: true }],
        },
      } as never,
      'PHB',
    )

    expect(result.characterPatch.classProgression?.[0]?.name).toBe('Wizard')
    expect(result.characterPatch.proficiencies?.skills).toEqual(['arcana'])
  })

  test('selectSubclass updates subclass fields', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 3 }],
    })

    const ledger = character.provenance ?? emptyProvenance()

    const result = selectSubclass(character, ledger, 'Evocation', 'PHB')
    expect(result.characterPatch.classProgression?.[0]?.subclass).toBe('Evocation')
    expect(result.characterPatch.classProgression?.[0]?.subclassSource).toBe('PHB')
  })

  test('selectSubclass updates viewing class entry in progression without overriding top-level subclass for other classes', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Wizard', source: 'PHB', levels: 5, subclass: 'Evocation', subclassSource: 'PHB' },
        { name: 'Fighter', source: 'PHB', levels: 3 },
      ],
    })

    const ledger = character.provenance ?? emptyProvenance()
    const viewingEntry = character.classProgression![1]
    const result = selectSubclass(character, ledger, 'Battle Master', 'PHB', undefined, {
      classProgression: character.classProgression,
      viewingEntry,
    })

    expect(result.characterPatch.classProgression?.[1]?.subclass).toBe('Battle Master')
    expect(result.characterPatch.classProgression?.[1]?.subclassSource).toBe('PHB')
  })

  test('updateCharacterLevel updates primary class level', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 3 }],
    })

    const ledger = character.provenance ?? emptyProvenance()
    const result = updateCharacterLevel(character, ledger, 4)

    expect(result.characterPatch.classProgression?.[0]?.levels).toBe(4)
  })

  test('addMulticlass adds a second class entry', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 3 }],
      proficiencies: makeProficienciesFixture({ weapons: ['dagger'] }),
    })

    const ledger = character.provenance ?? emptyProvenance()

    const result = addMulticlass(
      character,
      ledger,
      'Fighter',
      {
        name: 'Fighter',
        source: 'PHB',
        startingProficiencies: {
          armor: ['light armor'],
          weapons: ['simple weapons'],
          tools: [],
          skills: [],
        },
      } as never,
      'PHB',
      1,
    )

    expect(result.characterPatch.classProgression).toHaveLength(2)
    expect(result.characterPatch.classProgression?.[1]?.name).toBe('Fighter')
  })

  test('multiclass proficiencies use declared gains and keep tool choices pending', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Wizard', source: 'XPHB', levels: 2 }],
      proficiencies: makeProficienciesFixture(),
    })
    const result = addMulticlass(character, character.provenance, 'Scout', {
      name: 'Scout',
      source: 'SETTING',
      startingProficiencies: { armor: ['heavy'], tools: ['Smith’s Tools'], skills: ['Athletics'] },
      multiclassing: {
        proficienciesGained: {
          weapons: ['simple'],
          tools: ["{@item Thieves' Tools|XPHB}", 'Display-only Tool'],
          toolProficiencies: [{ "thieves' tools": true, anyMusicalInstrument: 1 }],
          skills: [{ perception: true }],
        },
      },
    })
    expect(result.characterPatch.proficiencies).toMatchObject({
      armor: [],
      weapons: ['simple'],
      tools: ["Thieves' Tools"],
      skills: ['perception'],
    })
    expect(Object.keys(result.provenanceUpdate.proficiencies.tools)).toEqual(["thieves' tools"])
    expect(Object.keys(result.provenanceUpdate.proficiencies.skills)).toEqual(['perception'])
    expect(result.provenanceUpdate.choices).toContainEqual(
      expect.objectContaining({
        domain: 'tools',
        optionPool: ['musical instrument'],
        status: 'pending',
      }),
    )
  })

  test.each([
    'Wizard',
    ' WIZARD ',
  ])('addMulticlass permits another printing but rejects canonical duplicate %s', (name) => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 3 }],
    })
    const ledger = character.provenance ?? emptyProvenance()
    const xphbWizard = { name: 'Wizard', source: 'XPHB' } as never

    const result = addMulticlass(character, ledger, 'Wizard', xphbWizard, 'XPHB')

    expect(result.characterPatch.classProgression).toEqual([
      { name: 'Wizard', source: 'PHB', levels: 3 },
      { name: 'Wizard', source: 'XPHB', levels: 1 },
    ])
    expect(() => addMulticlass(character, ledger, name, xphbWizard, ' phb ')).toThrow(
      'Cannot add duplicate class',
    )
  })

  test('removeMulticlass removes secondary class entry', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Wizard', source: 'PHB', levels: 3 },
        { name: 'Fighter', source: 'PHB', levels: 1 },
      ],
    })

    const ledger = character.provenance ?? emptyProvenance()
    const result = removeMulticlass(character, ledger, 'Fighter', 'PHB')

    expect(result.characterPatch.classProgression).toHaveLength(1)
    expect(result.characterPatch.classProgression?.[0]?.name).toBe('Wizard')
  })

  test('removeMulticlass removes only the requested source printing', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Wizard', source: 'PHB', levels: 3 },
        { name: 'Wizard', source: 'XPHB', levels: 1 },
      ],
    })

    const ledger = character.provenance ?? emptyProvenance()
    const result = removeMulticlass(character, ledger, 'Wizard', 'XPHB')

    expect(result.characterPatch.classProgression).toEqual([
      { name: 'Wizard', source: 'PHB', levels: 3 },
    ])
  })

  test('applyClassProgressionUpdate stores the canonical class progression', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 3 }],
    })

    const ledger = character.provenance ?? emptyProvenance()
    const result = applyClassProgressionUpdate(character, ledger, [
      { name: 'Wizard', source: 'PHB', levels: 3 },
      { name: 'Fighter', source: 'PHB', levels: 1 },
    ])

    expect(result.characterPatch.classProgression).toHaveLength(2)
  })

  test('level-up rejects a same-name class from another source', () => {
    const character = makeCharacterFixture()
    const data = makeGameDataFixture({
      classes: [makeClassFixture({ name: 'Fighter', source: 'XPHB' })],
    })
    const lookups = buildGameDataLookups(data)
    const calculation = createCharacterCalculationContext(character, lookups, lookups)
    expect(() =>
      applyLevelUp(
        character,
        character.provenance,
        [{ name: 'Fighter', source: 'PHB', levels: 2 }],
        {
          className: 'Fighter',
          classSource: 'PHB',
          classLevel: 2,
          hitDie: 10,
          dieResult: 6,
          method: 'manual',
        },
        calculation,
      ),
    ).toThrow(/restore the current class/i)
  })

  test('keeps a missing class choice and its saved grant through unrelated reconciliation', () => {
    const choice: CharacterClassChoiceSelection = {
      choiceId: 'missing-choice',
      label: 'Saved class choice',
      kind: 'optional-feature',
      className: 'Fighter',
      classSource: 'PHB',
      classLevel: 1,
      selected: [
        { entityType: 'optionalFeature', name: 'Saved Rule', source: 'PHB', slotLevel: 1 },
      ],
    }
    const feature = getClassChoiceGrantedFeature(choice, choice.selected[0])
    const actor = makeCharacterFixture({ classChoiceSelections: [choice], features: [feature] })
    const provenance = addGrant(actor.provenance, 'features', 'Saved Rule', {
      ...makeSourceTag('class', 'Fighter', 'choice', 'PHB'),
      grantVariant: choice.choiceId,
    })
    const saved = characterPersistenceSchema.parse({ ...actor, provenance })
    const catalogs = buildClassChoiceFeatureCatalogs(makeGameDataFixture())
    const current = reconcileClassChoiceSelectionGrants(
      saved,
      saved.provenance,
      saved.classChoiceSelections ?? [],
      catalogs,
    )
    expect(current.features).toEqual(saved.features)
    expect(current.provenanceUpdate.features).toEqual(saved.provenance.features)
    const loadedClass = buildClassChoiceFeatureCatalogs(
      makeGameDataFixture({ classes: [makeClassFixture({ name: 'Fighter', source: 'PHB' })] }),
    )
    const missingOption = reconcileClassChoiceSelectionGrants(
      saved,
      saved.provenance,
      saved.classChoiceSelections ?? [],
      loadedClass,
    )
    expect(missingOption.features).toEqual(saved.features)
    expect(missingOption.provenanceUpdate.features).toEqual(saved.provenance.features)
    const cleared = reconcileClassChoiceSelectionGrants(saved, saved.provenance, [], catalogs)
    expect(cleared.features).toEqual([])
    expect(cleared.provenanceUpdate.features).toEqual({})
  })

  test('applyLevelUp records the raw die result with the progression update', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 1 }],
      hitPointGains: [],
    })
    const ledger = character.provenance ?? emptyProvenance()
    const result = applyLevelUp(
      character,
      ledger,
      [{ name: 'Fighter', source: 'PHB', levels: 2 }],
      {
        className: 'Fighter',
        classSource: 'PHB',
        classLevel: 2,
        hitDie: 10,
        dieResult: 7,
        method: 'manual',
      },
      createCharacterCalculationContext(character, {
        classesByKey: buildClassLookup([
          makeClassFixture({ name: 'Fighter', source: 'PHB', hd: { faces: 10 } }),
        ]),
      }),
    )

    expect(result.characterPatch.classProgression?.[0]?.levels).toBe(2)
    expect(result.characterPatch.hitPointGains).toEqual([
      expect.objectContaining({
        className: 'Fighter',
        classLevel: 2,
        characterLevel: 2,
        dieResult: 7,
        method: 'manual',
      }),
    ])
    expect(result.characterPatch.hitPoints).toEqual({ current: 17, temporary: 0 })
    expect(result.characterPatch.hitPointsInitialized).toBe(true)
  })

  test('applyLevelUp rejects a redistributed multiclass progression with a one-level net gain', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Fighter', source: 'PHB', levels: 2 },
        { name: 'Wizard', source: 'PHB', levels: 2 },
      ],
    })
    const context = createCharacterCalculationContext(character, {
      classesByKey: buildClassLookup([
        makeClassFixture({ name: 'Fighter', source: 'PHB', hd: { faces: 10 } }),
        makeClassFixture({ name: 'Wizard', source: 'PHB', hd: { faces: 6 } }),
      ]),
    })

    expect(() =>
      applyLevelUp(
        character,
        character.provenance,
        [
          { name: 'Fighter', source: 'PHB', levels: 1 },
          { name: 'Wizard', source: 'PHB', levels: 4 },
        ],
        {
          className: 'Wizard',
          classSource: 'PHB',
          classLevel: 4,
          hitDie: 6,
          dieResult: 4,
          method: 'manual',
        },
        context,
      ),
    ).toThrow('Level up must add exactly one source-qualified class level.')
  })

  test('level-up refills to the effective maximum including typed and per-level HP effects', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 1 }],
      hitPointAdjustments: [
        {
          id: 'toughness',
          label: 'Toughness',
          amount: 2,
          mode: 'per-level',
          sourceType: 'manual',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      manualEffects: [
        {
          id: 'extra-hp',
          label: 'Extra HP',
          source: { kind: 'manual', name: 'Extra HP' },
          target: { kind: 'hit-point-maximum' },
          operation: { kind: 'add', value: 3 },
        },
      ],
    })
    const context = createCharacterCalculationContext(character, {
      classesByKey: buildClassLookup([
        makeClassFixture({ name: 'Fighter', source: 'PHB', hd: { faces: 10 } }),
      ]),
    })
    const result = applyLevelUp(
      character,
      character.provenance,
      [{ name: 'Fighter', source: 'PHB', levels: 2 }],
      {
        className: 'Fighter',
        classSource: 'PHB',
        classLevel: 2,
        hitDie: 10,
        dieResult: 7,
        method: 'manual',
      },
      context,
    )

    expect(result.characterPatch.hitPoints?.current).toBe(24)

    const overridden = { ...character, maxHitPointsOverride: 40 }
    const overrideResult = applyLevelUp(
      overridden,
      overridden.provenance,
      [{ name: 'Fighter', source: 'PHB', levels: 2 }],
      {
        className: 'Fighter',
        classSource: 'PHB',
        classLevel: 2,
        hitDie: 10,
        dieResult: 7,
        method: 'manual',
      },
      createCharacterCalculationContext(overridden, context.lookups.primary),
    )
    expect(overrideResult.characterPatch.hitPoints?.current).toBe(40)
  })

  test('level-down removes the last source-qualified class and clamps HP after reconciliation', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Wizard', source: 'PHB', levels: 1 },
        { name: 'Wizard', source: 'XPHB', levels: 1 },
      ],
      hitPointGains: [
        {
          className: 'Wizard',
          classSource: 'XPHB',
          classLevel: 1,
          characterLevel: 2,
          hitDie: 6,
          dieResult: 4,
          method: 'rolled',
        },
      ],
      hitPoints: { current: 16, temporary: 3 },
      hitPointAdjustments: [
        {
          id: 'toughness',
          label: 'Toughness',
          amount: 2,
          mode: 'per-level',
          sourceType: 'manual',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    })
    const context = createCharacterCalculationContext(character, {
      classesByKey: buildClassLookup([
        makeClassFixture({ name: 'Wizard', source: 'PHB', hd: { faces: 6 } }),
        makeClassFixture({ name: 'Wizard', source: 'XPHB', hd: { faces: 6 } }),
      ]),
    })
    const result = applyLevelDown(character, character.provenance, context)

    expect(result.removedClassName).toBe('Wizard')
    expect(result.characterPatch.classProgression).toEqual([
      { name: 'Wizard', source: 'PHB', levels: 1 },
    ])
    expect(result.characterPatch.hitPointGains).toEqual([])
    expect(result.characterPatch.hitPoints).toEqual({ current: 8, temporary: 3 })
    expect(() =>
      applyLevelDown(
        { ...character, classProgression: result.characterPatch.classProgression ?? [] },
        result.provenanceUpdate,
        context,
      ),
    ).toThrow('Cannot go below level 1.')
  })

  test('level-down clamps HP using Constitution after retracting an earned ASI', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 4 }],
      asiChoices: [
        {
          id: 'fighter|PHB|4',
          level: 4,
          className: 'Fighter',
          classSource: 'PHB',
          abilityChanges: { constitution: 2 },
        },
      ],
      hitPoints: { current: 32, temporary: 0 },
    })
    const context = createCharacterCalculationContext(character, {
      classesByKey: buildClassLookup([
        makeClassFixture({ name: 'Fighter', source: 'PHB', hd: { faces: 10 } }),
      ]),
    })
    const result = applyLevelDown(character, character.provenance, context)

    expect(result.characterPatch.classProgression?.[0]?.levels).toBe(3)
    expect(result.characterPatch.asiChoices).toEqual([])
    expect(result.characterPatch.hitPoints?.current).toBe(22)
  })

  test.each([
    ['2014', 'PHB', 'Fighter', 4],
    ['2024', 'XPHB', 'Rogue', 19],
  ] as const)('level-down removes an ordinary %s feat from a lost slot', (originSystem, source, name, levels) => {
    const initial = makeCharacterFixture({
      originSystem,
      classProgression: [{ name, source, levels }],
    })
    initial.abilityScores.strength = 13
    const feat = {
      name: 'Grappler',
      source,
      className: name,
      classSource: source,
      classLevel: levels,
    }
    let character = applyChange(
      initial,
      replaceFeatSelectionsCommand(initial, initial.provenance, [feat]),
    )
    if (originSystem === '2024') {
      character = applyChange(
        character,
        commitFeatOptionsCommand(
          character,
          character.provenance,
          { ...feat, selectionKind: 'ordinary' },
          { abilityScore: 'str' },
        ),
      )
    }
    const saved = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(character)))
    const currentData = makeBundledClassCastingLayer(`class/class-${name.toLowerCase()}.json`)
    currentData.feats = parseFeats(
      JSON.parse(readFileSync('resources/srd/data/feats.json', 'utf8')),
    )
    const currentLookups = {
      ...buildGameDataLookups(currentData),
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(currentData),
    }
    const context = createCharacterCalculationContext(saved, currentLookups)
    expect(context.abilityScores.total.strength).toBe(originSystem === '2024' ? 14 : 13)

    const reduced = applyChange(saved, applyLevelDown(saved, saved.provenance, context))
    const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(reduced)))

    expect(reopened.classProgression[0]?.levels).toBe(levels - 1)
    expect(reopened.feats).toEqual([])
    expect(reopened.provenance.feats.grappler).toBeUndefined()
    expect(
      createCharacterCalculationContext(reopened, currentLookups).abilityScores.total.strength,
    ).toBe(13)
    expect(
      updateCharacterLevel(reopened, reopened.provenance, levels).characterPatch.feats,
    ).toEqual([])
  })

  test('class removal preserves earned feats, incomplete owners and independent feat grants', () => {
    const initial = makeCharacterFixture({
      classProgression: [
        { name: 'Fighter', source: 'PHB', levels: 4 },
        { name: 'Fighter', source: 'XPHB', levels: 4 },
      ],
    })
    const lost = {
      name: 'Skilled',
      source: 'XPHB',
      className: ' fighter ',
      classSource: ' xphb ',
      classLevel: 4,
    }
    const earned = { ...lost, source: 'PHB', classSource: ' phb ' }
    const incomplete = { name: 'Alert', source: 'XPHB', className: 'Fighter', classLevel: 8 }
    let character = applyChange(
      initial,
      replaceFeatSelectionsCommand(initial, initial.provenance, [lost, earned, incomplete]),
    )
    character = applyChange(
      character,
      replaceBonusFeatSelectionsCommand(character, character.provenance, [lost]),
    )
    character = applyChange(
      character,
      commitFeatOptionsCommand(
        character,
        character.provenance,
        { ...lost, selectionKind: 'ordinary' },
        { skills: ['Arcana', 'History', 'Nature'] },
      ),
    )
    character = applyChange(
      character,
      commitFeatOptionsCommand(
        character,
        character.provenance,
        { ...lost, selectionKind: 'bonus' },
        { skills: ['Arcana', 'Insight', 'Religion'] },
      ),
    )
    character.feats[1].prerequisites = 'Retained metadata'
    const saved = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(character)))

    const reduced = applyChange(saved, removeMulticlass(saved, saved.provenance, 'Fighter', 'XPHB'))
    const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(reduced)))

    expect(reopened.feats).toEqual(saved.feats.slice(1))
    expect(reopened.specialFeats).toEqual(saved.specialFeats)
    expect(reopened.proficiencies.skills).toEqual(['arcana', 'insight', 'religion'])
    expect(reopened.provenance.feats.skilled).toEqual(
      saved.provenance.feats.skilled.filter(
        (tag) => tag.grantVariant !== 'selection:ordinary' || tag.sourceRef !== 'XPHB',
      ),
    )
  })

  test('level removal prunes its persisted hit-point gain', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 2 }],
      hitPointGains: [
        {
          className: 'Fighter',
          classSource: 'PHB',
          classLevel: 2,
          characterLevel: 2,
          hitDie: 10,
          dieResult: 7,
          method: 'rolled',
        },
      ],
    })
    const result = applyClassProgressionUpdate(
      character,
      character.provenance ?? emptyProvenance(),
      [{ name: 'Fighter', source: 'PHB', levels: 1 }],
    )

    expect(result.characterPatch.hitPointGains).toEqual([])
  })

  test('level removal retracts ASIs that are no longer earned', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 4 }],
      asiChoices: [
        {
          id: 'wizard|PHB|4',
          level: 4,
          className: 'Wizard',
          classSource: 'PHB',
          abilityChanges: { intelligence: 2 },
        },
      ],
    })
    const result = applyClassProgressionUpdate(
      character,
      character.provenance ?? emptyProvenance(),
      [{ name: 'Wizard', source: 'PHB', levels: 3 }],
    )

    expect(result.characterPatch.asiChoices).toEqual([])
    expect(result.provenanceUpdate.abilityBonuses).toEqual([])
  })

  test('level removal retracts class-owned feat choices and their effects', () => {
    const choiceId = 'fighter|phb|epic boon|eb'
    const optionTag = {
      ...makeSourceTag('feat', 'Skill Expert', 'choice', 'PHB'),
      grantVariant: `class:${choiceId}`,
    }
    const featTag = {
      ...makeSourceTag('class', 'Fighter', 'choice', 'PHB'),
      grantVariant: choiceId,
    }
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 4 }],
      classChoiceSelections: [
        {
          choiceId,
          label: 'Epic Boon',
          kind: 'feat',
          className: 'Fighter',
          classSource: 'PHB',
          classLevel: 4,
          selected: [
            {
              entityType: 'feat',
              name: 'Skill Expert',
              source: 'PHB',
              slotLevel: 4,
            },
          ],
        },
      ],
      classFeatChoices: [
        {
          id: choiceId,
          className: 'Fighter',
          classSource: 'PHB',
          progressionName: 'Epic Boon',
          categories: ['EB'],
          feats: [
            {
              id: 'class-skill-expert',
              name: 'Skill Expert',
              source: 'PHB',
              description: '',
              className: 'Fighter',
              classSource: 'PHB',
              classLevel: 4,
              options: { skills: ['Arcana'] },
            },
          ],
        },
      ],
      proficiencies: makeProficienciesFixture({ skills: ['arcana'] }),
    })
    const ledger = {
      ...(character.provenance ?? emptyProvenance()),
      proficiencies: {
        ...(character.provenance?.proficiencies ?? emptyProvenance().proficiencies),
        skills: { arcana: [optionTag] },
      },
      feats: { 'skill expert': [featTag] },
    }

    const result = applyClassProgressionUpdate(character, ledger, [
      { name: 'Fighter', source: 'PHB', levels: 3 },
    ])

    expect(result.characterPatch.classFeatChoices).toEqual([])
    expect(result.characterPatch.classChoiceSelections).toEqual([])
    expect(result.characterPatch.proficiencies?.skills).toEqual([])
    expect(result.provenanceUpdate.proficiencies.skills.arcana).toBeUndefined()
    expect(result.provenanceUpdate.feats['skill expert']).toBeUndefined()
  })

  test('applyClassProgressionUpdate reconciles provenance for removed class entries', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Wizard', source: 'PHB', levels: 3 },
        { name: 'Fighter', source: 'PHB', levels: 1 },
      ],
    })

    const ledger = {
      ...(character.provenance ?? emptyProvenance()),
      proficiencies: {
        ...(character.provenance?.proficiencies ?? emptyProvenance().proficiencies),
        armor: {
          shield: [makeSourceTag('class', 'Fighter', 'choice', 'PHB')],
        },
      },
    }

    const result = applyClassProgressionUpdate(character, ledger, [
      { name: 'Wizard', source: 'PHB', levels: 4 },
    ])

    expect(result.provenanceUpdate.proficiencies.armor.shield).toBeUndefined()
  })

  test('removing a class retracts its materialized proficiencies and spell profile', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Wizard', source: 'PHB', levels: 3 },
        { name: 'Fighter', source: 'PHB', levels: 1 },
      ],
      proficiencies: makeProficienciesFixture({
        armor: ['shields'],
        languages: ['Elvish'],
        skills: ['athletics'],
      }),
      spells: {
        ...makeCharacterFixture().spells,
        spellProfiles: [
          {
            id: 'class:Wizard|PHB',
            type: 'class',
            label: 'Wizard (Lv 3)',
            className: 'Wizard',
            classSource: 'PHB',
            cantrips: [],
            spellsKnown: [],
            preparedSpells: [],
            alwaysPrepared: false,
          },
          {
            id: 'class:Fighter|PHB',
            type: 'class',
            label: 'Fighter (Lv 1)',
            className: 'Fighter',
            classSource: 'PHB',
            cantrips: [],
            spellsKnown: ['Shield'],
            preparedSpells: [],
            alwaysPrepared: false,
          },
        ],
      },
    })
    const fighterTag = makeSourceTag('class', 'Fighter', 'fixed', 'PHB')
    const ledger = {
      ...(character.provenance ?? emptyProvenance()),
      proficiencies: {
        ...(character.provenance?.proficiencies ?? emptyProvenance().proficiencies),
        armor: { shields: [fighterTag] },
        skills: { athletics: [fighterTag] },
        languages: { elvish: [fighterTag] },
      },
      spells: { shield: [{ ...fighterTag, grantType: 'choice' as const }] },
    }

    const result = removeMulticlass(character, ledger, 'Fighter', 'PHB')

    expect(result.characterPatch.proficiencies?.armor).toEqual([])
    expect(result.characterPatch.proficiencies?.skills).toEqual([])
    expect(result.characterPatch.proficiencies?.languages).toEqual([])
    expect(result.characterPatch.spells?.spellProfiles.map((profile) => profile.id)).toEqual([
      'class:Wizard|PHB',
    ])
    expect(result.provenanceUpdate.spells.shield).toBeUndefined()
  })

  test('removing a class preserves a proficiency that another source still owns', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Wizard', source: 'PHB', levels: 3 },
        { name: 'Fighter', source: 'PHB', levels: 1 },
      ],
      proficiencies: makeProficienciesFixture({ armor: ['shields'] }),
    })
    const ledger = {
      ...(character.provenance ?? emptyProvenance()),
      proficiencies: {
        ...(character.provenance?.proficiencies ?? emptyProvenance().proficiencies),
        armor: {
          shields: [
            makeSourceTag('class', 'Fighter', 'fixed', 'PHB'),
            makeSourceTag('feat', 'Moderately Armored', 'fixed', 'PHB'),
          ],
        },
      },
    }

    const result = removeMulticlass(character, ledger, 'Fighter', 'PHB')

    expect(result.characterPatch.proficiencies?.armor).toEqual(['shields'])
    expect(result.provenanceUpdate.proficiencies.armor.shields).toHaveLength(1)
    expect(result.provenanceUpdate.proficiencies.armor.shields?.[0]?.sourceType).toBe('feat')
  })

  test('changing a class source retracts only choices owned by the replaced printing', () => {
    const replacedChoiceId = 'class:test-class|old|choice:path|1'
    const retainedChoiceId = 'class:other-class|same|choice:path|1'
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Test Class', source: 'OLD', levels: 1 },
        { name: 'Other Class', source: 'SAME', levels: 1 },
      ],
      classChoiceSelections: [
        {
          choiceId: replacedChoiceId,
          label: 'Path',
          kind: 'class-feature',
          className: 'Test Class',
          classSource: 'OLD',
          classLevel: 1,
          selected: [{ entityType: 'classFeature', name: 'Old Path', source: 'OLD', slotLevel: 1 }],
        },
        {
          choiceId: retainedChoiceId,
          label: 'Path',
          kind: 'class-feature',
          className: 'Other Class',
          classSource: 'SAME',
          classLevel: 1,
          selected: [
            { entityType: 'classFeature', name: 'Kept Path', source: 'SAME', slotLevel: 1 },
          ],
        },
      ],
      features: [
        {
          id: `class-choice:${encodeURIComponent(replacedChoiceId)}:old`,
          name: 'Old Path',
          source: 'OLD',
          description: '',
        },
        {
          id: `class-choice:${encodeURIComponent(retainedChoiceId)}:kept`,
          name: 'Kept Path',
          source: 'SAME',
          description: '',
        },
      ],
    })
    let ledger = addGrant(emptyProvenance(), 'features', 'Old Path', {
      ...makeSourceTag('class', 'Test Class', 'choice', 'OLD'),
      grantVariant: replacedChoiceId,
    })
    ledger = addGrant(ledger, 'features', 'Kept Path', {
      ...makeSourceTag('class', 'Other Class', 'choice', 'SAME'),
      grantVariant: retainedChoiceId,
    })

    const result = applyClassSelectionCommand(
      character,
      ledger,
      { name: 'Test Class', source: 'NEW' },
      undefined,
      new Map(),
    )

    expect(result.characterPatch.classChoiceSelections).toEqual([
      expect.objectContaining({ choiceId: retainedChoiceId }),
    ])
    expect(result.characterPatch.features?.map((feature) => feature.name)).toEqual(['Kept Path'])
    expect(result.provenanceUpdate.features['old path']).toBeUndefined()
    expect(result.provenanceUpdate.features['kept path']).toHaveLength(1)
  })

  test.each([
    false,
    true,
  ])('applies class equipment with the saved owner (catalog spelling refresh %s)', (refreshed) => {
    const dagger = { name: 'Dagger', source: 'PHB', type: 'M' } as Item5e
    const shortbow = { name: 'Shortbow', source: 'PHB', type: 'R' } as Item5e
    const initial = makeCharacterFixture({
      classProgression: [{ name: 'Rogue', source: 'PHB', levels: 1 }],
      classEquipmentChoices: { 'Rogue|PHB': ['a'] },
      equipment: [],
    })
    const initialized = applyClassSelectionCommand(
      initial,
      initial.provenance,
      {
        name: 'Rogue',
        source: 'PHB',
        startingEquipment: { defaultData: [{ A: ['dagger|PHB'], B: ['shortbow|PHB'] }] },
      },
      undefined,
      buildItemLookup([dagger, shortbow]),
    )
    const character = {
      ...initial,
      ...initialized.characterPatch,
      provenance: initialized.provenanceUpdate,
    }
    const classTag = makeSourceTag('class', 'Rogue', 'fixed', 'PHB')
    const ledger = character.provenance

    const result = applyClassEquipmentChoiceCommand(
      character,
      ledger,
      {
        name: refreshed ? ' ROGUE ' : 'Rogue',
        source: refreshed ? ' phb ' : 'PHB',
        startingEquipment: { defaultData: [{ A: ['dagger|PHB'], B: ['shortbow|PHB'] }] },
      },
      0,
      'B',
      buildItemLookup([dagger, shortbow]),
    )

    expect(result.characterPatch.classEquipmentChoices?.['Rogue|PHB']).toEqual(['b'])
    expect(result.characterPatch.equipment?.map((entry) => entry.name)).toEqual(['Shortbow'])
    expect(result.provenanceUpdate.equipment.dagger).toBeUndefined()
    expect(result.provenanceUpdate.equipment.shortbow).toEqual([classTag])
  })

  test.each([
    false,
    true,
  ])('preserves independently owned equipment (catalog spelling refresh %s)', (refreshed) => {
    const dagger = { name: 'Dagger', source: 'PHB', type: 'M' } as Item5e
    const shortbow = { name: 'Shortbow', source: 'PHB', type: 'R' } as Item5e
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Rogue', source: 'PHB', levels: 1 }],
      classEquipmentChoices: { 'Rogue|PHB': ['a'] },
      equipment: [
        {
          id: 'shared-dagger',
          name: 'Dagger',
          source: 'PHB',
          type: 'M',
          quantity: 1,
          equipped: false,
        },
      ],
    })
    const classTag = makeSourceTag('class', 'Rogue', 'fixed', 'PHB')
    const manualTag = makeSourceTag('manual', 'User Choice', 'choice')
    const ledger = {
      ...(character.provenance ?? emptyProvenance()),
      equipment: { dagger: [classTag, manualTag] },
    }

    const result = applyClassEquipmentChoiceCommand(
      character,
      ledger,
      {
        name: refreshed ? ' ROGUE ' : 'Rogue',
        source: refreshed ? ' phb ' : 'PHB',
        startingEquipment: { defaultData: [{ A: ['dagger|PHB'], B: ['shortbow|PHB'] }] },
      },
      0,
      'B',
      buildItemLookup([dagger, shortbow]),
    )

    expect(result.characterPatch.equipment?.map((entry) => entry.name)).toEqual([
      'Dagger',
      'Shortbow',
    ])
    expect(result.provenanceUpdate.equipment.dagger).toEqual([manualTag])
    expect(result.provenanceUpdate.equipment.shortbow).toEqual([classTag])
  })
})
