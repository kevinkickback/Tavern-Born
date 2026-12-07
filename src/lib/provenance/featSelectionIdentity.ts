import { normalizeKey, normalizeOwnerIdentity } from './normalization'
import { type ChoiceRecord, type SourceTag, sourceTypes } from './types'

export type FeatSelectionKind = 'ordinary' | 'bonus'

type SelectedFeatIdentity = {
  name: string
  source?: string
  id?: string
  className?: string
  classSource?: string
  classLevel?: number
  epicBoonTarget?: string
}

/** Separate complete fields; literal pipes and markup are not reference syntax here. */
export function getFeatSelectionKey(feat: { name: string; source?: string }): string {
  return JSON.stringify([normalizeOwnerIdentity(feat.name), normalizeOwnerIdentity(feat.source)])
}

const EXACT_FEAT_OPTION_PREFIX = 'feat:'

export function getExactFeatOptionKey(feat: { name: string; source?: string }): string {
  return EXACT_FEAT_OPTION_PREFIX + getFeatSelectionKey(feat)
}

export function hasExactFeatOptions(optionPool: readonly string[]): boolean {
  return optionPool.some((option) => option.startsWith(EXACT_FEAT_OPTION_PREFIX))
}

const earnedMagicInitiatePrefix = 'ordinary:magic-initiate:'
const earnedFeatOwnerPrefix = 'selection:ordinary:slot:'

export function isRevisedMagicInitiate(feat: { name: string; source?: string }) {
  return getFeatSelectionKey(feat) === '["magic initiate","xphb"]'
}

export function getEarnedMagicInitiateId(feat: SelectedFeatIdentity) {
  const name = normalizeOwnerIdentity(feat.className)
  const source = normalizeOwnerIdentity(feat.classSource)
  const level = feat.classLevel ?? 0
  if (
    isRevisedMagicInitiate(feat) &&
    name &&
    source &&
    Number.isInteger(level) &&
    level > 0 &&
    level <= 20
  )
    return (
      earnedMagicInitiatePrefix + JSON.stringify([name, source, level, feat.epicBoonTarget ?? ''])
    )
}

export function hasEarnedMagicInitiateId(feat: SelectedFeatIdentity) {
  return !!feat.id?.startsWith(earnedMagicInitiatePrefix)
}

export function getSelectedFeatOwnerKey(
  kind: FeatSelectionKind,
  feat?: SelectedFeatIdentity,
): string {
  if (kind === 'ordinary' && feat?.id && feat.id === getEarnedMagicInitiateId(feat))
    return earnedFeatOwnerPrefix + feat.id
  return `selection:${kind}`
}

export function isEarnedFeatOwner(owner: string) {
  return owner.startsWith(earnedFeatOwnerPrefix + earnedMagicInitiatePrefix)
}

export function getOriginFeatChoicePrefix(type: string, name: string) {
  return `${type}:${normalizeKey(name)}:feats:`
}

export function isMixedOriginFeatChoice(choice: ChoiceRecord) {
  const prefix = getOriginFeatChoicePrefix(choice.sourceTag.sourceType, choice.sourceTag.sourceName)
  return (
    choice.domain === 'feats' &&
    (choice.id.startsWith(`${prefix}mixed:`) || /:feats:mixed:[^:]*$/.test(choice.id))
  )
}

export function isSourceDerivedBackgroundFeatSlot(choice: ChoiceRecord) {
  const { sourceType, sourceName } = choice.sourceTag
  const kind = isMixedOriginFeatChoice(choice) ? 'mixed' : 'named'
  return (
    choice.domain === 'feats' &&
    sourceType === 'background' &&
    choice.id === `${getOriginFeatChoicePrefix(sourceType, sourceName)}${kind}:0` &&
    choice.chooseCount === 1 &&
    choice.selected.length <= 1 &&
    (choice.selectedRefs?.length ?? 0) <= 1
  )
}

