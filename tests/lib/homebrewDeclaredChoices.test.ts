// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { expect, test, vi } from 'vitest'
import { getCreatorChoiceGroups } from '@/components/character/wizard/creatorChoiceGroups'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { getFeatSkillChoiceBlocks } from '@/lib/5etools/featExpertiseRules'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { deriveFeatOptionSteps } from '@/lib/5etools/parsers/featOptions'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import {
  decodeCharacterImport,
  prepareCharacterDownload,
  prepareLibraryDownload,
} from '@/lib/character/characterTransfer'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import {
  createClassChoiceCatalogs,
  getCharacterClassChoices,
  resolveClassChoiceOptions,
} from '@/lib/character/classChoiceOptions'
import { applyClassChoiceSelectionWithGrantsCommand } from '@/lib/character/commands/classChoiceCommands'
import { confirmFeatOptionsCommand } from '@/lib/character/commands/confirmFeatOptions'
import { getFeatOptionSourceTag } from '@/lib/character/commands/featCommandIdentity'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  replaceBonusFeatSelectionsCommand,
  resolveFeatChoiceCommand,
} from '@/lib/character/commands/featCommands'
import { applyRaceSelectionCommand } from '@/lib/character/commands/raceCommands'
import { getCurrentClassChoiceSelections } from '@/lib/character/currentClassChoiceSelections'
import { getDeclaredFeatOptionPool } from '@/lib/character/declaredFeatOptions'
import { getEffectiveClassChoiceFeatureRoutes } from '@/lib/character/effectiveClassChoiceFeatures'
import { hasCurrentFeatCastingOwner } from '@/lib/character/featCastingOwner'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { getFeatSetupStatus } from '@/lib/character/featSetupProgress'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import { parseCharacterData } from '@/lib/character/savedCharacterAdmission'
import { getFixedFeatOptionKey } from '@/lib/featGrants'
import { projectHomebrewBundles } from '@/lib/homebrew/bundleActivation'
import { homebrewCollection, reconcileHomebrewEntries } from '@/lib/homebrew/collectionModel'
import { addGrant, applyFeatGrantBlocks, makeSourceTag } from '@/lib/provenance'
import { applyClassGrants } from '@/lib/provenance/applyClassGrants'
import { getInvalidFeatSelectionPaths } from '@/lib/provenance/featSelectionValidation'
import { getCharacterReadiness } from '@/lib/readiness/characterReadiness'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Class5e, Feat5e, GameData } from '@/types/5etools'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { resetCharacterStore, setActiveCharacter } from '../fixtures/characterStoreFixtures'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeGameDataFixture, makeRaceFixture } from '../fixtures/gameDataFixtures'
import { homebrewPackFixture, homebrewSource as source } from '../fixtures/homebrewPackFixture'
import {
  createCurrentCharacterSheetViewModel,
  generateTestCharacterSheet,
} from '../fixtures/pdfTemplates'

const base = makeGameDataFixture({
  sources: [{ abbreviation: 'XPHB', name: 'Core', group: 'core' }],
})
function document() {
  return {
    _meta: homebrewPackFixture._meta,
    class: [
      {
        name: 'Field Scholar',
        source,
        hd: { number: 1, faces: 8 },
        proficiency: ['int', 'wis'],
        classFeatures: [`Techniques|Field Scholar|${source}|1|${source}`],
        optionalfeatureProgression: [
          { name: 'Techniques', featureType: ['FM:T'], progression: { '1': 1, '3': 2 } },
        ],
      },
    ],
    classFeature: [
      {
        name: 'Techniques',
        source,
        className: 'Field Scholar',
        classSource: source,
        level: 1,
        entries: ['Choose your field techniques.'],
      },
    ],
    optionalfeature: [
      { name: 'Footwork', source, featureType: ['FM:T'], entries: ['You shift carefully.'] },
      { name: 'Survey', source, featureType: ['FM:T'], entries: ['You study a location.'] },
      {
        name: 'Advanced Study',
        source,
        featureType: ['FM:T'],
        prerequisite: [{ level: { level: 3, class: { name: 'Field Scholar', source } } }],
        entries: ['You study difficult terrain.'],
      },
    ],
    feat: [
      {
        name: 'Field Training',
        source,
        ability: [{ choose: { from: ['int', 'wis'], amount: 2 } }],
        skillProficiencies: [{ choose: { from: ['arcana', 'history'], count: 1 } }],
        languageProficiencies: [{ common: true }],
        toolProficiencies: [{ "cartographer's tools": true }],
        entries: ['Increase an ability, learn a skill and gain field training.'],
      },
      {
        name: 'Extra Techniques',
        source,
        optionalfeatureProgression: [
          { name: 'Techniques', featureType: ['FM:T'], progression: { '*': 2 } },
        ],
        entries: ['Choose two techniques.'],
      },
    ],
  }
}
function catalog(value = document()) {
  const preview = prepareHomebrewPack(JSON.stringify(value), base, [], undefined, true)
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  expect(preview.counts).toMatchObject({ classes: 1, optionalFeatures: 3, feats: 2 })
  const pack = {
    id: 'test-origin',
    filename: 'field.json',
    document: JSON.stringify(value),
    sources: [{ id: source, name: 'Field Manual', version: '1' }],
    selection: preview.partial?.selection,
  }
  const canonical = homebrewCollection(
    reconcileHomebrewEntries({ revision: null, packs: [] }, [pack]),
  )
  return projectHomebrewBundles(preview.data, {
    ...canonical,
    bundles: [
      {
        id: 'field',
        name: 'Field Manual',
        description: '',
        entryIds: canonical.entries.map((row) => row.id),
        referenceOriginIds: [],
      },
    ],
  })
}
function current(character: Character, data = catalog()) {
  const filtered = filterCharacterGameData(data, {
    originSystem: character.originSystem,
    allowedSources: character.allowedSources,
  })
  const context = getCachedCharacterCalculationContext(
    character,
    filtered,
    buildGameDataLookups(data),
  )
  return {
    effectiveCharacter: context.effectiveCharacter,
    effectiveAbilityScores: context.abilityScores.total,
    feats: filtered.feats,
    lookups: context.lookups.primary,
    rawLookups: context.lookups.raw,
    context,
  }
}
function actor() {
  return makeCharacterFixture({
    originSystem: '2024',
    allowedSources: ['HB-BUNDLE:FIELD'],
    classProgression: [{ name: 'Field Scholar', source, levels: 1 }],
  })
}

