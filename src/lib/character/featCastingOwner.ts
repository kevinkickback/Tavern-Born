import { findClassReference } from '@/lib/5etools/classReference'
import { getCurrentSelectedClass } from '@/lib/5etools/earnedClassFeatureSource'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { getASILevelsFromClass } from '@/lib/calculations/gameRules'
import {
  hasEarnedMagicInitiateId,
  isExactOriginFeatChoice,
} from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character } from '@/types/character'
import { getFeatSelectionKey, isSameGrantSource } from './commands/featCommandIdentity'
import { getEffectiveClassChoiceFeatureRoutes } from './effectiveClassChoiceFeatures'
import { getFeatClassSlot } from './featClassSlot'
import { getCurrentOriginFeatGrants } from './featPrerequisiteEvidence'
import type { resolveFeatSetupOwner } from './featSetupOwners'
import { getRevisedClassFeatSlot } from './revisedClassFeatSlot'

/** Current acquisition is separate from whether the owner finished its casting setup. */
export function hasCurrentFeatCastingOwner(
  character: Character,
  owner: NonNullable<ReturnType<typeof resolveFeatSetupOwner>>,
  lookups: EntityLookupSet,
) {
  const { target, provider, data } = owner
  if (!data) return false
  const key = getFeatSelectionKey(target)
  if (target.classFeatChoiceId)
    return getEffectiveClassChoiceFeatureRoutes(
      character,
      lookups.classChoiceFeatureCatalogs,
    ).selectedOptions.some(
      ({ selection, option }) =>
        selection.choiceId === target.classFeatChoiceId &&
        option.entityType === 'feat' &&
        getFeatSelectionKey(option) === key,
    )
  if (provider || target.provenanceChoiceId) {
    const origin = getCurrentOriginFeatGrants(character, lookups)
    if (provider)
      return (origin.feats[normalizeKey(target.name)] ?? []).some(
        (tag) =>
          tag.grantType === 'fixed' &&
          normalizeOwnerIdentity(tag.grantSource) ===
            normalizeOwnerIdentity(provider.grantSource) &&
          isSameGrantSource(tag, provider),
      )
    const matches = ({ id, domain }: { id: string; domain: string }) =>
      domain === 'feats' && id === target.provenanceChoiceId
    const [saved, ...otherSaved] = character.provenance.choices.filter(matches)
    const [current, ...otherCurrent] = origin.choices.filter(matches)
    return (
      !!saved &&
      !otherSaved.length &&
      !!current &&
      !otherCurrent.length &&
      isSameGrantSource(saved.sourceTag, current.sourceTag) &&
      saved.selectedRefs?.length === saved.selected.length &&
      saved.selected.some((name) => normalizeKey(name) === normalizeKey(target.name)) &&
      saved.selected.length <= current.chooseCount &&
      resolveCurrentOriginFeatChoicePool(
        [data],
        isExactOriginFeatChoice(current) ? saved : current,
        character,
        Object.values(lookups.backgroundsByKey ?? {}),
        Object.values(lookups.racesByKey ?? {}),
      ).eligibleFeats.length === 1
    )
  }
  if (target.selectionKind === 'bonus') return true
  const slot = getFeatClassSlot(target)
  const entry =
    slot &&
    findClassReference(
      { name: slot.className, source: slot.classSource },
      character.classProgression,
    )
  if (slot && target.selectionKind === 'ordinary' && hasEarnedMagicInitiateId(target)) {
    const catalogs = lookups.classChoiceFeatureCatalogs
    return (
      !!catalogs &&
      !!getRevisedClassFeatSlot(
        character,
        {
          name: slot.className,
          source: slot.classSource,
          level: slot.classLevel,
        },
        catalogs,
      )?.openFeatCategories
    )
  }
  return (
    target.selectionKind === 'ordinary' &&
    !!slot &&
    !!entry &&
    entry.levels >= slot.classLevel &&
    getASILevelsFromClass(
      getCurrentSelectedClass(character, entry, lookups.classChoiceFeatureCatalogs),
    ).includes(slot.classLevel)
  )
}
