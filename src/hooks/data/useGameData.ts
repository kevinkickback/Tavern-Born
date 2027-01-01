import { useMemo } from 'react'
import { useStore } from 'zustand'
import { sortByName } from '@/lib/5etools/filters'
import type { ItemTextContext } from '@/lib/5etools/itemTypeEntries'
import { buildItemPropertyLookup } from '@/lib/5etools/lookups'
import { buildToolSubtypeOptionsByKind } from '@/lib/character/toolProficiencyChoices'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type {
  Background5e,
  ClassFeature,
  Condition5e,
  Feat5e,
  GameData,
  Item5e,
  Organization5e,
  Race5e,
} from '@/types/5etools'

export { useRetainedCharacterDetails } from './useRetainedCharacterDetails'

const EMPTY_RACE_LOOKUP: Readonly<Record<string, Race5e>> = {}
const EMPTY_BACKGROUND_LOOKUP: Readonly<Record<string, Background5e>> = {}
const EMPTY_FEAT_LOOKUP: Readonly<Record<string, Feat5e>> = {}
const EMPTY_CLASS_FEATURE_LOOKUP: Readonly<Record<string, ClassFeature>> = {}
const EMPTY_OPTIONAL_FEATURE_LOOKUP: Readonly<Record<string, unknown>> = {}
const EMPTY_ITEM_LOOKUP = new Map<string, Item5e>()
const EMPTY_STRING_LOOKUP: Readonly<Record<string, string>> = {}
const EMPTY_STRING_LIST: readonly string[] = []
const EMPTY_CONDITION_LIST: readonly Condition5e[] = []
const EMPTY_ORGANIZATION_LIST: readonly Organization5e[] = []

/**
 * Raw unfiltered class list. Does NOT apply `allowedSources` or `preferNewerPrintings`.
 * For character-scoped build pages use `useFilteredGameData()` instead.
 */
export function useClasses() {
  const classes = useGameDataStore((state) => state.gameData?.classes)
  return useMemo(() => (classes ? sortByName(classes) : []), [classes])
}

export function useClassLookup() {
  const gameData = useGameDataStore((state) => state.gameData)

  return useMemo(() => gameData?.lookups?.classesByKey ?? {}, [gameData?.lookups?.classesByKey])
}

export function useRaceLookup() {
  return useGameDataStore((state) => state.gameData?.lookups?.racesByKey) ?? EMPTY_RACE_LOOKUP
}

export function useBackgroundLookup() {
  return (
    useGameDataStore((state) => state.gameData?.lookups?.backgroundsByKey) ??
    EMPTY_BACKGROUND_LOOKUP
  )
}

/** Exact raw records for retained feat grants; selection lists remain filtered. */
export function useFeatLookup() {
  return useGameDataStore((state) => state.gameData?.lookups?.featsByKey) ?? EMPTY_FEAT_LOOKUP
}

/** Raw catalogs retain exact saved feature references independently of source filters. */
export function useClassFeatureLookup(): Readonly<Record<string, ClassFeature>> {
  return (
    useGameDataStore((state) => state.gameData?.lookups?.classFeaturesByKey) ??
    EMPTY_CLASS_FEATURE_LOOKUP
  )
}

export function useOptionalFeatureLookup(): Readonly<Record<string, unknown>> {
  return (
    useGameDataStore((state) => state.gameData?.lookups?.optionalFeaturesByKey) ??
    EMPTY_OPTIONAL_FEATURE_LOOKUP
  )
}

export function useOrganizations(): readonly Organization5e[] {
  return useGameDataStore((state) => state.gameData?.organizations) ?? EMPTY_ORGANIZATION_LIST
}

export function useItemLookup() {
  return useGameDataStore((state) => state.gameData?.lookups?.itemLookup) ?? EMPTY_ITEM_LOOKUP
}

export function useRetainedToolProficiencyPools() {
  const items = useGameDataStore((state) => state.gameData?.items)
  const itemsBase = useGameDataStore((state) => state.gameData?.itemsBase)
  return useMemo(() => buildToolSubtypeOptionsByKind({ items, itemsBase }), [items, itemsBase])
}

export function useItemTextContext(): ItemTextContext {
  const store = useCharacterEditingStore()
  const allowedSources = useStore(store, (state) => state.activeCharacter?.allowedSources)
  const originSystem = useStore(store, (state) => state.activeCharacter?.originSystem)
  const sourceCatalog = useGameDataStore((state) => state.gameData?.sources)
  return useMemo(
    () => ({ allowedSources, originSystem, sourceCatalog }),
    [allowedSources, originSystem, sourceCatalog],
  )
}

const itemPropertyLookups = new WeakMap<
  GameData['itemProperties'],
  { base: unknown; result: Readonly<Record<string, string>> }
>()

export function useItemPropertyLookup(): Readonly<Record<string, string>> {
  const itemProperties = useGameDataStore((state) => state.gameData?.itemProperties)
  const cachedLookup = useGameDataStore((state) => state.gameData?.lookups?.itemPropertyByAbbr)

  return useMemo(() => {
    if (!itemProperties?.length) return cachedLookup ?? EMPTY_STRING_LOOKUP
    const cached = itemPropertyLookups.get(itemProperties)
    if (cached && cached.base === cachedLookup) return cached.result
    const result = { ...cachedLookup, ...buildItemPropertyLookup(itemProperties) }
    itemPropertyLookups.set(itemProperties, { base: cachedLookup, result })
    return result
  }, [itemProperties, cachedLookup])
}

export function useItemTypeLookup(): Readonly<Record<string, string>> {
  return useGameDataStore((state) => state.gameData?.lookups?.itemTypeByAbbr) ?? EMPTY_STRING_LOOKUP
}

export function useSkillToAbilityMap(): Readonly<Record<string, string>> {
  return (
    useGameDataStore((state) => state.gameData?.lookups?.skillToAbilityMap) ?? EMPTY_STRING_LOOKUP
  )
}

export function useSpellLookup() {
  const gameData = useGameDataStore((state) => state.gameData)

  return useMemo(() => gameData?.lookups?.spellsByKey ?? {}, [gameData?.lookups?.spellsByKey])
}

/** Returns condition rules, excluding diseases, statuses and malformed entries. */
export function useConditions(): readonly Condition5e[] {
  const conditions = useGameDataStore((state) => state.gameData?.conditions)

  return useMemo(() => {
    if (!conditions) return EMPTY_CONDITION_LIST
    return conditions.filter((entry): entry is Condition5e => {
      if (!entry || typeof entry !== 'object') return false
      const condition = entry as Record<string, unknown>
      return (
        condition._sourceType !== 'disease' &&
        condition._sourceType !== 'status' &&
        typeof condition.name === 'string' &&
        typeof condition.source === 'string'
      )
    })
  }, [conditions])
}

/**
 * Returns the ordered list of skill names from data/skills.json.
 * Falls back to an empty array while game data is loading.
 */
export function useSkillList(): readonly string[] {
  const skillList = useGameDataStore((state) => state.gameData?.lookups?.skillList)
  return skillList ?? EMPTY_STRING_LIST
}
