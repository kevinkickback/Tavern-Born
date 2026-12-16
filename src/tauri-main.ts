import { invoke } from '@tauri-apps/api/core'
import type { StageStep } from './lib/storage/desktopLibraryHandoff'
import { invokeTitleBarWindow } from './lib/tauriTitleBar'
import './styles/tauri-title-bar.css'

const userAgent = navigator.userAgent
const isMacOS = userAgent.includes('Macintosh')
const isWindows = userAgent.includes('Windows')
document.documentElement.dataset.tauriTitleBar = isWindows ? 'windows' : isMacOS ? 'macos' : 'linux'

if (document.documentElement.dataset.tauriTitleBar === 'windows') {
  const appearance = document.documentElement.dataset.appearance === 'light' ? 'light' : 'dark'
  void invokeTitleBarWindow('set_theme', appearance).catch(() => {})
}

if (document.documentElement.dataset.tauriTitleBar !== 'linux') {
  const dragRegion = document.createElement('div')
  dragRegion.className = 'startup-title-bar'
  dragRegion.setAttribute('data-tauri-drag-region', '')
  dragRegion.setAttribute('aria-hidden', 'true')
  document.getElementById('tb-pre-loader')?.prepend(dragRegion)
}

function pauseStartup(heading: string, instruction: string) {
  const overlay = document.getElementById('tb-pre-loader')
  const status = overlay?.querySelector('.startup-status')
  const notice = document.getElementById('tb-pre-loader-notice')
  if (!overlay || !status || !notice) return
  overlay.setAttribute('role', 'alert')
  overlay.classList.add('startup-paused')
  notice.textContent = heading
  notice.hidden = false
  status.textContent = instruction
  overlay.querySelector('.startup-progress-slot')?.remove()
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
    overlay?.setAttribute('aria-labelledby', 'tb-pre-loader-title tb-pre-loader-notice')
    overlay?.setAttribute('aria-describedby', status.id)
    const open = document.createElement('button')
    open.type = 'button'
    open.className = 'startup-action'
    open.textContent = label
    open.addEventListener(
      'click',
      () => {
        open.remove()
        overlay?.removeAttribute('aria-modal')
        resolve(true)
      },
      { once: true },
    )
    status.after(open)
    open.focus()
  })
}

async function inspectTransferDestination() {
  const { inspectDesktopLibraryDestination } = await import('./lib/storage/desktopLibraryHandoff')
  return inspectDesktopLibraryDestination().catch(() => 'uncertain' as const)
}

async function reconcileActivation() {
  if (isWindows) return 'none'
  const { seal, required, paused } = await invoke<{
    seal: { id: string; digest: string; revision: string } | null
    required: boolean
    paused: boolean
  }>('read_posix_activation')
  if (!seal) return paused ? 'paused' : required ? 'required' : 'none'
  const { reconcileDesktopLibraryActivation } = await import('./lib/storage/desktopLibraryHandoff')
  const { id, digest, revision } = seal
  await reconcileDesktopLibraryActivation({ id, digest, revision }, () =>
    invoke<ArrayBuffer>('read_posix_activation_frame'),
  )
  return 'reconciled'
}

async function restoreTransferPreferences(): Promise<boolean> {
  const { restorePendingDesktopLocalPreferences } = await import(
    './lib/storage/desktopLibraryHandoff'
  )
  try {
    await restorePendingDesktopLocalPreferences()
    return true
  } catch {
    pauseStartup(
      'Tauri preferences need attention',
      'Keep your profile and backup. Close and reopen Tavern Born to retry restoring your preferences.',
    )
    return false
  }
}

async function canOpenWithoutTransfer(activationRequired: boolean): Promise<boolean> {
  const { hasDesktopTransferMarkers } = await import('./lib/storage/idb-storage')
  const hasReceipt = await hasDesktopTransferMarkers().catch(() => 'unreadable' as const)
  const receiptedDestination = hasReceipt === true ? await inspectTransferDestination() : undefined
  if (receiptedDestination === 'transferred') return restoreTransferPreferences()

  const legacy = await invoke('inspect_electron_profile').catch(() => 'uncertain')
  const noLegacySource = legacy === 'absent'
  if (noLegacySource) {
    if (hasReceipt === false) return true
    if (hasReceipt === 'unreadable') {
      return offerStartupAction(
        'Tauri library could not be checked',
        'Tauri could not check the library transfer status. You can open the library separately to review or back it up.',
        'Open Tauri library',
      )
    }
  }

  const destination = receiptedDestination ?? (await inspectTransferDestination())
  if (destination === 'transferred') return restoreTransferPreferences()
  if (destination === 'staged') {
    if (activationRequired) {
      pauseStartup(
        'Tavern Born update needs to finish',
        'Close this window and retry the update. Keep your old Tavern Born and any profile backups until the update opens your characters.',
      )
      return false
    }
    return offerStartupAction(
      'Tauri library staged for transfer',
      'Keep the Electron version installed. You can open the staged Tauri library separately to review or back it up.',
      'Open Tauri library',
    )
  }
  if (destination === 'existing') {
    return offerStartupAction(
      'Tauri library already exists',
      noLegacySource
        ? 'Tauri could not verify the previous transfer. You can open this library separately to review or back it up.'
        : 'Possible Electron data was found. Open this Tauri library separately to review or back it up before transferring.',
      'Open Tauri library',
    )
  }
  if (destination === 'uncertain' || (hasReceipt === true && destination === 'empty')) {
    pauseStartup(
      'Tauri library needs attention',
      noLegacySource
        ? 'Keep the Tauri profile and any backups. If you still have your Electron profile, open it in Electron to export a library backup.'
        : 'Keep both profiles. Use the Electron version to export a library backup before retrying the transfer.',
    )
    return false
  }
  return offerStartupAction(
    'Transfer your characters and settings',
    legacy === 'found'
      ? 'Tavern Born has moved to a new framework. Run the update installer to transfer your data from the old app. The installer checks your saves before replacing the old app and keeps a backup.\n\nIf the update stops, reopen the installer. To move characters by hand, use Export library in Characters in the old app, then Import in the new app.'
      : 'Tavern Born could not check the old installation. Keep the old app and try the update installer again. If the installer still cannot transfer your data, use Export library in Characters in the old app, then Import in the new app.',
    'Open new app to import a backup',
  )
}

