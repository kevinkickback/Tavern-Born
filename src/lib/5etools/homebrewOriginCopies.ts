import { z } from 'zod'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { GameData } from '@/types/5etools'
import { MAX_HOMEBREW_PACK_BYTES } from '@/types/homebrew'
import { resolveCopiedRecords } from './copyResolution'
import { asObject } from './parsers/shared'
import { isSourcePage } from './sourceCitation'

type Kind = 'race' | 'background'
type Origin = Record<string, unknown> & { name: string; source: string }

const name = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^|\p{Cc}]+$/u)
const copyItems = z.union([
  z.record(z.string(), z.unknown()),
  z.string(),
  z.array(z.unknown()).min(1).max(16),
])
const copyEdit = z
  .strictObject({
    mode: z.enum(['appendArr', 'prependArr', 'insertArr', 'replaceArr', 'removeArr']),
    items: copyItems.optional(),
    index: z.number().int().min(-1).max(32).optional(),
    replace: name.optional(),
    names: z.union([name, z.array(name).min(1).max(16)]).optional(),
  })
  .refine(
    ({ mode, items, index, replace, names }) =>
      (mode === 'removeArr' ? !!names && items === undefined : items !== undefined && !names) &&
      (index !== undefined) === (mode === 'insertArr') &&
      (replace !== undefined) === (mode === 'replaceArr'),
  )
const copy = z.strictObject({
  name,
  source: name,
  _preserve: z
    .partialRecord(z.enum(['page', 'hasFluff', 'hasFluffImages']), z.boolean())
    .optional(),
  // Only literal array edits and these whole-field removals are passed to the native resolver.
  _mod: z
    .strictObject({
      entries: z.union([copyEdit, z.array(copyEdit).min(1).max(8)]).optional(),
      lineage: z.literal('remove').optional(),
      resist: z.literal('remove').optional(),
      traitTags: copyEdit.optional(),
    })
    .optional(),
})

function origin(value: unknown): Origin | undefined {
  const row = asObject(value)
  if (typeof row.name === 'string' && typeof row.source === 'string') return row as Origin
}

const key = (row: Origin) => JSON.stringify([norm(row.name), norm(row.source)])

function index(rows: unknown[]) {
  const entries = new Map<string, Origin | undefined>()
  for (const raw of rows) {
    const row = origin(raw)
    if (!row) continue
    const id = key(row)
    entries.set(id, entries.has(id) ? undefined : row)
  }
  return entries
}

// Use normal catalog definitions with parser-derived fields removed. Separate child rows and
// expanded versions belong to the original species' identity and are not inherited by a root copy.
function catalogParent(row: Origin) {
  const {
    presentationEntries,
    normalizedOriginRules,
    fluffEntries,
    heightAndWeight,
    soundClip,
    ...body
  } = row
  if (
    Array.isArray(body.subraces) &&
    body.subraces.every((value) => {
      const child = asObject(value)
      const source = child.raceSource ?? child.source
      return (
        child._isVersion === true ||
        (typeof child.raceName === 'string' &&
          typeof source === 'string' &&
          norm(child.raceName) === norm(row.name) &&
          norm(source) === norm(row.source))
      )
    })
  )
    delete body.subraces
  return body
}

function stripCopiedEntryPages(entries: unknown, depth = 3) {
  if (!depth || !Array.isArray(entries)) return
  for (const entry of entries) {
    const node = asObject(entry)
    if (
      (typeof node.page === 'number' && Number.isInteger(node.page) && node.page >= 0) ||
      (typeof node.page === 'string' && isSourcePage(node.page))
    )
      delete node.page
    stripCopiedEntryPages(node.entries, depth - 1)
    stripCopiedEntryPages(node.items, depth - 1)
  }
}

export function prepareHomebrewOriginCopies(
  rows: Record<string, unknown>[],
  selected: number[] | undefined,
  kind: Kind,
  base: GameData,
  edition: 'classic' | 'one',
) {
  const candidates = (selected ?? rows.map((_, i) => i)).filter((i) => rows[i]?._copy !== undefined)
  if (!candidates.length) return rows
  const local = index(rows)
  const catalog = index(kind === 'race' ? base.races : base.backgrounds)
  const books = new Map(base.sources.map((book) => [norm(book.abbreviation), book]))
  const result = [...rows]
  let remaining = MAX_HOMEBREW_PACK_BYTES

  for (const i of candidates) {
    let row = origin(rows[i])
    const chain: Origin[] = []
    while (row && chain.length < 5 && !chain.includes(row)) {
      // Copies resolved from a small exact chain cannot grow without bound, even before
      // the strict playable row schema checks the materialized entries.
      try {
        const json = JSON.stringify(row)
        remaining -= json.length
        if (remaining < 0 || json.length > 32_768 || json.includes('<$')) break
      } catch {
        break
      }
      if (row.edition && row.edition !== edition) break
      chain.push(row)
      if (row._copy === undefined) {
        const resolved = resolveCopiedRecords(chain, kind)
        const changed = resolved.records[0]
        if (
          !resolved.diagnostics.length &&
          changed.name === rows[i].name &&
          changed.source === rows[i].source
        ) {
          // Optional descriptions are owned by the copied row's exact printing.
          const { fluffEntries: _inheritedFluff, ...body } = changed
          // Entry page markers on copy edits are bibliographic. The printing keeps its root page.
          if (kind === 'race' && Array.isArray(body.ability) && body.ability.length > 1)
            stripCopiedEntryPages(body.entries)
          result[i] =
            rows[i].fluffEntries === undefined
              ? body
              : { ...body, fluffEntries: rows[i].fluffEntries }
        }
        break
      }
      const directive = copy.safeParse(row._copy)
      if (!directive.success) break
      const target = directive.data
      if (norm(target.source) === norm(row.source)) {
        row = local.get(key(target))
      } else {
        const parent = catalog.get(key(target))
        const book = books.get(norm(target.source))
        row =
          parent &&
          book &&
          !['homebrew', 'playtest'].includes(book.group) &&
          book.hasCharacterOptions !== false &&
          !parent.sourceIdentityConflict &&
          parent._copy === undefined &&
          getSourceCompatibility(book, edition === 'one' ? '2024' : '2014').compatible
            ? catalogParent(parent)
            : undefined
      }
    }
  }
  return result
}
