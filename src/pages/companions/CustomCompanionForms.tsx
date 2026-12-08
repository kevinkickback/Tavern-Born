import { Plus, Trash } from '@phosphor-icons/react'
import { type FormEvent, type Ref, useId, useRef, useState } from 'react'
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { updateCompanionCover } from '@/lib/character/companionDetails'
import {
  COMPANION_NAME_MAX_LENGTH,
  COMPANION_NOTES_MAX_LENGTH,
} from '@/lib/schema/companionTextLimits'
import {
  CUSTOM_COMPANION_SIZES,
  customCompanionSchema,
  MANUAL_COMPANION_TYPES,
  MAX_CUSTOM_COMPANIONS,
  type ManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import { useCharacterStore } from '@/store/characterStore'
import type { CharacterCustomCompanion } from '@/types/character'
import { useCompanionLiveField } from './useCompanionLiveField'

type ManualCompanion = CharacterCustomCompanion
type CharacterDraft = { characterId: string; session: symbol }
type CustomSection = 'profile' | 'stats'
type EditManualCompanion = (patch: Partial<Omit<ManualCompanion, 'id'>>) => boolean
type ManualStat = 'armorClass' | 'maxHp' | 'walkingSpeed'

function readCurrentCompanions(draft: CharacterDraft) {
  const state = useCharacterStore.getState()
  if (state.editSession !== draft.session || state.activeCharacter?.id !== draft.characterId) {
    return null
  }
  return state.activeCharacter.customCompanions ?? []
}

function applyCustomCompanions(
  draft: CharacterDraft,
  records: ManualCompanion[],
  removedId?: string,
) {
  const state = useCharacterStore.getState()
  const before = state.activeCharacter
  if (state.editSession !== draft.session || before?.id !== draft.characterId) return false
  state.updateCharacter(draft.characterId, {
    customCompanions: records.length ? records : undefined,
    ...(removedId && {
      companionCovers: updateCompanionCover(before.companionCovers, `custom:${removedId}`),
    }),
  })
  return useCharacterStore.getState().activeCharacter !== before
}

function readProfile(form: FormData) {
  return {
    name: String(form.get('name') ?? '').trim(),
    notes: String(form.get('notes') ?? '').trim() || undefined,
    size: form.get('size'),
    companionType: form.get('companionType'),
  }
}

function CustomProfileFields({
  companion,
  onEdit,
}: {
  companion?: ManualCompanion
  onEdit?: EditManualCompanion
}) {
  const id = useId()
  const name = useCompanionLiveField(
    companion?.name ?? '',
    (value) => onEdit?.({ name: value }) ?? true,
  )
  const notes = useCompanionLiveField(
    companion?.notes ?? '',
    (value) => onEdit?.({ notes: value.trim() || undefined }) ?? true,
  )

  return (
    <>
      <div className="companion-form-fields grid grid-cols-1 gap-3">
        <div className="space-y-2">
          <Label htmlFor={`${id}-type`}>Companion type</Label>
          <Select
            name="companionType"
            defaultValue="custom"
            value={onEdit ? (companion?.companionType ?? 'custom') : undefined}
            onValueChange={(value) => onEdit?.({ companionType: value as ManualCompanionType })}
          >
            <SelectTrigger id={`${id}-type`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(MANUAL_COMPANION_TYPES).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-size`}>Size</Label>
          <Select
            name="size"
            defaultValue="M"
            value={onEdit ? companion?.size : undefined}
            onValueChange={(value) => onEdit?.({ size: value as ManualCompanion['size'] })}
          >
            <SelectTrigger id={`${id}-size`} className="w-full">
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
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          name="name"
          required
          maxLength={COMPANION_NAME_MAX_LENGTH}
          aria-describedby={name['aria-invalid'] ? `${id}-name-error` : undefined}
          {...(onEdit ? name : {})}
        />
        {name['aria-invalid'] && (
          <p id={`${id}-name-error`} className="text-sm text-destructive">
            Enter a name.
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-notes`}>Notes</Label>
        <Textarea
          id={`${id}-notes`}
          name="notes"
          maxLength={COMPANION_NOTES_MAX_LENGTH}
          {...(onEdit ? notes : {})}
        />
      </div>
    </>
  )
}

function CustomStatField({
  field,
  label,
  value,
  onEdit,
}: {
  field: ManualStat
  label: string
  value?: number
  onEdit: EditManualCompanion
}) {
  const id = useId()
  const live = useCompanionLiveField(value?.toString() ?? '', (text) =>
    onEdit({ [field]: text === '' ? undefined : Number(text) }),
  )

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={field}
        type="number"
        min={0}
        max={Number.MAX_SAFE_INTEGER}
        aria-describedby={live['aria-invalid'] ? `${id}-error` : undefined}
        {...live}
      />
      {live['aria-invalid'] && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          Enter a whole number of zero or more.
        </p>
      )}
    </div>
  )
}

