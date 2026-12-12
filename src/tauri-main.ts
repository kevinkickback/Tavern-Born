import { invoke } from '@tauri-apps/api/core'

async function startTauri() {
  try {
    const bytes: unknown = await invoke('read_profile_handoff')
    if (!(bytes instanceof ArrayBuffer))
      throw new Error('The character transfer response is invalid.')
    if (bytes.byteLength) {
      const { importDesktopLibraryHandoff } = await import('./lib/storage/desktopLibraryHandoff')
      const transferId = await importDesktopLibraryHandoff(bytes)
      await invoke('finish_profile_handoff', { transferId })
    }
  } catch {
    const overlay = document.getElementById('tb-pre-loader')
    const title = document.getElementById('tb-pre-loader-title')
    const status = overlay?.querySelector('.startup-status')
    overlay?.setAttribute('role', 'alert')
    if (title) title.textContent = 'Character transfer paused'
    if (status) status.textContent = 'Close this window and retry the transfer from Electron.'
    document.getElementById('tb-pre-loader-bar')?.remove()
    return
  }

  const { installWebCatalogWorker } = await import('./lib/5etools/catalogWebTransport')
  installWebCatalogWorker()
  // Importing the renderer starts the character store's hydration.
  await import('./main')
}

void startTauri()
