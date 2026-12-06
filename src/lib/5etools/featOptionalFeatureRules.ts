import type { Feat5e } from '@/types/5etools'
import { getMartialAdeptRule, isMartialAdept } from './martialAdeptRules'
import { getMetamagicAdeptRule, isMetamagicAdept } from './metamagicAdeptRules'

export function getFeatOptionalFeatureKind(feat: { name: string; source?: string }) {
  if (isMartialAdept(feat)) return 'maneuvers'
  if (isMetamagicAdept(feat)) return 'metamagic'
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
  }
}