async function startTauri() {
  let step: 'read' | 'load' | 'transfer' | 'confirm' | StageStep = 'read'
  try {
    const bytes: unknown = await invoke('read_profile_handoff')
    if (!(bytes instanceof ArrayBuffer))
      throw new Error('The character transfer response is invalid.')
    if (bytes.byteLength) {
      step = 'load'
      const mode = await invoke('profile_handoff_mode')
      const library = await import('./lib/storage/desktopLibraryHandoff')
      step = 'transfer'
      if (mode === 'open') {
        const transferId = await library.importDesktopLibraryHandoff(bytes)
        if (!(await restoreTransferPreferences())) return
        step = 'confirm'
        await invoke('finish_profile_handoff', { transferId })
      } else if (mode === 'probe') {
        await reconcileActivation()
        const installedProbe = '{"installed":true}'
        const classifiedProbe = '{"installed":true,"classify":true}'
        if (
          bytes.byteLength === installedProbe.length ||
          bytes.byteLength === classifiedProbe.length
        ) {
          const request = new TextDecoder().decode(bytes)
          if (request === installedProbe || request === classifiedProbe) {
            const state = await library.inspectDesktopLibraryDestination()
            const classify = request === classifiedProbe && state !== 'empty' && state !== 'staged'
            await invoke('finish_profile_handoff', {
              transferId: classify || state === 'transferred' ? state : 'pending',
            })
            return
          }
        }
        const candidate = await library.probeStagedDesktopLibrary(bytes)
        step = 'confirm'
        await invoke('finish_profile_handoff', {
          transferId: candidate?.id ?? 'empty',
          revision: candidate?.revision,
          probeDigest: candidate?.digest,
        })
        return
      } else if (mode === 'publish') {
        const { id, revision } = await library.verifyDesktopLibraryHandoff(bytes, {
          requireDigest: true,
        })
        step = 'confirm'
        await invoke('finish_profile_handoff', { transferId: id, revision })
        return
      } else {
        const finish = {
          stage: (bytes: ArrayBuffer) =>
            library.stageDesktopLibraryHandoffWithDiagnostics(bytes, (stageStep) => {
              step = stageStep
            }),
          'stage-setup': (bytes: ArrayBuffer) =>
            library.stageDesktopLibraryHandoffWithDiagnostics(
              bytes,
              (stageStep) => {
                step = stageStep
              },
              true,
            ),
          verify: (bytes: ArrayBuffer) =>
            library.verifyDesktopLibraryHandoff(bytes, { allowCommitted: true }),
          promote: library.promoteDesktopLibraryHandoff,
        }
        if (mode !== 'stage' && mode !== 'stage-setup' && mode !== 'verify' && mode !== 'promote') {
          throw new Error('Unexpected transfer mode.')
        }
        const { id, revision } = await finish[mode](bytes)
        step = 'confirm'
        await invoke('finish_profile_handoff', { transferId: id, revision })
        return
      }
    } else {
      const activation = await reconcileActivation()
      if (activation === 'paused') {
        pauseStartup(
          'Tavern Born could not transfer your saves',
          'Close the old Tavern Born if it is running, then close and reopen this AppImage. Keep the old AppImage and your profiles so you can retry.',
        )
        return
      }
      const ready =
        activation === 'reconciled'
          ? await restoreTransferPreferences()
          : await canOpenWithoutTransfer(activation === 'required')
      if (!ready) return
    }
  } catch {
    void invoke('abort_profile_handoff', { step }).catch(() => undefined)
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
    const { openTauriExternalLink } = await import('./components/layout/tauriExternalLinks')
    document.addEventListener('click', openTauriExternalLink)
    document.addEventListener('auxclick', openTauriExternalLink)
    const { mountTauriTitleBar } = await import('./components/layout/TauriTitleBar')
    await import('./main')
    mountTauriTitleBar()
  } catch {
    pauseStartup('Tavern Born could not start', 'Close this window and reopen Tavern Born.')
  }
}

void startTauri()
