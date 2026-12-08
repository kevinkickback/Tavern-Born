import { Plus } from '@phosphor-icons/react'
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
import {
  COMPANION_NAME_MAX_LENGTH,
  COMPANION_NOTES_MAX_LENGTH,
} from '@/lib/schema/companionTextLimits'
import {
  CUSTOM_COMPANION_SIZES,
  customCompanionSchema,
  MANUAL_COMPANION_TYPES,
  MAX_CUSTOM_COMPANIONS,
} from '@/lib/schema/customCompanionSchema'
import { useCharacterStore } from '@/store/characterStore'
import type { CharacterCustomCompanion } from '@/types/character'

type ManualCompanion = CharacterCustomCompanion
type CharacterDraft = { characterId: string; session: symbol }
type CustomSection = 'profile' | 'stats'

function readCurrentCompanions(draft: CharacterDraft) {
  const state = useCharacterStore.getState()
  if (state.editSession !== draft.session || state.activeCharacter?.id !== draft.characterId) {
    return null
  }
  return state.activeCharacter.customCompanions ?? []
}

function applyCustomCompanions(draft: CharacterDraft, records: ManualCompanion[]) {
  const state = useCharacterStore.getState()
  const before = state.activeCharacter
  if (state.editSession !== draft.session || before?.id !== draft.characterId) return false
  state.updateCharacter(draft.characterId, {
    customCompanions: records.length ? records : undefined,
  })
  return useCharacterStore.getState().activeCharacter !== before
}

function profileFields(record: ManualCompanion) {
  const { name, notes, size, companionType } = record
  return { name, notes, size, companionType }
}

function statFields(record: ManualCompanion) {
  const { armorClass, maxHp, walkingSpeed } = record
  return { armorClass, maxHp, walkingSpeed }
}

function readProfile(form: FormData) {
  return {
    name: String(form.get('name') ?? '').trim(),
    notes: String(form.get('notes') ?? '').trim() || undefined,
    size: form.get('size'),
    companionType: form.get('companionType'),
  }
}

function readNumber(form: FormData, field: string) {
  const value = String(form.get(field) ?? '').trim()
  return value === '' ? undefined : Number(value)
}

function readStats(form: FormData) {
  return {
    armorClass: readNumber(form, 'armorClass'),
    maxHp: readNumber(form, 'maxHp'),
    walkingSpeed: readNumber(form, 'walkingSpeed'),
  }
}

