import { asObject } from '@/lib/5etools/parsers/shared'
import { type HomebrewLibrary, isHomebrewDocumentWithinLimit } from '@/types/homebrew'
import {
  createHomebrewDependencyResolver,
  entryFeatures,
  entryIdentity,
  finalizeHomebrewCollection,
  homebrewReferenceRows,
} from './collectionModel'
import { hasUnsafeJsonNumber } from './jsonNumbers'

/** Saved entries plus their exact library dependencies; unfinished work is never exported. */
export function createHomebrewExport(
  library: HomebrewLibrary,
  entryIds: readonly string[],
  bundle?: { id: string; name: string; description: string; referenceOriginIds?: string[] },
) {
  const collection = finalizeHomebrewCollection(library)
  const dependenciesOf = createHomebrewDependencyResolver(collection)
  const selected = new Set<string>()
  const visit = (id: string) => {
    if (selected.has(id)) return
    const entry = collection.entries.find((entry) => entry.id === id)
    if (!entry)
      throw new Error('An entry is unavailable. Review the saved contents before exporting.')
    selected.add(id)
    for (const dependency of dependenciesOf(entry)) visit(dependency)
  }
  entryIds.forEach(visit)
  const documents = collection.packs.flatMap((pack) => {
    const members = collection.entries.filter(
      (entry) => entry.originId === pack.id && selected.has(entry.id),
    )
    if (
      (members.length || bundle?.referenceOriginIds?.includes(pack.id)) &&
      hasUnsafeJsonNumber(pack.document)
    )
      throw new Error(
        'Use Export original import to preserve exact numeric values in this content.',
      )
    const original = asObject(JSON.parse(pack.document))
    const document: Record<string, unknown> = { _meta: original._meta }
    if (bundle?.referenceOriginIds?.includes(pack.id)) {
      Object.assign(document, homebrewReferenceRows(collection, pack))
    }
    if (!members.length && Object.keys(document).length === 1) return []
    for (const entry of members) {
      document[entry.family] ??= []
      const rows = document[entry.family] as unknown[]
      rows.push(entry.row)
      if (entry.family === 'class' || entry.family === 'subclass') {
        const key = entry.family === 'class' ? 'classFeature' : 'subclassFeature'
        const owned = entryFeatures(original, entry)
        if (!owned) {
          if (!entry.approved && bundle?.referenceOriginIds?.includes(pack.id)) continue
          throw new Error(
            'This entry has unresolved feature dependencies. Export its original file from My homebrew to preserve all source content.',
          )
        }
        document[key] ??= []
        const features = document[key] as unknown[]
        for (const { row } of owned)
          if (!features.some((value) => JSON.stringify(value) === JSON.stringify(row)))
            features.push(row)
      }
    }
    return [document]
  })
  const sourceIds = new Set<string>()
  for (const document of documents) {
    const sources = asObject(document._meta).sources
    if (!Array.isArray(sources)) throw new Error('An exported source has no metadata.')
    for (const row of sources) {
      const id = String(asObject(row).json).trim().toLocaleLowerCase()
      if (sourceIds.has(id))
        throw new Error(
          'This bundle contains different versions of the same source. Choose one version before exporting.',
        )
      sourceIds.add(id)
    }
  }
  if (!documents.length)
    throw new Error('Add a saved entry or reference before exporting this content pack.')
  const metadata = {
    version: bundle ? 2 : 1,
    ...(bundle && {
      id: bundle.id,
      referenceSources: (
        collection.bundles.find(({ id }) => id === bundle.id)?.referenceOriginIds ??
        bundle.referenceOriginIds ??
        []
      )
        .filter((id) => {
          const pack = collection.packs.find((pack) => pack.id === id)
          return !!pack && Object.keys(homebrewReferenceRows(collection, pack)).length > 0
        })
        .flatMap((id) => {
          const origin = collection.origins.find((origin) => origin.id === id)
          return origin ? [origin.sources.map(({ id }) => id.toUpperCase()).sort()] : []
        }),
    }),
    name: bundle?.name ?? 'Homebrew entry',
    description: bundle?.description ?? '',
    entries: [...new Set(entryIds)].map((id) => {
      const entry = collection.entries.find((entry) => entry.id === id)
      if (!entry) throw new Error('An exported member is unavailable.')
      return entryIdentity(entry.family, entry.row)
    }),
  }
  const output =
    documents.length === 1
      ? bundle
        ? { ...documents[0], _tavernBorn: { bundle: metadata } }
        : documents[0]
      : { _tavernBornBundle: metadata, documents }
  if (!isHomebrewDocumentWithinLimit(JSON.stringify(output)))
    throw new Error(
      'This export exceeds the 5 MiB import limit. Export smaller content packs instead.',
    )
  return output
}
