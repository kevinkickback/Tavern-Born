import { buildCreatureChoiceSummary, buildCreatureStatBlock } from '@/lib/5etools/creatureStatBlock'
import { formatModifier } from '@/lib/calculations/abilityScores'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import {
  getNumericCreatureArmorClass,
  scaleClassicCompanion,
  scaleClassicCompanionEntries,
} from '@/lib/calculations/classicCompanion'
import { getProficiencyBonus } from '@/lib/calculations/gameRules'
import type { SpellcastingClassDetail } from '@/lib/calculations/spellProfiles.casting'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import type { EarnedCompanionOverrides } from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { AbilityName, Character } from '@/types/character'
import { applyCompanionRuleOverrides, editablePresetRules } from './companionRules'
import { applyEarnedCompanionSaveOverrides } from './companionSavingThrows'
import { applyCompanionStatOverrides } from './manualCompanionStats'

export interface CompanionStatsSource {
  creature?: Creature5e
  className?: string
  classSource?: string
  classicRangerLevel?: number
  flyMatchesWalk?: boolean
  overrides?: EarnedCompanionOverrides
}

export interface CompanionOwnerRules {
  proficiency: number
  abilityModifiers: Readonly<Record<AbilityName, number>>
  spellAttackBonus?: number | null
  spellSaveDC?: number | null
}

function resolveBonusMap(value: Record<string, unknown> | undefined, proficiency: number) {
  if (!value) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, bonus]) => {
      const match =
        typeof bonus === 'string' && /^([+-]?\d+)\s*(?:\+|plus)\s*PB(?:\s*×\s*(2))?$/u.exec(bonus)
      return [
        key,
        match ? formatModifier(Number(match[1]) + proficiency * Number(match[2] ?? 1)) : bonus,
      ]
    }),
  )
}

export function resolveCompanionOwnerRule(entry: unknown, owner: CompanionOwnerRules): unknown {
  if (typeof entry === 'string') {
    return entry
      .replace(
        /\{@hit ([+-]?\d+)\}\s+(?:plus|\+)\s+PB\b/giu,
        (_, base: string) => `{@hit ${Number(base) + owner.proficiency}}`,
      )
      .replace(
        /\{@(damage|dice) ([^{}|]+)\}\s+(?:plus|\+)\s+(PB\b|your (strength|dexterity|constitution|intelligence|wisdom|charisma) modifier\b)/giu,
        (_, tag: string, roll: string, _added: string, ability?: string) => {
          const bonus = ability
            ? owner.abilityModifiers[ability.toLowerCase() as AbilityName]
            : owner.proficiency
          return `{@${tag} ${roll} ${bonus < 0 ? '-' : '+'} ${Math.abs(bonus)}}`
        },
      )
      .replace(
        /\{@(damage|dice) ([^{}]+)\}/gu,
        (_, tag: string, roll: string) =>
          `{@${tag} ${roll.replace(/\bPB\b/gu, String(owner.proficiency))}}`,
      )
      .replace(/\{@hitYourSpellAttack(?: [^}]+)?\}/gu, (tag) =>
        owner.spellAttackBonus == null || owner.spellAttackBonus < 0
          ? tag
          : `{@hit ${owner.spellAttackBonus}}`,
      )
      .replace(/\b(?:DC (?:equals|equal to) )?your (?:spell|spellcasting) save DC\b/giu, (value) =>
        owner.spellSaveDC == null ? value : `{@dc ${owner.spellSaveDC}}`,
      )
  }
  if (Array.isArray(entry)) return entry.map((value) => resolveCompanionOwnerRule(value, owner))
  if (!entry || typeof entry !== 'object') return entry
  const record = entry as Record<string, unknown>
  return {
    ...record,
    ...('entries' in record && { entries: resolveCompanionOwnerRule(record.entries, owner) }),
    ...('entry' in record && { entry: resolveCompanionOwnerRule(record.entry, owner) }),
    ...('items' in record && { items: resolveCompanionOwnerRule(record.items, owner) }),
  }
}

interface CompanionStatsContext {
  classProgression: Character['classProgression']
  proficiencyBonus: number
  abilityModifiers: Readonly<Record<AbilityName, number>>
  spellcastingDetails: readonly SpellcastingClassDetail[]
}

export function getCompanionBondProficiency(
  source: Creature5e | undefined,
  proficiency: number,
  changes: EarnedCompanionOverrides['rules'],
) {
  const grantsBond = (description: string) =>
    /add your proficiency bonus to any ability check or saving throw/iu.test(description)
  return editablePresetRules(source, 'traits', changes?.traits?.edits).some(
    ({ original, entry }) =>
      original.name === 'Primal Bond' &&
      grantsBond(original.description) &&
      grantsBond(entry.description),
  )
    ? proficiency
    : 0
}

export function formatCompanionCheckBonus(value: unknown, bondProficiency = 0) {
  if (typeof value === 'number' || (typeof value === 'string' && /^[+-]?\d+$/u.test(value))) {
    return formatModifier(Number(value) + bondProficiency)
  }
  return typeof value === 'string' ? value : ''
}

