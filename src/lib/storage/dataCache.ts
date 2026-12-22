import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { createStore, delMany, get, getMany, set } from 'idb-keyval'
import type { CatalogRefreshCheck } from '@/lib/5etools/catalogRefreshPolicy'
import { settleOnAbort } from '@/lib/abortable'
import {
  GAME_DATA_CACHE_GENERATION_KEY as CACHE_GENERATION_KEY,
  GAME_DATA_CACHE_KEY as CACHE_KEY,
  GAME_DATA_SETTINGS_KEY,
  MIGRATED_REMOTE_CATALOG_KEY,
  migratedCatalogFingerprint,
  GAME_DATA_REFRESH_CHECK_KEY as REFRESH_CHECK_KEY,
} from '@/lib/storage/catalogStorageKeys'
import {
  type CatalogCharacterLibraryUpdate,
  CHARACTER_LIBRARY_KEY,
  CHARACTER_LIBRARY_REVISION_KEY,
  type CharacterLibraryRevision,
  putCharacterLibrary,
  withCharacterLibraryRevision,
} from '@/lib/storage/characterLibrarySnapshot'
import type { DataSourceConfig, GameData, GameDataSourceStack } from '@/types/5etools'
import type { HomebrewLibrary } from '@/types/homebrew'
import { HOMEBREW_LIBRARY_KEY, readHomebrewLibrary } from './homebrewLibrary'

const RETIRED_RESTORE_KEYS = ['tb:game-data-previous-cache', 'tb:game-data-previous-info']

export { GAME_DATA_SETTINGS_KEY }
export const GAME_DATA_STORE_VERSION = 1
export const GAME_DATA_CACHE_SCHEMA_VERSION = 110
let abortableCacheStore: ReturnType<typeof createStore> | undefined

export interface GameDataCacheEntry {
  generation?: string
  data: GameData
  cacheSchemaVersion?: number
  cachedAt: string
  contentFingerprint?: string
  lastDataChangedAt?: string
  sourceSnapshot: DataSourceSnapshot
  externalKeys?: string[]
}

export type GameDataCacheMetadata = Omit<GameDataCacheEntry, 'data'>
type LegacyCacheIdentity = Pick<
  GameDataCacheMetadata,
  'cachedAt' | 'contentFingerprint' | 'sourceSnapshot'
>
type LegacyCacheStamp = LegacyCacheIdentity & { generation: string }

export function cacheMetadata({
  data: _data,
  ...metadata
}: GameDataCacheEntry): GameDataCacheMetadata {
  return metadata
}

interface SourceLayerSnapshot {
  role: 'base' | 'additional'
  type: DataSourceConfig['type']
  path: string
  packId?: string
  packVersion?: string
  localRootId?: string
  resources?: string[]
  contentFingerprint?: string
  entityCount?: number
}

interface DataSourceSnapshot {
  type: string
  path: string
  packId?: string
  packVersion?: string
  localRootId?: string
  resources?: string[]
  layers?: SourceLayerSnapshot[]
}

export type GameDataCacheIdentity = DataSourceConfig | GameDataSourceStack

interface GameDataLayerCacheMetadata {
  contentFingerprint: string
  entityCount: number
}

export type GameDataLayerCacheMetadataByRole = Partial<
  Record<SourceLayerSnapshot['role'], GameDataLayerCacheMetadata>
>

function isSourceStack(identity: GameDataCacheIdentity): identity is GameDataSourceStack {
  return 'base' in identity
}

function snapshotConfig(
  config: DataSourceConfig,
  role: SourceLayerSnapshot['role'],
  metadata?: GameDataLayerCacheMetadata,
): SourceLayerSnapshot {
  return {
    role,
    type: config.type,
    path: config.path,
    ...(!import.meta.env.DESKTOP_CATALOG_WORKER && config.type === 'local' && config.localRootId
      ? { localRootId: config.localRootId }
      : {}),
    ...(config.type === 'bundled'
      ? { packId: config.packId, packVersion: config.packVersion }
      : config.availableResources
        ? { resources: [...new Set(config.availableResources)].sort() }
        : {}),
    ...metadata,
  }
}

