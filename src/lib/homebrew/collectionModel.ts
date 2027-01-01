import { entryIdentity } from './entryIdentity'
import {
  type HomebrewSourceCredits,
  homebrewSourceCreditSchema,
  withHomebrewSourceCredits,
} from './sourceCredits'

export { entryIdentity } from './entryIdentity'

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { asObject } from '@/lib/5etools/parsers/shared'
import { parseRaceSpellBlocks } from '@/lib/5etools/raceSpells'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import { isSpellOnClassList } from '@/lib/calculations/spellUtils'
import { homebrewPackFamilies } from '@/lib/homebrewPackPresentation'
import { parseFeatGrantBlocks } from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { GameData, RaceAdditionalSpells, Spell5e } from '@/types/5etools'
import {
  type HomebrewBundle,
  type HomebrewEntryFamily,
  type HomebrewLibrary,
  type HomebrewLibraryEntry,
  homebrewPackName,
  type InstalledHomebrewPack,
  isHomebrewDocumentWithinLimit,
} from '@/types/homebrew'
import { classDraftFeatures } from './classDraftModel'
import { hasUnsafeJsonNumber } from './jsonNumbers'
import { directSubclassDraftFeatures } from './subclassDraftModel'

export interface HomebrewCollection extends HomebrewLibrary {
  schemaVersion: 4 | 5 | 6 | 7
  origins: InstalledHomebrewPack[]
  entries: HomebrewLibraryEntry[]
  bundles: HomebrewBundle[]
  deletedEntries: HomebrewLibraryEntry[]
}
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const objectDocument = (pack: InstalledHomebrewPack) => {
  try {
    return asObject(JSON.parse(pack.document))
  } catch {
    return {}
  }
}
const rows = (document: Record<string, unknown>, family: HomebrewEntryFamily): unknown[] =>
  Array.isArray(document[family]) ? document[family] : []

export function isNamedHomebrewEntry(entry: HomebrewLibraryEntry) {
  const row = asObject(entry.row)
  return typeof row.name === 'string' && !!row.name.trim()
}

/** A source document owns metadata/approval; bundles only own membership. */
function legacyCollection(library: HomebrewLibrary): HomebrewCollection {
  if (library.origins && library.entries && library.bundles && library.deletedEntries) {
    if (
      library.schemaVersion === 4 ||
      library.schemaVersion === 5 ||
      library.schemaVersion === 6 ||
      library.schemaVersion === 7
    )
      return library as HomebrewCollection
    const canonicalEntries = library.entries
    return {
      ...library,
      schemaVersion: 4,
      origins: library.origins,
      entries: library.entries,
      deletedEntries: library.deletedEntries,
      bundles: library.bundles.map((bundle) => ({
        ...bundle,
        entryIds: [
          ...new Set([
            ...bundle.entryIds,
            ...canonicalEntries
              .filter(
                (entry) =>
                  !entry.approved &&
                  isNamedHomebrewEntry(entry) &&
                  bundle.referenceOriginIds.includes(entry.originId),
              )
              .map(({ id }) => id),
          ]),
        ],
      })),
    }
  }
  const entries = library.packs.flatMap((origin) => {
    const document = objectDocument(origin)
    if (hasUnsafeJsonNumber(origin.document)) return []
    // Explicit introduced-family transitions own their original reference-row promotion.
    return homebrewPackFamilies
      .filter(([family]) => family !== 'monster' && family !== 'psionic')
      .flatMap(([family]) =>
        rows(document, family).map((row, index) => ({
          id: `${origin.id}:${family}:${index}`,
          originId: origin.id,
          family,
          row,
          ...((family === 'class' || family === 'subclass') && {
            features: (family === 'class'
              ? classDraftFeatures(document, asObject(row))
              : directSubclassDraftFeatures(document, asObject(row))
            )?.map(({ row }) => row),
          }),
          approved:
            typeof asObject(row).name === 'string' &&
            typeof (asObject(row).source ?? asObject(asObject(row).inherits).source) === 'string' &&
            (!origin.selection || !!origin.selection[family]?.includes(index)),
        })),
      )
  })
  const bundles = library.packs.flatMap((origin) => {
    const document = objectDocument(origin)
    const vendor = asObject(document._tavernBorn)
    if (vendor.personal === true && !hasUnsafeJsonNumber(origin.document)) return []
    return [
      {
        id: origin.id,
        name: homebrewPackName(origin).slice(0, 128),
        description: String(vendor.description ?? asObject(document._meta).description ?? '').slice(
          0,
          1000,
        ),
        entryIds: entries
          .filter((entry) => entry.originId === origin.id && isNamedHomebrewEntry(entry))
          .map(({ id }) => id),
        referenceOriginIds: [origin.id],
        ...(origin.installed === false ? { archived: true as const } : {}),
      },
    ]
  })
  return {
    ...library,
    schemaVersion: 4,
    origins: library.packs.map((pack) => ({
      ...pack,
      originalDocument: pack.originalDocument ?? pack.document,
      originalFilename: pack.originalFilename ?? pack.filename,
    })),
    entries,
    bundles,
    deletedEntries: [],
  }
}

