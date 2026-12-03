import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { CharacterClassEntry, Feat } from '@/types/character'

type FeatClassFields = Pick<Feat, 'className' | 'classSource' | 'classLevel'>

export type FeatClassSlot = Required<FeatClassFields>

export function getFeatClassSlot(feat: FeatClassFields): FeatClassSlot | undefined {
  const { className, classSource, classLevel } = feat
  if (!className?.trim() || !classSource?.trim() || !classLevel) return
  return { className, classSource, classLevel }
}

export function formatFeatClassSlot(
  { className, classSource, classLevel }: FeatClassSlot,
  classes: readonly CharacterClassEntry[] = [],
): string {
  const sourceNeeded = classes.some(
    (entry) =>
      normalizeOwnerIdentity(entry.name) === normalizeOwnerIdentity(className) &&
      !!entry.source?.trim() &&
      normalizeOwnerIdentity(entry.source) !== normalizeOwnerIdentity(classSource),
  )
  return `${sourceNeeded ? `${className} (${classSource})` : className} · Level ${classLevel}`
}
