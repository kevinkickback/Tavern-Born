import { computeGameDataFingerprintAsync } from '@/lib/5etools/catalogFingerprint'
import type { PackIssue } from '@/lib/5etools/homebrewPack'
import { settleOnAbort } from '@/lib/abortable'
import { catalogChangedSources } from '@/lib/character/catalogChangeImpact'
import {
  applyHomebrewCollectionChange,
  entryIdentity,
  finalizeHomebrewCollection,
  type HomebrewCollectionChange,
  homebrewCharacterPacks,
  homebrewReferenceRows,
  isNamedHomebrewEntry,
  reconcileHomebrewEntries,
} from '@/lib/homebrew/collectionModel'
import type { GameData } from '@/types/5etools'
import {
  type HomebrewEntryFamily,
  type HomebrewLibrary,
  homebrewPackName,
  type InstalledHomebrewPack,
  MAX_HOMEBREW_PACKS,
} from '@/types/homebrew'
export type HomebrewChange = (
  | { kind: 'install'; document: string; filename: string; allowMixed?: true }
  | { kind: 'replace'; id: string; document: string; filename: string; allowMixed?: true }
  | { kind: 'collection'; change: HomebrewCollectionChange }
  | { kind: 'revalidate-support' }
  | {
      kind: 'import'
      documents: {
        document: string
        filename: string
        replacingId?: string
        identities: string[]
        approved?: import('@/types/homebrew').HomebrewSelection
      }[]
      bundleIdentities?: string[]
      bundleReferenceSources?: string[][]
      bundle?: { id?: string; name: string; description: string }
    }
) & {
  expectedLibraryRevision?: string | null
  entry?: { family: HomebrewEntryFamily; index: number; id: string; bundleIds?: string[] }
}

/** Ordinary Homebrew changes reuse the already accepted qualified/playtest base. */
export async function projectHomebrewOnBase(
  base: GameData,
  library: HomebrewLibrary | null,
  stagePacks?: readonly InstalledHomebrewPack[],
  playtestError?: string,
) {
  if (!library?.packs.length && !library?.retiredSources?.length && !stagePacks?.length)
    return {
      base,
      playtestError,
      data: base,
      blocked: {} as Record<string, PackIssue[]>,
      sourceCollisions: [],
      applied: new Set<string>(),
    }
  const { projectInstalledHomebrew } = await import('@/lib/5etools/homebrewPack')
  const projection = projectInstalledHomebrew(
    base,
    stagePacks ?? (library ? homebrewCharacterPacks(library) : []),
  )
  const { projectHomebrewBundles } = await import('@/lib/homebrew/bundleActivation')
  return {
    base,
    playtestError,
    ...projection,
    data:
      stagePacks || !library
        ? projection.data
        : projectHomebrewBundles(projection.data, library, projection.applied),
  }
}

export async function reviewHomebrewSupport(
  library: HomebrewLibrary,
  base: GameData,
  basis?: string,
  signal?: AbortSignal,
) {
  const { reviewStoredHomebrewOptions } = await import('@/lib/5etools/homebrewPack')
  const canonical = finalizeHomebrewCollection(library)
  const pendingOrigins = new Set(
    canonical.entries.filter(({ approved }) => !approved).map(({ originId }) => originId),
  )
  const reviewed = [...canonical.packs]
  for (let index = 0; index < reviewed.length; index++) {
    const pack = reviewed[index]
    if (pendingOrigins.has(pack.id))
      reviewed[index] = { ...pack, selection: reviewStoredHomebrewOptions(pack, base, reviewed) }
  }
  const {
    spellValidation: _legacy,
    pendingCollectionMigration: _migration,
    pendingDeletionCleanup: _cleanup,
    ...reconciled
  } = reconcileHomebrewEntries(canonical, reviewed)
  return {
    ...reconciled,
    supportValidation: {
      version: 15 as const,
      basis:
        basis ??
        (await (signal
          ? settleOnAbort(computeGameDataFingerprintAsync(base), signal)
          : computeGameDataFingerprintAsync(base))),
    },
  }
}

