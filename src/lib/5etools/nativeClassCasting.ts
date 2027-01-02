import { z } from 'zod'
import {
  formatSpellReference,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import type { Class5e } from '@/types/5etools'
import type { HomebrewClassCasting } from '@/types/classCasting'
import { isCatalogCastingCopyOwner } from './classCastingRules'
import { isClassCastingFeatureName } from './classCastingStructure'
import { decodeClassFeatureReference, getClassFeatureIdentity } from './classFeatureIdentity'
import {
  deriveClassPreparationRule,
  getDeclaredPreparationMinimum,
} from './classPreparationStructure'
import {
  readNativeClassSpellCountTable,
  readNativeClassSpellSlotTable,
  retainClassTableColumns,
} from './classSpellSlotTable'
import {
  homebrewCastingAddress,
  homebrewCastingFields,
  makeHomebrewCastingProof,
  readHomebrewCastingAddress,
} from './homebrewClassCasting'
import { homebrewCastingSchema } from './homebrewClassCastingSchema'
import {
  decodeOptionalDeclaration,
  exactOptionalDeclarationReference,
  optionalDeclarationDigest,
} from './optionalClassDeclarationStructure'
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
export const nativeClassCastingFields = {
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

const nativeKeys = Object.keys(nativeClassCastingFields)
export const hasNativeClassCasting = (row: Record<string, unknown>) =>
  nativeKeys.some((key) => row[key] !== undefined) ||
  readNativeClassSpellSlotTable(row) !== undefined ||
  (Array.isArray(row.classTableGroups) &&
    row.classTableGroups.some((group) => asObject(group).rowsSpellProgression !== undefined))

/** A boundary adapter only: all earned choices and source checks remain in the shared casting engine. */
export function readNativeClassCasting(
  row: Record<string, unknown>,
): { casting?: HomebrewClassCasting; issue?: undefined } | { casting?: undefined; issue: string } {
  if (!hasNativeClassCasting(row)) return {}
  if (
    Object.keys(row).some(
      (key) =>
        /^(spellsKnown|preparedSpells|additionalSpells)/u.test(key) && !nativeKeys.includes(key),
    )
  )
    return { issue: 'This class has additional casting declarations that need separate support.' }
  if (row.homebrewCasting !== undefined)
    return { issue: 'Use native casting fields or a custom casting progression, rather than both.' }
  const fields = z.object(nativeClassCastingFields).safeParse(row)
  if (!fields.success) return { issue: 'The native casting fields are invalid.' }
  const native = fields.data
  const prepared =
    native.preparedSpells !== undefined || native.preparedSpellsProgression !== undefined
  const book = native.spellsKnownProgressionFixed !== undefined
  let known = native.spellsKnownProgression
  if (known === undefined && !prepared && !book) {
    const table = readNativeClassSpellCountTable(row, 'known')
    if (table && 'issue' in table) return { issue: table.issue }
    known = table?.values
  }
  const cantripTable =
    native.cantripProgression === undefined
      ? readNativeClassSpellCountTable(row, 'cantrips')
      : undefined
  if (cantripTable && 'issue' in cantripTable) return { issue: cantripTable.issue }
  if (
    (native.preparedSpells !== undefined && native.preparedSpellsProgression !== undefined) ||
    (prepared && native.spellsKnownProgression !== undefined) ||
    (book &&
      (!prepared ||
        native.spellsKnownProgression !== undefined ||
        native.spellsKnownProgressionFixedAllowLowerLevel !== true)) ||
    (!book && native.spellsKnownProgressionFixedAllowLowerLevel !== undefined) ||
    (!prepared && (native.preparedSpellsChange !== undefined || !known)) ||
    native.preparedSpellsChange === 'restShort' ||
    (native.preparedSpellsChange === 'level' && (book || native.preparedSpells !== undefined))
  )
    return {
      issue:
        'Use one supported known, prepared, or spellbook declaration with explicit slot tables. Spellbooks need fixed gains that allow lower-level spells; conflicting declarations and this change timing need separate support.',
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
      ? (known ?? native.preparedSpellsProgression ?? [])
      : (native.preparedSpellsProgression ?? Array.from({ length: 20 }, () => 0))
  const rows = readNativeClassSpellSlotTable(row)?.rows
  const slots = z
    .array(z.array(z.number().int().min(0).max(40)).min(1).max(9))
    .length(20)
    .safeParse(rows)
  if (!slots.success)
    return { issue: 'Provide exactly one explicit 20-level spell-slot table with ranks 1 to 9.' }
  const cantrips =
    native.cantripProgression ?? cantripTable?.values ?? Array.from({ length: 20 }, () => 0)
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
export function getNativePreparationIssue(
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
        isClassCastingFeatureName(feature.name, casting.progression, true) &&
        feature.level === casting.level &&
        same(feature.className, row.name) &&
        same(feature.classSource, row.source) &&
        same(feature.source, row.source) &&
        feature.gainSubclassFeature !== true,
    )
  if (roots.length !== 1) return 'Use one owned casting feature at the first casting level.'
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

/** Explicit conversion changes every native producer and its owned feature atomically. */
export function replaceNativeHomebrewClassCasting(
  row: Record<string, unknown>,
  casting: HomebrewClassCasting,
  features: readonly Record<string, unknown>[],
): { row: Record<string, unknown>; features: Record<string, unknown>[] } | undefined {
  const current = prepareNativeClassCasting(row, features, 'editor')
  if (
    !current ||
    optionalDeclarationDigest(current.fields.homebrewCasting) !== optionalDeclarationDigest(casting)
  )
    return undefined
  const ownerName = String(row.name).trim().toLowerCase()
  const source = String(row.source).trim().toLowerCase()
  const root = features.find(
    (feature) =>
      isClassCastingFeatureName(feature.name, casting.progression, true) &&
      getClassFeatureIdentity(feature) ===
        `class-feature|${String(feature.name).trim().toLowerCase()}|${ownerName}|${source}|${casting.level}|${source}`,
  )
  if (!root) return undefined
  const key = getClassFeatureIdentity(root)
  const replacement: Record<string, unknown> = { ...root, name: 'Spellcasting' }
  const uid = [
    replacement.name,
    replacement.className,
    replacement.classSource,
    replacement.level,
    replacement.source,
  ].join('|')
  const next = Object.fromEntries(Object.entries(row).filter(([key]) => !nativeKeys.includes(key)))
  const consumedCounts = [
    readNativeClassSpellCountTable(row, 'cantrips'),
    readNativeClassSpellCountTable(row, 'known'),
  ].flatMap((table) => (table && 'values' in table ? [table] : []))
  const tables = Array.isArray(row.classTableGroups)
    ? row.classTableGroups.flatMap((value) => {
        const group = asObject(value)
        const columns = consumedCounts
          .filter((count) => count.group === value)
          .map((count) => count.column)
        if (!columns.length) return [value]
        const remainder = retainClassTableColumns(
          group,
          (group.colLabels as unknown[]).flatMap((_, index) =>
            columns.includes(index) ? [] : [index],
          ),
        )
        return remainder ? [remainder] : []
      })
    : []
  const table = readNativeClassSpellSlotTable({ ...row, classTableGroups: tables })
  const displayTables = tables.flatMap((group) =>
    table && group === table.group
      ? table.remainder
        ? [table.remainder]
        : []
      : asObject(group).rowsSpellProgression !== undefined
        ? []
        : [group],
  )
  return {
    row: {
      ...next,
      classFeatures: Array.isArray(row.classFeatures)
        ? row.classFeatures.map((reference) => {
            const value =
              typeof reference === 'string' ? reference : asObject(reference).classFeature
            if (
              typeof value !== 'string' ||
              getClassFeatureIdentity(decodeClassFeatureReference(value)) !== key
            )
              return reference
            return typeof reference === 'string'
              ? uid
              : { ...asObject(reference), classFeature: uid }
          })
        : row.classFeatures,
      classTableGroups: displayTables,
      homebrewCasting: casting,
    },
    features: features.map((feature) =>
      getClassFeatureIdentity(feature) === key ? replacement : feature,
    ),
  }
}

/** Native declaration authority is independent of installation/pack ownership. Never certify copies or registered owners. */
export function prepareNativeClassCasting(
  row: Record<string, unknown>,
  features: readonly unknown[],
  origin: string,
) {
  if (
    typeof row.name !== 'string' ||
    typeof row.source !== 'string' ||
    row._copy ||
    row.sourceIdentityConflict
  )
    return undefined
  const owner: ['class', string, string] = [
    'class',
    row.name.trim().toLowerCase(),
    row.source.trim().toLowerCase(),
  ]
  if (!isCatalogCastingCopyOwner(owner)) return undefined
  const casting = readNativeClassCasting(row).casting
  if (
    !casting ||
    !readHomebrewCastingAddress(owner, homebrewCastingAddress(owner, casting.level, casting.mode))
  )
    return undefined
  const refs = Array.isArray(row.classFeatures) ? row.classFeatures : []
  const roots = refs.flatMap((ref) => {
    const value = typeof ref === 'string' ? ref : asObject(ref).classFeature
    const target = decodeClassFeatureReference(typeof value === 'string' ? value : '')
    return target && isClassCastingFeatureName(target.name, casting.progression, true)
      ? [{ target, ref, uid: value }]
      : []
  })
  const same = (a: unknown, b: string) => typeof a === 'string' && a.trim().toLowerCase() === b
  if (roots.length !== 1) return undefined
  const [{ target, ref, uid }] = roots
  const descriptor = asObject(ref)
  if (
    typeof uid !== 'string' ||
    !decodeOptionalDeclaration(uid, 'classFeature') ||
    !exactOptionalDeclarationReference(descriptor, uid, 'classFeature') ||
    descriptor.gainSubclassFeature ||
    descriptor.isClassFeatureVariant ||
    descriptor.sourceIdentityConflict ||
    target.level !== casting.level ||
    !same(target.className, owner[1]) ||
    !same(target.classSource, owner[2]) ||
    !same(target.source, owner[2])
  )
    return undefined
  const owned = features
    .map(asObject)
    .filter(
      (feature) =>
        isClassCastingFeatureName(feature.name, casting.progression, true) &&
        same(feature.className, owner[1]) &&
        same(feature.classSource, owner[2]) &&
        same(feature.source, owner[2]) &&
        feature.level === casting.level,
    )
  if (
    owned.length !== 1 ||
    getClassFeatureIdentity(owned[0]) !== getClassFeatureIdentity(target) ||
    owned[0].sourceIdentityConflict ||
    !Array.isArray(owned[0].entries) ||
    !owned[0].entries.length ||
    owned[0].gainSubclassFeature ||
    owned[0].isClassFeatureVariant ||
    getNativePreparationIssue(row, casting, owned)
  )
    return undefined
  const nativeRoot = optionalDeclarationDigest(owned[0].entries)
  if (!nativeRoot) return undefined
  return {
    fields: {
      ...homebrewCastingFields(
        casting,
        Array.isArray(row.classTableGroups) ? row.classTableGroups : undefined,
      ),
      homebrewCasting: casting,
      nativeClassCasting: true as const,
    },
    proof: { ...makeHomebrewCastingProof(row as unknown as Class5e, casting), origin, nativeRoot },
  }
}
