import type { CatalogCharacterLibraryUpdate } from '@/lib/storage/characterLibrarySnapshot'
import type { GameDataCacheEntry } from '@/lib/storage/dataCache'
import type { GameData } from '@/types/5etools'

interface CatalogCharacterActivation {
  /** Undefined means unknown/global changes: compare every saved character. */
  changedSources?: string[]
  signal: AbortSignal
  readPrior: () => Promise<(GameDataCacheEntry & { contentFingerprint: string }) | null>
  next: { data: GameData; contentFingerprint: string }
  commit: (library?: CatalogCharacterLibraryUpdate) => Promise<GameDataCacheEntry>
  publish: (entry: GameDataCacheEntry) => void
}

type ApplyCatalog = (activation: CatalogCharacterActivation) => Promise<GameDataCacheEntry>

// The renderer initializes the character library before its first catalog request.
let apply: ApplyCatalog = async ({ commit, publish }) => {
  const entry = await commit()
  publish(entry)
  return entry
}

export function registerCatalogCharacterActivation(handler: ApplyCatalog) {
  apply = handler
}

export function activateWithCharacterHistory(activation: CatalogCharacterActivation) {
  return apply(activation)
}
