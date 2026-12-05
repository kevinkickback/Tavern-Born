import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import { parseAdditionalSpellBlocks } from './additionalSpells'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject } from './parsers/shared'

export function isStrixhavenInitiate(name?: string, source?: string) {
  return (
    normalizeOwnerIdentity(name) === 'strixhaven initiate' &&
    normalizeOwnerIdentity(source) === 'scc'
  )
}

export function getLoreholdSpellRule(feat: Feat5e) {
  if (!isStrixhavenInitiate(feat.name, feat.source) || feat.sourceIdentityConflict) return
  if (
    !Array.isArray(feat.additionalSpells) ||
    !Array.isArray(feat.entries) ||
    !feat.entries.includes(
      'You can cast the chosen 1st-level spell without a spell slot, and you must finish a long rest before you can cast it in this way again. You can also cast the spell using any spell slots you have.',
    )
  )
    return
  const rows = (feat.additionalSpells as AdditionalSpellBlock[]).filter(
    (row) => typeof row?.name === 'string' && /^Lorehold\b/i.test(row.name),
  )
  if (
    rows.length !== 3 ||
    new Set(rows.map(({ name }) => normalizeOwnerIdentity(name))).size !== rows.length ||
    rows.some(({ known }) => !Array.isArray(known?._) || Object.keys(known).length !== 1)
  )
    return
  try {
    const blocks = parseAdditionalSpellBlocks(rows)
    const referenceRows = blocks.map((block) => {
      const [limited] = block.choices
      if (
        block.ability ||
        block.expanded?.length ||
        block.choices.length !== 1 ||
        limited.source !== 'innate' ||
        limited.level !== 0 ||
        limited.count !== 1 ||
        limited.usage !== 'daily:1' ||
        limited.filter?.level !== 1 ||
        limited.filter.classes.map(normalizeOwnerIdentity).sort().join('|') !== 'cleric|wizard' ||
        block.abilityOptions?.slice().sort().join('|') !== 'cha|int|wis' ||
        block.grants.length !== 2 ||
        block.grants.some(
          (row) =>
            row.source !== 'known' ||
            row.level !== 0 ||
            !row.isCantrip ||
            row.dailyUses !== undefined,
        )
      )
        return undefined
      const references = block.grants.map(({ spellName }) => getSpellReferenceKey(spellName)).sort()
      return new Set(references).size === references.length ? references : undefined
    })
    if (!referenceRows.every((row) => row !== undefined)) return
    const pool = [...new Set(referenceRows.flat())]
    // The SCC table names the cantrips directly. Unqualified spell tags default to PHB.
    const tableRows = feat.entries
      .map(asObject)
      .filter((entry) => entry.type === 'table' && entry.caption === 'Strixhaven Spells')
      .flatMap(({ rows }) => asArray(rows).map(asArray))
      .filter(([college]) => college === 'Lorehold')
    const cantripCell = tableRows[0]?.[1]
    if (tableRows.length !== 1 || typeof cantripCell !== 'string') return
    const declaredPool = splitInlineTagSegments(cantripCell).flatMap(({ tag }) =>
      tag?.name === 'spell' ? [getSpellReferenceKey(tag.fields[0], tag.fields[1] || 'PHB')] : [],
    )
    if (
      pool.length !== 3 ||
      declaredPool.sort().join(',') !== pool.slice().sort().join(',') ||
      new Set(referenceRows.map((row) => row.join(','))).size !== referenceRows.length
    )
      return
    return {
      variantLabel: 'Lorehold',
      abilityOptions: blocks[0].abilityOptions ?? [],
      cantrips: { count: referenceRows[0].length, level: 0, pool },
      limited: blocks[0].choices[0],
      slotCasting: true,
    }
  } catch {
    return
  }
}
