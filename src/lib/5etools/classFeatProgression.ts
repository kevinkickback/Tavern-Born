import { z } from 'zod'
import { normalizedChoiceIdPart } from './classChoiceId'

const label = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^{}\p{Cc}]+$/u)
const count = z.number().int().min(0).max(32)
const schedule = z
  .union([z.array(count).length(20), z.record(z.string().regex(/^(?:[1-9]|1[0-9]|20)$/u), count)])
  .refine((value) => {
    const counts = getFeatProgressionCounts(value)
    return (
      counts.some((count) => count > 0) &&
      counts.every((count, index) => count >= (counts[index - 1] ?? 0))
    )
  }, 'Enter nondecreasing total feat choices at class levels 1–20, including at least one choice.')

/** Arrays contain every class level; sparse object totals carry forward. */
export function getFeatProgressionCounts(value: number[] | Record<string, number>): number[] {
  let count = 0
  return Array.from({ length: 20 }, (_, index) => {
    count = Array.isArray(value) ? value[index] : (value[String(index + 1)] ?? count)
    return count
  })
}

/** Native feat categories are selection rules, never display-only metadata. */
export const nativeFeatProgressions = z
  .array(
    z.strictObject({
      name: label.refine((value) => !!normalizedChoiceIdPart(value)),
      category: z
        .array(label)
        .min(1)
        .max(16)
        .refine((rows) => new Set(rows.map((value) => value.toLowerCase())).size === rows.length),
      progression: schedule,
    }),
  )
  .min(1)
  .max(16)
  .optional()

type ProgressionDeclarations = {
  featProgression?: unknown
  optionalfeatureProgression?: unknown
}

/** Shared addresses stay ambiguous even when a feat schedule cannot be admitted. */
export function getConflictingFeatProgressionNames(row: ProgressionDeclarations): Set<string> {
  if (!Array.isArray(row.featProgression)) return new Set()
  const names = [
    ...row.featProgression.map((value: { name?: unknown } | null) => value?.name),
    ...(Array.isArray(row.optionalfeatureProgression)
      ? row.optionalfeatureProgression.map((value: { name?: unknown }) => value?.name)
      : []),
  ]
    .filter((value): value is string => typeof value === 'string')
    .map(normalizedChoiceIdPart)
  const seen = new Set<string>()
  const conflicts = new Set<string>()
  for (const name of names) {
    if (seen.has(name)) conflicts.add(name)
    seen.add(name)
  }
  return conflicts
}

export function getFeatProgressionIssue(row: ProgressionDeclarations): string | undefined {
  const parsed = nativeFeatProgressions.safeParse(row.featProgression)
  if (!parsed.success)
    return 'Use named feat categories and nondecreasing class-level totals from 1 to 20.'
  if (!parsed.data) return undefined
  if (getConflictingFeatProgressionNames(row).size)
    return 'Use different choice names across feat and class option progressions.'
  return undefined
}
