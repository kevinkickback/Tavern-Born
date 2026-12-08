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
import { ImageFramingSliders } from '@/components/ui/ImageFramingSliders'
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
import { WorkspacePaneHeader } from '@/components/workspace/WorkspacePaneHeader'
import { buildCreatureChoiceSummary } from '@/lib/5etools/creatureStatBlock'
import { getNumericCreatureArmorClass } from '@/lib/calculations/classicCompanion'
import { updateCompanionCover } from '@/lib/character/companionDetails'
import { getCompanionPreset, getCompanionPresetOptions } from '@/lib/character/companionPresets'
import type { CompanionCover, CompanionCoverAssignment } from '@/lib/schema/companionCoverIds'
import type { CompanionPresetId } from '@/lib/schema/companionPresetIds'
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
import { useCharacterStore, validateCharacterData } from '@/store/characterStore'
import type { CharacterCustomCompanion, OriginSystem } from '@/types/character'
import { CompanionCardFrame } from './CompanionCardFrame'
import { CompanionCoverOptions } from './CompanionCoverPicker'
import {
  createCompanionCoverAssignment,
  DEFAULT_COMPANION_COVER_TRANSFORM,
  getManualCompanionCover,
} from './companionCovers'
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
  coverEdit?: { id: string; cover?: CompanionCoverAssignment },
) {
  const state = useCharacterStore.getState()
  const before = state.activeCharacter
  if (state.editSession !== draft.session || before?.id !== draft.characterId) {
    return 'The character draft changed. Try again on the current character.'
  }
  const updates = {
    customCompanions: records.length ? records : undefined,
    ...(coverEdit && {
      companionCovers: updateCompanionCover(
        before.companionCovers,
        `custom:${coverEdit.id}`,
        coverEdit.cover,
      ),
    }),
  }
  if (coverEdit?.cover) {
    const error = validateCharacterData({ ...before, ...updates })
    if (error) return error
  }
  state.updateCharacter(draft.characterId, updates)
  return useCharacterStore.getState().activeCharacter === before
    ? 'The companion changes couldn’t be applied.'
    : null
}

function CompanionTypeField({
  id,
  value,
  onChange,
}: {
  id: string
  value: ManualCompanionType
  onChange: (value: ManualCompanionType) => void
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Companion type</Label>
      <Select value={value} onValueChange={(type) => onChange(type as ManualCompanionType)}>
        <SelectTrigger id={id} className="w-full">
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
  )
}

