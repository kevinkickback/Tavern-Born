import type { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { asObject } from '@/lib/5etools/parsers/shared'
import { homebrewPackFamilies } from '@/lib/homebrewPackPresentation'
import type { GameData } from '@/types/5etools'
import {
  type HomebrewLibrary,
  type HomebrewSelection,
  type InstalledHomebrewPack,
  MAX_HOMEBREW_PACK_BYTES,
} from '@/types/homebrew'
import {
  entryFeatures,
  entryIdentity,
  finalizeHomebrewCollection,
  homebrewReferenceRows,
} from './collectionModel'
import { hasUnsafeJsonNumber } from './jsonNumbers'

interface HomebrewImportDocument {
  document: string
  filename: string
  replacingId?: string
  approved?: HomebrewSelection
  identities: string[]
}
export interface HomebrewImportPlan {
  documents: HomebrewImportDocument[]
  bundle?: { id?: string; name: string; description: string }
  added: number
  updated: number
  skipped: number
  bundleIdentities?: string[]
  bundleReferenceSources?: string[][]
}

function referenceIdentity(key: string, value: unknown) {
  const row = asObject(value)
  if (typeof row.id === 'string') return JSON.stringify([key, 'id', row.id])
  if (typeof row.name === 'string')
    return JSON.stringify([
      key,
      ...[
        'name',
        'source',
        'className',
        'classSource',
        'subclassShortName',
        'subclassSource',
        'level',
      ].map((field) =>
        typeof row[field] === 'string' ? String(row[field]).trim().toLowerCase() : row[field],
      ),
    ])
  return JSON.stringify(value)
}

/** Identity-based merge. A filename never identifies content or authorizes replacement. */
export function planHomebrewImport(
  text: string,
  filename: string,
  library: HomebrewLibrary,
  updateExisting: boolean,
): HomebrewImportPlan {
  const input = asObject(JSON.parse(text))
  const inline = asObject(input._tavernBorn)
  const wrapped = '_tavernBornBundle' in input
  if (wrapped && hasUnsafeJsonNumber(text))
    throw new Error(
      'This content pack contains numeric values that cannot be preserved. Import the original source documents separately to keep their exact values.',
    )
  const hasBundle = wrapped || 'bundle' in inline
  const envelope = asObject(wrapped ? input._tavernBornBundle : inline.bundle)
  if (
    hasBundle &&
    ((envelope.version !== 1 && envelope.version !== 2) ||
      (envelope.version === 2 &&
        (typeof envelope.id !== 'string' ||
          !envelope.id.trim() ||
          envelope.id.length > 512 ||
          !Array.isArray(envelope.entries))) ||
      typeof envelope.name !== 'string' ||
      !envelope.name.trim() ||
      envelope.name.length > 128 ||
      typeof envelope.description !== 'string' ||
      envelope.description.length > 1000 ||
      (wrapped &&
        (!Array.isArray(input.documents) ||
          !input.documents.length ||
          input.documents.length > 16)))
  )
    throw new Error('This content pack file has an unsupported format.')
  const documents = wrapped ? (input.documents as unknown[]) : [input]
  const result: HomebrewImportPlan = {
    documents: [],
    added: 0,
    updated: 0,
    skipped: 0,
    ...(hasBundle
      ? {
          bundle: {
            name: envelope.name as string,
            description: envelope.description as string,
            ...(envelope.version === 2 && { id: String(envelope.id).trim() }),
          },
        }
      : {}),
  }
  const rootIdentities = hasBundle && envelope.entries
  if (
    rootIdentities &&
    (!Array.isArray(rootIdentities) ||
      rootIdentities.some((id) => typeof id !== 'string') ||
      rootIdentities.length > MAX_HOMEBREW_PACK_BYTES ||
      new Set(rootIdentities).size !== rootIdentities.length)
  )
    throw new Error('This content pack has invalid membership identities.')
  if (result.bundle?.id) {
    const collection = finalizeHomebrewCollection(library)
    const existing = collection.bundles.find(
      (bundle) => bundle.id.toUpperCase() === result.bundle?.id?.toUpperCase(),
    )
    if (existing) {
      const members = new Set(
        existing.entryIds.map((id) => {
          const entry = collection.entries.find((entry) => entry.id === id)
          if (!entry) throw new Error('A saved content pack has an unavailable member.')
          return entryIdentity(entry.family, entry.row)
        }),
      )
      if (
        !Array.isArray(rootIdentities) ||
        members.size !== rootIdentities.length ||
        rootIdentities.some((id) => !members.has(String(id)))
      )
        throw new Error(
          'This content pack ID already belongs to a different set of entries. Delete the existing pack, keeping its entries, before importing this version.',
        )
      result.bundle.id = existing.id
    }
  }
  if (hasBundle && envelope.version === 2) {
    const refs = envelope.referenceSources
    if (
      !Array.isArray(refs) ||
      refs.length > 16 ||
      refs.some(
        (group) =>
          !Array.isArray(group) ||
          !group.length ||
          group.length > 40 ||
          group.some((id) => typeof id !== 'string' || !id.trim() || id.length > 128),
      )
    )
      throw new Error('This content pack has invalid reference ownership.')
    const normalize = (groups: string[][]) =>
      groups.map((group) => JSON.stringify(group.map((id) => id.toUpperCase()).sort())).sort()
    const incomingRefs = normalize(refs)
    const documentRefs = normalize(
      documents.map((raw) => {
        const sources = asObject(asObject(raw)._meta).sources
        return Array.isArray(sources) ? sources.map((row) => String(asObject(row).json)) : []
      }),
    )
    if (
      new Set(incomingRefs).size !== incomingRefs.length ||
      incomingRefs.some((id) => !documentRefs.includes(id))
    )
      throw new Error('A reference document is missing from this content pack.')
    const collection = finalizeHomebrewCollection(library)
    const existing = collection.bundles.find(({ id }) => id === result.bundle?.id)
    if (existing) {
      const previous = normalize(
        existing.referenceOriginIds.map(
          (id) =>
            collection.origins.find((origin) => origin.id === id)?.sources.map(({ id }) => id) ??
            [],
        ),
      )
      if (JSON.stringify(previous) !== JSON.stringify(incomingRefs))
        throw new Error(
          'This content pack ID has different reference ownership. Delete the existing pack, keeping its entries, before importing this version.',
        )
    }
    result.bundleReferenceSources = refs.map((group: string[]) =>
      group.map((id) => id.toUpperCase()).sort(),
    )
  }
  const allIncoming: string[] = []
  const claimed = new Set<string>()
  for (const raw of documents) {
    const incoming = asObject(raw)
    const headers = asObject(incoming._meta).sources
    if (!Array.isArray(headers) || !headers.length)
      throw new Error('Each document needs its original source metadata.')
    const sources = headers.map((header) => asObject(header).json)
    if (sources.some((source) => typeof source !== 'string'))
      throw new Error('A document has an invalid source identity.')
    const ids = new Set((sources as string[]).map((source) => source.toLocaleLowerCase()))
    if ([...ids].some((id) => claimed.has(id)))
      throw new Error(
        'A content pack contains repeated source documents. Combine them before importing.',
      )
    for (const id of ids) claimed.add(id)
    const overlaps = library.packs.filter(
      (pack) =>
        pack.installed !== false && pack.sources.some(({ id }) => ids.has(id.toLocaleLowerCase())),
    )
    const replacing: InstalledHomebrewPack | undefined = overlaps[0]
    if (
      overlaps.length > 1 ||
      (replacing &&
        (replacing.sources.length !== ids.size ||
          replacing.sources.some(({ id }) => !ids.has(id.toLocaleLowerCase()))))
    )
      throw new Error(
        'These source IDs overlap several existing documents. Resolve the source conflict before importing.',
      )
    const identities = homebrewPackFamilies.flatMap(([family]) =>
      (Array.isArray(incoming[family]) ? (incoming[family] as unknown[]) : []).map((row) =>
        entryIdentity(family, row),
      ),
    )
    allIncoming.push(...identities)
    let approved: HomebrewSelection | undefined
    const replacementFeatures = new Map<string, unknown[]>()
    const incomingOwnedFeatures = new Map<string, Set<string>>()
    const removedFeatures = new Map<string, Set<string>>()
    let merged = incoming
    if (replacing) {
      if (hasUnsafeJsonNumber(text) || hasUnsafeJsonNumber(replacing.document))
        throw new Error(
          'Use Import in My homebrew for this source to preserve exact numeric values.',
        )
      const original = asObject(JSON.parse(replacing.document))
      if (
        (asObject(original._meta).edition ?? 'classic') !==
        (asObject(incoming._meta).edition ?? 'classic')
      )
        throw new Error(
          'This source uses a different rules edition. Import it with a distinct source ID.',
        )
      for (const key of ['dependencies', 'includes', 'internalCopies'])
        if (
          key in asObject(incoming._meta) &&
          JSON.stringify(asObject(incoming._meta)[key]) !==
            JSON.stringify(asObject(original._meta)[key])
        )
          throw new Error(
            'Source dependency metadata changed. Use Import in My homebrew to review the complete source.',
          )
      merged = {
        ...original,
        ...(updateExisting && {
          _meta: {
            ...asObject(original._meta),
            sources: headers,
            ...(asObject(incoming._meta).dateLastModified !== undefined && {
              dateLastModified: asObject(incoming._meta).dateLastModified,
            }),
          },
        }),
      }
      if (replacing.selection) approved = { ...replacing.selection }
      for (const [family] of homebrewPackFamilies) {
        const saved = Array.isArray(original[family]) ? [...(original[family] as unknown[])] : []
        for (const row of Array.isArray(incoming[family]) ? (incoming[family] as unknown[]) : []) {
          const matches = saved.flatMap((other, index) =>
            entryIdentity(family, row) === entryIdentity(family, other) ? [index] : [],
          )
          if (matches.length > 1)
            throw new Error(
              'An existing source has an ambiguous entry identity. Resolve it before importing.',
            )
          const featureOwner = family === 'class' || family === 'subclass'
          const owned = featureOwner
            ? entryFeatures(incoming, { id: '', originId: '', family, row, approved: true })
            : []
          if (featureOwner && owned) {
            const key = family === 'class' ? 'classFeature' : 'subclassFeature'
            incomingOwnedFeatures.set(
              key,
              new Set([
                ...(incomingOwnedFeatures.get(key) ?? []),
                ...owned.map(({ row }) => JSON.stringify(row)),
              ]),
            )
          }
          const priorOwned =
            featureOwner && matches.length
              ? entryFeatures(original, {
                  id: '',
                  originId: '',
                  family,
                  row: saved[matches[0]],
                  approved: true,
                })
              : []
          const featuresChanged =
            JSON.stringify(owned?.map(({ row }) => row)) !==
            JSON.stringify(priorOwned?.map(({ row }) => row))
          const accept =
            !matches.length ||
            (updateExisting &&
              (JSON.stringify(saved[matches[0]]) !== JSON.stringify(row) || featuresChanged))
          if (accept && featureOwner) {
            if (!owned || !priorOwned)
              throw new Error('An imported entry has unresolved owned features.')
            const key = family === 'class' ? 'classFeature' : 'subclassFeature'
            replacementFeatures.set(key, [
              ...(replacementFeatures.get(key) ?? []),
              ...owned.map(({ row }) => row),
            ])
            removedFeatures.set(
              key,
              new Set([
                ...(removedFeatures.get(key) ?? []),
                ...priorOwned.map(({ row }) => JSON.stringify(row)),
              ]),
            )
          }
          if (!matches.length) {
            saved.push(row)
            result.added++
            if (approved) approved[family] = [...(approved[family] ?? []), saved.length - 1]
          } else if (!accept) result.skipped++
          else {
            saved[matches[0]] = row
            result.updated++
            if (approved) approved[family] = [...new Set([...(approved[family] ?? []), matches[0]])]
          }
        }
        if (saved.length || family in original) merged[family] = saved
      }
      for (const key of ['classFeature', 'subclassFeature']) {
        const saved = (Array.isArray(original[key]) ? (original[key] as unknown[]) : []).filter(
          (row) => !removedFeatures.get(key)?.has(JSON.stringify(row)),
        )
        for (const row of replacementFeatures.get(key) ?? [])
          if (!saved.some((other) => JSON.stringify(other) === JSON.stringify(row))) saved.push(row)
        if (key in original || saved.length) merged[key] = saved
      }
      for (const [key, value] of Object.entries(incoming)) {
        if (
          key.startsWith('_') ||
          homebrewPackFamilies.some(([family]) => family === key) ||
          !Array.isArray(value)
        )
          continue
        const saved = Array.isArray(merged[key]) ? [...(merged[key] as unknown[])] : []
        for (const row of value.filter(
          (row) => !incomingOwnedFeatures.get(key)?.has(JSON.stringify(row)),
        )) {
          const identity = referenceIdentity(key, row)
          const matches = saved.flatMap((other, index) =>
            referenceIdentity(key, other) === identity ? [index] : [],
          )
          if (matches.length > 1)
            throw new Error(
              'An existing source has an ambiguous reference identity. Use Update from file to review the complete source.',
            )
          if (!matches.length) {
            saved.push(row)
            result.added++
          } else if (!updateExisting || JSON.stringify(saved[matches[0]]) === JSON.stringify(row))
            result.skipped++
          else {
            saved[matches[0]] = row
            result.updated++
          }
        }
        if (saved.length) merged[key] = saved
      }
    } else
      for (const [family] of homebrewPackFamilies)
        result.added += Array.isArray(incoming[family]) ? incoming[family].length : 0
    result.documents.push({
      document: !wrapped && !replacing ? text : JSON.stringify(merged),
      filename,
      identities,
      ...(approved && { approved }),
      ...(replacing && { replacingId: replacing.id }),
    })
  }
  if (
    !hasBundle &&
    (result.added + result.updated + result.skipped !== 1 ||
      Object.entries(input).some(
        ([key, rows]) =>
          !key.startsWith('_') &&
          key !== 'classFeature' &&
          key !== 'subclassFeature' &&
          !homebrewPackFamilies.some(([family]) => family === key) &&
          Array.isArray(rows) &&
          rows.length,
      ))
  ) {
    const sources = asObject(
      asObject(input._meta).sources && (asObject(input._meta).sources as unknown[])[0],
    )
    result.bundle = {
      name: String(sources.full ?? filename.replace(/\.json$/i, '')).slice(0, 128),
      description: String(
        asObject(input._tavernBorn).description ?? asObject(input._meta).description ?? '',
      ).slice(0, 1000),
    }
  }
  if (rootIdentities && (rootIdentities as string[]).some((id) => !allIncoming.includes(id)))
    throw new Error('This content pack refers to an entry missing from its documents.')
  // Re-importing the same ordinary file reuses its exact imported group, never a name match.
  if (!hasBundle && result.bundle) {
    const collection = finalizeHomebrewCollection(library)
    const roots = new Set(allIncoming)
    const replacing = new Set(
      result.documents.flatMap(({ replacingId, document }) => {
        const origin = collection.origins.find(({ id }) => id === replacingId)
        return origin &&
          Object.keys(homebrewReferenceRows(collection, { ...origin, document })).length
          ? [origin.id]
          : []
      }),
    )
    const existing = collection.bundles.find(
      (bundle) =>
        !bundle.archived &&
        bundle.referenceOriginIds.length === replacing.size &&
        bundle.referenceOriginIds.every((id) => replacing.has(id)) &&
        bundle.entryIds.length === roots.size &&
        bundle.entryIds.every((id) => {
          const entry = collection.entries.find((entry) => entry.id === id)
          return !!entry && roots.has(entryIdentity(entry.family, entry.row))
        }),
    )
    if (existing) result.bundle.id = existing.id
  }
  result.bundleIdentities = rootIdentities ? (rootIdentities as string[]) : allIncoming
  return result
}

type ImportParser = Pick<
  typeof import('@/lib/5etools/homebrewPack'),
  'prepareHomebrewPack' | 'projectInstalledHomebrew'
>
export function reviewImportPlan(
  plan: HomebrewImportPlan,
  library: HomebrewLibrary,
  basis: GameData,
  base: GameData,
  parser: ImportParser,
) {
  let data = basis
  let packs = [...library.packs]
  const results: Extract<ReturnType<typeof prepareHomebrewPack>, { ok: true }>[] = []
  const entries: {
    id?: string
    name: string
    source: string
    kind: string
    requiredSources?: string[]
  }[] = []
  const totals: Record<string, number> = { spells: 0, items: 0 }
  for (const [index, item] of plan.documents.entries()) {
    const prior = item.replacingId ? packs.find(({ id }) => id === item.replacingId) : undefined
    const result = parser.prepareHomebrewPack(
      item.document,
      prior ? base : data,
      packs,
      prior,
      true,
    )
    if (!result.ok) return result
    results.push(result)
    for (const [key, count] of Object.entries(result.counts))
      totals[key] = (totals[key] ?? 0) + (count ?? 0)
    entries.push(
      ...(result.counts.spells ? result.data.spells.slice(-result.counts.spells) : []).map(
        ({ name, source }) => ({ name, source, kind: 'Spell' }),
      ),
      ...(result.counts.items ? result.data.items.slice(-result.counts.items) : []).map(
        ({ name, source }) => ({ name, source, kind: 'Item' }),
      ),
      ...(result.partial?.additionalOptions ?? []),
      ...(result.partial?.references ?? []).map(({ id, name, source, category }) => ({
        id,
        name,
        source,
        kind: `${category} · Reference`,
      })),
    )
    const temporary = {
      id: prior?.id ?? `preview:${index}`,
      filename: item.filename,
      document: item.document,
      sources: result.metadata.sources.map(({ json, full, version }) => ({
        id: json,
        name: full,
        version,
      })),
      ...(result.partial && { selection: result.partial.selection }),
    }
    packs = prior
      ? packs.map((pack) => (pack.id === prior.id ? temporary : pack))
      : [...packs, temporary]
    data = parser.projectInstalledHomebrew(base, packs).data
  }
  const first = results[0]
  if (!first) throw new Error('Choose a file with homebrew content.')
  const partials = results.flatMap((result) => (result.partial ? [result.partial] : []))
  return {
    ok: true as const,
    metadata: { ...first.metadata, sources: results.flatMap(({ metadata }) => metadata.sources) },
    counts: { ...totals, spells: totals.spells, items: totals.items } as Extract<
      ReturnType<typeof prepareHomebrewPack>,
      { ok: true }
    >['counts'],
    entries,
    mixedEditions: results.some(({ metadata }) => metadata.edition !== first.metadata.edition),
    partial: partials.length
      ? {
          ...partials[0],
          references: partials.flatMap(({ references }) => references),
          skipped: partials.reduce((sum, { skipped }) => sum + skipped, 0),
          skippedBookChapters: partials.reduce(
            (sum, { skippedBookChapters }) => sum + skippedBookChapters,
            0,
          ),
          unresolved: partials.flatMap(({ unresolved }) => unresolved),
          additionalOptions: partials.flatMap(({ additionalOptions }) => additionalOptions ?? []),
        }
      : undefined,
  }
}