function promoteReferencedFamily(
  current: HomebrewCollection,
  family: 'monster' | 'psionic',
  targetVersion: 6 | 7,
): HomebrewCollection {
  // This cutoff promotes formerly unmanaged references once; later deletion never rescans sources.
  const ownedOrigins = new Set(
    current.bundles.flatMap(({ referenceOriginIds }) => referenceOriginIds),
  )
  const occupied = new Set(current.entries.map(({ id }) => id))
  const additions: HomebrewLibraryEntry[] = []
  for (const origin of current.origins) {
    if (!ownedOrigins.has(origin.id) || hasUnsafeJsonNumber(origin.document)) continue
    for (const [index, row] of rows(objectDocument(origin), family).entries()) {
      const id = `entry:${family}:${bytesToHex(sha256(utf8ToBytes(JSON.stringify([origin.id, index]))))}`
      if (occupied.has(id))
        throw new Error(
          'An entry migration has a conflicting entry identity. Your library was kept.',
        )
      occupied.add(id)
      additions.push({ id, originId: origin.id, family, row, approved: false })
    }
  }
  return {
    ...current,
    schemaVersion: targetVersion,
    pendingCollectionMigration: true,
    entries: [...current.entries, ...additions],
    bundles: current.bundles.map((bundle) => ({
      ...bundle,
      entryIds: [
        ...bundle.entryIds,
        ...additions
          .filter(
            (entry) =>
              bundle.referenceOriginIds.includes(entry.originId) && isNamedHomebrewEntry(entry),
          )
          .map(({ id }) => id),
      ],
    })),
  }
}

/** Freeze prior source approvals into explicit bundles once. Original printing IDs stay intact. */
export function homebrewCollection(library: HomebrewLibrary): HomebrewCollection {
  let current = legacyCollection(library)
  if (current.schemaVersion === 7) return current
  if (current.schemaVersion === 4) {
    const bundles = [...current.bundles]
    const legacySourceBundles: Record<string, string> = {}
    for (const origin of current.origins) {
      if (origin.installed === false) continue
      for (const source of origin.sources) {
        const ids = current.entries
          .filter((entry) => {
            const row = asObject(entry.row)
            return (
              entry.approved &&
              entry.originId === origin.id &&
              isNamedHomebrewEntry(entry) &&
              String(row.source ?? asObject(row.inherits).source).toUpperCase() ===
                source.id.toUpperCase()
            )
          })
          .map(({ id }) => id)
        if (!ids.length) continue
        const selected = new Set(ids)
        const approved = new Set(
          current.entries.filter((entry) => entry.approved).map(({ id }) => id),
        )
        const existing = bundles.find((bundle) => {
          const members = bundle.entryIds.filter((id) => approved.has(id))
          return (
            !bundle.archived &&
            members.length === ids.length &&
            members.every((id) => selected.has(id))
          )
        })
        const id = existing?.id ?? `legacy:${origin.id}:${source.id.toUpperCase()}`
        if (!existing)
          bundles.push({
            id,
            name: `${source.name.slice(0, 110)} (existing entries)`,
            description:
              'Preserves entries available to characters before bundle activation was introduced.',
            entryIds: ids,
            referenceOriginIds: [],
          })
        legacySourceBundles[source.id.toUpperCase()] = id
      }
    }
    current = { ...current, schemaVersion: 5, bundles, legacySourceBundles }
  }
  if (current.schemaVersion === 5) current = promoteReferencedFamily(current, 'monster', 6)
  if (current.schemaVersion === 6) current = promoteReferencedFamily(current, 'psionic', 7)
  return current
}

export function entryFeatures(document: Record<string, unknown>, entry: HomebrewLibraryEntry) {
  if (entry.features) return entry.features.map((row, index) => ({ row: asObject(row), index }))
  const row = asObject(entry.row)
  return entry.family === 'class'
    ? classDraftFeatures(document, row)
    : entry.family === 'subclass'
      ? directSubclassDraftFeatures(document, row)
      : []
}