function NewCustomCompanionForm({
  characterId,
  onCancel,
  onCreated,
}: {
  characterId: string
  onCancel: () => void
  onCreated: (id: string) => void
}) {
  const [draft] = useState(() => ({
    characterId,
    session: useCharacterStore.getState().editSession,
  }))
  const [error, setError] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const records = readCurrentCompanions(draft)
    if (!records) {
      setError('The character draft changed. Reopen Add companion and try again.')
      return
    }
    if (records.length >= MAX_CUSTOM_COMPANIONS) {
      setError(`A character can have up to ${MAX_CUSTOM_COMPANIONS} custom companions.`)
      return
    }
    const form = new FormData(event.currentTarget)
    const result = customCompanionSchema.safeParse({
      id: crypto.randomUUID(),
      ...readProfile(form),
    })
    if (!result.success) {
      setError('Enter a name and select a companion type and size.')
      return
    }
    if (!applyCustomCompanions(draft, [...records, result.data])) {
      setError('The companion couldn’t be added. Your entries are still here.')
      return
    }
    onCreated(`custom:${result.data.id}`)
  }

  return (
    <form className="@container space-y-4" onSubmit={submit}>
      <CustomProfileFields />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit">Add companion</Button>
      </DialogFooter>
    </form>
  )
}

export function AddCompanionModal({
  characterId,
  onCreated,
  triggerRef,
}: {
  characterId: string
  onCreated: (id: string) => void
  triggerRef: Ref<HTMLButtonElement>
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button ref={triggerRef} type="button" className="companion-roster-add-card">
          <Plus aria-hidden />
          <span>Add companion</span>
        </button>
      </DialogTrigger>
      <DialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          title.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1}>
            Add companion
          </DialogTitle>
          <DialogDescription>Manual companions are available to every character.</DialogDescription>
        </DialogHeader>
        <NewCustomCompanionForm
          characterId={characterId}
          onCancel={() => setOpen(false)}
          onCreated={(id) => {
            setOpen(false)
            onCreated(id)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

export function CustomCompanionEditorForm({
  characterId,
  companion,
  section,
}: {
  characterId: string
  companion: ManualCompanion
  section: CustomSection
}) {
  const session = useCharacterStore((state) => state.editSession)
  const isProfile = section === 'profile'

  function edit(patch: Partial<Omit<ManualCompanion, 'id'>>) {
    const draft = { characterId, session }
    const records = readCurrentCompanions(draft)
    const current = records?.find(({ id }) => id === companion.id)
    if (!records || !current) return false

    const result = customCompanionSchema.safeParse({ ...current, ...patch })
    if (!result.success) return false
    if (JSON.stringify(current) === JSON.stringify(result.data)) return true

    return applyCustomCompanions(
      draft,
      records.map((record) => (record.id === current.id ? result.data : record)),
    )
  }

  return (
    <section
      className="@container space-y-5 p-5"
      aria-label={isProfile ? 'Custom companion profile' : 'Custom companion stats'}
    >
      <h3 className="text-xl font-semibold">{isProfile ? 'Profile' : 'Stats'}</h3>
      {isProfile ? (
        <CustomProfileFields companion={companion} onEdit={edit} />
      ) : (
        <div className="companion-manual-stats grid grid-cols-1 gap-3">
          <CustomStatField
            field="armorClass"
            label="Armor Class"
            value={companion.armorClass}
            onEdit={edit}
          />
          <CustomStatField field="maxHp" label="Max HP" value={companion.maxHp} onEdit={edit} />
          <CustomStatField
            field="walkingSpeed"
            label="Walk (ft.)"
            value={companion.walkingSpeed}
            onEdit={edit}
          />
        </div>
      )}
    </section>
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
    if (
      !applyCustomCompanions(
        draft,
        records.filter((record) => record.id !== original.id),
        original.id,
      )
    ) {
      setError('The companion couldn’t be removed.')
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
        className="companion-roster-delete"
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
