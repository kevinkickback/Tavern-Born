import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'

import { useCharacterActions } from '@/hooks/character/useCharacterActions'
import {
  useBackgroundLookup,
  useClassFeatureLookup,
  useConditions,
  useFeatLookup,
  useItemLookup,
  useItemPropertyLookup,
  useItemTypeLookup,
  useOptionalFeatureLookup,
  useRaceLookup,
  useSkillList,
  useSkillToAbilityMap,
} from '@/hooks/data/useGameData'
import { buildGameDataLookups, getEntityLookupKey } from '@/lib/5etools/lookups'
import { useGameDataStore } from '@/store/gameDataStore'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

describe('named game data lookup hooks', () => {
  afterEach(() => {
    useGameDataStore.setState({ gameData: null })
  })

  test('condition controls exclude status and disease records while retaining untagged rules', () => {
    useGameDataStore.setState({
      gameData: makeGameDataFixture({
        conditions: [
          { name: 'Prone', source: 'PHB', _sourceType: 'condition' },
          { name: 'Concentration', source: 'PHB', _sourceType: 'status' },
          { name: 'Sight Rot', source: 'DMG', _sourceType: 'disease' },
          { name: 'Direct condition', source: 'PHB' },
          null,
        ],
      }),
    })
    const { result } = renderHook(() => useConditions())
    expect(result.current.map((row) => row.name)).toEqual(['Prone', 'Direct condition'])
  })

  test('returns stable empty defaults while data is unavailable', () => {
    const { result, rerender } = renderHook(() => ({
      races: useRaceLookup(),
      backgrounds: useBackgroundLookup(),
      feats: useFeatLookup(),
      classFeatures: useClassFeatureLookup(),
      optionalFeatures: useOptionalFeatureLookup(),
      items: useItemLookup(),
      properties: useItemPropertyLookup(),
      types: useItemTypeLookup(),
      skillMap: useSkillToAbilityMap(),
      skills: useSkillList(),
    }))
    const first = result.current

    rerender()

    expect(result.current.races).toBe(first.races)
    expect(result.current.backgrounds).toBe(first.backgrounds)
    expect(result.current.feats).toBe(first.feats)
    expect(result.current.classFeatures).toBe(first.classFeatures)
    expect(result.current.optionalFeatures).toBe(first.optionalFeatures)
    expect(result.current.items).toBe(first.items)
    expect(result.current.properties).toBe(first.properties)
    expect(result.current.types).toBe(first.types)
    expect(result.current.skillMap).toBe(first.skillMap)
    expect(result.current.skills).toBe(first.skills)
  })

  test('fills incomplete property lookups from parsed definitions', () => {
    const data = makeGameDataFixture({
      itemProperties: [
        { abbreviation: 'H', source: 'PHB', entries: [{ name: 'Heavy' }] },
        { abbreviation: '2H', source: 'PHB', entries: [{ name: 'Two-Handed' }] },
      ],
    })
    data.lookups = { ...buildGameDataLookups(data), itemPropertyByAbbr: { V: 'Versatile' } }
    useGameDataStore.setState({ gameData: data })

    const { result } = renderHook(() => useItemPropertyLookup())
    expect(result.current).toMatchObject({ H: 'Heavy', '2H': 'Two-Handed', V: 'Versatile' })
    const second = renderHook(() => useItemPropertyLookup())
    expect(second.result.current).toBe(result.current)
  })

  test('uses repaired property labels in character actions', () => {
    const data = makeGameDataFixture({
      itemProperties: [
        { abbreviation: 'F', source: 'PHB', entries: [{ name: 'Finesse' }] },
        { abbreviation: 'F', source: 'HB', entries: [{ name: 'Flexible' }] },
      ],
    })
    data.lookups = { ...buildGameDataLookups(data), itemPropertyByAbbr: {} }
    useGameDataStore.setState({ gameData: data })
    const character = makeCharacterFixture({
      equipment: [
        {
          id: 'weapon-1',
          name: 'Test Weapon',
          source: 'PHB',
          type: 'M',
          quantity: 1,
          equipped: true,
          dmg1: '1d8',
          dmgType: 'slashing',
          properties: ['F|HB'],
        },
      ],
    })

    const { result } = renderHook(() => useCharacterActions(character))
    expect(result.current.find((action) => action.kind === 'attack')?.properties).toContain(
      'Flexible',
    )
  })

  test('exposes all shared lookups built by ingestion', () => {
    const data = makeGameDataFixture({
      races: [{ name: 'Elf', source: 'PHB' }],
      backgrounds: [{ name: 'Sage', source: 'PHB' }],
      feats: [
        { name: 'Shared Feat', source: 'PHB' },
        { name: 'Shared Feat', source: 'TCE' },
      ],
      classFeatures: [
        { name: 'Shared', source: 'PHB', className: 'Wizard', classSource: 'PHB', level: 1 },
        { name: 'Shared', source: 'TCE', className: 'Bard', classSource: 'PHB', level: 2 },
      ],
      optionalfeatures: [{ name: 'Optional', source: 'TCE' }],
      items: [{ name: 'Rope', source: 'PHB', type: 'G' }],
      itemProperties: [{ abbreviation: 'F', source: 'PHB', entries: [{ name: 'Finesse' }] }],
      itemTypes: [{ abbreviation: 'G', name: 'Adventuring Gear', source: 'PHB' }],
      skills: [{ name: 'Arcana', ability: 'int' }],
    })
    data.lookups = buildGameDataLookups(data)
    useGameDataStore.setState({ gameData: data })
    const { result } = renderHook(() => ({
      races: useRaceLookup(),
      backgrounds: useBackgroundLookup(),
      feats: useFeatLookup(),
      classFeatures: useClassFeatureLookup(),
      optionalFeatures: useOptionalFeatureLookup(),
      items: useItemLookup(),
      properties: useItemPropertyLookup(),
      types: useItemTypeLookup(),
      skillMap: useSkillToAbilityMap(),
      skills: useSkillList(),
    }))

    expect(result.current.races[getEntityLookupKey('Elf', 'PHB')]?.name).toBe('Elf')
    expect(result.current.backgrounds[getEntityLookupKey('Sage', 'PHB')]?.name).toBe('Sage')
    expect(result.current.feats).toBe(data.lookups.featsByKey)
    expect(result.current.feats[getEntityLookupKey('Shared Feat', 'TCE')]?.source).toBe('TCE')
    expect(result.current.classFeatures).toBe(data.lookups.classFeaturesByKey)
    expect(Object.values(result.current.classFeatures)).toHaveLength(2)
    expect(result.current.optionalFeatures).toBe(data.lookups.optionalFeaturesByKey)
    expect(result.current.optionalFeatures['Optional|TCE']).toEqual({
      name: 'Optional',
      source: 'TCE',
    })
    expect(result.current.items.get('rope|phb')?.name).toBe('Rope')
    expect(result.current.properties.F).toBe('Finesse')
    expect(result.current.types.G).toBe('Adventuring Gear')
    expect(result.current.skillMap.arcana).toBe('intelligence')
    expect(result.current.skills).toEqual(['arcana'])
  })
})