/** Keep exact import bytes until actual content changes, including membership-only writes. */
function projectHomebrewEntries(
  collection: HomebrewCollection,
  liveReferencesOnly = false,
): InstalledHomebrewPack[] {
  return collection.origins.map((origin) => {
    const {
      originalDocument: _originalDocument,
      originalFilename: _originalFilename,
      ...live
    } = origin
    const original = objectDocument(origin)
    if (!Object.keys(original).length || hasUnsafeJsonNumber(origin.document)) return live
    const document = { ...original }
    const referenceOwner = collection.bundles.some(
      (bundle) =>
        (!liveReferencesOnly || !bundle.archived) && bundle.referenceOriginIds.includes(origin.id),
    )
    if (!referenceOwner) {
      const managed = new Set<string>(homebrewPackFamilies.map(([family]) => family))
      for (const key of Object.keys(document)) {
        if (key.startsWith('_') || key === '$schema' || managed.has(key)) continue
        if (
          (key === 'classFeature' || key === 'subclassFeature') &&
          collection.entries.some(
            (entry) =>
              entry.originId === origin.id &&
              entry.family === (key === 'classFeature' ? 'class' : 'subclass'),
          )
        )
          continue
        delete document[key]
      }
    }
    const selection = origin.selection
      ? { ...origin.selection }
      : collection.entries.some((entry) => entry.originId === origin.id && !entry.approved)
        ? ({ spell: [], item: [] } as import('@/types/homebrew').HomebrewSelection)
        : undefined
    for (const [family] of homebrewPackFamilies) {
      const current = collection.entries.filter(
        (entry) => entry.originId === origin.id && entry.family === family,
      )
      if (current.length) document[family] = current.map(({ row }) => row)
      else if (Array.isArray(original[family]) && original[family].length) delete document[family]
      if (selection && (family in selection || current.some(({ approved }) => approved)))
        selection[family] = current.flatMap(({ approved }, index) => (approved ? [index] : []))
    }
    // Original companion rows remain provenance. A deleted owner's features are never projected.
    for (const entry of collection.deletedEntries.filter(
      ({ originId }) => originId === origin.id,
    )) {
      if (entry.family !== 'class' && entry.family !== 'subclass') continue
      const featureKey = entry.family === 'class' ? 'classFeature' : 'subclassFeature'
      const owned = entryFeatures(original, entry)
      if (!owned) continue
      const removed = new Set(owned.map(({ row }) => JSON.stringify(row)))
      if (Array.isArray(document[featureKey])) {
        const retained = (document[featureKey] as unknown[]).filter(
          (row) => !removed.has(JSON.stringify(row)),
        )
        if (retained.length) document[featureKey] = retained
        else delete document[featureKey]
      }
    }
    for (const entry of collection.entries.filter(({ originId }) => originId === origin.id)) {
      if (!entry.features?.length || (entry.family !== 'class' && entry.family !== 'subclass'))
        continue
      const key = entry.family === 'class' ? 'classFeature' : 'subclassFeature'
      const retained = Array.isArray(document[key]) ? [...(document[key] as unknown[])] : []
      for (const row of entry.features)
        if (!retained.some((value) => equal(value, row))) retained.push(row)
      document[key] = retained
    }
    const unavailable = collection.deletedEntries
      .filter(({ originId }) => originId === origin.id)
      .flatMap((entry) => {
        const row = asObject(entry.row)
        const source = row.source ?? asObject(row.inherits).source
        return typeof row.name === 'string' && typeof source === 'string' && entry.recovery
          ? [
              {
                family: entry.family,
                name: row.name,
                source,
                receipt: entry.recovery,
                ...(entry.generatedNames && { names: entry.generatedNames }),
              },
            ]
          : []
      })
    return {
      ...live,
      ...(unavailable.length && { unavailable: { entries: unavailable } }),
      document: equal(original, document) ? origin.document : JSON.stringify(document),
      ...(selection && { selection }),
    }
  })
}

export function materializeCollection(collection: HomebrewCollection): HomebrewCollection {
  return { ...collection, packs: projectHomebrewEntries(collection) }
}

/** Reference ownership is only unmanaged rows; typed entries and their features own themselves. */
export function homebrewReferenceRows(collection: HomebrewCollection, pack: InstalledHomebrewPack) {
  const output: Record<string, unknown[]> = {}
  const original = objectDocument(pack)
  const uneditable = hasUnsafeJsonNumber(pack.document)
  for (const [key, value] of Object.entries(original)) {
    if (
      key.startsWith('_') ||
      key === '$schema' ||
      (homebrewPackFamilies.some(([family]) => family === key) &&
        (!uneditable ||
          collection.entries.some(
            (entry) => entry.originId === pack.id && entry.family === key,
          ))) ||
      !Array.isArray(value)
    )
      continue
    const owned =
      key === 'classFeature' || key === 'subclassFeature'
        ? collection.entries
            .filter(
              (entry) =>
                entry.originId === pack.id &&
                entry.family === (key === 'classFeature' ? 'class' : 'subclass'),
            )
            .flatMap((entry) => {
              // Resolve ownership against this document, including prospective import edits.
              // A prior feature body is not the identity of its updated declaration.
              const matches = rows(original, entry.family).filter(
                (row) =>
                  entryIdentity(entry.family, row) === entryIdentity(entry.family, entry.row),
              )
              if (matches.length !== 1) return []
              return (
                entryFeatures(original, { ...entry, row: matches[0], features: undefined })?.map(
                  ({ row }) => JSON.stringify(row),
                ) ?? []
              )
            })
        : []
    const referenceRows = value.filter((row) => !owned.includes(JSON.stringify(row)))
    if (referenceRows.length) output[key] = referenceRows
  }
  return output
}

