// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { isAuditedSkilledFeat } from '@/lib/5etools/featSkillRules'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { parseFeats } from '@/lib/5etools/parsers/basic'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import {
  resolveCurrentOriginFeatChoicePool,
  resolveFeatChoicePool,
} from '@/lib/calculations/featChoices'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { synchronizeCreatorRaceChoices } from '@/lib/character/commands/creatorRaceChoices'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  resolveFeatChoiceCommand,
} from '@/lib/character/commands/featCommands'
import {
  buildInitialCharacter,
  getInitialEquipmentPolicy,
} from '@/lib/character/commands/originSelectionCommand'
import { createCharacterSheetViewModel } from '@/lib/pdf/characterSheetViewModel'
import { getCharacterReadiness } from '@/lib/readiness/characterReadiness'
import type { Background5e, Class5e, Feat5e, Race5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

const RACE: Race5e = { name: 'Human', source: 'XPHB' }
const CLASS_ENTITY = { name: 'Cleric', source: 'XPHB' } as unknown as Class5e
const BACKGROUND: Background5e = {
  name: 'Acolyte',
  source: 'XPHB',
  feats: [{ 'magic initiate; cleric|xphb': true }],
}

const resolveRaceChoiceOptions = () => []

test('reopens one Rewarded feat with its setup and retracts only that choice on replacement', () => {
  const background: Background5e = {
    name: 'Rewarded',
    source: 'BMT',
    feats: [{ 'lucky|phb': true }, { 'magic initiate|phb': true }, { 'skilled|phb': true }],
    entries: [
      {
        type: 'entries',
        name: "Feature: Fortune's Favor",
        data: { isFeature: true },
        entries: [
          'You gain the {@feat Lucky}, {@feat Magic Initiate}, or {@feat Skilled} feat (your choice).',
        ],
      },
    ],
  }
  const skilled = { name: 'Skilled', source: 'XPHB' }
  const oldSkilled = { ...skilled, source: 'PHB' }
  const lucky = { name: 'Lucky', source: 'XPHB' }
  const magicInitiate = { name: 'Magic Initiate', source: 'XPHB' }
  const unrelated = { name: 'Tough', source: 'XPHB' }
  const options = [skilled, lucky, magicInitiate]
  const catalog = makeGameDataFixture({
    backgrounds: [background],
    feats: [
      ...options,
      ...options.map(({ name }) => ({ name, source: 'PHB', reprintedAs: [`${name}|XPHB`] })),
    ],
  })
  const revisedBackground = filterCharacterGameData(catalog, {
    originSystem: '2024',
    allowedSources: ['BMT'],
  }).backgrounds[0]
  const build = (originSystem: '2014' | '2024') =>
    buildInitialCharacter(
      {
        initial: { name: 'Rewarded Origin Journey', originSystem },
        background: originSystem === '2024' ? revisedBackground : background,
      },
      new Map(),
      resolveRaceChoiceOptions,
    )
  const classic = build('2014')
  const classicChoice = classic.provenance.choices.find(({ domain }) => domain === 'feats')!
  expect(classicChoice.chooseCount).toBe(1)
  expect(
    resolveCurrentOriginFeatChoicePool([oldSkilled, skilled], classicChoice, classic, [background])
      .eligibleFeats,
  ).toEqual([oldSkilled])

  const draft = build('2024')
  expect(draft.provenance.feats).toEqual({})
  const choices = draft.provenance.choices.filter(({ domain }) => domain === 'feats')
  expect(choices).toHaveLength(1)
  const [choice] = choices
  expect(choice).toMatchObject({
    chooseCount: 1,
    status: 'pending',
    sourceTag: { sourceRef: 'BMT' },
  })

  expect(classicChoice.id).toBe(choice.id)
  expect(
    resolveFeatChoicePool([oldSkilled, skilled, lucky, magicInitiate, unrelated], choice.optionPool)
      .eligibleFeats,
  ).toEqual([skilled, lucky, magicInitiate])
  expect(
    resolveFeatChoicePool(
      [oldSkilled, skilled, { ...skilled, sourceIdentityConflict: true }],
      choice.optionPool,
    ).eligibleFeats,
  ).toEqual([])

  const select = (character: typeof draft, feat: Feat5e) =>
    applyCharacterCommandResult(
      character,
      resolveFeatChoiceCommand(character, character.provenance, choice.id, feat),
    )
  const selected = select(draft, skilled)
  const configured = applyCharacterCommandResult(
    selected,
    commitFeatOptionsCommand(
      selected,
      selected.provenance,
      { ...skilled, provenanceChoiceId: choice.id },
      { skills: ['acrobatics', 'athletics', 'stealth'] },
    ),
  )
  const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(configured)))
  expect(reopened.proficiencies.skills).toContain('stealth')
  expect(
    reopened.provenance.choices.find(({ id }) => id === choice.id)?.selectedRefs,
  ).toMatchObject([{ ...skilled, options: { skills: ['acrobatics', 'athletics', 'stealth'] } }])
  for (const invalid of [oldSkilled, unrelated]) {
    expect(
      resolveFeatChoiceCommand(reopened, reopened.provenance, choice.id, invalid).provenanceUpdate,
    ).toBe(reopened.provenance)
  }
  const reapplied = applyCharacterCommandResult(
    reopened,
    applyBackgroundSelectionCommand(
      reopened,
      reopened.provenance,
      background,
      [],
      new Map(),
      undefined,
      getInitialEquipmentPolicy(reopened, background, 'background', {
        rawItems: [],
        availableItems: [],
        classes: [],
        backgrounds: [background],
        itemTypes: {},
      }),
    ),
  )
  expect(reapplied.provenance.choices.find(({ id }) => id === choice.id)).toEqual(
    reopened.provenance.choices.find(({ id }) => id === choice.id),
  )
  expect(
    resolveCurrentOriginFeatChoicePool([oldSkilled, skilled], choice, reapplied, [background])
      .eligibleFeats,
  ).toEqual([])

  const pending = buildInitialCharacter(
    { initial: { name: 'No published reprints yet', originSystem: '2024' }, background },
    new Map(),
    resolveRaceChoiceOptions,
  )
  const pendingChoice = pending.provenance.choices.find(({ id }) => id === choice.id)!
  const restoredPool = resolveCurrentOriginFeatChoicePool([skilled], pendingChoice, pending, [
    revisedBackground,
  ])
  expect(restoredPool.eligibleFeats).toEqual([skilled])
  const afterRestore = resolveFeatChoiceCommand(
    pending,
    pending.provenance,
    choice.id,
    skilled,
    restoredPool.exactOptionPool,
  )
  expect(afterRestore.provenanceUpdate.choices.find(({ id }) => id === choice.id)).toMatchObject({
    optionPool: choice.optionPool,
    selectedRefs: [skilled],
  })

  const currentFeat = parseFeats(
    JSON.parse(readFileSync('resources/srd/data/feats.json', 'utf8')),
  ).find(({ name, source }) => name === skilled.name && source === skilled.source)!
  const [malformed] = parseFeats({
    feat: [{ ...currentFeat, entries: { 0: currentFeat.entries?.[0], length: 1 } }],
  })
  expect(isAuditedSkilledFeat(malformed)).toBe(false)
  const withoutBackground = { featsByKey: { 'Skilled|XPHB': currentFeat } }
  const restored = { ...withoutBackground, backgroundsByKey: { 'Rewarded|BMT': revisedBackground } }
  const withoutSavedPool = { ...choice, optionPool: [] }
  expect(
    resolveCurrentOriginFeatChoicePool([currentFeat, unrelated], withoutSavedPool, reopened, [
      revisedBackground,
    ]).eligibleFeats,
  ).toEqual([currentFeat])
  const duplicate = {
    ...reopened,
    provenance: { ...reopened.provenance, choices: [choice, choice] },
  }
  expect(
    resolveCurrentOriginFeatChoicePool([currentFeat], choice, duplicate, [revisedBackground])
      .eligibleFeats,
  ).toEqual([])
  const colonOwner: Background5e = {
    ...background,
    name: 'Past:feats:named: Echo',
    feats: [{ anyFromCategory: { category: ['DG'] } }],
  }
  const withCategory = buildInitialCharacter(
    { initial: { originSystem: '2024' }, background: colonOwner },
    new Map(),
    resolveRaceChoiceOptions,
  )
  const categoryChoice = withCategory.provenance.choices.find(({ domain }) => domain === 'feats')!
  const categoryFeat = { name: 'Example Dark Gift', source: 'RHW', category: 'DG' }
  expect(
    resolveCurrentOriginFeatChoicePool([categoryFeat], categoryChoice, withCategory, [colonOwner])
      .eligibleFeats,
  ).toEqual([categoryFeat])
  for (const invalidSlot of [
    { ...choice, id: choice.id.replace(/0$/, '9') },
    { ...choice, chooseCount: 2 },
  ]) {
    expect(
      resolveCurrentOriginFeatChoicePool([currentFeat], invalidSlot, reopened, [revisedBackground])
        .eligibleFeats,
    ).toEqual([])
    const invalidProvenance = { ...reopened.provenance, choices: [invalidSlot] }
    expect(
      resolveFeatChoiceCommand(reopened, invalidProvenance, invalidSlot.id, skilled)
        .provenanceUpdate,
    ).toBe(invalidProvenance)
  }
  const loss = createCharacterCalculationContext(reopened, withoutBackground, restored)
  const readiness = { includeBuildChoices: true, featsByKey: withoutBackground.featsByKey }
  const review = getCharacterReadiness(reopened, { ...readiness, calculation: loss })
  expect(review.blockingIssues.map(({ id }) => id)).toContain(`choice:${choice.id}`)
  expect(review.buildChoices?.some(({ label }) => label === 'Skilled Options')).toBe(false)
  const refresh = getCharacterReadiness(reopened, {
    ...readiness,
    calculation: createCharacterCalculationContext(reopened, restored),
  })
  expect(refresh.buildChoices?.find(({ label }) => label === 'Skilled Options')).toMatchObject({
    status: 'complete',
  })
  expect(
    resolveCurrentOriginFeatChoicePool([currentFeat, lucky], choice, reopened, []).eligibleFeats,
  ).toEqual([])
  expect(
    resolveCurrentOriginFeatChoicePool([currentFeat, lucky], choice, reopened, [revisedBackground])
      .eligibleFeats,
  ).toEqual([currentFeat, lucky])
  expect(createCharacterSheetViewModel(reopened, restored, withoutBackground).feats).toMatchObject([
    { ...skilled, description: '' },
  ])
  expect(createCharacterSheetViewModel(reopened, restored, restored).feats).toMatchObject([
    { ...skilled, description: currentFeat.entries?.[0] },
  ])

  const replaced = select(reopened, lucky)
  expect(replaced.provenance.choices.find(({ id }) => id === choice.id)?.selectedRefs).toEqual([
    lucky,
  ])
  expect(Object.keys(replaced.provenance.feats)).toEqual(['lucky'])
  expect(replaced.proficiencies.skills).not.toContain('stealth')
})

