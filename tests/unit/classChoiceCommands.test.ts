import { describe, expect, test } from 'vitest'
import {
  buildClassChoiceFeatureCatalogs,
  getClassChoiceCandidates,
} from '@/lib/character/classChoiceOptions'
import {
  applyClassChoiceSelectionCommand,
  applyClassChoiceSelectionWithGrantsCommand,
  reconcileClassChoiceSelections,
} from '@/lib/character/commands/classChoiceCommands'
import { reconcileOptionalClassFeatureChoicesCommand } from '@/lib/character/commands/classChoiceVariantCommands'
import { applyClassProgressionUpdate, selectSubclass } from '@/lib/character/commands/classCommands'
import {
  commitFeatOptionsCommand,
  resolveProficiencyChoiceCommand,
} from '@/lib/character/commands/featCommands'
import { emptyProvenance } from '@/lib/character/createCharacter'
import { applyClassGrants } from '@/lib/provenance/applyClassGrants'
import { makeSourceTag } from '@/lib/provenance/sourceLabels'
import type { Class5e } from '@/types/5etools'
import type { NormalizedCharacterChoice } from '@/types/classRules'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'
import {
  authorManagedClassSpellFixture,
  makeManagedClassSpellFixtures,
} from '../fixtures/managedClassSpellFixtures'
import { optionalClassSources } from '../fixtures/optionalClassFeatureFixtures'
import { makeOptionalClassSectionData } from '../fixtures/optionalClassSectionFixtures'

function choice(overrides: Partial<NormalizedCharacterChoice> = {}): NormalizedCharacterChoice {
  return {
    id: 'class:sorcerer|xphb|choice:metamagic|2',
    label: 'Metamagic',
    kind: 'optional-feature',
    owner: { type: 'class', name: 'Sorcerer', source: 'XPHB', featureName: 'Metamagic' },
    level: 2,
    minimumSelections: 6,
    maximumSelections: 6,
    selectionCountByLevel: [0, 2, 2, 2, 2, 2, 2, 2, 2, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 6],
    options: [],
    optionFilter: { entityType: 'optionalFeature', featureTypes: ['MM'] },
    repeatable: false,
    replacement: { cadence: 'class-level', maximumPerEvent: 1 },
    source: { kind: 'optional-feature-progression', field: 'optionalfeatureProgression[0]' },
    ...overrides,
  }
}

// Count/history subjects supply a current declared pool; import authority is covered by native journeys.
function optionalAuthority(pool: NormalizedCharacterChoice, names: readonly string[]) {
  const cls = makeClassFixture({
    name: pool.owner.name,
    source: pool.owner.source,
    classFeatures: [],
    classFeatureRefs: [],
    optionalfeatureProgression: [
      { name: pool.label, featureType: ['MM'], progression: [...pool.selectionCountByLevel] },
    ],
    normalizedRules: {
      resources: [],
      asiLevels: [],
      ritualCasting: false,
      choices: [pool],
      choiceDiagnostics: [],
    },
  })
  const data = makeGameDataFixture({
    classes: [cls],
    classFeatures: [],
    sources: [{ abbreviation: pool.owner.source, name: pool.owner.name, group: 'supplement' }],
    optionalfeatures: names.map((name) => ({
      name,
      source: pool.owner.source,
      featureType: ['MM'],
      entries: [`${name} rules.`],
    })),
  })
  return { classes: [cls], catalogs: buildClassChoiceFeatureCatalogs(data) }
}

const metamagicAuthority = () =>
  optionalAuthority(choice(), [
    'Careful Spell',
    'Quickened Spell',
    'Subtle Spell',
    'Twinned Spell',
    'A',
    'B',
    'C',
    'D',
  ])

