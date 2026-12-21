import { z } from 'zod'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { GameData } from '@/types/5etools'
import { type InstalledHomebrewPack, MAX_HOMEBREW_PACK_BYTES } from '@/types/homebrew'
import { SP_SCHOOL_ABV_TO_FULL } from './constants'
import { getEntityLookupKey } from './entityIdentity'
import reservedSourceIds from './homebrewReservedSources.json'
import { buildGameDataLookups } from './lookups'
import { parseItems } from './parsers/basic'
import { asObject } from './parsers/shared'
import { parseSpells } from './parsers/spells'
import { associatePrimaryItemTypes } from './primaryItemTypes'

// Supported projection of the 5etools brew schema at a088bfdb955c307a4e57c4280c0a8fb8ec79087a.
// Strict objects keep unknown mechanics out of the app's trusted parsed records.
const MAX_ENTITIES = 200
const RESERVED_SOURCES = new Set(reservedSourceIds.map((id) => id.toLowerCase()))
const identity = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^|\s](?:[^|\r\n]*[^|\s])?$/)
const prose = z.string().min(1).max(8192)
const entries = z
  .array(prose.refine((value) => !value.includes('{#'), 'Entry references are unsupported.'))
  .min(1)
  .max(32)
const page = z.number().int().nonnegative().optional()
const exactReference = z.strictObject({ name: identity, source: identity })
const measuredDistance = z.strictObject({
  type: z.enum(['feet', 'miles']),
  amount: z.number().int().positive(),
})
const source = z.strictObject({
  json: identity.min(6).regex(/^[-a-zA-Z0-9&+!][-a-zA-Z0-9&+! ]+[-a-zA-Z0-9&+!]$/),
  full: identity,
  abbreviation: identity,
  version: identity,
  authors: z.array(identity).max(32).optional(),
  convertedBy: z.array(identity).max(32).optional(),
  dateReleased: z.iso.date().optional(),
  url: z.string().min(3).max(2048).optional(),
})

const spell = z.strictObject({
  ...exactReference.shape,
  page,
  level: z.number().int().min(0).max(9),
  school: z.enum(Object.keys(SP_SCHOOL_ABV_TO_FULL)),
  time: z
    .array(
      z.strictObject({
        number: z.number().int().positive(),
        unit: z.enum(['action', 'bonus', 'round', 'minute', 'hour']),
      }),
    )
    .min(1)
    .max(1),
  range: z.discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('point'),
      distance: z.union([
        z.strictObject({ type: z.enum(['self', 'touch', 'sight', 'unlimited', 'plane']) }),
        measuredDistance,
      ]),
    }),
    z.strictObject({
      type: z.enum(['line', 'cone', 'radius', 'sphere', 'hemisphere', 'cylinder', 'cube']),
      distance: measuredDistance,
    }),
  ]),
  duration: z
    .array(
      z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('instant') }),
        z.strictObject({
          type: z.literal('timed'),
          concentration: z.boolean().optional(),
          duration: z.strictObject({
            type: z.enum(['round', 'minute', 'hour', 'day']),
            amount: z.number().int().positive(),
          }),
        }),
      ]),
    )
    .min(1)
    .max(1),
  components: z
    .strictObject({
      v: z.boolean().optional(),
      s: z.boolean().optional(),
      m: z.union([z.boolean(), prose, z.strictObject({ text: prose })]).optional(),
    })
    .optional(),
  meta: z.strictObject({ ritual: z.boolean().optional() }).optional(),
  entries,
  entriesHigherLevel: z
    .array(z.strictObject({ type: z.literal('entries'), name: identity, entries }))
    .max(4)
    .optional(),
  classes: z.strictObject({ fromClassList: z.array(exactReference).min(1).max(32) }),
})

const item = z.strictObject({
  ...exactReference.shape,
  page,
  type: z.enum(['G', 'G|PHB', 'G|XPHB']),
  rarity: z.literal('none'),
  weight: z.number().nonnegative().optional(),
  value: z.number().nonnegative().nullable().optional(),
  entries: entries.optional(),
})