test.each([
  'class',
  'subclass',
] as const)('an unrelated invalid feat field preserves ordinary %s pools through command, reopen and source changes', (kind) => {
  const source = 'XGE'
  const level = kind === 'class' ? 1 : 3
  const progressions = ['Techniques', 'Independent'].map((name) => ({
    name,
    featureType: ['MM'],
    progression: { [level]: 1, '5': 2 },
  }))
  const features = progressions.map(({ name }) => ({
    name,
    source,
    className: 'Review Class',
    classSource: source,
    level,
    entries: ['You learn the declared techniques.'],
    ...(kind === 'subclass' && { subclassShortName: 'Review', subclassSource: source }),
  }))
  const references = features.map(({ name }) =>
    kind === 'class'
      ? `${name}|Review Class|XGE|1|XGE`
      : `${name}|Review Class|XGE|Review|XGE|3|XGE`,
  )
  const build = (featName?: string) => {
    const declarations = {
      optionalfeatureProgression: progressions,
      ...(featName && {
        featProgression: [{ name: featName, category: ['G'], progression: { '1': -1 } }],
      }),
    }
    const parsed = parseClassDocument({
      class: [
        {
          name: 'Review Class',
          source,
          hd: { number: 1, faces: 8 },
          classFeatures: kind === 'class' ? references : [],
          ...(kind === 'class' && declarations),
        },
      ],
      classFeature: kind === 'class' ? features : [],
      subclass:
        kind === 'subclass'
          ? [
              {
                name: 'Review School',
                shortName: 'Review',
                source,
                className: 'Review Class',
                classSource: source,
                subclassFeatures: references,
                ...declarations,
              },
            ]
          : [],
      subclassFeature: kind === 'subclass' ? features : [],
    })
    return makeGameDataFixture({
      ...parsed,
      classes: parsed.classes as Class5e[],
      classFeatures: parsed.classFeatures as GameData['classFeatures'],
      optionalfeatures: ['Review Technique', 'Second Technique'].map((name) => ({
        name,
        source,
        featureType: ['MM'],
        entries: ['A current technique.'],
      })),
      sources: [{ abbreviation: source, name: 'Review supplement', group: 'supplement' }],
    })
  }
  const character = makeCharacterFixture({
    originSystem: '2014',
    allowedSources: [source],
    classProgression: [
      {
        name: 'Review Class',
        source,
        levels: level,
        ...(kind === 'subclass' && { subclass: 'Review School', subclassSource: source }),
      },
    ],
  })
  const catalogs = (data: GameData) => buildClassChoiceFeatureCatalogs(data)
  const definitions = (data: GameData) => {
    const current = catalogs(data)
    return getCharacterClassChoices(
      data.classes[0],
      kind === 'subclass' ? data.classes[0].subclasses?.[0] : undefined,
      createOptionalClassFeatureActivity(character, current),
      current,
    )
  }
  const authority = (data: GameData) => ({ classes: data.classes, catalogs: catalogs(data) })
  const contributions = (saved: Character, data: GameData) =>
    getEffectiveClassChoiceFeatureRoutes(
      saved,
      catalogs(filterCharacterGameData(data, saved)),
    ).contributions.map(({ name }) => name)
  const original = build()
  const choice = definitions(original).find(({ label }) => label === 'Techniques')!
  const option = { entityType: 'optionalFeature' as const, name: 'Review Technique', source }
  const select = (data: GameData) =>
    applyClassChoiceSelectionWithGrantsCommand(
      character,
      character.provenance,
      choice,
      [option],
      authority(data),
    )
  const saved = characterPersistenceSchema.parse(
    JSON.parse(JSON.stringify(applyCharacterCommandResult(character, select(original)))),
  )
  expect(saved.classChoiceSelections?.[0]?.selected).toEqual([{ ...option, slotLevel: level }])
  const brokenFeat = build('Unrelated Training')
  expect(
    definitions(brokenFeat)
      .map(({ label }) => label)
      .sort(),
  ).toEqual(['Independent', 'Techniques'])
  expect(select(brokenFeat).characterPatch.classChoiceSelections).toEqual(
    saved.classChoiceSelections,
  )
  const owner = kind === 'class' ? brokenFeat.classes[0] : brokenFeat.classes[0].subclasses![0]
  expect(owner.normalizedRules?.choiceDiagnostics).toContainEqual(
    expect.objectContaining({ featureName: 'Feat progression' }),
  )
  expect(owner.normalizedRules?.choices.some(({ kind }) => kind === 'feat')).toBe(false)
  expect(contributions(saved, brokenFeat)).toEqual(['Review Technique'])
  const collision = build('Techniques!')
  expect(definitions(collision).map(({ label }) => label)).toEqual(['Independent'])
  expect(() => select(collision)).toThrow(/cannot verify/)
  expect(contributions(saved, collision)).toEqual([])
  expect(contributions(saved, brokenFeat)).toEqual(['Review Technique'])
  const withdrawn = { ...saved, allowedSources: ['PHB'] }
  expect(contributions(withdrawn, brokenFeat)).toEqual([])
  expect(withdrawn.classChoiceSelections).toEqual(saved.classChoiceSelections)
  expect(contributions(saved, original)).toEqual(['Review Technique'])
  const cleared = applyCharacterCommandResult(
    withdrawn,
    applyClassChoiceSelectionWithGrantsCommand(withdrawn, withdrawn.provenance, choice, []),
  )
  expect(cleared.classChoiceSelections).toEqual([])
  expect(contributions(cleared, brokenFeat)).toEqual([])
})