function createSourceSnapshot(
  identity: GameDataCacheIdentity,
  layerMetadata?: GameDataLayerCacheMetadataByRole,
): DataSourceSnapshot {
  if (!isSourceStack(identity)) {
    return {
      type: identity.type,
      path: identity.path,
      ...(!import.meta.env.DESKTOP_CATALOG_WORKER &&
      identity.type === 'local' &&
      identity.localRootId
        ? { localRootId: identity.localRootId }
        : {}),
      ...(identity.type === 'bundled'
        ? { packId: identity.packId, packVersion: identity.packVersion }
        : identity.availableResources
          ? { resources: [...new Set(identity.availableResources)].sort() }
          : {}),
    }
  }

  const active = identity.additional ?? identity.base
  return {
    type: active.type,
    path: active.path,
    ...(!import.meta.env.DESKTOP_CATALOG_WORKER && active.type === 'local' && active.localRootId
      ? { localRootId: active.localRootId }
      : {}),
    ...(active.type === 'bundled'
      ? { packId: active.packId, packVersion: active.packVersion }
      : {}),
    layers: [
      snapshotConfig(identity.base, 'base', layerMetadata?.base),
      ...(identity.additional
        ? [snapshotConfig(identity.additional, 'additional', layerMetadata?.additional)]
        : []),
    ],
  }
}

export function computeGameDataFingerprint(
  data: GameData,
  compareFields: (a: string, b: string) => number = (a, b) => a.localeCompare(b),
): string {
  // Exclude runtime lookups and Compendium-only homebrew excerpts. Sort top-level keys before
  // serializing to guard against insertion-order differences across parser versions.
  const {
    lookups: _lookups,
    homebrewReferences: _references,
    ...fingerprintData
  } = data as GameData & {
    lookups?: unknown
  }
  const sorted = Object.fromEntries(
    Object.entries(fingerprintData).sort(([a], [b]) => compareFields(a, b)),
  )
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(sorted))))
}

function usableCache(entry?: GameDataCacheEntry | null): GameDataCacheEntry | null {
  return entry?.cacheSchemaVersion === GAME_DATA_CACHE_SCHEMA_VERSION &&
    entry.sourceSnapshot &&
    Array.isArray(entry.data?.classes) &&
    Array.isArray(entry.data?.spells)
    ? entry
    : null
}

export async function readGameDataCache(): Promise<GameDataCacheEntry | null> {
  try {
    return usableCache(await get<GameDataCacheEntry>(CACHE_KEY))
  } catch {
    return null
  }
}

export async function readStoredHomebrewLibrary() {
  return readHomebrewLibrary(await get(HOMEBREW_LIBRARY_KEY))
}

export async function readCatalogExpectation(): Promise<GameDataCacheMetadata | null> {
  const [value, stamp] = await getMany([CACHE_KEY, CACHE_GENERATION_KEY])
  return catalogExpectation(value, stamp)
}

/** Read only the accepted catalog revision this activation is replacing. */
export async function readCatalogActivationBasis(expected: GameDataCacheMetadata | null) {
  if (!expected) return null
  const [value, stamp] = await getMany([CACHE_KEY, CACHE_GENERATION_KEY])
  const current = catalogExpectation(value, stamp)
  if (!current || current.generation !== expected.generation || !sameLegacyCache(current, expected))
    throw new Error('The saved game data changed. Restart to load the current catalog.')
  // Old cache representations require the existing manual or verified rebuild flow.
  const prior = usableCache(value)
  if (!prior) return null
  const { contentFingerprint } = prior
  return {
    ...prior,
    contentFingerprint:
      contentFingerprint && /^[a-f\d]{64}$/i.test(contentFingerprint)
        ? contentFingerprint
        : computeGameDataFingerprint(prior.data),
  }
}

