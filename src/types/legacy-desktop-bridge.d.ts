import type { BundledSrdManifestSummary } from '@/lib/5etools/bundledManifest'
import type { CatalogRequestMessage, CatalogWorkerMessage } from '@/lib/5etools/catalogProtocol'
import type { ChangelogEntry } from '@/lib/changelog'

type UpdateResult<T = null> = { success: boolean; data: T; error: string | null }
type Progress = { percentage: number; bytesPerSecond: number; total: number; transferred: number }
type Subscribe<T = void> = (callback: (value: T) => void) => () => void

// Shared renderer tests still exercise the legacy desktop bridge contract.
interface LegacyDesktopBridge {
  platform: string
  versions: { electron?: string; chrome?: string; node: string }
  selectFolder(): Promise<string | null>
  saveCharacterFile(filename: string, text: string): Promise<boolean>
  savePdfFile(filename: string, bytes: Uint8Array): Promise<boolean>
  discardLocalDataRoot(root: string): void
  approveLocalDataRoot(root: string): Promise<void>
  getBundledManifest(): Promise<BundledSrdManifestSummary>
  sendCatalogMessage(message: CatalogRequestMessage): void
  onCatalogMessage: Subscribe<CatalogWorkerMessage>
  setUnsavedChanges(value: boolean): void
  onConfirmClose: Subscribe
  forceClose(): void
  setTitleBarOverlay(color: string, symbolColor: string, height: number): void
  checkForUpdate(): Promise<UpdateResult<unknown>>
  downloadUpdate(): Promise<UpdateResult>
  openUpdateDownloadPage(): Promise<UpdateResult>
  cancelUpdate(): Promise<UpdateResult>
  installUpdate(): Promise<void>
  deferUpdate(): Promise<void>
  getUpdateStatus(): Promise<{
    status: string
    version?: string
    error?: string
    deferredInstallFailure?: { version: string; reason: string }
  }>
  setAutoCheck(enabled: boolean): Promise<void>
  getAppVersion(): Promise<string>
  getReleaseHistory(): Promise<ChangelogEntry[]>
  canPrepareTauriMigration(): Promise<boolean>
  beginTauriMigration(): Promise<string | null>
  prepareTauriMigration(token: string): Promise<boolean>
  finishTauriMigration(token: string): void
  onUpdateChecking: Subscribe
  onUpdateAvailable: Subscribe<{
    version: string
    changelog: string | null
    useReleaseDownloadPage: boolean
  }>
  onUpdateNotAvailable: Subscribe
  onUpdateError: Subscribe<{ message: string }>
  onDownloadProgress: Subscribe<Progress>
  onUpdateDownloaded: Subscribe<{ version: string }>
  onUpdateCancelled: Subscribe
}

declare global {
  interface Window {
    electronAPI: LegacyDesktopBridge
  }
}