/** Permanently remove deleted bodies and ownerless origins; retain only missing-content metadata. */
export function finalizeHomebrewCollection(library: HomebrewLibrary): HomebrewCollection {
  const collection = homebrewCollection(library)
  const projected = projectHomebrewEntries(collection)
  const referenceIds = new Set(
    projected
      .filter((pack) => Object.keys(homebrewReferenceRows(collection, pack)).length)
      .map(({ id }) => id),
  )
  const origins = collection.origins.flatMap((origin) => {
    const current = collection.entries.some(({ originId }) => originId === origin.id)
    const referenced =
      referenceIds.has(origin.id) &&
      collection.bundles.some((bundle) => bundle.referenceOriginIds.includes(origin.id))
    if (current || referenced) {
      return [
        {
          ...origin,
          ...(collection.deletedEntries.some(({ originId }) => originId === origin.id) && {
            originalDocument: undefined,
          }),
          document: projected.find(({ id }) => id === origin.id)?.document ?? origin.document,
        },
      ]
    }
    return []
  })
  const retired = new Map(
    (collection.retiredSources ?? []).map((source) => [source.id.toUpperCase(), source]),
  )
  for (const origin of collection.origins) {
    if (origins.some(({ id }) => id === origin.id)) continue
    const edition = asObject(objectDocument(origin)._meta).edition
    for (const source of origin.sources)
      retired.set(source.id.toUpperCase(), {
        ...source,
        ...((edition === 'classic' || edition === 'one') && { edition }),
      })
  }
  const missingEntries = [
    ...(collection.retiredEntries ?? []),
    ...collection.deletedEntries.flatMap((entry) => {
      const row = asObject(entry.row)
      const source = row.source ?? asObject(row.inherits).source
      return typeof row.name === 'string' && typeof source === 'string' && entry.recovery
        ? [
            {
              family: entry.family,
              name: row.name,
              source,
              receipt: entry.recovery,
              ...(entry.generatedNames && { names: entry.generatedNames }),
            },
          ]
        : []
    }),
  ].filter(
    (missing) =>
      !collection.entries.some((entry) => {
        const row = asObject(entry.row)
        return (
          entry.family === missing.family &&
          normalizeOwnerIdentity(String(row.name)) === normalizeOwnerIdentity(missing.name) &&
          normalizeOwnerIdentity(String(row.source ?? asObject(row.inherits).source)) ===
            normalizeOwnerIdentity(missing.source)
        )
      }),
  )
  const retiredEntries = [
    ...new Map(
      missingEntries.map((entry) => [
        JSON.stringify([
          entry.family,
          entry.name,
          entry.source,
          entry.receipt.digest,
          entry.receipt.sources,
        ]),
        entry,
      ]),
    ).values(),
  ]
  const retiredSources = [...retired.values()]
  if (!isHomebrewDocumentWithinLimit(JSON.stringify({ retiredSources, retiredEntries })))
    throw new Error(
      'Homebrew provenance is full. Your library was kept; export a backup before adding more content.',
    )
  const retained = new Set(origins.map(({ id }) => id))
  const result = materializeCollection({
    ...collection,
    deletedEntries: [],
    retiredEntries,
    retiredSources,
    origins,
    bundles: collection.bundles.map((bundle) => ({
      ...bundle,
      referenceOriginIds: bundle.referenceOriginIds.filter(
        (id) => retained.has(id) && referenceIds.has(id),
      ),
    })),
  })
  return result
}

/** Character projection excludes noncanonical references without a live content-pack owner. */
export function homebrewCharacterPacks(library: HomebrewLibrary) {
  const collection = finalizeHomebrewCollection(library)
  return projectHomebrewEntries(collection, true)
}

