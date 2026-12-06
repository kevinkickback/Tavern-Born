import type { ProvenanceLedger, SpellSourceTag } from '@/lib/provenance/types'
import type { SpellProfile } from '@/types/character'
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
