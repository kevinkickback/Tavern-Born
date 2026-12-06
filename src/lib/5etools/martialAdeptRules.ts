import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import { asArray, asObject } from './parsers/shared'

export function isMartialAdept(feat: { name: string; source?: string }) {
  return (
    normalizeOwnerIdentity(feat.name) === 'martial adept' &&
    normalizeOwnerIdentity(feat.source) === 'phb'
  )
}

export function getMartialAdeptRule(feat: Feat5e) {
  if (!isMartialAdept(feat) || feat.sourceIdentityConflict) return
  const progressions = asArray(feat.optionalfeatureProgression).map(asObject)
  const declaration = progressions[0]
  const types = asArray(declaration?.featureType)
  const progression = asObject(declaration?.progression)
  const count = progression['*']
  if (
    progressions.length !== 1 ||
    declaration.name !== 'Maneuvers' ||
    types.length !== 1 ||
    types[0] !== 'MV:B' ||
    Object.keys(progression).length !== 1 ||
    count !== 2
  )
    return
  const lists = asArray(feat.entries)
    .map(asObject)
    .filter(({ type }) => type === 'list')
  const [selection, resource] = asArray(lists[0]?.items)
  const die =
    typeof resource === 'string' &&
    /one superiority die, which is a \{@dice (d6)\}/.exec(resource)?.[1]
  if (
    lists.length !== 1 ||
    asArray(lists[0]?.items).length !== 2 ||
    typeof selection !== 'string' ||
    !selection.includes('{@filter maneuvers|optionalfeatures|feature type=MV:B}') ||
    !selection.includes('8 + your proficiency bonus + your Strength or Dexterity modifier') ||
    typeof resource !== 'string' ||
    !die ||
    !resource.includes('when you finish a short or long rest')
  )
    return
  return { featureType: types[0], count, abilities: ['str', 'dex'] as const, die, resource }
}
