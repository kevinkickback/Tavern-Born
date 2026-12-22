import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { getBundledManifestReader, resolveDefaultBundledSource } from '@/lib/5etools/bundledSource'
import { CatalogCheckError, catalogWarningsForDisplay } from '@/lib/5etools/catalogCheckError'
import {
  compareCatalogCandidate,
  hasCatalogWorker,
  hasWebCatalogWorker,
  loadBundledCatalog,
  materializeCatalogCandidate,
  prepareCatalogCandidate,
  releaseCatalogCandidate,
  repairCatalog,
} from '@/lib/5etools/catalogClient'
import type { CatalogCandidate } from '@/lib/5etools/catalogProtocol'
import {
  type CatalogRefreshCheck,
  isCatalogCheckDue,
  refreshCheckForSource,
} from '@/lib/5etools/catalogRefreshPolicy'
import {
  canCompareHashlessRebuild,
  compareAcceptedSource,
} from '@/lib/5etools/catalogResourceProof'
import { hasCatalogRecords } from '@/lib/5etools/contentLayers'
import type { DataLoaderOptions } from '@/lib/5etools/dataLoader'
import type { PackIssue } from '@/lib/5etools/homebrewPack'
import { approveLocalCatalogRoot, discardLocalCatalogGrant } from '@/lib/5etools/localCatalogAccess'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { settleOnAbort } from '@/lib/abortable'
import {
  findWithdrawnPlaytestOptions,
  knownPlaytestSources,
  qualifyPlaytestSourceCatalog,
} from '@/lib/playtestSources'
import {
  CatalogRestoreLibraryChanged,
  cacheMetadata,
  computeGameDataFingerprint,
  GAME_DATA_CACHE_SCHEMA_VERSION,
  GAME_DATA_SETTINGS_KEY,
  GAME_DATA_STORE_VERSION,
  type GameDataCacheEntry,
  type GameDataCacheMetadata,
  isCacheForPreviousBundledVersion,
  isCacheForSource,
  markCatalogChecked,
  persistCatalogRepair,
  readAcceptedCatalogForComparison,
  readCatalogActivationBasis,
  readCatalogExpectation,
  readGameDataCachePair,
  readLibraryForMigratedCatalog,
  readStoredHomebrewLibrary,
  writeCatalogRefreshCheck,
  writeGameDataCache,
  writeHomebrewLibrary,
} from '@/lib/storage/dataCache'
import { createIdbStorage } from '@/lib/storage/idb-storage'
import type { BundledDataSourceConfig, DataSourceConfig, GameData } from '@/types/5etools'
import { type HomebrewLibrary, MAX_HOMEBREW_PACKS } from '@/types/homebrew'
import type { PlaytestSnapshot } from '@/types/playtest'
import { activateWithCharacterHistory } from './catalogCharacterActivation'

let activeLoadController: AbortController | null = null
let activeLoadRequestId = 0
let activeApply: Pick<CatalogRequest, 'prepared' | 'folderGrant'> | undefined
let remoteStartupPreparation: AbortController | null = null
let cacheMutationQueue: Promise<void> = Promise.resolve()
const catalogWorkflows = new Set<symbol>()
const WORKFLOW_MESSAGE = 'Finish the character workflow or save or discard its edits first.'

function catalogIsProtected() {
  return catalogWorkflows.size > 0 || useGameDataStore.getState().catalogDraftDirty
}

function resumeCatalogRestore() {
  // Allow workflow cleanup and any replacement workflow's protection to settle first.
  queueMicrotask(() => {
    const state = useGameDataStore.getState()
    const pending = state.pendingCatalog
    if (
      !pending?.restoreWhenIdle ||
      activeLoadController ||
      state.isCatalogActivating ||
      catalogIsProtected()
    )
      return
    void state.loadCatalog(pending.candidate.config, false, {
      prepared: pending.candidate,
      confirmed: true,
    })
  })
}

export const STARTUP_CATALOG_TIMEOUT_MS = 15_000
export const INTERACTIVE_CATALOG_TIMEOUT_MS = 60_000
const catalogTimeout = (timeoutMs: number) =>
  new DOMException(
    `The game data source did not respond within ${timeoutMs / 1000} seconds.`,
    'TimeoutError',
  )

function cancelRemoteStartup() {
  remoteStartupPreparation?.abort()
  remoteStartupPreparation = null
}

type RemoteStartupStatus = 'checking' | 'unavailable' | 'loading-srd' | 'setup'

type CatalogResult =
  | { kind: 'applied'; changed: boolean }
  | { kind: 'staged' | 'superseded' }
  | { kind: 'rejected'; message: string }

interface CatalogRequest {
  prepared?: CatalogCandidate
  confirmed?: boolean
  session?: boolean
  startup?: boolean
  recovery?: boolean
  startupRecoverySource?: Exclude<DataSourceConfig, { type: 'bundled' }>
  restoreMigratedRemote?: boolean
  folderGrant?: string
  importWorkingContent?: true
}

export function migrateGameDataPersistedState(persistedState: unknown): unknown {
  if (!persistedState || typeof persistedState !== 'object' || Array.isArray(persistedState)) {
    return persistedState
  }
  const state = persistedState as Record<string, unknown>
  const config = state.dataSourceConfig
  if (config == null) return state
  if (typeof config !== 'object' || Array.isArray(config)) {
    return { ...state, dataSourceConfig: null }
  }

  const candidate = config as Record<string, unknown>
  const hasBaseFields =
    typeof candidate.path === 'string' &&
    typeof candidate.isValid === 'boolean' &&
    (candidate.type === 'local' || candidate.type === 'remote' || candidate.type === 'bundled')
  const hasBundledIdentity =
    candidate.type !== 'bundled' ||
    (typeof candidate.packId === 'string' &&
      candidate.packId.length > 0 &&
      typeof candidate.packVersion === 'string' &&
      candidate.packVersion.length > 0)
  const hasValidAvailableResources =
    candidate.type === 'bundled' ||
    candidate.availableResources === undefined ||
    (Array.isArray(candidate.availableResources) &&
      candidate.availableResources.every((resource) => typeof resource === 'string'))

  return hasBaseFields && hasBundledIdentity && hasValidAvailableResources
    ? state
    : { ...state, dataSourceConfig: null }
}

function enqueueCacheMutation<T>(mutation: () => Promise<T>): Promise<T> {
  const operation = cacheMutationQueue.then(mutation)
  cacheMutationQueue = operation.then(
    () => undefined,
    () => undefined,
  )
  return operation
}

type HomebrewChange = (
  | { kind: 'install'; document: string; filename: string; allowMixed?: true }
  | { kind: 'replace'; id: string; document: string; filename: string; allowMixed?: true }
  | { kind: 'remove'; id: string }
) & { expectedLibraryRevision?: string | null }

async function projectHomebrew(
  standard: GameData,
  library: HomebrewLibrary | null,
  requirePlaytest = false,
) {
  let base = qualifyPlaytestSourceCatalog(standard)
  let playtestError: string | undefined
  const snapshot = library?.playtest
  const usingIncludedPlaytest =
    !!import.meta.env.BUNDLED_PLAYTEST &&
    !snapshot &&
    !knownPlaytestSources(
      base.sources
        .filter(({ group, hasCharacterOptions }) => group === 'playtest' && hasCharacterOptions)
        .map(({ abbreviation }) => abbreviation),
    ).length
  if (snapshot || usingIncludedPlaytest) {
    try {
      const { composeIncludedPlaytestCatalog, composePlaytestCatalog } = await import(
        '@/lib/5etools/playtestCatalog'
      )
      if (snapshot) {
        base = composePlaytestCatalog(base, snapshot)
      } else {
        const { data, warning } = await composeIncludedPlaytestCatalog(base)
        base = data
        playtestError = warning
      }
    } catch (error) {
      if (requirePlaytest && snapshot) throw error
      playtestError = error instanceof Error ? error.message : 'Playtest data is unavailable.'
    }
  }
  if (!library?.packs.length)
    return {
      base,
      playtestError,
      usingIncludedPlaytest,
      data: base,
      blocked: {} as Record<string, PackIssue[]>,
      sourceCollisions: [],
    }
  const { projectInstalledHomebrew } = await import('@/lib/5etools/homebrewPack')
  return {
    base,
    playtestError,
    usingIncludedPlaytest,
    ...projectInstalledHomebrew(base, library.packs),
  }
}

