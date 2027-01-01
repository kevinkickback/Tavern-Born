// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { createEmptyGameData } from '@/lib/5etools/emptyGameData'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { buildGameDataLookups, buildRaceLookup } from '@/lib/5etools/lookups'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { applyManualProficiencyCommand } from '@/lib/character/commands/equipmentCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import { applyRaceSelectionCommand } from '@/lib/character/commands/raceCommands'
import { projectHomebrewBundles } from '@/lib/homebrew/bundleActivation'
import { projectHomebrewCharacterMechanics } from '@/lib/homebrew/characterMechanics'
import type { Feat5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { homebrewRacialPackFixture } from '../fixtures/homebrewPackFixture'
import { createCurrentCharacterSheetViewModel } from '../fixtures/pdfTemplates'

test('normalized imported child identities keep current racial facts and suspend only unavailable owned grants', () => {
  const parent = homebrewRacialPackFixture.race[0]
  const child = homebrewRacialPackFixture.subrace[0]
  const document = JSON.stringify(homebrewRacialPackFixture)
  const prepared = prepareHomebrewPack(document, createEmptyGameData(), [], undefined, true)
  if (!prepared.ok) throw new Error(JSON.stringify(prepared.issues))
  const currentParent = prepared.data.races.find((row) => row.name === parent.name)!
  const currentChild = currentParent.subraces!.find((row) => row.name === child.name)!
  const base = makeCharacterFixture({
    race: '',
    raceSource: '',
    subrace: undefined,
    subraceSource: undefined,
    originSystem: '2014',
    allowedSources: ['HB-BUNDLE:ALL'],
  })
  let saved = applyCharacterCommandResult(
    base,
    applyRaceSelectionCommand(base, base.provenance, currentParent, currentChild, 0, () => []),
  )
  saved = applyCharacterCommandResult(
    saved,
    applyManualProficiencyCommand(saved, saved.provenance, 'skills', 'insight', true),
  )
  const canonical = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(saved)))
  saved.subrace = ' tide CHILD '
  saved.subraceSource = ' marshhb '
  for (const owners of Object.values(saved.provenance.proficiencies.skills)) {
    for (const tag of owners)
      if (tag.sourceType === 'subrace') {
        tag.sourceName = ' TIDE child '
        tag.sourceRef = ' MARSHhb '
      }
  }
  const imported = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(saved)))
  const data = projectHomebrewBundles(prepared.data, {
    schemaVersion: 5,
    revision: 'marsh',
    packs: [],
    origins: [
      {
        id: 'marsh',
        filename: 'marsh.json',
        sources: [{ id: 'MarshHB', name: 'Marsh people', version: '1' }],
        document,
      },
    ],
    entries: [
      { id: 'parent', originId: 'marsh', family: 'race', row: parent, approved: true },
      { id: 'child', originId: 'marsh', family: 'subrace', row: child, approved: true },
    ],
    bundles: [
      {
        id: 'all',
        name: 'All',
        description: '',
        entryIds: ['parent', 'child'],
        referenceOriginIds: [],
      },
      {
        id: 'parent',
        name: 'Parent only',
        description: '',
        entryIds: ['parent'],
        referenceOriginIds: [],
      },
    ],
    deletedEntries: [],
  })
  data.lookups = buildGameDataLookups(data)
  const calculate = (character: typeof imported) =>
    getCachedCharacterCalculationContext(
      character,
      filterCharacterGameData(data, {
        allowedSources: character.allowedSources,
        originSystem: character.originSystem,
      }),
      data.lookups,
    )
  const before = JSON.stringify(imported)
  const active = calculate(imported)
  expect(active.raceResolution.subraceData?.name).toBe('Tide Child')
  expect(active.effectiveCharacter.proficiencies.skills).toEqual(
    expect.arrayContaining(['insight', 'perception']),
  )
  expect(active.effectiveCharacter.movement.speeds).toMatchObject({ walk: 35, swim: 20 })
  expect(active.effectiveCharacter.visions).toContainEqual({ type: 'darkvision', range: 120 })
  const sheet = createCurrentCharacterSheetViewModel(imported, active.lookups.primary)
  expect(sheet.walkingSpeed).toBe(35)
  expect(sheet.visionSummary).toContain('120')
  for (const conflict of [{ raceName: 'Other parent' }, { raceSource: 'OTHER' }]) {
    const projected = projectHomebrewCharacterMechanics(canonical, {
      ...active.lookups.primary,
      racesByKey: buildRaceLookup([
        { ...currentParent, subraces: [] },
        { ...currentChild, raceName: parent.name, raceSource: parent.source, ...conflict },
      ]),
    })
    expect(projected.proficiencies.skills).not.toContain('perception')
    expect(projected.movement.speeds.walk).toBe(30)
  }
  const withoutChild = { ...imported, allowedSources: ['HB-BUNDLE:PARENT'] }
  const inactive = calculate(withoutChild)
  expect(inactive.raceResolution.subraceData).toBeUndefined()
  expect(inactive.effectiveCharacter.proficiencies.skills).not.toContain('perception')
  expect(inactive.effectiveCharacter.proficiencies.skills).toContain('insight')
  expect(inactive.effectiveCharacter.movement.speeds.walk).toBe(30)
  expect(inactive.effectiveCharacter.visions).toContainEqual({ type: 'darkvision', range: 60 })
  expect(calculate({ ...imported, allowedSources: [] }).effectiveCharacter.movement.speeds).toEqual(
    {},
  )
  expect(
    calculate({ ...withoutChild, allowedSources: ['HB-BUNDLE:ALL'] }).effectiveCharacter.movement
      .speeds,
  ).toMatchObject({ walk: 35, swim: 20 })
  expect(JSON.stringify(imported)).toBe(before)
})

