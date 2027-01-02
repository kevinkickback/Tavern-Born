import { z } from 'zod'
import {
  formatSpellReference,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import type { HomebrewClassCasting } from '@/types/classCasting'
import {
  deriveClassPreparationRule,
  getDeclaredPreparationMinimum,
} from './classPreparationStructure'
import { homebrewCastingSchema } from './homebrewClassCastingSchema'
import { asObject } from './parsers/shared'

const identity = z.string().trim().min(1).max(128)
const spell = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine((value) => {
    const parts = value.split('|')
    return (
      parts.length <= 2 &&
      parts.every((part) => part.trim() && !/[#{}\p{Cc}]/u.test(part)) &&
      isSourceQualifiedSpellReference(formatSpellReference(value, parts[1] ?? 'PHB'))
    )
  }, 'Use a spell name or an exact Name|Source reference.')

/** Native list strings default to PHB (5etools util.json spellListSpellRef), never the pack source. */
export const nativeHomebrewClassCastingFields = {
  spellcastingAbility: homebrewCastingSchema.shape.ability.optional(),
  casterProgression: homebrewCastingSchema.shape.progression.optional(),
  cantripProgression: homebrewCastingSchema.shape.cantrips.optional(),
  spellsKnownProgression: homebrewCastingSchema.shape.spells.optional(),
  spellsKnownProgressionFixed: z.array(z.number().int().min(0).max(40)).length(20).optional(),
  spellsKnownProgressionFixedAllowLowerLevel: z.boolean().optional(),
  preparedSpells: z.string().max(256).optional(),
  preparedSpellsProgression: homebrewCastingSchema.shape.preparation,
  preparedSpellsChange: z.enum(['restLong', 'restShort', 'level']).optional(),
  classSpells: z
    .array(z.union([spell, z.strictObject({ className: identity, classSource: identity })]))
    .max(500)
    .optional(),
}

const nativeKeys = Object.keys(nativeHomebrewClassCastingFields)
export const hasNativeHomebrewClassCasting = (row: Record<string, unknown>) =>
  nativeKeys.some((key) => row[key] !== undefined) ||
  (Array.isArray(row.classTableGroups) &&
    row.classTableGroups.some((group) => asObject(group).rowsSpellProgression !== undefined))

/** A boundary adapter only: all earned choices and source checks remain in the shared casting engine. */
export function readNativeHomebrewClassCasting(
  row: Record<string, unknown>,
): { casting?: HomebrewClassCasting; issue?: undefined } | { casting?: undefined; issue: string } {
  if (!hasNativeHomebrewClassCasting(row)) return {}
  if (
    Object.keys(row).some(
      (key) =>
        /^(spellsKnown|preparedSpells|additionalSpells)/u.test(key) && !nativeKeys.includes(key),
    )
  )
    return { issue: 'This class has additional casting declarations that need separate support.' }
  if (row.homebrewCasting !== undefined)
    return { issue: 'Use native casting fields or a custom casting progression, rather than both.' }
  const fields = z.object(nativeHomebrewClassCastingFields).safeParse(row)
  if (!fields.success) return { issue: 'The native casting fields are invalid.' }
  const native = fields.data
  const prepared =
    native.preparedSpells !== undefined || native.preparedSpellsProgression !== undefined
  const book = native.spellsKnownProgressionFixed !== undefined
  if (
    native.casterProgression === 'pact' ||
    (native.preparedSpells !== undefined && native.preparedSpellsProgression !== undefined) ||
    (prepared && native.spellsKnownProgression !== undefined) ||
    (book &&
      (!prepared ||
        native.spellsKnownProgression !== undefined ||
        native.spellsKnownProgressionFixedAllowLowerLevel !== true)) ||
    (!book && native.spellsKnownProgressionFixedAllowLowerLevel !== undefined) ||
    (!prepared && (native.preparedSpellsChange !== undefined || !native.spellsKnownProgression)) ||
    native.preparedSpellsChange === 'restShort' ||
    (native.preparedSpellsChange === 'level' && (book || native.preparedSpells !== undefined))
  )
    return {
      issue:
        'Use one supported known, prepared, or spellbook declaration with ordinary explicit slots. Spellbooks need fixed gains that allow lower-level spells; conflicting declarations and this change timing need separate support.',
    }
  let preparationFormula: HomebrewClassCasting['preparationFormula']
  if (native.preparedSpells !== undefined) {
    const formula = native.preparedSpells.replace(/\s/g, '')
    const ability = `<$${native.spellcastingAbility}_mod$>`
    preparationFormula =
      formula === `<$level$>+${ability}`
        ? 'level'
        : formula === `<$level$>/2+${ability}`
          ? 'halfDown'
          : formula === `(<$level$>+1)/2+${ability}`
            ? 'halfUp'
            : undefined
    if (!preparationFormula)
      return { issue: 'This native preparation formula needs separate support.' }
  }
  const mode = book
    ? 'spellbook'
    : prepared && native.preparedSpellsChange !== 'level'
      ? 'daily'
      : 'known'
  let total = 0
  const spells = book
    ? (native.spellsKnownProgressionFixed ?? []).map((gained) => (total += gained))
    : mode === 'known'
      ? (native.spellsKnownProgression ?? native.preparedSpellsProgression ?? [])
      : (native.preparedSpellsProgression ?? Array.from({ length: 20 }, () => 0))
  const tables = Array.isArray(row.classTableGroups) ? row.classTableGroups : []
  const slotTables = tables
    .map(asObject)
    .filter((group) => group.rowsSpellProgression !== undefined)
  const rows = slotTables.length === 1 ? slotTables[0].rowsSpellProgression : undefined
  const slots = z
    .array(z.array(z.number().int().min(0).max(40)).min(1).max(9))
    .length(20)
    .safeParse(rows)
  if (!slots.success)
    return { issue: 'Provide exactly one explicit 20-level spell-slot table with ranks 1 to 9.' }
  const cantrips = native.cantripProgression ?? Array.from({ length: 20 }, () => 0)
  const level =
    slots.data.findIndex(
      (slots, index) =>
        slots.some(Boolean) ||
        cantrips[index] ||
        spells[index] ||
        native.preparedSpellsProgression?.[index],
    ) + 1
  const lists = (native.classSpells ?? []).filter((entry) => typeof entry !== 'string')
  if (lists.length > 1) return { issue: 'Use at most one exact base class spell list.' }
  const result = homebrewCastingSchema.safeParse({
    ability: native.spellcastingAbility,
    progression: native.casterProgression,
    mode,
    ...(native.preparedSpellsChange === 'level' && { preparedOnLevelUp: true }),
    level,
    slots: slots.data.map((row) => [...row, ...Array.from({ length: 9 - row.length }, () => 0)]),
    cantrips,
    spells,
    ...(mode !== 'known' && {
      preparation: mode === 'spellbook' ? native.preparedSpellsProgression : undefined,
      preparationFormula,
    }),
    ...(lists.length && { listBase: { name: lists[0].className, source: lists[0].classSource } }),
    ...(native.classSpells && {
      spellList: native.classSpells.flatMap((entry) =>
        typeof entry === 'string'
          ? [formatSpellReference(entry, entry.split('|')[1] ?? 'PHB')]
          : [],
      ),
    }),
  })
  return result.success
    ? { casting: result.data }
    : { issue: result.error.issues.map(({ message }) => message).join(' ') }
}

/** Structural adaptation cannot invent the source's preparation floor or rest permission. */
export function getNativeHomebrewPreparationIssue(
  row: Record<string, unknown>,
  casting: HomebrewClassCasting,
  features: readonly unknown[],
): string | undefined {
  if (row.preparedSpells === undefined && row.preparedSpellsProgression === undefined)
    return undefined
  const same = (left: unknown, right: unknown) =>
    typeof left === 'string' &&
    typeof right === 'string' &&
    left.trim().toLowerCase() === right.trim().toLowerCase()
  const roots = features
    .map(asObject)
    .filter(
      (feature) =>
        same(feature.name, 'Spellcasting') &&
        feature.level === casting.level &&
        same(feature.className, row.name) &&
        same(feature.classSource, row.source) &&
        same(feature.source, row.source) &&
        feature.gainSubclassFeature !== true,
    )
  if (roots.length !== 1) return 'Use one owned Spellcasting feature at the first casting level.'
  const entries = roots[0].entries
  const strings: string[] = []
  const visit = (value: unknown) => {
    if (typeof value === 'string') strings.push(value)
    else if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') {
      const entry = asObject(value)
      for (const key of ['entries', 'entry', 'items']) visit(entry[key])
    }
  }
  visit(entries)
  if (
    casting.mode !== 'spellbook' &&
    strings.some((text) =>
      /\b(?:prepare|choos(?:e|ing))\b[^.!?]*\b(?:from|in) (?:your|the) spellbook\b/i.test(text),
    )
  )
    return 'Spellbook preparation requires fixed per-level learned gains.'
  const timing = strings.filter((text) =>
    /^You can change your list of prepared spells when you finish a long rest\.(?:\s|$)/i.test(
      text.trim(),
    ),
  )
  const change = row.preparedSpellsChange ?? (timing.length === 1 ? 'restLong' : undefined)
  if (!change)
    return 'Declare when prepared spells can change, or provide the explicit long-rest preparation rule in Spellcasting.'
  const rule = deriveClassPreparationRule(
    { ...row, preparedSpellsChange: change },
    getDeclaredPreparationMinimum(entries),
  )
  return rule
    ? undefined
    : 'The Spellcasting feature must support this preparation rule, including its minimum of one spell for a formula.'
}

/** Explicit editor conversion removes every native producer together, preserving display-only tables. */
export function replaceNativeHomebrewClassCasting(
  row: Record<string, unknown>,
  casting: HomebrewClassCasting,
): Record<string, unknown> {
  const next = Object.fromEntries(Object.entries(row).filter(([key]) => !nativeKeys.includes(key)))
  const displayTables = Array.isArray(row.classTableGroups)
    ? row.classTableGroups.filter((group) => asObject(group).rowsSpellProgression === undefined)
    : []
  return {
    ...next,
    classTableGroups: displayTables,
    homebrewCasting: casting,
  }
}
