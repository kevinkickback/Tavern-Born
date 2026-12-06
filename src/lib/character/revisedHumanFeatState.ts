import { getRevisedHumanFeatGrant } from '@/lib/5etools/revisedHumanFeatRules'
import { applyFeatGrantBlocks } from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import { revisedHumanFeatChoiceId } from '@/lib/provenance/revisedHumanFeatIdentity'
import type { Race5e } from '@/types/5etools'
import type { Character } from '@/types/character'

/** Older revised Humans predate the empty slot. Keep every existing choice and grant intact. */
export function refreshRevisedHumanFeatState(
  character: Character,
  currentRace: Race5e | undefined,
): Character {
  if (
    character.originSystem !== '2024' ||
    character.subrace ||
    !currentRace ||
    norm(character.race) !== norm(currentRace.name) ||
    norm(character.raceSource) !== norm(currentRace.source) ||
    character.provenance.choices.some(({ id }) => id === revisedHumanFeatChoiceId)
  )
    return character
  const grant = getRevisedHumanFeatGrant(currentRace)
  if (!grant) return character
  const provenance = applyFeatGrantBlocks(
    character.provenance,
    grant,
    'race',
    character.race,
    character.raceSource,
  )
  return { ...character, provenance }
}
