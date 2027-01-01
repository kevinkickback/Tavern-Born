import type {
  HomebrewPreparationInput,
  PreparedHomebrewChange,
} from '@/lib/homebrew/prepareHomebrewChange'
import type {
  BundledDataSourceConfig,
  CatalogResourceProof,
  GameData,
  GameDataSourceStack,
} from '@/types/5etools'
import type { PreparedCatalog } from './catalogCandidate'
import { CatalogCheckError } from './catalogCheckError'
import { type CatalogComparisonBasis, compareCatalog } from './catalogComparison'
import { computeGameDataFingerprintAsync } from './catalogFingerprint'
import type {
  CatalogCandidate,
  CatalogCommand,
  CatalogReply,
  CatalogRequestMessage,
  CatalogSummary,
  CatalogWorkerMessage,
} from './catalogProtocol'
import type { DataLoaderOptions } from './dataLoader'
import { fetchObservedResource, readRemoteResourceBytes } from './resourceReader'

type Progress = DataLoaderOptions['onProgress']
interface PendingRequest {
  progress: Progress
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  reads: Map<number, AbortController>
}

interface CatalogTransport {
  sendCatalogMessage(message: CatalogRequestMessage): void
  onCatalogMessage(receive: (message: CatalogWorkerMessage) => void): () => void
}

const pending = new Map<string, PendingRequest>()
let unsubscribe: (() => void) | undefined
let catalogTransport: CatalogTransport | undefined

export function registerCatalogTransport(transport: CatalogTransport | undefined) {
  if (homebrewHandle)
    getCatalogTransport()?.sendCatalogMessage({ kind: 'drop', id: homebrewHandle.workerId })
  homebrewHandle = undefined
  unsubscribe?.()
  unsubscribe = undefined
  catalogTransport = transport
}

function getCatalogTransport() {
  if (catalogTransport) return catalogTransport
  const api = window.electronAPI
  return typeof api?.sendCatalogMessage === 'function' ? api : undefined
}

async function handleMessage(message: CatalogWorkerMessage, transport: CatalogTransport) {
  if (message.kind === 'closed') {
    homebrewHandle = undefined
    if (!pending.size) {
      unsubscribe?.()
      unsubscribe = undefined
    }
    for (const request of pending.values())
      request.reject(new Error('Catalog worker stopped. Check the source again.'))
    return
  }
  const request = pending.get(message.id)
  if (!request) return

  switch (message.kind) {
    case 'progress':
      request.progress?.(message.current, message.total, message.resource)
      break
    case 'error':
      request.reject(
        message.details
          ? new CatalogCheckError(message.error, message.details)
          : new Error(message.error),
      )
      break
    case 'result':
      request.resolve(message.result)
      break
    case 'cancel-read':
      request.reads.get(message.readId)?.abort()
      break
    case 'read': {
      if (message.request.kind !== 'remote') break
      const controller = new AbortController()
      request.reads.set(message.readId, controller)
      try {
        // Chromium still owns CORS, CSP, redirects and session policy. Parse only in the worker.
        const { url, observation } = message.request
        const result = observation
          ? await fetchObservedResource(url, observation, controller.signal)
          : { response: await fetch(url, { signal: controller.signal }), stamp: undefined }
        let reply: CatalogReply
        if ('unchanged' in result) reply = { unchanged: true }
        else {
          const { response, stamp } = result
          if (response.ok) reply = { bytes: await readRemoteResourceBytes(response), stamp }
          else {
            void response.body?.cancel().catch(() => {})
            reply = { error: `HTTP ${response.status}`, status: response.status }
          }
        }
        if (!controller.signal.aborted)
          transport.sendCatalogMessage({
            kind: 'read-result',
            id: message.id,
            readId: message.readId,
            reply,
          })
      } catch (error) {
        if (!controller.signal.aborted)
          transport.sendCatalogMessage({
            kind: 'read-result',
            id: message.id,
            readId: message.readId,
            reply: { error: error instanceof Error ? error.message : String(error) },
          })
      } finally {
        request.reads.delete(message.readId)
      }
      break
    }
  }
}

export function hasCatalogWorker() {
  return getCatalogTransport() !== undefined
}

