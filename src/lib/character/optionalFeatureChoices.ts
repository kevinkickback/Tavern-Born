import { getFeatureTypes } from '@/lib/5etools/classData'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { getEntityLookupKey } from '@/lib/5etools/entityIdentity'
import { getOptionalFeatureFollowUpRule } from '@/lib/5etools/optionalFeatureFollowUpRules'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { OptionalFeatureLike } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { OptionalFeatureFollowUpSelection } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { isHomebrewFeatEnabled } from './homebrewFeatAbility'
import { isPlainSpellReference } from './managedClassSpellIdentity'
import { getInvocationSpellFollowUp } from './optionalFeatureInvocationFollowUps'

export function getFeatOptionalFeatureOptions(
  character: Character,
  featureType: string,
  catalogs?: ClassChoiceFeatureCatalogs,
  meetsPrerequisite?: (feature: OptionalFeatureLike) => boolean,
) {
  const rows = (catalogs?.optionalFeatures ?? []).flatMap((feature) =>
    feature.source &&
    !feature.homebrewChoice &&
    getFeatureTypes(feature).includes(featureType) &&
    permitsClassRuleSource(character, feature.source, catalogs?.sourceCatalog) &&
    (!catalogs?.sourceCatalog?.some(
      (book) =>
        book.homebrewInternal && book.abbreviation.toLowerCase() === feature.source?.toLowerCase(),
    ) ||
      isHomebrewFeatEnabled(character, feature.source, catalogs?.sourceCatalog)) &&
    (feature.prerequisite === undefined ||
      feature.prerequisite === null ||
      (Array.isArray(feature.prerequisite) &&
        (!feature.prerequisite.length || meetsPrerequisite?.(feature)))) &&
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
        isPlainSpellReference(reference) &&
        counts.get(getSpellReferenceKey(reference)) === 1 &&
        (catalogs?.optionalFeatureCandidates?.get(
          `optionalFeature|${getSpellReferenceKey(reference)}`,
        )?.length ?? 1) === 1,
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
  kind?: 'maneuver' | 'invocation-spells',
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
  if (!rule)
    return kind !== 'maneuver'
      ? getInvocationSpellFollowUp(character, current[0], parent, catalogs)
      : undefined
  if (kind === 'invocation-spells') return
  return {
    kind: 'maneuver' as const,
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
    getSpellReferenceKey(followUp.parent) !== getSpellReferenceKey(choice.parent)
  )
    return
  if (
    choice.copiedRituals?.length &&
    (followUp.kind !== 'invocation-spells' ||
      followUp.usage !== 'ritual' ||
      !choice.copiedRituals.every(isPlainSpellReference) ||
      new Set([...choice.choices, ...choice.copiedRituals].map(getSpellNameKey)).size !==
        choice.choices.length + choice.copiedRituals.length)
  )
    return
  if (followUp.kind === 'invocation-spells') {
    const total = followUp.groups.reduce((count, group) => count + group.count, 0)
    if (
      choice.ability ||
      choice.choices.length !== total ||
      !choice.choices.every(isPlainSpellReference) ||
      new Set(choice.choices.map(getSpellNameKey)).size !== total
    )
      return
    let start = 0
    const picks = followUp.groups.flatMap(({ count, pool }) => {
      const references = choice.choices
        .slice(start, start + count)
        .map((ref) => getSpellReferenceKey(ref))
      start += count
      return references.flatMap((reference) =>
        pool.filter((spell) => getSpellReferenceKey(spell.reference) === reference),
      )
    })
    return { complete: picks.length === total, picks }
  }
  if (!followUp.rule.abilities.some((ability) => ability === choice.ability)) return
  return resolveFeatOptionalFeatureSelections(choice.choices, followUp.rule.count, followUp.pool)
}

export function getOptionalFeatureRitualCopyPool(
  followUp: ReturnType<typeof getOptionalFeatureFollowUp>,
  initial: readonly string[],
) {
  if (followUp?.kind !== 'invocation-spells' || followUp.usage !== 'ritual') return []
  const chosen = new Set(initial.map(getSpellNameKey))
  return (
    followUp.transcription?.pool.filter((spell) => !chosen.has(getSpellNameKey(spell.name))) ?? []
  )
}

export function areOptionalFeatureRitualCopiesSelectable(
  followUp: ReturnType<typeof getOptionalFeatureFollowUp>,
  choice: OptionalFeatureFollowUpSelection | undefined,
  saved?: OptionalFeatureFollowUpSelection,
) {
  if (!choice?.copiedRituals?.length) return true
  const pool = getOptionalFeatureRitualCopyPool(followUp, choice.choices)
  const known = new Set(pool.map((spell) => getSpellReferenceKey(spell.name, spell.source)))
  if (saved && getSpellReferenceKey(saved.parent) === getSpellReferenceKey(choice.parent))
    for (const reference of saved.copiedRituals ?? []) known.add(getSpellReferenceKey(reference))
  return choice.copiedRituals.every((reference) => known.has(getSpellReferenceKey(reference)))
}
