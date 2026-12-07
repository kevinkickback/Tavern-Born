import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { getFeatSpellListExpansion } from '@/lib/5etools/featSpellListExpansion'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { canClassLevelPrecede, classLevelGainKey } from './classLevelGainHistory'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatClassSlot } from './featClassSlot'
import {
  type FeatOptionClassGain,
  getFeatOptionAcquisitionDeadlines,
} from './featOptionProgression'
import { getFeatSetupOwners } from './featSetupOwners'

export function createFeatSpellListExpansionLookup(
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
) {
  const expandable = new Set(feats.filter(getFeatSpellListExpansion).map(getFeatSelectionKey))
  if (!expandable.size) return
  // Retain every current row for an eligible key so the ownership resolver can reject duplicates.
  const candidates = feats.filter((feat) => expandable.has(getFeatSelectionKey(feat)))
  const actors = new WeakMap<Character, ReturnType<typeof collect>>()
  function collect(character: Character) {
    const routes = getFeatSetupOwners(character, candidates).flatMap((owner) => {
      const { data, target } = owner
      if (!data) return []
      const expansion = getFeatSpellListExpansion(data)
      return expansion &&
        permitsClassRuleSource(character, data.source) &&
        hasCurrentFeatCastingOwner(character, owner, lookups)
        ? [{ expansion, acquisition: getFeatClassSlot(target) }]
        : []
    })
    return {
      routes,
      byGain: new Map<string, readonly ReadonlyMap<string, number>[]>(),
    }
  }
  return (character: Character, gain?: FeatOptionClassGain) => {
    let actor = actors.get(character)
    if (!actor) {
      actor = collect(character)
      actors.set(character, actor)
    }
    const key = gain ? classLevelGainKey(gain) : ''
    const cached = actor.byGain.get(key)
    if (cached) return cached
    const ordered =
      gain && actor.routes.some(({ acquisition }) => acquisition)
        ? getFeatOptionAcquisitionDeadlines(character)
        : undefined
    const eligible = actor.routes.flatMap(({ expansion, acquisition }) =>
      !gain ||
      !acquisition ||
      classLevelGainKey(acquisition) === key ||
      (ordered && canClassLevelPrecede(character, acquisition, gain, ordered))
        ? [expansion]
        : [],
    )
    actor.byGain.set(key, eligible)
    return eligible
  }
}
