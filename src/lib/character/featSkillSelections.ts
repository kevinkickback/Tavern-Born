import { isAuditedSkilledFeat, isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { ALL_SKILLS } from '@/lib/calculations/skills'
import { normalizeKey } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import type { FeatOptionTarget } from './commands/featCommandIdentity'
import { resolveFeatSetupOwner } from './featSetupOwners'

/** Resolve the exact saved setup and calculate which skills it can keep or add. */
export function getSkilledSkillAuthority(
  saved: Character,
  effective: Character,
  target: FeatOptionTarget,
  feats: readonly Feat5e[],
  skillNames: readonly string[] = ALL_SKILLS,
) {
  if (!isSkilledFeatTarget(target)) return undefined
  const owner = resolveFeatSetupOwner(saved, feats, target)
  if (!owner) return undefined
  const retained = new Set(owner.options?.skills?.map(normalizeKey) ?? [])
  const proficient = new Set(effective.proficiencies.skills.map(normalizeKey))
  const available = !!owner.data && isAuditedSkilledFeat(owner.data)
  const pool = [...new Set(skillNames.map(normalizeKey))].filter(
    (name) => retained.has(name) || (available && !proficient.has(name)),
  )
  return { target: owner.target, options: owner.options, label: owner.label, pool }
}

export function getSkilledSkillPool(
  saved: Character,
  effective: Character,
  target: FeatOptionTarget,
  feats: readonly Feat5e[],
  skillNames: readonly string[] = ALL_SKILLS,
): string[] {
  return getSkilledSkillAuthority(saved, effective, target, feats, skillNames)?.pool ?? []
}

export function canChooseSkilledSkills(pool: readonly string[], selections: FeatOptionSelections) {
  const skills = (selections.skills ?? []).map(normalizeKey)
  return (
    skills.length <= 3 &&
    new Set(skills).size === skills.length &&
    skills.every((name) => pool.includes(name))
  )
}

export function withAdditionalFeatSkillProficiencies(
  effective: Character,
  added?: readonly string[],
) {
  if (!added?.length) return effective
  const skills = [...new Set([...effective.proficiencies.skills, ...added])]
  return { ...effective, proficiencies: { ...effective.proficiencies, skills } }
}

export function canChangeSkilledSkills(
  saved: Character,
  effective: Character,
  target: FeatOptionTarget,
  selections: FeatOptionSelections,
  feats: readonly Feat5e[],
): boolean {
  if (!isSkilledFeatTarget(target)) return true
  const authority = getSkilledSkillAuthority(saved, effective, target, feats)
  return !!authority && canChooseSkilledSkills(authority.pool, selections)
}
