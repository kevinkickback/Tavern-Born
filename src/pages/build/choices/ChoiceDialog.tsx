import { type ReactNode, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore } from 'zustand'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { BuildChoice } from '@/lib/character/buildChoices'
import {
  CharacterEditingContext,
  createCharacterEditingDraft,
} from '@/store/characterEditingContext'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Character } from '@/types/character'

export interface EditorProps {
  choice: BuildChoice
  character: Character
  onClose: () => void
}

export function ChoiceDialog({
  choice,
  onClose,
  onDone,
  children,
}: Pick<EditorProps, 'choice' | 'onClose'> & { onDone?: () => void; children: ReactNode }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{choice.label}</DialogTitle>
          <DialogDescription>
            {[choice.source, choice.detail].filter(Boolean).join(' · ')}
          </DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          {onDone && (
            <Button type="button" size="sm" variant="outline" onClick={onClose}>
              Cancel
            </Button>
          )}
          <Button type="button" size="sm" onClick={onDone ?? onClose}>
            {onDone ? 'Apply' : 'Done'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export type DraftEditorProps = EditorProps & { onDone: () => void }

export function DraftChoiceEditor({
  character,
  choice,
  onClose,
  initialCharacter = character,
  commit,
  children,
}: EditorProps & {
  initialCharacter?: Character
  commit?: (draft: Character) => boolean
  children: (props: DraftEditorProps) => ReactNode
}) {
  const [opening] = useState(() => ({
    character,
    data: useGameDataStore.getState().gameData,
    session: useCharacterStore.getState().editSession,
    store: createCharacterEditingDraft(initialCharacter),
  }))
  const draft = useStore(opening.store, (state) => state.activeCharacter)
  if (!draft) return null

  const onDone = () => {
    const state = useCharacterStore.getState()
    if (
      state.activeCharacter !== opening.character ||
      state.activeCharacterId !== opening.character.id ||
      state.editSession !== opening.session ||
      useGameDataStore.getState().gameData !== opening.data
    ) {
      toast.info('The character or its sources changed. Reopen this choice before editing.')
      onClose()
      return
    }
    const { activeCharacter: latestDraft, pendingHistory } = opening.store.getState()
    if (commit) {
      if (latestDraft && commit(latestDraft)) onClose()
      return
    }
    if (latestDraft && latestDraft !== opening.character) {
      // A draft can remove an optional field or return to its original selection.
      const keys = Object.keys({ ...opening.character, ...latestDraft }) as (keyof Character)[]
      const edits = keys
        .filter(
          (key) =>
            key !== 'lastModified' &&
            JSON.stringify(latestDraft[key]) !== JSON.stringify(opening.character[key]),
        )
        .map((key) => [key, latestDraft[key]])
      if (edits.length || pendingHistory.length)
        state.updateCharacter(opening.character.id, Object.fromEntries(edits), pendingHistory)
    }
    onClose()
  }
  return (
    <CharacterEditingContext.Provider value={opening.store}>
      {children({ character: draft, choice, onClose, onDone })}
    </CharacterEditingContext.Provider>
  )
}

export function ChoiceEditorFallback({ choice, onClose }: Pick<EditorProps, 'choice' | 'onClose'>) {
  return (
    <ChoiceDialog choice={choice} onClose={onClose}>
      <p className="text-sm text-muted-foreground">
        Review the saved selection and available rules on its source page.
      </p>
      <Button asChild size="sm" variant="outline" className="justify-self-start">
        <Link to={choice.destination}>Open source page</Link>
      </Button>
    </ChoiceDialog>
  )
}
