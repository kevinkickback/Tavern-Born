import { z } from 'zod'
import {
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import type { HomebrewClassCasting } from '@/types/classCasting'

const count = z.number().int().min(0).max(40)
const totals = z.array(count).length(20)
const learnedTotals = z.array(z.number().int().min(0).max(200)).length(20)
const qualified = z
  .string()
  .max(256)
  .refine(
    (reference) =>
      !reference.trimStart().startsWith('{@') && isSourceQualifiedSpellReference(reference),
    'Use a spell printing in Name|Source format.',
  )
export const homebrewCastingSchema = z
  .strictObject({
    ability: z.enum(['int', 'wis', 'cha', 'str', 'dex', 'con']),
    mode: z.enum(['known', 'daily', 'spellbook']),
    preparedOnLevelUp: z.literal(true).optional(),
    progression: z.enum(['full', '1/2', '1/3', 'artificer', 'pact']),
    level: z.number().int().min(1).max(20),
    slots: z.array(z.array(count).length(9)).length(20),
    cantrips: totals,
    spells: learnedTotals,
    preparation: totals.optional(),
    preparationFormula: z.enum(['level', 'halfDown', 'halfUp']).optional(),
    listBase: z
      .strictObject({ name: z.string().min(1).max(128), source: z.string().min(1).max(128) })
      .optional(),
    spellList: z.array(qualified).max(500).optional(),
  })
  .superRefine((casting, ctx) => {
    const { level, slots, cantrips, spells, preparation, preparationFormula, mode, progression } =
      casting
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message })
    if (casting.preparedOnLevelUp && mode !== 'known')
      issue('preparedOnLevelUp', 'Level-up preparation uses the known-spell acquisition mode.')
    if (!slots.some((row) => row.some(Boolean)) && !cantrips.some(Boolean))
      issue('slots', 'Enter spell slots or cantrips at a casting level.')
    if (mode === 'spellbook' && !preparation && !preparationFormula)
      issue('preparation', 'Set how many spellbook spells can be prepared.')
    if (
      (mode === 'known' && (preparation || preparationFormula)) ||
      (preparation && preparationFormula)
    )
      issue('preparation', 'Choose one preparation rule for this casting mode.')
    if (
      casting.spellList &&
      new Set(casting.spellList.map((ref) => getSpellReferenceKey(ref))).size !==
        casting.spellList.length
    )
      issue('spellList', 'Each spell printing can appear only once.')
    for (let i = 0; i < 20; i++) {
      const row = slots[i]
      if (!row || cantrips[i] === undefined || spells[i] === undefined) continue
      const rank = row.reduce((last, slots, index) => (slots ? index + 1 : last), 0)
      if (i + 1 < level && (rank || cantrips[i] || spells[i] || preparation?.[i])) {
        issue('level', 'Leave casting progressions at zero before the first casting level.')
        break
      }
      if (progression === 'pact' && (rank > 5 || row.filter(Boolean).length > 1)) {
        issue('slots', 'Pact Magic uses one slot rank at a time, from rank 1 to 5.')
        break
      }
      if (
        cantrips[i] < (cantrips[i - 1] ?? 0) ||
        (mode !== 'daily' && spells[i] < (spells[i - 1] ?? 0))
      ) {
        issue('spells', 'Cantrip and learned spell totals must stay the same or increase.')
        break
      }
      if (mode !== 'daily' && spells[i] - (spells[i - 1] ?? 0) > 40) {
        issue('spells', 'A class can learn up to 40 spells at one level.')
        break
      }
      if (!rank && (spells[i] || preparation?.[i])) {
        issue('slots', 'Give the class spell slots on levels with ranked spells.')
        break
      }
    }
  })

const draftTotals = z.array(z.number()).length(20)
const draftCastingShape = z.object({
  ability: homebrewCastingSchema.shape.ability,
  mode: homebrewCastingSchema.shape.mode,
  preparedOnLevelUp: homebrewCastingSchema.shape.preparedOnLevelUp,
  progression: homebrewCastingSchema.shape.progression,
  level: z.number(),
  slots: z.array(z.array(z.number()).length(9)).length(20),
  cantrips: draftTotals,
  spells: draftTotals,
  preparation: draftTotals.optional(),
  preparationFormula: homebrewCastingSchema.shape.preparationFormula,
  listBase: z.object({ name: z.string(), source: z.string() }).optional(),
  spellList: z.array(z.string()).optional(),
})

/** Rendering accepts intermediate rules; admission still uses the complete strict schema. */
export function readHomebrewCastingDraft(value: unknown): HomebrewClassCasting | undefined {
  return draftCastingShape.safeParse(value).success ? (value as HomebrewClassCasting) : undefined
}
