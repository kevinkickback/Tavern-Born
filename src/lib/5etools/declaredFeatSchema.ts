import { z } from 'zod'
import {
  iterateProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import {
  getDeclaredFeatOptionGroups,
  homebrewFixedArmorGrants,
  homebrewFixedWeaponGrants,
  homebrewOptionProgressions,
  homebrewPrerequisites,
} from './homebrewChoiceRules'
import { getHomebrewFeatSpellDeclarations } from './homebrewFeatSpells'
import { homebrewSpeciesFields } from './homebrewOrigins'

/** Shared mechanical admission. Callers may impose their own presentation limits. */
export function createDeclaredFeatSchema({
  name: playableName,
  source: identity,
  page,
  entries,
}: {
  name: z.ZodString | z.ZodType<string>
  source: z.ZodString | z.ZodType<string>
  page: z.ZodType<import('@/types/5etools').SourcePage | undefined>
  entries: z.ZodType<unknown[]>
}) {
  const abilityNames = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const
  const featAbilityAmount = z.number().int().min(1).max(30)
  const fixedFeatAbility = featAbilityAmount.optional()
  const featAbilityMaximum = z.number().int().min(20).max(30).optional()
  const featAbility = z.union([
    z
      .strictObject({
        str: fixedFeatAbility,
        dex: fixedFeatAbility,
        con: fixedFeatAbility,
        int: fixedFeatAbility,
        wis: fixedFeatAbility,
        cha: fixedFeatAbility,
        max: featAbilityMaximum,
      })
      .refine((block) => abilityNames.some((key) => block[key] !== undefined)),
    z.strictObject({
      max: featAbilityMaximum,
      choose: z.strictObject({
        from: z
          .array(z.enum(abilityNames))
          .min(1)
          .max(6)
          .refine((choices) => new Set(choices).size === choices.length),
        count: z.literal(1).default(1),
        amount: featAbilityAmount.optional(),
      }),
    }),
  ])
  return z
    .strictObject({
      name: playableName,
      source: identity,
      page,
      entries,
      category: z.enum(['O', 'G', 'FS', 'EB']).optional(),
      prerequisite: homebrewPrerequisites,
      armorProficiencies: homebrewFixedArmorGrants,
      weaponProficiencies: homebrewFixedWeaponGrants,
      skillProficiencies: homebrewSpeciesFields.skillProficiencies,
      toolProficiencies: homebrewSpeciesFields.toolProficiencies,
      languageProficiencies: homebrewSpeciesFields.languageProficiencies,
      expertise: z.tuple([z.strictObject({ anyProficientSkill: z.literal(1) })]).optional(),
      optionalfeatureProgression: homebrewOptionProgressions,
      additionalSpells: z.array(z.custom<AdditionalSpellBlock>()).min(1).max(6).optional(),
      ability: z.array(featAbility).length(1).optional(),
      repeatable: z.boolean().optional(),
      resist: homebrewSpeciesFields.resist,
      immune: homebrewSpeciesFields.immune,
      conditionImmune: homebrewSpeciesFields.conditionImmune,
    })
    .refine(
      (row) =>
        !row.additionalSpells ||
        (JSON.stringify(row.additionalSpells).length <= 8192 &&
          getHomebrewFeatSpellDeclarations({ ...row, installedHomebrew: true }).length > 0),
      'Use a supported fixed-spell or ability-linked school choice with matching casting rules text.',
    )
    .refine((row) => !row.ability || !row.repeatable)
    .refine(
      (row) =>
        (['skills', 'tools', 'languages'] as const).every((domain) => {
          const field = (
            {
              skills: 'skillProficiencies',
              tools: 'toolProficiencies',
              languages: 'languageProficiencies',
            } as const
          )[domain]
          const declarations = [
            ...iterateProficiencyBlocks(toProficiencyBlocks(row[field]), domain),
          ]
          return (
            declarations.filter((entry) => entry.kind !== 'fixed').length <= 1 &&
            declarations.every(
              (entry) =>
                entry.kind === 'fixed' ||
                (entry.kind === 'choose' && domain === 'skills') ||
                (entry.kind === 'generic-tool' && domain === 'tools') ||
                (entry.kind === 'any-standard' && !entry.standardOnly),
            )
          )
        }),
      'Use fixed proficiencies and one supported choice pool per proficiency type.',
    )
    .refine(
      (row) =>
        !row.optionalfeatureProgression ||
        getDeclaredFeatOptionGroups({ ...row, installedHomebrew: true }).length > 0,
      'Feat option grants require one fixed-count progression and one option type.',
    )
    .refine(
      (row) =>
        !row.repeatable ||
        (!row.armorProficiencies &&
          !row.weaponProficiencies &&
          !row.skillProficiencies &&
          !row.toolProficiencies &&
          !row.languageProficiencies &&
          !row.expertise &&
          !row.optionalfeatureProgression &&
          !row.additionalSpells),
      'Repeatable grants require a separate acquisition model.',
    )
}
