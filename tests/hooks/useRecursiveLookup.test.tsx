import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { useRawRecursiveLookup, useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { associateItemTypeEntries } from '@/lib/5etools/itemTypeEntries'
import { HomebrewEntryPreview } from '@/pages/homebrew/HomebrewEntryPreview'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Creature5e, Item5e, Subclass5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

const preview = vi.hoisted(() => ({
  openPreview: vi.fn(),
  pinPreview: vi.fn(),
  cancelClose: vi.fn(),
  scheduleClose: vi.fn(),
}))
vi.mock('@/components/editor/RulesPreviewManager', () => ({ useRulesPreview: () => preview }))

describe('useRecursiveLookup', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    useGameDataStore.setState({ gameData: null })
    useCharacterStore.setState({ activeCharacter: null, activeCharacterId: null, characters: [] })
  })

  test('global Homebrew nested item prose is independent of unrelated character source changes', () => {
    const item = associateItemTypeEntries(
      [
        {
          name: 'Catalog Relic',
          source: 'PHB',
          type: 'G|PHB',
          entries: ['Distinct catalog relic body.'],
        },
      ],
      [
        {
          source: 'XGE',
          appliesTo: 'G|PHB',
          name: 'Supplemental gear rule',
          entries: ['Distinct supplementary rule.'],
        },
      ],
      [],
    )[0]
    const catalog = makeGameDataFixture({ items: [item] })
    useGameDataStore.setState({ gameData: catalog })
    const character = makeCharacterFixture({ allowedSources: ['PHB'], originSystem: '2014' })
    useCharacterStore.setState({
      activeCharacter: character,
      activeCharacterId: character.id,
      characters: [character],
    })
    const row = {
      name: 'Harbor Focus',
      source: 'Workshop',
      entries: ['Use {@item Catalog Relic|PHB}.'],
    }
    const props = {
      family: 'feat' as const,
      row,
      document: { feat: [row] },
      edition: '2014' as const,
      catalog,
    }
    const view = render(createElement(HomebrewEntryPreview, props))
    const descriptor = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Catalog Relic' }))
      return preview.pinPreview.mock.calls[preview.pinPreview.mock.calls.length - 1][0]
    }
    const original = descriptor().html
    expect(original).toContain('Distinct catalog relic body.')
    expect(original).toContain('Distinct supplementary rule.')
    useCharacterStore.setState({
      activeCharacter: { ...character, allowedSources: ['PHB', 'XGE'] },
    })
    view.rerender(createElement(HomebrewEntryPreview, props))
    expect(descriptor().html).toBe(original)
    useCharacterStore.setState({ activeCharacter: character })
    view.rerender(createElement(HomebrewEntryPreview, props))
    expect(descriptor().html).toBe(original)
  })

  test('indexes base items by source-qualified and name-only keys', () => {
    const baseItem: Item5e = {
      name: 'Base Relic',
      source: 'PHB',
      type: 'G',
      entries: ['Base item details.'],
    }
    useGameDataStore.setState({
      gameData: makeGameDataFixture({ itemsBase: [baseItem] }),
    })

    const { result } = renderHook(() => useRecursiveLookup())

    expect(result.current.items.get('base relic|phb')).toBe(baseItem)
    expect(result.current.items.get('base relic|')).toBe(baseItem)
  })

  test('limits character-scoped previews to the active character sources', () => {
    const allowedItem: Item5e = {
      name: 'Allowed Relic',
      source: 'PHB',
      type: 'G',
      entries: ['Allowed details.'],
    }
    const excludedItem: Item5e = {
      name: 'Excluded Relic',
      source: 'DMG',
      type: 'G',
      entries: ['Excluded details.'],
    }
    const character = makeCharacterFixture({ allowedSources: ['PHB'] })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    useGameDataStore.setState({
      gameData: makeGameDataFixture({ items: [allowedItem, excludedItem] }),
    })

    const { result } = renderHook(() => useRecursiveLookup())

    expect(result.current.items.get('allowed relic|phb')).toBe(allowedItem)
    expect(result.current.items.get('excluded relic|dmg')).toBeUndefined()
  })

  test('excludes source-disabled nested subclasses and subclass features', () => {
    const character = makeCharacterFixture({ allowedSources: ['PHB'] })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    useGameDataStore.setState({
      gameData: makeGameDataFixture({
        classes: [
          {
            name: 'Wizard',
            source: 'PHB',
            subclasses: [
              {
                name: 'War Magic',
                shortName: 'War Magic',
                source: 'XGE',
                className: 'Wizard',
                classSource: 'PHB',
                subclassFeatures: [{ name: 'Arcane Deflection', source: 'XGE' }],
              },
            ] as Subclass5e[],
          },
        ],
      }),
    })

    const { result } = renderHook(() => useRecursiveLookup())

    expect(result.current.subclasses.get('war magic|xge')).toBeUndefined()
    expect(result.current.subclassFeatures.get('arcane deflection|xge')).toBeUndefined()
  })

  test('shares filtered lookup maps across character-scoped consumers', () => {
    const gameData = makeGameDataFixture()
    useGameDataStore.setState({ gameData })

    const { result } = renderHook(() => [useRecursiveLookup(), useRecursiveLookup()] as const)

    expect(result.current[0]).toBe(result.current[1])
  })

  test('retains an explicit raw lookup for global content', () => {
    const rawItem: Item5e = {
      name: 'Global Relic',
      source: 'DMG',
      type: 'G',
      entries: ['Global details.'],
    }
    useGameDataStore.setState({
      gameData: makeGameDataFixture({ items: [rawItem] }),
    })

    const { result } = renderHook(() => useRawRecursiveLookup())

    expect(result.current.items.get('global relic|dmg')).toBe(rawItem)
  })

  test('includes creatures in the raw Compendium lookup', () => {
    const wolf = {
      name: 'Wolf',
      source: 'MM',
      entries: ['Wolf details.'],
    } as Creature5e
    useGameDataStore.setState({
      gameData: makeGameDataFixture({ creatures: [wolf] }),
    })

    const { result } = renderHook(() => useRawRecursiveLookup())

    expect(result.current.creatures.get('wolf|mm')).toBe(wolf)
  })
})