/** Read rejected cache data as comparison evidence only. It cannot become the active catalog. */
export async function readAcceptedCatalogForComparison(expected: GameDataCacheMetadata) {
  const [entry, stamp, library, revision] = await getMany([
    CACHE_KEY,
    CACHE_GENERATION_KEY,
    CHARACTER_LIBRARY_KEY,
    CHARACTER_LIBRARY_REVISION_KEY,
  ])
  const current = catalogExpectation(entry, stamp)
  const generation = typeof stamp === 'string' ? stamp : stamp?.generation
  if (
    !expected.generation ||
    generation !== expected.generation ||
    current?.generation !== expected.generation ||
    !sameLegacyCache(current, expected) ||
    (library &&
      (typeof revision !== 'string' ||
        !Array.isArray(library.state?.characters) ||
        library.state.unsupportedCharacters?.length))
  )
    return
  return {
    data: (entry as GameDataCacheEntry).data,
    characters: library?.state?.characters ?? [],
    libraryRevision: typeof revision === 'string' ? revision : null,
  }
}

export class CatalogRestoreLibraryChanged extends Error {
  constructor() {
    super('The saved character library changed. Check the source again.')
  }
}

export async function readLibraryForMigratedCatalog() {
  const [library, revision] = await getMany([CHARACTER_LIBRARY_KEY, CHARACTER_LIBRARY_REVISION_KEY])
  if (
    typeof revision === 'string' &&
    revision &&
    Array.isArray(library?.state?.characters) &&
    !library.state.unsupportedCharacters?.length
  ) {
    return { characters: library.state.characters, revision }
  }
}

function catalogExpectation(value?: GameDataCacheEntry, stamp?: string | LegacyCacheStamp) {
  if (!value) return null
  const metadata = cacheMetadata(value)
  if (
    !metadata.generation &&
    stamp &&
    typeof stamp !== 'string' &&
    sameLegacyCache(stamp, metadata)
  )
    metadata.generation = stamp.generation
  return metadata
}

export async function readGameDataCachePair() {
  const [value, persisted, stamp, refreshCheck, migratedRemote, homebrew] = await getMany([
    CACHE_KEY,
    GAME_DATA_SETTINGS_KEY,
    CACHE_GENERATION_KEY,
    REFRESH_CHECK_KEY,
    MIGRATED_REMOTE_CATALOG_KEY,
    HOMEBREW_LIBRARY_KEY,
  ])
  const cache = usableCache(value)
  const expectedCache = catalogExpectation(value, stamp)
  if (cache && expectedCache?.generation) cache.generation = expectedCache.generation
  const settings = persisted?.state as
    | {
        dataSourceConfig?: DataSourceConfig | null
        lastUpdateCheckAt?: string | null
        lastContentFingerprint?: string | null
      }
    | undefined
  return {
    cache,
    settings,
    refreshCheck: refreshCheck as CatalogRefreshCheck | undefined,
    expectedCache,
    homebrew: readHomebrewLibrary(homebrew),
    restoreMigratedRemote:
      !value &&
      persisted &&
      typeof migratedRemote === 'string' &&
      migratedRemote === migratedCatalogFingerprint(persisted),
  }
}

export async function writeCatalogRefreshCheck(
  check: CatalogRefreshCheck,
  expected?: GameDataCacheMetadata | null,
): Promise<void> {
  if (expected === undefined) return set(REFRESH_CHECK_KEY, check)
  await writeBeforeAbort(new AbortController().signal, (store, done) => {
    const save = () => {
      store.put(check, REFRESH_CHECK_KEY)
      done(true)
    }
    if (expected) ifCurrentCache(store, expected, save)
    else withExpectedCatalog(store, null, save)
  })
}

function writeBeforeAbort(
  signal: AbortSignal,
  write: (store: IDBObjectStore, done: (applied: boolean) => void) => void,
): Promise<boolean> {
  // Use the same database and store as idb-keyval's default get/set/del.
  abortableCacheStore ??= createStore('keyval-store', 'keyval')
  let transactionAttached = false
  const pending = abortableCacheStore('readwrite', (store) => {
    signal.throwIfAborted()
    transactionAttached = true
    const transaction = store.transaction
    return new Promise<boolean>((resolve, reject) => {
      let applied = false
      const abort = () => {
        try {
          transaction.abort()
        } catch (error) {
          // The transaction can already be finished while its event is queued.
          if (!(error instanceof DOMException && error.name === 'InvalidStateError')) reject(error)
        }
      }
      const cleanup = () => signal.removeEventListener('abort', abort)
      transaction.oncomplete = () => {
        cleanup()
        resolve(applied)
      }
      transaction.onabort = () => {
        cleanup()
        reject(signal.reason ?? transaction.error ?? new Error('Cache write aborted.'))
      }
      signal.addEventListener('abort', abort, { once: true })
      try {
        write(store, (result) => {
          applied = result
        })
      } catch (error) {
        transaction.abort()
        cleanup()
        reject(error)
      }
    })
  })
  return settleOnAbort(pending, signal, () => !transactionAttached)
}

