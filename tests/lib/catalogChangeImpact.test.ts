import { expect, test } from 'vitest'
import {
  catalogChangedSources,
  characterMayUseChangedSources,
} from '@/lib/character/catalogChangeImpact'
import { captureCatalogCharacterHistory } from '@/lib/character/catalogCharacterHistory'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture, makeRaceFixture } from '../fixtures/gameDataFixtures'

test('source impact retains disabled physical references and encoded provenance while skipping unrelated characters', () => {
  const base = makeGameDataFixture({ races: [makeRaceFixture({ source: 'HB-EXACT' })] })
  const next = { ...base, races: [] }
  const changes = catalogChangedSources(base, next)
  const unrelated = makeCharacterFixture({
    allowedSources: ['PHB'],
    portrait: 'data:image/png;base64,HB-EXACT',
  })
  const disabled = makeCharacterFixture({ raceSource: 'HB-EXACT', allowedSources: [] })
  const provenance = makeCharacterFixture()
  provenance.provenance.proficiencies.skills.arcana = [
    {
      sourceType: 'feat',
      sourceName: 'Retained',
      sourceRef: 'HB-EXACT',
      grantType: 'fixed',
      label: 'Retained',
    },
  ]
  expect(changes).toEqual(['HB-EXACT'])
  expect(characterMayUseChangedSources(unrelated, changes)).toBe(false)
  expect(characterMayUseChangedSources(disabled, changes)).toBe(true)
  expect(characterMayUseChangedSources(provenance, changes)).toBe(true)
  expect(catalogChangedSources(next, base)).toEqual(changes)
})

test('membership and source compatibility changes select their owners; unscoped global data falls back to everyone', () => {
  const base = makeGameDataFixture({
    homebrewActivation: {
      sourceIds: ['HB-EXACT'],
      owners: {},
      bundles: { 'HB-BUNDLE:PACK': ['one'] },
    },
    sources: [{ abbreviation: 'HB-EXACT', name: 'Exact', group: 'homebrew' }],
  })
  const next = {
    ...base,
    homebrewActivation: { ...base.homebrewActivation!, bundles: { 'HB-BUNDLE:PACK': [] } },
  }
  const changed = catalogChangedSources(base, next)
  expect(
    characterMayUseChangedSources(
      makeCharacterFixture({ allowedSources: ['HB-BUNDLE:PACK'] }),
      changed,
    ),
  ).toBe(true)
  expect(
    characterMayUseChangedSources(makeCharacterFixture({ allowedSources: ['PHB'] }), changed),
  ).toBe(false)
  expect(
    catalogChangedSources(base, {
      ...base,
      sources: [{ ...base.sources[0], minimumRuleset: '2024' }],
    }),
  ).toEqual(['HB-EXACT'])
  const global = catalogChangedSources(base, { ...base, skills: [{ name: 'Global rule' }] })
  expect(global).toBeUndefined()
  expect(characterMayUseChangedSources(makeCharacterFixture(), global)).toBe(true)
  expect(catalogChangedSources(base, structuredClone(base))).toEqual([])
})

test('implicit core sources and catalog selector aliases participate in impact even without literal saved source references', () => {
  const actor = makeCharacterFixture({
    originSystem: '2024',
    classProgression: [],
    allowedSources: [],
    race: '',
    raceSource: '',
    background: '',
    backgroundSource: '',
  })
  expect(characterMayUseChangedSources(actor, ['XPHB'])).toBe(true)
  const sources = makeGameDataFixture({
    sources: [
      {
        abbreviation: 'HB-BUNDLE:P',
        name: 'Pack',
        group: 'homebrew',
        homebrewSourceIds: ['EXACT-ORIGIN'],
      },
    ],
  })
  expect(
    characterMayUseChangedSources(
      { ...actor, allowedSources: ['HB-BUNDLE:P'] },
      ['EXACT-ORIGIN'],
      [sources],
    ),
  ).toBe(true)
  expect(characterMayUseChangedSources({ ...actor, allowedSources: undefined }, ['OTHER'])).toBe(
    true,
  )
})

test('escaped disabled retained source identities preserve withdrawal and exact restoration history', async () => {
  const source = 'R"Q'
  const before = makeGameDataFixture({ races: [makeRaceFixture({ name: 'Retained', source })] })
  const after = { ...before, races: [] }
  const actor = makeCharacterFixture({ race: 'Retained', raceSource: source, allowedSources: [] })
  const compare = async (a: typeof before, b: typeof before) => {
    const candidates = [actor].filter((character) =>
      characterMayUseChangedSources(character, catalogChangedSources(a, b), [a, b]),
    )
    expect(candidates).toEqual([actor])
    return (
      await captureCatalogCharacterHistory(
        { data: a, contentFingerprint: 'before' },
        { data: b, contentFingerprint: 'after' },
        candidates,
        async () => {},
      )
    ).get(actor)
  }
  expect(await compare(before, after)).toContainEqual(
    expect.objectContaining({
      kind: 'catalog-reference-status',
      reference: { kind: 'race', name: 'Retained', source },
      before: true,
      after: false,
    }),
  )
  expect(await compare(after, before)).toContainEqual(
    expect.objectContaining({
      kind: 'catalog-reference-status',
      reference: { kind: 'race', name: 'Retained', source },
      before: false,
      after: true,
    }),
  )
})
