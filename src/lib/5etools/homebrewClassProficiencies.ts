import { z } from 'zod'
import { getNormalizedItemTraits } from '@/lib/calculations/itemClassification'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import {
  normalizeGenericToolChoice,
  normalizeKey,
  stripItemTag,
} from '@/lib/provenance/normalization'
import type { GameData } from '@/types/5etools'
import { createHomebrewItemReferenceResolver } from './homebrewOrigins'
import { exactStartingItemUid } from './startingEquipmentIdentity'

const armorNames = ['light', 'medium', 'heavy', 'shield'] as const
const weaponNames = ['simple', 'martial'] as const
const abilities = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const
const unique = (values: readonly string[]) =>
  new Set(values.map(normalizeKey)).size === values.length

type WeaponTraining =
  | { kind: 'category'; name: 'simple' | 'martial' }
  | { kind: 'weapon'; name: string; source?: string }

/** Display tags and structured UID keys share a target; a bare name never implies a source. */
export function readHomebrewWeaponTraining(
  value: string,
  structured = false,
): WeaponTraining | undefined {
  value = value.trim()
  if (/[\p{Cc}]/u.test(value)) return undefined
  if (weaponNames.some((name) => value === name))
    return { kind: 'category', name: value as 'simple' | 'martial' }
  const tag = !structured && /^\{@item ([^{}|]+)\|([^{}|]+)(?:\|[^{}|]*)?\}$/iu.exec(value)
  const reference = tag
    ? exactStartingItemUid(`${tag[1]}|${tag[2]}`)
    : structured
      ? exactStartingItemUid(value)
      : undefined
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
  return grant?.kind === 'category'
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
        (value.includes('{') ? tag?.[1].trim() && tag[2].trim() : !/[}|]/u.test(value)) &&
        !(name in Object.prototype) &&
        !normalizeGenericToolChoice(value) &&
        !['none', 'any', 'anystandard'].includes(name),
    )
  }, 'Use fixed tool names or exact item tags; tool choices need separate support.')
const skills = z.tuple([
  z.union([
    z.strictObject({
      choose: z
        .strictObject({
          from: z.array(z.enum(ALL_SKILLS)).min(1).max(18).refine(unique),
          count: z.number().int().min(1).max(18),
        })
        .refine(({ from, count }) => count <= from.length),
    }),
    z.strictObject({ any: z.number().int().min(1).max(18) }),
  ]),
])
const training = z.strictObject({
  armor: z.array(z.enum(armorNames)).max(4).refine(unique).optional(),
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
  tools: z
    .array(tool)
    .max(32)
    .refine((values) => unique(values.map(stripItemTag)))
    .optional(),
  toolProficiencies: z.tuple([z.record(z.string().min(1).max(128), z.literal(true))]).optional(),
  skills: skills.optional(),
})

/** Native display and structured mirrors must describe the same grants, never competing authority. */
export const homebrewClassProficiencies = training.superRefine((row, context) => {
  for (const [display, structured] of [
    ['armor', 'armorProficiencies'],
    ['weapons', 'weaponProficiencies'],
    ['tools', 'toolProficiencies'],
  ] as const) {
    const mirror = row[structured]
    if (!mirror) continue
    const names = (row[display] ?? [])
      .map((name) =>
        display === 'weapons'
          ? weaponKey(readHomebrewWeaponTraining(name))
          : normalizeKey(stripItemTag(name)),
      )
      .sort()
    const keys = Object.keys(mirror[0])
      .map((name) =>
        display === 'weapons'
          ? weaponKey(readHomebrewWeaponTraining(name, true))
          : normalizeKey(name),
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

export function createHomebrewClassWeaponValidator(
  data: GameData,
  incomingSources: ReadonlySet<string>,
  edition: 'classic' | 'one',
) {
  const resolveItem = createHomebrewItemReferenceResolver(data, incomingSources, edition)
  const items = [...data.items, ...data.itemsBase]
  return (source: string, proficiencies: { weapons?: string[] } | undefined) =>
    (proficiencies?.weapons ?? []).every((value) => {
      const grant = readHomebrewWeaponTraining(value)
      if (!grant) return false
      if (grant.kind === 'category') return true
      const eligible = (reference: { name: string; source: string }) => {
        const item = resolveItem(source, reference)
        return !!item && getNormalizedItemTraits(item).isWeapon
      }
      return grant.source
        ? eligible({ name: grant.name, source: grant.source })
        : items.some(
            (item) => normalizeKey(item.name) === normalizeKey(grant.name) && eligible(item),
          )
    })
}

const abilityRequirements = z
  .partialRecord(z.enum(abilities), z.number().int().min(1).max(30))
  .refine(
    (row) => Object.keys(row).length === 1,
    'Use one ability per alternative; compound native OR blocks need separate eligibility support.',
  )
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
