import { expect, test } from 'vitest'
import { createEmptyGameData } from '@/lib/5etools/emptyGameData'
import { filterCharacterGameData, filterGameData } from '@/lib/5etools/filterGameData'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { asObject } from '@/lib/5etools/parsers/shared'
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
import { makeClassFixture } from '../fixtures/gameDataFixtures'
import { homebrewCreatureFixture } from '../fixtures/homebrewPackFixture'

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

test('generic source requests preserve omitted edition and cache boundaries without adding character core sources', () => {
  const { data } = fixture()
  const sources = ['PHB', 'XPHB', 'TCE', 'External']
  const catalog = {
    ...data,
    spells: sources.map((source) => ({ ...data.spells[0], name: source, source })),
  }
  const requested = [' xphb ']
  const generic = filterGameData(catalog, { allowedSources: requested })
  expect(generic.spells.map((row) => row.source)).toEqual(['XPHB'])
  expect(
    filterGameData(catalog, { allowedSources: ['XPHB'], originSystem: '2014' }).spells,
  ).toEqual([])
  expect(filterGameData(catalog, { allowedSources: ['XPHB'] })).toBe(generic)
  expect(
    filterGameData(catalog, { allowedSources: ['External'] }).spells.map((row) => row.source),
  ).toEqual(['External'])
  expect(filterGameData(catalog, { allowedSources: ['Missing'] }).spells).toEqual([])
  expect(filterGameData(catalog, {}).spells).toHaveLength(4)
  expect(filterGameData(catalog, { allowedSources: [] }).spells).toHaveLength(4)
  expect(
    filterCharacterGameData(catalog, { allowedSources: [] }).spells.map((row) => row.source),
  ).toEqual(['PHB'])
  const replaced = { ...catalog, spells: [{ ...catalog.spells[1], name: 'Replacement' }] }
  expect(filterGameData(replaced, { allowedSources: ['XPHB'] }).spells[0].name).toBe('Replacement')
  expect(requested).toEqual([' xphb '])
  expect(catalog.spells.map((row) => row.source)).toEqual(sources)
})

test('omitted-edition admission retains revised exact bundle roots and legacy aliases without admitting siblings', () => {
  const { data, library } = fixture()
  const revised: HomebrewLibrary = {
    ...library,
    origins: library.origins!.map((origin) => {
      const document = JSON.parse(origin.document)
      document._meta.edition = 'one'
      return { ...origin, document: JSON.stringify(document) }
    }),
    entries: library.entries!.map((entry) => ({
      ...entry,
      row: { ...asObject(entry.row), edition: 'one' },
    })),
  }
  const projected = projectHomebrewBundles({ ...data, sources: [] }, revised)
  expect(projected.sources.find((row) => row.abbreviation === 'CUSTOM')?.minimumRuleset).toBe(
    '2024',
  )
  const selected = { allowedSources: ['HB-BUNDLE:X'] }
  expect(filterGameData(projected, selected).spells.map((row) => row.name)).toEqual(['A'])
  expect(filterGameData(projected, { ...selected, originSystem: '2014' }).spells).toEqual([])
  expect(
    filterGameData(projected, { ...selected, originSystem: '2024' }).spells.map((row) => row.name),
  ).toEqual(['A'])
  expect(filterGameData(projected, { allowedSources: ['CUSTOM'] }).spells).toEqual([])
  expect(filterGameData(projected, { allowedSources: [] }).spells).toEqual([])
  expect(filterGameData(projected, {}).spells.map((row) => row.name)).toEqual(['A', 'B'])
  const aliased = projectHomebrewBundles(
    { ...data, sources: [] },
    { ...revised, legacySourceBundles: { CUSTOM: 'x' } },
  )
  expect(
    filterGameData(aliased, { allowedSources: [' custom '] }).spells.map((row) => row.name),
  ).toEqual(['A'])
  expect(filterGameData(projected, selected).spells.map((row) => row.name)).toEqual(['A'])
})