test('declared Homebrew class progression retains current descriptions through reopen, source loss and PDF', async () => {
  const data = catalog(),
    character = actor(),
    catalogs = buildClassChoiceFeatureCatalogs(data),
    cls = data.classes.find((row) => row.name === 'Field Scholar')!
  const choice = getCharacterClassChoices(
    cls,
    undefined,
    createOptionalClassFeatureActivity(character, catalogs),
    catalogs,
  ).find((row) => row.label === 'Techniques')!
  expect(choice.selectionCountByLevel?.slice(0, 4)).toEqual([1, 1, 2, 2])
  const views = resolveClassChoiceOptions(
    choice,
    createClassChoiceCatalogs(catalogs),
    [],
    1,
    character,
  )
  const basic = views.find((row) => row.reference.name === 'Footwork')!
  const advanced = views.find((row) => row.reference.name === 'Advanced Study')!
  expect(basic.availability).toBe('eligible')
  const picked = applyCharacterCommandResult(
    character,
    applyClassChoiceSelectionWithGrantsCommand(
      character,
      character.provenance,
      choice,
      [basic.reference],
      { classes: data.classes, catalogs },
    ),
  )
  expect(
    parseCharacterData(JSON.parse(JSON.stringify(picked))).data?.classChoiceSelections?.[0]
      .selected[0],
  ).toMatchObject({ name: 'Footwork', source })
  expect(() =>
    applyClassChoiceSelectionWithGrantsCommand(
      character,
      character.provenance,
      choice,
      [advanced.reference],
      { classes: data.classes, catalogs },
    ),
  ).toThrow()
  const disabled = { ...character, allowedSources: [] }
  const unavailable = buildClassChoiceFeatureCatalogs(
    filterCharacterGameData(data, { originSystem: '2024', allowedSources: [] }),
  )
  expect(() =>
    applyClassChoiceSelectionWithGrantsCommand(
      disabled,
      disabled.provenance,
      choice,
      [basic.reference],
      { classes: data.classes, catalogs: unavailable },
    ),
  ).toThrow()
  const reopened = parseCharacterData(JSON.parse(JSON.stringify(picked))).data!
  const changed = document()
  changed.optionalfeature[0].entries = ['Updated Footwork stays current.']
  const refreshed = catalog(changed)
  const active = current(reopened, refreshed)
  expect(
    active.effectiveCharacter.features.find(({ name }) => name === 'Footwork')?.description,
  ).toBe('Updated Footwork stays current.')
  expect(
    current(reopened, {
      ...refreshed,
      optionalfeatures: [],
      lookups: undefined,
    }).effectiveCharacter.features.some(({ name }) => name === 'Footwork'),
  ).toBe(false)
  expect(
    current(reopened, refreshed).effectiveCharacter.features.find(({ name }) => name === 'Footwork')
      ?.description,
  ).toBe('Updated Footwork stays current.')
  const pdf = await PDFDocument.load(
    await generateTestCharacterSheet(
      createCurrentCharacterSheetViewModel(reopened, active.lookups),
      '2024-official',
      { pages: { spells: false, notes: false } },
    ),
  )
  const text = pdf
    .getForm()
    .getFields()
    .flatMap((field) => (field instanceof PDFTextField ? [field.getText() ?? ''] : []))
    .join('\n')
  expect(text).toContain('Updated Footwork stays current.')
  expect(text).not.toContain('You shift carefully.')
})

test('declared class choices share current armor/weapon prerequisites and suspend only the withdrawn provider', () => {
  const raw = document()
  Object.assign(raw.class[0], { startingProficiencies: { armor: ['light'] } })
  Object.assign(raw.optionalfeature[0], {
    prerequisite: [{ proficiency: [{ armor: 'light', weapon: 'martial' }, { armor: 'shield' }] }],
  })
  const data = catalog(raw)
  const character = actor()
  character.proficiencies.armor = ['light']
  character.proficiencies.weapons = ['martial']
  character.provenance = applyClassGrants(raw.class[0], undefined, character.provenance)
  const catalogs = buildClassChoiceFeatureCatalogs(data)
  const cls = data.classes.find((row) => row.name === 'Field Scholar')!
  const choice = getCharacterClassChoices(
    cls,
    undefined,
    createOptionalClassFeatureActivity(character, catalogs),
    catalogs,
  ).find((row) => row.label === 'Techniques')!
  const option = resolveClassChoiceOptions(
    choice,
    createClassChoiceCatalogs(catalogs),
    [],
    1,
    character,
  ).find((row) => row.reference.name === 'Footwork')!.reference
  const picked = applyCharacterCommandResult(
    character,
    applyClassChoiceSelectionWithGrantsCommand(character, character.provenance, choice, [option], {
      classes: data.classes,
      catalogs,
    }),
  )
  const reopened = parseCharacterData(JSON.parse(JSON.stringify(picked))).data!
  const active = (actor: Character, data: ReturnType<typeof catalog>) =>
    current(actor, data).effectiveCharacter.features.some((row) => row.name === 'Footwork')
  expect(active(reopened, data)).toBe(true)
  const changed = structuredClone(raw)
  Object.assign(changed.class[0], { startingProficiencies: { armor: [] } })
  const withdrawn = catalog(changed)
  expect(active(reopened, withdrawn)).toBe(false)
  expect(reopened.classChoiceSelections![0].selected).toHaveLength(1)
  expect(active(reopened, data)).toBe(true)
  const shield = {
    ...reopened,
    proficiencies: {
      ...reopened.proficiencies,
      armor: [...reopened.proficiencies.armor, 'shield'],
      weapons: [],
    },
    provenance: addGrant(
      reopened.provenance,
      'armor',
      'shield',
      makeSourceTag('manual', 'Training', 'fixed'),
    ),
  }
  expect(active(shield, withdrawn)).toBe(true)
  expect(active({ ...shield, allowedSources: [] }, withdrawn)).toBe(false)
  // Bonus feats retain the existing prerequisite override policy, but need current acquisition.
  Object.assign(changed.feat[0], {
    armorProficiencies: [{ shield: true }],
    weaponProficiencies: [{ martial: true }],
    prerequisite: [{ proficiency: [{ armor: 'heavy' }] }],
  })
  const featData = catalog(changed)
  const trained = applyCharacterCommandResult(
    reopened,
    replaceBonusFeatSelectionsCommand(reopened, reopened.provenance, [
      { name: 'Field Training', source },
    ]),
  )
  expect(active(trained, featData)).toBe(true)
  expect(trained.proficiencies.armor).not.toContain('shield')
  const noTraining = structuredClone(changed)
  Object.assign(noTraining.feat[0], {
    armorProficiencies: undefined,
    weaponProficiencies: undefined,
  })
  expect(active(trained, catalog(noTraining))).toBe(false)
  expect(active(trained, featData)).toBe(true)
  const removed = applyCharacterCommandResult(
    trained,
    replaceBonusFeatSelectionsCommand(trained, trained.provenance, []),
  )
  expect(active(removed, featData)).toBe(false)
  expect(active({ ...shield, specialFeats: removed.specialFeats }, featData)).toBe(true)
})