export function isExactOriginFeatChoice(choice: ChoiceRecord) {
  const { sourceType, sourceName } = choice.sourceTag
  const prefix = getOriginFeatChoicePrefix(sourceType, sourceName)
  return (
    choice.domain === 'feats' &&
    (hasExactFeatOptions(choice.optionPool) ||
      isMixedOriginFeatChoice(choice) ||
      choice.id.startsWith(`${prefix}named:`) ||
      /:feats:named:[^:]*$/.test(choice.id))
  )
}

export function isOriginFeatHistoryOwner(owner: string, origin: { type: string; name: string }) {
  const prefix = `choice:${getOriginFeatChoicePrefix(origin.type, origin.name)}`
  return (
    owner.startsWith(prefix) &&
    /^(any|category|named|mixed):(?:0|[1-9]\d*)$/.test(owner.slice(prefix.length))
  )
}

export function isFeatSetupHistoryOwner(owner: string): boolean {
  if (owner.length > 1200 || owner !== owner.trim() || /\p{Cc}/u.test(owner)) return false
  const delimiter = owner.indexOf(':')
  const kind = owner.slice(0, delimiter)
  const key = owner.slice(delimiter + 1)
  return (
    delimiter > 0 &&
    ((kind === 'selection' &&
      (key === 'ordinary' || key === 'bonus' || isEarnedFeatOwner(owner))) ||
      (kind === 'fixed' && key === normalizeOwnerIdentity(key)) ||
      ((kind === 'class' || kind === 'choice') && Boolean(key.trim())))
  )
}

function encodeFeatSetupOwner(printing: string, owner: string, provider: string[] | null) {
  return JSON.stringify([printing, owner, provider])
}

export function getFeatSetupOwnerIdentity(
  feat: { name: string; source?: string },
  owner: string,
  provider?: SourceTag,
) {
  return encodeFeatSetupOwner(
    getFeatSelectionKey(feat),
    owner,
    provider
      ? [
          provider.sourceType,
          provider.sourceName,
          provider.sourceRef ?? '',
          provider.grantSource ?? '',
          provider.grantVariant ?? '',
        ]
      : null,
  )
}

export function isFeatSetupOwnerIdentity(
  value: string,
  feat: { name: string; source: string },
): boolean {
  try {
    const parts: unknown = JSON.parse(value)
    if (!Array.isArray(parts) || parts.length !== 3) return false
    const [printing, owner, provider] = parts
    if (
      printing !== getFeatSelectionKey(feat) ||
      typeof owner !== 'string' ||
      encodeFeatSetupOwner(printing, owner, provider) !== value
    )
      return false
    if (owner.startsWith('fixed:')) {
      return (
        Array.isArray(provider) &&
        provider.length === 5 &&
        provider.every((field) => typeof field === 'string' && !/\p{Cc}/u.test(field)) &&
        sourceTypes.some((type) => type === provider[0]) &&
        Boolean(provider[1].trim()) &&
        normalizeOwnerIdentity(provider[3]) === normalizeOwnerIdentity(feat.source) &&
        owner === `fixed:${provider[4].trim()}`
      )
    }
    if (provider !== null || !isFeatSetupHistoryOwner(owner)) return false
    if (!isEarnedFeatOwner(owner)) return true
    const prefix = earnedFeatOwnerPrefix + earnedMagicInitiatePrefix
    const slot: unknown = JSON.parse(owner.slice(prefix.length))
    if (!Array.isArray(slot) || slot.length !== 4) return false
    const [className, classSource, classLevel, epicBoonTarget] = slot
    if (
      typeof className !== 'string' ||
      typeof classSource !== 'string' ||
      typeof classLevel !== 'number' ||
      typeof epicBoonTarget !== 'string'
    )
      return false
    const id = getEarnedMagicInitiateId({
      ...feat,
      className,
      classSource,
      classLevel,
      epicBoonTarget,
    })
    return !!id && owner === earnedFeatOwnerPrefix + id
  } catch {
    return false
  }
}
