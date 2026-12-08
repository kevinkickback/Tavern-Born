import { Trash } from '@phosphor-icons/react'
import { useRef, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { updateCompanionCover } from '@/lib/character/companionDetails'
import {
  CUSTOM_COMPANION_SIZES,
  getSelectableManualCompanionType,
  type ManualCompanionType,
  SELECTABLE_MANUAL_COMPANION_TYPES,
  type SelectableManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import { useCharacterStore } from '@/store/characterStore'
import type { CharacterCustomCompanion } from '@/types/character'

type ManualCompanion = CharacterCustomCompanion
type CharacterDraft = { characterId: string; session: symbol }

function readCurrentCompanions(draft: CharacterDraft) {
  const state = useCharacterStore.getState()
  if (state.editSession !== draft.session || state.activeCharacter?.id !== draft.characterId) {
    return null
  }
  return state.activeCharacter.customCompanions ?? []
}

function removeCustomCompanion(draft: CharacterDraft, records: ManualCompanion[], id: string) {
  const state = useCharacterStore.getState()
  const before = state.activeCharacter
  if (state.editSession !== draft.session || before?.id !== draft.characterId) {
    return 'The character draft changed. Try again on the current character.'
  }
  state.updateCharacter(draft.characterId, {
    customCompanions: records.length ? records : undefined,
    companionCovers: updateCompanionCover(before.companionCovers, `custom:${id}`),
  })
  return useCharacterStore.getState().activeCharacter === before
    ? 'The companion changes couldn’t be applied.'
    : null
}

export function CompanionTypeField({
  id,
  value,
  onChange,
}: {
  id: string
  value?: ManualCompanionType
  onChange: (value: SelectableManualCompanionType) => void
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Companion type</Label>
      <Select
        value={getSelectableManualCompanionType(value) ?? ''}
        onValueChange={(type) => onChange(type as SelectableManualCompanionType)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Select a type" />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(SELECTABLE_MANUAL_COMPANION_TYPES).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function CompanionSizeField({
  id,
  value,
  onChange,
}: {
  id: string
  value: ManualCompanion['size']
  onChange: (value: ManualCompanion['size']) => void
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Size</Label>
      <Select value={value} onValueChange={(size) => onChange(size as ManualCompanion['size'])}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(CUSTOM_COMPANION_SIZES).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function RemoveCompanionCardButton({
  characterId,
  companion,
  onRemoved,
}: {
  characterId: string
  companion: ManualCompanion
  onRemoved: (id: string) => void
}) {
  const session = useCharacterStore((state) => state.editSession)
  const trigger = useRef<HTMLButtonElement>(null)
  const [removal, setRemoval] = useState<{ draft: CharacterDraft; companion: ManualCompanion }>()
  const [error, setError] = useState('')

  function remove() {
    if (!removal) return
    const { draft, companion: original } = removal
    const records = readCurrentCompanions(draft)
    const current = records?.find((record) => record.id === original.id)
    if (!records || !current || JSON.stringify(current) !== JSON.stringify(original)) {
      setError('This companion changed. Close this dialog and try again.')
      return
    }
    const failure = removeCustomCompanion(
      draft,
      records.filter((record) => record.id !== original.id),
      original.id,
    )
    if (failure) {
      setError(failure)
      return
    }
    setRemoval(undefined)
    onRemoved(`custom:${original.id}`)
  }

  return (
    <AlertDialog
      open={!!removal}
      onOpenChange={(open) => {
        if (!open) {
          setError('')
          setRemoval(undefined)
        }
      }}
    >
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        size="icon"
        aria-label={`Delete ${companion.name}`}
        aria-haspopup="dialog"
        className="companion-roster-tool companion-roster-delete"
        onClick={() => setRemoval({ draft: { characterId, session }, companion })}
      >
        <Trash aria-hidden />
      </Button>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          trigger.current?.focus({ preventScroll: true })
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            Remove {removal?.companion.name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            This removes the custom companion from the character draft. Save changes to keep the
            removal.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={(event) => {
              event.preventDefault()
              remove()
            }}
          >
            Remove companion
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
