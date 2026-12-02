import { CORE_RULES_METADATA } from '@/lib/5etools/rulesetMetadata'
import type { OriginSystem, VariantRules } from '@/types/character'

export type AbilityScoreMethod = NonNullable<VariantRules['abilityScoreMethod']>

export interface AbilityScoreMethodOption {
  value: AbilityScoreMethod
  label: string
  description: string
}

function formatScoreList(scores: readonly number[]): string {
  if (scores.length < 2) return scores.join('')
  return `${scores.slice(0, -1).join(', ')}, and ${scores[scores.length - 1]}`
}

function getPointBuyPointsSpent(scores: readonly number[], originSystem: OriginSystem) {
  const { pointBuyMin, pointBuyMax, pointBuyCosts } = CORE_RULES_METADATA[originSystem]
  const costs: Readonly<Record<number, number>> = pointBuyCosts

  const isValid = scores.every(
    (score) => Number.isInteger(score) && score >= pointBuyMin && score <= pointBuyMax,
  )
  return isValid ? scores.reduce((spent, score) => spent + (costs[score] ?? 0), 0) : undefined
}

export function isPointBuyWithinBudget(
  scores: readonly number[],
  originSystem: OriginSystem,
): boolean {
  const spent = getPointBuyPointsSpent(scores, originSystem)
  return spent !== undefined && spent <= CORE_RULES_METADATA[originSystem].pointBuyBudget
}

export function isPointBuyComplete(scores: readonly number[], originSystem: OriginSystem): boolean {
  return (
    getPointBuyPointsSpent(scores, originSystem) ===
    CORE_RULES_METADATA[originSystem].pointBuyBudget
  )
}

export function getAbilityScoreMethodOptions(
  originSystem: OriginSystem,
): AbilityScoreMethodOption[] {
  const rules = CORE_RULES_METADATA[originSystem]
  return [
    {
      value: 'point-buy',
      label: 'Point Buy',
      description: `Spend ${rules.pointBuyBudget} points to customize your six ability scores, from ${rules.pointBuyMin} to ${rules.pointBuyMax} before bonuses.`,
    },
    {
      value: 'standard-array',
      label: 'Standard Array',
      description: `Assign ${formatScoreList(rules.standardArray)} to your six abilities in any order.`,
    },
    {
      value: 'custom',
      label: 'Custom',
      description:
        'Enter ability scores freely, including rolled scores; no generation restrictions are enforced.',
    },
  ]
}
