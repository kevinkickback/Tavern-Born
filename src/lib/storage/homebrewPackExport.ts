import type { InstalledHomebrewPack } from '@/types/homebrew'
import { downloadFile, safeFilenameBase } from './fileDownload'

/** Export the original document, including retained and reference-only content. */
export async function exportHomebrewPack(pack: InstalledHomebrewPack) {
  const filename = `${safeFilenameBase(pack.filename.replace(/\.json$/i, '').slice(0, 240), 'homebrew')}.json`
  if (import.meta.env.TAURI_DESKTOP) {
    const { saveTauriExport } = await import('./tauriFileExport')
    return saveTauriExport(filename, pack.document)
  }
  downloadFile(filename, new Blob([pack.document], { type: 'application/json' }))
  return true
}