/** Reconcile an approved source transaction while retaining immutable entry IDs and memberships. */
export function reconcileHomebrewEntries(
  library: HomebrewLibrary,
  packs: InstalledHomebrewPack[],
  preferred?: {
    originId: string
    family: HomebrewEntryFamily
    index: number
    id: string
    bundleIds?: string[]
  },
) {
  const prior = homebrewCollection(library)
  const entries: HomebrewLibraryEntry[] = []
  const origins = packs.map((pack) => {
    const before = prior.packs.find(({ id }) => id === pack.id)
    const origin = prior.origins.find(({ id }) => id === pack.id)
    if (before && before.document === pack.document && equal(before.selection, pack.selection)) {
      entries.push(...prior.entries.filter(({ originId }) => originId === pack.id))
      return {
        ...(origin ?? pack),
        ...(pack.installed === false ? { installed: false as const } : { installed: undefined }),
        ...(pack.displayName ? { displayName: pack.displayName } : {}),
      }
    }
    const document = objectDocument(pack)
    if (hasUnsafeJsonNumber(pack.document)) {
      if (preferred?.originId === pack.id)
        throw new Error(
          'This source contains numbers that cannot be edited without changing the original JSON.',
        )
      return {
        ...pack,
        originalDocument: origin?.originalDocument ?? origin?.document ?? pack.document,
        originalFilename: origin?.originalFilename ?? origin?.filename ?? pack.filename,
      }
    }
    const previous = prior.entries.filter(({ originId }) => originId === pack.id)
    const previousByIdentity = new Map<string, HomebrewLibraryEntry[]>()
    for (const entry of previous) {
      const identity = entryIdentity(entry.family, entry.row)
      const matches = previousByIdentity.get(identity) ?? []
      matches.push(entry)
      previousByIdentity.set(identity, matches)
    }
    const used = new Set<string>()
    for (const [family] of homebrewPackFamilies)
      rows(document, family).forEach((row, index) => {
        const matches = (previousByIdentity.get(entryIdentity(family, row)) ?? []).filter(
          (entry) => !used.has(entry.id),
        )
        const same =
          matches.find((entry) => equal(entry.row, row)) ??
          (matches.length === 1 ? matches[0] : undefined)
        const requested =
          preferred?.originId === pack.id &&
          preferred.family === family &&
          preferred.index === index
            ? preferred.id
            : undefined
        if (requested && same && requested !== same.id)
          throw new Error('This entry identity belongs to another entry.')
        const id = requested ?? same?.id ?? crypto.randomUUID()
        used.add(id)
        entries.push({
          id,
          originId: pack.id,
          family,
          row,
          ...((family === 'class' || family === 'subclass') && {
            features: (family === 'class'
              ? classDraftFeatures(document, asObject(row))
              : directSubclassDraftFeatures(document, asObject(row))
            )?.map(({ row }) => row),
          }),
          approved: !pack.selection || !!pack.selection[family]?.includes(index),
        })
      })
    const { unavailable: _unavailable, ...provenance } = pack
    return {
      ...provenance,
      originalDocument: origin?.originalDocument ?? origin?.document ?? pack.document,
      originalFilename: origin?.originalFilename ?? origin?.filename ?? pack.filename,
    }
  })
  if (new Set(entries.map(({ id }) => id)).size !== entries.length)
    throw new Error('The entry identity is already in use.')
  const currentIds = new Set(entries.map(({ id }) => id))
  let bundles = prior.bundles.map((bundle) => ({
    ...bundle,
    entryIds: bundle.entryIds.filter((id) => currentIds.has(id)),
    referenceOriginIds: bundle.referenceOriginIds.filter((id) =>
      origins.some((origin) => origin.id === id),
    ),
  }))
  if (preferred?.bundleIds) {
    const entry = entries.find(({ id }) => id === preferred.id)
    if (!entry) throw new Error('The saved entry could not be found.')
    bundles = bundles.map((bundle) =>
      preferred.bundleIds?.includes(bundle.id)
        ? { ...bundle, entryIds: [...new Set([...bundle.entryIds, entry.id])] }
        : bundle,
    )
  }
  return materializeCollection({
    ...prior,
    entries,
    origins,
    bundles,
    deletedEntries: [],
  })
}

export type HomebrewCollectionChange =
  | { kind: 'source-credits'; id: string; credits: HomebrewSourceCredits }
  | { kind: 'create-bundle'; bundle: HomebrewBundle }
  | { kind: 'edit-bundle'; id: string; name: string; description: string; entryIds?: string[] }
  | { kind: 'delete-bundle'; id: string; deleteEntries?: boolean }
  | { kind: 'duplicate-bundle'; id: string }
  | { kind: 'members'; id: string; entryIds: string[]; remove?: boolean }
  | { kind: 'delete-entry'; id: string }
  | { kind: 'restore-bundle'; id: string }
  | { kind: 'restore-archived-entry'; id: string }

function removeHomebrewEntries(
  current: HomebrewCollection,
  ids: readonly string[],
  catalog?: Pick<GameData, 'items'>,
) {
  const selected = new Set(ids)
  const removed = ids.map((id) => {
    const entry = current.entries.find((entry) => entry.id === id)
    if (!entry) throw new Error('This entry is no longer in your library.')
    return entry
  })
  const dependenciesOf = createHomebrewDependencyResolver(current)
  const dependants = current.entries.filter(
    (entry) => !selected.has(entry.id) && dependenciesOf(entry).some((id) => selected.has(id)),
  )
  if (dependants.length)
    throw new Error(
      `Remove or edit dependent entries first: ${dependants.map(({ row }) => String(asObject(row).name)).join(', ')}.`,
    )
  const digests = new Map<string, string>()
  const deleted = removed.map((entry) => {
    const pack = current.packs.find(({ id }) => id === entry.originId)
    if (!pack) throw new Error('The original source is unavailable.')
    let digest = digests.get(pack.id)
    if (!digest) {
      digest = bytesToHex(sha256(utf8ToBytes(pack.document)))
      digests.set(pack.id, digest)
    }
    const owner = asObject(entry.row)
    const source = owner.source ?? asObject(owner.inherits).source
    const generatedNames =
      entry.family === 'magicvariant'
        ? catalog?.items
            .filter(
              (item) =>
                normalizeOwnerIdentity(item.magicVariantGenerated?.template.name) ===
                  normalizeOwnerIdentity(typeof owner.name === 'string' ? owner.name : undefined) &&
                normalizeOwnerIdentity(item.magicVariantGenerated?.template.source) ===
                  normalizeOwnerIdentity(typeof source === 'string' ? source : undefined),
            )
            .map(({ name }) => name)
        : undefined
    return {
      ...entry,
      ...(generatedNames?.length && { generatedNames }),
      recovery: {
        digest,
        sources: pack.sources.map(({ id, version }) => ({ id, version })),
      },
    }
  })
  return {
    entries: current.entries.filter(({ id }) => !selected.has(id)),
    bundles: current.bundles.map((bundle) => ({
      ...bundle,
      entryIds: bundle.entryIds.filter((id) => !selected.has(id)),
    })),
    deletedEntries: [...current.deletedEntries, ...deleted],
  }
}

