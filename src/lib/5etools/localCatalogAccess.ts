export interface LocalFolderSelection {
  path: string
  grant: string
  rootId?: string
}

interface LocalCatalogAccess {
  pick(): Promise<LocalFolderSelection | null>
  discard(grant: string): void
  approve(path: string, grant?: string, rootId?: string): Promise<void>
}

let nativeAccess: LocalCatalogAccess | undefined

export function registerLocalCatalogAccess(access: LocalCatalogAccess) {
  nativeAccess = access
}

export async function pickLocalCatalogFolder() {
  if (import.meta.env.TAURI_DESKTOP && nativeAccess) return nativeAccess.pick()
  const select = window.electronAPI?.selectFolder
  if (!select) throw new Error('Folder selection is only available in the desktop app.')
  const path = await select()
  return path ? { path, grant: path } : null
}

export function discardLocalCatalogGrant(grant?: string) {
  if (!grant) return
  if (import.meta.env.TAURI_DESKTOP && nativeAccess) nativeAccess.discard(grant)
  else window.electronAPI?.discardLocalDataRoot?.(grant)
}

export async function approveLocalCatalogRoot(path: string, grant?: string, rootId?: string) {
  if (import.meta.env.TAURI_DESKTOP && nativeAccess) await nativeAccess.approve(path, grant, rootId)
  else await window.electronAPI?.approveLocalDataRoot?.(path)
}
