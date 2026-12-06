import { getFeatureTypes } from '@/lib/5etools/classData'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { getEntityLookupKey } from '@/lib/5etools/entityIdentity'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Character } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { isPlainSpellReference } from './managedClassSpellIdentity'

export function getFeatOptionalFeatureOptions(
  character: Character,
  featureType: string,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rows = (catalogs?.optionalFeatures ?? []).flatMap((feature) =>
    feature.source &&
    getFeatureTypes(feature).includes(featureType) &&
    permitsClassRuleSource(character, feature.source) &&
    !feature.prerequisite?.length &&
    !('sourceIdentityConflict' in feature && feature.sourceIdentityConflict)
      ? [
          {
            ...feature,
            source: feature.source,
            reference: getEntityLookupKey(feature.name, feature.source),
          },
        ]
      : [],
  )
  const counts = new Map<string, number>()
  for (const { reference } of rows) {
    const key = getSpellReferenceKey(reference)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return rows
    .filter(
      ({ reference }) =>
        isPlainSpellReference(reference) && counts.get(getSpellReferenceKey(reference)) === 1,
    )
    .sort(
      (left, right) =>
        left.name.localeCompare(right.name) || left.source.localeCompare(right.source),
    )
}

export function resolveFeatOptionalFeatureSelections(
  references: readonly string[] | undefined,
  count: number,
  pool: ReturnType<typeof getFeatOptionalFeatureOptions>,
) {
  if (
    references?.length !== count ||
    !references.every(isPlainSpellReference) ||
    new Set(references.map(getSpellNameKey)).size !== count
  )
    return
  const picks = references.flatMap((reference) =>
    pool.filter(
      (feature) => getSpellReferenceKey(feature.reference) === getSpellReferenceKey(reference),
    ),
  )
  return { complete: picks.length === count, picks }
}
