import { getFeatureTypes } from '@/lib/5etools/classData'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { getFightingInitiateRule, isFightingInitiate } from '@/lib/5etools/fightingInitiateRules'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getWeaponProficiencyCategories } from '@/lib/calculations/weaponProficiency'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { NormalizedChoiceOptionReference } from '@/types/classRules'
import type { FeatOptionSelections } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getEffectiveClassChoiceFeatureRoutes } from './effectiveClassChoiceFeatures'
import { type FeatOptionClassGain, isAbilityScoreImprovementGain } from './featOptionProgression'
import {
  getCurrentOptionalFeatureFeatOwners,
  getOptionalFeatureReplacementChoices,
  resolveFeatOptionalFeatureProgression,
} from './optionalFeatSelections'
import { getFeatOptionalFeatureOptions } from './optionalFeatureChoices'

function isCurrentFightingStyle(
  {
    entityType,
    name,
    source,
  }: Pick<NormalizedChoiceOptionReference, 'entityType' | 'name' | 'source'>,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const key = getSpellReferenceKey(name, source)
  if (entityType === 'optionalFeature') {
    return catalogs?.optionalFeatures?.some(
      (feature) =>
        getSpellReferenceKey(feature.name, feature.source) === key &&
        getFeatureTypes(feature).some((type) => type.startsWith('FS:')),
    )
  }
  if (entityType === 'feat')
    return catalogs?.featExpertiseFeats?.some(
      (feat) =>
        getSpellReferenceKey(feat.name, feat.source) === key && feat.category?.includes('FS'),
    )
  return false
}

export function getFightingInitiateOptions(
  character: Character,
  feat: Feat5e,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getFightingInitiateRule(feat)
  if (
    !rule ||
    !permitsClassRuleSource(character, feat.source) ||
    !getWeaponProficiencyCategories(
      character,
      catalogs?.classes,
      catalogs?.itemsBase,
      catalogs?.sourceCatalog,
    ).has(rule.weaponCategory)
  )
    return []
  const ownedStyles = new Set(
    getEffectiveClassChoiceFeatureRoutes(character, catalogs).selectedOptions.flatMap(
      ({ option }) =>
        isCurrentFightingStyle(option, catalogs) ? [getSpellNameKey(option.name)] : [],
    ),
  )
  return getFeatOptionalFeatureOptions(character, rule.featureType, catalogs).filter(
    ({ name }) => !ownedStyles.has(getSpellNameKey(name)),
  )
}

export function getFightingStyleConflict(
  character: Character,
  options: readonly NormalizedChoiceOptionReference[],
  choiceId: string,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const proposed = options.filter((option) => isCurrentFightingStyle(option, catalogs))
  if (!proposed.length) return
  const current = new Set(
    getEffectiveClassChoiceFeatureRoutes(character, catalogs).selectedOptions.flatMap(
      ({ option, selection }) =>
        selection.choiceId !== choiceId && isCurrentFightingStyle(option, catalogs)
          ? [getSpellNameKey(option.name)]
          : [],
    ),
  )
  for (const { setup } of getCurrentFightingInitiates(character, catalogs))
    for (const { name } of setup?.picks ?? []) current.add(getSpellNameKey(name))
  for (const { name } of proposed) {
    const key = getSpellNameKey(name)
    if (current.has(key)) return name
    current.add(key)
  }
}

export function getFightingInitiateSelections(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getFightingInitiateRule(feat)
  if (!rule) return
  return resolveFeatOptionalFeatureProgression(
    character,
    options,
    rule.count,
    getFightingInitiateOptions(character, feat, catalogs),
    (gain) => rule.exchangeAtAsi && isAbilityScoreImprovementGain(character, gain, catalogs),
  )
}

export function getFightingInitiateReplacementChoices(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
  gain?: FeatOptionClassGain,
) {
  return getOptionalFeatureReplacementChoices(
    character,
    () => getCurrentFightingInitiates(character, catalogs),
    getFightingInitiateOptions,
    catalogs,
    gain,
    true,
  )
}

export function getCurrentFightingInitiates(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const styles = new Set<string>()
  return getCurrentOptionalFeatureFeatOwners(character, isFightingInitiate, catalogs).flatMap(
    ({ feat, owner }) => {
      const rule = getFightingInitiateRule(feat)
      if (!rule) return []
      const setup = getFightingInitiateSelections(character, feat, owner.options, catalogs)
      const picks = (setup?.picks ?? []).filter(({ name }) => {
        const key = getSpellNameKey(name)
        if (styles.has(key)) return false
        styles.add(key)
        return true
      })
      return [
        {
          feat,
          owner,
          rule,
          setup:
            setup &&
            (picks.length === setup.picks.length
              ? setup
              : { ...setup, picks, complete: false, current: false }),
        },
      ]
    },
  )
}
