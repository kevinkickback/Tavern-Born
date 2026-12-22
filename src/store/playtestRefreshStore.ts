import { get, set } from 'idb-keyval'
import { create } from 'zustand'
import type { GameData } from '@/types/5etools'
import type { PlaytestSnapshot } from '@/types/playtest'
import { useGameDataStore } from './gameDataStore'

const checkKey = 'tb:playtest-remote-check'
const totalTimeout = 30_000
const day = 86_400_000
const failureRetry = 15 * 60_000

export interface PlaytestReview {
  basis: GameData
  revision: string | null
  snapshot?: PlaytestSnapshot
  result: GameData
}

interface CheckReceipt {
  url: string
  fingerprint: string | undefined
  at: string
  failed: boolean
  changed?: boolean
}

type CheckResult = 'current' | 'staged' | 'failed' | undefined
interface PlaytestRefreshState {
  checking: boolean
  receipt?: CheckReceipt
  error?: string
  pending?: PlaytestReview
  check: (automatic?: boolean) => Promise<CheckResult>
  dismiss: (snooze?: boolean) => void
}

export function samePlaytestContent(previous?: PlaytestSnapshot, next?: PlaytestSnapshot) {
  return Boolean(
    previous &&
      next &&
      previous.fingerprint &&
      previous.fingerprint === next.fingerprint &&
      previous.folder === next.folder &&
      previous.remote?.url === next.remote?.url,
  )
}

export const usePlaytestRefreshStore = create<PlaytestRefreshState>((update, state) => ({
  checking: false,
  dismiss: (snooze) => {
    const { pending, receipt } = state()
    if (snooze && pending && receipt?.changed) {
      const dismissed = { ...receipt, changed: false }
      update({ receipt: dismissed })
      void set(checkKey, dismissed).catch(() => {})
    }
    update({ pending: undefined })
  },
  check: async (automatic = false) => {
    const current = useGameDataStore.getState()
    const basis = current.gameData
    const library = current.homebrewLibrary
    const installed = library?.playtest
    if (
      !basis ||
      !installed?.remote ||
      !current.cacheExpectation ||
      !library ||
      current.sessionBundledSource ||
      current.isLoading ||
      current.isCatalogActivating ||
      current.isBackgroundRefreshing ||
      current.pendingCatalog ||
      state().checking
    )
      return
    if (state().pending?.basis === basis && state().pending?.revision === library.revision)
      return 'staged'

    const url = installed.remote.url
    const fingerprint = installed.fingerprint
    const stillCurrent = () => {
      const active = useGameDataStore.getState()
      return (
        active.gameData === basis &&
        active.homebrewLibrary === library &&
        active.cacheExpectation === current.cacheExpectation &&
        !active.pendingCatalog
      )
    }
    update({ checking: true })
    try {
      const saved = await get<CheckReceipt>(checkKey).catch(() => undefined)
      if (!stillCurrent()) return
      const previous = saved?.url === url && saved.fingerprint === fingerprint ? saved : undefined
      if (previous) update({ receipt: previous })
      const checkedAt = previous?.at ?? installed.updatedAt
      if (
        automatic &&
        !previous?.changed &&
        checkedAt &&
        Date.now() - Date.parse(checkedAt) < (previous?.failed ? failureRetry : day)
      )
        return
      update({ error: undefined })
      const { previewRemotePlaytest } = await import('@/lib/5etools/playtestCatalog')
      const snapshot = await previewRemotePlaytest(url, AbortSignal.timeout(totalTimeout))
      if (!stillCurrent()) return
      const unchanged = samePlaytestContent(installed, snapshot)
      const result = unchanged ? undefined : await current.previewPlaytest(basis, snapshot)
      if (!stillCurrent()) return
      const receipt: CheckReceipt = {
        url,
        fingerprint,
        at: new Date().toISOString(),
        failed: false,
        changed: !!result,
      }
      await set(checkKey, receipt).catch(() => {})
      if (!stillCurrent()) return
      update({
        receipt,
        pending: result ? { basis, revision: library.revision, snapshot, result } : undefined,
      })
      return result ? 'staged' : 'current'
    } catch (error) {
      if (!stillCurrent()) return
      const receipt: CheckReceipt = { url, fingerprint, at: new Date().toISOString(), failed: true }
      await set(checkKey, receipt).catch(() => {})
      if (!stillCurrent()) return
      update({
        receipt,
        error: error instanceof Error ? error.message : 'Could not check Playtest Data.',
      })
      return 'failed'
    } finally {
      update({ checking: false })
    }
  },
}))

useGameDataStore.subscribe((current) => {
  const { pending } = usePlaytestRefreshStore.getState()
  if (
    pending &&
    (pending.basis !== current.gameData || pending.revision !== current.homebrewLibrary?.revision)
  )
    usePlaytestRefreshStore.getState().dismiss()
})
