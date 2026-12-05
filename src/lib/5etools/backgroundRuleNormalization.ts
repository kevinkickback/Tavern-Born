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

// Applied only to a character's catalog view. Raw data and persisted choices keep their identities.
const revisedBackgroundFeatChoice = Symbol('revised background feat choice')
type ProjectedBackground = Background5e & { [revisedBackgroundFeatChoice]?: ExactBackgroundFeat[] }

const featKey = (name: string, source: string) =>
  `${normalizeOwnerIdentity(name)}|${normalizeOwnerIdentity(source)}`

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
) {
  if (background.sourceIdentityConflict) return undefined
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
