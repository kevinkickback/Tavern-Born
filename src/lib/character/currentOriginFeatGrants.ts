import {
  type EntityLookupSet,
  resolveBackgroundReference,
  resolveRaceReference,
} from '@/lib/5etools/entityResolvers'
import {
  normalizeBackgroundForOriginSystem,
  normalizeRaceSelectionForOriginSystem,
} from '@/lib/calculations/originSystem'
import { applyFeatGrantBlocks } from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'
import { emptyProvenance } from '@/lib/provenance/ledger'
import type { Character } from '@/types/character'

export function getCurrentOriginFeatGrants(character: Character, lookups: EntityLookupSet = {}) {
  const { parentRace, subraceData } = resolveRaceReference(
    {
      name: character.race,
      source: character.raceSource,
      subraceName: character.subrace,
      subraceSource: character.subraceSource,
    },
    lookups,
  )
  const subrace = subraceData && !subraceData.sourceIdentityConflict && subraceData
  const selectedRace =
    parentRace && !parentRace.sourceIdentityConflict && (!character.subrace || subrace)
      ? normalizeRaceSelectionForOriginSystem(
          parentRace,
          subrace || undefined,
          character.originSystem,
        )
      : undefined
  const rawBackground = resolveBackgroundReference(
    {
      name: character.background,
      source: character.backgroundSource,
    },
    lookups,
  )
  const background =
    rawBackground &&
    !rawBackground.sourceIdentityConflict &&
    normalizeBackgroundForOriginSystem(rawBackground, character.originSystem)
  let grants = emptyProvenance()
  if (selectedRace?.race) {
    const { race, subrace } = selectedRace
    grants = applyFeatGrantBlocks(grants, race.feats, 'race', race.name, race.source)
    if (subrace)
      grants = applyFeatGrantBlocks(grants, subrace.feats, 'subrace', subrace.name, subrace.source)
  }
  if (background)
    grants = applyFeatGrantBlocks(
      grants,
      background.feats,
      'background',
      background.name,
      background.source,
    )
  return grants
}
