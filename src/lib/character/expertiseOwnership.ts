import { normalizeKey } from '@/lib/provenance/normalization'
import type { Character } from '@/types/character'
import type { CharacterCommandResult } from './commands/commandResult'

export function hasManualExpertise(character: Character, skill: string): boolean {
  const key = normalizeKey(skill)
  const owners = character.provenance.proficiencies.expertise?.[key] ?? []
  return (
    character.proficiencies.expertise.some((name) => normalizeKey(name) === key) &&
    (!owners.length ||
      owners.some((tag) => tag.sourceType === 'manual' && tag.sourceName === 'User Choice'))
  )
}

/** Expertise owners expire with their materialized selection, including proficiency loss. */
export function reconcileExpertiseOwnership<T extends CharacterCommandResult>(result: T): T {
  const proficiencies = result.characterPatch.proficiencies
  const owners = result.provenanceUpdate.proficiencies.expertise
  if (!proficiencies || !owners) return result
  const active = new Set(proficiencies.expertise.map(normalizeKey))
  const retained = Object.fromEntries(Object.entries(owners).filter(([skill]) => active.has(skill)))
  if (Object.keys(retained).length === Object.keys(owners).length) return result
  return {
    ...result,
    provenanceUpdate: {
      ...result.provenanceUpdate,
      proficiencies: { ...result.provenanceUpdate.proficiencies, expertise: retained },
    },
  }
}
