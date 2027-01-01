import { expect, test } from 'vitest'
import { createEmptyGameData } from '@/lib/5etools/emptyGameData'
import { filterCharacterGameData, filterGameData } from '@/lib/5etools/filterGameData'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import {
  catalogChangedSources,
  characterMayUseChangedSources,
} from '@/lib/character/catalogChangeImpact'
import { captureCatalogCharacterHistory } from '@/lib/character/catalogCharacterHistory'
import { createEmptyCharacter } from '@/lib/character/createCharacter'
import { buildRacialDefenseState } from '@/lib/character/racialDefenseState'
import { projectHomebrewBundles } from '@/lib/homebrew/bundleActivation'
import {
  applyHomebrewCollectionChange,
  homebrewCollection,
  materializeCollection,
} from '@/lib/homebrew/collectionModel'
import { getCatalogCharacterReadiness } from '@/lib/readiness/catalogCharacterReadiness'
import { normalizeSelectableAllowedSources } from '@/lib/sourceCompatibility'
import { readHomebrewLibrary, serializeHomebrewLibrary } from '@/lib/storage/homebrewLibrary'
import type { HomebrewLibrary } from '@/types/homebrew'

function fixture() {
  const spells = ['A', 'B'].map((name) => ({
    name,
    source: 'Custom',
    level: 1,
    school: 'A',
    time: [{ number: 1, unit: 'action' }],
    range: { type: 'point', distance: { type: 'feet', amount: 30 } },
    duration: [{ type: 'instant' }],
  }))
  const library: HomebrewLibrary = {
    schemaVersion: 5,
    revision: 'one',
    packs: [],
    origins: [
      {
        id: 'origin',
        filename: 'custom.json',
        sources: [{ id: 'Custom', name: 'Custom', version: '1' }],
        document: JSON.stringify({
          _meta: { sources: [{ json: 'Custom', full: 'Custom', version: '1' }] },
          spell: spells,
        }),
      },
    ],
    entries: spells.map((row, i) => ({
      id: String(i),
      originId: 'origin',
      family: 'spell',
      row,
      approved: true,
    })),
    bundles: [
      { id: 'x', name: 'X', description: '', entryIds: ['0'], referenceOriginIds: [] },
      { id: 'y', name: 'Y', description: '', entryIds: ['0'], referenceOriginIds: [] },
    ],
    deletedEntries: [],
  }
  const data = {
    ...createEmptyGameData(),
    spells,
    sources: [{ abbreviation: 'CUSTOM', name: 'Custom', group: 'homebrew' }],
  }
  data.lookups = buildGameDataLookups(data)
  return { data, library }
}

test('bundle admission isolates same-source siblings, unions overlapping membership and retains raw descriptions without mechanical fallback', () => {
  const { data, library } = fixture()
  const projected = projectHomebrewBundles(data, library)
  const view = filterCharacterGameData(projected, {
    allowedSources: ['HB-BUNDLE:X', 'HB-BUNDLE:Y'],
  })
  expect(view.spells.map(({ name, source }) => [name, source])).toEqual([['A', 'Custom']])
  expect(Object.keys(view.homebrewMechanicalLookups!.spellsByKey)).toEqual(['A|Custom'])
  expect(projected.lookups!.spellsByKey['B|Custom']).toBeDefined()
  const afterX = applyHomebrewCollectionChange(library, { kind: 'delete-bundle', id: 'x' })
  expect(
    filterCharacterGameData(projectHomebrewBundles(data, afterX), {
      allowedSources: ['HB-BUNDLE:X', 'HB-BUNDLE:Y'],
    }).spells.map((x) => x.name),
  ).toEqual(['A'])
  const afterY = applyHomebrewCollectionChange(afterX, {
    kind: 'members',
    id: 'y',
    entryIds: ['0'],
    remove: true,
  })
  expect(
    filterCharacterGameData(projectHomebrewBundles(data, afterY), {
      allowedSources: ['HB-BUNDLE:Y'],
    }).spells,
  ).toEqual([])
  expect(filterCharacterGameData(projected, { allowedSources: [] }).spells).toEqual([])
  expect(filterCharacterGameData(projected, {}).spells).toEqual([])
  expect(filterGameData(projected, {}).spells).toHaveLength(2)
})

test('v5 migration freezes partial legacy approvals into explicit bundles across save/reopen and new unbundled siblings', () => {
  const { data, library } = fixture()
  const legacy = { ...library, schemaVersion: 4 as const, bundles: [] }
  const migrated = homebrewCollection(legacy)
  const bundle = migrated.bundles[0]
  expect(bundle.entryIds).toEqual(['0', '1'])
  const next = applyHomebrewCollectionChange(migrated, {
    kind: 'members',
    id: bundle.id,
    entryIds: ['1'],
    remove: true,
  })
  const saved = readHomebrewLibrary(serializeHomebrewLibrary(next))!
  expect(saved.schemaVersion).toBe(5)
  expect(saved.bundles![0].entryIds).toEqual(['0'])
  const projected = projectHomebrewBundles(data, saved)
  expect(normalizeSelectableAllowedSources(['custom'], '2014', projected.sources)).toEqual([
    `HB-BUNDLE:${bundle.id}`.toUpperCase(),
  ])
  expect(
    filterCharacterGameData(projected, { allowedSources: ['custom'] }).spells.map((x) => x.name),
  ).toEqual(['A'])
})

