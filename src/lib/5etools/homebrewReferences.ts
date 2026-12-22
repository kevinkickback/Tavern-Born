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

function indexBookRows(input: unknown) {
  const indexed = new Map<string, Record<string, unknown> | null>()
  if (!Array.isArray(input)) return indexed
  for (const value of input) {
    const row = asObject(value)
    const id = nameOf(row.id)
    const source = nameOf(row.source)
    if (!id || !source) continue
    const key = JSON.stringify([source.toUpperCase(), id.toLowerCase()])
    indexed.set(key, indexed.has(key) || '_copy' in row || '_mod' in row ? null : row)
  }
  return indexed
}

function collectBookReferences(
  input: Record<string, unknown>,
  sourceById: ReadonlyMap<string, { json: string; full: string }>,
  edition: HomebrewReference['edition'],
  limit: number,
) {
  const references: HomebrewReference[] = []
  if (!limit) return { references, coveredRows: 0, skippedBookChapters: 0 }
  const bodies = indexBookRows(input.bookData)
  let coveredRows = 0
  let skippedBookChapters = 0
  for (const [id, header] of indexBookRows(input.book)) {
    const book = sourceById.get(nameOf(header?.source).toUpperCase())
    const title = nameOf(header?.name)
    const chapters = bodies.get(id)?.data
    if (!book || !title || !Array.isArray(chapters)) continue
    const previousCount = references.length
    for (const [index, rawChapter] of chapters.slice(0, MAX_BODY_ROWS).entries()) {
      const chapter = asObject(rawChapter)
      if ('_copy' in chapter || '_mod' in chapter) continue
      if (
        chapter.type !== undefined &&
        chapter.type !== 'section' &&
        chapter.type !== 'entries' &&
        chapter.type !== 'table'
      )
        continue
      const entries = bodyRows(chapter.type === 'table' ? [chapter] : chapter.entries)
      if (!entries.length) continue
      const name = nameOf(chapter.name ?? chapter.caption) || `Chapter ${index + 1}`
      references.push({
        id: JSON.stringify(['book', id, index, name]),
        name,
        source: book.json,
        sourceName: book.full,
        category: 'Book chapter',
        context: title,
        edition,
        entries,
      })
      if (references.length === limit) break
    }
    const importedChapters = references.length - previousCount
    if (importedChapters) {
      coveredRows += 2
      skippedBookChapters += chapters.length - importedChapters
    }
    if (references.length === limit) break
  }
  return { references, coveredRows, skippedBookChapters }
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
      if ('_mod' in row) continue
      let entries: unknown[]
      if ('_copy' in row) {
        const copy = asObject(row._copy)
        const name = nameOf(copy.name)
        const source = nameOf(copy.source)
        // Only display explicit replacement text. Inheritance and copy modifications
        // require the original provider and remain outside the reference projection.
        if (
          kind !== 'spell' ||
          !name ||
          !source ||
          Object.keys(copy).some((key) => key !== 'name' && key !== 'source')
        )
          continue
        entries = bodyRows(row.entries)
        contextParts.push(`Local text for ${name} (${source}) variant`)
      } else {
        entries = [
          ...bodyRows(kind === 'table' ? [{ ...row, type: 'table' }] : row.entries),
          ...bodyRows(row.entriesHigherLevel),
          ...['trait', 'action', 'bonus', 'reaction', 'legendary', 'mythic'].flatMap((key) =>
            bodyRows(row[key]),
          ),
          ...bodyRows(asObject(row.fluff).entries),
        ]
      }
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
  const books = collectBookReferences(input, sourceById, edition, MAX_REFERENCES - rows.length)
  return {
    references: [...rows, ...books.references],
    skipped: total - approved.size - rows.length - books.coveredRows,
    skippedBookChapters: books.skippedBookChapters,
  }
}