export function applyHomebrewCollectionChange(
  library: HomebrewLibrary,
  change: HomebrewCollectionChange,
  catalog?: Pick<GameData, 'items'>,
): HomebrewCollection {
  const current = homebrewCollection(library)
  let entries = current.entries
  let bundles = current.bundles
  let deletedEntries = current.deletedEntries
  let origins = current.origins
  if (change.kind === 'restore-bundle' || change.kind === 'restore-archived-entry') {
    const bundle =
      change.kind === 'restore-bundle' ? bundles.find(({ id }) => id === change.id) : undefined
    const selected =
      change.kind === 'restore-archived-entry'
        ? entries.filter(({ id }) => id === change.id)
        : entries.filter(({ id }) => bundle?.entryIds.includes(id))
    if (!bundle && !selected.length) throw new Error('This content is no longer in your library.')
    const originIds = new Set([
      ...selected.map(({ originId }) => originId),
      ...(bundle?.referenceOriginIds ?? []),
    ])
    const activeSources = new Set<string>()
    origins = origins.map((origin) => {
      if (!originIds.has(origin.id) || origin.installed !== false) return origin
      const { installed: _installed, ...restored } = origin
      return restored
    })
    for (const origin of origins) {
      if (origin.installed === false) continue
      for (const source of origin.sources) {
        const key = source.id.toUpperCase()
        if (activeSources.has(key))
          throw new Error(
            `Another version of ${source.name} is already in your library. Export or remove the conflicting version before restoring this content.`,
          )
        activeSources.add(key)
      }
    }
    if (bundle)
      bundles = bundles.map((item) => {
        if (item.id !== bundle.id) return item
        const { archived: _archived, ...restored } = item
        return restored
      })
  } else if (change.kind === 'source-credits') {
    const entry = entries.find(({ id }) => id === change.id)
    const origin = entry && origins.find(({ id }) => id === entry.originId)
    if (!entry || !origin || origin.installed === false)
      throw new Error('This entry is no longer available for editing.')
    if (hasUnsafeJsonNumber(origin.document))
      throw new Error('This source contains numbers that cannot be edited safely.')
    const credits = homebrewSourceCreditSchema.parse(change.credits)
    origins = origins.map((value) =>
      value.id === origin.id
        ? {
            ...value,
            document: JSON.stringify(
              withHomebrewSourceCredits(objectDocument(origin), asObject(entry.row), credits),
            ),
          }
        : value,
    )
  } else if (change.kind === 'create-bundle') {
    if (bundles.some(({ id }) => id === change.bundle.id))
      throw new Error('This bundle already exists.')
    bundles = [...bundles, change.bundle]
  } else if (change.kind === 'delete-entry') {
    ;({ entries, bundles, deletedEntries } = removeHomebrewEntries(current, [change.id], catalog))
  } else {
    const bundle = bundles.find(({ id }) => id === change.id)
    if (!bundle) throw new Error('This bundle is no longer in your library.')
    if (change.kind === 'delete-bundle') {
      if (change.deleteEntries)
        ({ entries, bundles, deletedEntries } = removeHomebrewEntries(
          current,
          bundle.entryIds,
          catalog,
        ))
      bundles = bundles.filter(({ id }) => id !== change.id)
    } else if (change.kind === 'duplicate-bundle')
      bundles = [
        ...bundles,
        { ...bundle, id: crypto.randomUUID(), name: `${bundle.name.slice(0, 121)} (copy)` },
      ]
    else if (change.kind === 'edit-bundle') {
      if (
        change.entryIds?.some(
          (id) => !entries.some((entry) => entry.id === id && isNamedHomebrewEntry(entry)),
        )
      )
        throw new Error('An entry is no longer available. Review the bundle again.')
      bundles = bundles.map((item) =>
        item.id === bundle.id
          ? {
              ...item,
              name: change.name.trim(),
              description: change.description.trim(),
              ...(change.entryIds && { entryIds: [...new Set(change.entryIds)] }),
            }
          : item,
      )
    } else if (change.kind === 'members') {
      for (const id of change.entryIds)
        if (!entries.some((entry) => entry.id === id && isNamedHomebrewEntry(entry)))
          throw new Error('One of these entries is no longer available.')
      const selected = new Set(change.entryIds)
      const entryIds = change.remove
        ? bundle.entryIds.filter((id) => !selected.has(id))
        : [...new Set([...bundle.entryIds, ...change.entryIds])]
      bundles = bundles.map((item) => (item.id === bundle.id ? { ...item, entryIds } : item))
    }
  }
  if (
    bundles.some(
      ({ name, description }) => !name.trim() || name.length > 128 || description.length > 1000,
    )
  )
    throw new Error(
      'Use a bundle name of 1–128 characters and a description of up to 1000 characters.',
    )
  return finalizeHomebrewCollection({ ...current, origins, entries, bundles, deletedEntries })
}