function rejectHomebrewSourceCollisions(projection: Awaited<ReturnType<typeof projectHomebrew>>) {
  if (projection.sourceCollisions.length)
    throw new Error(
      `The proposed catalog uses installed homebrew source IDs (${projection.sourceCollisions.join(', ')}). Your current game data was kept.`,
    )
}

export async function projectCatalogHomebrew(base: GameData, library: HomebrewLibrary | null) {
  return (await projectHomebrew(base, library)).data
}

interface LoadProgress {
  current: number
  total: number
  resource: string
}

/** How the current gameData was sourced this session. */
export type CacheStatus =
  | 'unknown' // initial, before hydration
  | 'cached' // loaded from a matching cache
  | 'remote-cache' // accepted catalog retained after a failed or timed-out check
  | 'session-srd' // Included SRD loaded into memory only
  | 'fetched' // freshly fetched from source this session
  | 'unconfigured' // no cache and no source — user must configure

interface GameDataState {
  gameData: GameData | null
  homebrewBase: GameData | null
  homebrewLibrary: HomebrewLibrary | null
  homebrewBlocked: Record<string, PackIssue[]>
  playtestError?: string
  usingIncludedPlaytest?: boolean
  previewPlaytest: (basis: GameData, snapshot: PlaytestSnapshot | undefined) => Promise<GameData>
  changePlaytest: (basis: GameData, snapshot: PlaytestSnapshot | undefined) => Promise<void>
  changeHomebrew: (basis: GameData, change: HomebrewChange) => Promise<void>
  dataSourceConfig: DataSourceConfig | null
  isLoading: boolean
  isBackgroundRefreshing: boolean
  isStartupRecovering: boolean
  isCatalogActivating: boolean
  catalogDraftDirty: boolean
  cacheExpectation: GameDataCacheMetadata | null | undefined
  protectCatalog: () => () => void
  loadProgress: LoadProgress | null
  error: string | null
  errorDetails?: string[]
  lastDataChangedAt: string | null
  /** Digest of the last accepted catalog. */
  lastContentFingerprint: string | null
  savedContentFingerprint: string | null
  lastUpdateCheckAt: string | null
  catalogRefreshCheck: CatalogRefreshCheck | undefined
  catalogWarnings: string[]
  externalKeys: string[] | undefined
  pendingCatalog: {
    candidate: CatalogCandidate
    expectedCache?: GameDataCacheMetadata | null
    reason: 'reload' | 'recovery' | 'update' | 'review'
    removals: string[]
    additions?: string[]
    incompleteRemovalPreview: boolean
    homebrewWithdrawals?: string[]
    playtestWithdrawal?: string
    folderGrant?: string
    restoreWhenIdle?: true
  } | null
  cacheStatus: CacheStatus
  remoteStartup: RemoteStartupStatus | null
  bundledUnavailable: boolean
  sessionBundledSource: BundledDataSourceConfig | null
  /** True once the Zustand persist middleware has read back from IDB. */
  hasHydrated: boolean

  setGameData: (data: GameData) => void
  setHasHydrated: (v: boolean) => void

  /** Open the local catalog and optionally check the configured source in the background. */
  loadFromCache: (opts?: {
    checkForUpdates?: boolean
    retry?: boolean
  }) => Promise<{ backgroundRefresh?: Promise<boolean> }>
  checkCatalogIfDue: (startup?: boolean, bundledUpdate?: boolean) => Promise<boolean> | undefined

  /** Prepare a catalog. Background checks stage changed content for explicit Apply. */
  loadCatalog: (
    config: DataSourceConfig,
    background?: boolean,
    request?: CatalogRequest,
  ) => Promise<CatalogResult>
  reconfigureRemoteStartup: () => void
  invalidatePendingFolderSelection: () => void
  restoreBundledData: () => Promise<boolean | undefined>
}