test('unavailable Homebrew providers revoke official feat-option benefits without losing an independent copy or saved setup', () => {
  const skilled = (
    JSON.parse(readFileSync('resources/srd/data/feats.json', 'utf8')) as { feat: Feat5e[] }
  ).feat.find((row) => row.name === 'Skilled' && row.source === 'XPHB')!
  const base = createEmptyGameData()
  base.feats = [skilled]
  base.sources = [{ abbreviation: 'XPHB', name: 'Core', group: 'core' }]
  const preview = prepareHomebrewPack(
    JSON.stringify({
      _meta: {
        sources: [
          { json: 'ProviderHB', full: 'Provider HB', abbreviation: 'PHBrew', version: '1' },
        ],
        edition: 'one',
      },
      background: [
        {
          name: 'Study Background',
          source: 'ProviderHB',
          ability: [{ choose: { weighted: { from: ['str', 'con', 'wis'], weights: [2, 1] } } }],
          feats: [{ 'Skilled|XPHB': true }],
          entries: ['A background.'],
        },
      ],
    }),
    base,
    [],
    undefined,
    true,
  )
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  const background = preview.data.backgrounds[0]
  let saved = makeCharacterFixture({
    originSystem: '2024',
    race: '',
    raceSource: undefined,
    background: '',
    backgroundSource: undefined,
    classProgression: [],
    allowedSources: ['ProviderHB'],
  })
  saved = applyCharacterCommandResult(
    saved,
    applyBackgroundSelectionCommand(
      saved,
      saved.provenance,
      background,
      [],
      new Map(),
      {},
      undefined,
      true,
      [skilled],
    ),
  )
  saved = applyCharacterCommandResult(
    saved,
    commitFeatOptionsCommand(
      saved,
      saved.provenance,
      { name: 'Skilled', source: 'XPHB', fixedGrant: true },
      { skills: ['arcana', 'history', 'insight'] },
    ),
  )
  saved = applyCharacterCommandResult(
    saved,
    replaceBonusFeatSelectionsCommand(saved, saved.provenance, [
      { name: 'Skilled', source: 'XPHB' },
    ]),
  )
  saved = applyCharacterCommandResult(
    saved,
    commitFeatOptionsCommand(
      saved,
      saved.provenance,
      { name: 'Skilled', source: 'XPHB', selectionKind: 'bonus' },
      { skills: ['arcana', 'nature', 'religion'] },
    ),
  )
  const lookups = (active: boolean) => {
    const data = {
      ...base,
      backgrounds: active ? [background] : [],
      sources: [
        ...base.sources,
        {
          abbreviation: 'PROVIDERHB',
          name: 'HB provenance',
          group: 'homebrew',
          homebrewInternal: true as const,
          hasCharacterOptions: false,
        },
      ],
    }
    return {
      ...buildGameDataLookups(data),
      sourceCatalog: data.sources,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(data),
      featExpertiseFeats: data.feats,
    }
  }
  const before = lookups(true)
  const after = lookups(false)
  const active = createCharacterCalculationContext(saved, before, before)
  const inactive = createCharacterCalculationContext(saved, after, before)
  expect(inactive.background).toBeUndefined()
  expect(inactive.effectiveCharacter.proficiencies.skills.sort()).toEqual([
    'arcana',
    'nature',
    'religion',
  ])
  expect(inactive.character.fixedFeatOptions).toEqual(saved.fixedFeatOptions)
  expect(inactive.character.provenance).toEqual(active.character.provenance)
  expect(
    createCharacterCalculationContext(
      inactive.character,
      before,
      before,
    ).effectiveCharacter.proficiencies.skills.sort(),
  ).toEqual(['arcana', 'history', 'insight', 'nature', 'religion'])
})