test.each([
  {
    edition: '2014' as const,
    requested: ['XPHB'],
    legacy: false,
    item: 'Classic SRD',
    monster: 'MM',
  },
  {
    edition: '2024' as const,
    requested: ['PHB'],
    legacy: true,
    item: 'Revised SRD',
    monster: 'XMM',
  },
  { edition: undefined, requested: [' '], legacy: false, item: undefined, monster: 'MM' },
])('a nonempty rejected source policy keeps only established exceptions for $edition', ({
  edition,
  requested,
  legacy,
  item,
  monster,
}) => {
  const row = { name: 'Unselected', source: 'TCE' }
  const data = {
    ...createEmptyGameData(),
    races: [row, { name: 'Half-Elf', source: 'PHB' }],
    classes: [makeClassFixture({ source: 'TCE' })],
    feats: [row, { name: 'Linguist', source: 'PHB' }],
    backgrounds: [row],
    spells: [{ ...fixture().data.spells[0], source: 'TCE' }],
    psionics: [{ ...row, type: 'D' }],
    classFeatures: [{ ...row, className: 'Wizard', classSource: 'TCE', level: 1, entries: [] }],
    optionalfeatures: [row],
    languages: [row],
    itemMasteries: [{ ...row, entries: [] }],
    items: [
      { ...row, type: 'G' },
      { name: 'Classic SRD', source: 'DMG', type: 'G', srd: true },
      { name: 'Revised SRD', source: 'XDMG', type: 'G', srd52: true },
    ],
    itemsBase: [{ ...row, type: 'G' }],
    creatures: ['MM', 'XMM', 'TCE'].map((source) => ({ ...row, source })),
    organizations: [{ ...row, description: 'Reference' }],
    actions: [{ name: 'Reference', source: 'TCE' }],
    sources: [{ abbreviation: 'TCE', name: 'Tasha', group: 'supplement' }],
  }
  const view = filterGameData(data, { allowedSources: requested, originSystem: edition })
  for (const family of [
    'classes',
    'backgrounds',
    'spells',
    'psionics',
    'classFeatures',
    'optionalfeatures',
    'languages',
    'itemMasteries',
    'itemsBase',
  ] as const) {
    expect(view[family], family).toEqual([])
  }
  expect(view.races.map((row) => row.name)).toEqual(legacy ? ['Half-Elf'] : [])
  expect(view.feats.map((row) => row.name)).toEqual(legacy ? ['Linguist'] : [])
  expect(view.items.map((row) => row.name)).toEqual(item ? [item] : [])
  expect(view.creatures.map((row) => row.source)).toEqual([monster])
  expect(view.organizations).toBe(data.organizations)
  expect(view.actions).toBe(data.actions)
  expect(view.sources).toBe(data.sources)
})

test('bundle admission isolates same-source siblings, unions overlapping membership and retains raw descriptions without mechanical fallback', () => {
  const { data, library } = fixture()
  const creatures = ['Bull', 'Sibling Bull'].map((name) => ({
    ...homebrewCreatureFixture,
    name,
    source: 'Custom',
  }))
  data.creatures = creatures
  library.schemaVersion = 7
  library.entries!.push(
    ...creatures.map((row, index) => ({
      id: `creature-${index}`,
      originId: 'origin',
      family: 'monster' as const,
      row,
      approved: true,
    })),
  )
  for (const bundle of library.bundles!) bundle.entryIds.push('creature-0')
  data.psionics = ['Visible talent', 'Unbundled talent'].map((name) => ({
    name,
    source: 'Custom',
    type: 'T',
    entries: ['A thought.'],
  }))
  library.entries!.push(
    ...data.psionics.map((row, index) => ({
      id: `psionic-${index}`,
      originId: 'origin',
      family: 'psionic' as const,
      row,
      approved: true,
    })),
  )
  for (const bundle of library.bundles!) bundle.entryIds.push('psionic-0')
  const projected = projectHomebrewBundles(data, library)
  const view = filterCharacterGameData(projected, {
    allowedSources: ['HB-BUNDLE:X', 'HB-BUNDLE:Y'],
  })
  expect(view.creatures?.map(({ name }) => name)).toEqual(['Bull'])
  expect(view.psionics?.map(({ name }) => name)).toEqual(['Visible talent'])
  expect(filterCharacterGameData(projected, { allowedSources: [] }).psionics).toEqual([])
  expect(filterCharacterGameData(projected, { allowedSources: ['Custom'] }).psionics).toEqual([])
  expect(filterCharacterGameData(projected, { allowedSources: [] }).creatures).toEqual([])
  expect(filterCharacterGameData(projected, { allowedSources: ['Custom'] }).creatures).toEqual([])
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
  expect(saved.schemaVersion).toBe(7)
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
