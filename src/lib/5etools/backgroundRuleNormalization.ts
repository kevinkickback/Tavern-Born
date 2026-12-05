import { ABILITY_CATALOG_FALLBACK, ORIGIN_BACKGROUND_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Background5e } from '@/types/5etools'
import type { OriginSystem } from '@/types/character'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject } from './parsers/shared'

export interface NormalizedBackgroundOriginRules {
  ability: unknown[]
  feats: unknown[]
  sourceKey: string
  fallbackSource?: string
}

const FALLBACK_ABILITY = ORIGIN_BACKGROUND_FALLBACK.abilityWeights.map((weights) => ({
  choose: {
    weighted: {
      from: ABILITY_CATALOG_FALLBACK.map((ability) => ability.name),
      weights: [...weights],
    },
  },
}))

const FALLBACK_FEATS = [
  {
    anyFromCategory: {
      category: [ORIGIN_BACKGROUND_FALLBACK.featCategory],
      count: ORIGIN_BACKGROUND_FALLBACK.featCount,
    },
  },
]

interface ExactBackgroundFeat {
  name: string
  source: string
}

interface BackgroundFeatChoice {
  oneFromExactFeats: ExactBackgroundFeat[]
  orFromFeatCategory?: 'DG'
}

// Applied only to a character's catalog view. Raw data and persisted choices keep their identities.
const revisedBackgroundFeatChoice = Symbol('revised background feat choice')
type ProjectedBackground = Background5e & { [revisedBackgroundFeatChoice]?: ExactBackgroundFeat[] }

const featKey = (name: string, source: string) =>
  `${normalizeOwnerIdentity(name)}|${normalizeOwnerIdentity(source)}`

function getMixedBackgroundFeatChoice(background: Background5e): BackgroundFeatChoice | undefined {
  if (
    background.edition !== 'one' ||
    !Array.isArray(background.feats) ||
    background.feats.length !== 2
  )
    return undefined
  const blocks = background.feats.map(asObject)
  const category = blocks.find((block) => 'anyFromCategory' in block)
  const rule = asObject(category?.anyFromCategory)
  if (
    !category ||
    Object.keys(category).length !== 1 ||
    Object.keys(rule).some((key) => key !== 'category' && key !== 'count') ||
    ('count' in rule && rule.count !== 1) ||
    !Array.isArray(rule.category) ||
    rule.category.length !== 1 ||
    rule.category[0] !== 'DG'
  )
    return undefined
  const [fixed, ...extra] = Object.entries(blocks.find((block) => block !== category) ?? {})
  if (!fixed || extra.length || fixed[1] !== true || !/^[^;|]+\|[^|]+$/.test(fixed[0]))
    return undefined

  // The 5etools filter tag identifies the category. The Feat entry establishes the one-of rule.
  const featEntries = asArray(background.entries)
    .map(asObject)
    .flatMap((section) => (section.type === 'list' ? asArray(section.items).map(asObject) : []))
    .filter((item) => item.type === 'item' && item.name === 'Feat:')
  const line = featEntries[0]?.entry
  if (
    featEntries.length !== 1 ||
    typeof line !== 'string' ||
    !/^\{@feat [^{}]+\} or a \{@filter [^{}|]+\|feats\|category=DG\}$/i.test(line)
  )
    return undefined
  const tag = splitInlineTagSegments(line)[0]?.tag
  if (tag?.name.toLowerCase() !== 'feat' || tag.fields.length > 3) return undefined
  const [name, source] = tag.fields
  if (
    !name?.trim() ||
    !source?.trim() ||
    featKey(name, source) !== normalizeOwnerIdentity(fixed[0])
  )
    return undefined
  return {
    oneFromExactFeats: [{ name: name.trim(), source: source.trim() }],
    orFromFeatCategory: 'DG',
  }
}

