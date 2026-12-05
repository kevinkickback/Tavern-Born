import { getClassFeatureIdentity } from '@/lib/5etools/classFeatureIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import { getCurrentDirectClassFeature } from '@/lib/5etools/directClassFeatureSource'
import {
  EPIC_BOON_LEVEL,
  getEpicBoonAdvancementReference,
  isEpicBoonAdvancement,
} from '@/lib/5etools/epicBoonAdvancement'
import type { Character } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'

type Owner = { name: string; source: string }

export function getEpicBoonClaims(character: Character, owner: Owner) {
  const owns = (row: { className?: string; classSource?: string }) =>
    !!findClassReference(owner, [{ name: row.className, source: row.classSource }])
  return {
    ordinary: character.feats.filter((feat) => owns(feat) && feat.classLevel === EPIC_BOON_LEVEL),
    increases: (character.asiChoices ?? []).filter(
      (asi) => owns(asi) && asi.level === EPIC_BOON_LEVEL,
    ),
  }
}

export function getCurrentEpicBoonDeclaration(
  owner: Owner,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
): string | undefined {
  const matches = catalogs?.classes?.filter((row) => findClassReference(owner, [row])) ?? []
  const cls = matches[0]
  if (!catalogs || matches.length !== 1 || cls.sourceIdentityConflict) return undefined
  const ref = getEpicBoonAdvancementReference(cls.classFeatureRefs ?? [], cls)
  const id = ref && getClassFeatureIdentity(ref)
  if (!id || catalogs.ambiguousClassFeatureTargets?.has(id)) return undefined
  if (ref && !findClassReference({ name: ref.className, source: ref.classSource }, [cls])) {
    return getCurrentDirectClassFeature(cls, catalogs, id, isEpicBoonAdvancement) ? id : undefined
  }
  const candidates = catalogs.classFeatureCandidates
    ? (catalogs.classFeatureCandidates.get(id) ?? [])
    : catalogs.classFeatures.filter((row) => getClassFeatureIdentity(row) === id)
  return candidates.length === 1 &&
    getClassFeatureIdentity(candidates[0]) === id &&
    isEpicBoonAdvancement(candidates[0])
    ? id
    : undefined
}
