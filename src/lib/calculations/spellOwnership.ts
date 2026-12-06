import type { ProvenanceLedger, SpellSourceTag } from '@/lib/provenance/types'
import type { Character, SpellProfile } from '@/types/character'
import { getSpellNameKey, getSpellReferenceKey } from './spellIdentity'
import { SPECIAL_SPELL_PROFILE_ID } from './spellProfiles.constants'

export function isSpecialSpellGrant(tag: SpellSourceTag): boolean {
  return !['race', 'subrace', 'class', 'subclass'].includes(tag.sourceType)
}

export function removeUnsupportedSpecialSpells(
  profiles: SpellProfile[],
  before: ProvenanceLedger['spells'],
  after: ProvenanceLedger['spells'],
): SpellProfile[] {
  const removedSpells = new Set(
    Object.entries(before).flatMap(([name, tags]) =>
      tags
        .filter((tag) => !after[name]?.includes(tag))
        .map((tag) => getSpellReferenceKey(name, tag.grantSource)),
    ),
  )
  if (!removedSpells.size) return profiles
  const remainingSpecialGrants = (reference: string) =>
    (after[getSpellNameKey(reference)] ?? []).filter(
      (tag) =>
        isSpecialSpellGrant(tag) &&
        getSpellReferenceKey(reference, tag.grantSource ?? '') === getSpellReferenceKey(reference),
    )
  const retainSelection = (reference: string) =>
    !removedSpells.has(getSpellReferenceKey(reference)) ||
    remainingSpecialGrants(reference).length > 0
  return profiles.map((profile) => {
    if (profile.id !== SPECIAL_SPELL_PROFILE_ID) return profile
    return {
      ...profile,
      cantrips: profile.cantrips.filter(retainSelection),
      spellsKnown: profile.spellsKnown.filter(retainSelection),
      preparedSpells: profile.preparedSpells.filter(retainSelection),
      alwaysPreparedSpells: profile.alwaysPreparedSpells?.filter(retainSelection),
      fixedSpells: profile.fixedSpells?.filter(
        (name) =>
          !removedSpells.has(getSpellReferenceKey(name)) ||
          remainingSpecialGrants(name).some((tag) => tag.sourceType !== 'manual'),
      ),
    }
  })
}

/** Suppress superseded grants in a calculation while retaining independent spell owners. */
export function removeProjectedSpellGrants(
  character: Character,
  remove: (tag: SpellSourceTag) => boolean,
): Character {
  const before = character.provenance.spells
  if (!Object.values(before).some((tags) => tags.some(remove))) return character
  const spells = Object.fromEntries(
    Object.entries(before).flatMap(([name, tags]) => {
      const retained = tags.filter((tag) => !remove(tag))
      return retained.length ? [[name, retained]] : []
    }),
  )
  return {
    ...character,
    provenance: { ...character.provenance, spells },
    spells: {
      ...character.spells,
      spellProfiles: removeUnsupportedSpecialSpells(character.spells.spellProfiles, before, spells),
    },
  }
}

/** A fixed grant protects its exact target, not every printing with the same name. */
export function isFixedProfileSpell(
  profile: SpellProfile,
  ledger: ProvenanceLedger,
  reference: string,
): boolean {
  const key = getSpellReferenceKey(reference)
  return (
    profile.fixedSpells?.some((fixed) => getSpellReferenceKey(fixed) === key) === true ||
    (profile.type === 'special' &&
      (ledger.spells[getSpellNameKey(reference)] ?? []).some(
        (tag) =>
          tag.sourceType === 'feat' &&
          getSpellReferenceKey(reference, tag.grantSource ?? '') === key,
      ))
  )
}
