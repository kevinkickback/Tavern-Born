import { z } from 'zod'
import { COMPANION_MOVEMENT_MODES } from '@/lib/schema/customCompanionSchema'
import type { SourcePage } from '@/types/5etools'
import { projectNativeRuleRow } from './nativeRuleProjection'
import { ABILITY_CATALOG_FALLBACK, SKILL_CATALOG_FALLBACK } from './rulesetMetadata'

// Bounded projection of 5etools-utils a088bfdb955c307a4e57c4280c0a8fb8ec79087a,
// schema/brew-fast/bestiary/bestiary.json. Native validity permits more than this app subset.
export const homebrewCreatureSizes = ['T', 'S', 'M', 'L', 'H', 'G'] as const
export const homebrewCreatureChallenges = [
  '0',
  '1/8',
  '1/4',
  '1/2',
  ...Array.from({ length: 30 }, (_, index) => String(index + 1)),
]

const abilityNames = ABILITY_CATALOG_FALLBACK.map(({ abbreviation }) => abbreviation)
/** Untrusted direct rows use the same bounded entry grammar as the other Homebrew families. */
export function createHomebrewCreatureSchema({
  identity,
  page,
  prose,
  entries,
}: {
  identity: z.ZodType<string>
  page: z.ZodType<SourcePage | undefined>
  prose: z.ZodType<string>
  entries: z.ZodType<unknown[]>
}) {
  const number = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
  const score = z.number().int().min(1).max(99)
  const bonus = z.string().regex(/^[+-]?\d{1,2}$/u)
  const textList = z.array(prose).max(32)
  const rules = z
    .array(z.strictObject({ name: prose, entries }))
    .min(1)
    .max(32)
    .optional()
  return z.preprocess(
    (row) => projectNativeRuleRow('monster', row),
    z.strictObject({
      name: identity,
      source: identity,
      page,
      edition: z.enum(['classic', 'one']).optional(),
      size: z
        .array(z.enum(homebrewCreatureSizes))
        .min(1)
        .max(6)
        .refine((sizes) => new Set(sizes).size === sizes.length, 'Choose each creature size once.'),
      type: identity,
      alignment: z
        .array(z.enum(['L', 'N', 'C', 'G', 'E', 'U', 'A']))
        .max(7)
        .optional(),
      ac: z.tuple([z.union([number, z.strictObject({ ac: number, from: textList.optional() })])]),
      hp: z.strictObject({ average: number, formula: prose }),
      speed: z
        .partialRecord(z.enum(COMPANION_MOVEMENT_MODES), number)
        .refine((movement) => Object.keys(movement).length > 0, 'Add at least one movement speed.'),
      str: score,
      dex: score,
      con: score,
      int: score,
      wis: score,
      cha: score,
      save: z
        .partialRecord(z.enum(abilityNames), bonus)
        .refine((values) => Object.keys(values).length > 0)
        .optional(),
      skill: z
        .partialRecord(z.enum(SKILL_CATALOG_FALLBACK.map(({ name }) => name)), bonus)
        .refine((values) => Object.keys(values).length > 0)
        .optional(),
      passive: number.optional(),
      senses: textList.optional(),
      languages: textList.optional(),
      vulnerable: textList.optional(),
      resist: textList.optional(),
      immune: textList.optional(),
      conditionImmune: textList.optional(),
      cr: z.enum(homebrewCreatureChallenges),
      trait: rules,
      action: rules,
      bonus: rules,
      reaction: rules,
    }),
  )
}
