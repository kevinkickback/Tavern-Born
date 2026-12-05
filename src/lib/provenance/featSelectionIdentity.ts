import { normalizeKey, normalizeOwnerIdentity } from './normalization'

export type FeatSelectionKind = 'ordinary' | 'bonus'

/** Separate complete fields; literal pipes and markup are not reference syntax here. */
export function getFeatSelectionKey(feat: { name: string; source?: string }): string {
  return JSON.stringify([normalizeOwnerIdentity(feat.name), normalizeOwnerIdentity(feat.source)])
}

export function getSelectedFeatOwnerKey(kind: FeatSelectionKind): string {
  return `selection:${kind}`
}

export function getOriginFeatChoicePrefix(type: string, name: string) {
  return `${type}:${normalizeKey(name)}:feats:`
}

export function isOriginFeatHistoryOwner(owner: string, origin: { type: string; name: string }) {
  const prefix = `choice:${getOriginFeatChoicePrefix(origin.type, origin.name)}`
  return (
    owner.startsWith(prefix) && /^(any|category):(?:0|[1-9]\d*)$/.test(owner.slice(prefix.length))
  )
}

export function isFeatSetupHistoryOwner(owner: string): boolean {
  if (owner.length > 1200 || owner !== owner.trim() || /\p{Cc}/u.test(owner)) return false
  const delimiter = owner.indexOf(':')
  const kind = owner.slice(0, delimiter)
  const key = owner.slice(delimiter + 1)
  return (
    delimiter > 0 &&
    ((kind === 'selection' && (key === 'ordinary' || key === 'bonus')) ||
      (kind === 'fixed' && key === normalizeOwnerIdentity(key)) ||
      ((kind === 'class' || kind === 'choice') && Boolean(key.trim())))
  )
}
