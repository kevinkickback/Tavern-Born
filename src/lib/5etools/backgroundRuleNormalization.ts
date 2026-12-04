import { ABILITY_CATALOG_FALLBACK, ORIGIN_BACKGROUND_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Background5e } from '@/types/5etools'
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

// BMT expresses these alternatives as separate singleton blocks. The PHB feat records
// explicitly identify these exact XPHB printings as their revised counterparts.
const BMT_FEAT_ALTERNATIVES = {
  ruined: { feature: 'Feature: Still Standing', names: ['Alert', 'Skilled', 'Tough'] },
  rewarded: { feature: "Feature: Fortune's Favor", names: ['Lucky', 'Magic Initiate', 'Skilled'] },
} as const

export function getRevisedBackgroundFeatAlternatives(background: Background5e) {
  if (background.sourceIdentityConflict || normalizeOwnerIdentity(background.source) !== 'bmt')
    return undefined
  const name = normalizeOwnerIdentity(background.name)
  if (name !== 'ruined' && name !== 'rewarded') return undefined
  const { feature, names } = BMT_FEAT_ALTERNATIVES[name]
  const blocks = asArray(background.feats)
  const keys = blocks.map((block) => {
    const entries = Object.entries(asObject(block))
    return entries.length === 1 && entries[0][1] === true
      ? normalizeOwnerIdentity(entries[0][0])
      : undefined
  })
  if (
    keys.length !== names.length ||
    !names.every((feat) => keys.includes(`${feat.toLowerCase()}|phb`))
  )
    return undefined
  const featureEntries = asArray(background.entries)
    .map(asObject)
    .filter((entry) => entry.name === feature)
  if (
    featureEntries.length !== 1 ||
    !asArray(featureEntries[0].entries).some((line) => {
      if (typeof line !== 'string') return false
      const declaration = /You gain the (.+?) feat \(your choice\)/.exec(line)?.[1]
      if (!declaration) return false
      const refs = Array.from(
        declaration.matchAll(/\{@feat ([^|}]+)(?:\|([^}]+))?\}/g),
        ([, feat, source]) =>
          `${normalizeOwnerIdentity(feat)}|${normalizeOwnerIdentity(source ?? 'PHB')}`,
      )
      return (
        refs.length === keys.length &&
        refs.every((ref) => keys.includes(ref)) &&
        new Set(refs).size === keys.length
      )
    })
  )
    return undefined
  return { oneFromExactFeats: names.map((name) => ({ name, source: 'XPHB' })) }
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