test('class-acquired fixed training enables a guarded option through current selection authority without recursive benefit checks', () => {
  const raw = document()
  Object.assign(raw.feat[0], {
    category: 'FS',
    armorProficiencies: [{ shield: true }],
    weaponProficiencies: [{ martial: true }],
  })
  Object.assign(raw.optionalfeature[0], {
    prerequisite: [{ proficiency: [{ armor: 'shield', weapon: 'martial' }] }],
  })
  const data = catalog(raw)
  const fighter = makeBundledClassCastingLayer('class/class-fighter.json')
  const selectionData = {
    ...data,
    classes: [...data.classes, ...fighter.classes.filter((row) => row.source === 'XPHB')],
    classFeatures: [...data.classFeatures, ...fighter.classFeatures],
    classCastingSources: [
      ...(data.classCastingSources ?? []),
      ...(fighter.classCastingSources ?? []),
    ],
    optionalClassFeatureSources: [
      ...(data.optionalClassFeatureSources ?? []),
      ...(fighter.optionalClassFeatureSources ?? []),
    ],
  }
  const opening = {
    ...actor(),
    classProgression: [...actor().classProgression, { name: 'Fighter', source: 'XPHB', levels: 1 }],
  }
  const catalogs = buildClassChoiceFeatureCatalogs(selectionData)
  const core = selectionData.classes.find((row) => row.name === 'Fighter')!
  const scholar = selectionData.classes.find((row) => row.name === 'Field Scholar')!
  const activity = createOptionalClassFeatureActivity(opening, catalogs)
  const training = getCharacterClassChoices(core, undefined, activity, catalogs).find(
    (row) => row.kind === 'feat' && row.optionFilter?.categories?.includes('FS'),
  )!
  const techniques = getCharacterClassChoices(scholar, undefined, activity, catalogs).find(
    (row) => row.label === 'Techniques',
  )!
  let saved = applyCharacterCommandResult(
    opening,
    applyClassChoiceSelectionWithGrantsCommand(
      opening,
      opening.provenance,
      training,
      [{ entityType: 'feat', name: 'Field Training', source }],
      { classes: selectionData.classes, catalogs, feats: selectionData.feats },
    ),
  )
  const footwork = resolveClassChoiceOptions(
    techniques,
    createClassChoiceCatalogs(catalogs),
    [],
    1,
    saved,
  ).find((row) => row.reference.name === 'Footwork')!.reference
  saved = applyCharacterCommandResult(
    saved,
    applyClassChoiceSelectionWithGrantsCommand(saved, saved.provenance, techniques, [footwork], {
      classes: selectionData.classes,
      catalogs,
    }),
  )
  const reopened = parseCharacterData(JSON.parse(JSON.stringify(saved))).data!
  const active = (character: Character, value = selectionData) =>
    current(character, value).effectiveCharacter
  const observed = current(reopened, selectionData)
  const provider = getFeatSetupOwners(reopened, observed.feats).find(
    (owner) => owner.target.classFeatChoiceId === training.id,
  )!
  expect(
    getCurrentClassChoiceSelections(
      reopened,
      observed.context.classChoices.catalogs,
    ).selectedOptions.map(({ option }) => [option.entityType, option.name]),
  ).toContainEqual(['feat', 'Field Training'])
  expect(hasCurrentFeatCastingOwner(reopened, provider, observed.lookups)).toBe(true)
  expect(active(reopened).features.some((row) => row.name === 'Footwork')).toBe(true)
  expect(active(reopened).proficiencies.armor).toContain('shield')
  expect(active(reopened).provenance.proficiencies.armor.shield).toContainEqual(
    expect.objectContaining({
      sourceType: 'feat',
      sourceRef: source,
      grantVariant: `class:${training.id}`,
    }),
  )
  expect(reopened.proficiencies.armor).not.toContain('shield')
  const lost = {
    ...selectionData,
    classes: selectionData.classes.filter((row) => row.source !== 'XPHB'),
  }
  expect(active(reopened, lost).features.some((row) => row.name === 'Footwork')).toBe(false)
  expect(active(reopened, lost).proficiencies.armor).not.toContain('shield')
  expect(active(reopened).features.some((row) => row.name === 'Footwork')).toBe(true)

  // Native feat categories use this same current-provider command and grant path.
  const declaration = {
    name: 'Field Training',
    category: ['FS', 'FS:FIELD'],
    progression: { '1': 1, '3': 2 },
  }
  Object.assign(raw.class[0], { featProgression: [declaration] })
  Object.assign(raw.feat[1], { category: 'FS' })
  const nativeData = catalog(raw)
  const nativeClass = nativeData.classes.find((row) => row.name === 'Field Scholar')!
  const nativeCatalogs = buildClassChoiceFeatureCatalogs(nativeData)
  const nativeChoice = nativeClass.normalizedRules!.choices.find(
    (row) => row.label === 'Field Training',
  )!
  const normalClass = parseClassDocument(raw).classes[0] as typeof nativeClass
  expect(
    normalClass.normalizedRules!.choices.find((row) => row.label === 'Field Training'),
  ).toEqual(nativeChoice)
  const authority = {
    classes: nativeData.classes,
    catalogs: nativeCatalogs,
    feats: nativeData.feats,
  }
  const initial = actor()
  const pick = { entityType: 'feat' as const, name: 'Field Training', source }
  const own = applyCharacterCommandResult(
    initial,
    applyClassChoiceSelectionWithGrantsCommand(
      initial,
      initial.provenance,
      nativeChoice,
      [pick],
      authority,
    ),
  )
  const nativeReopen = parseCharacterData(JSON.parse(JSON.stringify(own))).data!
  expect(
    nativeReopen.classChoiceSelections!.find((row) => row.choiceId === nativeChoice.id)!.selected,
  ).toEqual([expect.objectContaining({ ...pick, slotLevel: 1 })])
  expect(current(nativeReopen, nativeData).effectiveCharacter.proficiencies.armor).toContain(
    'shield',
  )
  const missingOwner = { ...nativeData, classes: [] }
  expect(current(nativeReopen, missingOwner).effectiveCharacter.proficiencies.armor).not.toContain(
    'shield',
  )
  expect(current(nativeReopen, nativeData).effectiveCharacter.proficiencies.armor).toContain(
    'shield',
  )
  expect(() =>
    applyClassChoiceSelectionWithGrantsCommand(
      initial,
      initial.provenance,
      nativeChoice,
      [pick, { entityType: 'feat', name: 'Extra Techniques', source }],
      authority,
    ),
  ).toThrow()
  const advanced = {
    ...nativeReopen,
    classProgression: [{ name: 'Field Scholar', source, levels: 3 }],
  }
  const two = applyCharacterCommandResult(
    advanced,
    applyClassChoiceSelectionWithGrantsCommand(
      advanced,
      advanced.provenance,
      nativeChoice,
      [pick, { entityType: 'feat', name: 'Extra Techniques', source }],
      authority,
    ),
  )
  expect(
    two
      .classChoiceSelections!.find((row) => row.choiceId === nativeChoice.id)!
      .selected.map(({ slotLevel }) => slotLevel),
  ).toEqual([1, 3])
  const cleared = applyCharacterCommandResult(
    nativeReopen,
    applyClassChoiceSelectionWithGrantsCommand(
      nativeReopen,
      nativeReopen.provenance,
      nativeChoice,
      [],
      authority,
    ),
  )
  expect(current(cleared, nativeData).effectiveCharacter.proficiencies.armor).not.toContain(
    'shield',
  )
  for (const patch of [
    { featProgression: [{ ...declaration, progression: { '*': 1 } }] },
    { featProgression: [{ ...declaration, progression: { '1': 2, '3': 1 } }] },
    { featProgression: [{ ...declaration, name: 'Techniques!' }] },
  ]) {
    const rejected = prepareHomebrewPack(
      JSON.stringify({ ...raw, class: [{ ...raw.class[0], ...patch }] }),
      base,
      [],
      undefined,
      true,
    )
    expect(rejected.ok && rejected.counts.classes).not.toBe(1)
  }
})

