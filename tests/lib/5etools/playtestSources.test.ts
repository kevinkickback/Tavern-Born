import { expect, test } from 'vitest'
import {
  admitSavedPlaytestSources,
  filterPlaytestSourceDependencies,
  qualifyPlaytestSourceCatalog,
} from '@/lib/playtestSources'
import { makeClassFixture, makeGameDataFixture } from '../../fixtures/gameDataFixtures'

const earlier = 'XUA2024Artificer'
const eberron = 'XUA2025EberronUpdates'
const horror = 'XUA2025HorrorSubclasses'
const enabled = ['XPHB', earlier.toUpperCase(), eberron.toUpperCase(), horror.toUpperCase()]
const selected = {
  name: 'Artificer',
  source: eberron,
  levels: 3,
  subclass: 'Reanimator',
  subclassSource: horror,
}

test('reopens an old combined cache without enabling a reference-only source', () => {
  const catalog = makeGameDataFixture({
    classes: [
      makeClassFixture({ name: 'Artificer', source: earlier }),
      makeClassFixture({
        name: 'Artificer',
        source: eberron,
        subclasses: [
          {
            ...selected,
            name: 'Reanimator',
            shortName: 'Reanimator',
            source: horror,
            className: 'Artificer',
            classSource: eberron,
          },
        ],
      }),
    ],
    sources: [{ abbreviation: 'UAREFERENCE', name: 'Reference', group: 'prerelease' }],
  })
  const qualified = qualifyPlaytestSourceCatalog(catalog)
  expect(
    qualified.sources.find(({ abbreviation }) => abbreviation === horror.toUpperCase()),
  ).toMatchObject({ group: 'playtest', hasCharacterOptions: true, minimumRuleset: '2024' })
  expect(filterPlaytestSourceDependencies([...enabled, 'UAREFERENCE'], qualified.sources)).toEqual(
    enabled,
  )
  expect(
    filterPlaytestSourceDependencies(
      enabled.filter((id) => id !== earlier.toUpperCase()),
      qualified.sources,
    ),
  ).toEqual(['XPHB'])
})

test('preserves a previously selected exact printing and excludes a bare legacy playtest ID', () => {
  expect(
    admitSavedPlaytestSources({ allowedSources: enabled, classProgression: [] }).allowedSources,
  ).toEqual(['XPHB'])
  expect(
    admitSavedPlaytestSources({ allowedSources: enabled, classProgression: [selected] })
      .allowedSources,
  ).toEqual(enabled)
  expect(
    admitSavedPlaytestSources({
      allowedSources: enabled,
      classProgression: [{ ...selected, name: 'Wizard' }],
    }).allowedSources,
  ).toEqual(['XPHB'])
})
