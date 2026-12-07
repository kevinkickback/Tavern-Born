import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import {
  getFixedFeatOptionalFeatureProgression,
  requiresSpellcastingFeature,
} from './featOptionalFeatureProgression'

export const ELDRITCH_ADEPT_SPELLCASTING_ABILITIES = ['int', 'wis', 'cha'] as const

export function isEldritchAdept(feat: { name: string; source?: string }) {
  return (
    normalizeOwnerIdentity(feat.name) === 'eldritch adept' &&
    normalizeOwnerIdentity(feat.source) === 'tce'
  )
}

export function getEldritchAdeptRule(feat: Feat5e) {
  if (!isEldritchAdept(feat) || !requiresSpellcastingFeature(feat)) return
  const progression = getFixedFeatOptionalFeatureProgression(feat, 'Eldritch Invocations', 'EI', 1)
  if (!progression || !Array.isArray(feat.entries) || feat.entries.length !== 2) return
  const [choice, exchange] = feat.entries
  if (
    typeof choice !== 'string' ||
    !choice.includes('{@filter Eldritch Invocation|optionalfeatures|Feature Type=EI}') ||
    !choice.includes(
      'Your spellcasting ability for the invocation is Intelligence, Wisdom, or Charisma (choose when you select this feat).',
    ) ||
    !choice.includes(
      "If the invocation has a prerequisite of any kind, you can choose that invocation only if you're a warlock who meets the prerequisite.",
    )
  )
    return
  return {
    ...progression,
    abilities: ELDRITCH_ADEPT_SPELLCASTING_ABILITIES,
    exchangeAtAnyGain:
      exchange ===
      'Whenever you gain a level, you can replace the invocation with another one from the warlock class.',
  }
}