function getAuthoredBackgroundFeatChoice(
  background: Background5e,
): ExactBackgroundFeat[] | undefined {
  if (background.sourceIdentityConflict) return undefined
  const keys = asArray(background.feats).flatMap((block) => {
    const entries = Object.entries(asObject(block))
    return entries.length === 1 && entries[0][1] === true && /^[^;|]+\|[^|]+$/.test(entries[0][0])
      ? [normalizeOwnerIdentity(entries[0][0])]
      : []
  })
  if (
    keys.length < 2 ||
    keys.length !== background.feats?.length ||
    new Set(keys).size !== keys.length
  )
    return undefined

  const declarations = asArray(background.entries)
    .map(asObject)
    .flatMap((section) =>
      section.type === 'entries' && asObject(section.data).isFeature === true
        ? asArray(section.entries).flatMap((line) =>
            typeof line === 'string'
              ? Array.from(
                  line.matchAll(
                    /(?:^|[.!?])\s*You gain the (.+?) feat \(your choice\)(?=[.!?]|$)/gi,
                  ),
                  (match) => match[1],
                )
              : [],
          )
        : [],
    )
  if (declarations.length !== 1) return undefined

  // The tags must be the whole list and be joined by an authored disjunction.
  const list = /^(?:\{@feat [^{}]+\}, )*\{@feat [^{}]+\},? or \{@feat [^{}]+\}$/i
  if (!list.test(declarations[0])) return undefined
  const references = splitInlineTagSegments(declarations[0]).flatMap(({ tag }) => {
    if (tag?.name.toLowerCase() !== 'feat' || tag.fields.length > 3) return []
    const [name, source] = tag.fields
    return name?.trim() ? [{ name: name.trim(), source: source?.trim() || 'PHB' }] : []
  })
  const declaredKeys = references.map(({ name, source }) => featKey(name, source))
  return references.length === keys.length &&
    new Set(declaredKeys).size === keys.length &&
    declaredKeys.every((key) => keys.includes(key))
    ? references
    : undefined
}

export function projectBackgroundFeatReprints(
  backgrounds: Background5e[],
  reprints: ReadonlyMap<string, ExactBackgroundFeat>,
): Background5e[] {
  return backgrounds.map((background): ProjectedBackground => {
    const choice = getAuthoredBackgroundFeatChoice(background)
    if (!choice) return background
    const projected = new Map<string, ExactBackgroundFeat>()
    for (const feat of choice) {
      const target = reprints.get(featKey(feat.name, feat.source)) ?? feat
      projected.set(featKey(target.name, target.source), target)
    }
    return { ...background, [revisedBackgroundFeatChoice]: [...projected.values()] }
  })
}

export function getBackgroundFeatChoice(
  background: ProjectedBackground,
  originSystem: OriginSystem,
): BackgroundFeatChoice | undefined {
  if (background.sourceIdentityConflict) return undefined
  if (originSystem === '2024') {
    const mixed = getMixedBackgroundFeatChoice(background)
    if (mixed) return mixed
  }
  if (
    originSystem === '2014' &&
    (background.edition === 'one' ||
      background.srd52 === true ||
      background.basicRules2024 === true ||
      !getSourceCompatibility(background.source, originSystem).compatible)
  )
    return undefined
  const options =
    originSystem === '2024'
      ? (background[revisedBackgroundFeatChoice] ?? getAuthoredBackgroundFeatChoice(background))
      : getAuthoredBackgroundFeatChoice(background)
  if (
    originSystem === '2014' &&
    options?.some(({ source }) => !getSourceCompatibility(source, originSystem).compatible)
  )
    return undefined
  return options && { oneFromExactFeats: options }
}

export function normalizeBackgroundOriginRules(
  background: Pick<Background5e, 'name' | 'source' | 'ability' | 'feats'>,
): NormalizedBackgroundOriginRules {
  const hasAbility = Array.isArray(background.ability) && background.ability.length > 0
  const hasFeats = Array.isArray(background.feats) && background.feats.length > 0
  return {
    ability: hasAbility ? (background.ability ?? []) : FALLBACK_ABILITY,
    feats: hasFeats ? (background.feats ?? []) : FALLBACK_FEATS,
    sourceKey: `${background.name}|${background.source}`,
    ...(!hasAbility || !hasFeats ? { fallbackSource: ORIGIN_BACKGROUND_FALLBACK.source } : {}),
  }
}
