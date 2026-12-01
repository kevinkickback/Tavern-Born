import { useCallback, useEffect, useRef, useState } from 'react'
import { useCharacterStore } from '@/store/characterStore'

export function useInstallAppUpdate() {
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requested = useRef(false)

  const start = useCallback(async () => {
    const api = window.electronAPI
    if (!api || requested.current) return
    requested.current = true
    setInstalling(true)
    setError(null)
    try {
      const draft = useCharacterStore.getState()
      if (draft.hasUnsavedChanges()) await draft.saveActiveCharacter()
      if (useCharacterStore.getState().hasUnsavedChanges()) {
        throw new Error('Your character still has unsaved changes. Save again before restarting.')
      }
      await api.installUpdate()
    } catch (error) {
      requested.current = false
      setInstalling(false)
      setError(error instanceof Error ? error.message : 'The app could not restart.')
    }
  }, [])

  useEffect(() => {
    const protectDraft = (event: BeforeUnloadEvent) => {
      if (requested.current && useCharacterStore.getState().hasUnsavedChanges()) {
        event.preventDefault()
      }
    }
    window.addEventListener('beforeunload', protectDraft)
    return () => window.removeEventListener('beforeunload', protectDraft)
  }, [])

  return { start, installing, error }
}

export type AppUpdateInstall = ReturnType<typeof useInstallAppUpdate>