interface EntryReference {
  family: HomebrewEntryFamily
  name: string
  source: string
  className?: string
  classSource?: string
  shortName?: string
  raceName?: string
  raceSource?: string
}
const referenceFamilies: Record<string, HomebrewEntryFamily> = {
  psionic: 'psionic',
  psionics: 'psionic',
  monster: 'monster',
  creature: 'monster',
  bestiary: 'monster',
  spell: 'spell',
  spells: 'spell',
  additionalspells: 'spell',
  feat: 'feat',
  feats: 'feat',
  item: 'item',
  items: 'item',
  startingequipment: 'item',
  default: 'item',
  defaultdata: 'item',
  race: 'race',
  subrace: 'subrace',
  background: 'background',
  class: 'class',
  subclass: 'subclass',
  optionalfeature: 'optionalfeature',
  optionalfeatures: 'optionalfeature',
  magicvariant: 'magicvariant',
}
function entryReferences(value: unknown, context: HomebrewEntryFamily, output: EntryReference[]) {
  if (typeof value === 'string') {
    const tags = [...value.matchAll(/\{@([a-z]+) ([^}]+)}/gi)]
    for (const match of tags) {
      const family = referenceFamilies[match[1].toLowerCase()]
      const [name, source] = match[2].split('|')
      if (family && name && source) output.push({ family, name, source })
    }
    if (!tags.length) {
      const parts = value.split('|')
      const [name, source] = parts
      if (parts.length <= 3 && name && source && !name.includes(' ' + '{'))
        output.push({ family: context, name, source })
    }
    return
  }
  if (Array.isArray(value)) {
    for (const child of value) entryReferences(child, context, output)
    return
  }
  if (!value || typeof value !== 'object') return
  const row = asObject(value)
  const family =
    typeof row.kind === 'string' ? (referenceFamilies[row.kind.toLowerCase()] ?? context) : context
  if (typeof row.name === 'string' && typeof row.source === 'string')
    output.push({
      family,
      name: row.name,
      source: row.source,
      ...Object.fromEntries(
        ['className', 'classSource', 'shortName', 'raceName', 'raceSource'].flatMap((key) =>
          typeof row[key] === 'string' ? [[key, row[key]]] : [],
        ),
      ),
    })
  const parent = asObject(row.class)
  const subclass = asObject(row.subclass)
  const scopedSubclass =
    typeof parent.name === 'string' &&
    typeof parent.source === 'string' &&
    typeof subclass.name === 'string' &&
    typeof subclass.source === 'string'
  if (scopedSubclass)
    output.push({
      family: 'subclass',
      name: subclass.name as string,
      source: subclass.source as string,
      className: parent.name as string,
      classSource: parent.source as string,
      ...(typeof subclass.shortName === 'string' && { shortName: subclass.shortName }),
    })
  for (const [key, child] of Object.entries(row)) {
    if (scopedSubclass && key === 'subclass') continue
    const next =
      referenceFamilies[key.toLowerCase()] ??
      (key === 'requires' && context === 'magicvariant' ? 'item' : family)
    entryReferences(key, next, output)
    entryReferences(child, next, output)
  }
}