export const useGameDataStore = create<GameDataState>()(
  persist(
    (set, get) => ({
      gameData: null,
      homebrewBase: null,
      homebrewLibrary: null,
      homebrewBlocked: {},
      previewPlaytest: async (basis, snapshot) => {
        const state = get()
        if (!state.cacheExpectation || !state.homebrewLibrary || state.gameData !== basis)
          throw new Error('Open your saved game data before changing Playtest Data.')
        const cached = await readCatalogActivationBasis(state.cacheExpectation)
        if (!cached || get().gameData !== basis)
          throw new Error('Game Data changed. Review the folder again.')
        const projection = await projectHomebrew(
          cached.data,
          { ...state.homebrewLibrary, playtest: snapshot },
          true,
        )
        rejectHomebrewSourceCollisions(projection)
        return projection.data
      },
      changePlaytest: async (basis, snapshot) => {
        const state = get()
        const { homebrewLibrary: previous, cacheExpectation } = state
        if (
          !previous ||
          !cacheExpectation ||
          state.gameData !== basis ||
          state.sessionBundledSource
        )
          throw new Error('Open your saved game data before changing Playtest Data.')
        if (catalogIsProtected()) throw new Error(WORKFLOW_MESSAGE)
        if (
          activeLoadController ||
          remoteStartupPreparation ||
          state.isCatalogActivating ||
          state.pendingCatalog
        )
          throw new Error('Finish the current Game Data check before changing Playtest Data.')
        set({ isCatalogActivating: true })
        try {
          await enqueueCacheMutation(async () => {
            const cached = await readCatalogActivationBasis(cacheExpectation)
            if (!cached || get().gameData !== basis || get().homebrewLibrary !== previous)
              throw new Error('Game Data changed. Review the folder again.')
            const library = { ...previous, revision: crypto.randomUUID(), playtest: snapshot }
            const projection = await projectHomebrew(cached.data, library, true)
            rejectHomebrewSourceCollisions(projection)
            const signal = AbortSignal.timeout(INTERACTIVE_CATALOG_TIMEOUT_MS)
            await activateWithCharacterHistory({
              signal,
              readPrior: async () => ({
                ...cached,
                data: basis,
                contentFingerprint: computeGameDataFingerprint(basis),
              }),
              next: {
                data: projection.data,
                contentFingerprint: computeGameDataFingerprint(projection.data),
              },
              commit: async (characters) => {
                if (catalogIsProtected()) throw new Error(WORKFLOW_MESSAGE)
                if (get().gameData !== basis || get().homebrewLibrary !== previous)
                  throw new Error('Game Data changed. Review the folder again.')
                await writeHomebrewLibrary(
                  library,
                  previous.revision,
                  cacheExpectation,
                  signal,
                  characters,
                )
                return cached
              },
              publish: () =>
                set({
                  gameData: projection.data,
                  homebrewLibrary: library,
                  homebrewBase: projection.base,
                  homebrewBlocked: projection.blocked,
                  playtestError: projection.playtestError,
                  usingIncludedPlaytest: projection.usingIncludedPlaytest,
                }),
            })
          })
        } finally {
          set({ isCatalogActivating: false })
        }
      },
      changeHomebrew: async (basis, change) => {
        const state = get()
        const { homebrewBase, homebrewLibrary, cacheExpectation } = state
        if (!homebrewLibrary || !homebrewBase || !cacheExpectation || state.sessionBundledSource)
          throw new Error('Open your saved game data before changing homebrew.')
        if (
          basis !== state.gameData ||
          (change.expectedLibraryRevision !== undefined &&
            change.expectedLibraryRevision !== homebrewLibrary.revision)
        )
          throw new Error('Game data changed. Review the homebrew change again.')
        if (catalogIsProtected()) throw new Error(WORKFLOW_MESSAGE)
        if (
          activeLoadController ||
          remoteStartupPreparation ||
          state.isCatalogActivating ||
          state.pendingCatalog
        )
          throw new Error('Finish the current game data check before changing homebrew.')
        set({ isCatalogActivating: true })
        try {
          await enqueueCacheMutation(async () => {
            const base = await readCatalogActivationBasis(cacheExpectation)
            if (!base || base.contentFingerprint !== state.lastContentFingerprint)
              throw new Error(
                'The saved game data changed. Reload and review the homebrew change again.',
              )

            let packs = homebrewLibrary.packs
            let projection: Awaited<ReturnType<typeof projectHomebrew>>
            if (change.kind !== 'remove') {
              const replacing =
                change.kind === 'replace' ? packs.find(({ id }) => id === change.id) : undefined
              if (change.kind === 'replace' && !replacing)
                throw new Error('That pack is no longer installed.')
              if (!replacing && packs.length >= MAX_HOMEBREW_PACKS)
                throw new Error(`Remove a pack before installing more than ${MAX_HOMEBREW_PACKS}.`)
              const { prepareHomebrewPack } = await import('@/lib/5etools/homebrewPack')
              const preview = prepareHomebrewPack(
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
              packs = [
                ...packs.filter(({ id }) => id !== replacing?.id),
                {
                  id: replacing?.id ?? crypto.randomUUID(),
                  filename: change.filename.slice(0, 255),
                  document: change.document,
                  sources,
                  ...(preview.partial && { selection: preview.partial.selection }),
                },
              ]
              projection = replacing
                ? await projectHomebrew(base.data, { ...homebrewLibrary, packs })
                : {
                    base: homebrewBase,
                    playtestError: state.playtestError,
                    usingIncludedPlaytest: state.usingIncludedPlaytest ?? false,
                    data: preview.data,
                    blocked: state.homebrewBlocked,
                    sourceCollisions: [],
                  }
            } else {
              const remaining = packs.filter(({ id }) => id !== change.id)
              if (remaining.length === packs.length)
                throw new Error('That pack is no longer installed.')
              packs = remaining
              projection = await projectHomebrew(base.data, { ...homebrewLibrary, packs })
            }

            const library = { ...homebrewLibrary, revision: crypto.randomUUID(), packs }
            const signal = AbortSignal.timeout(INTERACTIVE_CATALOG_TIMEOUT_MS)
            await activateWithCharacterHistory({
              signal,
              readPrior: async () => ({
                ...base,
                data: basis,
                contentFingerprint: computeGameDataFingerprint(basis),
              }),
              next: {
                data: projection.data,
                contentFingerprint: computeGameDataFingerprint(projection.data),
              },
              commit: async (characters) => {
                if (catalogIsProtected()) throw new Error(WORKFLOW_MESSAGE)
                if (get().gameData !== basis || get().homebrewLibrary !== homebrewLibrary)
                  throw new Error('Game data changed. Review the homebrew change again.')
                await writeHomebrewLibrary(
                  library,
                  homebrewLibrary.revision,
                  cacheExpectation,
                  signal,
                  characters,
                )
                return base
              },
              publish: () =>
                set({
                  gameData: projection.data,
                  homebrewLibrary: library,
                  homebrewBlocked: projection.blocked,
                }),
            })
          })
        } finally {
          set({ isCatalogActivating: false })
        }
      },
      dataSourceConfig: null,
      isLoading: false,
      isBackgroundRefreshing: false,
      isStartupRecovering: false,
      isCatalogActivating: false,
      catalogDraftDirty: false,
      cacheExpectation: undefined,
      protectCatalog: () => {
        const token = Symbol()
        catalogWorkflows.add(token)
        return () => {
          catalogWorkflows.delete(token)
          if (get().pendingCatalog?.restoreWhenIdle && !catalogIsProtected()) resumeCatalogRestore()
        }
      },
      loadProgress: null,
      error: null,
      lastDataChangedAt: null,
      lastContentFingerprint: null,
      savedContentFingerprint: null,
      lastUpdateCheckAt: null,
      catalogRefreshCheck: undefined,
      catalogWarnings: [],
      externalKeys: undefined,
      pendingCatalog: null,
      cacheStatus: 'unknown',
      remoteStartup: null,
      bundledUnavailable: false,
      sessionBundledSource: null,
      hasHydrated: false,

      setGameData: (data) =>
        set({
          gameData: data.lookups ? data : { ...data, lookups: buildGameDataLookups(data) },
        }),
      setHasHydrated: (v) => set({ hasHydrated: v }),

      checkCatalogIfDue: (startup = false, bundledUpdate = false) => {
        const state = get()
        const config = state.dataSourceConfig
        if (
          !config ||
          config.type === 'bundled' ||
          !state.gameData ||
          remoteStartupPreparation ||
          state.isLoading ||
          state.isBackgroundRefreshing ||
          state.isCatalogActivating ||
          state.pendingCatalog ||
          !isCatalogCheckDue(
            config,
            state.catalogRefreshCheck,
            state.lastUpdateCheckAt,
            bundledUpdate || state.sessionBundledSource !== null,
            Date.now(),
          )
        )
          return

        return get()
          .loadCatalog(config, true, { startup })
          .then((result) => result.kind === 'applied' && result.changed)
      },

      loadFromCache: async (opts) => {
        if (
          remoteStartupPreparation ||
          get().isLoading ||
          get().isBackgroundRefreshing ||
          get().isCatalogActivating ||
          catalogWorkflows.size ||
          get().catalogDraftDirty
        )
          return {}
        const startupRequestId = activeLoadRequestId
        const controller = new AbortController()
        remoteStartupPreparation = controller
        const { signal } = controller
        const startup = !opts?.retry
        const timeoutMs = startup ? STARTUP_CATALOG_TIMEOUT_MS : INTERACTIVE_CATALOG_TIMEOUT_MS
        const timer = setTimeout(() => controller.abort(catalogTimeout(timeoutMs)), timeoutMs)
        const [pair, installed] = await Promise.all([
          settleOnAbort(readGameDataCachePair(), signal).catch(() => null),
          settleOnAbort(resolveDefaultBundledSource(), signal).catch(() => null),
        ])
        clearTimeout(timer)
        if (remoteStartupPreparation !== controller) return {}
        remoteStartupPreparation = null
        const availableCache = pair?.cache
        if (pair) {
          set({ cacheExpectation: pair.expectedCache, homebrewLibrary: pair.homebrew })
        }
        if (pair) set({ catalogRefreshCheck: pair.refreshCheck })
        if (pair?.settings) {
          const state = migrateGameDataPersistedState(pair.settings) as typeof pair.settings
          set({
            dataSourceConfig: state.dataSourceConfig ?? null,
            lastUpdateCheckAt: state.lastUpdateCheckAt ?? null,
            savedContentFingerprint: state.lastContentFingerprint ?? null,
          })
        }
        const { dataSourceConfig: config } = get()
        const desktop = Boolean(getBundledManifestReader())
        set({ bundledUnavailable: desktop && !installed })
        const external = config?.type === 'bundled' ? null : config
        if (external) {
          const lastSuccessAt = refreshCheckForSource(
            pair?.refreshCheck,
            external,
            Date.now(),
          )?.lastSuccessAt
          const lastCheckedAt = Date.parse(get().lastUpdateCheckAt ?? '')
          if (lastSuccessAt != null && lastSuccessAt > (lastCheckedAt || 0)) {
            set({ lastUpdateCheckAt: new Date(lastSuccessAt).toISOString() })
          }
        }
        const identity = installed
          ? external
            ? { base: installed, additional: external }
            : installed
          : config?.type !== 'bundled' || !desktop
            ? config
            : null
        const savedCache = pair?.expectedCache ?? availableCache
        if (
          external &&
          savedCache?.sourceSnapshot?.type === external.type &&
          savedCache.sourceSnapshot.path === external.path
        ) {
          set({ externalKeys: savedCache.externalKeys })
        }
        const cachedComposite =
          identity && availableCache && isCacheForPreviousBundledVersion(availableCache, identity)
        const openCache = async (source: typeof identity) => {
          if (!availableCache || !source) return false
          const previousBase = cachedComposite && source === identity
          if (!previousBase && !isCacheForSource(availableCache, source)) return false
          let { data, contentFingerprint } = availableCache
          const { cachedAt, lastDataChangedAt, externalKeys } = availableCache
          if (availableCache.sourceSnapshot.type === 'bundled' && !hasCatalogRecords(data))
            return false
          if (
            !previousBase &&
            hasCatalogWorker() &&
            (!data.lookups || contentFingerprint?.length !== 64)
          ) {
            const repairController = new AbortController()
            remoteStartupPreparation = repairController
            const repairTimeout = setTimeout(
              () => repairController.abort(catalogTimeout(timeoutMs)),
              timeoutMs,
            )
            try {
              const repaired = await repairCatalog(
                data,
                contentFingerprint?.length === 64 ? contentFingerprint : undefined,
                repairController.signal,
              ).catch((error: unknown) => {
                if (!hasWebCatalogWorker()) throw error
                // A failed Web Worker can still leave a usable, matching cache for this session.
                return undefined
              })
              if (repaired) {
                const entry = await enqueueCacheMutation(() =>
                  persistCatalogRepair(availableCache, repaired, repairController.signal),
                )
                if (!entry || repairController.signal.aborted) return false
                data = entry.data
                contentFingerprint = entry.contentFingerprint
                set({ cacheExpectation: cacheMetadata(entry) })
              } else if (
                remoteStartupPreparation !== repairController ||
                startupRequestId !== activeLoadRequestId
              ) {
                return false
              }
            } catch {
              return false
            } finally {
              clearTimeout(repairTimeout)
              if (remoteStartupPreparation === repairController) remoteStartupPreparation = null
            }
          }
          const base = data.lookups ? data : { ...data, lookups: buildGameDataLookups(data) }
          const homebrew = get().homebrewLibrary
          const projection = await projectHomebrew(base, homebrew)
          if (projection.sourceCollisions.length) return false
          if (
            startupRequestId !== activeLoadRequestId ||
            get().isCatalogActivating ||
            get().homebrewLibrary !== homebrew
          )
            return false
          set({
            gameData: projection.data,
            homebrewBase: projection.base,
            playtestError: projection.playtestError,
            usingIncludedPlaytest: projection.usingIncludedPlaytest,
            homebrewBlocked: projection.blocked,
            lastDataChangedAt: lastDataChangedAt ?? cachedAt,
            lastContentFingerprint:
              contentFingerprint?.length === 64
                ? contentFingerprint
                : computeGameDataFingerprint(data),
            externalKeys,
            cacheStatus: 'cached',
            remoteStartup: null,
            error: null,
            errorDetails: undefined,
          })
          return true
        }
        let opened = await openCache(identity)
        if (startupRequestId !== activeLoadRequestId) return {}
        if (!opened && import.meta.env.TAURI_DESKTOP && installed && external?.type === 'remote') {
          // Use a verified standalone cache before falling back to a session of Included SRD.
          opened = await openCache(external)
          if (startupRequestId !== activeLoadRequestId) return {}
        }
        if (!opened) {
          if (installed) {
            set({ remoteStartup: 'loading-srd' })
            const result = await get().loadCatalog(installed, false, {
              session: Boolean(external),
              startup,
              startupRecoverySource:
                startup && opts?.checkForUpdates ? (external ?? undefined) : undefined,
            })
            if (result.kind === 'superseded') return {}
            if (result.kind === 'rejected') set({ bundledUnavailable: true })
          }
          const fallbackRequestId = activeLoadRequestId
          const openedFallback = get().gameData || (await openCache(external))
          if (fallbackRequestId !== activeLoadRequestId) return {}
          if (!openedFallback) {
            if (
              external &&
              (opts?.retry ||
                (opts?.checkForUpdates &&
                  !desktop &&
                  !installed &&
                  isCatalogCheckDue(
                    external,
                    get().catalogRefreshCheck,
                    get().lastUpdateCheckAt,
                    true,
                    Date.now(),
                  )))
            ) {
              set({ remoteStartup: 'checking' })
              const result = await get().loadCatalog(external, false, { startup, recovery: true })
              if (result.kind === 'staged')
                set({ remoteStartup: 'setup', cacheStatus: 'unconfigured' })
              else if (result.kind === 'rejected') set({ remoteStartup: 'unavailable' })
            } else if (config || desktop) {
              set({
                remoteStartup: 'unavailable',
                bundledUnavailable: true,
                error: get().error ?? 'The Included SRD could not be verified.',
              })
            } else set({ cacheStatus: 'unconfigured' })
            return {}
          }
        }

        if (external && opts?.checkForUpdates && get().dataSourceConfig === config) {
          const restoreMigratedRemote =
            startup &&
            pair?.restoreMigratedRemote &&
            external.type === 'remote' &&
            pair?.expectedCache === null &&
            !opened &&
            get().isStartupRecovering
          const backgroundRefresh = restoreMigratedRemote
            ? get()
                .loadCatalog(external, true, { startup, restoreMigratedRemote })
                .then((result) => result.kind === 'applied' && result.changed)
            : opts.retry
              ? get()
                  .loadCatalog(external, true)
                  .then((result) => result.kind === 'applied' && result.changed)
              : get().checkCatalogIfDue(true, !!cachedComposite)
          if (backgroundRefresh) return { backgroundRefresh }
        }
        if (get().isStartupRecovering) set({ isStartupRecovering: false })
        return {}
      },

      reconfigureRemoteStartup: () => {
        if (get().remoteStartup !== 'unavailable') return
        remoteStartupPreparation?.abort()
        remoteStartupPreparation = null
        set({ remoteStartup: 'setup', cacheStatus: 'unconfigured' })
      },

      invalidatePendingFolderSelection: () => {
        // Electron allows one temporary picker grant. A new selection replaces it.
        const pending = get().pendingCatalog
        if (pending?.folderGrant) {
          releaseCatalogCandidate(pending.candidate)
          set({ pendingCatalog: null })
        }
      },

      loadCatalog: async (config, background = false, request) => {
        const pending = get().pendingCatalog
        if (request?.confirmed && request.prepared !== pending?.candidate)
          return { kind: 'superseded' }
        const configuredSource = get().dataSourceConfig
        const partial = Boolean(request?.prepared?.partialImport)
        const partialBlocked =
          partial &&
          (!request?.importWorkingContent ||
            background ||
            request.confirmed ||
            request.startup ||
            request.session ||
            request.recovery ||
            (configuredSource && configuredSource.type !== 'bundled'))
        const blocked = partialBlocked
          ? 'Import working content is only available when adding Additional Content for the first time.'
          : get().isCatalogActivating
            ? 'Game data is already being applied.'
            : !background && (catalogWorkflows.size || get().catalogDraftDirty)
              ? WORKFLOW_MESSAGE
              : undefined
        if (blocked) {
          if (
            request?.prepared !== pending?.candidate &&
            request?.prepared !== activeApply?.prepared
          )
            releaseCatalogCandidate(request?.prepared)
          if (
            request?.folderGrant !== pending?.folderGrant &&
            request?.folderGrant !== activeApply?.folderGrant
          )
            discardLocalCatalogGrant(request?.folderGrant)
          return { kind: 'rejected', message: blocked }
        }
        const expectation = request?.confirmed ? pending?.expectedCache : get().cacheExpectation
        if (pending?.candidate !== request?.prepared) releaseCatalogCandidate(pending?.candidate)
        const folderGrant = request?.confirmed ? pending?.folderGrant : request?.folderGrant
        if (pending?.folderGrant !== folderGrant) discardLocalCatalogGrant(pending?.folderGrant)
        const requestId = ++activeLoadRequestId
        cancelRemoteStartup()
        activeLoadController?.abort()
        const controller = new AbortController()
        activeLoadController = controller
        const applying =
          !background && !!request?.prepared && !(request.confirmed && pending?.restoreWhenIdle)
        if (applying) activeApply = { prepared: request.prepared, folderGrant }
        const timeoutMs = request?.startup
          ? STARTUP_CATALOG_TIMEOUT_MS
          : INTERACTIVE_CATALOG_TIMEOUT_MS
        const timeout = setTimeout(() => controller.abort(catalogTimeout(timeoutMs)), timeoutMs)
        const { signal } = controller
        const startedAt = Date.now()
        const configured = get().dataSourceConfig
        const tracksCheck =
          config.type !== 'bundled' &&
          (background || request?.recovery) &&
          !request?.prepared &&
          configured?.type === config.type &&
          configured.path === config.path
        const previousCheck = tracksCheck
          ? refreshCheckForSource(get().catalogRefreshCheck, config, startedAt)
          : undefined

        const rememberCheck = (
          succeeded: boolean,
          needsReview = false,
          checkExpectation = expectation,
        ) => {
          if (!tracksCheck || requestId !== activeLoadRequestId) return
          const check: CatalogRefreshCheck = {
            source: { type: config.type, path: config.path },
            lastAttemptAt: startedAt,
            lastSuccessAt: succeeded ? Date.now() : (previousCheck?.lastSuccessAt ?? null),
            consecutiveFailures: succeeded ? 0 : (previousCheck?.consecutiveFailures ?? 0) + 1,
            needsReview: needsReview || (!succeeded && previousCheck?.needsReview),
          }
          set({ catalogRefreshCheck: check })
          // Scheduling metadata is best effort and independent of catalog activation.
          return writeCatalogRefreshCheck(check, checkExpectation).catch(() => undefined)
        }

        set({
          pendingCatalog: null,
          isLoading: !background,
          ...(applying ? { isCatalogActivating: true } : {}),
          isBackgroundRefreshing: background,
          isStartupRecovering: Boolean(
            background && request?.startup && get().sessionBundledSource,
          ),
          error: null,
          errorDetails: undefined,
          loadProgress: null,
        })

        let candidate = request?.prepared
        let staged: NonNullable<GameDataState['pendingCatalog']> | undefined
        try {
          const expectedCache =
            expectation === undefined && !request?.session
              ? await settleOnAbort(readCatalogExpectation(), signal)
              : expectation
          if (partial && expectedCache && expectedCache.sourceSnapshot.type !== 'bundled')
            throw new Error(
              'An Additional Content source is already active. Check the source again.',
            )
          const finishUnchangedCheck = async (
            cached: GameDataCacheMetadata,
            checkedConfig: DataSourceConfig,
            warnings = get().catalogWarnings,
          ) => {
            const now = new Date().toISOString()
            const result = await enqueueCacheMutation(async () => {
              signal.throwIfAborted()
              const generation = await markCatalogChecked(cached, checkedConfig, now, signal)
              if (!generation)
                throw new Error('The game data cache changed during the check. Try again.')
              set({
                cacheExpectation: { ...cached, generation },
                dataSourceConfig: checkedConfig,
                catalogWarnings: warnings,
                lastUpdateCheckAt: now,
                cacheStatus: 'cached',
                ...(requestId === activeLoadRequestId
                  ? { isBackgroundRefreshing: false, loadProgress: null }
                  : {}),
              })
              return { kind: 'applied', changed: false } as const
            })
            await rememberCheck(true, false, get().cacheExpectation)
            return result
          }
          const failedResources = new Set<string>()
          const failedRequiredResources = new Set<string>()
          const loaderOptions: DataLoaderOptions = {
            onProgress: (current, total, resource) => {
              if (requestId === activeLoadRequestId && !signal.aborted) {
                set({ loadProgress: { current, total, resource } })
              }
            },
            onResourceFailure: (resource, failure) => {
              failedResources.add(resource)
              if (failure.required) failedRequiredResources.add(resource)
            },
            signal,
          }
          let data: GameData | undefined
          let contentFingerprint: string | undefined
          if (!candidate && config.type !== 'bundled') {
            const state = get()
            const base = state.bundledUnavailable
              ? null
              : await settleOnAbort(resolveDefaultBundledSource(), signal)
            const canRevalidate =
              background &&
              configured === config &&
              (!getBundledManifestReader() || base) &&
              !state.bundledUnavailable &&
              state.gameData &&
              !state.sessionBundledSource &&
              state.externalKeys?.length &&
              expectedCache?.cacheSchemaVersion === GAME_DATA_CACHE_SCHEMA_VERSION &&
              expectedCache.generation &&
              expectedCache.contentFingerprint?.length === 64 &&
              expectedCache.contentFingerprint === state.lastContentFingerprint &&
              isCacheForSource(expectedCache, base ? { base, additional: config } : config)
            const verifiedRevision = canRevalidate
              ? config.type === 'remote' &&
                config.verifiedRevision &&
                config.verifiedRevision === config.acceptedRevision &&
                /^[a-f\d]{40}$/i.test(config.verifiedRevision)
                ? config.verifiedRevision
                : config.resourceProof
              : undefined
            const prepared = await settleOnAbort(
              prepareCatalogCandidate(
                config,
                base ?? undefined,
                signal,
                loaderOptions.onProgress,
                verifiedRevision,
              ),
              signal,
            )
            if (prepared === null && expectedCache)
              return await finishUnchangedCheck(expectedCache, config)
            candidate = prepared ?? undefined
          }
          let failureCount = 0
          let requiredFailureCount = 0
          if (config.type === 'bundled') {
            if (
              import.meta.env.TAURI_DESKTOP ||
              import.meta.env.DESKTOP_CATALOG_WORKER ||
              hasCatalogWorker()
            ) {
              const result = await loadBundledCatalog(config, signal, loaderOptions.onProgress)
              data = result.data
              contentFingerprint = result.contentFingerprint
              failureCount = result.failed
              requiredFailureCount = result.required
            } else {
              const { loadDataFromSource } = await import('@/lib/5etools/dataLoader')
              data = await settleOnAbort(loadDataFromSource(config, loaderOptions), signal)
              failureCount = failedResources.size
              requiredFailureCount = failedRequiredResources.size
            }
          }
          signal.throwIfAborted()
          await settleOnAbort(cacheMutationQueue, signal)
          const existingData = get().gameData
          if (background && failureCount > 0) {
            throw new Error(
              `Background refresh incomplete (${failureCount} resource${failureCount === 1 ? '' : 's'} failed); keeping existing cache`,
            )
          }
          if (!background && requiredFailureCount > 0) {
            throw new Error(
              `Data load incomplete (${requiredFailureCount} required resource${requiredFailureCount === 1 ? '' : 's'} failed); no changes were saved`,
            )
          }
          if (
            background &&
            existingData &&
            hasCatalogRecords(existingData) &&
            !(
              candidate &&
              ('workerId' in candidate ||
                candidate.keys.length ||
                hasCatalogRecords(candidate.data))
            ) &&
            !(data && hasCatalogRecords(data))
          ) {
            throw new Error('Background refresh returned empty data; keeping existing cache')
          }
          const cacheIdentity = candidate?.identity ?? config
          if (candidate && get().isStartupRecovering)
            loaderOptions.onProgress?.(0, 0, 'Verifying rebuilt game data')
          const prior = get()
          const homebrew =
            prior.homebrewLibrary ??
            (await settleOnAbort(readStoredHomebrewLibrary(), signal).catch((error: unknown) => {
              if (!request?.session || signal.aborted) throw error
              return null
            }))
          if (!homebrew && !request?.session)
            throw new Error('Homebrew storage could not be read. Your saved game data was kept.')
          if (homebrew && !prior.homebrewLibrary) set({ homebrewLibrary: homebrew })
          const priorSource = prior.dataSourceConfig
          const hadExternal = priorSource && priorSource.type !== 'bundled'
          const sameSource =
            candidate &&
            priorSource?.type === candidate.config.type &&
            priorSource.path === candidate.config.path &&
            priorSource.localRootId === candidate.config.localRootId
          const sameSourceBaseline =
            sameSource &&
            ((!prior.sessionBundledSource && prior.lastContentFingerprint) ||
              prior.savedContentFingerprint)
          const unavailable = hadExternal
            ? candidate?.unavailableResources?.filter(
                (resource) =>
                  !priorSource.availableResources ||
                  priorSource.availableResources.includes(resource) ||
                  (resource.startsWith('class/fluff-class-') &&
                    priorSource.availableResources.includes('class/index.json')),
              )
            : undefined
          if (unavailable?.length) {
            throw new Error(
              `Some files could not be checked. Your current game data was kept. ${unavailable.join(', ')}`,
            )
          }
          const hasPriorExternalData =
            hadExternal &&
            (priorSource.lastLoaded || (prior.gameData && !prior.sessionBundledSource))
          const { additions, removals, incompleteRemovalPreview, sameExternalKeys } =
            candidate && !request?.confirmed
              ? await compareCatalogCandidate(
                  candidate,
                  {
                    config: priorSource,
                    externalKeys: prior.externalKeys,
                    hasExternalData: Boolean(hasPriorExternalData),
                  },
                  signal,
                )
              : {
                  additions: [],
                  removals: [],
                  incompleteRemovalPreview: false,
                  sameExternalKeys: false,
                }
          if (candidate && 'workerId' in candidate)
            contentFingerprint = candidate.contentFingerprint
          const candidateFingerprint =
            candidate &&
            !request?.confirmed &&
            (background || incompleteRemovalPreview || sameSourceBaseline)
              ? 'workerId' in candidate
                ? candidate.contentFingerprint
                : computeGameDataFingerprint(candidate.data)
              : undefined
          const fingerprintMatches = candidateFingerprint === prior.lastContentFingerprint
          const cached = expectedCache
          const layerMetadata = candidate?.layerMetadata
          const sameLayers =
            !!cached?.sourceSnapshot &&
            (cached.sourceSnapshot.layers ?? []).every(
              (layer) =>
                layer.contentFingerprint === layerMetadata?.[layer.role]?.contentFingerprint &&
                layer.entityCount === layerMetadata?.[layer.role]?.entityCount,
            )
          const externalInventoryChanged =
            background &&
            hadExternal &&
            ((prior.externalKeys !== undefined && !sameExternalKeys) ||
              (!!cached && (!sameLayers || !isCacheForSource(cached, cacheIdentity))))
          const recovering = !!prior.sessionBundledSource || !!request?.recovery
          const bundledUpdate =
            candidate &&
            cached?.cacheSchemaVersion === GAME_DATA_CACHE_SCHEMA_VERSION &&
            isCacheForPreviousBundledVersion(cached, cacheIdentity)
          const cachedAdditional = bundledUpdate ? cached?.sourceSnapshot.layers?.[1] : undefined
          const sameAdditionalLayer =
            !!cachedAdditional?.contentFingerprint &&
            cachedAdditional.contentFingerprint === layerMetadata?.additional?.contentFingerprint &&
            cachedAdditional.entityCount === layerMetadata?.additional?.entityCount
          const sameInputs =
            (recovering || bundledUpdate) && candidate && hadExternal
              ? compareAcceptedSource(priorSource, candidate.config, candidate.revision)
              : undefined
          const verifiedRestore = Boolean(
            candidate &&
              recovering &&
              sameSource &&
              /^[a-f\d]{64}$/i.test(candidateFingerprint ?? '') &&
              candidateFingerprint === prior.savedContentFingerprint &&
              candidateFingerprint === cached?.contentFingerprint &&
              sameInputs !== false &&
              priorSource?.availableResources &&
              candidate.config.availableResources &&
              !candidate.warnings.length &&
              !candidate.unavailableResources?.length &&
              !additions.length &&
              !removals.length &&
              !incompleteRemovalPreview &&
              sameExternalKeys &&
              sameLayers &&
              cached?.generation &&
              isCacheForSource(cached, cacheIdentity) &&
              cached.sourceSnapshot.layers?.every(
                (layer) => layer.contentFingerprint && layer.entityCount !== undefined,
              ) !== false,
          )
          let prepared: Awaited<ReturnType<typeof materializeCatalogCandidate>> | undefined
          let verifiedLibraryRevision: string | null | undefined
          if (
            request?.restoreMigratedRemote &&
            expectedCache === null &&
            recovering &&
            sameSource &&
            candidate &&
            priorSource?.type === 'remote' &&
            priorSource.isValid &&
            priorSource.lastLoaded &&
            priorSource.availableResources?.length &&
            candidate.config.availableResources?.length &&
            sameInputs === true &&
            (!candidate.revision || priorSource.verifiedRevision === candidate.revision) &&
            !candidate.warnings.length &&
            !candidate.unavailableResources?.length &&
            !candidate.partialImport &&
            !additions.length &&
            !removals.length
          ) {
            const library = await settleOnAbort(readLibraryForMigratedCatalog(), signal)
            if (library) {
              prepared = await materializeCatalogCandidate(candidate, signal)
              const { savedCharactersResolveInCatalog } = await settleOnAbort(
                import('@/lib/character/catalogRebuildCompatibility'),
                signal,
              )
              if (savedCharactersResolveInCatalog(prepared.data, library.characters))
                verifiedLibraryRevision = library.revision
            }
          }
          if (
            !verifiedRestore &&
            !request?.confirmed &&
            ((prior.isStartupRecovering && recovering) || bundledUpdate) &&
            candidate &&
            priorSource &&
            priorSource.type !== 'bundled' &&
            cached?.generation &&
            typeof cached.cacheSchemaVersion === 'number' &&
            (bundledUpdate || cached.cacheSchemaVersion < GAME_DATA_CACHE_SCHEMA_VERSION) &&
            cached.contentFingerprint &&
            cached.contentFingerprint === prior.savedContentFingerprint &&
            candidateFingerprint &&
            !candidate.warnings.length &&
            !candidate.unavailableResources?.length &&
            !removals.length &&
            !incompleteRemovalPreview &&
            priorSource.availableResources &&
            candidate.config.availableResources &&
            (bundledUpdate
              ? sameAdditionalLayer && sameExternalKeys && sameInputs === true
              : isCacheForSource(cached, cacheIdentity)) &&
            (sameInputs === true ||
              (sameInputs === undefined &&
                sameSource &&
                prior.externalKeys &&
                !candidate.revision &&
                canCompareHashlessRebuild(priorSource, candidate.config)))
          ) {
            const accepted = await settleOnAbort(
              readAcceptedCatalogForComparison(cached).catch(() => undefined),
              signal,
            )
            if (accepted) {
              prepared = await materializeCatalogCandidate(candidate, signal)
              try {
                if (computeGameDataFingerprint(accepted.data) === cached.contentFingerprint) {
                  const { savedCharactersSurviveRebuild } = await settleOnAbort(
                    import('@/lib/character/catalogRebuildCompatibility'),
                    signal,
                  )
                  if (
                    savedCharactersSurviveRebuild(
                      await projectCatalogHomebrew(accepted.data, homebrew),
                      await projectCatalogHomebrew(prepared.data, homebrew),
                      accepted.characters,
                    )
                  )
                    verifiedLibraryRevision = accepted.libraryRevision
                }
              } catch (error) {
                if (signal.aborted) throw error
                // An unrecognized legacy payload can still be replaced through manual review.
              }
            }
          }
          const compatibleRebuild = verifiedLibraryRevision !== undefined
          const restoring = verifiedRestore || (request?.confirmed && pending?.restoreWhenIdle)
          let homebrewProjection: Awaited<ReturnType<typeof projectHomebrew>> | undefined
          if (
            candidate &&
            (homebrew?.packs.length || homebrew?.playtest || import.meta.env.BUNDLED_PLAYTEST)
          ) {
            prepared ??= await materializeCatalogCandidate(candidate, signal)
            homebrewProjection = await projectHomebrew(prepared.data, homebrew)
            signal.throwIfAborted()
            rejectHomebrewSourceCollisions(homebrewProjection)
          }
          const homebrewWithdrawals = homebrew?.packs
            .filter(({ id }) =>
              homebrewProjection?.blocked[id]?.some(
                (issue) =>
                  prior.sessionBundledSource ||
                  !prior.homebrewBlocked[id]?.some(
                    (previous) =>
                      previous.path === issue.path &&
                      previous.kind === issue.kind &&
                      previous.message === issue.message,
                  ),
              ),
            )
            .flatMap(({ sources }) => sources.map(({ name }) => name))
          const lostPlaytestSources = prior.gameData?.sources.filter(
            ({ abbreviation, group, hasCharacterOptions }) =>
              group === 'playtest' &&
              hasCharacterOptions !== false &&
              homebrewProjection &&
              !homebrewProjection.data.sources.some(
                (source) =>
                  source.abbreviation === abbreviation && source.hasCharacterOptions !== false,
              ),
          )
          const lostPlaytestOptions =
            prior.homebrewBase && homebrewProjection
              ? findWithdrawnPlaytestOptions(prior.homebrewBase, homebrewProjection.base)
              : []
          const playtestWithdrawal = lostPlaytestSources?.length
            ? `Unavailable playtest sources: ${lostPlaytestSources.map(({ name }) => name).join(', ')}.`
            : lostPlaytestOptions.length
              ? `Unavailable playtest options: ${lostPlaytestOptions.join(', ')}.`
              : prior.gameData && homebrewProjection?.playtestError !== prior.playtestError
                ? homebrewProjection?.playtestError
                : undefined
          const stageCatalog = async (review: NonNullable<GameDataState['pendingCatalog']>) => {
            const recorded = rememberCheck(true, true, expectedCache)
            staged = {
              ...review,
              ...(folderGrant && { folderGrant }),
              ...(homebrewWithdrawals?.length && { homebrewWithdrawals }),
              ...(playtestWithdrawal && { playtestWithdrawal }),
            }
            set({
              pendingCatalog: staged,
              isLoading: false,
              isBackgroundRefreshing: false,
              isStartupRecovering: false,
              loadProgress: null,
              lastUpdateCheckAt: new Date().toISOString(),
            })
            await recorded
            return { kind: 'staged' } as const
          }
          if (
            candidate &&
            !request?.confirmed &&
            (playtestWithdrawal ||
              homebrewWithdrawals?.length ||
              (!verifiedRestore &&
                !compatibleRebuild &&
                (recovering ||
                  removals.length ||
                  incompleteRemovalPreview ||
                  (background && (!fingerprintMatches || externalInventoryChanged)) ||
                  (sameSourceBaseline && candidateFingerprint !== sameSourceBaseline))))
          ) {
            if (requestId !== activeLoadRequestId) return { kind: 'superseded' }
            const reason =
              removals.length ||
              (!recovering &&
                (!fingerprintMatches || externalInventoryChanged) &&
                !candidate.warnings.length)
                ? 'update'
                : recovering && sameSource
                  ? 'recovery'
                  : 'review'
            return await stageCatalog({
              candidate,
              expectedCache,
              reason,
              additions,
              removals,
              incompleteRemovalPreview,
            })
          }

          if (requestId !== activeLoadRequestId) return { kind: 'superseded' }
          signal.throwIfAborted()
          if (
            candidate &&
            background &&
            prior.gameData &&
            !prior.sessionBundledSource &&
            cached &&
            cached.contentFingerprint === candidateFingerprint &&
            sameExternalKeys &&
            sameLayers &&
            isCacheForSource(cached, cacheIdentity)
          ) {
            const checkedConfig = {
              ...candidate.config,
              acceptedRevision: candidate.revision,
              verifiedRevision: candidate.warnings.length ? undefined : candidate.revision,
              lastLoaded: priorSource?.lastLoaded,
            }
            return await finishUnchangedCheck(
              cached,
              checkedConfig,
              catalogWarningsForDisplay(candidate),
            )
          }
          if (candidate && !prepared)
            prepared = await materializeCatalogCandidate(candidate, signal)
          const acceptedData = prepared?.data ?? data
          if (!acceptedData || (config.type === 'bundled' && !hasCatalogRecords(acceptedData)))
            throw new Error('The Included SRD could not be loaded.')
          const effective = homebrewProjection ?? (await projectHomebrew(acceptedData, homebrew))
          signal.throwIfAborted()
          rejectHomebrewSourceCollisions(effective)
          if (request?.session && config.type === 'bundled') {
            if (catalogWorkflows.size || get().catalogDraftDirty) throw new Error(WORKFLOW_MESSAGE)
            set({
              gameData: effective.data,
              homebrewBase: effective.base,
              playtestError: effective.playtestError,
              usingIncludedPlaytest: effective.usingIncludedPlaytest,
              homebrewBlocked: effective.blocked,
              remoteStartup: null,
              sessionBundledSource: config,
              isStartupRecovering: Boolean(
                request.startupRecoverySource &&
                  isCatalogCheckDue(
                    request.startupRecoverySource,
                    get().catalogRefreshCheck,
                    get().lastUpdateCheckAt,
                    true,
                    Date.now(),
                  ),
              ),
              bundledUnavailable: false,
              cacheStatus: 'session-srd',
              isLoading: false,
              loadProgress: null,
            })
            return { kind: 'applied', changed: true }
          }

          const now = new Date().toISOString()
          const acceptedConfig = candidate
            ? {
                ...candidate.config,
                acceptedRevision: candidate.revision,
                verifiedRevision:
                  candidate.partialImport || candidate.warnings.length
                    ? undefined
                    : candidate.revision,
                lastLoaded: now,
              }
            : { ...config, isValid: true, lastLoaded: now }
          // Persist parsed data to IDB cache so next launch is instant.
          // Pass the last known fingerprint so writeGameDataCache can detect
          // unchanged content even when the IDB cache was cleared.
          const prevChangedAt = restoring
            ? (expectedCache?.lastDataChangedAt ?? expectedCache?.cachedAt)
            : get().lastDataChangedAt
          const prevFingerprint = restoring
            ? prior.savedContentFingerprint
            : get().lastContentFingerprint
          const hadGameData = get().gameData !== null
          const stageRebuild = (candidate: CatalogCandidate) =>
            stageCatalog({
              candidate,
              expectedCache,
              reason: 'recovery',
              additions,
              removals,
              incompleteRemovalPreview,
            })
          let writeStarted = false
          const mutation = enqueueCacheMutation(async () => {
            if (requestId !== activeLoadRequestId) return { kind: 'superseded' } as const
            signal.throwIfAborted()
            if (catalogIsProtected()) {
              if (compatibleRebuild && candidate) return stageRebuild(candidate)
              if (verifiedRestore && candidate)
                return stageCatalog({
                  candidate,
                  expectedCache,
                  reason: 'reload',
                  incompleteRemovalPreview: false,
                  removals: [],
                  restoreWhenIdle: true,
                })
              if (pending?.candidate === candidate && pending) set({ pendingCatalog: pending })
              throw new Error(WORKFLOW_MESSAGE)
            }
            if (!applying) set({ isCatalogActivating: true })
            try {
              if (config.type === 'local')
                await settleOnAbort(
                  approveLocalCatalogRoot(config.path, folderGrant, config.localRootId),
                  signal,
                )
              const fingerprint =
                (restoring ? prevFingerprint : contentFingerprint) ??
                computeGameDataFingerprint(acceptedData)
              const publish = (cacheEntry: GameDataCacheEntry) => {
                const contentChanged = cacheEntry.contentFingerprint !== prevFingerprint
                const shouldHydrateMemory =
                  contentChanged || !hadGameData || get().sessionBundledSource !== null
                set({
                  gameData: shouldHydrateMemory ? effective.data : get().gameData,
                  homebrewBase: shouldHydrateMemory ? effective.base : get().homebrewBase,
                  playtestError: shouldHydrateMemory
                    ? effective.playtestError
                    : get().playtestError,
                  usingIncludedPlaytest: shouldHydrateMemory
                    ? effective.usingIncludedPlaytest
                    : get().usingIncludedPlaytest,
                  homebrewBlocked: shouldHydrateMemory ? effective.blocked : get().homebrewBlocked,
                  dataSourceConfig: acceptedConfig,
                  externalKeys: prepared?.keys,
                  catalogWarnings: catalogWarningsForDisplay(candidate),
                  ...(requestId === activeLoadRequestId
                    ? {
                        isLoading: false,
                        isBackgroundRefreshing: false,
                        isStartupRecovering: false,
                        loadProgress: null,
                      }
                    : {}),
                  lastDataChangedAt: cacheEntry.lastDataChangedAt ?? now,
                  lastContentFingerprint: cacheEntry.contentFingerprint ?? null,
                  lastUpdateCheckAt: now,
                  catalogRefreshCheck: undefined,
                  cacheStatus: 'fetched',
                  remoteStartup: null,
                  bundledUnavailable: config.type !== 'bundled' && get().bundledUnavailable,
                  sessionBundledSource: null,
                  savedContentFingerprint: cacheEntry.contentFingerprint ?? null,
                  cacheExpectation:
                    expectedCache === undefined ? undefined : cacheMetadata(cacheEntry),
                })
              }
              const effectiveFingerprint =
                effective.data === acceptedData
                  ? fingerprint
                  : computeGameDataFingerprint(effective.data)
              const activation = activateWithCharacterHistory({
                signal,
                readPrior: async () => {
                  if (expectedCache?.contentFingerprint === fingerprint) return null
                  const previous = await readCatalogActivationBasis(expectedCache ?? null)
                  if (!previous) return previous
                  const data = await projectCatalogHomebrew(previous.data, homebrew)
                  return data === previous.data
                    ? previous
                    : { ...previous, data, contentFingerprint: computeGameDataFingerprint(data) }
                },
                next: { data: effective.data, contentFingerprint: effectiveFingerprint },
                commit: (characterLibrary) => {
                  signal.throwIfAborted()
                  if (requestId !== activeLoadRequestId)
                    throw new Error('The catalog check was superseded.')
                  if (catalogIsProtected()) throw new Error(WORKFLOW_MESSAGE)
                  writeStarted = true
                  return writeGameDataCache(acceptedData, cacheIdentity, {
                    fingerprint: prevFingerprint,
                    lastDataChangedAt: prevChangedAt,
                    layerMetadata: candidate?.layerMetadata,
                    signal,
                    config: acceptedConfig,
                    externalKeys: prepared?.keys,
                    expectedCache,
                    expectedLibraryRevision: verifiedLibraryRevision,
                    characterLibrary,
                    expectedHomebrewRevision: homebrew?.revision,
                    ...(expectedCache !== undefined && { contentFingerprint: fingerprint }),
                  })
                },
                publish,
              })
              const cacheEntry = await settleOnAbort(activation, signal, () => !writeStarted)
              return {
                kind: 'applied',
                changed: cacheEntry.contentFingerprint !== prevFingerprint,
              } as const
            } catch (error) {
              if (
                error instanceof CatalogRestoreLibraryChanged &&
                candidate &&
                verifiedLibraryRevision !== undefined
              )
                return stageRebuild(candidate)
              throw error
            } finally {
              if (!applying) set({ isCatalogActivating: false })
            }
          })
          const result = await settleOnAbort(mutation, signal, () => !writeStarted)
          if (result.kind === 'applied') await rememberCheck(true, false, get().cacheExpectation)
          return result
        } catch (error) {
          // Ignore stale request failures and intentional aborts.
          if (requestId !== activeLoadRequestId) {
            return { kind: 'superseded' }
          }

          const failure = error instanceof DOMException || error instanceof Error ? error : null
          if (failure?.name === 'AbortError') {
            set({
              isLoading: false,
              isBackgroundRefreshing: false,
              isStartupRecovering: false,
              loadProgress: null,
            })
            return { kind: 'superseded' }
          }

          const message = failure?.message ?? 'Failed to load game data'
          const recorded = rememberCheck(false)
          set({
            error: message,
            errorDetails: error instanceof CatalogCheckError ? error.details : undefined,
            ...(background && get().gameData && !get().sessionBundledSource
              ? { cacheStatus: 'remote-cache' as const }
              : {}),
            isLoading: false,
            isBackgroundRefreshing: false,
            isStartupRecovering: false,
            loadProgress: null,
          })
          await recorded
          return { kind: 'rejected', message }
        } finally {
          clearTimeout(timeout)
          if (candidate !== staged?.candidate && candidate !== get().pendingCatalog?.candidate)
            releaseCatalogCandidate(candidate)
          if (
            folderGrant !== staged?.folderGrant &&
            folderGrant !== get().pendingCatalog?.folderGrant
          )
            discardLocalCatalogGrant(folderGrant)
          if (activeLoadController === controller) {
            activeLoadController = null
            if (applying) {
              activeApply = undefined
              set({ isCatalogActivating: false })
            }
            if (get().pendingCatalog?.restoreWhenIdle && !catalogIsProtected())
              resumeCatalogRestore()
          }
        }
      },

      restoreBundledData: async () => {
        if (get().isCatalogActivating) return
        const requestId = activeLoadRequestId
        const bundledSource = await resolveDefaultBundledSource()
        if (requestId !== activeLoadRequestId || get().isCatalogActivating) return
        if (!bundledSource) {
          set({
            error:
              'The Included SRD is unavailable in this copy of Tavern Born. Reinstall the app or add compatible 5etools data in Settings.',
            errorDetails: undefined,
          })
          return false
        }

        const result = await get().loadCatalog(bundledSource)
        if (result.kind === 'superseded') return
        const state = get()
        return (
          result.kind === 'applied' &&
          !state.error &&
          state.gameData !== null &&
          state.dataSourceConfig?.type === 'bundled' &&
          state.dataSourceConfig.packId === bundledSource.packId &&
          state.dataSourceConfig.packVersion === bundledSource.packVersion
        )
      },
    }),
    {
      name: GAME_DATA_SETTINGS_KEY,
      // The cache transaction owns the durable settings write.
      storage: {
        ...createIdbStorage({ allowUnreadable: true }),
        setItem: () => Promise.resolve(),
      },
      version: GAME_DATA_STORE_VERSION,
      migrate: migrateGameDataPersistedState,
      // Only persist the config — game data is cached separately in dataCache.ts.
      partialize: (state) => ({
        dataSourceConfig: state.dataSourceConfig,
        lastDataChangedAt: state.lastDataChangedAt,
        lastContentFingerprint: state.lastContentFingerprint,
        lastUpdateCheckAt: state.lastUpdateCheckAt,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true)
      },
    },
  ),
)

useGameDataStore.subscribe((state, previous) => {
  if (
    previous.catalogDraftDirty &&
    !state.catalogDraftDirty &&
    state.pendingCatalog?.restoreWhenIdle
  )
    resumeCatalogRestore()
})
