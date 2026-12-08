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
import { useAsyncAction } from '@/hooks/ui/useAsyncAction'
import { useCharacterStore } from '@/store/characterStore'
import { toast } from '@/store/notificationToast'
import { reportCharacterSaveError } from './characterSaveFeedback'

interface CharacterDraftPromptProps {
  editSession: symbol | null
  intent: 'create' | 'switch'
  busy?: boolean
  onCancel: () => void
  onContinue: () => void
  onCloseAutoFocus: (event: Event) => void
}

export function CharacterDraftPrompt({
  editSession,
  intent,
  busy = false,
  onCancel,
  onContinue,
  onCloseAutoFocus,
}: CharacterDraftPromptProps) {
  const { isPending: saving, run: runSave } = useAsyncAction()
  const { isPending: discarding, run: runDiscard } = useAsyncAction()
  const pending = busy || saving || discarding
  const switching = intent === 'switch'

  const continueIfCurrent = () => {
    if (useCharacterStore.getState().editSession === editSession) onContinue()
    else onCancel()
  }

  const save = () => {
    if (!editSession) return
    void runSave(async () => {
      const state = useCharacterStore.getState()
      if (state.editSession !== editSession) {
        onCancel()
        return
      }
      await state.saveActiveCharacter()
      const current = useCharacterStore.getState()
      if (current.editSession === editSession && current.hasUnsavedChanges()) {
        toast.error('The character has newer unsaved changes. Save again to continue.')
        return
      }
      continueIfCurrent()
    }, reportCharacterSaveError)
  }

  const discard = () => {
    if (!editSession) return
    if (switching) {
      // Keep the draft until the user completes the switch, including any content warning.
      continueIfCurrent()
      return
    }
    void runDiscard(
      async () => {
        const discarded = await useCharacterStore
          .getState()
          .discardActiveCharacterDraft(editSession)
        if (discarded) onContinue()
        else onCancel()
      },
      (error) =>
        toast.error(
          error instanceof Error ? error.message : 'Could not discard changes. Please try again.',
          { history: { title: 'Could not discard character changes' } },
        ),
    )
  }

  return (
    <AlertDialog
      open={editSession !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onCancel()
      }}
    >
      <AlertDialogContent aria-busy={pending} onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {switching
              ? 'Save changes before switching?'
              : 'Save changes before creating a character?'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {switching
              ? 'Save your changes to the current character, or discard them and switch.'
              : 'Save or discard your changes to the current character to continue to the creator.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="outline" disabled={pending} onClick={discard}>
            {discarding ? 'Discarding…' : switching ? 'Discard & switch' : 'Discard & continue'}
          </Button>
          <Button disabled={pending} onClick={save}>
            {saving ? 'Saving…' : switching ? 'Save & switch' : 'Save & continue'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
