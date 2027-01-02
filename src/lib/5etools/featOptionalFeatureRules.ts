import { getSpellNameKey, isSourceQualifiedSpellReference } from '@/lib/calculations/spellIdentity'
import type { Feat5e } from '@/types/5etools'
import type { FeatOptionSelections } from '@/types/character'
import {
  ELDRITCH_ADEPT_SPELLCASTING_ABILITIES,
  getEldritchAdeptRule,
  isEldritchAdept,
} from './eldritchAdeptRules'
import { getFightingInitiateRule, isFightingInitiate } from './fightingInitiateRules'
import { getMartialAdeptRule, isMartialAdept } from './martialAdeptRules'
import { getMetamagicAdeptRule, isMetamagicAdept } from './metamagicAdeptRules'

export function getFeatOptionalFeatureKind(feat: { name: string; source?: string }) {
  if (isMartialAdept(feat)) return 'maneuvers'
  if (isMetamagicAdept(feat)) return 'metamagic'
  if (isFightingInitiate(feat)) return 'fightingStyle'
  if (isEldritchAdept(feat)) return 'invocation'
}

/** Shape of each supported saved choice when the rules catalog is offline. */
export function getFeatOptionalFeatureStorageRule(feat: { name: string; source?: string }) {
  switch (getFeatOptionalFeatureKind(feat)) {
    case 'maneuvers':
      return {
        count: 2,
        maneuverAbility: true,
        exchange: false,
        followUps: false,
        castingAbilities: undefined,
      }
    case 'metamagic':
      return {
        count: 2,
        maneuverAbility: false,
        exchange: true,
        followUps: false,
        castingAbilities: undefined,
      }
    case 'fightingStyle':
      return {
        count: 1,
        maneuverAbility: false,
        exchange: true,
        followUps: true,
        castingAbilities: undefined,
      }
    case 'invocation':
      return {
        count: 1,
        maneuverAbility: false,
        exchange: true,
        followUps: true,
        castingAbilities: ELDRITCH_ADEPT_SPELLCASTING_ABILITIES,
      }
  }
}

/** Offline intent only. Current declarations and eligible pools authorize every new selection. */
export function getGenericFeatOptionStorageRule(
  feat: { name: string; source?: string },
  options: FeatOptionSelections,
) {
  const picks = options.optionalFeatures
  if (
    getFeatOptionalFeatureKind(feat) ||
    !picks?.length ||
    picks.length > 32 ||
    options.optionalFeature !== undefined ||
    options.maneuverAbility !== undefined ||
    options.optionalFeatureFollowUps !== undefined ||
    options.optionalFeatureReplacements !== undefined ||
    !picks.every(
      (reference) => !/[#{}]/.test(reference) && isSourceQualifiedSpellReference(reference),
    ) ||
    new Set(picks.map(getSpellNameKey)).size !== picks.length
  )
    return
  return {
    count: picks.length,
    maneuverAbility: false,
    exchange: false,
    followUps: false,
    castingAbilities: undefined,
  }
}

export function getFeatOptionalFeatureSetupRule(feat: Feat5e) {
  switch (getFeatOptionalFeatureKind(feat)) {
    case 'maneuvers': {
      const rule = getMartialAdeptRule(feat)
      return (
        rule && {
          ...rule,
          kind: 'maneuvers' as const,
          label: 'Choose two maneuvers',
          fields: ['optionalFeatures', 'maneuverAbility'] as readonly string[],
          error:
            'Choose two different current maneuvers and Strength or Dexterity for their saving throw DC.',
        }
      )
    }
    case 'metamagic': {
      const rule = getMetamagicAdeptRule(feat)
      return (
        rule && {
          ...rule,
          kind: 'metamagic' as const,
          label: 'Choose two Metamagic options',
          fields: ['optionalFeatures'] as readonly string[],
          error:
            'Choose two different current Metamagic options. Metamagic Adept requires Spellcasting or Pact Magic.',
        }
      )
    }
    case 'fightingStyle': {
      const rule = getFightingInitiateRule(feat)
      return (
        rule && {
          ...rule,
          kind: 'fightingStyle' as const,
          label: 'Choose a Fighting Style',
          fields: ['optionalFeatures', 'optionalFeatureFollowUps'] as readonly string[],
          error:
            'Choose a different Fighting Style. Fighting Initiate requires proficiency with a martial weapon.',
        }
      )
    }
    case 'invocation': {
      const rule = getEldritchAdeptRule(feat)
      return (
        rule && {
          ...rule,
          kind: 'invocation' as const,
          label: 'Choose an Eldritch Invocation',
          fields: [
            'optionalFeatures',
            'optionalFeatureFollowUps',
            'spellcastingAbility',
          ] as readonly string[],
          error:
            'Choose an eligible Eldritch Invocation and its spellcasting ability. An invocation with prerequisites requires a Warlock who meets them.',
        }
      )
    }
  }
}