test('disabling the last pack removes stored race benefits while retaining acknowledged identity and snapshots for re-enable', async () => {
  const { data, library } = fixture()
  const race = {
    name: 'Voyager',
    source: 'Custom',
    speed: 40,
    darkvision: 60,
    resist: ['acid'],
    ability: [{ str: 2 }],
  }
  data.races = [race]
  library.entries!.push({
    id: 'race',
    originId: 'origin',
    family: 'race',
    row: race,
    approved: true,
  })
  library.bundles![0].entryIds.push('race')
  data.lookups = buildGameDataLookups(data)
  const projected = projectHomebrewBundles(data, library)
  const actor = createEmptyCharacter({
    race: 'Voyager',
    raceSource: 'Custom',
    allowedSources: ['HB-BUNDLE:X'],
    movement: { speeds: { walk: 40 }, source: { kind: 'race', name: 'Voyager', source: 'Custom' } },
    visions: [{ type: 'darkvision', range: 60 }],
    racialDefenses: buildRacialDefenseState(race),
  })
  actor.proficiencies.skills = ['arcana']
  actor.provenance.proficiencies.skills.arcana = [
    {
      sourceType: 'race',
      sourceName: 'Voyager',
      sourceRef: 'Custom',
      grantType: 'fixed',
      label: 'Voyager',
    },
  ]
  actor.provenance.abilityBonuses.push({
    ability: 'strength',
    value: 2,
    sourceTag: {
      sourceType: 'race',
      sourceName: 'Voyager',
      sourceRef: 'Custom',
      grantType: 'fixed',
      label: 'Voyager',
    },
  })
  const removedMembership = applyHomebrewCollectionChange(library, {
    kind: 'members',
    id: 'x',
    entryIds: ['race'],
    remove: true,
  })
  const nextProjection = projectHomebrewBundles(data, removedMembership)
  const unrelated = createEmptyCharacter({ allowedSources: ['PHB'] })
  const characters = [actor, unrelated]
  const changes = catalogChangedSources(projected, nextProjection)
  const candidates = characters.filter((character) =>
    characterMayUseChangedSources(character, changes),
  )
  expect(candidates).toEqual([actor])
  const history = await captureCatalogCharacterHistory(
    { data: projected, contentFingerprint: 'race-enabled' },
    { data: nextProjection, contentFingerprint: 'race-disabled' },
    candidates,
    async () => {},
  )
  expect(history.get(actor)).toContainEqual(
    expect.objectContaining({
      kind: 'catalog-proficiency',
      domain: 'skills',
      name: 'arcana',
      before: true,
      after: false,
    }),
  )
  const calculate = (allowedSources: string[]) => {
    const character = { ...actor, allowedSources }
    const view = filterCharacterGameData(projected, character)
    return {
      view,
      calculation: getCachedCharacterCalculationContext(character, view, projected.lookups),
    }
  }
  const enabled = calculate(['HB-BUNDLE:X']).calculation
  expect(enabled.movement.speeds.walk).toBe(40)
  expect(enabled.abilityScores.total.strength).toBe(12)
  const { view, calculation: disabled } = calculate([])
  expect(disabled.movement.speeds.walk).toBeUndefined()
  expect(disabled.abilityScores.total.strength).toBe(10)
  expect(disabled.senses).toEqual([])
  expect(
    disabled.effects.declarations.some((effect) => effect.target.kind === 'damage-resistance'),
  ).toBe(false)
  expect(disabled.effectiveCharacter.proficiencies.skills).not.toContain('arcana')
  expect(disabled.character.race).toBe('Voyager')
  expect(disabled.character.movement).toEqual(actor.movement)
  expect(disabled.character.provenance).toEqual(actor.provenance)
  const readiness = getCatalogCharacterReadiness(
    { ...actor, allowedSources: [] },
    view,
    projected,
    {},
  )
  expect(readiness.issues.some((issue) => issue.id.startsWith('source:race:'))).toBe(true)
  expect(calculate(['HB-BUNDLE:X']).calculation.abilityScores.total.strength).toBe(12)
  let removed: typeof library | ReturnType<typeof applyHomebrewCollectionChange> =
    materializeCollection(homebrewCollection(library))
  for (const entry of library.entries!)
    removed = applyHomebrewCollectionChange(removed, { kind: 'delete-entry', id: entry.id })
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(removed))!
  expect(reopened.origins).toHaveLength(0)
  expect(reopened.retiredSources).toEqual([expect.objectContaining({ id: 'Custom' })])
  const empty = { ...data, races: [], spells: [], sources: [] }
  empty.lookups = buildGameDataLookups(empty)
  const unavailable = projectHomebrewBundles(empty, reopened)
  const cleared = getCachedCharacterCalculationContext(
    actor,
    filterCharacterGameData(unavailable, actor),
    unavailable.lookups,
  )
  expect(cleared.abilityScores.total.strength).toBe(10)
  expect(cleared.movement.speeds.walk).toBeUndefined()
  expect(cleared.effectiveCharacter.proficiencies.skills).not.toContain('arcana')
  expect(cleared.character.provenance).toEqual(actor.provenance)
  expect(() =>
    projectHomebrewBundles(
      {
        ...empty,
        sources: [{ abbreviation: 'Custom', name: 'Conflicting catalog', group: 'core' }],
      },
      reopened,
    ),
  ).toThrow('conflicts')
})
