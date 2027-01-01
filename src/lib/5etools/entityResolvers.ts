import { findClassReference } from '@/lib/5etools/classReference'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { mergeRaceWithSubrace } from '@/lib/calculations/raceUtils'
import type { Background5e, Class5e, Feat5e, Item5e, Race5e, Spell5e } from '@/types/5etools'

export interface EntityReference {
  name?: string
  source?: string
}

import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceOptions'

export interface EntityLookupSet {
  sourceCatalog?: readonly import('@/types/5etools').SourceBook[]
  /** Explicit current choice authority; empty inputs remain authoritative. */
  classChoiceClasses?: readonly Class5e[]
  classChoiceFeatureCatalogs?: ClassChoiceFeatureCatalogs
  classesByKey?: Readonly<Record<string, Class5e>>
  racesByKey?: Readonly<Record<string, Race5e>>
  backgroundsByKey?: Readonly<Record<string, Background5e>>
  featsByKey?: Readonly<Record<string, Feat5e>>
  /** Current filtered producers retain multiplicity for owned Expertise authority. */
  featExpertiseFeats?: readonly Feat5e[]
  spellsByKey?: Readonly<Record<string, Spell5e>>
  itemLookup?: ReadonlyMap<string, Item5e>
  /** Preserve exact input multiplicity for starting-equipment dependency authority. */
  startingEquipmentItems?: readonly Item5e[]
  itemTypeByAbbr?: Readonly<Record<string, string>>
}

export interface RaceReference extends EntityReference {
  subraceName?: string
  subraceSource?: string
}

export interface ResolvedRaceReference {
  parentRace: Race5e | undefined
  subraceData: Race5e | undefined
  mergedRace: Race5e | undefined
  subraceIsNested: boolean
}

function resolveEntity<T extends { name: string; source: string }>(
  reference: EntityReference,
  primaryLookup: Readonly<Record<string, T>> | undefined,
  rawLookup: Readonly<Record<string, T>> | undefined,
): T | undefined {
  const name = reference.name?.trim()
  if (!name) return undefined
  const source = reference.source?.trim()
  if (!source) return undefined
  const key = getEntityLookupKey(name, source)
  return primaryLookup?.[key] ?? rawLookup?.[key]
}

export function resolveClassReference(
  reference: EntityReference,
  primaryLookups: EntityLookupSet,
  rawLookups: EntityLookupSet = primaryLookups,
): Class5e | undefined {
  return (
    findClassReference(reference, Object.values(primaryLookups.classesByKey ?? {})) ??
    findClassReference(reference, Object.values(rawLookups.classesByKey ?? {}))
  )
}

export function resolveBackgroundReference(
  reference: EntityReference,
  primaryLookups: EntityLookupSet,
  rawLookups: EntityLookupSet = primaryLookups,
): Background5e | undefined {
  return resolveEntity(reference, primaryLookups.backgroundsByKey, rawLookups.backgroundsByKey)
}

export function resolveFeatReference(
  reference: EntityReference,
  primaryLookups: EntityLookupSet,
  rawLookups: EntityLookupSet = primaryLookups,
): Feat5e | undefined {
  const feat = resolveEntity(reference, primaryLookups.featsByKey, rawLookups.featsByKey)
  return feat?.sourceIdentityConflict === true ? undefined : feat
}

function resolveSubraceFromParents(
  reference: EntityReference,
  primaryParent: Race5e | undefined,
  rawParent: Race5e | undefined,
): Race5e | undefined {
  const name = reference.name?.trim().toLowerCase()
  if (!name) return undefined
  const source = reference.source?.trim().toLowerCase()
  if (!source) return undefined
  const candidates = [primaryParent, rawParent]
  for (const parent of candidates) {
    const subraces = parent?.subraces ?? []
    const exact = subraces.find(
      (subrace) =>
        subrace.name.trim().toLowerCase() === name &&
        subrace.source?.trim().toLowerCase() === source,
    )
    if (exact) return exact
  }
  return undefined
}

export function resolveRaceReference(
  reference: RaceReference,
  primaryLookups: EntityLookupSet,
  rawLookups: EntityLookupSet = primaryLookups,
): ResolvedRaceReference {
  const parentRace = resolveEntity(reference, primaryLookups.racesByKey, rawLookups.racesByKey)
  if (!parentRace) {
    return {
      parentRace: undefined,
      subraceData: undefined,
      mergedRace: undefined,
      subraceIsNested: false,
    }
  }

  const rawParent = resolveEntity(reference, rawLookups.racesByKey, rawLookups.racesByKey)
  const subraceReference = {
    name: reference.subraceName,
    source: reference.subraceSource,
  }
  const nestedSubrace = resolveSubraceFromParents(subraceReference, parentRace, rawParent)
  const topLevelSubrace = nestedSubrace
    ? undefined
    : resolveEntity(subraceReference, primaryLookups.racesByKey, rawLookups.racesByKey)
  const subraceData = nestedSubrace ?? topLevelSubrace

  return {
    parentRace,
    subraceData,
    mergedRace: subraceData ? mergeRaceWithSubrace(parentRace, subraceData) : parentRace,
    subraceIsNested: !!nestedSubrace,
  }
}
