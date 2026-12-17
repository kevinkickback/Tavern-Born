import { Channel, invoke } from '@tauri-apps/api/core'
import { create } from 'zustand'
import { toast } from '@/store/notificationToast'
import { commitTauriExit, isSavedDraftForExit, saveDraftForExit } from './saveDraftForExit'

type UpdateStatus =
  | { status: 'current' }
  | { status: 'manual'; version: string }
  | { status: 'available' | 'ready'; version: string }

type Progress = { transferred: number; total: number | null }

interface UpdateState {
  result: UpdateStatus | null
  busy: 'checking' | 'downloading' | 'cancelling' | 'installing' | null
  error: string | null
  progress: Progress | null
}

export const useTauriAppUpdates = create<UpdateState>(() => ({
  result: null,
  busy: null,
  error: null,
  progress: null,
}))

let checkedAutomatically = false

function message(error: unknown, fallback: string) {
  if (typeof error === 'string') return error
  return error instanceof Error ? error.message : fallback
}

export async function checkTauriAppUpdate(automatic = false) {
  const { getState, setState } = useTauriAppUpdates
  if (getState().busy || (automatic && checkedAutomatically)) return
  if (automatic) checkedAutomatically = true
  setState({ result: null, busy: 'checking', error: null })
  try {
    const result = await invoke<UpdateStatus>('check_app_update')
    setState({ result })
    if (automatic && (result.status === 'available' || result.status === 'manual')) {
      toast.info(`Update v${result.version} available`, {
        history: { key: `app-update:${result.version}` },
        action: {
          label: 'View',
          onClick: () => {
            window.location.hash = '/settings'
          },
        },
      })
    }
  } catch (error) {
    if (!automatic) setState({ error: message(error, 'Tavern Born could not check for updates.') })
  } finally {
    setState({ busy: null })
  }
}

export async function downloadTauriAppUpdate() {
  const { getState, setState } = useTauriAppUpdates
  const { busy, result } = getState()
  if (busy || result?.status !== 'available') return
  setState({ busy: 'downloading', error: null, progress: null })
  const progress = new Channel<Progress>((update) => setState({ progress: update }))
  try {
    setState({
      result: await invoke<UpdateStatus>('download_app_update', {
        version: result.version,
        progress,
      }),
    })
  } catch (error) {
    if (getState().busy !== 'cancelling') {
      setState({
        result: null,
        error: message(error, 'Tavern Born could not download the update.'),
      })
    }
  } finally {
    setState({ busy: null, progress: null })
  }
}

export async function cancelTauriAppUpdateDownload() {
  const { getState, setState } = useTauriAppUpdates
  if (getState().busy !== 'downloading') return
  setState({ busy: 'cancelling' })
  try {
    await invoke('cancel_app_update')
  } catch (error) {
    setState({ busy: 'downloading', error: message(error, 'The update download could not stop.') })
  }
}

export async function installTauriAppUpdate() {
  const { getState, setState } = useTauriAppUpdates
  const { busy, result } = getState()
  if (busy || result?.status !== 'ready') return
  setState({ busy: 'installing', error: null })
  try {
    const session = await saveDraftForExit()
    const installed = await commitTauriExit(
      () => isSavedDraftForExit(session),
      () => invoke('install_app_update', { version: result.version }),
    )
    if (!installed) throw new Error('Review your active character before restarting.')
  } catch (error) {
    setState({ error: message(error, 'Tavern Born could not install the update.'), busy: null })
  }
}

export async function openTauriReleaseDownloads() {
  try {
    await invoke('open_app_releases')
  } catch (error) {
    toast.error(message(error, 'The releases page could not be opened.'))
  }
}
