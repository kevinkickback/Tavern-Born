import {
  getManagedClassSpellDomain,
  isManagedClassSpellProfile,
} from '@/lib/character/managedClassSpellIdentity'
import type { ManagedClassSpellStatus } from '@/lib/character/managedClassSpells'
import type { ClassFixedSpellStatus } from '@/lib/character/optionalClassFixedSpells'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { SpellProfile } from '@/types/character'
import { getSpellReferenceKey } from './spellIdentity'

export function getActiveManagedClassSpellStatuses(
  statuses: readonly ManagedClassSpellStatus[],
  reference: string,
  profile?: SpellProfile,
) {
  const key = getSpellReferenceKey(reference)
  return statuses.filter(
    ({ active, choice, supersededAt }) =>
      active &&
      supersededAt === undefined &&
      (!profile || isManagedClassSpellProfile(choice.slot, profile)) &&
      getSpellReferenceKey(choice.target.name, choice.target.source) === key,
  )
}

/** Arcanum casts without ordinary preparation. Specialty notes alone do not grant preparation. */
export function hasActiveMysticArcanum(
  statuses: readonly ManagedClassSpellStatus[],
  reference: string,
  profile: SpellProfile,
): boolean {
  return getActiveManagedClassSpellStatuses(statuses, reference, profile).some(
    ({ choice }) => getManagedClassSpellDomain(choice.slot) === 'class-arcanum',
  )
}

/** Only current projected grants supply casting semantics; saved membership alone supplies none. */
export function getManagedSpellCastingNotes(
  statuses: readonly ManagedClassSpellStatus[],
  reference: string,
  profile?: SpellProfile,
): string[] {
  return [
    ...new Set(
      getActiveManagedClassSpellStatuses(statuses, reference, profile).flatMap(({ castingNote }) =>
        castingNote ? [castingNote] : [],
      ),
    ),
  ]
}

export function isFixedClassSpellProfile(status: ClassFixedSpellStatus, profile: SpellProfile) {
  return (
    profile.type === 'class' &&
    normalizeOwnerIdentity(profile.className) === status.owner[1] &&
    normalizeOwnerIdentity(profile.classSource) === status.owner[2]
  )
}

export function getFixedClassSpellCastingNotes(
  statuses: readonly ClassFixedSpellStatus[],
  reference: string,
  profile?: SpellProfile,
): string[] {
  const key = getSpellReferenceKey(reference)
  return statuses.flatMap((status) =>
    status.active &&
    status.castingNote &&
    (!profile || isFixedClassSpellProfile(status, profile)) &&
    getSpellReferenceKey(status.reference) === key
      ? [status.castingNote]
      : [],
  )
}
