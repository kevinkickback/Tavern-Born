import { getFeatOptionalFeatureKind } from '@/lib/5etools/featOptionalFeatureRules'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type {
  FeatOptionSelections,
  OptionalFeatureFollowUpSelection,
  OptionalFeatureReplacement,
} from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getFightingInitiateOptions, getFightingInitiateSelections } from './fightingInitiate'
import { getMartialAdeptOptions, getMartialAdeptSelections } from './martialAdept'
import { getMetamagicAdeptOptions, getMetamagicAdeptSelections } from './metamagicAdept'
import {
  getOptionalFeatureFollowUp,
  resolveOptionalFeatureFollowUp,
} from './optionalFeatureChoices'

interface FeatOptionalFeatureSetup {
  complete: boolean
  picks: ReturnType<typeof getFeatOptionalFeaturePool>
  activeFollowUps?: OptionalFeatureFollowUpSelection[]
  current?: boolean
  appliedReplacements?: OptionalFeatureReplacement[]
}

export function getFeatOptionalFeaturePool(
  character: Character,
  feat: Feat5e,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  switch (getFeatOptionalFeatureKind(feat)) {
    case 'maneuvers':
      return getMartialAdeptOptions(character, feat, catalogs)
    case 'metamagic':
      return getMetamagicAdeptOptions(character, feat, catalogs)
    case 'fightingStyle':
      return getFightingInitiateOptions(character, feat, catalogs)
    default:
      return []
  }
}

export function getFeatOptionalFeatureSetup(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
): FeatOptionalFeatureSetup | undefined {
  switch (getFeatOptionalFeatureKind(feat)) {
    case 'maneuvers':
      return getMartialAdeptSelections(character, feat, options, catalogs)
    case 'metamagic':
      return getMetamagicAdeptSelections(character, feat, options, catalogs)
    case 'fightingStyle': {
      const setup = getFightingInitiateSelections(character, feat, options, catalogs)
      if (!setup) return
      const activeFollowUps = setup.picks.flatMap(({ reference }) => {
        const rule = getOptionalFeatureFollowUp(character, reference, catalogs)
        if (!rule) return []
        const value = setup.followUps.get(getSpellReferenceKey(reference))
        return [{ value, valid: resolveOptionalFeatureFollowUp(rule, value)?.complete === true }]
      })
      return {
        ...setup,
        complete: setup.complete && activeFollowUps.every(({ valid }) => valid),
        activeFollowUps: activeFollowUps.flatMap(({ value }) => (value ? [value] : [])),
      }
    }
  }
}

export function getCurrentExchangedFeatOptionSetup(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (!options?.optionalFeatureReplacements?.length) return
  const setup = getFeatOptionalFeatureSetup(character, feat, options, catalogs)
  if (!setup?.current) return
  return {
    parents: setup.picks.map(({ reference }) => reference),
    followUps: setup.activeFollowUps ?? [],
    replacements: setup.appliedReplacements ?? [],
  }
}
