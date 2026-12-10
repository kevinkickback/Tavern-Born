import { toClassProfileId } from '@/lib/calculations/spellProfiles.constants'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character } from '@/types/character'

const necromancerSpellbookProfileId = toClassProfileId('Wizard', 'XPHB')

const classicProfile = toClassProfileId('Wizard', 'PHB')

/** A retained preparation request is inert until the matching source grants the inscription. */
function isNecromancerFamiliarPreparation(
  character: Character,
  profileId: string,
  reference: string,
) {
  const owners = character.classProgression.filter(
    ({ name, source }) =>
      normalizeOwnerIdentity(name) === 'wizard' && normalizeOwnerIdentity(source) === 'xphb',
  )
  return (
    profileId === necromancerSpellbookProfileId &&
    /^find familiar\|xphb$/i.test(reference) &&
    owners.length === 1 &&
    normalizeOwnerIdentity(owners[0].subclass) === 'necromancer' &&
    normalizeOwnerIdentity(owners[0].subclassSource) === 'au'
  )
}

export function canRetainSpellbookInscription(
  character: Character,
  profileId: string,
  reference: string,
) {
  return (
    isNecromancerFamiliarPreparation(character, profileId, reference) ||
    (profileId === classicProfile &&
      /^animate dead\|phb$/i.test(reference) &&
      character.classProgression.some(
        ({ name, source }) => toClassProfileId(name, source) === classicProfile,
      ))
  )
}
