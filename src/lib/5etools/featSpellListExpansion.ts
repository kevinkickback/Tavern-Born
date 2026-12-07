import {
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import type { Feat5e } from '@/types/5etools'
import { getUnnamedRankedExpansion, parseAdditionalSpellBlocks } from './additionalSpells'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject } from './parsers/shared'

const addToClassList =
  /^If you have the Spellcasting or Pact Magic class feature, the spells on the (.+) table are added to that feature's spell list\.$/
const expansions = new WeakMap<Feat5e, ReadonlyMap<string, number> | undefined>()

/** The exact ranked table and the structured list must describe the same class-list benefit. */
export function getFeatSpellListExpansion(feat: Feat5e) {
  if (feat.sourceIdentityConflict) return
  if (expansions.has(feat)) return expansions.get(feat)
  const expansion = readFeatSpellListExpansion(feat)
  expansions.set(feat, expansion)
  return expansion
}

function readFeatSpellListExpansion(feat: Feat5e): ReadonlyMap<string, number> | undefined {
  const expanded = getUnnamedRankedExpansion(feat.additionalSpells)
  if (!expanded) return
  const sections = asArray(feat.entries)
    .map(asObject)
    .filter(({ entries }) =>
      asArray(entries).some((entry) => typeof entry === 'string' && addToClassList.test(entry)),
    )
  const [clause, value, ...extra] = asArray(sections[0]?.entries)
  const title = typeof clause === 'string' && addToClassList.exec(clause)?.[1]
  const table = asObject(value)
  const labels = asArray(table.colLabels)
  if (
    sections.length !== 1 ||
    extra.length ||
    !title ||
    table.type !== 'table' ||
    table.caption !== title ||
    labels.length !== 2 ||
    labels[0] !== 'Spell Level' ||
    labels[1] !== 'Spells'
  )
    return
  const listed = new Map<string, number>()
  const ranks = new Set<number>()
  for (const row of asArray(table.rows)) {
    const [rank, cell, ...extraCells] = asArray(row)
    const level = Number(rank)
    if (
      !/^[1-9]$/.test(String(rank)) ||
      ranks.has(level) ||
      typeof cell !== 'string' ||
      extraCells.length
    )
      return
    ranks.add(level)
    // A spell cell consists of exact spell tags separated by commas.
    const segments = splitInlineTagSegments(cell.trim())
    if (!segments.length || segments.length % 2 === 0) return
    for (const [index, segment] of segments.entries()) {
      if (index % 2) {
        if (segment.text.trim() !== ',') return
        continue
      }
      if (segment.tag?.name !== 'spell' || !isSourceQualifiedSpellReference(segment.text)) return
      const key = getSpellReferenceKey(segment.text)
      if (listed.has(key)) return
      listed.set(key, level)
    }
  }
  if (
    !listed.size ||
    Object.values(expanded).some(
      (spells) => !spells.length || spells.some((spell) => !isSourceQualifiedSpellReference(spell)),
    )
  )
    return
  try {
    const native = parseAdditionalSpellBlocks([{ expanded }])[0].expanded ?? []
    const nativeReferences = new Set(native.map(({ reference }) => getSpellReferenceKey(reference)))
    return native.length === listed.size &&
      nativeReferences.size === native.length &&
      native.every(
        ({ reference, spellLevel }) => listed.get(getSpellReferenceKey(reference)) === spellLevel,
      )
      ? listed
      : undefined
  } catch {
    return undefined
  }
}
