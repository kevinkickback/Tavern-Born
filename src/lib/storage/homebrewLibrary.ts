import { z } from 'zod'
import { finalizeHomebrewCollection, homebrewCollection } from '@/lib/homebrew/collectionModel'
import { homebrewPackFamilies } from '@/lib/homebrewPackPresentation'
import {
  type HomebrewLibrary,
  isHomebrewDocumentWithinLimit,
  MAX_HOMEBREW_DOCUMENT_ROWS,
  MAX_HOMEBREW_GENERATED_ITEMS,
  MAX_HOMEBREW_OWNED_FEATURE_ROWS,
  MAX_HOMEBREW_PACK_BYTES,
  MAX_HOMEBREW_PACK_SOURCES,
  MAX_HOMEBREW_PACKS,
} from '@/types/homebrew'

export const HOMEBREW_LIBRARY_KEY = 'tb:homebrew-library'

function validSelection(value: unknown) {
  if (!value || typeof value !== 'object' || !('spell' in value) || !('item' in value)) return false
  return [
    value.spell,
    value.item,
    ...(
      [
        'feat',
        'class',
        'subclass',
        'race',
        'subrace',
        'background',
        'optionalfeature',
        'magicvariant',
        'monster',
        'psionic',
      ] as const
    )
      .filter((key) => key in value)
      .map((key) => (value as Record<string, unknown>)[key]),
  ].every(
    (indices) =>
      Array.isArray(indices) &&
      indices.length <= MAX_HOMEBREW_DOCUMENT_ROWS &&
      indices.every((index) => Number.isSafeInteger(index) && index >= 0) &&
      new Set(indices).size === indices.length,
  )
}

function readLegacyHomebrewLibrary(value: unknown): HomebrewLibrary | null {
  if (value === undefined) return { revision: null, packs: [] }
  if (!value || typeof value !== 'object') return null
  const row = value as Partial<HomebrewLibrary> & { version?: unknown }
  if (
    (row.version !== 1 && row.version !== 2) ||
    typeof row.revision !== 'string' ||
    !row.revision ||
    !Array.isArray(row.packs) ||
    row.packs.length > MAX_HOMEBREW_PACKS
  )
    return null
  const packIds = new Set<string>()
  const sourceIds = new Set<string>()
  for (const pack of row.packs) {
    if (
      !pack ||
      typeof pack.id !== 'string' ||
      !pack.id ||
      packIds.has(pack.id) ||
      typeof pack.filename !== 'string' ||
      pack.filename.length > 255 ||
      typeof pack.document !== 'string' ||
      !isHomebrewDocumentWithinLimit(pack.document) ||
      (pack.originalDocument !== undefined &&
        (typeof pack.originalDocument !== 'string' ||
          !isHomebrewDocumentWithinLimit(pack.originalDocument))) ||
      (pack.originalFilename !== undefined &&
        (typeof pack.originalFilename !== 'string' || pack.originalFilename.length > 255)) ||
      (pack.installed !== undefined && (row.version !== 2 || pack.installed !== false)) ||
      (pack.displayName !== undefined &&
        (typeof pack.displayName !== 'string' ||
          !pack.displayName.trim() ||
          pack.displayName.length > 255)) ||
      !Array.isArray(pack.sources) ||
      !pack.sources.length ||
      pack.sources.length > MAX_HOMEBREW_PACK_SOURCES ||
      (pack.selection !== undefined && !validSelection(pack.selection))
    )
      return null
    packIds.add(pack.id)
    const packSources = new Set<string>()
    for (const source of pack.sources) {
      if (
        !source ||
        typeof source.id !== 'string' ||
        !source.id ||
        source.id.length > 128 ||
        typeof source.name !== 'string' ||
        !source.name ||
        source.name.length > 128 ||
        typeof source.version !== 'string' ||
        !source.version ||
        source.version.length > 128
      )
        return null
      const key = source.id.toUpperCase()
      if (packSources.has(key) || (pack.installed !== false && sourceIds.has(key))) return null
      packSources.add(key)
      if (pack.installed !== false) sourceIds.add(key)
    }
  }
  // Legacy Playtest uploads are superseded by the bundled catalog. Keep installed packs.
  return { revision: row.revision, packs: row.packs }
}

