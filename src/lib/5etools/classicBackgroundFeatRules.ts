import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Background5e } from '@/types/5etools'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject } from './parsers/shared'
import { isStrixhavenInitiate } from './strixhavenSpellRules'

const supportedFixedFeats = new Set([
  'tough|phb',
  'squire of solamnia|dsotdq',
  'magic initiate|phb',
  'strixhaven initiate|scc',
  'initiate of high sorcery|dsotdq',
  'rune shaper|bgg',
  'strike of the giants|bgg',
  'scion of the outer planes|sato',
])

const otherFixedOwners: Readonly<Record<string, readonly string[]>> = {
  'initiate of high sorcery|dsotdq': ['mage of high sorcery|dsotdq'],
  'rune shaper|bgg': ['rune carver|bgg'],
  'strike of the giants|bgg': ['giant foundling|bgg'],
  'scion of the outer planes|sato': ['gate warden|sato', 'planar philosopher|sato'],
}

export function isClassicBackgroundSetupOwner(
  name?: string,
  source?: string,
  background?: string,
  backgroundSource?: string,
) {
  const owners =
    otherFixedOwners[`${normalizeOwnerIdentity(name)}|${normalizeOwnerIdentity(source)}`]
  return !!owners?.includes(
    `${normalizeOwnerIdentity(background)}|${normalizeOwnerIdentity(backgroundSource)}`,
  )
}

export function isGiantStrikeFeat(name?: string, source?: string) {
  return (
    normalizeOwnerIdentity(name) === 'strike of the giants' &&
    normalizeOwnerIdentity(source) === 'bgg'
  )
}

export function isBackgroundVariantFeat(name?: string, source?: string) {
  const key = `${normalizeOwnerIdentity(name)}|${normalizeOwnerIdentity(source)}`
  return (
    key === 'initiate of high sorcery|dsotdq' ||
    key === 'scion of the outer planes|sato' ||
    isGiantStrikeFeat(name, source)
  )
}

export function isRuneShaperFeat(name?: string, source?: string) {
  return normalizeOwnerIdentity(name) === 'rune shaper' && normalizeOwnerIdentity(source) === 'bgg'
}

export function hasAuthoredBackgroundSetupGrant(
  name: string,
  source: string,
  background: Background5e | undefined,
  variant?: string,
) {
  if (!background) return false
  const owner = getClassicFixedBackgroundFeat(background)
  const feat = normalizeOwnerIdentity(name)
  const printing = normalizeOwnerIdentity(source)
  return (
    (isStrixhavenBackgroundFeatOwner(name, source, background.name, background.source, variant) &&
      owner?.[`${feat}; ${normalizeOwnerIdentity(variant)}|${printing}`] === true) ||
    (!variant &&
      isClassicBackgroundSetupOwner(name, source, background.name, background.source) &&
      owner?.[`${feat}|${printing}`] === true)
  )
}

export function isAstralDrifterBackground(name?: string, source?: string) {
  return (
    normalizeOwnerIdentity(name) === 'astral drifter' && normalizeOwnerIdentity(source) === 'aag'
  )
}

const strixhavenColleges = ['lorehold', 'prismari', 'quandrix', 'silverquill', 'witherbloom']

export function getStrixhavenStudentCollege(name?: string, source?: string) {
  if (normalizeOwnerIdentity(source) !== 'scc') return undefined
  return strixhavenColleges.find((college) => normalizeOwnerIdentity(name) === `${college} student`)
}

export function isStrixhavenBackgroundFeatOwner(
  name?: string,
  source?: string,
  background?: string,
  backgroundSource?: string,
  variant?: string,
) {
  const college = getStrixhavenStudentCollege(background, backgroundSource)
  return (
    !!college && college === normalizeOwnerIdentity(variant) && isStrixhavenInitiate(name, source)
  )
}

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
  const [name, source] = key.split('|')
  if (
    otherFixedOwners[key] &&
    !isClassicBackgroundSetupOwner(name, source, background.name, background.source)
  )
    return undefined
  // AAG encodes the printing in `feats` but puts the mandatory variant only in Divine Contact.
  const astral = key === 'magic initiate|phb'
  const strixhaven = key === 'strixhaven initiate|scc'
  const college = strixhaven
    ? getStrixhavenStudentCollege(background.name, background.source)
    : undefined
  if (astral && !isAstralDrifterBackground(background.name, background.source)) return undefined
  if (strixhaven && !college) return undefined
  // SCC puts the mandatory college in the marked feature, alongside a separate spell list expansion.
  const statement = astral
    ? /^You gain the (\{@feat [^{}]+\}) from the \{@book Player's Handbook\|PHB\} and must choose (cleric) for the feat\.$/gi
    : strixhaven
      ? /^You gain the (\{@feat [^{}]+\}) feat and must choose (\w+) within it\.$/gi
      : /(?:^|[.!?])\s*You gain the (\{@feat [^{}]+\})(?: feat)?(?: from the \{@book [^{}]+\})?(?=[.!?]|$)/gi

  // The structured grant and the published feature statement must identify the same printing.
  const declarations = asArray(background.entries)
    .map(asObject)
    .flatMap((section) =>
      section.type === 'entries' && asObject(section.data).isFeature === true
        ? asArray(section.entries).flatMap((line) =>
            typeof line === 'string' ? [...line.matchAll(statement)] : [],
          )
        : [],
    )
  if (declarations.length !== 1) return undefined
  const [, featTag, variant] = declarations[0]
  if (college && normalizeOwnerIdentity(variant) !== college) return undefined
  const tag = splitInlineTagSegments(featTag)[0]?.tag
  if (tag?.name.toLowerCase() !== 'feat' || tag.fields.length > 3) return undefined
  const [declaredName, declaredSource] = tag.fields
  const declaredKey = `${normalizeOwnerIdentity(declaredName)}|${normalizeOwnerIdentity(declaredSource || 'PHB')}`
  return declaredKey === key
    ? {
        [variant
          ? `${normalizeOwnerIdentity(declaredName)}; ${normalizeOwnerIdentity(variant)}|${normalizeOwnerIdentity(declaredSource || 'PHB')}`
          : key]: true,
      }
    : undefined
}
