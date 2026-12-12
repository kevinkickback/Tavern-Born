import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { isSavedDraftForExit, saveDraftForExit } from '@/hooks/saveDraftForExit'
import { useCharacterStore, withStableCharacterLibrary } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'

type TransferChoice = 'prepare' | 'save' | 'discard'
type TransferPhase = 'confirm' | 'saving' | 'verifying' | 'verified' | 'failed'

function useMigrationAvailable() {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    void window.electronAPI?.canPrepareTauriMigration?.().then(setAvailable, () => undefined)
  }, [])
  return available
}

export function TauriMigrationLink() {
  const available = useMigrationAvailable()
  return available ? (
    <Button variant="outline" asChild>
      <Link to="/settings">Prepare Tauri transfer</Link>
    </Button>
  ) : null
}

export function TauriMigrationAction() {
  const available = useMigrationAvailable()
  const [request, setRequest] = useState<{ session: symbol; dirty: boolean } | null>(null)
  const [phase, setPhase] = useState<TransferPhase>('confirm')
  const [failure, setFailure] = useState('')
  const busy = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const protectCatalog = useGameDataStore((state) => state.protectCatalog)
  const hasSavedRecords = useCharacterStore(
    ({ characters, unsupportedCharacters }) =>
      characters.length > 0 || unsupportedCharacters.length > 0,
  )
  const open = request !== null

  useLayoutEffect(() => {
    if (open) return protectCatalog()
  }, [open, protectCatalog])

  const openTransfer = () => {
    const draft = useCharacterStore.getState()
    setPhase('confirm')
    setRequest({ session: draft.editSession, dirty: draft.hasUnsavedChanges() })
  }

  const prepare = async (choice: TransferChoice) => {
    if (!request || busy.current) return
    busy.current = true
    setPhase(choice === 'save' ? 'saving' : 'verifying')
    const api = window.electronAPI
    let token: string | null = null
    const draftChanged = 'The draft changed. Review it and try again.'
    try {
      token = await api.beginTauriMigration()
      if (!token) throw new Error('Tavern Born is busy. Try again.')
      const draft = useCharacterStore.getState()
      let session = request.session
      if (draft.editSession !== session) throw new Error(draftChanged)
      if (choice === 'save') {
        try {
          session = await saveDraftForExit()
        } catch {
          throw new Error('The draft could not be saved. Your changes are still open.')
        }
      } else if (choice === 'discard' && draft.hasUnsavedChanges()) {
        if (
          !draft.activeCharacter ||
          !(await draft.discardActiveCharacterDraft(session, draft.activeCharacter))
        ) {
          throw new Error(draftChanged)
        }
        const current = useCharacterStore.getState()
        if (current.activeCharacterId !== draft.activeCharacterId) throw new Error(draftChanged)
        session = current.editSession
      }

      setPhase('verifying')
      const reservation = token
      await withStableCharacterLibrary(async () => {
        if (!isSavedDraftForExit(session)) throw new Error(draftChanged)
        const verified = await api.prepareTauriMigration(reservation)
        if (!isSavedDraftForExit(session)) throw new Error(draftChanged)
        if (!verified) {
          throw new Error('Verification failed. Your saved library is still in Electron.')
        }
      })
      setPhase('verified')
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : 'The library transfer could not be verified.',
      )
      setPhase('failed')
    } finally {
      if (token) api.finishTauriMigration(token)
      busy.current = false
    }
  }

  if (!available) return null

  const preparing = phase === 'saving' || phase === 'verifying'
  const titles = {
    confirm: request?.dirty
      ? 'Save changes before preparing the transfer?'
      : 'Prepare library transfer?',
    saving: 'Saving your draft',
    verifying: 'Verifying library transfer',
    verified: 'Library transfer verified',
    failed: 'Library transfer paused',
  }
  const descriptions = {
    confirm: request?.dirty
      ? 'Save or discard your draft before verifying the transfer.'
      : 'Back up your character library and verify it in Tauri.',
    saving: 'Waiting for the save to finish.',
    verifying: 'Backing up the library and checking it in Tauri.',
    verified: 'Tauri verified your backed-up characters and recovery records.',
    failed: failure,
  }

  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-sm font-medium">Tauri migration</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {hasSavedRecords
            ? 'Back up your library for the new desktop app.'
            : 'Save a character to prepare a transfer.'}
        </p>
      </div>
      <Button
        ref={trigger}
        variant="outline"
        size="sm"
        disabled={!hasSavedRecords}
        onClick={openTransfer}
      >
        Prepare transfer
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !busy.current) setRequest(null)
        }}
      >
        <AlertDialogContent
          aria-busy={preparing}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{titles[phase]}</AlertDialogTitle>
            <AlertDialogDescription aria-live="polite">
              {descriptions[phase]}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={preparing}>
              {phase === 'verified' ? 'Done' : phase === 'failed' ? 'Close' : 'Cancel'}
            </AlertDialogCancel>
            {phase === 'confirm' &&
              (request?.dirty ? (
                <>
                  <Button variant="outline" onClick={() => void prepare('discard')}>
                    Discard & prepare
                  </Button>
                  <Button onClick={() => void prepare('save')}>Save & prepare</Button>
                </>
              ) : (
                <Button onClick={() => void prepare('prepare')}>Prepare transfer</Button>
              ))}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