const document = z
  .strictObject({
    $schema: z.string().max(2048).optional(),
    _meta: z.strictObject({
      sources: z.array(source).min(1).max(16),
      edition: z.enum(['classic', 'one']),
      dateAdded: z.number().int().nonnegative(),
      dateLastModified: z.number().int().nonnegative(),
      _dateLastModifiedHash: z.string().length(10).optional(),
    }),
    spell: z.array(spell).min(1).max(MAX_ENTITIES).optional(),
    item: z.array(item).min(1).max(MAX_ENTITIES).optional(),
  })
  .refine((pack) => pack.spell || pack.item, 'Add at least one supported spell or item.')

export interface PackIssue {
  kind: 'invalid' | 'unsupported' | 'conflict' | 'missing'
  path: string
  message: string
}

type PackPreview =
  | { ok: false; issues: PackIssue[] }
  | {
      ok: true
      data: GameData
      metadata: z.infer<typeof document>['_meta']
      counts: { spells: number; items: number }
    }

const sourceKey = (value: string) => value.trim().toLowerCase()
const entityKey = (name: string, sourceId: string) =>
  getEntityLookupKey(name, sourceId).toLowerCase()

function collectCatalogSourceIds(data: GameData) {
  const ids = new Set(data.sources.map(({ abbreviation }) => sourceKey(abbreviation)))
  const collections = [
    ...Object.values(data).filter(Array.isArray),
    data.races.flatMap(({ subraces }) => subraces ?? []),
    data.classes.flatMap(({ subclasses }) => subclasses ?? []),
  ]
  for (const rows of collections) {
    for (const row of rows) {
      const { source } = asObject(row)
      if (typeof source === 'string') ids.add(sourceKey(source))
    }
  }
  return ids
}

function projectHomebrewPack(
  raw: string,
  base: GameData,
  occupiedSources: ReadonlySet<string>,
): PackPreview {
  if (
    raw.length > MAX_HOMEBREW_PACK_BYTES ||
    new TextEncoder().encode(raw).byteLength > MAX_HOMEBREW_PACK_BYTES
  ) {
    return { ok: false, issues: [{ kind: 'invalid', path: '', message: 'Pack exceeds 1 MiB.' }] }
  }
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    return {
      ok: false,
      issues: [{ kind: 'invalid', path: '', message: 'Expected a valid JSON document.' }],
    }
  }
  const parsed = document.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues
        .flatMap<PackIssue>((issue) => {
          if (issue.code === 'unrecognized_keys') {
            return issue.keys.map((key) => ({
              kind: 'unsupported',
              path: [...issue.path, key].join('.'),
              message: 'This field is outside the supported homebrew format.',
            }))
          }
          return [{ kind: 'invalid', path: issue.path.join('.'), message: issue.message }]
        })
        .slice(0, 32),
    }
  }

  const pack = parsed.data
  const issues: PackIssue[] = []
  const sources = new Map<string, string>()
  const sourceBooks = new Map(base.sources.map((book) => [sourceKey(book.abbreviation), book]))
  for (const [index, book] of pack._meta.sources.entries()) {
    const key = sourceKey(book.json)
    if (
      /^x?ua/.test(key) ||
      RESERVED_SOURCES.has(key) ||
      occupiedSources.has(key) ||
      sources.has(key)
    ) {
      issues.push({
        kind: 'conflict',
        path: `_meta.sources.${index}.json`,
        message: `Source ${book.json} is reserved or already in use.`,
      })
    }
    sources.set(key, book.json)
  }

  for (const family of ['spell', 'item'] as const) {
    const seen = new Set<string>()
    for (const [index, row] of (pack[family] ?? []).entries()) {
      if (!sources.has(sourceKey(row.source))) {
        issues.push({
          kind: 'missing',
          path: `${family}.${index}.source`,
          message: `Source ${row.source} is not declared in this pack.`,
        })
      }
      const key = entityKey(row.name, row.source)
      if (seen.has(key)) {
        issues.push({
          kind: 'conflict',
          path: `${family}.${index}.name`,
          message: `${row.name} is already declared for ${row.source}.`,
        })
      }
      seen.add(key)
    }
  }

  const classCounts = new Map<string, number>()
  for (const owner of base.classes) {
    const key = entityKey(owner.name, owner.source)
    classCounts.set(key, owner.sourceIdentityConflict ? 2 : (classCounts.get(key) ?? 0) + 1)
  }
  const edition = pack._meta.edition === 'one' ? '2024' : '2014'
  for (const [index, row] of (pack.spell ?? []).entries()) {
    const routes = new Set<string>()
    for (const [routeIndex, route] of row.classes.fromClassList.entries()) {
      const key = entityKey(route.name, route.source)
      const path = `spell.${index}.classes.fromClassList.${routeIndex}`
      if (!classCounts.has(key)) {
        issues.push({
          kind: 'missing',
          path,
          message: `Class ${route.name} (${route.source}) is unavailable.`,
        })
      } else if (classCounts.get(key) !== 1 || routes.has(key)) {
        issues.push({
          kind: 'conflict',
          path,
          message: `Class ${route.name} (${route.source}) is ambiguous or declared twice.`,
        })
      } else if (
        !getSourceCompatibility(sourceBooks.get(sourceKey(route.source)) ?? route.source, edition)
          .compatible
      ) {
        issues.push({
          kind: 'unsupported',
          path,
          message: `Class ${route.name} (${route.source}) is incompatible with the pack's rules edition.`,
        })
      }
      routes.add(key)
    }
  }

  if (issues.length) return { ok: false, issues: issues.slice(0, 32) }

  const withCanonicalSource = <T extends { source: string }>(row: T) => ({
    ...row,
    source: sources.get(sourceKey(row.source)) ?? row.source,
  })
  const spells = parseSpells(
    { spell: pack.spell?.map(withCanonicalSource) },
    {
      origin: `homebrew:${[...sources.keys()].join('|')}`,
    },
  ) as GameData['spells']
  const items = associatePrimaryItemTypes(
    parseItems({
      item: pack.item?.map(({ value, ...row }) => ({
        ...withCanonicalSource(row),
        ...(value != null && { value }),
      })),
    }) as GameData['items'],
    base.itemTypes,
    base.itemEntries ?? [],
  )
  for (const [index, row] of items.entries()) {
    if (!row.primaryItemTypeText || row.primaryItemTypeText.diagnostics?.length) {
      issues.push({
        kind: row.primaryItemTypeText ? 'conflict' : 'missing',
        path: `item.${index}.type`,
        message: `Item type ${row.type} must resolve to one usable definition.`,
      })
    }
  }
  if (issues.length) return { ok: false, issues: issues.slice(0, 32) }
  const data: GameData = {
    ...base,
    spells: [...base.spells, ...spells],
    items: [...base.items, ...items],
    sources: [
      ...base.sources,
      ...pack._meta.sources.map((book) => ({
        abbreviation: book.json.toUpperCase(),
        name: book.full,
        group: 'homebrew',
        hasCharacterOptions: true,
        ...(pack._meta.edition === 'one' && { minimumRuleset: '2024' as const }),
      })),
    ],
  }
  return {
    ok: true,
    data,
    metadata: pack._meta,
    counts: { spells: spells.length, items: items.length },
  }
}

