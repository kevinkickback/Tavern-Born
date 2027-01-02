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
import type { SourceTag } from '@/lib/provenance/types'
import type { Feat5e, SourceBook } from '@/types/5etools'
import type { Character } from '@/types/character'
import {
  getFeatOptionSourceTag,
  getFeatSelectionKey,
  isFixedFeatExpertiseGrant,
  isSameFeatOptionSource,
  isSameGrantSource,
} from './commands/featCommandIdentity'
import { getCurrentClassChoiceSelections } from './currentClassChoiceSelections'
import { getCurrentOriginFeatGrants } from './currentOriginFeatGrants'
import { getFeatClassSlot } from './featClassSlot'
import { getFeatSetupOwners, type resolveFeatSetupOwner } from './featSetupOwners'
import { isHomebrewFeatEnabled } from './homebrewFeatAbility'
import { getRevisedClassFeatSlot } from './revisedClassFeatSlot'

export function isFeatSetupMaterialization(tag: SourceTag): boolean {
  return (
    tag.sourceType === 'feat' &&
    /^(expertise:)?(selection:|class:|choice:|fixed:)/u.test(tag.grantVariant ?? '')
  )
}

/** Filter effective benefits only; exact copy ownership and saved intent remain unchanged. */
export function createFeatSetupGrantFilter(
  character: Character,
  feats: readonly Feat5e[],
  sourceCatalog: readonly SourceBook[] | undefined,
  ownerAvailable: (owner: ReturnType<typeof getFeatSetupOwners>[number]) => boolean,
) {
  const active = getFeatSetupOwners(character, feats).filter(
    (owner) =>
      owner.data &&
      !owner.data.sourceIdentityConflict &&
      isHomebrewFeatEnabled(character, owner.target.source, sourceCatalog) &&
      ownerAvailable(owner),
  )
  return (
    tag: SourceTag,
    valid?: (owner: ReturnType<typeof getFeatSetupOwners>[number]) => boolean,
  ) => {
    if (!isFeatSetupMaterialization(tag)) return true
    const setup = isFixedFeatExpertiseGrant(tag)
      ? {
          ...tag,
          grantType: 'choice' as const,
          grantVariant: (tag.grantVariant ?? '').slice('expertise:'.length),
        }
      : tag
    return active.some(
      (owner) =>
        isSameFeatOptionSource(setup, getFeatOptionSourceTag(owner.target)) &&
        (!valid || valid(owner)),
    )
  }
}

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
    return getCurrentClassChoiceSelections(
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