test('Homebrew feat choices are saved as intent, derive once, survive reopen and suspend without their pack', () => {
  const raw = document()
  Object.assign(raw.feat[0], {
    armorProficiencies: [{ light: true, shield: true }],
    weaponProficiencies: [{ martial: true }],
  })
  const data = catalog(raw),
    opening = actor(),
    target = { name: 'Field Training', source, selectionKind: 'bonus' as const }
  const selected = applyCharacterCommandResult(
    opening,
    replaceBonusFeatSelectionsCommand(opening, opening.provenance, [target]),
  )
  const picks = { abilityScore: 'int', skills: ['arcana'] }
  const saved = applyCharacterCommandResult(
    selected,
    confirmFeatOptionsCommand(selected, target, {}, picks, current(selected, data)),
  )
  const reopened = parseCharacterData(JSON.parse(JSON.stringify(saved))).data!
  expect(reopened).not.toBeNull()
  expect(reopened.proficiencies.skills).not.toContain('arcana')
  expect(reopened.provenance.abilityBonuses).toEqual([])
  expect(reopened.proficiencies.armor).not.toContain('shield')
  expect(reopened.proficiencies.weapons).not.toContain('martial')
  const active = current(reopened, data).context
  expect(active.abilityScores.total.intelligence).toBe(12)
  expect(active.effectiveCharacter.proficiencies.skills).toContain('arcana')
  expect(active.effectiveCharacter.proficiencies.languages).toContain('common')
  expect(active.effectiveCharacter.proficiencies.tools).toContain("cartographer's tools")
  expect(active.effectiveCharacter.proficiencies.armor).toEqual(
    expect.arrayContaining(['light', 'shield']),
  )
  expect(active.effectiveCharacter.proficiencies.weapons).toContain('martial')
  expect(
    current({ ...reopened, allowedSources: [] }, data).effectiveCharacter.proficiencies.armor,
  ).not.toContain('shield')
  expect(
    current({ ...reopened, allowedSources: [] }, data).effectiveCharacter.proficiencies.weapons,
  ).not.toContain('martial')
  expect(
    current({ ...reopened, allowedSources: [] }, data).context.effectiveCharacter.proficiencies
      .skills,
  ).not.toContain('arcana')
  expect(current(reopened, base).context.effectiveCharacter.proficiencies.skills).not.toContain(
    'arcana',
  )
  expect(current(reopened, data).context.effectiveCharacter.proficiencies.skills).toContain(
    'arcana',
  )
  const changed = document()
  changed.feat[0].skillProficiencies = [{ choose: { from: ['history'], count: 1 } }]
  expect(
    current(reopened, catalog(changed)).context.effectiveCharacter.proficiencies.skills,
  ).not.toContain('arcana')
  const cleared = applyCharacterCommandResult(
    reopened,
    confirmFeatOptionsCommand(
      reopened,
      target,
      reopened.specialFeats![0].options ?? {},
      {},
      current(reopened, data),
    ),
  )
  expect(current(cleared, data).context.effectiveCharacter.proficiencies.skills).not.toContain(
    'arcana',
  )
  expect(current(cleared, data).context.effectiveCharacter.proficiencies.tools).toContain(
    "cartographer's tools",
  )
})

test('feat option grants retain exact multiple choices and count/type changes cannot keep stale benefits', async () => {
  const raw = document()
  Object.assign(raw.optionalfeature[0], { prerequisite: [{ ability: [{ int: 12 }] }] })
  const data = catalog(raw),
    opening = makeCharacterFixture({
      ...actor(),
      asiChoices: [
        {
          id: 'field-asi',
          level: 4,
          className: 'Field Scholar',
          classSource: source,
          abilityChanges: { intelligence: 2 },
        },
      ],
      classProgression: [{ name: 'Field Scholar', source, levels: 4 }],
    }),
    target = { name: 'Extra Techniques', source, selectionKind: 'bonus' as const }
  const selected = applyCharacterCommandResult(
    opening,
    replaceBonusFeatSelectionsCommand(opening, opening.provenance, [target]),
  )
  const feat = data.feats.find((row) => row.name === target.name)!
  expect(deriveFeatOptionSteps(feat)).toEqual([
    { kind: 'optionalFeatures', label: 'Choose 2 Techniques', count: 2 },
  ])
  const priorData = useGameDataStore.getState().gameData
  const onFinish = vi.fn()
  try {
    useGameDataStore.setState({ gameData: data })
    setActiveCharacter(selected)
    render(createElement(FeatOptionsModal, { open: true, onOpenChange: vi.fn(), feat, onFinish }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /Footwork/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Survey/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Finish$/ }))
    expect(onFinish).toHaveBeenCalledWith({
      optionalFeatures: [`Footwork|${source}`, `Survey|${source}`],
    })
  } finally {
    cleanup()
    resetCharacterStore()
    useGameDataStore.setState({ gameData: priorData })
  }
  expect(() =>
    confirmFeatOptionsCommand(
      selected,
      target,
      {},
      { optionalFeatures: [`Footwork|${source}`] },
      current(selected, data),
    ),
  ).toThrow()
  const picks = { optionalFeatures: [`Footwork|${source}`, `Survey|${source}`] }
  const saved = applyCharacterCommandResult(
    selected,
    confirmFeatOptionsCommand(selected, target, {}, picks, current(selected, data)),
  )
  const reopened = parseCharacterData(JSON.parse(JSON.stringify(saved))).data!
  expect(reopened).not.toBeNull()
  expect(
    current(reopened, data).context.effectiveCharacter.features.map((row) => row.name),
  ).toEqual(expect.arrayContaining(['Footwork', 'Survey']))
  expect(
    current({ ...reopened, allowedSources: [] }, data).context.effectiveCharacter.features.map(
      (row) => row.name,
    ),
  ).not.toContain('Footwork')
  const changed = document()
  changed.feat[1].optionalfeatureProgression![0].featureType = ['FM:OTHER']
  expect(
    current(reopened, catalog(changed)).context.effectiveCharacter.features.map((row) => row.name),
  ).not.toContain('Footwork')
})