const id = z.string().min(1).max(512)
const entrySchema = z.strictObject({
  id,
  originId: id,
  family: z.enum([
    'spell',
    'item',
    'magicvariant',
    'feat',
    'class',
    'subclass',
    'race',
    'subrace',
    'background',
    'optionalfeature',
    'monster',
    'psionic',
  ]),
  row: z.unknown(),
  features: z.array(z.unknown()).max(MAX_HOMEBREW_OWNED_FEATURE_ROWS).optional(),
  approved: z.boolean(),
  generatedNames: z.array(z.string().min(1).max(256)).max(MAX_HOMEBREW_GENERATED_ITEMS).optional(),
  recovery: z
    .strictObject({
      digest: z.string().regex(/^[a-f0-9]{64}$/),
      sources: z
        .array(
          z.strictObject({ id: z.string().min(1).max(128), version: z.string().min(1).max(128) }),
        )
        .min(1)
        .max(MAX_HOMEBREW_PACK_SOURCES),
    })
    .optional(),
})
// A retained raw row needs at least one JSON byte plus a comma. Character approval has a
// byte-derived document bound; reference-only records remain bounded by source document bytes.
const maxEntries = MAX_HOMEBREW_PACKS * Math.ceil(MAX_HOMEBREW_PACK_BYTES / 2)
const collectionSchema = z.strictObject({
  version: z.union([z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7)]),
  revision: z.string().min(1),
  retiredEntries: z
    .array(
      z.strictObject({
        family: entrySchema.shape.family,
        name: z.string().min(1).max(128),
        source: z.string().min(1).max(128),
        names: entrySchema.shape.generatedNames,
        receipt: entrySchema.shape.recovery.unwrap(),
      }),
    )
    .max(maxEntries)
    .optional(),
  legacySourceBundles: z.record(z.string(), id).optional(),
  supportValidation: z
    .strictObject({
      version: z.union([
        z.literal(2),
        z.literal(3),
        z.literal(4),
        z.literal(5),
        z.literal(6),
        z.literal(7),
        z.literal(8),
        z.literal(9),
        z.literal(10),
        z.literal(11),
        z.literal(12),
        z.literal(13),
        z.literal(14),
        z.literal(15),
      ]),
      basis: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional(),
  spellValidation: z
    .strictObject({ version: z.literal(1), basis: z.string().regex(/^[a-f0-9]{64}$/) })
    .optional(),
  retiredSources: z
    .array(
      z.strictObject({
        id: z.string().trim().min(1).max(128),
        name: z.string().min(1).max(512),
        version: z.string().min(1).max(128),
        edition: z.enum(['classic', 'one']).optional(),
      }),
    )
    .max(MAX_HOMEBREW_PACK_BYTES)
    .optional(),
  origins: z.array(z.unknown()).max(MAX_HOMEBREW_PACKS),
  entries: z.array(entrySchema).max(maxEntries),
  deletedEntries: z.array(entrySchema).max(maxEntries),
  bundles: z
    .array(
      z.strictObject({
        id,
        name: z.string().trim().min(1).max(128),
        description: z.string().max(1000),
        entryIds: z.array(id).max(maxEntries),
        referenceOriginIds: z.array(id).max(MAX_HOMEBREW_PACKS),
        archived: z.literal(true).optional(),
      }),
    )
    .max(128 + MAX_HOMEBREW_PACKS * MAX_HOMEBREW_PACK_SOURCES),
})

export function readHomebrewLibrary(value: unknown): HomebrewLibrary | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    (value.version !== 3 &&
      value.version !== 4 &&
      value.version !== 5 &&
      value.version !== 6 &&
      value.version !== 7)
  ) {
    const legacy = readLegacyHomebrewLibrary(value)
    return legacy && value !== undefined ? { ...legacy, pendingCollectionMigration: true } : legacy
  }
  const parsed = collectionSchema.safeParse(value)
  if (!parsed.success) return null
  if (
    !isHomebrewDocumentWithinLimit(
      JSON.stringify({
        sources: parsed.data.retiredSources ?? [],
        entries: parsed.data.retiredEntries ?? [],
      }),
    ) ||
    new Set((parsed.data.retiredSources ?? []).map(({ id }) => id.toUpperCase())).size !==
      (parsed.data.retiredSources ?? []).length
  )
    return null
  const { origins: rawOrigins, entries, bundles, deletedEntries, revision, version } = parsed.data
  const legacy = readLegacyHomebrewLibrary({ version: 2, revision, packs: rawOrigins })
  if (!legacy) return null
  const origins = legacy.packs
  const entryIds = new Set(entries.map(({ id }) => id))
  const all = [...entries, ...deletedEntries]
  if (
    (version < 6 &&
      [...all, ...(parsed.data.retiredEntries ?? [])].some(({ family }) => family === 'monster')) ||
    (version < 7 &&
      [...all, ...(parsed.data.retiredEntries ?? [])].some(({ family }) => family === 'psionic')) ||
    entries.some((entry) => entry.recovery || entry.generatedNames) ||
    new Set(all.map(({ id }) => id)).size !== all.length ||
    new Set(bundles.map(({ id }) => id)).size !== bundles.length ||
    all.some(({ originId }) => !origins.some(({ id }) => id === originId))
  )
    return null
  for (const bundle of bundles) {
    if (
      new Set(bundle.entryIds).size !== bundle.entryIds.length ||
      bundle.entryIds.some((id) => !entryIds.has(id)) ||
      new Set(bundle.referenceOriginIds).size !== bundle.referenceOriginIds.length ||
      bundle.referenceOriginIds.some((id) => !origins.some((origin) => origin.id === id))
    )
      return null
  }
  for (const entry of all) {
    if (entry.features && entry.family !== 'class' && entry.family !== 'subclass') return null
    if (!entry.approved) continue
    const row =
      entry.row && typeof entry.row === 'object' && !Array.isArray(entry.row)
        ? (entry.row as Record<string, unknown>)
        : {}
    const inherited =
      row.inherits && typeof row.inherits === 'object'
        ? (row.inherits as Record<string, unknown>)
        : {}
    const source = row.source ?? inherited.source
    if (
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      typeof source !== 'string' ||
      !origins
        .find(({ id }) => id === entry.originId)
        ?.sources.some(
          ({ id }) => id.trim().toLocaleLowerCase() === source.trim().toLocaleLowerCase(),
        )
    )
      return null
  }
  for (const origin of origins) {
    if (
      !isHomebrewDocumentWithinLimit(
        JSON.stringify(deletedEntries.filter(({ originId }) => originId === origin.id)),
      )
    )
      return null
  }
  for (const origin of origins)
    for (const [family] of homebrewPackFamilies)
      if (
        entries.filter(
          (entry) => entry.originId === origin.id && entry.family === family && entry.approved,
        ).length > MAX_HOMEBREW_DOCUMENT_ROWS
      )
        return null
  const collection = finalizeHomebrewCollection(
    homebrewCollection({
      ...(version >= 4 && { schemaVersion: version as 4 | 5 | 6 | 7 }),
      legacySourceBundles: parsed.data.legacySourceBundles,
      spellValidation: parsed.data.spellValidation,
      supportValidation: parsed.data.supportValidation,
      ...(deletedEntries.length && { pendingDeletionCleanup: true as const }),
      retiredSources: parsed.data.retiredSources,
      retiredEntries: parsed.data.retiredEntries,
      revision,
      packs: [],
      origins,
      entries,
      bundles,
      deletedEntries,
    }),
  )
  return readLegacyHomebrewLibrary({ version: 2, revision, packs: collection.packs })
    ? collection
    : null
}

export function serializeHomebrewLibrary(library: HomebrewLibrary) {
  const {
    origins,
    entries,
    bundles,
    deletedEntries,
    revision,
    legacySourceBundles,
    retiredSources,
    retiredEntries,
    spellValidation,
    supportValidation,
  } = finalizeHomebrewCollection(library)
  return {
    version: 7,
    spellValidation,
    supportValidation,
    revision,
    origins,
    entries,
    bundles,
    deletedEntries,
    legacySourceBundles,
    retiredSources,
    retiredEntries,
  }
}