describe('buildInitialCharacter', () => {
  test('validates a new racial Skilled selection against choices already made elsewhere', () => {
    const race: Race5e = { name: 'Human', source: 'PHB', feats: [{ any: 1 }] }
    const initial = { name: 'Creator draft', originSystem: '2014' as const }
    const before = buildInitialCharacter({ initial, race }, new Map(), resolveRaceChoiceOptions)
    const complete = buildInitialCharacter(
      {
        initial,
        race,
        raceDraft: before,
        background: { name: 'Acolyte', source: 'PHB', skillProficiencies: [{ perception: true }] },
      },
      new Map(),
      resolveRaceChoiceOptions,
    )
    const choice = before.provenance.choices.find(({ domain }) => domain === 'feats')!
    const feats = JSON.parse(
      readFileSync('tests/fixtures/skilledFeatSources.json', 'utf8'),
    ) as Feat5e[]
    const skilled = feats.find(({ name, source }) => name === 'Skilled' && source === 'PHB')!
    const pick = applyCharacterCommandResult(
      before,
      resolveFeatChoiceCommand(before, before.provenance, choice.id, skilled),
    )
    const prepare = (skill: string) => {
      const edited = applyCharacterCommandResult(
        pick,
        commitFeatOptionsCommand(
          pick,
          pick.provenance,
          { ...skilled, provenanceChoiceId: choice.id },
          { skills: [skill] },
        ),
      )
      return synchronizeCreatorRaceChoices(
        complete,
        edited,
        before,
        { parentRace: race, subraceData: undefined, mergedRace: race, subraceIsNested: false },
        {
          feats,
          spells: [],
          lookups: {},
          languageRules: { backgrounds: [], languages: [], races: [race] },
          toolPools: {
            tool: [],
            "artisan's tools": [],
            'musical instrument': [],
            'gaming set': [],
          },
          effectiveCharacter: (character) => character,
        },
      )
    }
    expect(() => prepare('perception')).toThrow(/options conflict/)
    expect(complete.proficiencies.skills).toEqual(['perception'])
    expect(prepare('insight').proficiencies.skills).toEqual(['perception', 'insight'])
  })

  test('applying race, class, and background together does not throw', () => {
    expect(() =>
      buildInitialCharacter(
        {
          initial: { originSystem: '2024' },
          race: RACE,
          classEntity: CLASS_ENTITY,
          background: BACKGROUND,
        },
        new Map(),
        resolveRaceChoiceOptions,
      ),
    ).not.toThrow()
  })

  test('grants the background origin feat and the origin language baseline', () => {
    const character = buildInitialCharacter(
      {
        initial: { originSystem: '2024' },
        race: RACE,
        classEntity: CLASS_ENTITY,
        background: BACKGROUND,
      },
      new Map(),
      resolveRaceChoiceOptions,
    )

    expect(character.provenance?.feats['magic initiate']).toBeDefined()
    expect(character.provenance?.proficiencies.languages.common).toBeDefined()
    expect(
      character.provenance?.choices.filter(
        (choice) => choice.domain === 'languages' && choice.sourceTag.sourceType === 'manual',
      ),
    ).toHaveLength(1)
  })

  test('starts a new character at full health', () => {
    const fighter = {
      name: 'Fighter',
      source: 'PHB',
      hd: { faces: 10, number: 1 },
    } as Class5e
    const character = buildInitialCharacter(
      {
        initial: {
          abilityScores: {
            strength: 10,
            dexterity: 10,
            constitution: 14,
            intelligence: 10,
            wisdom: 10,
            charisma: 10,
          },
        },
        classEntity: fighter,
      },
      new Map(),
      resolveRaceChoiceOptions,
    )

    expect(character.hitPoints.current).toBe(12)
    expect(character.hitPointsInitialized).toBe(true)
  })

  test('includes an origin Constitution bonus in starting health', () => {
    const dwarf = {
      name: 'Dwarf',
      source: 'PHB',
      ability: [{ con: 2 }],
    } as Race5e
    const fighter = {
      name: 'Fighter',
      source: 'PHB',
      hd: { faces: 10, number: 1 },
    } as Class5e
    const character = buildInitialCharacter(
      {
        initial: {
          abilityScores: {
            strength: 10,
            dexterity: 10,
            constitution: 14,
            intelligence: 10,
            wisdom: 10,
            charisma: 10,
          },
        },
        race: dwarf,
        classEntity: fighter,
      },
      new Map(),
      resolveRaceChoiceOptions,
    )

    expect(character.hitPoints.current).toBe(13)
  })

  test('preserves the Variant Human feat and resolves wizard racial ability choices', () => {
    const human = {
      name: 'Human',
      source: 'PHB',
    } as Race5e
    const variant = {
      name: 'Variant',
      source: 'PHB',
      ability: [
        {
          choose: {
            from: ['str', 'dex', 'con', 'int', 'wis', 'cha'],
            count: 2,
          },
        },
      ],
      feats: [{ any: 1 }],
    } as Race5e

    const character = buildInitialCharacter(
      {
        initial: { originSystem: '2014' },
        race: human,
        subrace: variant,
        raceAsiChoices: [['strength', 'dexterity']],
      },
      new Map(),
      resolveRaceChoiceOptions,
    )

    expect(character.raceAsiChoices).toEqual([['strength', 'dexterity']])
    expect(
      character.provenance?.choices.find((choice) => choice.domain === 'abilityBonuses'),
    ).toMatchObject({
      selected: ['strength', 'dexterity'],
      status: 'resolved',
    })
    expect(character.provenance?.choices.find((choice) => choice.domain === 'feats')).toMatchObject(
      {
        sourceTag: { sourceType: 'subrace', sourceName: 'Variant', sourceRef: 'PHB' },
        chooseCount: 1,
        status: 'pending',
      },
    )

    const calculation = createCharacterCalculationContext(character, {
      racesByKey: { 'Human|PHB': { ...human, subraces: [variant] } },
    })
    const issueIds = getCharacterReadiness(character, { calculation }).blockingIssues.map(
      (issue) => issue.id,
    )
    expect(issueIds).not.toContain('race:ability-choice:0')
    expect(issueIds).not.toContain('choice:subrace:variant|phb:abilityBonuses:choose:0')
    expect(issueIds).toContain('choice:subrace:variant:feats:any:0')
  })
})

