import { getFeatureTypes } from '@/lib/5etools/classData'
import { formatClassResourceRecovery } from '@/lib/5etools/classRuleNormalization'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { getEntityLookupKey } from '@/lib/5etools/entityIdentity'
import { getMartialAdeptRule, isMartialAdept } from '@/lib/5etools/martialAdeptRules'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity as normalize } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { FeatOptionSelections } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatSetupOwners } from './featSetupOwners'
import { isPlainSpellReference } from './managedClassSpellIdentity'

export function getMartialAdeptOptions(
  character: Character,
  feat: Feat5e,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getMartialAdeptRule(feat)
  if (!rule) return []
  const rows = (catalogs?.optionalFeatures ?? []).flatMap((feature) =>
    feature.source &&
    permitsClassRuleSource(character, feature.source) &&
    getFeatureTypes(feature).includes(rule.featureType) &&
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
    const key = normalize(reference)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return rows
    .filter(({ reference }) => counts.get(normalize(reference)) === 1)
    .sort(
      (left, right) =>
        left.name.localeCompare(right.name) || left.source.localeCompare(right.source),
    )
}

export function getMartialAdeptSelections(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getMartialAdeptRule(feat)
  const ability = options?.maneuverAbility
  if (
    !rule ||
    (ability !== 'str' && ability !== 'dex') ||
    options?.optionalFeatures?.length !== rule.count ||
    !options.optionalFeatures.every(isPlainSpellReference) ||
    new Set(options.optionalFeatures.map(getSpellNameKey)).size !== rule.count
  )
    return
  const pool = getMartialAdeptOptions(character, feat, catalogs)
  const picks = options.optionalFeatures.flatMap((reference) =>
    pool.filter(
      (feature) => getSpellReferenceKey(feature.reference) === getSpellReferenceKey(reference),
    ),
  )
  return {
    complete: picks.length === rule.count,
    ability: ability === 'str' ? ('strength' as const) : ('dexterity' as const),
    picks,
  }
}

export function getCurrentMartialAdepts(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const feats = catalogs?.featExpertiseFeats?.filter(isMartialAdept) ?? []
  if (feats.length !== 1) return []
  const rule = getMartialAdeptRule(feats[0])
  if (!rule) return []
  const owners = getFeatSetupOwners(character, feats).filter((owner) =>
    hasCurrentFeatCastingOwner(character, owner, {
      ...catalogs?.featOriginLookups,
      classChoiceFeatureCatalogs: catalogs,
    }),
  )
  return owners.map((owner) => ({
    rule,
    owner,
    label:
      owners.length > 1
        ? owner.target.className && owner.target.classLevel
          ? `${owner.target.className} ${owner.target.classLevel}`
          : owner.label
        : undefined,
    setup: getMartialAdeptSelections(character, feats[0], owner.options, catalogs),
  }))
}

export function getMartialAdeptResources(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const recovery = { shortRest: 'all', longRest: 'all' } as const
  return getCurrentMartialAdepts(character, catalogs).map(({ rule, owner, label }) => {
    const id = `feat-martial-adept-superiority-die:${encodeURIComponent(owner.focusKey)}`
    return {
      id,
      label: [`Superiority Die (${rule.die})`, label].filter(Boolean).join(' · '),
      current: Math.max(0, Math.min(1, character.classResources?.[id] ?? 1)),
      max: 1,
      restType: 'short' as const,
      recovery,
      recoveryText: formatClassResourceRecovery(recovery),
      usageText: 'Use for a maneuver.',
      className: owner.target.name,
      classSource: owner.target.source,
      featOwner: true as const,
      declarationTarget: undefined,
      previewEntries: [rule.resource],
      inherited: false,
    }
  })
}
