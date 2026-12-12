import { contextBridge, type IpcRendererEvent, ipcRenderer } from 'electron'
import type { BundledSrdManifestSummary } from '@/lib/5etools/bundledManifest'
import type { CatalogRequestMessage, CatalogWorkerMessage } from '@/lib/5etools/catalogProtocol'
import type { ChangelogEntry } from '@/lib/changelog'
import type { UpdateEventPayloads, UpdateSignal } from './updateEvents'
import type { UpdateStatus } from './updateManager'

function onIpcEvent(channel: 'app:confirmClose' | UpdateSignal, callback: () => void): () => void {
  const listener = () => callback()
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

function subscribeToUpdate<Channel extends keyof UpdateEventPayloads>(channel: Channel) {
  return (callback: (data: UpdateEventPayloads[Channel]) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, data: UpdateEventPayloads[Channel]) =>
      callback(data)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
}

interface UpdateResult<Data = null> {
  success: boolean
  data: Data
  error: string | null
}

const electronAPI = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  selectFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:selectFolder'),
  saveCharacterFile: (filename: string, text: string): Promise<boolean> =>
    ipcRenderer.invoke('character:save-file', filename, text),
  savePdfFile: (filename: string, bytes: Uint8Array): Promise<boolean> =>
    ipcRenderer.invoke('pdf:save-file', filename, bytes),
  discardLocalDataRoot: (root: string): void => ipcRenderer.send('fs:discardDataRoot', root),
  approveLocalDataRoot: (root: string): Promise<void> =>
    ipcRenderer.invoke('fs:approveDataRoot', root),
  getBundledManifest: (): Promise<BundledSrdManifestSummary> =>
    ipcRenderer.invoke('resources:getBundledManifest'),
  sendCatalogMessage: (message: CatalogRequestMessage): void =>
    ipcRenderer.send('catalog:message', message),
  onCatalogMessage: (callback: (message: CatalogWorkerMessage) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, message: CatalogWorkerMessage) => callback(message)
    ipcRenderer.on('catalog:event', listener)
    return () => ipcRenderer.removeListener('catalog:event', listener)
  },
  setUnsavedChanges: (value: boolean) => ipcRenderer.send('state:setUnsavedChanges', value),
  onConfirmClose: (callback: () => void) => onIpcEvent('app:confirmClose', callback),
  forceClose: () => ipcRenderer.send('app:forceClose'),
  setTitleBarOverlay: (color: string, symbolColor: string, height: number) =>
    ipcRenderer.send('window:set-title-bar-overlay', { color, symbolColor, height }),

  checkForUpdate: (): Promise<UpdateResult<unknown>> => ipcRenderer.invoke('update:check'),
  downloadUpdate: (): Promise<UpdateResult> => ipcRenderer.invoke('update:download'),
  openUpdateDownloadPage: (): Promise<UpdateResult> =>
    ipcRenderer.invoke('update:open-download-page'),
  cancelUpdate: (): Promise<UpdateResult> => ipcRenderer.invoke('update:cancel'),
  installUpdate: (): Promise<void> => ipcRenderer.invoke('update:install'),
  deferUpdate: (): Promise<void> => ipcRenderer.invoke('update:defer'),
  getUpdateStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke('update:status'),
  setAutoCheck: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke('update:set-auto-check', enabled),
  getAppVersion: (): Promise<string> => ipcRenderer.invoke('update:get-version'),
  getReleaseHistory: (): Promise<ChangelogEntry[]> =>
    ipcRenderer.invoke('update:get-release-history'),
  canPrepareTauriMigration: (): Promise<boolean> => ipcRenderer.invoke('migration:available'),
  beginTauriMigration: (): Promise<string | null> => ipcRenderer.invoke('migration:begin'),
  prepareTauriMigration: (token: string): Promise<boolean> =>
    ipcRenderer.invoke('migration:prepare', token),
  finishTauriMigration: (token: string): void => ipcRenderer.send('migration:finish', token),

  onUpdateChecking: (callback: () => void) => onIpcEvent('update-checking', callback),
  onUpdateAvailable: subscribeToUpdate('update-available'),
  onUpdateNotAvailable: (callback: () => void) => onIpcEvent('update-not-available', callback),
  onUpdateError: subscribeToUpdate('update-error'),
  onDownloadProgress: subscribeToUpdate('download-progress'),
  onUpdateDownloaded: subscribeToUpdate('update-downloaded'),
  onUpdateCancelled: (callback: () => void) => onIpcEvent('update-cancelled', callback),
}

contextBridge.exposeInMainWorld('electronAPI', electronAPI)

declare global {
  interface Window {
    electronAPI: typeof electronAPI
  }
}
