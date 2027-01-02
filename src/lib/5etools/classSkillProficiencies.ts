import { z } from 'zod'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'

const count = z.number().int().min(1).max(18)
const skill = z.enum(ALL_SKILLS)
const fixedSkills = (row: Record<string, unknown>) =>
  Object.entries(row)
    .filter(([name, value]) => ALL_SKILLS.includes(name) && value === true)
    .map(([name]) => name)
const block = z
  .strictObject({
    ...Object.fromEntries(ALL_SKILLS.map((name) => [name, z.literal(true).optional()])),
    choose: z
      .strictObject({
        from: z
          .array(skill)
          .min(1)
          .max(18)
          .refine((names) => new Set(names).size === names.length),
        count: count.optional(),
      })
      .optional(),
    any: count.optional(),
  })
  .superRefine((row, context) => {
    const fixed = fixedSkills(row)
    const pool = row.choose?.from ?? ALL_SKILLS
    const choices = row.choose?.count ?? row.any ?? (row.choose ? 1 : 0)
    if (
      (!fixed.length && !row.choose && row.any === undefined) ||
      (row.choose && row.any !== undefined) ||
      choices > pool.filter((name) => !fixed.includes(name)).length
    )
      context.addIssue({
        code: 'custom',
        message: 'Use fixed skills and one choice with enough different eligible skills.',
      })
  })

/** Native array blocks are alternatives. Only a single standard package uses the existing address. */
export const classSkillProficiencies = z.tuple([block])

/** Retain the existing object-shaped runtime input without merging native alternative packages. */
export function readClassSkillProficiencies(value: unknown) {
  const parsed = classSkillProficiencies.safeParse(Array.isArray(value) ? value : [value])
  if (!parsed.success) return undefined
  const row = parsed.data[0]
  const fixed = fixedSkills(row)
  const from = (row.choose?.from ?? ALL_SKILLS).filter((name) => !fixed.includes(name))
  return {
    fixed,
    choice: row.choose
      ? { from, count: row.choose.count ?? 1 }
      : row.any !== undefined
        ? { from, count: row.any }
        : undefined,
  }
}
