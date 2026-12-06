import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import { getManeuverGrant } from './optionalFeatureFollowUpRules'
import { asArray, asObject } from './parsers/shared'

export function isMartialAdept(feat: { name: string; source?: string }) {
  return (
    normalizeOwnerIdentity(feat.name) === 'martial adept' &&
    normalizeOwnerIdentity(feat.source) === 'phb'
  )
}

export function getMartialAdeptRule(feat: Feat5e) {
  if (!isMartialAdept(feat)) return
  const lists = asArray(feat.entries)
    .map(asObject)
    .filter(({ type }) => type === 'list')
  const [selection, resource] = asArray(lists[0]?.items)
  if (lists.length !== 1 || asArray(lists[0]?.items).length !== 2) return
  return getManeuverGrant(feat, 2, selection, resource)
}