export function getCompanionStats(
  companion: CompanionStatsSource | undefined,
  context: CompanionStatsContext,
) {
  const classicLevel = companion?.classicRangerLevel
  const baseCreature = companion?.creature
  const sourceCreature =
    baseCreature && classicLevel
      ? scaleClassicCompanion(baseCreature, classicLevel, context.proficiencyBonus)
      : baseCreature
  const sourceSummary = sourceCreature ? buildCreatureChoiceSummary(sourceCreature) : undefined
  const classEntry = context.classProgression.find(
    (entry) =>
      entry.name === companion?.className &&
      (!companion.classSource || entry.source === companion.classSource),
  )
  const armorFormula =
    /^(\d+)\s*(?:\+|plus)\s*(PB|your (strength|dexterity|constitution|intelligence|wisdom|charisma) modifier)$/iu.exec(
      (sourceSummary?.armorClass ?? '').replace(/\s*\(natural armor\)$/iu, ''),
    )
  const numericArmorClass = getNumericCreatureArmorClass(sourceCreature?.ac?.[0])
  const defaultArmorClass =
    numericArmorClass !== undefined
      ? String(numericArmorClass)
      : armorFormula
        ? String(
            Number(armorFormula[1]) +
              (armorFormula[2].toUpperCase() === 'PB'
                ? context.proficiencyBonus
                : context.abilityModifiers[armorFormula[3].toLowerCase() as AbilityName]),
          )
        : (sourceSummary?.armorClass.match(/^\d+$/u)?.[0] ?? '')
  const hpFormula =
    /^(\d+)\s*(?:\+|plus)\s*(?:your (strength|dexterity|constitution|intelligence|wisdom|charisma) modifier\s*(?:\+|plus)\s*)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten) times your (\w+) level\b/iu.exec(
      sourceCreature?.hp?.special ?? '',
    )
  const numberWords = [
    'zero',
    'one',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten',
  ]
  const multiplier = hpFormula
    ? Number(hpFormula[3]) || numberWords.indexOf(hpFormula[3].toLowerCase())
    : 0
  const hpModifier = hpFormula?.[2]
    ? context.abilityModifiers[hpFormula[2].toLowerCase() as AbilityName]
    : 0
  const defaultMaxHp =
    sourceCreature?.hp?.average != null
      ? String(sourceCreature.hp.average)
      : hpFormula && classEntry?.name.toLowerCase() === hpFormula[4].toLowerCase() && multiplier > 0
        ? String(Number(hpFormula[1]) + hpModifier + multiplier * classEntry.levels)
        : ''
  const casting = context.spellcastingDetails.find(
    (detail) => detail.className === classEntry?.name && detail.classSource === classEntry?.source,
  )
  const spellAttackBonus = casting?.spellAttackBonus
  const dice = /Hit Dice \[d(\d+)s\] equal to your (\w+) level/iu.exec(
    sourceCreature?.hp?.special ?? '',
  )
  const defaultHitDice =
    dice && classEntry?.name.toLowerCase() === dice[2].toLowerCase()
      ? `${classEntry.levels}d${dice[1]}`
      : (sourceCreature?.hp?.formula ?? '')
  const ownerRules = classEntry
    ? {
        proficiency: context.proficiencyBonus,
        abilityModifiers: context.abilityModifiers,
        spellAttackBonus,
        spellSaveDC: casting?.spellSaveDC,
      }
    : undefined
  const defaultCreature =
    sourceCreature && ownerRules
      ? {
          ...sourceCreature,
          ...(defaultArmorClass &&
            numericArmorClass === undefined && {
              ac: [
                {
                  ac: Number(defaultArmorClass),
                  ...(/\(natural armor\)$/iu.test(sourceSummary?.armorClass ?? '') && {
                    from: ['natural armor'],
                  }),
                },
              ],
            }),
          ...(hpFormula &&
            defaultMaxHp && {
              hp: { average: Number(defaultMaxHp), formula: defaultHitDice || undefined },
            }),
          save: resolveBonusMap(sourceCreature.save, ownerRules.proficiency),
          skill: resolveBonusMap(sourceCreature.skill, ownerRules.proficiency),
          ...(sourceCreature.passive === '10 + (PB × 2)' && {
            passive: 10 + 2 * ownerRules.proficiency,
          }),
          ...(/^equals your (?:proficiency )?bonus$/iu.test(
            String(sourceCreature.pbNote ?? ''),
          ) && {
            pb: ownerRules.proficiency,
            pbNote: undefined,
          }),
        }
      : sourceCreature
  const overrides = baseCreature ? companion?.overrides : undefined
  const bondProficiency =
    ownerRules && !classicLevel
      ? getCompanionBondProficiency(baseCreature, ownerRules.proficiency, overrides?.rules)
      : 0
  const edited =
    defaultCreature && overrides
      ? applyCompanionRuleOverrides(
          applyEarnedCompanionSaveOverrides(
            defaultCreature,
            applyCompanionStatOverrides(defaultCreature, overrides),
            overrides.statistics,
            context.proficiencyBonus,
          ),
          overrides.rules,
          baseCreature,
          classicLevel
            ? (entries) => scaleClassicCompanionEntries(entries, context.proficiencyBonus)
            : undefined,
        )
      : defaultCreature
  const creature: Creature5e | undefined =
    edited && ownerRules
      ? {
          ...edited,
          ...(companion?.flyMatchesWalk &&
            overrides?.statistics?.movement?.fly === undefined && {
              speed: { ...edited.speed, fly: edited.speed?.walk },
            }),
          ...(bondProficiency && typeof edited.passive === 'number'
            ? { passive: edited.passive + bondProficiency }
            : {}),
          ...Object.fromEntries(
            (
              [
                'action',
                'trait',
                'bonus',
                'reaction',
                'legendary',
                'mythic',
                'spellcasting',
              ] as const
            ).flatMap((field) =>
              edited[field] ? [[field, resolveCompanionOwnerRule(edited[field], ownerRules)]] : [],
            ),
          ),
        }
      : edited
  const withBond = (bonusMap: Record<string, unknown> | undefined) =>
    bonusMap &&
    Object.fromEntries(
      Object.entries(bonusMap).map(([key, value]) => [
        key,
        formatCompanionCheckBonus(value, bondProficiency),
      ]),
    )
  const stat = creature
    ? buildCreatureStatBlock(
        bondProficiency
          ? { ...creature, save: withBond(creature.save), skill: withBond(creature.skill) }
          : creature,
      )
    : undefined
  const summary = creature ? buildCreatureChoiceSummary(creature) : undefined
  const armorClass =
    overrides?.armorClass === undefined ? defaultArmorClass : String(overrides.armorClass)
  const maxHp = overrides?.maxHp === undefined ? defaultMaxHp : String(overrides.maxHp)
  const hitDice = overrides?.statistics?.hitDice ?? defaultHitDice
  const walkSpeed = creature?.speed?.walk
  const speed = typeof walkSpeed === 'number' ? `${walkSpeed} ft.` : (summary?.speed ?? '')
  const proficiency = stat?.proficiencyBonus ?? ''
  return {
    creature,
    stat,
    summary,
    armorClass,
    maxHp,
    speed,
    proficiency,
    spellAttackBonus,
    hitDice,
    defaultCreature,
    ownerRules,
    bondProficiency,
  }
}

