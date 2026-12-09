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
import { useCommitClassChoice } from '@/hooks/character/useCommitClassChoice'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  applyClassChoiceSelectionWithGrantsCommand,
  retainSavedFeatureOptionsCommand,
} from '@/lib/character/commands/classChoiceCommands'
import { updateCompanionCover, updateCompanionDetails } from '@/lib/character/companionDetails'
import { isRegisteredCompanionSelection } from '@/lib/character/companionSelections'
import { getOptionalPoolSelectionHandle } from '@/lib/character/optionalClassPoolSelections'
import {
  CUSTOM_COMPANION_SIZES,
  getSelectableManualCompanionType,
  type ManualCompanionType,
  SELECTABLE_MANUAL_COMPANION_TYPES,
  type SelectableManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character, CharacterCustomCompanion } from '@/types/character'
import type { RosterCompanion } from './companionCovers'

type ManualCompanion = CharacterCustomCompanion
type RemovableCompanion = Extract<RosterCompanion, { kind: 'choice' | 'manual' }>

export function canRemoveCompanion(companion: RosterCompanion): companion is RemovableCompanion {
  return (
    companion.kind === 'manual' ||
    (companion.kind === 'choice' &&
      (!!companion.choice || isRegisteredCompanionSelection(companion.selection)))
  )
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
  character,
  calculation,
  companion,
  onRemoved,
}: {
  character: Character
  calculation: CharacterCalculationContext
  companion: RemovableCompanion
  onRemoved: (id: string) => void
}) {
  const commitClassChoice = useCommitClassChoice()
  const trigger = useRef<HTMLButtonElement>(null)
  const [removal, setRemoval] = useState<{
    session: symbol
    character: Character
    companion: RemovableCompanion
    sourceData: ReturnType<typeof useGameDataStore.getState>['gameData']
  }>()
  const [error, setError] = useState('')

  function remove() {
    if (!removal) return
    const state = useCharacterStore.getState()
    const before = state.activeCharacter
    const original = removal.companion
    if (!before || state.editSession !== removal.session || before !== removal.character) {
      setError('This companion changed. Close this dialog and try again.')
      return
    }
    const companionCovers = updateCompanionCover(before.companionCovers, original.id)
    try {
      if (original.kind === 'manual') {
        const records = before.customCompanions?.filter(({ id }) => id !== original.custom.id)
        state.updateCharacter(before.id, {
          customCompanions: records?.length ? records : undefined,
          companionCovers,
        })
      } else {
        if (
          !hasCurrentCharacterSourceContext(
            before,
            removal.character,
            useGameDataStore.getState().gameData,
            removal.sourceData,
          )
        )
          throw new RangeError('Source rules changed. Review the companion before removing it.')
        const registered = isRegisteredCompanionSelection(original.selection)
        const result = registered
          ? retainSavedFeatureOptionsCommand(
              before,
              before.provenance,
              original.selection.choiceId,
              [],
              calculation.classChoices,
              getOptionalPoolSelectionHandle(original.selection),
            )
          : original.choice &&
            applyClassChoiceSelectionWithGrantsCommand(
              before,
              before.provenance,
              original.choice,
              [],
              calculation.classChoices,
            )
        if (
          !result ||
          result.characterPatch.classChoiceSelections?.some(
            ({ choiceId }) => choiceId === original.selection.choiceId,
          )
        )
          throw new RangeError('This class companion selection could not be cleared.')
        commitClassChoice(before, {
          ...result,
          characterPatch: {
            ...result.characterPatch,
            companionDetails: updateCompanionDetails(before.companionDetails, original.id, {}),
            companionCovers,
          },
        })
      }
      if (useCharacterStore.getState().activeCharacter === before)
        throw new Error('The companion changes couldn’t be applied.')
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'The companion changes couldn’t be applied.',
      )
      return
    }
    setRemoval(undefined)
    onRemoved(original.id)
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
        onClick={() =>
          setRemoval({
            session: useCharacterStore.getState().editSession,
            character,
            companion,
            sourceData: useGameDataStore.getState().gameData,
          })
        }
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
            {companion.kind === 'manual'
              ? 'This removes the custom companion from the character draft. Save changes to keep the removal.'
              : 'This clears the companion choice and its dependent choices from the character draft. Choose a new companion in Class. Save changes to keep the removal.'}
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
