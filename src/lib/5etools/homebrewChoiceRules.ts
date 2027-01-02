import { z } from 'zod'
import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import {
  iterateProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import type { Feat5e } from '@/types/5etools'
import { normalizedChoiceIdPart } from './classChoiceId'
import { asArray, asObject } from './parsers/shared'

const label = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^{}\p{Cc}]+$/u)
const namedObject = z.strictObject({
  name: label,
  source: label.optional(),
  displayEntry: label.optional(),
  visible: z.boolean().optional(),
  visibleStats: z.boolean().optional(),
  visibleList: z.boolean().optional(),
})
const named = z.union([label, namedObject])
const level = z.number().int().min(1).max(20)
const abilities = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha'])
export const homebrewPrerequisites = z
  .array(
    z
      .strictObject({
        level: z
          .union([
            level,
            z.strictObject({
              level,
              class: namedObject.optional(),
              subclass: namedObject.optional(),
            }),
          ])
          .optional(),
        ability: z
          .array(
            z
              .partialRecord(abilities, z.number().int().min(1).max(30))
              .refine((row) => Object.keys(row).length > 0),
          )
          .min(1)
          .max(6)
          .optional(),
        race: z.array(named).min(1).max(16).optional(),
        class: z.array(named).min(1).max(16).optional(),
        background: z.array(named).min(1).max(16).optional(),
        spellcasting: z.literal(true).optional(),
        spellcasting2020: z.literal(true).optional(),
        spellcastingFeature: z.literal(true).optional(),
        spell: z.union([label, z.array(label).min(1).max(32)]).optional(),
        feat: z.array(label).min(1).max(16).optional(),
        feature: z.array(label).min(1).max(16).optional(),
        proficiency: z
          .array(
            z
              .strictObject({
                weapon: z.enum(['simple', 'martial']).optional(),
                armor: z.enum(['light', 'medium', 'heavy', 'shield']).optional(),
              })
              .refine((row) => row.weapon !== undefined || row.armor !== undefined),
          )
          .min(1)
          .max(16)
          .optional(),
        pact: label.optional(),
        patron: label.optional(),
        note: label.optional(),
      })
      .refine((row) => Object.keys(row).some((key) => key !== 'note')),
  )
  .min(1)
  .max(16)
  .optional()

export const homebrewFixedArmorGrants = z
  .tuple([
    z
      .partialRecord(z.enum(['light', 'medium', 'heavy', 'shield']), z.literal(true))
      .refine((row) => Object.keys(row).length > 0),
  ])
  .optional()
export const homebrewFixedWeaponGrants = z
  .tuple([
    z
      .record(
        label.refine(
          (name) =>
            !/[|#]/u.test(name) &&
            !/\b(?:choose|any|all|except|weapons?)\b/iu.test(name) &&
            !(name.trim().toLowerCase() in Object.prototype),
        ),
        z.literal(true),
      )
      .refine(
        (row) =>
          Object.keys(row).length > 0 &&
          new Set(Object.keys(row).map((name) => name.trim().toLowerCase())).size ===
            Object.keys(row).length,
      ),
  ])
  .optional()

const count = z.number().int().min(0).max(32)
const schedule = z.union([
  z.array(count).min(1).max(20),
  z
    .record(z.string().regex(/^(?:\*|[1-9]|1[0-9]|20)$/), count)
    .refine(
      (row) => Object.keys(row).length > 0 && (!('*' in row) || Object.keys(row).length === 1),
    ),
])
export const homebrewOptionProgressions = z
  .array(
    z.strictObject({
      name: label,
      featureType: z
        .array(label)
        .min(1)
        .max(16)
        .refine((rows) => new Set(rows).size === rows.length),
      progression: schedule,
    }),
  )
  .min(1)
  .max(16)
  .refine(
    (rows) =>
      rows.every((row) => !!normalizedChoiceIdPart(row.name)) &&
      new Set(rows.map((row) => normalizedChoiceIdPart(row.name))).size === rows.length,
  )
  .optional()

/** Class progression has a class-level clock; '*' belongs to a fixed feat grant. */
export const homebrewClassOptionProgressions = homebrewOptionProgressions.refine(
  (rows) => !rows?.some((row) => !Array.isArray(row.progression) && '*' in row.progression),
)

/** Feat choices have no class-level clock: upstream uses a fixed '*' quantity. */
export function getDeclaredFeatOptionGroups(feat: Feat5e) {
  if (!hasDeclaredFeatMechanics(feat) || feat.sourceIdentityConflict) return []
  const parsed = homebrewOptionProgressions.safeParse(feat.optionalfeatureProgression)
  if (
    !parsed.success ||
    !parsed.data ||
    parsed.data.length !== 1 ||
    parsed.data[0].featureType.length !== 1
  )
    return []
  const groups = parsed.data.flatMap((row) => {
    const progression = asObject(row.progression)
    const count = progression['*']
    return typeof count === 'number' && count > 0
      ? [{ label: row.name, types: row.featureType, count }]
      : []
  })
  return groups.length === parsed.data.length &&
    groups.reduce((sum, row) => sum + row.count, 0) <= 32
    ? groups
    : []
}

/** Fixed values only; confirmed choices stay separate as source-dependent intent. */
export function getFixedHomebrewFeatProficiencies(feat: Feat5e) {
  return (['skills', 'tools', 'languages', 'armor', 'weapons'] as const).flatMap((domain) => {
    const field = {
      skills: 'skillProficiencies',
      tools: 'toolProficiencies',
      languages: 'languageProficiencies',
      armor: 'armorProficiencies',
      weapons: 'weaponProficiencies',
    }[domain]
    return [...iterateProficiencyBlocks(toProficiencyBlocks(asArray(feat[field])), domain)].flatMap(
      (entry) => (entry.kind === 'fixed' ? [{ domain, name: entry.key }] : []),
    )
  })
}
