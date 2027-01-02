import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { normalizeKey } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import { asArray, asObject } from './parsers/shared'

const twoSkillRule = 'You have proficiency in two skills of your choice.'
const linkedExpertiseRule =
  'In addition, choose one skill you have proficiency in. You gain {@variantrule Expertise|XPHB} in that skill. Whenever you finish a {@variantrule Long Rest|XPHB}, you can change your choice for this benefit.'

function featRuleLines(feat: Feat5e) {
  return asArray(feat.entries).flatMap((entry) => {
    if (typeof entry === 'string') return [entry]
    const section = asObject(entry)
    if (section.type !== 'entries' && section.type !== 'list') return []
    return asArray(section.type === 'entries' ? section.entries : section.items).filter(
      (line): line is string => typeof line === 'string',
    )
  })
}

/** 5etools' one-pick form requests a player choice; a fixed skill key never does. */
export function hasExpertiseChoice(feat: Feat5e): boolean {
  const blocks = asArray(feat.expertise)
  const rule = asObject(blocks[0])
  return (
    !feat.sourceIdentityConflict &&
    blocks.length === 1 &&
    Object.keys(rule).length === 1 &&
    rule.anyProficientSkill === 1
  )
}

/** Share the same source-backed proficiency picks between the wizard and its validation. */
export function getFeatSkillChoiceBlocks(feat: Feat5e) {
  const blocks = asArray(feat.skillProficiencies).map(asObject)
  const allowsExpertise = hasExpertiseChoice(feat)
  return blocks.flatMap(({ choose, any }) => {
    const rule = asObject(choose)
    if (Array.isArray(rule.from)) {
      const count = rule.count ?? 1
      if (
        typeof count === 'number' &&
        Number.isSafeInteger(count) &&
        count > 0 &&
        rule.from.every((name) => typeof name === 'string')
      )
        return [{ count, pool: rule.from.includes('anySkill') ? [] : (rule.from as string[]) }]
    }
    if (
      (allowsExpertise || hasDeclaredFeatMechanics(feat)) &&
      typeof any === 'number' &&
      Number.isSafeInteger(any) &&
      any > 0
    ) {
      // The mirror stores one for Channeled Prowess. The adjacent authored clauses specify two.
      const lines =
        !hasDeclaredFeatMechanics(feat) && any === 1 && blocks.length === 1
          ? featRuleLines(feat)
          : []
      const twoSkills = lines.some(
        (line, index) => line === twoSkillRule && lines[index + 1] === linkedExpertiseRule,
      )
      return [{ count: twoSkills ? 2 : any, pool: [] }]
    }
    return []
  })
}

export function getFixedFeatExpertise(feat: Feat5e) {
  if (feat.sourceIdentityConflict) return undefined
  const skillBlocks = asArray(feat.skillProficiencies)
  if (skillBlocks.length !== 1) return undefined
  const skills = Object.entries(asObject(skillBlocks[0]))
  const lines = featRuleLines(feat)
  if (
    hasExpertiseChoice(feat) &&
    skills.length === ALL_SKILLS.length &&
    skills.every(([name, value]) => value === true && ALL_SKILLS.includes(name)) &&
    lines.includes('You gain proficiency in all skills.')
  )
    return { skills: ALL_SKILLS }

  const expertise = asArray(feat.expertise)
  const [skill] = skills
  if (
    skills.length !== 1 ||
    skill[1] !== true ||
    !ALL_SKILLS.includes(skill[0]) ||
    expertise.length !== 1 ||
    Object.keys(asObject(expertise[0])).length !== 1 ||
    asObject(expertise[0])[skill[0]] !== true
  )
    return undefined

  const matchers = [
    /^You have proficiency in the \{@skill ([^|{}]+)\|XPHB\} skill, if you lack it\. You also gain \{@variantrule Expertise\|XPHB\} in that skill\.$/i,
    /^You gain \{@variantrule Proficiency\|XPHB\} in the \{@skill ([^|{}]+)\|XPHB\} skill if you don't already have it\. You also gain \{@variantrule Expertise\|XPHB\} in \{@skill \1\|XPHB\}\.$/i,
  ]
  if (
    !lines.some((line) =>
      matchers.some((regex) => normalizeKey(regex.exec(line)?.[1]) === skill[0]),
    )
  )
    return undefined
  return { skills: [skill[0]], expertise: skill[0] }
}
