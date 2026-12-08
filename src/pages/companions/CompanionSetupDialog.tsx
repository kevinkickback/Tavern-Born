import { PencilSimple, Plus, Trash } from '@phosphor-icons/react'
import { type FormEvent, type Ref, useId, useRef, useState } from 'react'
import { WizardNavigation } from '@/components/character/wizard/WizardNavigation'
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
import { WorkspacePaneHeader } from '@/components/workspace/WorkspacePaneHeader'
import { buildCreatureChoiceSummary } from '@/lib/5etools/creatureStatBlock'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getNumericCreatureArmorClass } from '@/lib/calculations/classicCompanion'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  getCompanionRows,
  updateCompanionCover,
  updateCompanionDetails,
} from '@/lib/character/companionDetails'
import { getCompanionPreset, getCompanionPresetOptions } from '@/lib/character/companionPresets'
import type { CompanionPresetId } from '@/lib/schema/companionPresetIds'
import {
  COMPANION_NAME_MAX_LENGTH,
  COMPANION_NOTES_MAX_LENGTH,
} from '@/lib/schema/companionTextLimits'
import {
  COMPANION_RULE_DESCRIPTION_MAX_LENGTH,
  COMPANION_RULE_NAME_MAX_LENGTH,
  customCompanionSchema,
  getSelectableManualCompanionType,
  MANUAL_COMPANION_TYPES,
  MAX_COMPANION_RULES_PER_SECTION,
  MAX_CUSTOM_COMPANIONS,
  type SelectableManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import { useCharacterStore, validateCharacterData } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character, CompanionRuleEntry } from '@/types/character'
import { CompanionCoverOptions } from './CompanionCoverPicker'
import { CompanionCoverPreview } from './CompanionCoverPreview'
import { CompanionSizeField, CompanionTypeField } from './CustomCompanionForms'
import {
  createCompanionCoverAssignment,
  DEFAULT_COMPANION_COVER_TRANSFORM,
  getDefaultCompanionCover,
  type RosterCompanion,
  readCompanionCoverAssignment,
} from './companionCovers'
import { useCompanionCoverDraft } from './useCompanionCoverDraft'

type EditSnapshot = {
  character: Character
  companion?: RosterCompanion
  session: symbol
  calculation: CharacterCalculationContext
  sourceData: ReturnType<typeof useGameDataStore.getState>['gameData']
}

const typeStep = { id: 'type', label: 'Type' }
const statsStep = { id: 'stats', label: 'Stats' }
const notesStep = { id: 'notes', label: 'Notes' }
const rulesStep = { id: 'rules', label: 'Actions & Traits' }

type RuleDraft = CompanionRuleEntry & { key: string }

function makeRuleDraft(entry: CompanionRuleEntry = { name: '', description: '' }): RuleDraft {
  return { ...entry, key: crypto.randomUUID() }
}

function saveRules(drafts: RuleDraft[], initial?: CompanionRuleEntry[]) {
  return drafts.length || initial?.length === 0
    ? drafts.map(({ name, description }) => ({ name, description }))
    : undefined
}

