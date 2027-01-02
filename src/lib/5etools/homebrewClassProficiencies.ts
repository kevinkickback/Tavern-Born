import { z } from 'zod'
import { isProficientWithWeapon } from '@/lib/calculations/weaponProficiency'
import {
  buildToolSubtypeOptionsByKind,
  canChooseConcreteTool,
} from '@/lib/character/toolProficiencyChoices'
import { applyClassGrants } from '@/lib/provenance/applyClassGrants'
import { readFlatClassToolChoice } from '@/lib/provenance/classTools'
import { emptyProvenance } from '@/lib/provenance/ledger'
import {
  normalizeArmorProficiencyCategory,
  normalizeGenericToolChoice,
  normalizeKey,
  stripItemTag,
} from '@/lib/provenance/normalization'
import type { GameData } from '@/types/5etools'
import { classSkillProficiencies } from './classSkillProficiencies'
import {
  createHomebrewItemReferenceResolver,
  createHomebrewWeaponReferenceValidator,
} from './homebrewOrigins'
import { exactStartingItemUid } from './startingEquipmentIdentity'

const armorNames = ['light', 'medium', 'heavy', 'shield'] as const
const weaponNames = ['simple', 'martial'] as const
const abilities = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const
const unique = (values: readonly string[]) =>
  new Set(values.map(normalizeKey)).size === values.length

type WeaponTraining =
  | { kind: 'category'; name: 'simple' | 'martial' }
  | { kind: 'subset'; name: string }
  | { kind: 'weapon'; name: string; source?: string }

/** Display tags and structured UID keys share a target; a bare name never implies a source. */
export function readHomebrewWeaponTraining(
  value: string,
  structured = false,
): WeaponTraining | undefined {
  value = value.trim()
  if (!value || /[\p{Cc}]/u.test(value)) return undefined
  const category = weaponNames.find((name) =>
    isProficientWithWeapon([value], { name: '', weaponCategory: name }),
  )
  if (category) return { kind: 'category', name: category }
  if (/^(?:simple|martial) (?:melee|ranged) weapons$/iu.test(value))
    return { kind: 'subset', name: value.toLowerCase() }
  const tag = !structured && /^\{@item ([^{}|]+)\|([^{}|]+)(?:\|[^{}|]*)?\}$/iu.exec(value)
  const reference = tag ? exactStartingItemUid(`${tag[1]}|${tag[2]}`) : exactStartingItemUid(value)
  if (reference && !(normalizeKey(reference.name) in Object.prototype))
    return { kind: 'weapon', ...reference }
  if (
    structured ||
    !value.trim() ||
    /[{}|#\p{Cc}]|\b(?:weapons?|choose|any|all)\b|of your choice|one type of/iu.test(value) ||
    normalizeKey(value) in Object.prototype ||
    ['simple', 'martial'].includes(normalizeKey(value))
  )
    return undefined
  return { kind: 'weapon', name: value.trim() }
}

export function homebrewWeaponMirrorKey(value: string) {
  const grant = readHomebrewWeaponTraining(value)
  return grant?.kind === 'category' || grant?.kind === 'subset'
    ? grant.name
    : grant?.source
      ? `${grant.name}|${grant.source}`
      : undefined
}

const weaponKey = (grant: WeaponTraining | undefined) =>
  grant &&
  JSON.stringify([
    grant.kind,
    normalizeKey(grant.name),
    grant.kind === 'weapon' ? (grant.source?.trim().toLowerCase() ?? null) : null,
  ])
const weapon = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine(
    (value) => !!readHomebrewWeaponTraining(value),
    'Use simple, martial, a fixed weapon name or an exact item tag with its source.',
  )
const weaponMirror = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (value) => !!readHomebrewWeaponTraining(value, true),
    'Use a weapon category or exact Name|Source key.',
  )
const tool = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((value) => {
    const name = normalizeKey(value)
    const tag = /^\{@item ([^{}|]+)\|([^{}|]+)(?:\|[^{}|]*)?\}$/iu.exec(value)
    return Boolean(
      name &&
        !/[\p{Cc}]|of your choice|choose|one type of/iu.test(value) &&
        !(!tag && /\bor\b|\bexpertise\b/iu.test(value)) &&
        (value.includes('{') ? tag?.[1].trim() && tag[2].trim() : !/[}|]/u.test(value)) &&
        !(name in Object.prototype) &&
        !normalizeGenericToolChoice(value) &&
        !['none', 'any', 'anystandard'].includes(name),
    )
  }, 'Use fixed tool names or exact item tags; tool choices need separate support.')
