import { invoke } from '@tauri-apps/api/core'

function pauseStartup(heading: string, instruction: string) {
  const overlay = document.getElementById('tb-pre-loader')
  const title = document.getElementById('tb-pre-loader-title')
  const status = overlay?.querySelector('.startup-status')
  overlay?.setAttribute('role', 'alert')
  if (title) title.textContent = heading
  if (status) status.textContent = instruction
  document.getElementById('tb-pre-loader-bar')?.remove()
}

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
    pauseStartup(
      'Character transfer paused',
      'Close this window and retry the transfer from Electron.',
    )
    return
  }

  const { installTauriCatalog } = await import('./lib/5etools/tauriCatalog')
  installTauriCatalog()
  try {
    const { installTauriWindowClose } = await import('./hooks/tauriWindowClose')
    await installTauriWindowClose()
    await import('./main')
  } catch {
    pauseStartup('Tavern Born could not start', 'Close this window and reopen Tavern Born.')
  }
}

void startTauri()
