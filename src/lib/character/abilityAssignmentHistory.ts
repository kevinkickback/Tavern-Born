import { ABILITY_NAMES } from '@/lib/calculations/abilityScores'
import type { Character } from '@/types/character'
import type {
  AbilityAssignmentHistoryValue,
  PendingAbilityAssignmentHistoryEntry,
} from '@/types/characterHistory'

export function readAbilityAssignment(
  character: Pick<Character, 'abilityScores' | 'variantRules'>,
): AbilityAssignmentHistoryValue {
  return {
    method: character.variantRules?.abilityScoreMethod ?? null,
    scores: character.abilityScores,
  }
}

export function sameAbilityAssignment(
  before: AbilityAssignmentHistoryValue | null,
  after: AbilityAssignmentHistoryValue,
) {
  return (
    !!before &&
    before.method === after.method &&
    ABILITY_NAMES.every((ability) => before.scores[ability] === after.scores[ability])
  )
}

export function captureAbilityAssignment(
  before: AbilityAssignmentHistoryValue | null,
  after: AbilityAssignmentHistoryValue,
): PendingAbilityAssignmentHistoryEntry[] {
  if (sameAbilityAssignment(before, after)) return []
  return [
    {
      kind: 'base-ability-assignment',
      actor: 'player',
      id: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      at: new Date().toISOString(),
      ownerLabel: 'Ability Scores',
      before: before && { method: before.method, scores: { ...before.scores } },
      after: { method: after.method, scores: { ...after.scores } },
    },
  ]
}
