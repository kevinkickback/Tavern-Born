import { buildCreatureChoiceSummary, buildCreatureStatBlock } from '@/lib/5etools/creatureStatBlock'
import {
  getNumericCreatureArmorClass,
  scaleClassicCompanion,
} from '@/lib/calculations/classicCompanion'
import type { SpellcastingClassDetail } from '@/lib/calculations/spellProfiles.casting'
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
