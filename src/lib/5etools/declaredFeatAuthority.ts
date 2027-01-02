import type { Feat5e } from '@/types/5etools'

/** Parsed capability, independent of pack ownership. Raw imports cannot set either flag. */
export function hasDeclaredFeatMechanics(
  feat: Feat5e | undefined,
): feat is Feat5e & ({ installedHomebrew: true } | { declaredFeatMechanics: true }) {
  return (
    !!feat &&
    !feat.sourceIdentityConflict &&
    (feat.installedHomebrew === true || feat.declaredFeatMechanics === true)
  )
}