function CompanionSizeField({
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

function CustomProfileFields({
  companion,
  onEdit,
}: {
  companion: ManualCompanion
  onEdit: EditManualCompanion
}) {
  const id = useId()
  const name = useCompanionLiveField(companion.name, (value) => onEdit({ name: value }))
  const notes = useCompanionLiveField(companion.notes ?? '', (value) =>
    onEdit({ notes: value.trim() || undefined }),
  )

  return (
    <>
      <div className="companion-form-fields grid grid-cols-1 gap-3">
        <CompanionTypeField
          id={`${id}-type`}
          value={companion.companionType ?? 'custom'}
          onChange={(companionType) => onEdit({ companionType })}
        />
        <CompanionSizeField
          id={`${id}-size`}
          value={companion.size}
          onChange={(size) => onEdit({ size })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          required
          maxLength={COMPANION_NAME_MAX_LENGTH}
          aria-describedby={name['aria-invalid'] ? `${id}-name-error` : undefined}
          {...name}
        />
        {name['aria-invalid'] && (
          <p id={`${id}-name-error`} className="text-sm text-destructive">
            Enter a name.
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-notes`}>Notes</Label>
        <Textarea id={`${id}-notes`} maxLength={COMPANION_NOTES_MAX_LENGTH} {...notes} />
      </div>
    </>
  )
}

function CustomStatField({
  field,
  label,
  value,
  baseline,
  onEdit,
}: {
  field: ManualStat
  label: string
  value?: number
  baseline?: number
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
        placeholder={baseline?.toString()}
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
  originSystem,
  onCancel,
  onCreated,
}: {
  characterId: string
  originSystem: OriginSystem
  onCancel: () => void
  onCreated: (id: string) => void
}) {
  const id = useId()
  const [draft] = useState(() => ({
    characterId,
    session: useCharacterStore.getState().editSession,
  }))
  const [type, setType] = useState<ManualCompanionType>('custom')
  const [presetId, setPresetId] = useState<CompanionPresetId>()
  const [customName, setCustomName] = useState<string>()
  const [cover, setCover] = useState<CompanionCover>()
  const [transform, setTransform] = useState(DEFAULT_COMPANION_COVER_TRANSFORM)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const presets = getCompanionPresetOptions(originSystem, type)
  const preset = presets.find(({ id }) => id === presetId)
  const name = customName ?? preset?.creature.name ?? ''
  const automaticCover = getManualCompanionCover(type, preset?.id)
  const summary = preset && buildCreatureChoiceSummary(preset.creature)

  function selectType(value: ManualCompanionType) {
    const nextPreset = getCompanionPresetOptions(originSystem, value).find(
      ({ id }) => id === presetId,
    )
    if (!cover && getManualCompanionCover(value, nextPreset?.id) !== automaticCover) {
      setTransform(DEFAULT_COMPANION_COVER_TRANSFORM)
    }
    setType(value)
    setPresetId(nextPreset?.id)
  }

  function selectPreset(value: string) {
    const nextPreset = presets.find(({ id }) => id === value)?.id
    if (!cover && getManualCompanionCover(type, nextPreset) !== automaticCover) {
      setTransform(DEFAULT_COMPANION_COVER_TRANSFORM)
    }
    setPresetId(nextPreset)
    if (!customName?.trim()) setCustomName(undefined)
  }

  function selectCover(next?: CompanionCover) {
    if ((next ?? automaticCover) !== (cover ?? automaticCover)) {
      setTransform(DEFAULT_COMPANION_COVER_TRANSFORM)
    }
    setCover(next)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (uploading) return

    const records = readCurrentCompanions(draft)
    if (!records || useCharacterStore.getState().activeCharacter?.originSystem !== originSystem) {
      setError('The character draft changed. Reopen Add companion and try again.')
      return
    }
    if (records.length >= MAX_CUSTOM_COMPANIONS) {
      setError(`A character can have up to ${MAX_CUSTOM_COMPANIONS} custom companions.`)
      return
    }
    const result = customCompanionSchema.safeParse({
      id: crypto.randomUUID(),
      name,
      size: preset?.size ?? 'M',
      companionType: type,
      preset: preset?.id,
    })
    if (!result.success) {
      setError('Enter a name and select a companion type.')
      return
    }
    const assignment = createCompanionCoverAssignment(cover, transform)
    const failure = applyCustomCompanions(
      draft,
      [...records, result.data],
      assignment ? { id: result.data.id, cover: assignment } : undefined,
    )
    if (failure) {
      setError(failure)
      return
    }
    onCreated(`custom:${result.data.id}`)
  }

  return (
    <form className="min-w-0" onSubmit={submit}>
      <div className="companion-add-layout">
        <div className="companion-add-main">
          <div className="companion-add-selects">
            <CompanionTypeField id={`${id}-type`} value={type} onChange={selectType} />
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`${id}-preset`}>Preset</Label>
              <Select value={preset?.id ?? 'none'} onValueChange={selectPreset}>
                <SelectTrigger id={`${id}-preset`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No preset</SelectItem>
                  {presets.map(({ id, creature }) => (
                    <SelectItem key={id} value={id}>
                      {creature.name}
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
              required
              maxLength={COMPANION_NAME_MAX_LENGTH}
              value={name}
              onChange={(event) => setCustomName(event.target.value)}
            />
          </div>
          {preset && summary && (
            <section
              aria-label="Preset statistics"
              className="space-y-2 rounded-md border border-border bg-surface-raised p-3"
            >
              <p className="text-sm font-medium">
                {preset.creature.name} · {preset.sourceLabel}
              </p>
              <dl className="companion-preset-stats">
                <div>
                  <dt>Armor Class</dt>
                  <dd>{summary.armorClass}</dd>
                </div>
                <div>
                  <dt>Max HP</dt>
                  <dd>{summary.hitPoints}</dd>
                </div>
                <div>
                  <dt>Movement</dt>
                  <dd>{summary.speed}</dd>
                </div>
              </dl>
              {preset.creature.trait?.length ? (
                <p className="text-xs text-muted-foreground">
                  Traits ·{' '}
                  {preset.creature.trait
                    .map(({ name }) => name)
                    .filter(Boolean)
                    .join(', ')}
                </p>
              ) : null}
              {preset.creature.action?.length ? (
                <p className="text-xs text-muted-foreground">
                  Actions ·{' '}
                  {preset.creature.action
                    .map(({ name }) => name)
                    .filter(Boolean)
                    .join(', ')}
                </p>
              ) : null}
            </section>
          )}
          <section aria-label="Cover library" className="companion-add-library">
            <WorkspacePaneHeader title="Cover library" className="companion-add-pane-heading" />
            <CompanionCoverOptions
              automatic={automaticCover}
              selected={cover}
              compact
              onChange={selectCover}
              onBusyChange={setUploading}
            />
          </section>
        </div>
        <aside className="companion-add-preview">
          <WorkspacePaneHeader title="Cover preview" className="companion-add-pane-heading" />
          <div className="companion-roster-card companion-preview-card">
            <CompanionCardFrame
              name={name.trim() || 'Unnamed companion'}
              subtitle={`${MANUAL_COMPANION_TYPES[type]} · Manual`}
              cover={cover ?? automaticCover}
              automatic={automaticCover}
              transform={transform}
              imageAlt="Selected companion cover"
            />
          </div>
          <WorkspacePaneHeader title="Adjust cover" className="companion-add-pane-heading" />
          <ImageFramingSliders
            value={transform}
            disabled={uploading}
            onChange={(updates) => setTransform((current) => ({ ...current, ...updates }))}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => setTransform(DEFAULT_COMPANION_COVER_TRANSFORM)}
          >
            Reset view
          </Button>
        </aside>
      </div>
      {error && (
        <p role="alert" className="companion-add-error">
          {error}
        </p>
      )}
      <DialogFooter className="companion-add-footer">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={uploading}>
          Add companion
        </Button>
      </DialogFooter>
    </form>
  )
}

export function AddCompanionModal({
  characterId,
  originSystem,
  onCreated,
  triggerRef,
}: {
  characterId: string
  originSystem: OriginSystem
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
        className="companion-add-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          title.current?.focus()
        }}
      >
        <DialogHeader className="companion-add-header">
          <DialogTitle ref={title} tabIndex={-1}>
            Add companion
          </DialogTitle>
          <DialogDescription className="sr-only">
            Choose a companion type, optional preset, and cover image.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <NewCustomCompanionForm
            characterId={characterId}
            originSystem={originSystem}
            onCancel={() => setOpen(false)}
            onCreated={(id) => {
              setOpen(false)
              onCreated(id)
            }}
          />
        )}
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
  const baseline = companion.preset ? getCompanionPreset(companion.preset).creature : undefined
  const walk = baseline?.speed?.walk

  function edit(patch: Partial<Omit<ManualCompanion, 'id'>>) {
    const draft = { characterId, session }
    const records = readCurrentCompanions(draft)
    const current = records?.find(({ id }) => id === companion.id)
    if (!records || !current) return false

    const result = customCompanionSchema.safeParse({ ...current, ...patch })
    if (!result.success) return false
    if (JSON.stringify(current) === JSON.stringify(result.data)) return true

    return (
      applyCustomCompanions(
        draft,
        records.map((record) => (record.id === current.id ? result.data : record)),
      ) === null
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
          {baseline && (
            <p className="col-span-full text-sm text-muted-foreground">
              Empty fields use the preset’s statistics.
            </p>
          )}
          <CustomStatField
            field="armorClass"
            label="Armor Class"
            value={companion.armorClass}
            baseline={getNumericCreatureArmorClass(baseline?.ac?.[0])}
            onEdit={edit}
          />
          <CustomStatField
            field="maxHp"
            label="Max HP"
            value={companion.maxHp}
            baseline={baseline?.hp?.average}
            onEdit={edit}
          />
          <CustomStatField
            field="walkingSpeed"
            label="Walk (ft.)"
            value={companion.walkingSpeed}
            baseline={typeof walk === 'number' ? walk : undefined}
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
    const failure = applyCustomCompanions(
      draft,
      records.filter((record) => record.id !== original.id),
      { id: original.id },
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
