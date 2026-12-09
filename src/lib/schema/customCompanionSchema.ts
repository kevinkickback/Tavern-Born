import { z } from 'zod'
import { ABILITY_CATALOG_FALLBACK, SKILL_CATALOG_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { type CompanionPresetId, isCompanionPresetId } from './companionPresetIds'
import { COMPANION_NAME_MAX_LENGTH, COMPANION_NOTES_MAX_LENGTH } from './companionTextLimits'

export const CUSTOM_COMPANION_SIZES = {
  T: 'Tiny',
  S: 'Small',
  M: 'Medium',
  L: 'Large',
  H: 'Huge',
  G: 'Gargantuan',
} as const

export const SELECTABLE_MANUAL_COMPANION_TYPES = {
  familiar: 'Familiar',
  mount: 'Mount',
  pet: 'Pet',
  follower: 'NPC Companion',
} as const

export const MANUAL_COMPANION_TYPES = {
  ...SELECTABLE_MANUAL_COMPANION_TYPES,
  hireling: SELECTABLE_MANUAL_COMPANION_TYPES.follower,
  sidekick: 'Companion',
  custom: 'Companion',
} as const

export type ManualCompanionType = keyof typeof MANUAL_COMPANION_TYPES
export type SelectableManualCompanionType = keyof typeof SELECTABLE_MANUAL_COMPANION_TYPES

export function getSelectableManualCompanionType(
  type?: ManualCompanionType,
): SelectableManualCompanionType | undefined {
  if (type === 'hireling') return 'follower'
  if (type === 'custom' || type === 'sidekick') return undefined
  return type
}
export const MAX_CUSTOM_COMPANIONS = 20
export const MAX_COMPANION_RULES_PER_SECTION = 20
export const COMPANION_RULE_NAME_MAX_LENGTH = 100
export const COMPANION_RULE_DESCRIPTION_MAX_LENGTH = 2000
export const COMPANION_MOVEMENT_MODES = ['walk', 'climb', 'fly', 'swim', 'burrow'] as const
export const COMPANION_LIST_FIELDS = {
  senses: 'Senses',
  languages: 'Languages',
  vulnerable: 'Damage vulnerabilities',
  resist: 'Damage resistances',
  immune: 'Damage immunities',
  conditionImmune: 'Condition immunities',
} as const

const abilityKeys = z.enum(ABILITY_CATALOG_FALLBACK.map(({ abbreviation }) => abbreviation))
const skillKeys = z.enum(SKILL_CATALOG_FALLBACK.map(({ name }) => name))
const entryList = z.array(z.string().trim().min(1).max(120)).max(30).optional()
const modifier = z.number().int().min(-99).max(99).nullable()
const manualCompanionStatistics = z.strictObject({
  ruleset: z.enum(['2014', '2024']).optional(),
  challenge: z.string().trim().max(32).optional(),
  hitDice: z.string().trim().max(60).optional(),
  currentHp: z.number().int().nonnegative().optional(),
  temporaryHp: z.number().int().nonnegative().optional(),
  movement: z
    .partialRecord(z.enum(COMPANION_MOVEMENT_MODES), z.number().int().nonnegative().nullable())
    .optional(),
  abilities: z.partialRecord(abilityKeys, z.number().int().min(1).max(99).nullable()).optional(),
  saveTraining: z
    .partialRecord(
      abilityKeys,
      z
        .strictObject({
          proficient: z.boolean(),
          adjustment: z.number().int().min(-200).max(200).optional(),
        })
        .refine(({ proficient, adjustment }) => proficient || adjustment === undefined),
    )
    .optional(),
  // Legacy manual saves are converted into training and an adjustment when edited.
  saves: z.partialRecord(abilityKeys, modifier).optional(),
  skills: z.partialRecord(skillKeys, modifier).optional(),
  senses: entryList,
  languages: entryList,
  vulnerable: entryList,
  resist: entryList,
  immune: entryList,
  conditionImmune: entryList,
})

export type ManualCompanionStatistics = z.infer<typeof manualCompanionStatistics>

const companionRuleSchema = z.strictObject({
  name: z.string().trim().min(1).max(COMPANION_RULE_NAME_MAX_LENGTH),
  description: z.string().trim().min(1).max(COMPANION_RULE_DESCRIPTION_MAX_LENGTH),
})

const companionRulesSchema = z
  .array(companionRuleSchema)
  .max(MAX_COMPANION_RULES_PER_SECTION)
  .optional()

const companionPresetRuleChange = z.strictObject({
  originalName: companionRuleSchema.shape.name,
  replacement: companionRuleSchema.nullable(),
})
function companionRuleChanges<Change extends { originalName: string }>(schema: z.ZodType<Change>) {
  return z
    .array(schema)
    .max(MAX_COMPANION_RULES_PER_SECTION)
    .refine(
      (changes) => new Set(changes.map(({ originalName }) => originalName)).size === changes.length,
      { message: 'A preset rule can only be changed once per section.' },
    )
    .optional()
}

const companionPresetRuleChanges = companionRuleChanges(companionPresetRuleChange)
const earnedCompanionRuleChange = companionPresetRuleChange.extend({
  replacement: companionRuleSchema
    .partial()
    .refine(({ name, description }) => !!(name || description))
    .nullable(),
})

export const companionRuleFields = {
  traits: 'trait',
  actions: 'action',
  bonusActions: 'bonus',
  reactions: 'reaction',
  legendaryActions: 'legendary',
  mythicActions: 'mythic',
} as const

export type CompanionRuleSection = keyof typeof companionRuleFields

const companionRuleSectionKeys = Object.keys(companionRuleFields) as CompanionRuleSection[]

const companionStatFields = {
  creatureType: z.string().trim().min(1).max(60).optional(),
  armorClass: z.number().int().nonnegative().optional(),
  maxHp: z.number().int().nonnegative().optional(),
  walkingSpeed: z.number().int().nonnegative().optional(),
  statistics: manualCompanionStatistics.optional(),
}

export const earnedCompanionOverridesSchema = z.strictObject({
  ...companionStatFields,
  size: z.enum(['T', 'S', 'M', 'L', 'H', 'G']).optional(),
  rules: z
    .partialRecord(
      z.enum(companionRuleSectionKeys),
      z.strictObject({
        added: companionRulesSchema,
        edits: companionRuleChanges(earnedCompanionRuleChange),
      }),
    )
    .optional(),
})

export type EarnedCompanionOverrides = z.infer<typeof earnedCompanionOverridesSchema>
export type EarnedCompanionRuleEdit = z.infer<typeof earnedCompanionRuleChange>

const companionPresetRuleEdits = z.strictObject({
  preset: z.custom<CompanionPresetId>(isCompanionPresetId, 'Unknown companion preset.'),
  actions: companionPresetRuleChanges,
  traits: companionPresetRuleChanges,
})

export type CompanionPresetRuleEdit = z.infer<typeof companionPresetRuleChange>
export type CompanionPresetRuleEdits = z.infer<typeof companionPresetRuleEdits>

export const customCompanionSchema = z
  .strictObject({
    id: z.uuid().transform((id) => id.toLowerCase()),
    name: z.string().trim().min(1).max(COMPANION_NAME_MAX_LENGTH),
    notes: z.string().trim().min(1).max(COMPANION_NOTES_MAX_LENGTH).optional(),
    size: z.enum(['T', 'S', 'M', 'L', 'H', 'G']),
    companionType: z.enum(Object.keys(MANUAL_COMPANION_TYPES) as ManualCompanionType[]).optional(),
    preset: z
      .custom<CompanionPresetId>(isCompanionPresetId, 'Unknown companion preset.')
      .optional(),
    ...companionStatFields,
    actions: companionRulesSchema,
    traits: companionRulesSchema,
    presetRuleEdits: companionPresetRuleEdits.optional(),
  })
  .refine(
    ({ companionType, creatureType }) => companionType !== undefined || creatureType !== undefined,
    {
      message: 'A companion type is required.',
      path: ['companionType'],
    },
  )