export function hasWebCatalogWorker() {
  return catalogTransport !== undefined
}

async function run<T>(
  command: CatalogCommand,
  signal: AbortSignal,
  progress?: Progress,
  retainedId?: string,
): Promise<T> {
  signal.throwIfAborted()
  const api = getCatalogTransport()
  if (!api) throw new Error('Catalog utility is unavailable.')
  const id = retainedId ?? crypto.randomUUID()
  unsubscribe ??= api.onCatalogMessage((message) => {
    void handleMessage(message, api)
  })
  const reads = new Map<number, AbortController>()
  let succeeded = false
  const abort = () => pending.get(id)?.reject(signal.reason)
  try {
    const result = await new Promise<T>((resolve, reject) => {
      pending.set(id, { progress, resolve: (value) => resolve(value as T), reject, reads })
      signal.addEventListener('abort', abort, { once: true })
      api.sendCatalogMessage({ kind: 'run', id, command })
    })
    signal.throwIfAborted()
    succeeded = true
    return result
  } finally {
    pending.delete(id)
    signal.removeEventListener('abort', abort)
    for (const controller of reads.values()) controller.abort()
    if (!retainedId || !succeeded) api.sendCatalogMessage({ kind: 'drop', id })
    if (!pending.size && !homebrewHandle) {
      unsubscribe?.()
      unsubscribe = undefined
    }
  }
}

export function prepareCatalogCandidate(
  config: PreparedCatalog['config'],
  base: GameDataSourceStack['base'] | undefined,
  signal: AbortSignal,
  progress?: Progress,
  verifiedRevision?: undefined,
  allowPartial?: boolean,
  folderGrant?: string,
): Promise<CatalogCandidate>
export function prepareCatalogCandidate(
  config: PreparedCatalog['config'],
  base: GameDataSourceStack['base'] | undefined,
  signal: AbortSignal,
  progress: Progress | undefined,
  verifiedRevision: string | CatalogResourceProof | undefined,
): Promise<CatalogCandidate | null>
export async function prepareCatalogCandidate(
  config: PreparedCatalog['config'],
  base: GameDataSourceStack['base'] | undefined,
  signal: AbortSignal,
  progress?: Progress,
  verifiedRevision?: string | CatalogResourceProof,
  allowPartial = false,
  folderGrant?: string,
): Promise<CatalogCandidate | null> {
  if (!hasCatalogWorker()) {
    if (import.meta.env.TAURI_DESKTOP || import.meta.env.DESKTOP_CATALOG_WORKER)
      throw new Error('Catalog utility is unavailable.')
    const catalog = await import('./catalogCandidate')
    return verifiedRevision
      ? catalog.checkCatalogRevision(config, base, verifiedRevision, signal, progress)
      : catalog.prepareCatalog(config, base, signal, progress, undefined, allowPartial)
  }
  const workerId = crypto.randomUUID()
  const summary = await run<CatalogSummary | null>(
    { kind: 'prepare', config, base, verifiedRevision, allowPartial, folderGrant },
    signal,
    progress,
    workerId,
  )
  if (summary) return { ...summary, workerId }
  getCatalogTransport()?.sendCatalogMessage({ kind: 'drop', id: workerId })
  return null
}

export function compareCatalogCandidate(
  candidate: CatalogCandidate,
  prior: CatalogComparisonBasis,
  signal: AbortSignal,
) {
  return 'workerId' in candidate
    ? run<ReturnType<typeof compareCatalog>>(
        { kind: 'compare', workerId: candidate.workerId, prior },
        signal,
      )
    : Promise.resolve(compareCatalog(candidate, prior))
}

export function materializeCatalogCandidate(candidate: CatalogCandidate, signal: AbortSignal) {
  return 'workerId' in candidate
    ? run<PreparedCatalog>({ kind: 'take', workerId: candidate.workerId }, signal)
    : Promise.resolve(candidate)
}

export function releaseCatalogCandidate(candidate?: CatalogCandidate) {
  if (candidate && 'workerId' in candidate)
    getCatalogTransport()?.sendCatalogMessage({ kind: 'drop', id: candidate.workerId })
}