function putSettings(
  store: IDBObjectStore,
  config: DataSourceConfig,
  entry: GameDataCacheMetadata,
  lastUpdateCheckAt = entry.cachedAt,
) {
  store.put(
    {
      version: GAME_DATA_STORE_VERSION,
      state: {
        dataSourceConfig: config,
        lastUpdateCheckAt,
        lastContentFingerprint: entry.contentFingerprint,
        lastDataChangedAt: entry.lastDataChangedAt,
      },
    },
    GAME_DATA_SETTINGS_KEY,
  )
}

function sameLegacyCache(current: LegacyCacheIdentity, expected: LegacyCacheIdentity) {
  return (
    current.cachedAt === expected.cachedAt &&
    current.contentFingerprint === expected.contentFingerprint &&
    JSON.stringify(current.sourceSnapshot) === JSON.stringify(expected.sourceSnapshot)
  )
}

function ifCurrentCache(
  store: IDBObjectStore,
  expected: GameDataCacheMetadata,
  write: (generation?: string) => void,
) {
  const read = store.get(CACHE_GENERATION_KEY)
  read.onsuccess = () => {
    const stamp = read.result as string | LegacyCacheStamp | undefined
    const generation = typeof stamp === 'string' ? stamp : stamp?.generation
    if (expected.generation) {
      if (generation === expected.generation) write(generation)
      return
    }
    if (stamp) {
      if (typeof stamp !== 'string' && sameLegacyCache(stamp, expected)) write(stamp.generation)
      return
    }

    // Adopt pre-worker caches once, without rewriting their catalog data.
    const legacy = store.get(CACHE_KEY)
    legacy.onsuccess = () => {
      const current = legacy.result as GameDataCacheEntry | undefined
      if (current && !current.generation && sameLegacyCache(current, expected)) write()
    }
  }
}

function withExpectedCatalog(
  store: IDBObjectStore,
  expected: GameDataCacheMetadata | null,
  apply: () => void,
) {
  const inspect = () => {
    const current = store.get(CACHE_KEY)
    current.onsuccess = () => {
      const entry = current.result as GameDataCacheEntry | undefined
      if (
        expected === null
          ? !entry
          : entry &&
            (entry.generation
              ? entry.generation === expected.generation
              : sameLegacyCache(entry, expected))
      )
        apply()
    }
  }
  if (expected) ifCurrentCache(store, expected, inspect)
  else inspect()
}

function withHomebrewRevision(store: IDBObjectStore, expected: string | null, apply: () => void) {
  const request = store.get(HOMEBREW_LIBRARY_KEY)
  request.onsuccess = () => {
    const library = readHomebrewLibrary(request.result)
    if (library?.revision === expected) apply()
  }
}

export async function writeHomebrewLibrary(
  library: HomebrewLibrary,
  expectedRevision: string | null,
  base: GameDataCacheMetadata,
  signal: AbortSignal,
  characterLibrary?: CatalogCharacterLibraryUpdate,
) {
  const payload = { version: 1, ...library }
  if (!readHomebrewLibrary(payload)) throw new Error('Cannot save an invalid homebrew library.')
  const written = await writeBeforeAbort(signal, (store, done) => {
    withExpectedCatalog(store, base, () => {
      withHomebrewRevision(store, expectedRevision, () => {
        const commit = () => {
          store.put(payload, HOMEBREW_LIBRARY_KEY)
          if (characterLibrary?.write)
            putCharacterLibrary(
              store,
              characterLibrary.write.snapshot,
              characterLibrary.write.revision,
            )
          done(true)
        }
        if (characterLibrary)
          withCharacterLibraryRevision(store, characterLibrary.expected, (matches) => {
            if (matches) commit()
          })
        else commit()
      })
    })
  })
  if (!written)
    throw new Error(
      'Game data or saved characters changed. Reload and review the homebrew change again.',
    )
}

