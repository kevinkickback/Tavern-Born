import { buildCreatureChoiceSummary, buildCreatureStatBlock } from '@/lib/5etools/creatureStatBlock'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import {
  getNumericCreatureArmorClass,
  scaleClassicCompanion,
} from '@/lib/calculations/classicCompanion'
import { getProficiencyBonus } from '@/lib/calculations/gameRules'
import type { SpellcastingClassDetail } from '@/lib/calculations/spellProfiles.casting'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import type { Creature5e } from '@/types/5etools'
import type { AbilityName, Character } from '@/types/character'

interface CompanionStatsSource {
  creature?: Creature5e
  className?: string
  classSource?: string
  classicRangerLevel?: number
}

interface CompanionStatsContext {
  classProgression: Character['classProgression']
  proficiencyBonus: number
  abilityModifiers: Readonly<Record<AbilityName, number>>
  spellcastingDetails: readonly SpellcastingClassDetail[]
}

export function getCompanionStats(
  companion: CompanionStatsSource | undefined,
  context: CompanionStatsContext,
) {
  const classicLevel = companion?.classicRangerLevel
  const baseCreature = companion?.creature
  const creature =
    baseCreature && classicLevel
      ? scaleClassicCompanion(baseCreature, classicLevel, context.proficiencyBonus)
      : baseCreature
  const stat = creature ? buildCreatureStatBlock(creature) : undefined
  const summary = creature ? buildCreatureChoiceSummary(creature) : undefined
  const classEntry = context.classProgression.find(
    (entry) =>
      entry.name === companion?.className &&
      (!companion.classSource || entry.source === companion.classSource),
  )
  const armorFormula =
    /^(\d+)\s*(?:\+|plus)\s*(PB|your (strength|dexterity|constitution|intelligence|wisdom|charisma) modifier)$/iu.exec(
      (summary?.armorClass ?? '').replace(/\s*\(natural armor\)$/iu, ''),
    )
  const numericArmorClass = getNumericCreatureArmorClass(creature?.ac?.[0])
  const armorClass =
    numericArmorClass !== undefined
      ? String(numericArmorClass)
      : armorFormula
        ? String(
            Number(armorFormula[1]) +
              (armorFormula[2].toUpperCase() === 'PB'
                ? context.proficiencyBonus
                : context.abilityModifiers[armorFormula[3].toLowerCase() as AbilityName]),
          )
        : (summary?.armorClass.match(/^\d+$/u)?.[0] ?? '')
  const hpFormula =
    /^(\d+)\s*(?:\+|plus)\s*(?:your (strength|dexterity|constitution|intelligence|wisdom|charisma) modifier\s*(?:\+|plus)\s*)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten) times your (\w+) level\b/iu.exec(
      creature?.hp?.special ?? '',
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
  const maxHp =
    creature?.hp?.average != null
      ? String(creature.hp.average)
      : hpFormula && classEntry?.name.toLowerCase() === hpFormula[4].toLowerCase() && multiplier > 0
        ? String(Number(hpFormula[1]) + hpModifier + multiplier * classEntry.levels)
        : ''
  const walkSpeed = creature?.speed?.walk
  const speed = typeof walkSpeed === 'number' ? `${walkSpeed} ft.` : (summary?.speed ?? '')
  const proficiency = /^equals your (?:proficiency )?bonus$/iu.test(String(creature?.pbNote ?? ''))
    ? `+${context.proficiencyBonus}`
    : (stat?.proficiencyBonus ?? '')
  const spellAttackBonus = context.spellcastingDetails.find(
    (detail) => detail.className === classEntry?.name && detail.classSource === classEntry?.source,
  )?.spellAttackBonus
  const dice = /Hit Dice \[d(\d+)s\] equal to your (\w+) level/iu.exec(creature?.hp?.special ?? '')
  const hitDice =
    dice && classEntry?.name.toLowerCase() === dice[2].toLowerCase()
      ? `${classEntry.levels}d${dice[1]}`
      : (creature?.hp?.formula ?? '')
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
