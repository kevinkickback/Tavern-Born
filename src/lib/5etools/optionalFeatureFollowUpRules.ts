import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { OptionalFeatureLike } from '@/types/5etools'
import { getFeatureTypes } from './classData'
import { getFixedFeatOptionalFeatureProgression } from './featOptionalFeatureProgression'

export function isSuperiorTechnique(feature: Pick<OptionalFeatureLike, 'name' | 'source'>) {
  return (
    normalizeOwnerIdentity(feature.name) === 'superior technique' &&
    normalizeOwnerIdentity(feature.source) === 'tce'
  )
}

export function getManeuverGrant(
  source: { optionalfeatureProgression?: unknown; sourceIdentityConflict?: boolean },
  count: number,
  selection: unknown,
  resource: unknown,
) {
  const progression = getFixedFeatOptionalFeatureProgression(source, 'Maneuvers', 'MV:B', count)
  const die =
    typeof resource === 'string' &&
    /one superiority die, which is a \{@dice (d6)\}/.exec(resource)?.[1]
  if (
    !progression ||
    typeof selection !== 'string' ||
    !/\{@filter maneuvers?\|optionalfeatures\|feature type=MV:B\}/.test(selection) ||
    !selection.includes('8 + your proficiency bonus + your Strength or Dexterity modifier') ||
    typeof resource !== 'string' ||
    !die ||
    !resource.includes('when you finish a short or long rest')
  )
    return
  return { ...progression, abilities: ['str', 'dex'] as const, die, resource }
}

/** Current exact owned options can supply a second choice of a different type. */
export function getOptionalFeatureFollowUpRule(feature: OptionalFeatureLike) {
  if (
    !isSuperiorTechnique(feature) ||
    !getFeatureTypes(feature).includes('FS:F') ||
    !Array.isArray(feature.entries) ||
    feature.entries.length !== 2
  )
    return
  const [selection, resource] = feature.entries
  return getManeuverGrant(feature, 1, selection, resource)
}
