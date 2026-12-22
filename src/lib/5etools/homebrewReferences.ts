import type { HomebrewReference } from '@/types/homebrew'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asObject } from './parsers/shared'

const categories = new Map(
  Object.entries({
    action: 'Action',
    background: 'Background',
    baseitem: 'Base item',
    boon: 'Boon',
    class: 'Class',
    classFeature: 'Class feature',
    condition: 'Condition',
    cult: 'Cult',
    deity: 'Deity',
    disease: 'Disease',
    feat: 'Feat',
    hazard: 'Hazard',
    item: 'Item',
    itemMastery: 'Weapon mastery',
    itemProperty: 'Item property',
    language: 'Language',
    monster: 'Creature',
    object: 'Object',
    optionalfeature: 'Optional feature',
    psionic: 'Psionic',
    race: 'Species',
    recipe: 'Recipe',
    reward: 'Reward',
    sense: 'Sense',
    skill: 'Skill',
    spell: 'Spell',
    status: 'Status',
    subclass: 'Subclass',
    subclassFeature: 'Subclass feature',
    subrace: 'Subspecies',
    table: 'Table',
    trap: 'Trap',
    variantrule: 'Variant rule',
    vehicle: 'Vehicle',
  }),
)

const MAX_REFERENCES = 800
const MAX_BODY_ROWS = 64

function nameOf(value: unknown) {
  return typeof value === 'string' && value.trim() && value.length <= 160 ? value.trim() : ''
}

function referenceText(value: string) {
  // Materialize inert labels only. Raw hyperlinks, ref tags, and markup never reach the renderer.
  const text = value
    .slice(0, 8192)
    .replace(/<[^<>]*>/g, '')
    .replace(/\{#[^}]*}/g, '')
  const plain = splitInlineTagSegments(text)
    .map(({ text: segment, tag, malformed }) => {
      if (malformed) return ''
      if (!tag) return segment
      if (tag.name === 'dc') return `DC ${tag.fields[0] ?? ''}`
      if (tag.name === 'hit') return `+${tag.fields[0] ?? ''}`
      if (tag.name === 'chance') return `${tag.fields[0] ?? ''}%`
      if (tag.name === 'recharge') return `(Recharge ${tag.fields[0] || '5–6'})`
      return tag.fields[2] || tag.fields[0] || ''
    })
    .join('')
    .trim()
  return plain.replace(/[{}<>]/g, '')
}

function bodyRows(input: unknown, depth = 0): unknown[] {
  if (!Array.isArray(input) || depth >= 5) return []
  return input.slice(0, MAX_BODY_ROWS).flatMap<unknown>((value) => {
    if (typeof value === 'string') {
      const text = referenceText(value)
      return text ? [text] : []
    }
    const row = asObject(value)
    if (row.type === 'list') {
      const items = bodyRows(row.items, depth + 1)
      return items.length ? [{ type: 'list', items }] : []
    }
    if (row.type === 'table') {
      const readCell = (cell: unknown) =>
        typeof cell === 'string'
          ? referenceText(cell)
          : typeof cell === 'number'
            ? String(cell)
            : ''
      const labels = Array.isArray(row.colLabels) ? row.colLabels.slice(0, 16).map(readCell) : []
      const rows = Array.isArray(row.rows)
        ? row.rows
            .slice(0, MAX_BODY_ROWS)
            .filter(Array.isArray)
            .map((cells) => cells.slice(0, 16).map(readCell))
        : []
      const caption = typeof row.caption === 'string' ? referenceText(row.caption) : ''
      if (!rows.some((cells) => cells.some(Boolean))) return []
      return [{ type: 'table', caption, colLabels: labels, rows }]
    }
    if (
      row.type !== undefined &&
      (typeof row.type !== 'string' ||
        !['entries', 'section', 'item', 'inset', 'insetReadaloud', 'options'].includes(row.type))
    )
      return []
    const name = referenceText(nameOf(row.name))
    const entries = bodyRows(
      row.entries ?? (typeof row.entry === 'string' ? [row.entry] : []),
      depth + 1,
    )
    return entries.length ? [{ type: 'entries', name, entries }] : []
  })
}

export function collectHomebrewReferences(
  input: Record<string, unknown>,
  sources: readonly { json: string; full: string }[],
  edition: HomebrewReference['edition'],
  approved: ReadonlySet<string>,
) {
  const sourceById = new Map(sources.map((source) => [source.json.toUpperCase(), source]))
  const references = new Map<string, HomebrewReference | null>()
  let total = 0
  for (const [kind, rows] of Object.entries(input)) {
    if (kind.startsWith('_') || !Array.isArray(rows)) continue
    total += rows.length
    const category = categories.get(kind)
    if (!category) continue
    for (const [index, value] of rows.entries()) {
      if (approved.has(`${kind}.${index}`)) continue
      const row = asObject(value)
      const name = nameOf(row.name ?? (kind === 'table' ? row.caption : undefined))
      const book = sourceById.get(nameOf(row.source).toUpperCase())
      if (!name || !book) continue
      const contextParts = [
        nameOf(row.className),
        nameOf(row.subclassShortName),
        nameOf(row.raceName),
        typeof row.level === 'number' ? `Level ${row.level}` : '',
      ].filter(Boolean)
      const id = JSON.stringify(
        [
          kind,
          book.json,
          name,
          row.classSource,
          row.subclassSource,
          row.raceSource,
          ...contextParts,
        ].map((part) => (typeof part === 'string' ? part.trim().toLowerCase() : '')),
      )
      if (references.has(id)) {
        references.set(id, null)
        continue
      }
      references.set(id, null)
      if ('_copy' in row || '_mod' in row) continue
      const entries = [
        ...bodyRows(kind === 'table' ? [{ ...row, type: 'table' }] : row.entries),
        ...bodyRows(row.entriesHigherLevel),
        ...['trait', 'action', 'bonus', 'reaction', 'legendary', 'mythic'].flatMap((key) =>
          bodyRows(row[key]),
        ),
        ...bodyRows(asObject(row.fluff).entries),
      ]
      if (!entries.length) continue
      references.set(id, {
        id,
        name,
        category,
        source: book.json,
        sourceName: book.full,
        edition,
        entries,
        ...(contextParts.length ? { context: contextParts.join(' · ') } : {}),
      })
    }
  }
  const rows = [...references.values()]
    .filter((reference): reference is HomebrewReference => reference !== null)
    .slice(0, MAX_REFERENCES)
  return { references: rows, skipped: total - approved.size - rows.length }
}