export interface HomebrewPreparationInput {
  homebrewLibrary: HomebrewLibrary
  change: HomebrewChange
  playtestError?: string
  homebrewBlocked: Record<string, PackIssue[]>
  baseFingerprint?: string
  effectiveFingerprint?: string
}
/** Pure preparation; the caller still owns guarded, atomic persistence and publication. */
export async function prepareHomebrewChange(
  homebrewBase: GameData,
  basis: GameData,
  input: HomebrewPreparationInput,
  signal: AbortSignal,
) {
  const { homebrewLibrary, change, playtestError, homebrewBlocked, baseFingerprint } = input
  const project = (
    library: HomebrewLibrary | null,
    stagePacks?: readonly InstalledHomebrewPack[],
  ) => projectHomebrewOnBase(homebrewBase, library, stagePacks, playtestError)
  let packs = homebrewLibrary.packs
  let projection: Awaited<ReturnType<typeof projectHomebrewOnBase>>
  let changedPack: InstalledHomebrewPack | undefined
  let changedCollection: HomebrewLibrary | undefined
  if (change.kind === 'revalidate-support') {
    changedCollection = homebrewLibrary
  } else if (change.kind === 'collection') {
    changedCollection = {
      ...applyHomebrewCollectionChange(homebrewLibrary, change.change, basis),
      revision: crypto.randomUUID(),
    }
    packs = changedCollection.packs
    if (change.change.kind === 'source-credits') {
      const creditedId = change.change.id
      const credited = changedCollection.entries?.find(({ id }) => id === creditedId)
      changedPack = packs.find(({ id }) => id === credited?.originId)
    }
  } else if (change.kind === 'import') {
    if (!change.documents.length || change.documents.length > MAX_HOMEBREW_PACKS)
      throw new Error('Choose a valid homebrew document or bundle.')
    const { prepareHomebrewPack } = await import('@/lib/5etools/homebrewPack')
    const importedIds: string[] = []
    let hasReferences = false
    for (const incoming of change.documents) {
      const replacing = incoming.replacingId
        ? packs.find(({ id }) => id === incoming.replacingId && id !== undefined)
        : undefined
      if (incoming.replacingId && (!replacing || replacing.installed === false))
        throw new Error('An import source changed. Review the file again.')
      if (!replacing && packs.length >= MAX_HOMEBREW_PACKS)
        throw new Error(
          'Your homebrew library is full. Delete unused entries and content packs in My homebrew to make room.',
        )
      const incremental = replacing ? homebrewBase : (await project(homebrewLibrary, packs)).data
      const candidate = prepareHomebrewPack(incoming.document, incremental, packs, replacing, true)
      if (!candidate.ok) throw new Error(candidate.issues[0].message)
      hasReferences ||= !!candidate.partial?.references.length
      const nextPack: InstalledHomebrewPack = {
        id: replacing?.id ?? crypto.randomUUID(),
        filename: incoming.filename.slice(0, 255),
        document: incoming.document,
        sources: candidate.metadata.sources.map(({ json, full, version }) => ({
          id: json,
          name: full,
          version,
        })),
        ...((candidate.partial || incoming.approved) && {
          selection: incoming.approved
            ? (Object.fromEntries(
                Object.entries(incoming.approved).map(([family, indices]) => [
                  family,
                  (indices ?? []).filter(
                    (index: number) =>
                      !candidate.partial ||
                      candidate.partial.selection[family as HomebrewEntryFamily]?.includes(index),
                  ),
                ]),
              ) as import('@/types/homebrew').HomebrewSelection)
            : candidate.partial?.selection,
        }),
      }
      packs = replacing
        ? packs.map((pack) => (pack.id === replacing.id ? nextPack : pack))
        : [...packs, nextPack]
      importedIds.push(nextPack.id)
      changedPack ??= nextPack
    }
    changedCollection = reconcileHomebrewEntries(homebrewLibrary, packs)
    const bundleMetadata =
      change.bundle ??
      (hasReferences &&
      !changedCollection.entries?.some(
        (entry) => importedIds.includes(entry.originId) && entry.approved,
      )
        ? {
            name: homebrewPackName(changedPack as InstalledHomebrewPack).slice(0, 128),
            description: '',
          }
        : undefined)
    if (bundleMetadata) {
      const collection = changedCollection as ReturnType<typeof reconcileHomebrewEntries>
      const entryIds = collection.entries
        .filter(
          (entry) =>
            isNamedHomebrewEntry(entry) &&
            importedIds.includes(entry.originId) &&
            (
              change.bundleIdentities ?? change.documents.flatMap(({ identities }) => identities)
            ).includes(entryIdentity(entry.family, entry.row)),
        )
        .map(({ id }) => id)
      const referenceCandidates = importedIds.filter((id) => {
        const origin = collection.origins.find((origin) => origin.id === id)
        return !!origin && Object.keys(homebrewReferenceRows(collection, origin)).length > 0
      })
      const referenceOriginIds =
        change.bundleReferenceSources === undefined
          ? referenceCandidates
          : referenceCandidates.filter((id) => {
              const sources = collection.origins
                .find((origin) => origin.id === id)
                ?.sources.map(({ id }) => id.toUpperCase())
                .sort()
              return change.bundleReferenceSources?.some(
                (group) => JSON.stringify(group) === JSON.stringify(sources),
              )
            })
      if (
        change.bundleReferenceSources &&
        referenceOriginIds.length !== change.bundleReferenceSources.length
      )
        throw new Error('This content pack claims reference ownership without reference content.')
      const existing =
        bundleMetadata.id &&
        collection.bundles.find(({ id }) => id.toUpperCase() === bundleMetadata.id?.toUpperCase())
      if (existing) {
        const members = new Set(existing.entryIds)
        if (
          entryIds.length !== members.size ||
          entryIds.some((id) => !members.has(id)) ||
          existing.referenceOriginIds.length !== referenceOriginIds.length ||
          referenceOriginIds.some((id) => !existing.referenceOriginIds.includes(id))
        )
          throw new Error(
            'The content pack membership changed. Review its entries before importing.',
          )
      } else
        changedCollection = applyHomebrewCollectionChange(collection, {
          kind: 'create-bundle',
          bundle: {
            id: bundleMetadata.id ?? crypto.randomUUID(),
            name: bundleMetadata.name,
            description: bundleMetadata.description,
            entryIds,
            referenceOriginIds,
          },
        })
    }
    projection = await project(changedCollection)
    for (const id of importedIds)
      if (projection.blocked[id]?.length) throw new Error(projection.blocked[id][0].message)
  } else if (change.kind === 'install' || change.kind === 'replace') {
    const replacing =
      change.kind === 'replace' ? packs.find(({ id }) => id === change.id) : undefined
    if (change.kind === 'replace' && (!replacing || replacing.installed === false))
      throw new Error('That pack is no longer installed.')
    if (!replacing && packs.length >= MAX_HOMEBREW_PACKS)
      throw new Error(
        'Your homebrew library is full. Delete unused entries and content packs in My homebrew to make room.',
      )
    const { reviewHomebrewPack } = await import('@/lib/5etools/homebrewPack')
    const preview = reviewHomebrewPack(
      change.document,
      replacing ? homebrewBase : basis,
      packs,
      replacing,
      change.allowMixed,
    )
    if (!preview.ok) throw new Error(preview.issues[0].message)
    const sources = preview.metadata.sources.map(({ json, full, version }) => ({
      id: json,
      name: full,
      version,
    }))
    const nextPack = {
      id: replacing?.id ?? crypto.randomUUID(),
      filename: change.filename.slice(0, 255),
      document: change.document,
      sources,
      ...(replacing?.displayName && { displayName: replacing.displayName }),
      ...(preview.partial && { selection: preview.partial.selection }),
    }
    changedPack = nextPack
    // Other installed packs can depend on this pack during ordered projection.
    packs = replacing
      ? packs.map((pack) => (pack.id === replacing.id ? nextPack : pack))
      : [...packs, nextPack]
  }

  let reconciled =
    changedCollection ??
    reconcileHomebrewEntries(
      homebrewLibrary,
      packs,
      change.entry && changedPack ? { ...change.entry, originId: changedPack.id } : undefined,
    )
  if (
    change.kind === 'install' &&
    !change.entry &&
    changedPack &&
    !reconciled.entries?.some((entry) => entry.originId === changedPack.id) &&
    !reconciled.bundles?.some((bundle) => bundle.referenceOriginIds.includes(changedPack.id))
  ) {
    reconciled = applyHomebrewCollectionChange(reconciled, {
      kind: 'create-bundle',
      bundle: {
        id: crypto.randomUUID(),
        name: homebrewPackName(changedPack).slice(0, 128),
        description: '',
        entryIds: [],
        referenceOriginIds: [changedPack.id],
      },
    })
  }
  const validationBasis =
    baseFingerprint ?? (await settleOnAbort(computeGameDataFingerprintAsync(homebrewBase), signal))
  if (
    reconciled.pendingCollectionMigration ||
    (!(change.kind === 'collection' && change.change.kind === 'source-credits') &&
      (reconciled.supportValidation?.version !== 15 ||
        reconciled.supportValidation.basis !== validationBasis ||
        change.kind !== 'collection' ||
        change.change.kind.startsWith('restore-')))
  ) {
    reconciled = await reviewHomebrewSupport(reconciled, homebrewBase, validationBasis)
  }
  const {
    pendingDeletionCleanup: _cleanup,
    pendingCollectionMigration: _migration,
    ...cleaned
  } = reconciled
  const library = finalizeHomebrewCollection({
    ...cleaned,
    revision: crypto.randomUUID(),
  })
  projection = await project(library)
  if (change.kind === 'collection') {
    for (const pack of packs)
      if (
        pack.installed !== false &&
        !homebrewBlocked[pack.id]?.length &&
        projection.blocked[pack.id]?.length
      )
        throw new Error(
          `This change would make homebrew unavailable: ${projection.blocked[pack.id][0].message}`,
        )
  }
  const nextFingerprint = await settleOnAbort(
    computeGameDataFingerprintAsync(projection.data),
    signal,
  )
  signal.throwIfAborted()
  return {
    changedSources: catalogChangedSources(basis, projection.data),
    library,
    data: projection.data,
    blocked: projection.blocked,
    changedPack,
    validationBasis,
    nextFingerprint,
  }
}
export type PreparedHomebrewChange = Awaited<ReturnType<typeof prepareHomebrewChange>>
