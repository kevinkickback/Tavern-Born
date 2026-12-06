import { canonicalProficiencyName } from '@/lib/5etools/classProficiencyIdentity'
import { isAuditedSkilledFeat, isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { ALL_SKILLS } from '@/lib/calculations/skills'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Item5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import type { FeatOptionTarget } from './commands/featCommandIdentity'
import { resolveFeatSetupOwner } from './featSetupOwners'
import { buildToolSubtypeOptionsByKind } from './toolProficiencyChoices'

export function getSkilledToolPool(source: string | undefined, tool: readonly string[]) {
  return normalizeOwnerIdentity(source) === 'phb'
    ? [...tool, 'Vehicles (Land)', 'Vehicles (Water)']
    : tool
}

export function getSkilledToolChoices(source?: string, items: readonly Item5e[] = []) {
  return getSkilledToolPool(
    source,
    buildToolSubtypeOptionsByKind({
      items: items.filter((item) => !item.sourceIdentityConflict),
    }).tool,
  )
}

/** Resolve the exact saved setup and calculate which skills it can keep or add. */
export function getSkilledSkillAuthority(
  saved: Character,
  effective: Character,
  target: FeatOptionTarget,
  feats: readonly Feat5e[],
  skillNames: readonly string[] = ALL_SKILLS,
  tools: readonly string[] = [],
) {
  if (!isSkilledFeatTarget(target)) return undefined
  const owner = resolveFeatSetupOwner(saved, feats, target)
  if (!owner) return undefined
  const retained = new Set(owner.options?.skills?.map(normalizeKey) ?? [])
  const proficient = new Set(effective.proficiencies.skills.map(normalizeKey))
  const available =
    !!owner.data && !owner.data.sourceIdentityConflict && isAuditedSkilledFeat(owner.data)
  const pool = [...new Set(skillNames.map(normalizeKey))].filter(
    (name) => retained.has(name) || (available && !proficient.has(name)),
  )
  const retainedTools = new Set(owner.options?.tools?.map(normalizeKey) ?? [])
  const proficientTools = new Set(effective.proficiencies.tools.map(normalizeKey))
  const toolPool = [
    ...new Map(
      [...tools, ...(owner.options?.tools ?? [])].map((name) => [normalizeKey(name), name]),
    ).values(),
  ].filter(
    (name) =>
      retainedTools.has(normalizeKey(name)) ||
      (available && !proficientTools.has(normalizeKey(name))),
  )
  return {
    target: owner.target,
    options: owner.options,
    label: owner.label,
    pool,
    toolPool,
    available,
  }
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

export function canChooseSkilledProficiencies(
  {
    pool,
    toolPool,
  }: Pick<NonNullable<ReturnType<typeof getSkilledSkillAuthority>>, 'pool' | 'toolPool'>,
  selections: FeatOptionSelections,
) {
  const tools = (selections.tools ?? []).map(canonicalProficiencyName)
  const eligibleTools = new Set(toolPool.map(canonicalProficiencyName))
  return (
    (selections.skills?.length ?? 0) + tools.length <= 3 &&
    canChooseSkilledSkills(pool, selections) &&
    new Set(tools).size === tools.length &&
    tools.every((name) => !!name && eligibleTools.has(name))
  )
}

export function withAdditionalFeatSkillProficiencies(
  effective: Character,
  added?: readonly string[],
  addedTools?: readonly string[],
) {
  if (!added?.length && !addedTools?.length) return effective
  const skills = [...new Set([...effective.proficiencies.skills, ...(added ?? [])])]
  const tools = [...new Set([...effective.proficiencies.tools, ...(addedTools ?? [])])]
  return { ...effective, proficiencies: { ...effective.proficiencies, skills, tools } }
}

export function sameSkilledToolChoices(
  before?: FeatOptionSelections,
  after?: FeatOptionSelections,
) {
  const keys = (options?: FeatOptionSelections) =>
    JSON.stringify((options?.tools ?? []).map(normalizeKey).sort())
  return keys(before) === keys(after)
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
