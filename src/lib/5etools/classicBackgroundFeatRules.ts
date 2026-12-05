import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Background5e } from '@/types/5etools'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject } from './parsers/shared'

// These classic grants need no additional selection to establish their fixed owner.
const supportedFixedFeats = new Set(['tough|phb', 'squire of solamnia|dsotdq'])

export const isSupportedClassicFixedBackgroundFeat = (name: string, source?: string) =>
  supportedFixedFeats.has(`${normalizeOwnerIdentity(name)}|${normalizeOwnerIdentity(source)}`)

export function getClassicFixedBackgroundFeat(background: Background5e) {
  if (
    background.sourceIdentityConflict ||
    background.edition === 'one' ||
    background.srd52 === true ||
    background.basicRules2024 === true ||
    !background.source ||
    !getSourceCompatibility(background.source, '2014').compatible ||
    !Array.isArray(background.feats) ||
    background.feats.length !== 1
  )
    return undefined
  const [block] = background.feats.map(asObject)
  const [fixed, ...extra] = Object.entries(block)
  if (!fixed || fixed[1] !== true || extra.length) return undefined
  const key = normalizeOwnerIdentity(fixed[0])
  if (!supportedFixedFeats.has(key)) return undefined

  // The structured grant and the published feature statement must identify the same printing.
  const declarations = asArray(background.entries)
    .map(asObject)
    .flatMap((section) =>
      section.type === 'entries' && asObject(section.data).isFeature === true
        ? asArray(section.entries).flatMap((line) =>
            typeof line === 'string'
              ? [
                  ...line.matchAll(
                    /(?:^|[.!?])\s*You gain the (\{@feat [^{}]+\})(?: feat)?(?: from the \{@book [^{}]+\})?(?=[.!?]|$)/gi,
                  ),
                ].map((match) => match[1])
              : [],
          )
        : [],
    )
  if (declarations.length !== 1) return undefined
  const tag = splitInlineTagSegments(declarations[0])[0]?.tag
  if (tag?.name.toLowerCase() !== 'feat' || tag.fields.length > 3) return undefined
  const [name, source] = tag.fields
  const declaredKey = `${normalizeOwnerIdentity(name)}|${normalizeOwnerIdentity(source || 'PHB')}`
  return declaredKey === key ? { [key]: true } : undefined
}
