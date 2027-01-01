import { z } from 'zod'
import type { PsionicMode5e, SourcePage } from '@/types/5etools'
import { isSourcePage } from './sourceCitation'

/** Optional nested support capability; exact section semantics are audited separately. */
export const OptionalClassBookDataSchema = z.union([
  z.object({ data: z.array(z.unknown()) }).strict(),
  z
    .object({
      bookData: z.tuple([
        z
          .object({ id: z.literal('TCE'), source: z.literal('TCE'), data: z.array(z.unknown()) })
          .strict(),
      ]),
    })
    .strict()
    .transform(({ bookData: [{ data }] }) => ({ data })),
])

const PsionicCostSchema = z
  .object({
    min: z.number().nonnegative().refine(Number.isInteger, 'Expected an integer'),
    max: z.number().nonnegative().refine(Number.isInteger, 'Expected an integer'),
  })
  .strict()
  .refine((row) => row.min <= row.max)
const PsionicModeSchema: z.ZodType<PsionicMode5e> = z.lazy(() =>
  z
    .object({
      name: z.string().min(1),
      type: z.string().optional(),
      entries: z.array(z.unknown()),
      cost: PsionicCostSchema.optional(),
      concentration: z
        .object({ duration: z.number().finite().nonnegative(), unit: z.string().min(1) })
        .strict()
        .optional(),
      submodes: z.array(PsionicModeSchema).optional(),
    })
    .strict(),
)

export const PsionicDataSchema = z
  .object({
    psionic: z.array(
      z
        .object({
          name: z.string().min(1),
          source: z.string().min(1),
          type: z.string().min(1),
          order: z.string().optional(),
          entries: z.array(z.unknown()).optional(),
          focus: z.string().optional(),
          modes: z.array(PsionicModeSchema).optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough()

/**
 * 5etools JSON has broad and evolving nested shapes across books and sources.
 * We validate identity and high-value fields strictly, while keeping many
 * nested content fields as z.any() so ingestion remains resilient to upstream
 * format drift without blocking app startup.
 */

const RaceSchema = z
  .object({
    name: z.string(),
    source: z.string(),
    page: z
      .union([
        z.number(),
        z.custom<SourcePage>((value) => typeof value === 'string' && isSourcePage(value)),
      ])
      .optional(),
    size: z.union([z.string(), z.array(z.string())]).optional(),
    speed: z.any().optional(),
    ability: z.array(z.any()).optional(),
    entries: z.array(z.any()).optional(),
  })
  .passthrough()

export const RaceDataSchema = z
  .object({
    race: z.array(RaceSchema),
  })
  .passthrough()

export const IndexSchema = z.record(z.string(), z.string())

const BackgroundSchema = z
  .object({
    name: z.string(),
    source: z.string(),
    skillProficiencies: z.array(z.any()).nullish(),
    entries: z.array(z.any()).nullish(),
  })
  .passthrough()
  .refine(
    (record) =>
      (record.skillProficiencies !== null && record.entries !== null) ||
      (!!record._copy && typeof record._copy === 'object' && !Array.isArray(record._copy)),
    'Only a copied background can remove inherited entries or proficiencies with null',
  )

export const BackgroundDataSchema = z
  .object({
    background: z.array(BackgroundSchema),
  })
  .passthrough()

const FeatSchema = z
  .object({
    name: z.string(),
    source: z.string(),
    entries: z.array(z.any()).optional(),
    prerequisite: z.array(z.any()).optional(),
  })
  .passthrough()

export const FeatDataSchema = z
  .object({
    feat: z.array(FeatSchema),
  })
  .passthrough()

const ItemSchema = z
  .object({
    name: z.string(),
    source: z.string(),
    type: z.string().optional(),
    rarity: z.string().optional(),
    entries: z.array(z.any()).optional(),
  })
  .passthrough()

export const ItemDataSchema = z
  .object({
    item: z.array(ItemSchema).optional(),
    itemGroup: z.array(ItemSchema).optional(),
    baseitem: z.array(ItemSchema).optional(),
    itemEntry: z
      .array(
        z
          .object({
            name: z.string().trim().min(1),
            source: z.string().trim().min(1),
            entriesTemplate: z.array(z.any()),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough()

const BookSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    source: z.string().optional(),
    group: z.string().optional(),
    published: z.string().optional(),
  })
  .passthrough()

export const BookDataSchema = z
  .object({
    book: z.array(BookSchema),
  })
  .passthrough()

const ActionSchema = z
  .object({
    name: z.string(),
    source: z.string(),
    entries: z.array(z.any()).optional(),
  })
  .passthrough()

export const ActionDataSchema = z
  .object({
    action: z.array(ActionSchema),
  })
  .passthrough()

const RuleEntrySchema = z
  .object({
    name: z.string(),
    source: z.string(),
    entries: z.array(z.any()).optional(),
  })
  .passthrough()

export const ConditionDataSchema = z
  .object({
    condition: z.array(RuleEntrySchema).optional(),
    disease: z.array(RuleEntrySchema).optional(),
    status: z.array(RuleEntrySchema).optional(),
  })
  .passthrough()

export const TrapHazardDataSchema = z
  .object({
    trap: z.array(RuleEntrySchema).optional(),
    hazard: z.array(RuleEntrySchema).optional(),
  })
  .passthrough()

const LanguageSchema = z
  .object({
    name: z.string(),
    source: z.string(),
    type: z.string().optional(),
    entries: z.array(z.any()).optional(),
  })
  .passthrough()

export const LanguageDataSchema = z
  .object({
    language: z.array(LanguageSchema),
  })
  .passthrough()

const OptionalFeatureSchema = z
  .object({
    name: z.string(),
    source: z.string(),
    featureType: z.array(z.string()).optional(),
    entries: z.array(z.any()).optional(),
  })
  .passthrough()

export const OptionalFeatureDataSchema = z
  .object({
    optionalfeature: z.array(OptionalFeatureSchema),
  })
  .passthrough()

const CreatureSchema = z
  .object({
    name: z.string(),
    source: z.string(),
    size: z.array(z.string()).optional(),
    type: z.any().optional(),
    cr: z.any().optional(),
  })
  .passthrough()

export const CreatureDataSchema = z
  .object({
    monster: z.array(CreatureSchema),
  })
  .passthrough()

const GenericSchema = z
  .object({
    name: z.string().optional(),
    source: z.string().optional(),
  })
  .passthrough()

export const GenericDataSchema = z
  .object({
    deity: z.array(GenericSchema).optional(),
    skill: z.array(GenericSchema).optional(),
    sense: z.array(GenericSchema).optional(),
    variant: z.array(GenericSchema).optional(),
    magicvariant: z.array(GenericSchema).optional(),
    variantrule: z.array(GenericSchema).optional(),
  })
  .passthrough()

export const GeneratedVariantRuleDataSchema = z.object({
  variantrule: z.array(
    z.object({
      name: z.string().trim().min(1),
      source: z.string().trim().min(1),
      entries: z.array(z.unknown()),
    }),
  ),
})