test('Finish commits native grants at its final class level and strictly reopens without a later read repair', () => {
  const race: Race5e = {
    name: 'Tiefling',
    source: 'PHB',
    additionalSpells: [
      {
        ability: 'cha',
        known: { 1: ['thaumaturgy#c'] },
        innate: { 3: { daily: { 1: ['hellish rebuke#2'] } }, 5: { daily: { 1: ['darkness'] } } },
      },
    ],
  }
  const character = buildInitialCharacter(
    {
      initial: {
        name: 'Finished native caster',
        originSystem: '2014',
        classProgression: [{ name: 'Fighter', source: 'PHB', levels: 5 }],
      },
      race,
      classEntity: { name: 'Wizard', source: 'PHB', hd: { faces: 6, number: 1 } } as Class5e,
    },
    new Map(),
    () => [],
  )
  expect(character.classProgression).toEqual([
    { name: 'Wizard', source: 'PHB', levels: 5, subclass: undefined, subclassSource: undefined },
  ])
  const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(character)))
  expect(reopened.spells.spellProfiles.find((profile) => profile.type === 'racial')).toMatchObject({
    raceName: 'Tiefling',
    castingAbility: 'cha',
    cantrips: ['thaumaturgy|PHB'],
    spellsKnown: ['hellish rebuke|PHB', 'darkness|PHB'],
    racial: {
      fixed: [
        { reference: 'thaumaturgy|PHB', isCantrip: true },
        { reference: 'hellish rebuke|PHB', isCantrip: false, dailyUses: 1 },
        { reference: 'darkness|PHB', isCantrip: false, dailyUses: 1 },
      ],
    },
  })
  for (const target of ['thaumaturgy', 'hellish rebuke', 'darkness'])
    expect(reopened.provenance.spells[target]).toContainEqual(
      expect.objectContaining({
        sourceType: 'race',
        sourceName: 'Tiefling',
        sourceRef: 'PHB',
        grantType: 'fixed',
        grantSource: 'PHB',
      }),
    )
})