describe('class choice commands', () => {
  test.each([
    false,
    true,
  ])('configured class feat clear/replace retracts skill and expertise arrays with its ledger, replacement=%s', (replace) => {
    const featChoice = choice({
      id: 'class:ranger|xphb|choice:epic-boon|19',
      label: 'Epic Boon',
      kind: 'feat',
      owner: { type: 'class', name: 'Ranger', source: 'XPHB' },
      level: 19,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: Array.from({ length: 20 }, (_, index) => (index >= 18 ? 1 : 0)),
      optionFilter: { entityType: 'feat', categories: ['EB'] },
    })
    let character = makeCharacterFixture({
      classProgression: [{ name: 'Ranger', source: 'XPHB', levels: 19 }],
      proficiencies: {
        armor: [],
        weapons: [],
        tools: [],
        skills: [],
        savingThrows: [],
        expertise: [],
        languages: [],
      },
    })
    const ranger = (optionalClassSources.class as unknown as Class5e[]).find(
      (row) => row.name === 'Ranger' && row.source === 'XPHB',
    )!
    character.provenance = applyClassGrants(ranger, undefined, character.provenance)
    const skill = resolveProficiencyChoiceCommand(
      character,
      character.provenance,
      'skills',
      'nature',
      true,
      undefined,
      buildClassChoiceFeatureCatalogs(makeGameDataFixture({ classes: [ranger] })),
    )
    character = { ...character, ...skill.characterPatch, provenance: skill.provenanceUpdate }
    const selected = applyClassChoiceSelectionWithGrantsCommand(
      character,
      character.provenance!,
      featChoice,
      [{ entityType: 'feat', name: 'Boon of Skill', source: 'XPHB' }],
    )
    character = { ...character, ...selected.characterPatch, provenance: selected.provenanceUpdate }
    const configured = commitFeatOptionsCommand(
      character,
      character.provenance!,
      { name: 'Boon of Skill', source: 'XPHB', classFeatChoiceId: featChoice.id },
      { expertiseSkill: 'Nature' },
    )
    character = {
      ...character,
      ...configured.characterPatch,
      provenance: configured.provenanceUpdate,
    }
    expect(character.proficiencies.skills).toEqual(['nature'])
    expect(character.proficiencies.expertise).toEqual(['nature'])
    const independentSkill = character.provenance.proficiencies.skills.nature
    const cleared = applyClassChoiceSelectionWithGrantsCommand(
      character,
      character.provenance!,
      featChoice,
      replace ? [{ entityType: 'feat', name: 'Boon of Fate', source: 'XPHB' }] : [],
    )
    expect(cleared.characterPatch.proficiencies!.skills).toEqual(['nature'])
    expect(cleared.characterPatch.proficiencies!.expertise).toEqual([])
    expect(cleared.provenanceUpdate.proficiencies.skills.nature).toEqual(independentSkill)
    expect(cleared.provenanceUpdate.proficiencies.expertise?.nature).toBeUndefined()
    expect(
      cleared.characterPatch.classFeatChoices?.flatMap((row) => row.feats.map((feat) => feat.name)),
    ).toEqual(replace ? ['Boon of Fate'] : [])
  })

  test('persists source-qualified selections with deterministic acquisition levels', () => {
    const character = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['XPHB'],
      classProgression: [{ name: 'Sorcerer', source: 'XPHB', levels: 10 }],
    })
    const patch = applyClassChoiceSelectionCommand(
      character,
      choice(),
      [
        { entityType: 'optionalFeature', name: 'Careful Spell', source: 'XPHB' },
        { entityType: 'optionalFeature', name: 'Quickened Spell', source: 'XPHB' },
        { entityType: 'optionalFeature', name: 'Subtle Spell', source: 'XPHB' },
        { entityType: 'optionalFeature', name: 'Twinned Spell', source: 'XPHB' },
      ],
      metamagicAuthority(),
    )

    expect(patch.classChoiceSelections?.[0]).toMatchObject({
      choiceId: 'class:sorcerer|xphb|choice:metamagic|2',
      className: 'Sorcerer',
      classSource: 'XPHB',
      selected: [
        { name: 'Careful Spell', source: 'XPHB', slotLevel: 2 },
        { name: 'Quickened Spell', source: 'XPHB', slotLevel: 2 },
        { name: 'Subtle Spell', source: 'XPHB', slotLevel: 10 },
        { name: 'Twinned Spell', source: 'XPHB', slotLevel: 10 },
      ],
    })
  })

  test('preserves Warlock invocation acquisition levels when later choices are catalog-sorted', () => {
    const { data, catalogs } = makeOptionalClassSectionData()
    const cls = data.classes.find((row) => row.name === 'Warlock' && row.source === 'PHB')!
    const invocations = getClassChoiceCandidates(cls, undefined, catalogs).find(
      (row) => row.id === 'class:warlock|phb|choice:eldritch-invocations|2',
    )!
    expect(invocations.selectionCountByLevel).toEqual([
      0, 2, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 8,
    ])
    const fixture = makeManagedClassSpellFixtures()
    const authority = {
      classes: data.classes,
      catalogs: { ...catalogs, classCastingSources: fixture.data.classCastingSources },
      spellContext: fixture.context,
    }
    const initial = makeCharacterFixture({
      classProgression: [{ name: 'Warlock', source: 'PHB', levels: 2 }],
    })
    const levelTwo = authorManagedClassSpellFixture(initial, fixture, [
      {
        owner: initial.classProgression[0],
        domain: 'class-cantrip',
        gain: 1,
        targets: [{ name: 'Eldritch Blast', source: 'PHB' }],
      },
    ])
    expect(() =>
      applyClassChoiceSelectionCommand(levelTwo, invocations, [
        { entityType: 'optionalFeature', name: "Devil's Sight", source: 'PHB' },
      ]),
    ).toThrow(/current source/i)
    const earlySelections = applyClassChoiceSelectionCommand(
      levelTwo,
      invocations,
      [
        { entityType: 'optionalFeature', name: "Devil's Sight", source: 'PHB' },
        { entityType: 'optionalFeature', name: 'Repelling Blast', source: 'PHB' },
      ],
      authority,
    ).classChoiceSelections
    const levelFive = makeCharacterFixture({
      ...levelTwo,
      classProgression: [{ name: 'Warlock', source: 'PHB', levels: 5 }],
      classChoiceSelections: earlySelections,
    })

    const laterSelections = applyClassChoiceSelectionCommand(
      levelFive,
      invocations,
      [
        { entityType: 'optionalFeature', name: 'Agonizing Blast', source: 'PHB' },
        { entityType: 'optionalFeature', name: "Devil's Sight", source: 'PHB' },
        { entityType: 'optionalFeature', name: 'Repelling Blast', source: 'PHB' },
      ],
      authority,
    ).classChoiceSelections

    expect(laterSelections?.[0]?.selected).toEqual([
      expect.objectContaining({ name: 'Agonizing Blast', slotLevel: 5 }),
      expect.objectContaining({ name: "Devil's Sight", slotLevel: 2 }),
      expect.objectContaining({ name: 'Repelling Blast', slotLevel: 2 }),
    ])
    expect(
      reconcileClassChoiceSelections(laterSelections, [
        { name: 'Warlock', source: 'PHB', levels: 2 },
      ])[0]?.selected.map((option) => option.name),
    ).toEqual(["Devil's Sight", 'Repelling Blast'])
  })

  test('allows incomplete drafts but rejects excess and duplicate selections', () => {
    const character = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['XPHB'],
      classProgression: [{ name: 'Sorcerer', source: 'XPHB', levels: 2 }],
    })
    expect(
      applyClassChoiceSelectionCommand(
        character,
        choice(),
        [{ entityType: 'optionalFeature', name: 'Careful Spell', source: 'XPHB' }],
        metamagicAuthority(),
      ).classChoiceSelections?.[0]?.selected,
    ).toHaveLength(1)
    expect(() =>
      applyClassChoiceSelectionCommand(
        character,
        choice(),
        [
          { entityType: 'optionalFeature', name: 'A', source: 'XPHB' },
          { entityType: 'optionalFeature', name: 'B', source: 'XPHB' },
          { entityType: 'optionalFeature', name: 'C', source: 'XPHB' },
        ],
        metamagicAuthority(),
      ),
    ).toThrow(/allows 2 selections/i)
    expect(() =>
      applyClassChoiceSelectionCommand(
        character,
        choice(),
        [
          { entityType: 'optionalFeature', name: 'A', source: 'XPHB' },
          { entityType: 'optionalFeature', name: 'A', source: 'XPHB' },
        ],
        metamagicAuthority(),
      ),
    ).toThrow(/duplicate/i)
  })

  test('validates explicit option references including source identity', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Cleric', source: 'XPHB', levels: 1 }],
    })
    const divineOrder = choice({
      id: 'class:cleric|xphb|choice:divine-order|1',
      label: 'Divine Order',
      kind: 'class-feature',
      owner: { type: 'class', name: 'Cleric', source: 'XPHB' },
      level: 1,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: Array(20).fill(1),
      options: [
        { entityType: 'classFeature', name: 'Protector', source: 'XPHB' },
        { entityType: 'classFeature', name: 'Thaumaturge', source: 'XPHB' },
      ],
      optionFilter: undefined,
    })

    expect(() =>
      applyClassChoiceSelectionCommand(character, divineOrder, [
        { entityType: 'classFeature', name: 'Protector', source: 'HB' },
      ]),
    ).toThrow(/not available/i)
    expect(() =>
      applyClassChoiceSelectionCommand(
        character,
        {
          ...divineOrder,
          optionFilter: { entityType: 'classFeature' },
        },
        [{ entityType: 'classFeature', name: 'Filtered Order', source: 'HB' }],
      ),
    ).not.toThrow()
  })

  test('allows a previously saved explicit option to be retained after it leaves the catalog', () => {
    const divineOrder = choice({
      id: 'class:cleric|xphb|choice:divine-order|1',
      label: 'Divine Order',
      kind: 'class-feature',
      owner: { type: 'class', name: 'Cleric', source: 'XPHB' },
      level: 1,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: Array(20).fill(1),
      options: [{ entityType: 'classFeature', name: 'Protector', source: 'XPHB' }],
      optionFilter: undefined,
    })
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Cleric', source: 'XPHB', levels: 1 }],
      classChoiceSelections: [
        {
          choiceId: divineOrder.id,
          label: divineOrder.label,
          kind: divineOrder.kind,
          className: 'Cleric',
          classSource: 'XPHB',
          classLevel: 1,
          selected: [
            {
              entityType: 'classFeature',
              name: 'Archived Order',
              source: 'OLD',
              slotLevel: 1,
            },
          ],
        },
      ],
    })

    expect(
      applyClassChoiceSelectionCommand(character, divineOrder, [
        { entityType: 'classFeature', name: 'Archived Order', source: 'OLD' },
      ]).classChoiceSelections?.[0]?.selected,
    ).toEqual([expect.objectContaining({ name: 'Archived Order', source: 'OLD', slotLevel: 1 })])
  })

  test('materializes feature selections with exact class-choice ownership', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Test Class', source: 'TEST', levels: 1 }],
      features: [],
    })
    const trainingPath = choice({
      id: 'class:test-class|test|choice:training-path|1',
      label: 'Training Path',
      kind: 'class-feature',
      owner: { type: 'class', name: 'Test Class', source: 'TEST' },
      level: 1,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: Array(20).fill(1),
      options: [
        { entityType: 'classFeature', name: 'Guard Training', source: 'TEST' },
        { entityType: 'classFeature', name: 'Scholar Training', source: 'TEST' },
      ],
      optionFilter: undefined,
    })

    const first = applyClassChoiceSelectionWithGrantsCommand(
      character,
      emptyProvenance(),
      trainingPath,
      [{ entityType: 'classFeature', name: 'Guard Training', source: 'TEST' }],
    )
    expect(first.characterPatch.features).toEqual([
      expect.objectContaining({ name: 'Guard Training', source: 'TEST', level: 1 }),
    ])
    expect(first.provenanceUpdate.features['guard training']).toEqual([
      expect.objectContaining({
        sourceType: 'class',
        sourceName: 'Test Class',
        sourceRef: 'TEST',
        grantType: 'choice',
        grantVariant: trainingPath.id,
      }),
    ])

    const appliedCharacter = makeCharacterFixture({
      ...character,
      ...first.characterPatch,
      provenance: first.provenanceUpdate,
    })
    const replacement = applyClassChoiceSelectionWithGrantsCommand(
      appliedCharacter,
      first.provenanceUpdate,
      trainingPath,
      [{ entityType: 'classFeature', name: 'Scholar Training', source: 'TEST' }],
    )
    expect(replacement.characterPatch.features?.map((feature) => feature.name)).toEqual([
      'Scholar Training',
    ])
    expect(replacement.provenanceUpdate.features['guard training']).toBeUndefined()
    expect(replacement.provenanceUpdate.features['scholar training']).toHaveLength(1)
  })

  test.each([
    false,
    true,
  ])('unknown alternatives remain dormant while declared standard/independent routes survive toggles and source restoration (class spelling refresh %s)', (refreshed) => {
    const originalFeature = choice({
      id: 'original-feature',
      label: 'Original Training',
      kind: 'class-feature',
      owner: {
        type: 'class',
        name: 'Test Class',
        source: 'TEST',
        featureName: 'Original Training',
      },
      options: [{ entityType: 'classFeature', name: 'Guard Training', source: 'TEST' }],
      optionFilter: undefined,
    })
    const variantFeature = choice({
      id: 'variant-feature',
      label: 'Replacement Training',
      kind: 'class-feature',
      owner: {
        type: 'class',
        name: 'Test Class',
        source: 'TEST',
        featureName: 'Replacement Training',
      },
      options: [{ entityType: 'classFeature', name: 'Scholar Training', source: 'TEST' }],
      optionFilter: undefined,
      featureVariant: { replacesFeatureName: 'Original Training' },
    })
    const originalFeat = choice({
      id: 'original-feat',
      label: 'Original Talent',
      kind: 'feat',
      owner: {
        type: 'class',
        name: 'Test Class',
        source: 'TEST',
        featureName: 'Original Talent',
      },
      options: [{ entityType: 'feat', name: 'Alert', source: 'PHB' }],
      optionFilter: undefined,
    })
    const variantFeat = choice({
      id: 'variant-feat',
      label: 'Replacement Talent',
      kind: 'feat',
      owner: {
        type: 'class',
        name: 'Test Class',
        source: 'TEST',
        featureName: 'Replacement Talent',
      },
      options: [{ entityType: 'feat', name: 'Lucky', source: 'PHB' }],
      optionFilter: undefined,
      featureVariant: { replacesFeatureName: 'Original Talent' },
    })
    const unrelatedFeature = choice({
      id: 'unrelated-feature',
      label: 'Unrelated Training',
      kind: 'class-feature',
      owner: {
        type: 'class',
        name: 'Test Class',
        source: 'TEST',
        featureName: 'Unrelated Training',
      },
      options: [{ entityType: 'classFeature', name: 'Field Training', source: 'OTHER' }],
      optionFilter: undefined,
    })
    const classData = {
      name: refreshed ? ' TEST CLASS ' : 'Test Class',
      source: refreshed ? ' test ' : 'TEST',
      hd: { faces: 8 },
      normalizedRules: {
        resources: [],
        asiLevels: [],
        ritualCasting: false,
        choices: [originalFeature, variantFeature, originalFeat, variantFeat, unrelatedFeature],
        choiceDiagnostics: [],
      },
    } as Class5e
    let current = makeCharacterFixture({
      classProgression: [{ name: 'Test Class', source: 'TEST', levels: 2 }],
      features: [],
      feats: [],
    })
    for (const [featureChoice, selected] of [
      [originalFeature, originalFeature.options],
      [originalFeat, originalFeat.options],
      [unrelatedFeature, unrelatedFeature.options],
    ] as const) {
      const applied = applyClassChoiceSelectionWithGrantsCommand(
        current,
        current.provenance,
        featureChoice,
        selected,
      )
      current = { ...current, ...applied.characterPatch, provenance: applied.provenanceUpdate }
    }
    for (const unsupported of [variantFeature, variantFeat]) {
      const before = JSON.stringify(current)
      expect(() =>
        applyClassChoiceSelectionWithGrantsCommand(
          current,
          current.provenance,
          unsupported,
          unsupported.options,
        ),
      ).toThrow(/not active/)
      expect(JSON.stringify(current)).toBe(before)
      current.classChoiceSelections = [
        ...(current.classChoiceSelections ?? []),
        {
          choiceId: unsupported.id,
          label: unsupported.label,
          kind: unsupported.kind,
          className: 'Test Class',
          classSource: 'TEST',
          classLevel: 2,
          inactive: false,
          selected: unsupported.options.map((option) => ({ ...option, slotLevel: 2 })),
        },
      ]
    }
    const alertIntent = current.classFeatChoices
    const alertTag = current.provenance.feats.alert

    const enabled = reconcileOptionalClassFeatureChoicesCommand(
      current,
      current.provenance,
      { availableClasses: [classData], allClasses: [classData] },
      true,
    )
    const enabledCharacter = {
      ...current,
      ...enabled.characterPatch,
      provenance: enabled.provenanceUpdate,
    }

    expect(enabledCharacter.features.map((feature) => feature.name)).toEqual([
      'Guard Training',
      'Field Training',
    ])
    expect(
      enabledCharacter.classFeatChoices?.flatMap((entry) => entry.feats.map((feat) => feat.name)),
    ).toEqual(['Alert'])
    expect(
      enabledCharacter.classChoiceSelections?.find(
        (selection) => selection.choiceId === originalFeature.id,
      )?.inactive,
    ).toBeUndefined()
    expect(
      enabledCharacter.classChoiceSelections?.find(
        (selection) => selection.choiceId === variantFeature.id,
      )?.inactive,
    ).toBe(true)
    expect(enabled.provenanceUpdate.features['scholar training']).toBeUndefined()
    expect(enabled.provenanceUpdate.feats.lucky).toBeUndefined()
    expect(enabledCharacter.classFeatChoices).toEqual(alertIntent)
    expect(enabled.provenanceUpdate.feats.alert).toEqual(alertTag)
    expect(enabled.provenanceUpdate.features['field training']).toHaveLength(1)

    const sourceFilteredClassData = {
      ...classData,
      normalizedRules: {
        ...classData.normalizedRules,
        choices: [originalFeature, originalFeat],
      },
    } as Class5e
    const disabled = reconcileOptionalClassFeatureChoicesCommand(
      enabledCharacter,
      enabledCharacter.provenance,
      { availableClasses: [sourceFilteredClassData], allClasses: [classData] },
      false,
    )
    const disabledCharacter = {
      ...enabledCharacter,
      ...disabled.characterPatch,
      provenance: disabled.provenanceUpdate,
    }

    expect(disabledCharacter.features.map((feature) => feature.name)).toEqual(['Guard Training'])
    expect(
      disabledCharacter.classFeatChoices?.flatMap((entry) => entry.feats.map((feat) => feat.name)),
    ).toEqual(['Alert'])
    expect(
      disabledCharacter.classChoiceSelections?.find(
        (selection) => selection.choiceId === originalFeature.id,
      )?.inactive,
    ).toBeUndefined()
    expect(
      disabledCharacter.classChoiceSelections?.find(
        (selection) => selection.choiceId === variantFeature.id,
      )?.inactive,
    ).toBe(true)
    expect(disabled.provenanceUpdate.features['scholar training']).toBeUndefined()
    expect(disabled.provenanceUpdate.feats.lucky).toBeUndefined()
    expect(
      disabledCharacter.classChoiceSelections?.find(
        (selection) => selection.choiceId === unrelatedFeature.id,
      )?.inactive,
    ).toBe(true)
    expect(disabled.provenanceUpdate.features['field training']).toBeUndefined()
    expect(
      disabledCharacter.classChoiceSelections?.find((row) => row.choiceId === unrelatedFeature.id)
        ?.selected,
    ).toEqual(
      current.classChoiceSelections?.find((row) => row.choiceId === unrelatedFeature.id)?.selected,
    )
    expect(disabledCharacter.classFeatChoices).toEqual(alertIntent)
    expect(disabled.provenanceUpdate.feats.alert).toEqual(alertTag)
    const independentTag = makeSourceTag('manual', 'Independent Field Training', 'choice')
    const independent = {
      ...disabledCharacter,
      features: [
        ...disabledCharacter.features,
        {
          id: 'manual:field-training',
          name: 'Field Training',
          source: 'OTHER',
          description: 'Independent provider',
        },
      ],
      provenance: {
        ...disabledCharacter.provenance,
        features: { ...disabledCharacter.provenance.features, 'field training': [independentTag] },
      },
    }
    const independentResult = reconcileOptionalClassFeatureChoicesCommand(
      independent,
      independent.provenance,
      { availableClasses: [sourceFilteredClassData], allClasses: [classData] },
      true,
    )
    expect(
      independentResult.characterPatch.features?.find((row) => row.id === 'manual:field-training'),
    ).toMatchObject({ name: 'Field Training' })
    expect(independentResult.provenanceUpdate.features['field training']).toEqual([independentTag])

    const enabledWithoutVariant = reconcileOptionalClassFeatureChoicesCommand(
      disabledCharacter,
      disabledCharacter.provenance,
      { availableClasses: [sourceFilteredClassData], allClasses: [classData] },
      true,
    )
    const enabledWithoutVariantCharacter = {
      ...disabledCharacter,
      ...enabledWithoutVariant.characterPatch,
      provenance: enabledWithoutVariant.provenanceUpdate,
    }

    expect(enabledWithoutVariantCharacter.features.map((feature) => feature.name)).toEqual([
      'Guard Training',
    ])
    expect(
      enabledWithoutVariantCharacter.classChoiceSelections?.find(
        (selection) => selection.choiceId === variantFeature.id,
      )?.inactive,
    ).toBe(true)
    expect(enabledWithoutVariant.provenanceUpdate.features['scholar training']).toBeUndefined()

    const restored = reconcileOptionalClassFeatureChoicesCommand(
      enabledWithoutVariantCharacter,
      enabledWithoutVariantCharacter.provenance,
      { availableClasses: [classData], allClasses: [classData] },
      true,
    )
    const restoredCharacter = {
      ...enabledWithoutVariantCharacter,
      ...restored.characterPatch,
      provenance: restored.provenanceUpdate,
    }

    expect(restoredCharacter.features.map((feature) => feature.name)).toEqual([
      'Guard Training',
      'Field Training',
    ])
    expect(
      restoredCharacter.classChoiceSelections?.find(
        (selection) => selection.choiceId === originalFeature.id,
      )?.inactive,
    ).toBeUndefined()
    expect(
      restoredCharacter.classChoiceSelections?.find(
        (selection) => selection.choiceId === variantFeature.id,
      )?.inactive,
    ).toBe(true)
    expect(restoredCharacter.classFeatChoices).toEqual(alertIntent)
    expect(restored.provenanceUpdate.feats.alert).toEqual(alertTag)
    expect(restored.provenanceUpdate.features['field training']).toHaveLength(1)
  })

  test('keeps item and feat choices source-qualified without inventing domain effects', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
      features: [],
      feats: [],
      equipment: [],
    })
    const itemChoice = choice({
      id: 'class:fighter|xphb|choice:mastery|1',
      label: 'Mastery',
      kind: 'item',
      owner: { type: 'class', name: 'Fighter', source: 'XPHB' },
      level: 1,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: Array(20).fill(1),
      options: [{ entityType: 'item', name: 'Training Weapon', source: 'TEST' }],
      optionFilter: undefined,
    })

    const result = applyClassChoiceSelectionWithGrantsCommand(
      character,
      emptyProvenance(),
      itemChoice,
      itemChoice.options,
    )

    expect(result.characterPatch.classChoiceSelections?.[0]?.selected).toEqual([
      expect.objectContaining({
        entityType: 'item',
        name: 'Training Weapon',
        source: 'TEST',
      }),
    ])
    expect(result.characterPatch.features).toEqual([])
    expect(result.characterPatch.equipment).toBeUndefined()
    expect(result.provenanceUpdate.features).toEqual({})
    expect(result.provenanceUpdate.equipment).toEqual({})
  })

  test('level-down and class removal retract only slots no longer owned', () => {
    const selections = applyClassChoiceSelectionCommand(
      makeCharacterFixture({
        originSystem: '2024',
        allowedSources: ['XPHB'],
        classProgression: [
          { name: 'Sorcerer', source: 'XPHB', levels: 10 },
          { name: 'Fighter', source: 'PHB', levels: 1 },
        ],
      }),
      choice(),
      [
        { entityType: 'optionalFeature', name: 'A', source: 'XPHB' },
        { entityType: 'optionalFeature', name: 'B', source: 'XPHB' },
        { entityType: 'optionalFeature', name: 'C', source: 'XPHB' },
        { entityType: 'optionalFeature', name: 'D', source: 'XPHB' },
      ],
      metamagicAuthority(),
    ).classChoiceSelections

    const reduced = reconcileClassChoiceSelections(selections, [
      { name: 'Sorcerer', source: 'XPHB', levels: 2 },
      { name: 'Fighter', source: 'PHB', levels: 1 },
    ])
    expect(reduced[0]?.selected.map((option) => option.name)).toEqual(['A', 'B'])
    expect(
      reconcileClassChoiceSelections(reduced, [{ name: 'Fighter', source: 'PHB', levels: 1 }]),
    ).toEqual([])
  })

  test('retracts subclass-owned selections when the subclass changes', () => {
    const companionChoice = choice({
      id: 'class:ranger|phb|subclass:beast-master|phb|choice:companion|3',
      label: 'Companion',
      kind: 'creature',
      owner: {
        type: 'subclass',
        name: 'Ranger',
        source: 'PHB',
        subclassName: 'Beast Master',
        subclassSource: 'PHB',
        featureName: "Ranger's Companion",
      },
      level: 3,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: [0, 0, ...Array(18).fill(1)],
      optionFilter: { entityType: 'creature', creatureTypes: ['beast'] },
    })
    const character = makeCharacterFixture({
      classProgression: [
        {
          name: 'Ranger',
          source: 'PHB',
          levels: 3,
          subclass: 'Beast Master',
          subclassSource: 'PHB',
        },
      ],
    })
    const selections = applyClassChoiceSelectionCommand(character, companionChoice, [
      { entityType: 'creature', name: 'Wolf', source: 'MM' },
    ]).classChoiceSelections

    expect(selections?.[0]).toMatchObject({
      subclassName: 'Beast Master',
      subclassSource: 'PHB',
      selected: [{ entityType: 'creature', name: 'Wolf', source: 'MM' }],
    })
    expect(
      reconcileClassChoiceSelections(selections, [
        {
          name: 'Ranger',
          source: 'PHB',
          levels: 3,
          subclass: 'Hunter',
          subclassSource: 'PHB',
        },
      ]),
    ).toEqual([])
  })

  test('rejects a subclass-owned choice when its subclass is not currently selected', () => {
    const companionChoice = choice({
      id: 'class:ranger|phb|subclass:beast-master|phb|choice:companion|3',
      label: 'Companion',
      kind: 'creature',
      owner: {
        type: 'subclass',
        name: 'Ranger',
        source: 'PHB',
        subclassName: 'Beast Master',
        subclassSource: 'PHB',
      },
      level: 3,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: [0, 0, ...Array(18).fill(1)],
      optionFilter: { entityType: 'creature', creatureTypes: ['beast'] },
    })
    const hunter = makeCharacterFixture({
      classProgression: [
        {
          name: 'Ranger',
          source: 'PHB',
          levels: 3,
          subclass: 'Hunter',
          subclassSource: 'PHB',
        },
      ],
    })

    expect(() =>
      applyClassChoiceSelectionCommand(hunter, companionChoice, [
        { entityType: 'creature', name: 'Wolf', source: 'MM' },
      ]),
    ).toThrow(/current subclass|not active/i)
  })

  test.each([
    false,
    true,
  ])('preserves saved feat-mirror ownership through Edit/Clear/subclass replacement (parent refresh %s)', (refreshed) => {
    const featChoice = choice({
      id: 'class:ranger|phb|subclass:beast-master|phb|choice:bonus-feat|3',
      label: 'Bonus Feat',
      kind: 'feat',
      owner: {
        type: 'subclass',
        name: 'Ranger',
        source: 'PHB',
        subclassName: 'Beast Master',
        subclassSource: 'PHB',
      },
      level: 3,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: [0, 0, ...Array(18).fill(1)],
      optionFilter: { entityType: 'feat' },
    })
    const character = makeCharacterFixture({
      classProgression: [
        {
          name: 'Ranger',
          source: 'PHB',
          levels: 3,
          subclass: 'Beast Master',
          subclassSource: 'PHB',
        },
      ],
    })
    const applied = applyClassChoiceSelectionWithGrantsCommand(
      character,
      emptyProvenance(),
      featChoice,
      [{ entityType: 'feat', name: 'Skilled', source: 'PHB' }],
    )
    const appliedCharacter = makeCharacterFixture({
      ...character,
      ...applied.characterPatch,
      provenance: applied.provenanceUpdate,
    })

    expect(appliedCharacter.classFeatChoices?.[0]).toMatchObject({
      subclassName: 'Beast Master',
      subclassSource: 'PHB',
      feats: [{ name: 'Skilled', source: 'PHB' }],
    })

    const currentChoice = refreshed
      ? { ...featChoice, owner: { ...featChoice.owner, name: ' RANGER ', source: ' phb ' } }
      : featChoice
    const edited = applyClassChoiceSelectionWithGrantsCommand(
      appliedCharacter,
      applied.provenanceUpdate,
      currentChoice,
      [{ entityType: 'feat', name: 'Skilled', source: 'PHB' }],
    )
    const editedCharacter = {
      ...appliedCharacter,
      ...edited.characterPatch,
      provenance: edited.provenanceUpdate,
    }
    expect(editedCharacter.classFeatChoices).toHaveLength(1)
    expect(editedCharacter.classFeatChoices?.[0]).toMatchObject({
      className: 'Ranger',
      classSource: 'PHB',
    })
    expect(editedCharacter.classChoiceSelections?.[0]).toMatchObject({
      className: 'Ranger',
      classSource: 'PHB',
    })
    const cleared = applyClassChoiceSelectionWithGrantsCommand(
      editedCharacter,
      edited.provenanceUpdate,
      currentChoice,
      [],
    )
    expect(cleared.characterPatch.classChoiceSelections).toEqual([])
    expect(cleared.characterPatch.classFeatChoices).toEqual([])
    expect(cleared.provenanceUpdate.feats.skilled).toBeUndefined()
    const reconciled = selectSubclass(editedCharacter, edited.provenanceUpdate, 'Hunter', 'PHB')

    expect(reconciled.characterPatch.classChoiceSelections).toEqual([])
    expect(reconciled.characterPatch.classFeatChoices).toEqual([])
    expect(reconciled.provenanceUpdate.feats.skilled).toBeUndefined()
  })

  test('level-down reconciliation retracts generated features and their exact tags', () => {
    const character = makeCharacterFixture({
      allowedSources: ['TEST'],
      classProgression: [{ name: 'Test Class', source: 'TEST', levels: 10 }],
      features: [],
    })
    const trainingOptions = choice({
      id: 'class:test-class|test|choice:training-options|2',
      label: 'Training Options',
      owner: { type: 'class', name: 'Test Class', source: 'TEST' },
    })
    const applied = applyClassChoiceSelectionWithGrantsCommand(
      character,
      emptyProvenance(),
      trainingOptions,
      [
        { entityType: 'optionalFeature', name: 'Option A', source: 'TEST' },
        { entityType: 'optionalFeature', name: 'Option B', source: 'TEST' },
        { entityType: 'optionalFeature', name: 'Option C', source: 'TEST' },
        { entityType: 'optionalFeature', name: 'Option D', source: 'TEST' },
      ],
      optionalAuthority(trainingOptions, ['Option A', 'Option B', 'Option C', 'Option D']),
    )
    const appliedCharacter = makeCharacterFixture({
      ...character,
      ...applied.characterPatch,
      provenance: applied.provenanceUpdate,
    })
    const reconciled = applyClassProgressionUpdate(appliedCharacter, applied.provenanceUpdate, [
      { name: 'Test Class', source: 'TEST', levels: 2 },
    ])

    expect(reconciled.characterPatch.features?.map((feature) => feature.name)).toEqual([
      'Option A',
      'Option B',
    ])
    expect(reconciled.characterPatch.classChoiceSelections?.[0]?.selected).toHaveLength(2)
    expect(Object.keys(reconciled.provenanceUpdate.features).sort()).toEqual([
      'option a',
      'option b',
    ])
  })
})
