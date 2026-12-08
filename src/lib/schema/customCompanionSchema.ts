import { z } from 'zod'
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

const companionRulesSchema = z
  .array(
    z.strictObject({
      name: z.string().trim().min(1).max(COMPANION_RULE_NAME_MAX_LENGTH),
      description: z.string().trim().min(1).max(COMPANION_RULE_DESCRIPTION_MAX_LENGTH),
    }),
  )
  .max(MAX_COMPANION_RULES_PER_SECTION)
  .optional()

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
    creatureType: z.string().trim().min(1).max(60).optional(),
    armorClass: z.number().int().nonnegative().optional(),
    maxHp: z.number().int().nonnegative().optional(),
    walkingSpeed: z.number().int().nonnegative().optional(),
    actions: companionRulesSchema,
    traits: companionRulesSchema,
  })
  .refine(
    ({ companionType, creatureType }) => companionType !== undefined || creatureType !== undefined,
    {
      message: 'A companion type is required.',
      path: ['companionType'],
    },
  )
