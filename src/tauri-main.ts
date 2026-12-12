import { invoke } from '@tauri-apps/api/core'

function pauseStartup(heading: string, instruction: string) {
  const overlay = document.getElementById('tb-pre-loader')
  const title = document.getElementById('tb-pre-loader-title')
  const status = overlay?.querySelector('.startup-status')
  overlay?.setAttribute('role', 'alert')
  if (title) title.textContent = heading
  if (status) status.textContent = instruction
  document.getElementById('tb-pre-loader-bar')?.remove()
  return status
}

function offerStartupAction(heading: string, instruction: string, label: string): Promise<boolean> {
  const status = pauseStartup(heading, instruction)
  if (!status) return Promise.resolve(false)
  return new Promise((resolve) => {
    const overlay = document.getElementById('tb-pre-loader')
    status.id = 'tb-pre-loader-instructions'
    overlay?.setAttribute('role', 'alertdialog')
    overlay?.setAttribute('aria-modal', 'true')
    overlay?.setAttribute('aria-labelledby', 'tb-pre-loader-title')
    overlay?.setAttribute('aria-describedby', status.id)
    const open = document.createElement('button')
    open.type = 'button'
    open.className = 'startup-action'
    open.textContent = label
    open.addEventListener('click', () => resolve(true), { once: true })
    status.after(open)
    open.focus()
  })
}

async function canOpenWithoutTransfer(): Promise<boolean> {
  const legacy = await invoke('inspect_electron_profile').catch(() => 'uncertain')
  if (legacy === 'unsupported') return true
  if (legacy === 'absent') {
    const { hasStagedDesktopLibrary } = await import('./lib/storage/idb-storage')
    const staged = await hasStagedDesktopLibrary().catch(() => 'unreadable')
    if (staged === false) return true
    if (staged === 'unreadable') {
      return offerStartupAction(
        'Tauri library could not be checked',
        'Tauri could not check whether this library was staged for transfer. You can open it separately to review or back it up.',
        'Open Tauri library',
      )
    }
  }

  const { inspectDesktopLibraryDestination } = await import('./lib/storage/desktopLibraryHandoff')
  const destination = await inspectDesktopLibraryDestination().catch(() => 'uncertain')
  if (destination === 'transferred') return true
  if (destination === 'staged') {
    return offerStartupAction(
      'Tauri library staged for transfer',
      'Keep the Electron version installed. You can open the staged Tauri library separately to review or back it up.',
      'Open Tauri library',
    )
  }
  if (destination === 'existing') {
    return offerStartupAction(
      'Tauri library already exists',
      'Possible Electron data was found. Open this Tauri library separately to review or back it up before transferring.',
      'Open Tauri library',
    )
  }
  if (destination === 'uncertain') {
    pauseStartup(
      'Tauri library needs attention',
      'Keep both profiles. Use the Electron version to export a library backup before retrying the transfer.',
    )
    return false
  }
  return offerStartupAction(
    legacy === 'found' ? 'Electron data found' : 'Electron profile needs attention',
    'Keep the Electron version installed for a verified transfer. For manual recovery, export a library backup from Characters in Electron, then import it from Characters in Tauri.',
    'Open Tauri to import a backup',
  )
}

async function startTauri() {
  try {
    const bytes: unknown = await invoke('read_profile_handoff')
    if (!(bytes instanceof ArrayBuffer))
      throw new Error('The character transfer response is invalid.')
    if (bytes.byteLength) {
      const mode = await invoke('profile_handoff_mode')
      const library = await import('./lib/storage/desktopLibraryHandoff')
      if (mode === 'open') {
        const transferId = await library.importDesktopLibraryHandoff(bytes)
        await invoke('finish_profile_handoff', { transferId })
      } else if (mode === 'probe') {
        const candidate = await library.probeStagedDesktopLibrary(bytes)
        await invoke('finish_profile_handoff', {
          transferId: candidate?.id ?? 'empty',
          revision: candidate?.revision,
          probeDigest: candidate?.digest,
        })
        return
      } else {
        if (mode !== 'stage' && mode !== 'verify') throw new Error('Unexpected transfer mode.')
        const { id, revision } =
          mode === 'verify'
            ? await library.verifyDesktopLibraryHandoff(bytes)
            : await library.stageDesktopLibraryHandoff(bytes)
        await invoke('finish_profile_handoff', { transferId: id, revision })
        return
      }
    } else if (!(await canOpenWithoutTransfer())) {
      return
    }
  } catch {
    void invoke('abort_profile_handoff').catch(() => undefined)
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