test.each([
  { name: 'class ASI', base: 10, asi: 2, effect: 0, above20: false, minimum: 12, expected: 12 },
  { name: 'typed effect', base: 10, asi: 0, effect: 3, above20: false, minimum: 13, expected: 13 },
  { name: 'ordinary cap', base: 20, asi: 2, effect: 0, above20: false, minimum: 21, expected: 20 },
  {
    name: 'above-20 variant',
    base: 20,
    asi: 2,
    effect: 0,
    above20: true,
    minimum: 21,
    expected: 22,
  },
] as const)('declared feat prerequisites follow canonical $name through confirmation, reopen and withdrawal', ({
  base: score,
  asi,
  effect,
  above20,
  minimum,
  expected,
}) => {
  const raw = document()
  Object.assign(raw.optionalfeature[0], { prerequisite: [{ ability: [{ int: minimum }] }] })
  raw.feat[1].optionalfeatureProgression![0].progression = { '*': 1 }
  const data = catalog(raw)
  const target = { name: 'Extra Techniques', source, selectionKind: 'bonus' as const }
  const opening = actor()
  const character: Character = {
    ...opening,
    classProgression: [{ name: 'Field Scholar', source, levels: 4 }],
    abilityScores: { ...opening.abilityScores, intelligence: score },
    variantRules: { ...opening.variantRules, allowAbilityScoresAbove20: above20 },
    asiChoices: asi
      ? [
          {
            id: 'field-asi',
            level: 4,
            className: 'Field Scholar',
            classSource: source,
            abilityChanges: { intelligence: asi },
          },
        ]
      : [],
    manualEffects: effect
      ? [
          {
            id: 'int-effect',
            label: 'Intelligence adjustment',
            target: { kind: 'ability-score' as const, ability: 'intelligence' as const },
            operation: { kind: 'add' as const, value: effect },
            source: { kind: 'manual' as const, name: 'User adjustment' },
          },
        ]
      : [],
  }
  const selected = applyCharacterCommandResult(
    character,
    replaceBonusFeatSelectionsCommand(character, character.provenance, [target]),
  )
  const feat = data.feats.find(({ name }) => name === target.name)!
  const authority = current(selected, data)
  const catalogs = authority.context.classChoices.catalogs
  const pool = (value: Character) => {
    const next = current(value, data)
    return getDeclaredFeatOptionPool(
      next.effectiveCharacter,
      feat,
      catalogs,
      next.effectiveAbilityScores,
    ).map(({ name }) => name)
  }
  expect(authority.effectiveAbilityScores.intelligence).toBe(expected)
  expect(pool(selected).includes('Footwork')).toBe(expected >= minimum)
  const picks = { optionalFeatures: [`Footwork|${source}`] }
  if (expected < minimum) {
    expect(() => confirmFeatOptionsCommand(selected, target, {}, picks, authority)).toThrow()
    return
  }
  const saved = applyCharacterCommandResult(
    selected,
    confirmFeatOptionsCommand(selected, target, {}, picks, authority),
  )
  const reopened = parseCharacterData(JSON.parse(JSON.stringify(saved))).data!
  const names = (value: Character) =>
    current(value, data).effectiveCharacter.features.map(({ name }) => name)
  const active = current(reopened, data)
  expect(names(reopened)).toContain('Footwork')
  expect(
    getFeatSetupStatus(
      reopened,
      active.effectiveCharacter,
      target,
      data.feats,
      catalogs,
      active.lookups,
      active.effectiveAbilityScores,
    ).complete,
  ).toBe(true)
  const setupIssues = (value: Character) => {
    const next = current(value, data)
    return getCharacterReadiness(value, {
      calculation: next.context,
      featsByKey: next.lookups.featsByKey,
    }).blockingIssues.filter(({ id }) => id.startsWith('feat:setup:'))
  }
  expect(setupIssues(reopened)).toEqual([])
  const withdrawn = {
    ...reopened,
    asiChoices: [],
    manualEffects: [],
    variantRules: { ...reopened.variantRules, allowAbilityScoresAbove20: false },
  }
  expect(pool(withdrawn)).not.toContain('Footwork')
  expect(names(withdrawn)).not.toContain('Footwork')
  expect(setupIssues(withdrawn)).toHaveLength(1)
  expect(reopened.specialFeats?.[0].options?.optionalFeatures).toEqual(picks.optionalFeatures)
  expect(names({ ...reopened, allowedSources: [] })).not.toContain('Footwork')
  expect(names(reopened)).toContain('Footwork')
})

test('withdrawing a 2014 race bonus rechecks projected feat options and preserves an independent same-name feature', () => {
  const raw = {
    ...document(),
    _meta: { ...homebrewPackFixture._meta, edition: 'classic' },
    race: [
      {
        name: 'Field Kin',
        source,
        ability: [{ int: 2 }],
        size: ['M'],
        speed: 30,
        entries: ['Your Intelligence score increases by 2.'],
      },
    ],
  }
  Object.assign(raw.optionalfeature[0], { prerequisite: [{ ability: [{ int: 12 }] }] })
  raw.feat[1].optionalfeatureProgression![0].progression = { '*': 1 }
  const data = catalog(raw)
  const race = data.races[0]
  const manual = makeSourceTag('manual', 'Independent study', 'fixed')
  const draft = makeCharacterFixture({
    ...actor(),
    originSystem: '2014',
    features: [
      {
        id: 'manual-study',
        name: 'Footwork',
        source: 'manual',
        description: 'Independent benefit',
      },
    ],
  })
  draft.provenance = addGrant(draft.provenance, 'features', 'Footwork', manual)
  const opening = applyCharacterCommandResult(
    draft,
    applyRaceSelectionCommand(draft, draft.provenance, race, undefined, 0, () => []),
  )
  const target = { name: 'Extra Techniques', source, selectionKind: 'bonus' as const }
  const selected = applyCharacterCommandResult(
    opening,
    replaceBonusFeatSelectionsCommand(opening, opening.provenance, [target]),
  )
  const saved = applyCharacterCommandResult(
    selected,
    confirmFeatOptionsCommand(
      selected,
      target,
      {},
      { optionalFeatures: [`Footwork|${source}`] },
      current(selected, data),
    ),
  )
  const decoded = parseCharacterData(JSON.parse(JSON.stringify(saved)))
  expect(decoded.error).toBeNull()
  const reopened = decoded.data!
  const projected = (value: typeof data) => current(reopened, value)
  expect(projected(data).effectiveAbilityScores.intelligence).toBe(12)
  const unavailable = projected({ ...data, races: [] })
  expect(unavailable.effectiveAbilityScores.intelligence).toBe(10)
  expect(
    unavailable.effectiveCharacter.features.filter(({ id }) =>
      id.startsWith('["declared-feat-option",'),
    ),
  ).toEqual([])
  expect(
    unavailable.effectiveCharacter.features.find(({ id }) => id === 'manual-study')?.name,
  ).toBe('Footwork')
  expect(unavailable.effectiveCharacter.provenance.features.footwork).toEqual([manual])
  expect(
    projected(data).effectiveCharacter.features.some(({ id }) =>
      id.startsWith('["declared-feat-option",'),
    ),
  ).toBe(true)
  expect(reopened.provenance.abilityBonuses).toHaveLength(1)
})