const toolCount = z.number().int().min(1).max(32)
const toolName = tool.refine(
  (name) => !/[{}|#]/u.test(name),
  'Use a tool name, rather than an item reference, in a choice pool.',
)
const genericToolKeys = ['any', 'anyArtisansTool', 'anyMusicalInstrument', 'anyGamingSet'] as const
const toolPoolName = z.union([
  toolName,
  z.enum(['tool', "artisan's tools", 'musical instrument', 'gaming set']),
])
const toolBlock = z
  .record(
    z.string().min(1).max(128),
    z.union([
      z.literal(true),
      toolCount,
      z
        .strictObject({
          from: z.array(toolPoolName).min(1).max(32).refine(unique),
          count: toolCount.optional(),
        })
        .refine(
          ({ from, count }) =>
            (count ?? 1) <= from.length &&
            ((count ?? 1) === 1 || !from.some(normalizeGenericToolChoice)),
        ),
    ]),
  )
  .superRefine((block, context) => {
    if (!Object.keys(block).length || !unique(Object.keys(block)))
      context.addIssue({ code: 'custom', message: 'Use distinct tool declarations.' })
    for (const [name, value] of Object.entries(block)) {
      const valid =
        name === 'choose'
          ? typeof value === 'object'
          : genericToolKeys.some((key) => key === name)
            ? typeof value === 'number'
            : value === true && toolName.safeParse(name).success
      if (!valid)
        context.addIssue({
          code: 'custom',
          path: [name],
          message: 'Use a fixed tool, a standard category count, or a named choice pool.',
        })
    }
  })
const toolBlocks = z
  .array(toolBlock)
  .max(4)
  .refine(
    (blocks) =>
      blocks.length === 1 ||
      blocks.every((block) => {
        const entries = Object.entries(block)
        return (
          entries.length === 1 &&
          entries[0][1] === 1 &&
          genericToolKeys.some((key) => key === entries[0][0])
        )
      }),
    'Alternative tool blocks must each grant one choice from a standard category.',
  )
const training = z.strictObject({
  armor: z
    .array(
      z
        .string()
        .min(1)
        .max(64)
        .refine((name) => !!normalizeArmorProficiencyCategory(name)),
    )
    .max(4)
    .refine((names) => new Set(names.map(normalizeArmorProficiencyCategory)).size === names.length)
    .optional(),
  armorProficiencies: z.tuple([z.partialRecord(z.enum(armorNames), z.literal(true))]).optional(),
  weapons: z
    .array(weapon)
    .max(32)
    .refine(
      (values) =>
        new Set(values.map((value) => weaponKey(readHomebrewWeaponTraining(value)))).size ===
        values.length,
    )
    .optional(),
  weaponProficiencies: z.tuple([z.record(weaponMirror, z.literal(true))]).optional(),
  tools: z.array(z.string().trim().min(1).max(2048)).max(32).optional(),
  toolProficiencies: toolBlocks.optional(),
  skills: classSkillProficiencies.optional(),
})

/** Armor/weapon mirrors agree; native structured tools are authoritative over display-only text. */
export const homebrewClassProficiencies = training.superRefine((row, context) => {
  if (!row.toolProficiencies)
    for (const [index, name] of (row.tools ?? []).entries()) {
      if (!readFlatClassToolChoice(name) && !tool.safeParse(name).success)
        context.addIssue({
          code: 'custom',
          path: ['tools', index],
          message: 'Use fixed tools, a standard counted tool category, or structured tool choices.',
        })
    }
  if (!row.toolProficiencies && !unique((row.tools ?? []).map(stripItemTag)))
    context.addIssue({
      code: 'custom',
      path: ['tools'],
      message: 'Each fixed tool can appear once.',
    })
  for (const [display, structured] of [
    ['armor', 'armorProficiencies'],
    ['weapons', 'weaponProficiencies'],
  ] as const) {
    const mirror = row[structured]
    if (!mirror) continue
    const names = (row[display] ?? [])
      .map((name) =>
        display === 'weapons'
          ? weaponKey(readHomebrewWeaponTraining(name))
          : normalizeArmorProficiencyCategory(name),
      )
      .sort()
    const keys = Object.keys(mirror[0])
      .map((name) =>
        display === 'weapons'
          ? weaponKey(readHomebrewWeaponTraining(name, true))
          : normalizeArmorProficiencyCategory(name),
      )
      .sort()
    if (new Set(keys).size !== keys.length || JSON.stringify(names) !== JSON.stringify(keys))
      context.addIssue({
        code: 'custom',
        path: [structured],
        message: `The structured proficiencies must match ${display}.`,
      })
  }
})

/** Admission uses the same concrete tool vocabulary and choice pools as normal character setup. */
export function createHomebrewClassToolValidator(
  data: GameData,
  incomingSources: ReadonlySet<string>,
  edition: 'classic' | 'one',
) {
  const resolveItem = createHomebrewItemReferenceResolver(data, incomingSources, edition)
  const items = [...data.items, ...data.itemsBase]
  return (
    owner: { name: string; source: string },
    proficiencies: z.infer<typeof homebrewClassProficiencies> | undefined,
  ) => {
    if (!proficiencies) return true
    const ledger = applyClassGrants(
      { ...owner, startingProficiencies: proficiencies },
      undefined,
      emptyProvenance(),
    )
    const choices = ledger.choices.filter(({ domain }) => domain === 'tools')
    if (!choices.length) return true
    const pools = buildToolSubtypeOptionsByKind({
      items: items.filter((item) => resolveItem(owner.source, item)),
    })
    const fixed = new Set(Object.keys(ledger.proficiencies.tools))
    // A missing named arm must not silently become a smaller category-only pool.
    if (
      choices.some((choice) =>
        choice.optionPool.some(
          (name) =>
            !normalizeGenericToolChoice(name) &&
            !pools.tool.some((tool) => normalizeKey(tool) === normalizeKey(name)),
        ),
      )
    )
      return false
    const slots = choices.flatMap((choice) => {
      const candidates = pools.tool
        .filter(
          (name) => !fixed.has(normalizeKey(name)) && canChooseConcreteTool(choice, name, pools),
        )
        .map(normalizeKey)
      return Array.from({ length: choice.chooseCount }, () => candidates)
    })
    const assigned = new Map<string, number>()
    const assign = (slot: number, visited: Set<string>): boolean => {
      for (const name of slots[slot]) {
        if (visited.has(name)) continue
        visited.add(name)
        const previous = assigned.get(name)
        if (previous === undefined || assign(previous, visited)) {
          assigned.set(name, slot)
          return true
        }
      }
      return false
    }
    return slots.every((_, index) => assign(index, new Set()))
  }
}

export function createHomebrewClassWeaponValidator(
  data: GameData,
  incomingSources: ReadonlySet<string>,
  edition: 'classic' | 'one',
) {
  const validateReference = createHomebrewWeaponReferenceValidator(data, incomingSources, edition)
  return (source: string, proficiencies: { weapons?: string[] } | undefined) =>
    (proficiencies?.weapons ?? []).every((value) => {
      const grant = readHomebrewWeaponTraining(value)
      if (!grant) return false
      if (grant.kind === 'category' || grant.kind === 'subset') return true
      return validateReference(source, grant)
    })
}

const abilityRequirements = z
  .partialRecord(z.enum(abilities), z.number().int().min(1).max(30))
  .refine((row) => Object.keys(row).length > 0, 'Use at least one ability in each alternative.')
export const homebrewClassMulticlassing = z.strictObject({
  requirements: z
    .strictObject({
      str: z.number().int().min(1).max(30).optional(),
      dex: z.number().int().min(1).max(30).optional(),
      con: z.number().int().min(1).max(30).optional(),
      int: z.number().int().min(1).max(30).optional(),
      wis: z.number().int().min(1).max(30).optional(),
      cha: z.number().int().min(1).max(30).optional(),
      or: z.array(abilityRequirements).min(1).max(6).optional(),
    })
    .refine((row) => Object.keys(row).length > 0)
    .optional(),
  proficienciesGained: homebrewClassProficiencies.optional(),
})
