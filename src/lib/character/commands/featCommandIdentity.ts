import {
  type FeatSelectionKind,
  getFeatSelectionKey,
  getSelectedFeatOwnerKey,
  hasEarnedMagicInitiateId,
  isEarnedFeatOwner,
} from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { makeSourceTag } from '@/lib/provenance/sourceLabels'
import type { SourceTag } from '@/lib/provenance/types'
import type { Character, Feat } from '@/types/character'

export type FeatOptionTarget = {
  name: string
  source?: string
  grantVariant?: string
  fixedGrant?: boolean
  provenanceChoiceId?: string
  classFeatChoiceId?: string
  selectionKind?: FeatSelectionKind
} & Pick<Feat, 'className' | 'classSource' | 'classLevel' | 'epicBoonTarget'> & { id?: string }

export interface SelectedFeat {
  id?: string
  name: string
  source?: string
  className?: string
  classSource?: string
  classLevel?: number
  epicBoonTarget?: string
}

export function getFeatOptionSourceName(feat: FeatOptionTarget): string {
  return feat.grantVariant && getFeatOptionOwnerKey(feat)?.startsWith('fixed:')
    ? `${feat.name.trim()}; ${feat.grantVariant.trim()}`
    : feat.name
}

export function getFeatOptionGrantName(tag: SourceTag): string {
  const { sourceName, grantType, grantVariant } = tag
  const fixedOwnerPrefix = 'fixed:'
  if (grantType !== 'choice' || !grantVariant?.startsWith(fixedOwnerPrefix)) return sourceName
  const variant = grantVariant.slice(fixedOwnerPrefix.length)
  const suffix = `; ${variant}`
  return variant && sourceName.endsWith(suffix) ? sourceName.slice(0, -suffix.length) : sourceName
}

export function getFeatOptionOwnerKey(feat: FeatOptionTarget): string | undefined {
  if (feat.selectionKind) {
    if (feat.selectionKind !== 'ordinary' && feat.selectionKind !== 'bonus') return undefined
    if (
      feat.provenanceChoiceId ||
      feat.classFeatChoiceId ||
      feat.fixedGrant ||
      feat.grantVariant !== undefined
    )
      return undefined
    const owner = getSelectedFeatOwnerKey(feat.selectionKind, feat)
    if (hasEarnedMagicInitiateId(feat) && !isEarnedFeatOwner(owner)) return undefined
    return owner
  }
  if (feat.provenanceChoiceId) return `choice:${feat.provenanceChoiceId}`
  if (feat.classFeatChoiceId) return `class:${feat.classFeatChoiceId}`
  return feat.fixedGrant || feat.grantVariant !== undefined
    ? `fixed:${feat.grantVariant?.trim() ?? ''}`
    : undefined
}

export function getFeatOptionSourceTag(feat: FeatOptionTarget): SourceTag {
  return {
    ...makeSourceTag('feat', getFeatOptionSourceName(feat), 'choice', feat.source),
    grantVariant: getFeatOptionOwnerKey(feat),
  }
}

export function isFeatExpertiseOptionGrant(tag: SourceTag): boolean {
  return (
    tag.sourceType === 'feat' &&
    tag.grantType === 'choice' &&
    /^(selection:|class:|choice:|fixed:)/.test(tag.grantVariant ?? '')
  )
}

export function getFixedFeatExpertiseSourceTag(target: FeatOptionTarget): SourceTag {
  return {
    ...getFeatOptionSourceTag(target),
    grantType: 'fixed',
    grantVariant: `expertise:${getFeatOptionOwnerKey(target)}`,
  }
}

export function isFixedFeatExpertiseGrant(tag: SourceTag): boolean {
  return (
    tag.sourceType === 'feat' &&
    tag.grantType === 'fixed' &&
    !!tag.grantVariant?.startsWith('expertise:')
  )
}

export function isSameFeatOptionSource(tag: SourceTag, expected: SourceTag): boolean {
  if (isSameGrantSource(tag, expected)) return true
  const variant = tag.grantVariant ?? ''
  if (!/^(expertise:)?fixed:/.test(variant)) return false
  return (
    normalizeOwnerIdentity(variant) === normalizeOwnerIdentity(expected.grantVariant) &&
    isSameGrantSource({ ...tag, grantVariant: expected.grantVariant }, expected)
  )
}

export { getFeatSelectionKey }

export function isSelectedFeatSetupRow(
  entry: Pick<
    Feat,
    'name' | 'source' | 'id' | 'className' | 'classSource' | 'classLevel' | 'epicBoonTarget'
  >,
  target: FeatOptionTarget,
) {
  return (
    getFeatSelectionKey(entry) === getFeatSelectionKey(target) &&
    !!target.selectionKind &&
    getSelectedFeatOwnerKey(target.selectionKind, entry) === getFeatOptionOwnerKey(target)
  )
}

/** Selected and class owners must address exactly one active complete reference. */
export function isFeatOptionTargetActive(
  character: Pick<Character, 'feats' | 'specialFeats' | 'classFeatChoices'>,
  feat: FeatOptionTarget,
): boolean {
  const ownerKey = getFeatOptionOwnerKey(feat)
  if (ownerKey === undefined) return false
  if (ownerKey.startsWith('class:')) {
    if (!feat.source?.trim()) return false
    const choices =
      character.classFeatChoices?.filter((entry) => entry.id === feat.classFeatChoiceId) ?? []
    return (
      choices.length === 1 &&
      choices[0].feats.filter((entry) => getFeatSelectionKey(entry) === getFeatSelectionKey(feat))
        .length === 1
    )
  }
  if (!feat.selectionKind) return true
  const records =
    feat.selectionKind === 'ordinary' ? character.feats : (character.specialFeats ?? [])
  return records.filter((entry) => isSelectedFeatSetupRow(entry, feat)).length === 1
}

export function isSameGrantSource(tag: SourceTag, sourceTag: SourceTag): boolean {
  return (
    tag.sourceType === sourceTag.sourceType &&
    normalizeOwnerIdentity(tag.sourceName) === normalizeOwnerIdentity(sourceTag.sourceName) &&
    normalizeOwnerIdentity(tag.sourceRef) === normalizeOwnerIdentity(sourceTag.sourceRef) &&
    (tag.grantVariant ?? '') === (sourceTag.grantVariant ?? '')
  )
}
