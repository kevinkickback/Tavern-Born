import { getFeatureTypes } from '@/lib/5etools/classData'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { getEntityLookupKey } from '@/lib/5etools/entityIdentity'
import { getOptionalFeatureFollowUpRule } from '@/lib/5etools/optionalFeatureFollowUpRules'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Character } from '@/types/character'
import type { OptionalFeatureFollowUpSelection } from '@/types/feat'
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

export function getOptionalFeatureFollowUp(
  character: Character,
  parent: string,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (!isPlainSpellReference(parent)) return
  const key = getSpellReferenceKey(parent)
  const current = catalogs?.optionalFeatures?.filter(
    ({ name, source }) => source && getSpellReferenceKey(getEntityLookupKey(name, source)) === key,
  )
  const candidates = catalogs?.optionalFeatureCandidates?.get(`optionalFeature|${key}`) ?? current
  if (
    current?.length !== 1 ||
    candidates?.length !== 1 ||
    current[0] !== candidates[0] ||
    !permitsClassRuleSource(character, current[0].source)
  )
    return
  const rule = getOptionalFeatureFollowUpRule(current[0])
  if (!rule) return
  return {
    parent,
    rule,
    pool: getFeatOptionalFeatureOptions(character, rule.featureType, catalogs),
  }
}

export function resolveOptionalFeatureFollowUp(
  followUp: ReturnType<typeof getOptionalFeatureFollowUp>,
  choice?: OptionalFeatureFollowUpSelection,
) {
  if (
    !followUp ||
    !choice ||
    getSpellReferenceKey(followUp.parent) !== getSpellReferenceKey(choice.parent) ||
    !followUp.rule.abilities.some((ability) => ability === choice.ability)
  )
    return
  return resolveFeatOptionalFeatureSelections(choice.choices, followUp.rule.count, followUp.pool)
}