export function loadBundledCatalog(
  config: BundledDataSourceConfig,
  signal: AbortSignal,
  progress?: Progress,
) {
  return run<{ data: GameData; contentFingerprint: string; failed: number; required: number }>(
    { kind: 'bundled', config },
    signal,
    progress,
  )
}

export function repairCatalog(
  data: GameData,
  contentFingerprint: string | undefined,
  signal: AbortSignal,
) {
  return run<{ data: GameData; contentFingerprint: string }>(
    { kind: 'repair', data, contentFingerprint },
    signal,
  )
}

// One accepted Homebrew context; never retain a handle for every edit or character.
let homebrewHandle: { base: GameData; effective: GameData; workerId: string } | undefined
export async function prepareHomebrewChangeCandidate(
  base: GameData,
  effective: GameData,
  input: HomebrewPreparationInput,
  signal: AbortSignal,
) {
  if (!hasCatalogWorker()) {
    if (import.meta.env.TAURI_DESKTOP || import.meta.env.DESKTOP_CATALOG_WORKER)
      throw new Error('Catalog utility is unavailable.')
    const { prepareHomebrewChange } = await import('@/lib/homebrew/prepareHomebrewChange')
    return {
      result: await prepareHomebrewChange(base, effective, input, signal),
      readPriorFingerprint: () =>
        input.effectiveFingerprint
          ? Promise.resolve(input.effectiveFingerprint)
          : computeGameDataFingerprintAsync(effective),
      accept() {},
      release() {},
    }
  }
  if (homebrewHandle?.base !== base || homebrewHandle.effective !== effective) {
    if (homebrewHandle)
      getCatalogTransport()?.sendCatalogMessage({ kind: 'drop', id: homebrewHandle.workerId })
    homebrewHandle = undefined
    const workerId = crypto.randomUUID()
    await run({ kind: 'homebrew-base', base, effective }, signal, undefined, workerId)
    homebrewHandle = { base, effective, workerId }
    const transport = getCatalogTransport()
    if (!transport) throw new Error('Catalog utility is unavailable.')
    unsubscribe ??= transport.onCatalogMessage((message) => {
      void handleMessage(message, transport)
    })
  }
  const parent = homebrewHandle
  const workerId = crypto.randomUUID()
  let result: PreparedHomebrewChange
  try {
    result = await run<PreparedHomebrewChange>(
      { kind: 'homebrew-change', workerId: parent.workerId, input },
      signal,
      undefined,
      workerId,
    )
  } catch (error) {
    if (homebrewHandle === parent) homebrewHandle = undefined
    if (!pending.size) {
      unsubscribe?.()
      unsubscribe = undefined
    }
    getCatalogTransport()?.sendCatalogMessage({ kind: 'drop', id: parent.workerId })
    throw error
  }
  let accepted = false
  return {
    result,
    readPriorFingerprint: () =>
      input.effectiveFingerprint
        ? Promise.resolve(input.effectiveFingerprint)
        : run<string>({ kind: 'homebrew-fingerprint', workerId: parent.workerId }, signal),
    accept() {
      if (homebrewHandle !== parent) {
        getCatalogTransport()?.sendCatalogMessage({ kind: 'drop', id: workerId })
        return
      }
      accepted = true
      homebrewHandle = { base, effective: result.data, workerId }
      getCatalogTransport()?.sendCatalogMessage({ kind: 'drop', id: parent.workerId })
    },
    release() {
      if (!accepted) getCatalogTransport()?.sendCatalogMessage({ kind: 'drop', id: workerId })
    },
  }
}

export async function warmHomebrewPreparation(signal: AbortSignal) {
  if (hasCatalogWorker()) await run({ kind: 'homebrew-warm' }, signal)
}

/** Release obsolete accepted snapshots when the authoritative base is replaced. */
export function releaseHomebrewPreparation() {
  if (homebrewHandle)
    getCatalogTransport()?.sendCatalogMessage({ kind: 'drop', id: homebrewHandle.workerId })
  homebrewHandle = undefined
  if (!pending.size) {
    unsubscribe?.()
    unsubscribe = undefined
  }
}
