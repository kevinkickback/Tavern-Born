import { z } from 'zod'
import { COMPANION_NAME_MAX_LENGTH, COMPANION_NOTES_MAX_LENGTH } from './companionTextLimits'

export const CUSTOM_COMPANION_SIZES = {
  T: 'Tiny',
  S: 'Small',
  M: 'Medium',
  L: 'Large',
  H: 'Huge',
  G: 'Gargantuan',
} as const

export const CUSTOM_COMPANION_TYPE_MAX_LENGTH = 60
export const MAX_CUSTOM_COMPANIONS = 20

export const customCompanionSchema = z.strictObject({
  id: z.uuid().transform((id) => id.toLowerCase()),
  name: z.string().trim().min(1).max(COMPANION_NAME_MAX_LENGTH),
  notes: z.string().trim().min(1).max(COMPANION_NOTES_MAX_LENGTH).optional(),
  size: z.enum(['T', 'S', 'M', 'L', 'H', 'G']),
  creatureType: z.string().trim().min(1).max(CUSTOM_COMPANION_TYPE_MAX_LENGTH),
  armorClass: z.number().int().nonnegative().optional(),
  maxHp: z.number().int().nonnegative().optional(),
  walkingSpeed: z.number().int().nonnegative().optional(),
})
