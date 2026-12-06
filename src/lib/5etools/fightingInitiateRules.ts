import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import { getFixedFeatOptionalFeatureProgression } from './featOptionalFeatureProgression'
import { asArray, asObject } from './parsers/shared'

export function isFightingInitiate(feat: { name: string; source?: string }) {
  return (
    normalizeOwnerIdentity(feat.name) === 'fighting initiate' &&
    normalizeOwnerIdentity(feat.source) === 'tce'
  )
}

export function getFightingInitiateRule(feat: Feat5e) {
  if (!isFightingInitiate(feat)) return
  const progression = getFixedFeatOptionalFeatureProgression(feat, 'Fighting Style', 'FS:F', 1)
  const prerequisites = asArray(feat.prerequisite)
  const prerequisite = asObject(prerequisites[0])
  const weapons = asArray(prerequisite.proficiency)
  const weapon = asObject(weapons[0])
  const entries = asArray(feat.entries)
  const [choice, exchange] = entries
  if (
    !progression ||
    prerequisites.length !== 1 ||
    Object.keys(prerequisite).length !== 1 ||
    weapons.length !== 1 ||
    Object.keys(weapon).length !== 1 ||
    weapon.weapon !== 'martial' ||
    entries.length !== 2 ||
    typeof choice !== 'string' ||
    !choice.includes('{@filter Fighting Style|optionalfeatures|Feature Type=FS:F}') ||
    !choice.includes('If you already have a style, the one you choose must be different.')
  )
    return
  return {
    ...progression,
    weaponCategory: weapon.weapon,
    exchangeAtAsi:
      exchange ===
      "Whenever you reach a level that grants the Ability Score Improvement feature, you can replace this feat's fighting style with another one from the fighter class that you don't have.",
  }
}
