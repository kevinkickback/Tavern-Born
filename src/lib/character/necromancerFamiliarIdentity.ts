import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { toClassProfileId } from '@/lib/calculations/spellProfiles.constants'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Character, SpellProfile } from '@/types/character'
import { isManagedClassSpellProfile } from './managedClassSpellIdentity'

const classicProfile = toClassProfileId('Wizard', 'PHB')
const revisedProfile = toClassProfileId('Wizard', 'XPHB')

export function canRetainSpellbookInscription(
  character: Character,
  profileId: string,
  reference: string,
) {
  const classic = profileId === classicProfile && /^animate dead\|phb$/i.test(reference)
  const revised = profileId === revisedProfile && /^find familiar\|xphb$/i.test(reference)
  if (!classic && !revised) return false
  const owners = character.classProgression.filter(
    ({ name, source }) => norm(name) === 'wizard' && norm(source) === (classic ? 'phb' : 'xphb'),
  )
  const [owner] = owners
  return (
    owners.length === 1 &&
    owner.levels >= (classic ? 6 : 3) &&
    norm(owner.subclass) === (classic ? 'school of necromancy' : 'necromancer') &&
    norm(owner.subclassSource) === (classic ? 'phb' : 'au')
  )
}

/** A learned spell's prepared choice already owns preparation for its exact printing. */
export function getSavedSpellbookInscriptionPreparation(
  character: Character,
  profile: SpellProfile,
) {
  return profile.preparedSpells.find(
    (reference) =>
      canRetainSpellbookInscription(character, profile.id, reference) &&
      !character.managedClassSpellChoices?.some(
        (choice) =>
          choice.prepare &&
          isManagedClassSpellProfile(choice.slot, profile) &&
          getSpellReferenceKey(choice.target.name, choice.target.source) ===
            getSpellReferenceKey(reference),
      ),
  )
}