export async function markCatalogChecked(
  entry: GameDataCacheMetadata,
  config: DataSourceConfig,
  checkedAt: string,
  signal: AbortSignal,
) {
  let generation: string | undefined
  const written = await writeBeforeAbort(signal, (store, done) => {
    ifCurrentCache(store, entry, (current) => {
      generation = current ?? crypto.randomUUID()
      if (!current) {
        const { cachedAt, contentFingerprint, sourceSnapshot } = entry
        store.put(
          { generation, cachedAt, contentFingerprint, sourceSnapshot } satisfies LegacyCacheStamp,
          CACHE_GENERATION_KEY,
        )
      }
      putSettings(store, config, entry, checkedAt)
      done(true)
    })
  })
  return written ? generation : undefined
}

export async function persistCatalogRepair(
  entry: GameDataCacheEntry,
  result: Pick<GameDataCacheEntry, 'data' | 'contentFingerprint'>,
  signal: AbortSignal,
): Promise<GameDataCacheEntry | null> {
  const repaired = { ...entry, ...result, generation: crypto.randomUUID() }
  const written = await writeBeforeAbort(signal, (store, done) => {
    ifCurrentCache(store, entry, () => {
      store.put(repaired, CACHE_KEY)
      store.put(repaired.generation, CACHE_GENERATION_KEY)
      done(true)
    })
  })
  return written ? repaired : null
}

export async function writeGameDataCache(
  data: GameData,
  identity: GameDataCacheIdentity,
  options?: {
    fingerprint?: string | null
    lastDataChangedAt?: string | null
    layerMetadata?: GameDataLayerCacheMetadataByRole
    signal?: AbortSignal
    config?: DataSourceConfig
    externalKeys?: string[]
    contentFingerprint?: string
    expectedCache?: GameDataCacheMetadata | null
    expectedLibraryRevision?: CharacterLibraryRevision
    characterLibrary?: CatalogCharacterLibraryUpdate
    expectedHomebrewRevision?: string | null
  },
): Promise<GameDataCacheEntry> {
  options?.signal?.throwIfAborted()
  const now = new Date().toISOString()
  const contentFingerprint = options?.contentFingerprint ?? computeGameDataFingerprint(data)
  const existing =
    options?.expectedCache === undefined
      ? readGameDataCache()
      : Promise.resolve(options.expectedCache)
  const stored = await (options?.signal ? settleOnAbort(existing, options.signal) : existing)
  const previous =
    stored?.cacheSchemaVersion === GAME_DATA_CACHE_SCHEMA_VERSION && stored.sourceSnapshot
      ? stored
      : null
  const sameSource = previous !== null && isCacheForSource(previous, identity)
  const previousFingerprint = sameSource
    ? previous.contentFingerprint?.length === 64
      ? previous.contentFingerprint
      : 'data' in previous
        ? computeGameDataFingerprint(previous.data as GameData)
        : null
    : null

  let lastDataChangedAt: string
  if (previous && previousFingerprint === contentFingerprint) {
    lastDataChangedAt = previous.lastDataChangedAt ?? previous.cachedAt
  } else if (
    (!previous || sameSource) &&
    options?.fingerprint === contentFingerprint &&
    options.lastDataChangedAt != null
  ) {
    // The store can remember a fingerprint and date after the cache has been cleared.
    lastDataChangedAt = options.lastDataChangedAt
  } else {
    lastDataChangedAt = now
  }

  const entry: GameDataCacheEntry = {
    generation: crypto.randomUUID(),
    data,
    cacheSchemaVersion: GAME_DATA_CACHE_SCHEMA_VERSION,
    cachedAt: now,
    contentFingerprint,
    lastDataChangedAt,
    sourceSnapshot: createSourceSnapshot(identity, options?.layerMetadata),
    externalKeys: options?.externalKeys,
  }

  // A timed-out or superseded startup must fail before starting the atomic write.
  options?.signal?.throwIfAborted()
  if (
    options?.characterLibrary &&
    options.expectedLibraryRevision !== undefined &&
    options.characterLibrary.expected !== options.expectedLibraryRevision
  )
    throw new CatalogRestoreLibraryChanged()
  let libraryChanged = false
  const written = await writeBeforeAbort(
    options?.signal ?? new AbortController().signal,
    (store, done) => {
      const config = options?.config
      const library = options?.characterLibrary
      const expectedLibrary = library ? library.expected : options?.expectedLibraryRevision
      const activate = () => {
        store.put(entry, CACHE_KEY)
        store.put(entry.generation, CACHE_GENERATION_KEY)
        if (config) {
          store.delete(REFRESH_CHECK_KEY)
          store.delete(MIGRATED_REMOTE_CATALOG_KEY)
          for (const key of RETIRED_RESTORE_KEYS) store.delete(key)
          putSettings(store, config, entry)
        }
        if (library?.write)
          putCharacterLibrary(store, library.write.snapshot, library.write.revision)
        done(true)
      }
      const compareLibrary = () => {
        if (expectedLibrary === undefined) activate()
        else
          withCharacterLibraryRevision(store, expectedLibrary, (matches) => {
            libraryChanged = !matches
            if (matches) activate()
            else done(false)
          })
      }
      const comparePacks = () => {
        if (options?.expectedHomebrewRevision !== undefined)
          withHomebrewRevision(store, options.expectedHomebrewRevision, compareLibrary)
        else compareLibrary()
      }
      if (config && options.expectedCache !== undefined)
        withExpectedCatalog(store, options.expectedCache, comparePacks)
      else comparePacks()
    },
  )
  if (libraryChanged) throw new CatalogRestoreLibraryChanged()
  if (!written) throw new Error('The saved game data changed. Restart to load the current catalog.')
  return entry
}

