import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('@/hooks/data/useGameData', () => ({
  useClassLookup: () => ({
    'Rogue|PHB': { name: 'Rogue', source: 'PHB', hd: { faces: 8 } },
    'Rogue|XPHB': { name: 'Rogue', source: 'XPHB', hd: { faces: 8 } },
    'Wizard|PHB': { name: 'Wizard', source: 'PHB', hd: { faces: 6 } },
  }),
}))

import { useHitPoints } from '@/hooks/character/useHitPoints'
import { useCharacterStore } from '@/store/characterStore'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

function resetCharacterStore() {
  useCharacterStore.setState({
    characters: [],
    activeCharacterId: null,
    activeCharacter: null,
  })
}

describe('useHitPoints hook', () => {
  beforeEach(() => {
    resetCharacterStore()
  })

  test('calculates max HP correctly for multiclass progression', () => {
    const character = makeCharacterFixture({
      id: 'hp-hook-multi',
      classProgression: [
        { name: 'Rogue', source: 'PHB', levels: 5 },
        { name: 'Wizard', source: 'PHB', levels: 3 },
      ],
      abilityScores: {
        strength: 10,
        dexterity: 14,
        constitution: 14,
        intelligence: 14,
        wisdom: 10,
        charisma: 10,
      },
      variantRules: { averageHitPoints: true },
      hitPoints: { current: 0, temporary: 0 },
    })

    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    const { result } = renderHook(() => useHitPoints())

    expect(result.current.getLevelLog().map(({ hp }) => hp)).toEqual([10, 7, 7, 7, 7, 6, 6, 6])
    expect(result.current.calculatedMaxHP).toBe(56)
    expect(result.current.effectiveMaxHP).toBe(56)
  })

  test('applies positive and negative permanent adjustments', () => {
    const character = makeCharacterFixture({
      id: 'hp-hook-adjustments',
      classProgression: [{ name: 'Rogue', source: 'PHB', levels: 2 }],
      hitPoints: { current: 10, temporary: 0 },
      hitPointAdjustments: [
        {
          id: 'blessing',
          label: 'Blessing',
          amount: 5,
          mode: 'flat',
          sourceType: 'other',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'curse',
          label: 'Curse',
          amount: -1,
          mode: 'per-level',
          sourceType: 'other',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    const { result } = renderHook(() => useHitPoints())

    expect(result.current.calculatedMaxHP).toBe(13)
    expect(result.current.effectiveMaxHP).toBe(16)
  })

  test('qualifies hit dice for same-name classes and leaves a missing printing read-only', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Rogue', source: 'PHB', levels: 1 },
        { name: 'Rogue', source: 'XPHB', levels: 1 },
        { name: 'Rogue', source: 'OFFLINE', levels: 1 },
      ],
      hitDiceUsed: { 'rogue|offline': 1 },
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    const { result } = renderHook(() => useHitPoints())
    expect(result.current.hitDicePools).toMatchObject([
      { label: 'Rogue (PHB)', die: 8, canEdit: true },
      { label: 'Rogue (XPHB)', die: 8, canEdit: true },
      { label: 'Rogue (OFFLINE)', die: undefined, canEdit: false },
    ])
    act(() => result.current.updateHitDiceUsed('rogue|offline', 0))
    expect(useCharacterStore.getState().activeCharacter).toBe(character)
    act(() => result.current.updateHitDiceUsed('rogue|xphb', 1))
    expect(useCharacterStore.getState().activeCharacter?.hitDiceUsed).toEqual({
      'rogue|offline': 1,
      'rogue|xphb': 1,
    })
    act(() => result.current.resetHitDiceUsed())
    expect(useCharacterStore.getState().activeCharacter?.hitDiceUsed).toEqual({
      'rogue|offline': 1,
    })
  })

  test('does not permit HP die edits for spelling variants of the same printing', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Rogue', source: 'PHB', levels: 1 },
        { name: 'rogue', source: 'phb', levels: 1 },
      ],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    const { result } = renderHook(() => useHitPoints())
    expect(result.current.hitDicePools.map(({ canEdit }) => canEdit)).toEqual([false, false])
    expect(result.current.getLevelLog().map(({ canEdit }) => canEdit)).toEqual([false, false])
  })

  test('saves an exact override and clamps current HP to the effective maximum', () => {
    const character = makeCharacterFixture({
      id: 'hp-hook-override',
      classProgression: [{ name: 'Rogue', source: 'PHB', levels: 1 }],
      hitPoints: { current: 8, temporary: 0 },
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    const { result } = renderHook(() => useHitPoints())
    act(() => {
      result.current.saveHitPointSettings({
        current: 30,
        temporary: 4,
        adjustments: [],
        maxOverride: 12,
      })
    })

    const updated = useCharacterStore.getState().activeCharacter
    expect(updated?.maxHitPointsOverride).toBe(12)
    expect(updated?.hitPointsInitialized).toBe(true)
    expect(updated?.hitPoints).toEqual({ current: 12, temporary: 4 })
  })

  test('does not clamp current HP below an active typed maximum-HP effect on save', () => {
    const character = makeCharacterFixture({
      id: 'hp-hook-typed-effect',
      classProgression: [{ name: 'Rogue', source: 'PHB', levels: 1 }],
      hitPoints: { current: 11, temporary: 0 },
      manualEffects: [
        {
          id: 'typed-hp-bonus',
          label: 'Typed HP bonus',
          target: { kind: 'hit-point-maximum' },
          operation: { kind: 'add', value: 3 },
          source: { kind: 'manual', name: 'Typed HP bonus' },
        },
      ],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    const { result } = renderHook(() => useHitPoints())
    act(() => {
      result.current.saveHitPointSettings({
        current: 11,
        temporary: 0,
        adjustments: [],
      })
    })

    expect(useCharacterStore.getState().activeCharacter?.hitPoints.current).toBe(11)
  })

  test('keeps above-cap current HP when edited back to its displayed opening value', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Rogue', source: 'PHB', levels: 1 }],
      hitPoints: { current: 12, temporary: 0 },
      hitPointsInitialized: true,
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    const { result } = renderHook(() => useHitPoints())
    const settings = { current: 12, temporary: 0, adjustments: [] }
    expect(result.current.effectiveMaxHP).toBe(8)
    act(() => result.current.saveHitPointSettings(settings, { currentEdited: true }))
    expect(useCharacterStore.getState().activeCharacter).toBe(character)
    act(() => result.current.saveHitPointSettings({ ...settings, current: 8 }))
    expect(useCharacterStore.getState().activeCharacter?.hitPoints.current).toBe(8)
  })
})
