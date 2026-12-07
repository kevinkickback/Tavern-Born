import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import { parseAdditionalSpellBlocks, parseAdditionalSpellFilter } from './additionalSpells'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject } from './parsers/shared'

const revisedCantripPool = Symbol('revised Strixhaven cantrip references')
type RevisedStrixhavenFeat = Feat5e & { [revisedCantripPool]?: (reference: string) => string }

export function projectStrixhavenCantripReprints(
  feat: Feat5e,
  revised: NonNullable<RevisedStrixhavenFeat[typeof revisedCantripPool]>,
): RevisedStrixhavenFeat {
  return { ...feat, [revisedCantripPool]: revised }
}

export function isStrixhavenInitiate(name?: string, source?: string) {
  return (
    normalizeOwnerIdentity(name) === 'strixhaven initiate' &&
    normalizeOwnerIdentity(source) === 'scc'
  )
}

export function getStrixhavenSpellRule(feat: Feat5e, variant?: string) {
  const college = normalizeOwnerIdentity(variant)
  if (!college || !isStrixhavenInitiate(feat.name, feat.source) || feat.sourceIdentityConflict)
    return
  if (
    !Array.isArray(feat.additionalSpells) ||
    !Array.isArray(feat.entries) ||
    !feat.entries.includes(
      'You can cast the chosen 1st-level spell without a spell slot, and you must finish a long rest before you can cast it in this way again. You can also cast the spell using any spell slots you have.',
    )
  )
    return
  const rows = (feat.additionalSpells as AdditionalSpellBlock[]).filter(
    (row) =>
      typeof row?.name === 'string' && normalizeOwnerIdentity(row.name).split(' ')[0] === college,
  )
  if (
    rows.length !== 3 ||
    new Set(rows.map(({ name }) => normalizeOwnerIdentity(name))).size !== rows.length ||
    rows.some(({ known }) => !Array.isArray(known?._) || Object.keys(known).length !== 1)
  )
    return
  try {
    const tableRows = feat.entries
      .map(asObject)
      .filter((entry) => entry.type === 'table' && entry.caption === 'Strixhaven Spells')
      .flatMap(({ rows }) => asArray(rows).map(asArray))
      .filter(([label]) => typeof label === 'string' && normalizeOwnerIdentity(label) === college)
    const [label, cantripCell, spellCell] = tableRows[0] ?? []
    if (
      tableRows.length !== 1 ||
      typeof label !== 'string' ||
      typeof cantripCell !== 'string' ||
      !/^Choose two from \{@spell [^{}]+\}, \{@spell [^{}]+\}, and \{@spell [^{}]+\}\.$/i.test(
        cantripCell,
      ) ||
      typeof spellCell !== 'string'
    )
      return
    const filters = splitInlineTagSegments(spellCell).flatMap(({ tag }) =>
      tag?.name === 'filter' && tag.fields[1] === 'spells' ? [tag.fields] : [],
    )
    if (filters.length !== 1) return
    const [display, , ...filter] = filters[0]
    const tableFilter = parseAdditionalSpellFilter(filter.join('|'))
    const classKey = (classes: string[]) => classes.map(normalizeOwnerIdentity).sort().join('|')
    const visible = /^(\w+) or (\w+) spell$/i.exec(display)
    if (
      tableFilter.level !== 1 ||
      tableFilter.classes.length !== 2 ||
      new Set(tableFilter.classes.map(normalizeOwnerIdentity)).size !== 2 ||
      !/^Choose one 1st-level \{@filter [^{}]+\}\.$/i.test(spellCell) ||
      !visible ||
      classKey(visible.slice(1)) !== classKey(tableFilter.classes)
    )
      return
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
        classKey(limited.filter.classes) !== classKey(tableFilter.classes) ||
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
      variantLabel: label,
      abilityOptions: blocks[0].abilityOptions ?? [],
      cantrips: {
        count: referenceRows[0].length,
        level: 0,
        pool: pool.map(
          (feat as RevisedStrixhavenFeat)[revisedCantripPool] ?? ((reference) => reference),
        ),
      },
      limited: blocks[0].choices[0],
      slotCasting: true,
    }
  } catch {
    return
  }
}
