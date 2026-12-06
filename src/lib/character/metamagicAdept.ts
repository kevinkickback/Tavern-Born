import { formatClassResourceRecovery } from '@/lib/5etools/classRuleNormalization'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { getMetamagicAdeptRule, isMetamagicAdept } from '@/lib/5etools/metamagicAdeptRules'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { FeatOptionSelections } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { type FeatOptionClassGain, isAbilityScoreImprovementGain } from './featOptionProgression'
import { getFeatPrerequisiteEvidence } from './featPrerequisiteEvidence'
import {
  getAsiOptionalFeatureReplacementChoices,
  getCurrentOptionalFeatureFeatOwners,
  resolveFeatOptionalFeatureProgression,
} from './optionalFeatSelections'
import { getFeatOptionalFeatureOptions } from './optionalFeatureChoices'

export function getMetamagicAdeptOptions(
  character: Character,
  feat: Feat5e,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getMetamagicAdeptRule(feat)
  if (!rule || !permitsClassRuleSource(character, feat.source)) return []
  const evidence = getFeatPrerequisiteEvidence(character, catalogs, [])
  return evidence.hasSpellcastingFeature === true
    ? getFeatOptionalFeatureOptions(character, rule.featureType, catalogs)
    : []
}

export function getMetamagicAdeptSelections(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getMetamagicAdeptRule(feat)
  if (!rule) return
  const pool = getMetamagicAdeptOptions(character, feat, catalogs)
  return resolveFeatOptionalFeatureProgression(
    character,
    options,
    rule.count,
    pool,
    (gain) => rule.exchangeAtAsi && isAbilityScoreImprovementGain(character, gain, catalogs),
  )
}

export function getCurrentMetamagicAdepts(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const owners = getCurrentOptionalFeatureFeatOwners(character, isMetamagicAdept, catalogs)
  if (
    !owners.length ||
    getFeatPrerequisiteEvidence(character, catalogs, []).hasSpellcastingFeature !== true
  )
    return []
  return owners.flatMap(({ feat, owner }) => {
    const rule = getMetamagicAdeptRule(feat)
    if (!rule) return []
    return [
      {
        feat,
        rule,
        owner,
        label:
          owners.length > 1
            ? owner.target.className && owner.target.classLevel
              ? `${owner.target.className} ${owner.target.classLevel}`
              : owner.label
            : undefined,
        setup: getMetamagicAdeptSelections(character, feat, owner.options, catalogs),
      },
    ]
  })
}

export function getMetamagicAdeptReplacementChoices(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  gain?: FeatOptionClassGain,
) {
  return getAsiOptionalFeatureReplacementChoices(
    character,
    () => getCurrentMetamagicAdepts(character, catalogs),
    getMetamagicAdeptOptions,
    catalogs,
    gain,
  )
}

export function getMetamagicAdeptResources(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const recovery = { longRest: 'all', unit: 'points' } as const
  return getCurrentMetamagicAdepts(character, catalogs).map(({ rule, owner, label }) => {
    const id = `feat-metamagic-adept-sorcery-points:${encodeURIComponent(owner.focusKey)}`
    return {
      id,
      label: ['Metamagic Sorcery Points', label].filter(Boolean).join(' · '),
      current: Math.max(0, Math.min(rule.points, character.classResources?.[id] ?? rule.points)),
      max: rule.points,
      restType: 'long' as const,
      recovery,
      recoveryText: formatClassResourceRecovery(recovery),
      usageText: 'Spend on Metamagic.',
      className: owner.target.name,
      classSource: owner.target.source,
      featOwner: true as const,
      declarationTarget: undefined,
      previewEntries: [rule.resource],
      inherited: false,
    }
  })
}