test('authority-only Creator setup uses the race draft scores rather than a later origin draft', () => {
  const raw = {
    ...document(),
    _meta: { ...homebrewPackFixture._meta, edition: 'classic' },
  }
  Object.assign(raw.optionalfeature[0], {
    featureType: ['FM:INT'],
    prerequisite: [{ ability: [{ int: 13 }] }],
  })
  Object.assign(raw.feat[1].optionalfeatureProgression![0], {
    featureType: ['FM:INT'],
    progression: { '*': 1 },
  })
  const data = catalog(raw)
  const race = makeRaceFixture({
    name: 'Custom Lineage',
    source: 'TCE',
    ability: [],
    feats: [{ any: 1 }],
  })
  data.races = [race]
  data.sources = [
    ...data.sources,
    { name: "Tasha's Cauldron of Everything", abbreviation: 'TCE', group: 'core' },
  ]
  const authority = { ...data, lookups: buildGameDataLookups(data) }
  const initial = makeCharacterFixture({
    ...actor(),
    originSystem: '2014',
    allowedSources: ['TCE', 'HB-BUNDLE:FIELD'],
  })
  const racial = applyCharacterCommandResult(
    initial,
    applyRaceSelectionCommand(initial, initial.provenance, race, undefined, 0, () => []),
  )
  const choice = racial.provenance.choices.find(({ domain }) => domain === 'feats')!
  const selected = applyCharacterCommandResult(
    racial,
    resolveFeatChoiceCommand(
      racial,
      racial.provenance,
      choice.id,
      data.feats.find(({ name }) => name === 'Extra Techniques')!,
    ),
  )
  const boosted: Character = {
    ...selected,
    manualEffects: [
      {
        id: 'creator-int',
        label: 'Intelligence adjustment',
        target: { kind: 'ability-score', ability: 'intelligence' },
        operation: { kind: 'add', value: 3 },
        source: { kind: 'manual', name: 'User adjustment' },
      },
    ],
  }
  const groups = (raceDraft: Character, laterDraft: Character) =>
    getCreatorChoiceGroups(
      raceDraft,
      filterCharacterGameData(authority, {
        originSystem: raceDraft.originSystem,
        allowedSources: raceDraft.allowedSources,
      }),
      'race',
      { authority, effective: laterDraft },
    )
  expect(current(selected, data).effectiveAbilityScores.intelligence).toBe(10)
  expect(current(boosted, data).effectiveAbilityScores.intelligence).toBe(13)
  const unavailable = groups(selected, boosted)
  expect(unavailable.choices.find(({ id }) => id === choice.id)?.selectedRefs?.[0].name).toBe(
    'Extra Techniques',
  )
  expect(unavailable.pendingChoices.has(choice.id)).toBe(false)
  expect(groups(boosted, selected).pendingChoices.has(choice.id)).toBe(true)
})

test('derived Homebrew intent rejects materialized proficiency grants for every saved owner kind', () => {
  const options = { skills: ['arcana'], deriveGrantsFromHomebrew: true as const }
  const feat = { id: 'custom-feat', name: 'Field Training', source, description: '', options }
  const initial = actor()
  const ordinary = {
    ...initial,
    feats: [feat],
    provenance: addGrant(initial.provenance, 'feats', feat.name, {
      ...makeSourceTag('manual', feat.name, 'choice', source),
      grantVariant: 'selection:ordinary',
    }),
  }
  const bonus = {
    ...initial,
    specialFeats: [feat],
    provenance: addGrant(initial.provenance, 'feats', feat.name, {
      ...makeSourceTag('manual', feat.name, 'choice', source),
      grantVariant: 'selection:bonus',
    }),
  }
  const fixed = {
    ...initial,
    provenance: applyFeatGrantBlocks(
      initial.provenance,
      [{ [`${feat.name}|${source}`]: true }],
      'background',
      'Field Camp',
      source,
    ),
    fixedFeatOptions: { [getFixedFeatOptionKey(feat.name, source)]: options },
  }
  const classOwned = {
    ...initial,
    classFeatChoices: [
      {
        id: 'field-feats',
        className: 'Field Scholar',
        classSource: source,
        progressionName: 'Training',
        categories: ['G'],
        feats: [feat],
      },
    ],
  }
  const origin = {
    ...initial,
    provenance: {
      ...initial.provenance,
      choices: [
        {
          id: 'field-origin',
          domain: 'feats' as const,
          sourceTag: makeSourceTag('background', 'Field Camp', 'placeholder', source),
          chooseCount: 1,
          optionPool: [],
          selected: [feat.name],
          selectedRefs: [{ name: feat.name, source, options }],
          status: 'resolved' as const,
        },
      ],
    },
  }
  for (const saved of [ordinary, bonus, fixed, classOwned, origin]) {
    expect(getInvalidFeatSelectionPaths(saved)).toEqual([])
    const owner = getFeatSetupOwners(saved, [])[0]
    expect(owner).toBeDefined()
    const injected = {
      ...saved,
      proficiencies: { ...saved.proficiencies, skills: ['arcana'] },
      provenance: addGrant(
        saved.provenance,
        'skills',
        'arcana',
        getFeatOptionSourceTag(owner.target),
      ),
    }
    expect(getInvalidFeatSelectionPaths(injected)).toContainEqual([
      'provenance',
      'proficiencies',
      'skills',
      'arcana',
      0,
    ])
  }
})

