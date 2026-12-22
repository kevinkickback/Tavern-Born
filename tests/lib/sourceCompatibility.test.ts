import { describe, expect, test } from 'vitest'
import {
  collectRevisedSourceAbbreviations,
  getEffectiveSources,
  getPlayablePlaytestPresetSources,
  getSourceCompatibility,
  normalizeAllowedSources,
  normalizeSelectableAllowedSources,
} from '@/lib/sourceCompatibility'
import { SOURCE_PRESETS } from '@/lib/sourcePresets'
import type { GameData, SourceBook } from '@/types/5etools'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

const sources: SourceBook[] = [
  { abbreviation: 'PHB', name: "Player's Handbook (2014)", group: 'core' },
  { abbreviation: 'XPHB', name: "Player's Handbook (2024)", group: 'core' },
  { abbreviation: 'DMG', name: "Dungeon Master's Guide (2014)", group: 'core' },
  { abbreviation: 'XDMG', name: "Dungeon Master's Guide (2024)", group: 'core' },
  { abbreviation: 'XGE', name: "Xanathar's Guide to Everything", group: 'supplement' },
  {
    abbreviation: 'EFA',
    name: 'Eberron: Forge of the Artificer',
    group: 'setting',
    minimumRuleset: '2024',
  },
]

describe('source compatibility', () => {
  test('the UA preset requires playable sources and compatible prerequisites', () => {
    const uaCatalog: SourceBook[] = [
      {
        abbreviation: 'UARACESOFRAVNICA',
        name: 'Races of Ravnica',
        group: 'playtest',
        hasCharacterOptions: true,
      },
      {
        abbreviation: 'UADOWNTIME',
        name: 'Downtime',
        group: 'playtest',
        hasCharacterOptions: false,
      },
      {
        abbreviation: 'XUA2024ARTIFICER',
        name: 'The Artificer',
        group: 'playtest',
        minimumRuleset: '2024',
        hasCharacterOptions: true,
      },
      {
        abbreviation: 'XUA2025EBERRONUPDATES',
        name: 'Eberron Updates',
        group: 'playtest',
        minimumRuleset: '2024',
        hasCharacterOptions: true,
      },
      {
        abbreviation: 'XUA2025HORRORSUBCLASSES',
        name: 'Horror Subclasses',
        group: 'playtest',
        minimumRuleset: '2024',
        hasCharacterOptions: true,
      },
    ]
    expect(getPlayablePlaytestPresetSources('2014', uaCatalog)).toEqual(['UARACESOFRAVNICA'])
    expect(getPlayablePlaytestPresetSources('2024', uaCatalog)).toEqual([
      'UARACESOFRAVNICA',
      'XUA2024ARTIFICER',
      'XUA2025EBERRONUPDATES',
      'XUA2025HORRORSUBCLASSES',
    ])
    expect(
      getPlayablePlaytestPresetSources(
        '2024',
        uaCatalog.map((source) =>
          source.abbreviation === 'XUA2024ARTIFICER'
            ? { ...source, hasCharacterOptions: false }
            : source,
        ),
      ),
    ).toEqual(['UARACESOFRAVNICA'])
  })

  test('keeps every current source preset compatible with both rulesets', () => {
    for (const preset of SOURCE_PRESETS) {
      expect(
        preset.abbreviations.every(
          (source) =>
            getSourceCompatibility(source, '2014').compatible &&
            getSourceCompatibility(source, '2024').compatible,
        ),
      ).toBe(true)
    }
  })

  test('keeps only the core printing that matches the character ruleset', () => {
    expect(normalizeAllowedSources(['PHB', 'XPHB', 'DMG', 'XDMG'], '2014', sources)).toEqual([
      'PHB',
      'DMG',
    ])
    expect(normalizeAllowedSources(['PHB', 'XPHB', 'DMG', 'XDMG'], '2024', sources)).toEqual([
      'XPHB',
      'XDMG',
    ])
  })

  test('allows legacy supplements for revised characters but not revised-only books for legacy characters', () => {
    expect(normalizeAllowedSources(['XGE', 'EFA'], '2014', sources)).toEqual(['XGE'])
    expect(normalizeAllowedSources(['XGE', 'EFA'], '2024', sources)).toEqual(['XGE', 'EFA'])
    expect(getSourceCompatibility(sources[5], '2014')).toEqual({
      compatible: false,
      reason: 'Requires the 2024 ruleset',
    })
  })

  test('adds exactly the matching Player’s Handbook as the implicit source', () => {
    expect(getEffectiveSources(['XGE', 'XPHB'], '2014', sources)).toEqual(['XGE', 'PHB'])
    expect(getEffectiveSources(['XGE', 'PHB'], '2024', sources)).toEqual(['XGE', 'XPHB'])
  })

  test('removes provenance-only catalog sources while preserving unknown external selections', () => {
    const catalog = sources.map((source) =>
      source.abbreviation === 'DMG' ? { ...source, hasCharacterOptions: false } : source,
    )

    expect(normalizeSelectableAllowedSources(['DMG', 'XGE', 'CUSTOM'], '2014', catalog)).toEqual([
      'XGE',
      'CUSTOM',
    ])
  })

  test('detects revised-only sources from parsed entity metadata', () => {
    const gameData = makeGameDataFixture({
      races: [
        { name: 'Legacy', source: 'XGE' },
        { name: 'Revised', source: 'EFA', edition: 'one' },
      ],
      items: [
        { name: 'Revised Item', source: 'CUSTOM', srd52: true },
        {
          name: 'Generated Variant',
          source: 'XGE',
          edition: 'one',
          magicVariantGenerated: {
            base: { name: 'Plate Armor', source: 'XPHB' },
            template: { name: 'Armor Template', source: 'XGE' },
          },
        },
      ],
    } as Partial<GameData>)

    const builtInSources = collectRevisedSourceAbbreviations(makeGameDataFixture())
    const detected = [...collectRevisedSourceAbbreviations(gameData)].filter(
      (source) => !builtInSources.has(source),
    )
    expect(new Set(detected)).toEqual(new Set(['EFA', 'CUSTOM']))
  })
})
