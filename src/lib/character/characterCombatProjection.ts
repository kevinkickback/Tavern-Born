import { formatModifier } from '@/lib/calculations/abilityScores'
import { computeEffectiveCharacterArmorClass } from '@/lib/calculations/armorClass'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getProficiencyBonus } from '@/lib/calculations/gameRules'
import { getEffectiveRaceSize } from '@/lib/calculations/raceUtils'
import { deriveAllSavingThrows, deriveAllSkills } from '@/lib/calculations/skills'
import { getEffectiveMaxHP, getTotalCharacterLevel } from '@/lib/characterUtils'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import type { CharacterAction } from '@/types/actions'

function buildVisionSummary(senses: readonly { type: string; range?: number }[]): string {
  return senses
    .map((sense) => {
      const label = sense.type.charAt(0).toUpperCase() + sense.type.slice(1)
      return sense.range != null ? `${label} ${sense.range} ft.` : label
    })
    .join(', ')
}

function titleCase(value: string): string {
  return value.replace(/^\p{L}/u, (letter) => letter.toUpperCase())
}

function formatActionDamage(action: CharacterAction): string {
  return (action.damage ?? [])
    .map((damage) => {
      const amount = [
        damage.dice,
        damage.bonus === 0
          ? undefined
          : damage.dice
            ? formatModifier(damage.bonus)
            : String(damage.bonus),
      ]
        .filter(Boolean)
        .join(' ')
      return [amount, damage.damageType].filter(Boolean).join(' ')
    })
    .filter(Boolean)
    .join(', ')
}

export function withoutTerminalPunctuation(value: string): string {
  return value.trim().replace(/[.,;:]+$/u, '')
}

export function describeActionMechanics(action: CharacterAction, formatAttack = formatModifier) {
  return [
    action.attackBonus != null ? `${formatAttack(action.attackBonus)} to hit` : undefined,
    action.attackDisadvantage,
    action.save
      ? `DC ${action.save.dc}${action.save.ability ? ` ${titleCase(action.save.ability)}` : ''}`
      : undefined,
    action.range,
    formatActionDamage(action) || undefined,
    action.resourceCost
      ? `${action.resourceCost.amount} ${action.resourceCost.resourceId}`
      : undefined,
    action.recharge?.rest ? `${titleCase(action.recharge.rest)} rest` : undefined,
    action.recharge?.note,
  ]
    .filter((detail): detail is string => Boolean(detail))
    .map(withoutTerminalPunctuation)
}

export function projectCharacterCombatStats(calculationContext: CharacterCalculationContext) {
  const {
    effectiveCharacter: character,
    classes: resolvedClasses,
    raceResolution,
  } = calculationContext
  const effectiveAbilityScores = calculationContext.abilityScores.total
  const level = getTotalCharacterLevel(character) || 1
  const proficiencyBonus = getProficiencyBonus(level)
  const abilityModifiers = calculationContext.abilityScores.modifiers
  const expertiseSkills = character.proficiencies.expertise
  const skillByName = new Map(
    deriveAllSkills(
      abilityModifiers,
      character.proficiencies.skills,
      expertiseSkills,
      proficiencyBonus,
      undefined,
      undefined,
      calculationContext.effects.declarations,
      calculationContext.effects.resolutionContext,
    ).map((skill) => [skill.name, skill] as const),
  )
  const savingThrowByAbility = new Map(
    deriveAllSavingThrows(
      abilityModifiers,
      character.proficiencies.savingThrows,
      proficiencyBonus,
      calculationContext.effects.declarations,
      calculationContext.effects.resolutionContext,
    ).map((save) => [save.ability, save] as const),
  )

  return {
    effectiveAbilityScores,
    abilityModifiers,
    level,
    proficiencyBonus,
    skillByName,
    savingThrowByAbility,
    effectiveArmorClass: computeEffectiveCharacterArmorClass(
      { ...character, equipment: [...calculationContext.equipment.present] },
      effectiveAbilityScores,
      calculationContext.effects.declarations,
    ),
    maxHP: getEffectiveMaxHP(
      character,
      resolvedClasses,
      effectiveAbilityScores,
      calculationContext.effects.declarations,
    ),
    movement: calculationContext.movement,

    visionSummary: buildVisionSummary(calculationContext.senses),
    languageLabels: character.proficiencies.languages.map(formatProficiencyLabel),
    sizeSummary:
      getEffectiveRaceSize(
        raceResolution.mergedRace,
        character.raceSize,
        !!raceResolution.parentRace && (!character.subrace || !!raceResolution.subraceData),
      ) ?? '',
  }
}