export async function clearGameDataCache(clearSettings = false): Promise<void> {
  await delMany([
    CACHE_KEY,
    CACHE_GENERATION_KEY,
    ...RETIRED_RESTORE_KEYS,
    ...(clearSettings
      ? [GAME_DATA_SETTINGS_KEY, REFRESH_CHECK_KEY, MIGRATED_REMOTE_CATALOG_KEY]
      : []),
  ])
}

/** The previously accepted composite is still usable while its new base is checked. */
export function isCacheForPreviousBundledVersion(
  entry: GameDataCacheMetadata,
  identity: GameDataCacheIdentity,
): boolean {
  if (!isSourceStack(identity) || !identity.additional || !entry.generation) return false
  const previous = entry.sourceSnapshot?.layers?.[0]?.packVersion
  return (
    typeof previous === 'string' &&
    previous.length > 0 &&
    previous !== identity.base.packVersion &&
    isCacheForSource(entry, { ...identity, base: { ...identity.base, packVersion: previous } })
  )
}

export function isCacheForSource(
  entry: Pick<GameDataCacheEntry, 'sourceSnapshot'>,
  identity: GameDataCacheIdentity,
): boolean {
  if (!entry.sourceSnapshot) return false
  const expected = createSourceSnapshot(identity)
  if (entry.sourceSnapshot.type !== expected.type || entry.sourceSnapshot.path !== expected.path) {
    return false
  }
  if (
    entry.sourceSnapshot.packId !== expected.packId ||
    entry.sourceSnapshot.packVersion !== expected.packVersion ||
    entry.sourceSnapshot.localRootId !== expected.localRootId ||
    JSON.stringify(entry.sourceSnapshot.resources) !== JSON.stringify(expected.resources)
  ) {
    return false
  }

  if (!expected.layers) return entry.sourceSnapshot.layers == null
  if (
    !entry.sourceSnapshot.layers ||
    entry.sourceSnapshot.layers.length !== expected.layers.length
  ) {
    return false
  }
  return expected.layers.every((layer, index) => {
    const cachedLayer = entry.sourceSnapshot.layers?.[index]
    return (
      cachedLayer?.role === layer.role &&
      cachedLayer.type === layer.type &&
      cachedLayer.path === layer.path &&
      cachedLayer.packId === layer.packId &&
      cachedLayer.packVersion === layer.packVersion &&
      cachedLayer.localRootId === layer.localRootId &&
      JSON.stringify(cachedLayer.resources) === JSON.stringify(layer.resources)
    )
  })
}