test('v19 derived choices transfer as inert intent and cannot be disguised as v17 or v18 materialized saves', () => {
  const data = catalog(),
    opening = actor(),
    target = { name: 'Field Training', source, selectionKind: 'bonus' as const }
  const selected = applyCharacterCommandResult(
    opening,
    replaceBonusFeatSelectionsCommand(opening, opening.provenance, [target]),
  )
  const saved = applyCharacterCommandResult(
    selected,
    confirmFeatOptionsCommand(
      selected,
      target,
      {},
      { abilityScore: 'int', skills: ['arcana'] },
      current(selected, data),
    ),
  )
  for (const download of [prepareCharacterDownload(saved), prepareLibraryDownload([saved])]) {
    const imported = decodeCharacterImport(download.text, download.filename)
    expect(imported.failures).toEqual([])
    const reopened = parseCharacterData(imported.characters[0].character)
    expect(reopened.data?.specialFeats?.[0].options).toMatchObject({
      skills: ['arcana'],
      deriveGrantsFromHomebrew: true,
    })
    expect(reopened.data?.proficiencies.skills).not.toContain('arcana')
  }
  for (const schemaVersion of [17, 18])
    expect(parseCharacterData({ ...saved, schemaVersion }).data).toBeNull()
  const injected = {
    ...saved,
    proficiencies: { ...saved.proficiencies, skills: ['arcana'] },
    provenance: addGrant(saved.provenance, 'skills', 'arcana', getFeatOptionSourceTag(target)),
  }
  expect(characterPersistenceSchema.safeParse(injected).success).toBe(false)
  const unmarked = structuredClone(saved)
  delete unmarked.specialFeats![0].options!.deriveGrantsFromHomebrew
  expect(characterPersistenceSchema.safeParse(unmarked).success).toBe(false)
})

test.each([
  'fixed',
  'chosen',
] as const)('core Expertise uses a %s Homebrew foundation without persisting derived Homebrew grants', (foundation) => {
  const definition = document()
  const training = definition.feat[0]
  const extended = {
    ...definition,
    feat: [
      {
        ...training,
        skillProficiencies:
          foundation === 'chosen'
            ? [{ choose: { from: ['arcana'], count: 1 }, 'animal handling': true }]
            : [{ arcana: true, 'animal handling': true }],
        expertise: [{ anyProficientSkill: 1 }],
      },
      definition.feat[1],
    ],
  }
  const preview = prepareHomebrewPack(JSON.stringify(extended), base, [], undefined, true)
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  // Use the same canonical bundle producer as catalog(), retaining the extended feat declaration.
  const data = catalog()
  data.feats = preview.data.feats
  const expert = (
    JSON.parse(readFileSync('tests/fixtures/expertiseFeatSources.json', 'utf8')) as Feat5e[]
  ).find((row) => row.name === 'Skill Expert' && row.source === 'TCE')!
  data.feats = [...data.feats, expert]
  data.sources.push({ abbreviation: 'TCE', name: 'Tasha', group: 'supplement' })
  const coreOnly = {
    ...base,
    feats: [expert],
    sources: [...base.sources, { abbreviation: 'TCE', name: 'Tasha', group: 'supplement' }],
  }
  const opening = { ...actor(), allowedSources: ['HB-BUNDLE:FIELD', 'TCE'] }
  const homebrew = { name: 'Field Training', source, selectionKind: 'bonus' as const }
  const core = { name: 'Skill Expert', source: 'TCE', selectionKind: 'bonus' as const }
  let saved = applyCharacterCommandResult(
    opening,
    replaceBonusFeatSelectionsCommand(opening, opening.provenance, [homebrew, core]),
  )
  saved = applyCharacterCommandResult(
    saved,
    confirmFeatOptionsCommand(
      saved,
      homebrew,
      {},
      {
        abilityScore: 'int',
        expertiseSkill: 'animal handling',
        ...(foundation === 'chosen' && { skills: ['arcana'] }),
      },
      current(saved, data),
    ),
  )
  saved = applyCharacterCommandResult(
    saved,
    confirmFeatOptionsCommand(
      saved,
      core,
      {},
      { abilityScore: 'wis', skills: ['history'], expertiseSkill: 'arcana' },
      current(saved, data),
    ),
  )
  const reopened = parseCharacterData(JSON.parse(JSON.stringify(saved)))
  expect(reopened.error).toBeNull()
  expect(saved.proficiencies.skills).not.toContain('arcana')
  expect(current(saved, data).context.effectiveCharacter.proficiencies.expertise).toContain(
    'arcana',
  )
  expect(
    current({ ...saved, allowedSources: ['TCE'] }, data).context.effectiveCharacter.proficiencies
      .expertise,
  ).not.toContain('arcana')
  expect(current(saved, coreOnly).context.effectiveCharacter.proficiencies.expertise).not.toContain(
    'arcana',
  )
  expect(current(saved, data).context.effectiveCharacter.proficiencies.expertise).toEqual(
    expect.arrayContaining(['arcana', 'animal handling']),
  )
  const options = saved.specialFeats!.find((row) => row.name === core.name)!.options!
  saved = applyCharacterCommandResult(
    saved,
    confirmFeatOptionsCommand(
      saved,
      core,
      options,
      { ...options, skills: ['nature'] },
      current(saved, data),
    ),
  )
  expect(parseCharacterData(JSON.parse(JSON.stringify(saved))).error).toBeNull()
  expect(saved.proficiencies.skills).not.toContain('arcana')
  const independent = {
    ...saved,
    proficiencies: { ...saved.proficiencies, skills: [...saved.proficiencies.skills, 'arcana'] },
    provenance: addGrant(
      saved.provenance,
      'skills',
      'arcana',
      makeSourceTag('manual', 'Independent training', 'fixed'),
    ),
  }
  expect(
    current({ ...independent, allowedSources: ['TCE'] }, data).context.effectiveCharacter
      .proficiencies.expertise,
  ).toContain('arcana')
})

test('Homebrew structured skill counts override prose and gaming groups retain their setup label', () => {
  const definition = document()
  const training = definition.feat[0]
  const preview = prepareHomebrewPack(
    JSON.stringify({
      ...definition,
      feat: [
        {
          ...training,
          skillProficiencies: [{ any: 1 }],
          toolProficiencies: [{ anyGamingSet: 1 }],
          entries: [
            'You have proficiency in two skills of your choice.',
            'In addition, choose one skill you have proficiency in. You gain {@variantrule Expertise|XPHB} in that skill. Whenever you finish a {@variantrule Long Rest|XPHB}, you can change your choice for this benefit.',
          ],
        },
      ],
    }),
    base,
    [],
    undefined,
    true,
  )
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  const feat = preview.data.feats.find(({ name }) => name === training.name)!
  expect(getFeatSkillChoiceBlocks(feat)).toEqual([{ count: 1, pool: [] }])
  expect(deriveFeatOptionSteps(feat)).toContainEqual(
    expect.objectContaining({ domain: 'tools', count: 1, label: 'Choose 1 gaming set' }),
  )
})
