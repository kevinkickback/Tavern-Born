import {
  type FeatSelectionKind,
  getExactFeatOptionKey,
  getOriginFeatChoicePrefix,
  getSelectedFeatOwnerKey,
} from './featSelectionIdentity'
import { addChoicePlaceholder, addGrant } from './ledger'
import { makeSourceTag } from './sourceLabels'
import type { ChoiceRecord, ProvenanceLedger, SourceType } from './types'

/**
 * Record a feat attribution in the provenance ledger.
 * The source type is always 'feat'; feats added manually by the user are
 * attributed as 'manual' with grantType 'choice'.
 */
export function applyFeatGrant(
  ledger: ProvenanceLedger,
  featName: string,
  featSource: string | undefined,
  /** 'manual' when the player chose the feat via the ASI/feat selection UI. */
  grantedByManual: boolean,
  selectionKind: FeatSelectionKind = 'ordinary',
  selectedFeat?: Parameters<typeof getSelectedFeatOwnerKey>[1],
): ProvenanceLedger {
  const tag = grantedByManual
    ? {
        ...makeSourceTag('manual', featName, 'choice', featSource),
        grantVariant: getSelectedFeatOwnerKey(selectionKind, selectedFeat),
      }
    : { ...makeSourceTag('feat', featName, 'fixed', featSource), grantSource: featSource ?? '' }
  return addGrant(ledger, 'feats', featName, tag)
}

/** A single parsed entry from a 5etools `feats` block. */
export type FeatGrantEntry =
  | { type: 'fixed'; name: string; source: string; variant?: string }
  | { type: 'chooseAny'; count: number }
  | { type: 'chooseFromCategory'; categories: string[]; count: number }
  | { type: 'chooseFromExactFeats'; options: { name: string; source: string }[]; orCategory?: 'DG' }

/**
 * Parse the 5etools `feats` array found on races and backgrounds into
 * structured grant entries.
 *
 * Known block shapes in the data:
 * - `{ "feat name|source": true }` — fixed feat grant
 * - `{ "any": N }` — choose N from all feats
 * - `{ "anyFromCategory": { "category": ["O"], "count": N } }` — choose N from category
 */
export function parseFeatGrantBlocks(blocks: unknown[] | undefined): FeatGrantEntry[] {
  if (!Array.isArray(blocks) || blocks.length === 0) return []

  const entries: FeatGrantEntry[] = []
  for (const block of blocks) {
    if (typeof block !== 'object' || block === null) continue
    const obj = block as Record<string, unknown>

    // A normalized background adapter can declare a one-of pool of complete identities.
    if (Array.isArray(obj.oneFromExactFeats)) {
      const options = obj.oneFromExactFeats.filter(
        (feat): feat is { name: string; source: string } =>
          typeof feat?.name === 'string' &&
          !!feat.name.trim() &&
          typeof feat.source === 'string' &&
          !!feat.source.trim(),
      )
      if (
        options.length === obj.oneFromExactFeats.length &&
        options.length > 0 &&
        new Set(options.map(getExactFeatOptionKey)).size === options.length &&
        (obj.orFromFeatCategory === undefined || obj.orFromFeatCategory === 'DG')
      )
        entries.push({ type: 'chooseFromExactFeats', options, orCategory: obj.orFromFeatCategory })
      continue
    }

    // { "anyFromCategory": { "category": ["O"], "count": 1 } }
    if (obj.anyFromCategory && typeof obj.anyFromCategory === 'object') {
      const cat = obj.anyFromCategory as { category?: string[]; count?: number }
      entries.push({
        type: 'chooseFromCategory',
        categories: Array.isArray(cat.category) ? cat.category : [],
        count: typeof cat.count === 'number' ? cat.count : 1,
      })
      continue
    }

    // { "any": N }
    if ('any' in obj && typeof obj.any === 'number') {
      entries.push({ type: 'chooseAny', count: obj.any })
      continue
    }

    // { "feat name|source": true } — each key is a specific feat grant
    for (const key of Object.keys(obj)) {
      if (obj[key] !== true) continue
      const pipeIndex = key.indexOf('|')
      const reference = pipeIndex >= 0 ? key.slice(0, pipeIndex) : key
      const source = pipeIndex >= 0 ? key.slice(pipeIndex + 1) : ''
      const semicolonIndex = reference.indexOf(';')
      const name = (semicolonIndex >= 0 ? reference.slice(0, semicolonIndex) : reference).trim()
      const variant = semicolonIndex >= 0 ? reference.slice(semicolonIndex + 1).trim() : undefined
      entries.push({
        type: 'fixed',
        name,
        source,
        ...(variant ? { variant } : {}),
      })
    }
  }
  return entries
}

/**
 * Apply feat grants from parsed feat blocks to the provenance ledger.
 * Fixed feats are added directly; choice-based feats create choice placeholders.
 */
export function applyFeatGrantBlocks(
  ledger: ProvenanceLedger,
  blocks: unknown[] | undefined,
  sourceType: SourceType,
  sourceName: string,
  sourceRef?: string,
): ProvenanceLedger {
  const entries = parseFeatGrantBlocks(blocks)
  if (entries.length === 0) return ledger

  let result = ledger
  const tag = makeSourceTag(sourceType, sourceName, 'fixed', sourceRef)

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    switch (entry.type) {
      case 'fixed': {
        result = addGrant(result, 'feats', entry.name, {
          ...tag,
          grantSource: entry.source,
          grantVariant: entry.variant,
        })
        break
      }
      case 'chooseAny': {
        const choice: ChoiceRecord = {
          id: `${getOriginFeatChoicePrefix(sourceType, sourceName)}any:${i}`,
          domain: 'feats',
          sourceTag: { ...tag, grantType: 'placeholder' },
          chooseCount: entry.count,
          optionPool: [],
          selected: [],
          status: 'pending',
        }
        result = addChoicePlaceholder(result, choice)
        break
      }
      case 'chooseFromCategory': {
        const choice: ChoiceRecord = {
          id: `${getOriginFeatChoicePrefix(sourceType, sourceName)}category:${i}`,
          domain: 'feats',
          sourceTag: { ...tag, grantType: 'placeholder' },
          chooseCount: entry.count,
          optionPool: entry.categories.map((c) => `category:${c}`),
          selected: [],
          status: 'pending',
        }
        result = addChoicePlaceholder(result, choice)
        break
      }
      case 'chooseFromExactFeats': {
        result = addChoicePlaceholder(result, {
          id: `${getOriginFeatChoicePrefix(sourceType, sourceName)}${entry.orCategory ? 'mixed' : 'named'}:${i}`,
          domain: 'feats',
          sourceTag: { ...tag, grantType: 'placeholder' },
          chooseCount: 1,
          optionPool: [
            ...entry.options.map(getExactFeatOptionKey),
            ...(entry.orCategory ? [`category:${entry.orCategory}`] : []),
          ],
          selected: [],
          status: 'pending',
        })
        break
      }
    }
  }

  return result
}