/** Prepare an additive projection for a preview. The caller retains the original document. */
export function prepareHomebrewPack(
  raw: string,
  base: GameData,
  installed: readonly InstalledHomebrewPack[] = [],
): PackPreview {
  const occupied = collectCatalogSourceIds(base)
  for (const pack of installed) {
    for (const source of pack.sources) occupied.add(sourceKey(source.id))
  }
  const result = projectHomebrewPack(raw, base, occupied)
  if (result.ok) result.data.lookups = buildGameDataLookups(result.data)
  return result
}

export function projectInstalledHomebrew(base: GameData, packs: readonly InstalledHomebrewPack[]) {
  let data = base
  const blocked: Record<string, PackIssue[]> = Object.create(null)
  const occupied = collectCatalogSourceIds(base)
  const sourceCollisions = packs.flatMap(({ sources }) =>
    sources.filter(({ id }) => occupied.has(sourceKey(id))).map(({ id }) => id),
  )
  for (const pack of packs) {
    const result = projectHomebrewPack(pack.document, data, occupied)
    if (!result.ok) {
      blocked[pack.id] = result.issues
      continue
    }
    const reportedSources = result.metadata.sources.map((source) => source.json)
    if (
      reportedSources.length !== pack.sources.length ||
      reportedSources.some((id, index) => id !== pack.sources[index].id)
    ) {
      blocked[pack.id] = [
        {
          kind: 'invalid',
          path: '_meta.sources',
          message: 'The saved source IDs no longer match this file.',
        },
      ]
      continue
    }
    data = result.data
    for (const id of reportedSources) occupied.add(sourceKey(id))
  }
  if (data !== base) data.lookups = buildGameDataLookups(data)
  return { data, blocked, sourceCollisions }
}
