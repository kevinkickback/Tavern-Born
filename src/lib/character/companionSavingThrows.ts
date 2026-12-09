import { getCreatureChallengeRatingValue } from '@/lib/5etools/creatureStatBlock'
import { ABILITY_CATALOG_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { formatModifier } from '@/lib/calculations/abilityScores'
import { getAbilityModifier } from '@/lib/calculations/gameRules'
import type { ManualCompanionStatistics } from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'

export type CompanionSaveTraining = NonNullable<ManualCompanionStatistics['saveTraining']>
export type CompanionSaveAbility = (typeof ABILITY_CATALOG_FALLBACK)[number]['abbreviation']

function inheritsSaveProficiency(source: Creature5e | undefined, ability: CompanionSaveAbility) {
  if (Array.isArray(source?.saveProficiencies)) return source.saveProficiencies.includes(ability)
  return source?.save?.[ability] != null
}

export function changeManualCompanionSaveProficiency(
  training: CompanionSaveTraining,
  source: Creature5e | undefined,
  ability: CompanionSaveAbility,
  proficient: boolean,
): CompanionSaveTraining {
  const updated = { ...training }
  if (proficient === inheritsSaveProficiency(source, ability)) delete updated[ability]
  else updated[ability] = { proficient }
  return updated
}

export function getManualCompanionProficiency(challenge: Creature5e['cr'], frozenBonus?: unknown) {
  const rating = getCreatureChallengeRatingValue(challenge)
  const hasRating =
    rating !== null &&
    ((Number.isInteger(rating) && rating >= 0 && rating <= 30) ||
      rating === 1 / 8 ||
      rating === 1 / 4 ||
      rating === 1 / 2)
  // Both editions use +2 through CR 4 and increase it every four CR thereafter.
  return {
    bonus:
      typeof frozenBonus === 'number'
        ? frozenBonus
        : hasRating
          ? 2 + Math.ceil(Math.max(0, rating - 4) / 4)
          : 2,
    hasRating,
  }
}

export function getManualCompanionSaveTraining(
  source: Creature5e | undefined,
  stats: ManualCompanionStatistics | undefined,
): CompanionSaveTraining {
  const training = { ...stats?.saveTraining }
  if (!stats?.saves) return training

  const { bonus } = getManualCompanionProficiency(
    stats.challenge === undefined ? source?.cr : stats.challenge,
  )
  for (const { abbreviation } of ABILITY_CATALOG_FALLBACK) {
    const legacy = stats.saves[abbreviation]
    if (training[abbreviation] || legacy === undefined) continue
    if (legacy === null) {
      training[abbreviation] = { proficient: false }
      continue
    }
    const override = stats.abilities?.[abbreviation]
    const oldScore = override === undefined ? source?.[abbreviation] : override
    const adjustment = legacy - bonus - (oldScore == null ? 0 : getAbilityModifier(oldScore))
    // Explicit legacy values appeared as trained in the printable sheet.
    training[abbreviation] = {
      proficient: true,
      ...(adjustment !== 0 || oldScore == null ? { adjustment } : {}),
    }
  }
  return training
}

export function getManualCompanionSave(
  ability: CompanionSaveAbility,
  score: number | undefined,
  bonus: number,
  training: CompanionSaveTraining,
  source: Creature5e | undefined,
) {
  const choice = training[ability]
  const proficient = choice?.proficient ?? inheritsSaveProficiency(source, ability)
  const adjustment = choice?.adjustment
  const modifier = score === undefined ? undefined : getAbilityModifier(score)
  const total =
    modifier === undefined && adjustment === undefined
      ? undefined
      : (modifier ?? 0) + (proficient ? bonus : 0) + (adjustment ?? 0)
  return { proficient, modifier, total, adjustment }
}

export function getEarnedCompanionSave(
  ability: CompanionSaveAbility,
  score: number | undefined,
  bonus: number,
  training: CompanionSaveTraining,
  source: Creature5e | undefined,
) {
  const choice = training[ability]
  if (choice) return getManualCompanionSave(ability, score, bonus, training, source)
  const modifier = score === undefined ? undefined : getAbilityModifier(score)
  const sourceScore = source?.[ability]
  const raw = source?.save?.[ability]
  const sourceTotal =
    typeof raw === 'number' || (typeof raw === 'string' && /^[+-]?\d+$/u.test(raw))
      ? Number(raw)
      : undefined
  const total =
    sourceTotal === undefined
      ? modifier
      : modifier === undefined || sourceScore === undefined
        ? sourceTotal
        : modifier + sourceTotal - getAbilityModifier(sourceScore)
  return {
    proficient: inheritsSaveProficiency(source, ability),
    modifier,
    total,
    adjustment: undefined,
  }
}

export function applyEarnedCompanionSaveOverrides(
  source: Creature5e,
  creature: Creature5e,
  stats: ManualCompanionStatistics | undefined,
  proficiency: number,
) {
  if (!stats?.abilities && !stats?.saveTraining) return creature
  const save = { ...creature.save }
  for (const { abbreviation } of ABILITY_CATALOG_FALLBACK) {
    const explicit = stats.saveTraining?.[abbreviation]
    if (!explicit && (stats.abilities?.[abbreviation] === undefined || save[abbreviation] == null))
      continue
    if (explicit?.proficient === false) {
      delete save[abbreviation]
      continue
    }
    const result = getEarnedCompanionSave(
      abbreviation,
      creature[abbreviation],
      proficiency,
      stats.saveTraining ?? {},
      source,
    )
    if (result.total !== undefined) save[abbreviation] = formatModifier(result.total)
  }
  return { ...creature, save: Object.keys(save).length ? save : undefined }
}

export function applyManualCompanionSaves(
  source: Creature5e,
  creature: Creature5e,
  stats: ManualCompanionStatistics | undefined,
) {
  const { bonus, hasRating } = getManualCompanionProficiency(creature.cr)
  const training = getManualCompanionSaveTraining(source, stats)
  const save = { ...source.save }
  let hasProficientSave = false
  for (const { abbreviation } of ABILITY_CATALOG_FALLBACK) {
    const result = getManualCompanionSave(
      abbreviation,
      creature[abbreviation],
      bonus,
      training,
      source,
    )
    if (result.proficient) {
      hasProficientSave = true
      save[abbreviation] = result.total === undefined ? '' : formatModifier(result.total)
    } else delete save[abbreviation]
  }
  return {
    ...creature,
    ...(hasRating || hasProficientSave ? { pb: bonus } : {}),
    save: Object.keys(save).length ? save : undefined,
  }
}
