import { Info, Trash } from '@phosphor-icons/react'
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type {
  CompanionEditSession,
  CompanionMutations,
} from '@/hooks/character/useCompanionMutations'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import type { RemovableCompanion } from '@/lib/character/commands/companionCommands'
import {
  CUSTOM_COMPANION_SIZES,
  getSelectableManualCompanionType,
  type ManualCompanionType,
  SELECTABLE_MANUAL_COMPANION_TYPES,
  type SelectableManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import type { Character, CharacterCustomCompanion } from '@/types/character'

type ManualCompanion = CharacterCustomCompanion

export function CompanionFieldHelp({ label, text }: { label: string; text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-5 text-muted-foreground"
          aria-label={`About ${label}`}
        >
          <Info aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={6}
        className="z-[60] max-w-64 data-[state=closed]:animate-none"
      >
        {text}
      </TooltipContent>
    </Tooltip>
  )
}

export function CompanionTypeField({
  id,
  value,
  onChange,
  required,
  errorId,
}: {
  id: string
  value?: ManualCompanionType
  onChange: (value: SelectableManualCompanionType) => void
  required?: boolean
  errorId?: string
}) {
  return (
    <div className="space-y-2">
      <div className="flex min-h-5 items-center gap-1">
        <Label htmlFor={id}>Companion type</Label>
        <CompanionFieldHelp
          label="companion type"
          text="Feature-granted companions, like the Steel Defender, join the roster automatically."
        />
      </div>
      <Select
        value={getSelectableManualCompanionType(value) ?? ''}
        onValueChange={(type) => onChange(type as SelectableManualCompanionType)}
      >
        <SelectTrigger
          id={id}
          className="w-full"
          aria-required={required}
          aria-invalid={!!errorId}
          aria-describedby={errorId}
        >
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
  mutations,
  onRemoved,
}: {
  character: Character
  calculation: CharacterCalculationContext
  companion: RemovableCompanion
  mutations: CompanionMutations
  onRemoved: (id: string) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [removal, setRemoval] = useState<{
    opening: CompanionEditSession
    companion: RemovableCompanion
  }>()
  const [error, setError] = useState('')

  function remove() {
    if (!removal) return
    const original = removal.companion
    try {
      mutations.remove(removal.opening, original.id)
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'The companion changes couldn’t be applied.',
      )
      return
    }
    setRemoval(undefined)
    if (original.kind !== 'reference') onRemoved(original.id)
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
        aria-label={
          companion.kind === 'reference'
            ? `Discard setup for ${companion.name}`
            : `Delete ${companion.name}`
        }
        aria-haspopup="dialog"
        className="companion-roster-tool companion-roster-delete"
        onClick={() =>
          setRemoval({
            opening: mutations.begin(character, calculation),
            companion,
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
            {companion.kind === 'reference' ? 'Discard setup for' : 'Remove'}{' '}
            {removal?.companion.name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {companion.kind === 'manual'
              ? 'This removes the custom companion from the character draft. Save changes to keep the removal.'
              : companion.kind === 'reference'
                ? 'This clears your edits and artwork from the reference. The character keeps the feature and its selected form. Save the character to keep this change.'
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
            {companion.kind === 'reference' ? 'Discard setup' : 'Remove companion'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
