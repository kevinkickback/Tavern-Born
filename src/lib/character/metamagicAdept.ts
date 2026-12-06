import { formatClassResourceRecovery } from '@/lib/5etools/classRuleNormalization'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { getMetamagicAdeptRule, isMetamagicAdept } from '@/lib/5etools/metamagicAdeptRules'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { FeatOptionSelections } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import {
  type FeatOptionClassGain,
  isAbilityScoreImprovementGain,
  replayFeatOptionReplacements,
} from './featOptionProgression'
import { getFeatPrerequisiteEvidence } from './featPrerequisiteEvidence'
import { getFeatSetupOwners } from './featSetupOwners'
import {
  getFeatOptionalFeatureOptions,
  resolveFeatOptionalFeatureSelections,
} from './optionalFeatSelections'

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
  if (!rule || !options) return
  const pool = getMetamagicAdeptOptions(character, feat, catalogs)
  const resolve = (selections: readonly string[]) =>
    resolveFeatOptionalFeatureSelections(selections, rule.count, pool)
  const replay = replayFeatOptionReplacements(
    character,
    options.optionalFeatures ?? [],
    options.optionalFeatureReplacements,
    (selections) => !!resolve(selections)?.complete,
    ({ to }, gain) =>
      rule.exchangeAtAsi &&
      isAbilityScoreImprovementGain(character, gain, catalogs) &&
      pool.some(({ reference }) => getSpellReferenceKey(reference) === getSpellReferenceKey(to)),
  )
  const result = resolve(replay.selections)
  return result && { ...result, current: replay.current }
}

export function getCurrentMetamagicAdepts(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const feats = catalogs?.featExpertiseFeats?.filter(isMetamagicAdept) ?? []
  if (feats.length !== 1 || !permitsClassRuleSource(character, feats[0].source)) return []
  const [feat] = feats
  const rule = getMetamagicAdeptRule(feat)
  const evidence = getFeatPrerequisiteEvidence(character, catalogs, [])
  if (!rule || evidence.hasSpellcastingFeature !== true) return []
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
    setup: getMetamagicAdeptSelections(character, feat, owner.options, catalogs),
  }))
}

export function getMetamagicAdeptReplacementChoices(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  gain?: FeatOptionClassGain,
) {
  if (!gain || !isAbilityScoreImprovementGain(character, gain, catalogs)) return []
  return getCurrentMetamagicAdepts(character, catalogs).flatMap(({ owner, setup, rule }) => {
    if (!rule.exchangeAtAsi || !owner.data || !owner.options || !setup?.complete || !setup.current)
      return []
    const chosenNames = new Set(setup.picks.map(({ name }) => getSpellNameKey(name)))
    const incoming = getMetamagicAdeptOptions(character, owner.data, catalogs)
      .filter(({ name }) => !chosenNames.has(getSpellNameKey(name)))
      .map(({ reference }) => reference)
    return incoming.length
      ? [
          {
            target: owner.target,
            options: owner.options,
            focusKey: owner.focusKey,
            label: owner.label,
            outgoing: setup.picks.map(({ reference }) => reference),
            incoming,
          },
        ]
      : []
  })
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