export function getCharacterCompanionStats(
  companion: CompanionStatsSource,
  calculation: CharacterCalculationContext,
) {
  return getCompanionStats(companion, {
    classProgression: calculation.character.classProgression,
    proficiencyBonus: getProficiencyBonus(getTotalCharacterLevel(calculation.character) || 1),
    abilityModifiers: calculation.abilityScores.modifiers,
    spellcastingDetails: calculation.classCasting.details,
  })
}

export function getCompanionStatFacts(stats: ReturnType<typeof getCompanionStats>) {
  const { armorClass, maxHp, hitDice, proficiency, summary, stat } = stats
  return {
    core: [
      { label: 'Armor class', value: armorClass || summary?.armorClass },
      { label: 'Max HP', value: maxHp || summary?.hitPoints },
      { label: 'Movement', value: summary?.speedLines.join('\n') },
      { label: 'Hit Dice', value: hitDice },
    ],
    details: [
      ...(stat?.details.filter((line) => line.value !== '—') ?? []),
      ...(stat?.challenge ? [{ label: 'Challenge', value: stat.challenge }] : []),
      ...(proficiency ? [{ label: 'Proficiency Bonus', value: proficiency }] : []),
    ],
  }
}

const attackLabels: Record<string, string> = {
  'mw,rw': 'Melee or Ranged Weapon Attack',
  mw: 'Melee Weapon Attack',
  rw: 'Ranged Weapon Attack',
  ms: 'Melee Spell Attack',
  rs: 'Ranged Spell Attack',
  m: 'Melee Attack Roll',
  r: 'Ranged Attack Roll',
  'm,r': 'Melee or Ranged Attack Roll',
}

export function formatCompanionRuleEntry(
  entry: unknown,
  spellAttackBonus: number | null | undefined,
): unknown {
  if (typeof entry === 'string') {
    const spellAttack =
      spellAttackBonus == null
        ? 'your spell attack modifier'
        : `${spellAttackBonus >= 0 ? '+' : ''}${spellAttackBonus}`
    return entry
      .replace(
        /\{@(?:atk|atkr) (mw,rw|m,r|mw|rw|ms|rs|m|r)\}/gu,
        (_, mode: string) => `{@atk ${attackLabels[mode]}:}`,
      )
      .replace(/\{@hitYourSpellAttack(?: [^}]+)?\}/gu, spellAttack)
  }
  if (Array.isArray(entry))
    return entry.map((row) => formatCompanionRuleEntry(row, spellAttackBonus))
  if (!entry || typeof entry !== 'object') return entry
  return Object.fromEntries(
    Object.entries(entry).map(([key, value]) => [
      key,
      formatCompanionRuleEntry(value, spellAttackBonus),
    ]),
  )
}