function CompanionRuleEditor({
  label,
  plural,
  inherited,
  drafts,
  onChange,
}: {
  label: string
  plural: string
  inherited?: Array<{ name?: string }>
  drafts: RuleDraft[]
  onChange: (next: RuleDraft[]) => void
}) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  const inheritedNames = inherited?.flatMap(({ name }) => (name ? [name] : []))

  function addRule() {
    onChange([...drafts, makeRuleDraft()])
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLInputElement>('fieldset:last-child input')?.focus(),
    )
  }

  return (
    <section aria-labelledby={id} className="space-y-3">
      <h4 id={id} className="text-lg font-semibold">
        {plural}
      </h4>
      {!!inheritedNames?.length && (
        <p className="text-sm text-muted-foreground">
          From the preset · {inheritedNames.join(', ')}
        </p>
      )}
      <div ref={list} className="space-y-3">
        {drafts.map((draft, index) => (
          <fieldset key={draft.key} className="space-y-3 rounded-md border border-border px-3 pb-3">
            <legend className="px-1 text-sm font-semibold">
              {label} {index + 1}
            </legend>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1 space-y-2">
                <Label htmlFor={`${draft.key}-name`}>{label} name</Label>
                <Input
                  id={`${draft.key}-name`}
                  required
                  maxLength={COMPANION_RULE_NAME_MAX_LENGTH}
                  value={draft.name}
                  onChange={(event) =>
                    onChange(
                      drafts.map((entry) =>
                        entry.key === draft.key ? { ...entry, name: event.target.value } : entry,
                      ),
                    )
                  }
                />
              </div>
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label={`Remove ${label.toLowerCase()} ${index + 1}`}
                onClick={() => {
                  onChange(drafts.filter(({ key }) => key !== draft.key))
                  requestAnimationFrame(() => add.current?.focus())
                }}
              >
                <Trash aria-hidden />
              </Button>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${draft.key}-description`}>{label} description</Label>
              <Textarea
                id={`${draft.key}-description`}
                required
                maxLength={COMPANION_RULE_DESCRIPTION_MAX_LENGTH}
                value={draft.description}
                onChange={(event) =>
                  onChange(
                    drafts.map((entry) =>
                      entry.key === draft.key
                        ? { ...entry, description: event.target.value }
                        : entry,
                    ),
                  )
                }
              />
            </div>
          </fieldset>
        ))}
      </div>
      <Button
        ref={add}
        type="button"
        variant="outline"
        disabled={drafts.length >= MAX_COMPANION_RULES_PER_SECTION}
        onClick={addRule}
      >
        <Plus aria-hidden />
        Add {label.toLowerCase()}
      </Button>
    </section>
  )
}

function readStat(form: HTMLFormElement, field: string) {
  const input = form.elements.namedItem(field)
  return input instanceof HTMLInputElement && input.value !== '' ? input.valueAsNumber : undefined
}

export function CompanionSetupDialog({
  character,
  companion,
  calculation,
  triggerRef,
  onCreated,
}: {
  character: Character
  companion?: RosterCompanion
  calculation: CharacterCalculationContext
  triggerRef?: Ref<HTMLButtonElement>
  onCreated?: (id: string) => void
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const [snapshot, setSnapshot] = useState<EditSnapshot>()

  return (
    <Dialog
      open={!!snapshot}
      onOpenChange={(open) =>
        setSnapshot(
          open
            ? {
                character,
                companion,
                calculation,
                session: useCharacterStore.getState().editSession,
                sourceData: useGameDataStore.getState().gameData,
              }
            : undefined,
        )
      }
    >
      <DialogTrigger asChild>
        {companion ? (
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={`Edit ${companion.name}`}
            className="companion-roster-tool"
          >
            <PencilSimple aria-hidden />
          </Button>
        ) : (
          <button ref={triggerRef} type="button" className="companion-roster-add-card">
            <Plus aria-hidden />
            <span>Add companion</span>
          </button>
        )}
      </DialogTrigger>
      <DialogContent
        className="character-wizard-modal companion-edit-dialog"
        initialFocusRef={title}
      >
        <DialogHeader className="companion-add-header">
          <DialogTitle ref={title} tabIndex={-1} className="wrap-anywhere outline-none">
            {companion ? `Edit ${companion.name}` : 'Add companion'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {companion
              ? 'Edit the companion and apply changes to the character draft.'
              : 'Create a manual companion for this character.'}
          </DialogDescription>
        </DialogHeader>
        {snapshot && (
          <CompanionSetupForm
            snapshot={snapshot}
            onClose={() => setSnapshot(undefined)}
            onCreated={onCreated}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function PresetStatistics({
  creature,
}: {
  creature?: ReturnType<typeof getCompanionPreset>['creature']
}) {
  const summary = creature && buildCreatureChoiceSummary(creature)
  return (
    <section aria-label="Preset statistics" className="companion-preset-panel">
      <dl className="companion-preset-stats">
        <div>
          <dt>Armor Class</dt>
          <dd>{summary?.armorClass ?? '—'}</dd>
        </div>
        <div>
          <dt>Max HP</dt>
          <dd>{summary?.hitPoints ?? '—'}</dd>
        </div>
        <div>
          <dt>Movement</dt>
          <dd>{summary?.speed ?? '—'}</dd>
        </div>
      </dl>
      {!creature && (
        <p className="text-xs text-muted-foreground">Choose a preset to preview its stats.</p>
      )}
      {!!creature?.trait?.length && (
        <p className="text-xs text-muted-foreground">
          Traits ·{' '}
          {creature.trait
            .map(({ name }) => name)
            .filter(Boolean)
            .join(', ')}
        </p>
      )}
      {!!creature?.action?.length && (
        <p className="text-xs text-muted-foreground">
          Actions ·{' '}
          {creature.action
            .map(({ name }) => name)
            .filter(Boolean)
            .join(', ')}
        </p>
      )}
    </section>
  )
}

function CompanionSetupForm({
  snapshot: { character, companion, session, calculation, sourceData },
  onClose,
  onCreated,
}: {
  snapshot: EditSnapshot
  onClose: () => void
  onCreated?: (id: string) => void
}) {
  const id = useId()
  const creating = !companion
  const manual = companion?.kind === 'manual' ? companion.custom : undefined
  const supportsManual = creating || !!manual
  const earnedProfile =
    companion?.kind === 'choice' && companion.beastMaster && companion.creature
      ? companion
      : undefined
  const initialName = manual?.name ?? earnedProfile?.details?.name ?? ''
  const initialNotes = manual?.notes ?? earnedProfile?.details?.notes ?? ''
  const initialCover = companion && character.companionCovers?.[companion.id]
  const [name, setName] = useState(initialName)
  const [notes, setNotes] = useState(initialNotes)
  const [type, setType] = useState(manual?.companionType)
  const [size, setSize] = useState(manual?.size)
  const [presetId, setPresetId] = useState<CompanionPresetId | undefined>(manual?.preset)
  const [actions, setActions] = useState(() => (manual?.actions ?? []).map(makeRuleDraft))
  const [traits, setTraits] = useState(() => (manual?.traits ?? []).map(makeRuleDraft))
  const [step, setStep] = useState(1)
  const [error, setError] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const { cover, transform, setTransform, selectCover, uploading, setUploading } =
    useCompanionCoverDraft(initialCover)
  const automatic = companion && getDefaultCompanionCover(companion)
  const steps = supportsManual
    ? [typeStep, statsStep, rulesStep]
    : earnedProfile
      ? [typeStep, notesStep]
      : [typeStep]
  const active = steps[step - 1].id
  const editingStatsOrNotes = active === 'stats' || active === 'notes'
  const selectableType = getSelectableManualCompanionType(type)
  const presets = getCompanionPresetOptions(character.originSystem, selectableType)
  const selectedPreset = presetId ? getCompanionPreset(presetId) : undefined
  // Existing stat blocks survive role changes and older ruleset imports.
  for (const savedPreset of [presetId, manual?.preset]) {
    if (savedPreset && !presets.some(({ id }) => id === savedPreset)) {
      presets.unshift(getCompanionPreset(savedPreset))
    }
  }
  const baseline = selectedPreset?.creature
  const currentSize = size ?? selectedPreset?.size ?? 'M'
  const walk = baseline?.speed?.walk
  const statFields = [
    ['armorClass', 'Armor Class', getNumericCreatureArmorClass(baseline?.ac?.[0])],
    ['maxHp', 'Max HP', baseline?.hp?.average],
    ['walkingSpeed', 'Walk (ft.)', typeof walk === 'number' ? walk : undefined],
  ] as const
  const subtitle =
    companion && companion.kind !== 'manual'
      ? [companion.label, companion.source].filter(Boolean).join(' · ')
      : type
        ? `${MANUAL_COMPANION_TYPES[type]} · Manual`
        : 'Manual'

  function selectType(next: SelectableManualCompanionType) {
    setType(next)
    if (
      creating &&
      !getCompanionPresetOptions(character.originSystem, next).some(({ id }) => id === presetId)
    ) {
      setPresetId(undefined)
    }
  }

  function goToStep(next: number) {
    setStep(next)
    setError('')
    requestAnimationFrame(() => {
      if (body.current) body.current.scrollTop = 0
      body.current
        ?.querySelector<HTMLElement>('[data-active-step-heading]')
        ?.focus({ preventScroll: true })
    })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (uploading) return
    if (active === 'type' && supportsManual && !name.trim()) {
      setError('Enter a name for your companion.')
      return
    }
    if (active === 'type' && creating && !type) {
      setError('Select a companion type.')
      return
    }
    if (step < steps.length) {
      goToStep(step + 1)
      return
    }
    const state = useCharacterStore.getState()
    if (state.activeCharacter !== character || state.editSession !== session) {
      setError('The character changed. Reopen this dialog and try again.')
      return
    }
    const updates: Partial<Character> = {}
    const records = character.customCompanions ?? []
    if (creating && records.length >= MAX_CUSTOM_COMPANIONS) {
      setError(`A character can have up to ${MAX_CUSTOM_COMPANIONS} custom companions.`)
      return
    }
    let newId: string | undefined
    if (supportsManual) {
      const form = event.currentTarget
      const result = customCompanionSchema.safeParse({
        ...manual,
        id: manual?.id ?? crypto.randomUUID(),
        name,
        notes: notes.trim() || undefined,
        size: currentSize,
        companionType: type,
        preset: presetId,
        armorClass: readStat(form, 'armorClass'),
        maxHp: readStat(form, 'maxHp'),
        walkingSpeed: readStat(form, 'walkingSpeed'),
        actions: saveRules(actions, manual?.actions),
        traits: saveRules(traits, manual?.traits),
      })
      if (!result.success) {
        setError('Check the companion’s profile, statistics, actions, and traits.')
        return
      }
      if (!manual) {
        updates.customCompanions = [...records, result.data]
        newId = `custom:${result.data.id}`
      } else if (JSON.stringify(result.data) !== JSON.stringify(manual)) {
        updates.customCompanions = records.map((row) => (row.id === manual.id ? result.data : row))
      }
    } else if (earnedProfile && (name.trim() !== initialName || notes.trim() !== initialNotes)) {
      const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
      if (
        !hasCurrentCharacterSourceContext(
          state.activeCharacter,
          character,
          useGameDataStore.getState().gameData,
          sourceData,
        ) ||
        !getCompanionRows(
          character,
          catalogs?.classes ?? calculation.classChoices.classes,
          catalogs,
        ).some((row) => row.id === earnedProfile.id && row.beastMaster && row.creature)
      ) {
        setError('The companion’s source changed. Reopen this dialog and try again.')
        return
      }
      updates.companionDetails = updateCompanionDetails(
        character.companionDetails,
        earnedProfile.id,
        {
          name,
          notes,
        },
      )
    }
    const { cover: originalArt, transform: originalFrame = DEFAULT_COMPANION_COVER_TRANSFORM } =
      readCompanionCoverAssignment(initialCover)
    const coverOwner = companion?.id ?? newId
    if (
      coverOwner &&
      (cover !== originalArt ||
        transform.zoom !== originalFrame.zoom ||
        transform.panX !== originalFrame.panX ||
        transform.panY !== originalFrame.panY ||
        transform.rotation !== originalFrame.rotation)
    ) {
      updates.companionCovers = updateCompanionCover(
        character.companionCovers,
        coverOwner,
        createCompanionCoverAssignment(cover, transform),
      )
    }
    if (Object.keys(updates).length) {
      const validation = validateCharacterData({ ...character, ...updates })
      if (validation) {
        setError(validation)
        return
      }
      state.updateCharacter(character.id, updates)
      if (useCharacterStore.getState().activeCharacter === character) {
        setError('The companion changes couldn’t be applied.')
        return
      }
    }
    onClose()
    if (newId) onCreated?.(newId)
  }

  return (
    <form className="companion-edit-form" onSubmit={submit}>
      <div ref={body} className="companion-edit-body">
        <fieldset
          hidden={active !== 'type'}
          disabled={active !== 'type'}
          className="companion-add-layout companion-edit-profile"
        >
          <div className="companion-add-main">
            <h3
              data-active-step-heading={active === 'type' || undefined}
              tabIndex={-1}
              className="text-xl font-semibold outline-none"
            >
              Type
            </h3>
            {(supportsManual || earnedProfile) && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor={`${id}-name`}>Name</Label>
                  <Input
                    id={`${id}-name`}
                    required={supportsManual}
                    maxLength={COMPANION_NAME_MAX_LENGTH}
                    placeholder={earnedProfile?.baseName}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </div>
                {supportsManual && (
                  <>
                    <CompanionTypeField id={`${id}-type`} value={type} onChange={selectType} />
                    <div className="space-y-2">
                      <Label htmlFor={`${id}-preset`}>Preset</Label>
                      <Select
                        disabled={!presets.length}
                        value={selectedPreset?.id ?? 'none'}
                        onValueChange={(value) =>
                          setPresetId(presets.find(({ id }) => id === value)?.id)
                        }
                      >
                        <SelectTrigger id={`${id}-preset`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">No preset</SelectItem>
                          {presets.map(({ id, creature, sourceLabel }) => (
                            <SelectItem key={id} value={id}>
                              {creature.name}
                              {presets.some(
                                (option) =>
                                  option.id !== id && option.creature.name === creature.name,
                              ) && ` · ${sourceLabel}`}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <PresetStatistics creature={selectedPreset?.creature} />
                  </>
                )}
              </div>
            )}
            <section aria-label="Cover library" className="companion-add-library">
              <WorkspacePaneHeader title="Cover library" className="companion-add-pane-heading" />
              <CompanionCoverOptions
                automatic={automatic}
                selected={cover}
                onChange={(next) => selectCover(next, automatic)}
                onBusyChange={setUploading}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cover === undefined || uploading}
                onClick={() => selectCover(undefined, automatic)}
              >
                {automatic ? 'Use default cover' : 'Remove cover'}
              </Button>
            </section>
          </div>
          <CompanionCoverPreview
            name={name.trim() || companion?.baseName || 'Unnamed companion'}
            subtitle={subtitle}
            cover={cover}
            automatic={automatic}
            transform={transform}
            uploading={uploading}
            onTransformChange={setTransform}
          />
        </fieldset>
        {(supportsManual || earnedProfile) && (
          <fieldset
            hidden={!editingStatsOrNotes}
            disabled={!editingStatsOrNotes}
            className="companion-edit-fields"
          >
            <h3
              data-active-step-heading={editingStatsOrNotes || undefined}
              tabIndex={-1}
              className="text-xl font-semibold outline-none"
            >
              {supportsManual ? 'Stat overrides' : 'Notes'}
            </h3>
            {supportsManual && (
              <>
                <CompanionSizeField id={`${id}-size`} value={currentSize} onChange={setSize} />
                {baseline && (
                  <p className="text-sm text-muted-foreground">
                    Empty fields use the preset’s statistics.
                  </p>
                )}
                <div className="companion-manual-stats grid grid-cols-1 gap-3">
                  {statFields.map(([key, label, placeholder]) => (
                    <div key={key} className="space-y-2">
                      <Label htmlFor={`${id}-${key}`}>{label}</Label>
                      <Input
                        id={`${id}-${key}`}
                        name={key}
                        type="number"
                        min={0}
                        max={Number.MAX_SAFE_INTEGER}
                        defaultValue={manual?.[key]?.toString()}
                        placeholder={placeholder?.toString()}
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            <div className="space-y-2">
              <Label htmlFor={`${id}-notes`}>Notes</Label>
              <Textarea
                id={`${id}-notes`}
                className="companion-profile-notes"
                maxLength={COMPANION_NOTES_MAX_LENGTH}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </div>
          </fieldset>
        )}
        {active === 'rules' && (
          <div className="companion-edit-fields">
            <h3
              data-active-step-heading
              tabIndex={-1}
              className="text-xl font-semibold outline-none"
            >
              Actions &amp; Traits
            </h3>
            <p className="text-sm text-muted-foreground">
              Add entries to the companion’s stat block. Preset entries are included automatically.
            </p>
            <CompanionRuleEditor
              label="Action"
              plural="Actions"
              inherited={baseline?.action}
              drafts={actions}
              onChange={setActions}
            />
            <CompanionRuleEditor
              label="Trait"
              plural="Traits"
              inherited={baseline?.trait}
              drafts={traits}
              onChange={setTraits}
            />
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="companion-add-error">
          {error}
        </p>
      )}
      <DialogFooter className="companion-edit-footer">
        {steps.length > 1 && (
          <WizardNavigation
            steps={steps}
            label="Companion editing progress"
            currentStep={step}
            completedThrough={step - 1}
            onRevisit={goToStep}
            isPending={uploading}
          />
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {step > 1 && (
            <Button
              type="button"
              variant="outline"
              disabled={uploading}
              onClick={() => goToStep(step - 1)}
            >
              Back
            </Button>
          )}
          <Button type="submit" disabled={uploading}>
            {step < steps.length ? 'Next' : creating ? 'Create' : 'Done'}
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}
