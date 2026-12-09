import { useMemo } from 'react'
import { useStore } from 'zustand'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { buildRecursiveLookup, type RecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData } from '@/types/5etools'
import { useFilteredGameData } from './useFilteredGameData'
import { useItemTextContext, useSpellLookup } from './useGameData'

const EMPTY_RECURSIVE_LOOKUP = buildRecursiveLookup({})
const recursiveLookupCache = new WeakMap<GameData, RecursiveLookup>()
const filteredRecursiveLookupCache = new WeakMap<GameData, Map<string, RecursiveLookup>>()

function getRawRecursiveLookup(gameData: GameData | null): RecursiveLookup {
  if (!gameData) return EMPTY_RECURSIVE_LOOKUP

  const cached = recursiveLookupCache.get(gameData)
  if (cached) return cached

  const lookup = buildRecursiveLookup(gameData)
  recursiveLookupCache.set(gameData, lookup)
  return lookup
}

export function useRecursiveLookup(): RecursiveLookup {
  const itemTextContext = useItemTextContext()
  const filteredGameData = useFilteredGameData()
  const gameData = useGameDataStore((state) => state.gameData)
  const store = useCharacterEditingStore()
  const allowedSources = useStore(store, (state) => state.activeCharacter?.allowedSources)
  const originSystem = useStore(store, (state) => state.activeCharacter?.originSystem)
  const preferNewerPrintings = useStore(
    store,
    (state) => state.activeCharacter?.variantRules?.preferNewerPrintings ?? false,
  )
  const filterKey = JSON.stringify([
    allowedSources ?? null,
    originSystem ?? null,
    preferNewerPrintings,
  ])

  return useMemo(() => {
    if (!gameData) return EMPTY_RECURSIVE_LOOKUP

    let cacheByFilter = filteredRecursiveLookupCache.get(gameData)
    if (!cacheByFilter) {
      cacheByFilter = new Map()
      filteredRecursiveLookupCache.set(gameData, cacheByFilter)
    }
    const cached = cacheByFilter.get(filterKey)
    if (cached) return cached

    const lookup = buildRecursiveLookup(filteredGameData, itemTextContext)
    cacheByFilter.set(filterKey, lookup)
    return lookup
  }, [filteredGameData, filterKey, gameData, itemTextContext])
}

export function useRawRecursiveLookup(): RecursiveLookup {
  const gameData = useGameDataStore((state) => state.gameData)

  return useMemo(() => getRawRecursiveLookup(gameData), [gameData])
}

export function useCompanionRuleLookup(): RecursiveLookup {
  const scoped = useRecursiveLookup()
  const loadedSpells = useSpellLookup()
  const referenceSpells = useMemo(
    () =>
      new Map(
        Object.values(loadedSpells)
          .filter((spell) => !spell.sourceIdentityConflict)
          .map((spell) => [getSpellReferenceKey(spell.name, spell.source), spell]),
      ),
    [loadedSpells],
  )
  // The admitted stat block can cite a loaded spell printing outside the owner's choices.
  return useMemo(() => ({ ...scoped, referenceSpells }), [scoped, referenceSpells])
}
