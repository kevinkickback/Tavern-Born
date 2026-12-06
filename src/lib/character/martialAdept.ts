import { formatClassResourceRecovery } from '@/lib/5etools/classRuleNormalization'
import { getMartialAdeptRule, isMartialAdept } from '@/lib/5etools/martialAdeptRules'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { FeatOptionSelections } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatSetupOwners } from './featSetupOwners'
import {
  getFeatOptionalFeatureOptions,
  resolveFeatOptionalFeatureSelections,
} from './optionalFeatSelections'

export function getMartialAdeptOptions(
  character: Character,
  feat: Feat5e,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getMartialAdeptRule(feat)
  return rule ? getFeatOptionalFeatureOptions(character, rule.featureType, catalogs) : []
}

export function getMartialAdeptSelections(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getMartialAdeptRule(feat)
  const ability = options?.maneuverAbility
  if (!rule || (ability !== 'str' && ability !== 'dex')) return
  const resolved = resolveFeatOptionalFeatureSelections(
    options?.optionalFeatures,
    rule.count,
    getMartialAdeptOptions(character, feat, catalogs),
  )
  return (
    resolved && {
      ...resolved,
      ability: ability === 'str' ? ('strength' as const) : ('dexterity' as const),
    }
  )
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