/** Current admitted choice grammars contain dependencies without literal source-qualified UIDs. */
function semanticReferences(
  entry: HomebrewLibraryEntry,
  local: readonly HomebrewLibraryEntry[],
  output: EntryReference[],
) {
  const owner = asObject(entry.row)
  if (typeof owner.source !== 'string') return
  const source = normalizeOwnerIdentity(owner.source)
  const candidates = (family: HomebrewEntryFamily) =>
    local.filter(
      (other) =>
        other.family === family &&
        normalizeOwnerIdentity(asObject(other.row).source as string | undefined) === source,
    )
  const spellReference = (reference: string) => {
    const { name, source } = parseSpellReference(reference)
    if (name && source) output.push({ family: 'spell', name, source })
  }
  if (
    (entry.family === 'race' || entry.family === 'subrace') &&
    Array.isArray(owner.additionalSpells)
  ) {
    try {
      const blocks = parseRaceSpellBlocks(owner.additionalSpells as RaceAdditionalSpells[], true)
      for (const block of blocks) {
        for (const grant of block.grants) spellReference(grant.spellName)
        for (const choice of block.choices) {
          for (const reference of choice.pool ?? []) spellReference(reference)
          if (!choice.filter) continue
          const filter = choice.filter
          for (const other of candidates('spell')) {
            const spell = other.row as Spell5e
            if (
              spell.level === filter.level &&
              (!filter.classes.length ||
                filter.classes.some((name) => isSpellOnClassList(spell, name)))
            )
              output.push({ family: 'spell', name: spell.name, source: spell.source })
          }
        }
      }
    } catch {
      // Reference-only originals retain the generic exact references and their untouched JSON.
    }
  }
  if (entry.family === 'background' && Array.isArray(owner.feats)) {
    for (const grant of parseFeatGrantBlocks(owner.feats)) {
      if (
        grant.type !== 'chooseFromCategory' ||
        grant.count !== 1 ||
        grant.categories.length !== 1 ||
        grant.categories[0] !== 'O'
      )
        continue
      for (const other of candidates('feat')) {
        const feat = asObject(other.row)
        if (feat.category === 'O')
          output.push({ family: 'feat', name: feat.name as string, source: feat.source as string })
      }
    }
  }
}

/** Resolve dependencies against one immutable library snapshot; parse each legacy feature origin once. */
export function createHomebrewDependencyResolver(library: HomebrewLibrary) {
  const current = homebrewCollection(library)
  const origins = new Map(current.packs.map((pack) => [pack.id, pack]))
  const documents = new Map<string, Record<string, unknown>>()
  const printingKey = (family: HomebrewEntryFamily, name: string, source: string) =>
    JSON.stringify([family, normalizeOwnerIdentity(name), normalizeOwnerIdentity(source)])
  const providers = new Map<string, HomebrewLibraryEntry[]>()
  const approvedByOrigin = new Map<string, HomebrewLibraryEntry[]>()
  for (const entry of current.entries) {
    const row = asObject(entry.row)
    const source = row.source ?? asObject(row.inherits).source
    if (!isNamedHomebrewEntry(entry) || typeof row.name !== 'string' || typeof source !== 'string')
      continue
    const key = printingKey(entry.family, row.name, source)
    const matches = providers.get(key) ?? []
    matches.push(entry)
    providers.set(key, matches)
    if (entry.approved) {
      const local = approvedByOrigin.get(entry.originId) ?? []
      local.push(entry)
      approvedByOrigin.set(entry.originId, local)
    }
  }
  const order = new Map(current.entries.map(({ id }, index) => [id, index]))
  const resolved = new Map<string, string[]>()
  return (entry: HomebrewLibraryEntry): string[] => {
    const cached = resolved.get(entry.id)
    if (cached) return cached
    const origin = origins.get(entry.originId)
    const references: EntryReference[] = []
    const referenceDocument = { ...asObject(entry.row) }
    delete referenceDocument.name
    delete referenceDocument.source
    entryReferences(referenceDocument, entry.family, references)
    semanticReferences(entry, approvedByOrigin.get(entry.originId) ?? [], references)
    let document: Record<string, unknown> = {}
    if (!entry.features && (entry.family === 'class' || entry.family === 'subclass') && origin) {
      document = documents.get(origin.id) ?? objectDocument(origin)
      documents.set(origin.id, document)
    }
    for (const feature of entryFeatures(document, entry) ?? [])
      entryReferences(asObject(feature.row).entries, entry.family, references)
    const owner = asObject(entry.row)
    if (typeof owner.className === 'string' && typeof owner.classSource === 'string')
      references.push({ family: 'class', name: owner.className, source: owner.classSource })
    if (typeof owner.raceName === 'string' && typeof owner.raceSource === 'string')
      references.push({ family: 'race', name: owner.raceName, source: owner.raceSource })
    const dependencies = new Set<string>()
    for (const reference of references) {
      for (const other of providers.get(
        printingKey(reference.family, reference.name, reference.source),
      ) ?? []) {
        if (other.id === entry.id) continue
        const provider = origins.get(other.originId)
        if (!provider || (provider.installed === false && provider.id !== entry.originId)) continue
        if (
          origin?.sources.some(
            ({ id }) => normalizeOwnerIdentity(id) === normalizeOwnerIdentity(reference.source),
          ) &&
          other.originId !== origin.id
        )
          continue
        const row = asObject(other.row)
        if (
          (['className', 'classSource', 'shortName', 'raceName', 'raceSource'] as const).every(
            (key) =>
              reference[key] === undefined ||
              normalizeOwnerIdentity(reference[key]) ===
                normalizeOwnerIdentity(typeof row[key] === 'string' ? row[key] : undefined),
          )
        )
          dependencies.add(other.id)
      }
    }
    // Preserve library ordering independently of reference order and retain duplicate providers.
    const result = [...dependencies].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    resolved.set(entry.id, result)
    return result
  }
}
