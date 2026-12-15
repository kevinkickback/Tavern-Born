import { Channel, invoke } from '@tauri-apps/api/core'
import { useCharacterStore } from '@/store/characterStore'
import { toast } from '@/store/notificationToast'
import { commitTauriExit, isSavedDraftForExit } from './saveDraftForExit'

let promptForClose: (() => void) | undefined
let pending: string | undefined
let responding: string | undefined
let resolved: string | undefined
let prompted: string | undefined

export function onTauriClosePrompt(prompt: () => void) {
  promptForClose = prompt
  if (pending && !responding) handleCloseRequest(pending)
  return () => {
    if (promptForClose === prompt) promptForClose = undefined
  }
}

export function reportTauriCloseError(error: unknown) {
  toast.error(typeof error === 'string' ? error : 'The window could not close. Try again.')
}

export async function resolveTauriClose(
  approved: boolean,
  savedSession?: symbol,
): Promise<boolean> {
  if (responding) return false
  const id = pending
  if (!id) throw new Error('The desktop close request is unavailable.')
  responding = id
  try {
    const exit = () => invoke('resolve_window_close', { id, approved })
    if (approved) {
      const draft = useCharacterStore.getState()
      const ready = () => {
        if (savedSession) return isSavedDraftForExit(savedSession)
        const current = useCharacterStore.getState()
        return (
          current.editSession === draft.editSession &&
          current.activeCharacter === draft.activeCharacter
        )
      }
      if (!(await commitTauriExit(ready, exit))) return false
    } else {
      await exit()
    }
    resolved = id
    if (pending === id) pending = undefined
    if (prompted === id) prompted = undefined
    return true
  } finally {
    responding = undefined
    if (pending && pending !== id) {
      // Let the previous Cancel action dismiss its dialog before a new request opens one.
      const next = pending
      setTimeout(() => {
        if (pending === next && !responding) handleCloseRequest(next)
      }, 0)
    }
  }
}

function handleCloseRequest(id: string) {
  if (responding === id || resolved === id) return
  pending = id
  if (responding) return
  const draft = useCharacterStore.getState()
  if (prompted === id || draft.hasUnsavedChanges()) {
    prompted = id
    promptForClose?.()
    return
  }
  void resolveTauriClose(true, draft.editSession)
    .then((closed) => {
      if (!closed && pending === id) {
        prompted = id
        promptForClose?.()
      }
    })
    .catch(reportTauriCloseError)
}

export async function installTauriWindowClose() {
  const listener = new Channel<string>(handleCloseRequest)
  await invoke('watch_window_close', { listener })
}