function CustomProfileFields({ companion }: { companion?: ManualCompanion }) {
  const id = useId()
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          name="name"
          required
          maxLength={COMPANION_NAME_MAX_LENGTH}
          defaultValue={companion?.name}
        />
      </div>
      <div className="grid grid-cols-1 gap-3 @min-[310px]:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-size`}>Size</Label>
          <Select name="size" defaultValue={companion?.size ?? 'M'}>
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
        <div className="space-y-2">
          <Label htmlFor={`${id}-type`}>Companion type</Label>
          <Select name="companionType" defaultValue={companion?.companionType ?? 'custom'}>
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
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-notes`}>Notes</Label>
        <Textarea
          id={`${id}-notes`}
          name="notes"
          maxLength={COMPANION_NOTES_MAX_LENGTH}
          defaultValue={companion?.notes}
        />
      </div>
    </>
  )
}

function CustomStatsFields({ companion }: { companion?: ManualCompanion }) {
  const id = useId()
  return (
    <div className="grid grid-cols-1 gap-3 @min-[365px]:grid-cols-3">
      {(
        [
          ['armorClass', 'Armor Class'],
          ['maxHp', 'Max HP'],
          ['walkingSpeed', 'Walk (ft.)'],
        ] as const
      ).map(([field, label]) => (
        <div key={field} className="space-y-2">
          <Label htmlFor={`${id}-${field}`}>{label}</Label>
          <Input
            id={`${id}-${field}`}
            name={field}
            type="number"
            min={0}
            max={Number.MAX_SAFE_INTEGER}
            defaultValue={companion?.[field]}
          />
        </div>
      ))}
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
      ...readStats(form),
    })
    if (!result.success) {
      setError('Enter a name, companion type, and valid whole numbers for any stats.')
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
      <fieldset className="min-w-0 border-t border-border pt-3">
        <legend className="pr-2 text-sm font-medium">Basic stats (optional)</legend>
        <CustomStatsFields />
      </fieldset>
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
        <Button ref={triggerRef} size="sm" className="shrink-0">
          <Plus aria-hidden /> Add companion
        </Button>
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
  onRemoved,
}: {
  characterId: string
  companion: ManualCompanion
  section: CustomSection
  onRemoved?: () => void
}) {
  const session = useCharacterStore((state) => state.editSession)
  const [error, setError] = useState('')
  const [form, setForm] = useState(() => ({ session, revision: 0 }))
  const applyButton = useRef<HTMLButtonElement>(null)
  const removeButton = useRef<HTMLButtonElement>(null)
  const [removal, setRemoval] = useState<{ draft: CharacterDraft; companion: ManualCompanion }>()
  const isProfile = section === 'profile'
  const relevant = isProfile ? profileFields : statFields
  const fieldsKey = JSON.stringify(relevant(companion))

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const draft = { characterId, session: form.session }
    const records = readCurrentCompanions(draft)
    const current = records?.find((record) => record.id === companion.id)
    if (!current || !records || JSON.stringify(relevant(current)) !== fieldsKey) {
      setError('This companion changed. Review its current details before applying edits.')
      return
    }
    const data = new FormData(event.currentTarget)
    const result = customCompanionSchema.safeParse({
      ...current,
      ...(isProfile ? readProfile(data) : readStats(data)),
    })
    if (!result.success) {
      setError(
        isProfile
          ? 'Enter a name and select a companion type.'
          : 'Enter whole numbers of zero or more.',
      )
      return
    }
    if (JSON.stringify(current) === JSON.stringify(result.data)) {
      setError('')
      return
    }
    const accepted = applyCustomCompanions(
      draft,
      records.map((record) => (record.id === current.id ? result.data : record)),
    )
    if (accepted) applyButton.current?.focus()
    setError(accepted ? '' : 'The companion edits couldn’t be applied.')
  }

  function remove() {
    if (!removal) return
    const { draft, companion: original } = removal
    const records = readCurrentCompanions(draft)
    const current = records?.find((record) => record.id === original.id)
    if (!records || !current || JSON.stringify(current) !== JSON.stringify(original)) {
      setError('This companion changed. Close this dialog and review it before removing it.')
      return
    }
    if (
      !applyCustomCompanions(
        draft,
        records.filter((record) => record.id !== original.id),
      )
    ) {
      setError('The companion couldn’t be removed.')
      return
    }
    setRemoval(undefined)
    onRemoved?.()
  }

  return (
    <>
      <form
        className="@container space-y-5 p-5"
        aria-label={isProfile ? 'Custom companion profile' : 'Custom companion stats'}
        onSubmit={submit}
      >
        <h3 className="font-display text-xl font-semibold">{isProfile ? 'Profile' : 'Stats'}</h3>
        <div className="space-y-5" key={JSON.stringify([fieldsKey, form.revision])}>
          {isProfile ? (
            <CustomProfileFields companion={companion} />
          ) : (
            <CustomStatsFields companion={companion} />
          )}
        </div>
        {error && !removal && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
          <Button ref={applyButton} type="submit">
            Apply changes
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setError('')
              setForm(({ revision }) => ({ session, revision: revision + 1 }))
            }}
          >
            Discard edits
          </Button>
          {onRemoved && (
            <Button
              ref={removeButton}
              type="button"
              variant="ghost"
              className="ml-auto text-destructive"
              onClick={() => {
                setError('')
                setRemoval({ draft: { characterId, session }, companion })
              }}
            >
              Remove companion
            </Button>
          )}
        </div>
      </form>
      {onRemoved && (
        <AlertDialog
          open={!!removal}
          onOpenChange={(open) => {
            if (!open) {
              setRemoval(undefined)
              setError('')
            }
          }}
        >
          <AlertDialogContent
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              removeButton.current?.focus()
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
      )}
    </>
  )
}
