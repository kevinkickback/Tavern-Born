import { PencilSimple, Plus } from '@phosphor-icons/react'
import { type FormEvent, type Ref, type RefObject, useId, useRef, useState } from 'react'
import { WizardNavigation } from '@/components/character/wizard/WizardNavigation'
import { useRulesPreview } from '@/components/editor/RulesPreviewManager'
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
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  getCharacterCompanionRoster,
  getManualCompanionRow,
  updateCompanionCover,
  updateCompanionDetails,
} from '@/lib/character/companionDetails'
import { getCompanionPreset, getCompanionPresetOptions } from '@/lib/character/companionPresets'
import {
  type CompanionRuleSection,
  changeEarnedCompanionRule,
  changePresetRule,
} from '@/lib/character/companionRules'
import { getManualCompanionSaveTraining } from '@/lib/character/companionSavingThrows'
import {
  getCharacterCompanionStats,
  getCompanionBondProficiency,
} from '@/lib/character/companionStats'
import {
  initialManualStatDraft,
  manualStatDefaults,
  readManualStatDraft,
} from '@/lib/character/manualCompanionStats'
import { COMPANION_COVER_IDS } from '@/lib/schema/companionCoverIds'
import type { CompanionPresetId } from '@/lib/schema/companionPresetIds'
import {
  COMPANION_NAME_MAX_LENGTH,
  COMPANION_NOTES_MAX_LENGTH,
} from '@/lib/schema/companionTextLimits'
import {
  type CompanionPresetRuleEdits,
  CUSTOM_COMPANION_SIZES,
  companionRuleFields,
  customCompanionSchema,
  type EarnedCompanionOverrides,
  type EarnedCompanionRuleEdit,
  earnedCompanionOverridesSchema,
  getSelectableManualCompanionType,
  MANUAL_COMPANION_TYPES,
  MAX_CUSTOM_COMPANIONS,
  type SelectableManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import { useCharacterStore, validateCharacterData } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character, CharacterCustomCompanion, CompanionRuleEntry } from '@/types/character'
import { CompanionCoverOptions } from './CompanionCoverPicker'
import { CompanionCoverPreview } from './CompanionCoverPreview'
import { CompanionDetail } from './CompanionDetail'
import {
  type CompanionRuleDraft,
  CompanionRulesEditor,
  createCompanionRuleDraft,
  serializeCompanionRules,
} from './CompanionRulesEditor'
import { type CompanionStatSection, CompanionStatsFields } from './CompanionStatsFields'
import { CompanionTypeField } from './CustomCompanionForms'
import {
  createCompanionCoverAssignment,
  DEFAULT_COMPANION_COVER_TRANSFORM,
  getCompanionCoverUrl,
  getDefaultCompanionCover,
  type RosterCompanion,
  readCompanionCoverAssignment,
  showAutomaticCoverOnError,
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
const rulesStep = { id: 'rules', label: 'Actions & Traits' }
const basicSections = ['actions', 'traits'] as const
const mainEarnedSections = [...basicSections, 'bonusActions', 'reactions'] as const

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
  const { setPortalHost } = useRulesPreview()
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
        viewportPortalHostRef={setPortalHost}
      >
        {snapshot && (
          <CompanionSetupForm
            titleRef={title}
            snapshot={snapshot}
            onClose={() => setSnapshot(undefined)}
            onCreated={onCreated}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function CompanionSetupForm({
  titleRef,
  snapshot: { character, companion, session, calculation, sourceData },
  onClose,
  onCreated,
}: {
  titleRef: RefObject<HTMLHeadingElement | null>
  snapshot: EditSnapshot
  onClose: () => void
  onCreated?: (id: string) => void
}) {
  const id = useId()
  const creating = !companion
  const manual = companion?.kind === 'manual' ? companion.custom : undefined
  const supportsManual = creating || !!manual
  const earnedProfile =
    companion && companion.kind !== 'manual' && companion.creature ? companion : undefined
  const supportsEditor = supportsManual || !!earnedProfile
  const classicCompanion = earnedProfile?.kind === 'choice' && !!earnedProfile.classicRangerLevel
  const savedOverrides = earnedProfile?.overrides
  const earnedStats =
    earnedProfile &&
    getCharacterCompanionStats({ ...earnedProfile, overrides: undefined }, calculation)
  const initialName = manual?.name ?? earnedProfile?.details?.name ?? ''
  const initialNotes = manual?.notes ?? earnedProfile?.details?.notes ?? ''
  const initialCover = companion && character.companionCovers?.[companion.id]
  const [name, setName] = useState(initialName)
  const [notes, setNotes] = useState(initialNotes)
  const [type, setType] = useState(manual?.companionType)
  const [size, setSize] = useState(manual?.size ?? savedOverrides?.size)
  const [initialStats] = useState(() => initialManualStatDraft(manual ?? savedOverrides))
  const [statDraft, setStatDraft] = useState(initialStats)
  const [initialSaveTraining] = useState(
    () =>
      savedOverrides?.statistics?.saveTraining ??
      getManualCompanionSaveTraining(
        manual?.preset ? getCompanionPreset(manual.preset).creature : undefined,
        manual?.statistics,
      ),
  )
  const [saveTraining, setSaveTraining] = useState(initialSaveTraining)
  const [presetId, setPresetId] = useState<CompanionPresetId | undefined>(manual?.preset)
  const ruleSections: readonly CompanionRuleSection[] = earnedProfile
    ? [
        ...mainEarnedSections,
        ...(['legendaryActions', 'mythicActions'] as const).filter(
          (section) =>
            earnedProfile.creature?.[companionRuleFields[section]]?.length ||
            savedOverrides?.rules?.[section],
        ),
      ]
    : basicSections
  const [ruleDrafts, setRuleDrafts] = useState<
    Partial<Record<CompanionRuleSection, CompanionRuleDraft[]>>
  >(() =>
    Object.fromEntries(
      ruleSections.map((section) => [
        section,
        (
          savedOverrides?.rules?.[section]?.added ??
          (section === 'actions' || section === 'traits' ? manual?.[section] : undefined) ??
          []
        ).map(createCompanionRuleDraft),
      ]),
    ),
  )
  const [earnedRuleEdits, setEarnedRuleEdits] = useState<
    Partial<Record<CompanionRuleSection, EarnedCompanionRuleEdit[]>>
  >(() =>
    Object.fromEntries(
      ruleSections.map((section) => [section, savedOverrides?.rules?.[section]?.edits]),
    ),
  )
  const [ruleEditsByPreset, setRuleEditsByPreset] = useState<
    Partial<Record<CompanionPresetId, CompanionPresetRuleEdits>>
  >(() =>
    manual?.presetRuleEdits ? { [manual.presetRuleEdits.preset]: manual.presetRuleEdits } : {},
  )
  const [step, setStep] = useState(1)
  const [statsSection, setStatsSection] = useState<CompanionStatSection>('core')
  const [selectedRule, setSelectedRule] = useState<string>()
  const [error, setError] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const revealingInvalid = useRef(false)
  const { cover, transform, setTransform, selectCover, uploading, setUploading } =
    useCompanionCoverDraft(initialCover)
  const [framingOpen, setFramingOpen] = useState(false)
  const automatic = companion && getDefaultCompanionCover(companion)
  const galleryDefault = automatic ? undefined : COMPANION_COVER_IDS[0]
  const selectedCover = cover ?? galleryDefault
  const steps = supportsEditor ? [typeStep, statsStep, rulesStep] : [typeStep]
  const active = steps[step - 1].id
  const selectableType = getSelectableManualCompanionType(type)
  const presets = getCompanionPresetOptions(character.originSystem, selectableType)
  const selectedPreset = presetId ? getCompanionPreset(presetId) : undefined
  // Existing stat blocks survive role changes and older ruleset imports.
  for (const savedPreset of [presetId, manual?.preset]) {
    if (savedPreset && !presets.some(({ id }) => id === savedPreset)) {
      presets.unshift(getCompanionPreset(savedPreset))
    }
  }
  const presetOptions = presets.map(({ id, creature }) => ({
    id,
    label: presets.some((option) => option.id !== id && option.creature.name === creature.name)
      ? `${creature.name} · ${id.split(':')[0]}`
      : creature.name,
  }))
  const baseline = earnedStats?.defaultCreature ?? selectedPreset?.creature
  const inheritedFlight =
    earnedProfile && 'flyMatchesWalk' in earnedProfile && earnedProfile.flyMatchesWalk
      ? statDraft['movement.walk']
      : undefined
  const sourceSize = earnedStats?.defaultCreature?.size?.[0]
  const baseSize =
    sourceSize && sourceSize in CUSTOM_COMPANION_SIZES
      ? (sourceSize as CharacterCustomCompanion['size'])
      : (selectedPreset?.size ?? 'M')
  const currentSize = size ?? baseSize
  const earnedRuleset =
    earnedProfile &&
    (['PHB', 'TCE', 'FTD'].includes(earnedProfile.source ?? '') ? '2014' : character.originSystem)
  const presetRuleset = presetId
    ? presetId.startsWith('2014:')
      ? '2014'
      : '2024'
    : earnedRuleset || character.originSystem
  const currentRuleEdits = presetId && ruleEditsByPreset[presetId]
  const exampleRuleset =
    earnedRuleset ||
    (presetId
      ? presetRuleset
      : statDraft.ruleset === '2014' || statDraft.ruleset === '2024'
        ? statDraft.ruleset
        : character.originSystem)
  const subtitle =
    companion && companion.kind !== 'manual'
      ? [companion.label, companion.source].filter(Boolean).join(' · ')
      : type
        ? `${MANUAL_COMPANION_TYPES[type]} · Manual`
        : 'Manual'
  const bannerCover = supportsEditor ? (selectedCover ?? automatic) : undefined
  const draftName = name.trim()
  const headerDetails = [
    companion ? undefined : draftName,
    earnedProfile?.label ?? (type && MANUAL_COMPANION_TYPES[type]),
    presetOptions.find(({ id }) => id === presetId)?.label,
  ]
    .filter(Boolean)
    .join(' · ')
  const previewName = draftName || companion?.baseName || 'Unnamed companion'
  const previewCompanion = getDetailsPreview()

  function getDetailsPreview() {
    if (active !== 'type') return
    if (!supportsManual) {
      return earnedProfile
        ? {
            ...earnedProfile,
            name: previewName,
            notes: notes.trim() || undefined,
            overrides: buildEarnedOverrides(),
          }
        : companion
    }
    return getManualCompanionRow(
      buildManualDraft(manual?.id ?? 'preview', previewName),
      character.originSystem,
    )
  }

  function buildManualDraft(id: string, name: string): CharacterCustomCompanion {
    return {
      ...manual,
      id,
      name,
      notes: notes.trim() || undefined,
      size: currentSize,
      companionType: type,
      preset: presetId,
      ...((statDraft !== initialStats ||
        saveTraining !== initialSaveTraining ||
        (manual?.statistics?.saves && presetId !== manual.preset)) &&
        readManualStatDraft(statDraft, manual?.statistics, saveTraining)),
      actions: serializeCompanionRules(ruleDrafts.actions ?? [], manual?.actions),
      traits: serializeCompanionRules(ruleDrafts.traits ?? [], manual?.traits),
      presetRuleEdits: currentRuleEdits,
    }
  }

  function buildEarnedOverrides(): EarnedCompanionOverrides | undefined {
    const rules: EarnedCompanionOverrides['rules'] = {}
    for (const section of ruleSections) {
      const added = serializeCompanionRules(ruleDrafts[section] ?? [])
      const edits = earnedRuleEdits[section]
      if (added?.length || edits?.length)
        rules[section] = { added, edits: edits?.length ? edits : undefined }
    }
    const stats = readManualStatDraft(statDraft, savedOverrides?.statistics, saveTraining)
    const overrides = {
      ...stats,
      size,
      rules: Object.keys(rules).length ? rules : undefined,
    }
    return Object.values(overrides).some((value) => value !== undefined) ? overrides : undefined
  }

  function resetEarnedStats() {
    setSize(undefined)
    setStatDraft({ currentHp: statDraft.currentHp, temporaryHp: statDraft.temporaryHp })
    setSaveTraining({})
  }

  function selectType(next: SelectableManualCompanionType) {
    setType(next)
    if (
      creating &&
      !getCompanionPresetOptions(character.originSystem, next).some(({ id }) => id === presetId)
    ) {
      setPresetId(undefined)
    }
  }

  function editPresetRule(
    section: CompanionRuleSection,
    original: CompanionRuleEntry,
    replacement: CompanionRuleEntry | null,
  ) {
    if (earnedProfile) {
      setEarnedRuleEdits((edits) => ({
        ...edits,
        [section]: changeEarnedCompanionRule(edits[section] ?? [], original, replacement),
      }))
      return
    }
    if (!presetId) return
    if (section !== 'actions' && section !== 'traits') return
    setRuleEditsByPreset((allEdits) => {
      const previous = allEdits[presetId]
      const next = changePresetRule(previous?.[section] ?? [], original, replacement)
      const updated = { ...previous, preset: presetId, [section]: next.length ? next : undefined }
      return {
        ...allEdits,
        [presetId]: updated.actions?.length || updated.traits?.length ? updated : undefined,
      }
    })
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

  function revealInvalidField(event: FormEvent<HTMLFormElement>) {
    const input = event.target
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return
    const panel = input.closest<HTMLElement>('[hidden][data-companion-panel]')?.dataset
      .companionPanel
    if (!panel) return
    event.preventDefault()
    if (revealingInvalid.current) return
    revealingInvalid.current = true
    if (active === 'stats') setStatsSection(panel as CompanionStatSection)
    else if (active === 'rules') setSelectedRule(panel)
    requestAnimationFrame(() => {
      revealingInvalid.current = false
      if (!input.isConnected || input.closest('[hidden]')) return
      input.focus()
      input.reportValidity()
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
      const result = customCompanionSchema.safeParse(
        buildManualDraft(manual?.id ?? crypto.randomUUID(), name),
      )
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
    } else if (earnedProfile) {
      const draftOverrides = buildEarnedOverrides()
      const result = draftOverrides
        ? earnedCompanionOverridesSchema.safeParse(draftOverrides)
        : undefined
      if (result && !result.success) {
        setError('Check the companion’s statistics and rules.')
        return
      }
      const details = updateCompanionDetails(character.companionDetails, earnedProfile.id, {
        name,
        notes,
        overrides: result?.data,
      })
      const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
      if (JSON.stringify(details) !== JSON.stringify(character.companionDetails)) {
        if (
          !hasCurrentCharacterSourceContext(
            state.activeCharacter,
            character,
            useGameDataStore.getState().gameData,
            sourceData,
          ) ||
          !getCharacterCompanionRoster(
            character,
            catalogs?.classes ?? calculation.classChoices.classes,
            catalogs,
          ).managed.some((row) => row.id === earnedProfile.id && row.creature)
        ) {
          setError('The companion’s source changed. Reopen this dialog and try again.')
          return
        }
        updates.companionDetails = details
      }
    }
    const { cover: originalArt, transform: originalFrame = DEFAULT_COMPANION_COVER_TRANSFORM } =
      readCompanionCoverAssignment(initialCover)
    const coverOwner = companion?.id ?? newId
    if (
      coverOwner &&
      (selectedCover !== originalArt ||
        transform.zoom !== originalFrame.zoom ||
        transform.panX !== originalFrame.panX ||
        transform.panY !== originalFrame.panY ||
        transform.rotation !== originalFrame.rotation)
    ) {
      updates.companionCovers = updateCompanionCover(
        character.companionCovers,
        coverOwner,
        createCompanionCoverAssignment(selectedCover, transform),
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

  const notesControl = (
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
  )

  return (
    <>
      <DialogHeader
        className="companion-add-header"
        data-manual-wizard={supportsEditor ? 'true' : undefined}
      >
        {bannerCover && (
          <span
            className="companion-dialog-banner"
            data-slot="companion-header-banner"
            aria-hidden="true"
          >
            <img
              src={getCompanionCoverUrl(bannerCover)}
              alt=""
              onError={(event) => showAutomaticCoverOnError(event.currentTarget, automatic)}
            />
          </span>
        )}
        <div className="companion-dialog-title-row">
          <DialogTitle ref={titleRef} tabIndex={-1} className="wrap-anywhere outline-none">
            {companion
              ? `Edit ${(supportsEditor && draftName) || companion.name}`
              : 'Add companion'}
          </DialogTitle>
          {(active === 'stats' || active === 'rules') && (
            <span aria-hidden="true">{steps[step - 1].label}</span>
          )}
        </div>
        {supportsEditor && (
          <p className="companion-dialog-banner-caption" data-slot="companion-header-caption">
            {headerDetails}
          </p>
        )}
        <DialogDescription className="sr-only">
          {companion
            ? 'Edit the companion and apply changes to the character draft.'
            : 'Create a manual companion for this character.'}
        </DialogDescription>
      </DialogHeader>
      <form className="companion-edit-form" onSubmit={submit} onInvalidCapture={revealInvalidField}>
        <div ref={body} className="companion-edit-body">
          {active === 'type' && (
            <div className="companion-add-layout">
              <div className="companion-add-main">
                {supportsEditor && (
                  <div className="shrink-0 space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor={`${id}-name`}>Name</Label>
                      <Input
                        data-active-step-heading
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
                        <div className="grid grid-cols-2 gap-3">
                          <CompanionTypeField
                            id={`${id}-type`}
                            value={type}
                            onChange={selectType}
                          />
                          <div className="min-w-0 space-y-2">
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
                                {presetOptions.map(({ id, label }) => (
                                  <SelectItem key={id} value={id}>
                                    {label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                      </>
                    )}
                    {earnedProfile && (
                      <p className="text-sm text-muted-foreground">
                        Granted by {earnedProfile.label}. Any form choices are managed in Class.
                      </p>
                    )}
                  </div>
                )}
                <section aria-label="Cover library" className="companion-add-library">
                  <WorkspacePaneHeader title="Cover library" className="companion-add-pane-heading">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={uploading || !(selectedCover ?? automatic)}
                      aria-expanded={framingOpen}
                      onClick={() => setFramingOpen(!framingOpen)}
                    >
                      {framingOpen ? 'Back to images' : 'Adjust cover'}
                    </Button>
                  </WorkspacePaneHeader>
                  {framingOpen ? (
                    <CompanionCoverPreview
                      name={previewName}
                      subtitle={subtitle}
                      cover={selectedCover}
                      automatic={automatic}
                      transform={transform}
                      uploading={uploading}
                      onTransformChange={setTransform}
                    />
                  ) : (
                    <CompanionCoverOptions
                      automatic={automatic}
                      selected={selectedCover}
                      onChange={(next) => selectCover(next, automatic ?? galleryDefault)}
                      onBusyChange={setUploading}
                    />
                  )}
                </section>
              </div>
              <section aria-label="Details preview" className="companion-add-preview">
                <div className="companion-add-preview-body">
                  <WorkspacePaneHeader
                    title="Details preview"
                    className="companion-add-pane-heading"
                  />
                  {previewCompanion && (
                    <CompanionDetail
                      companion={previewCompanion}
                      stats={getCharacterCompanionStats(previewCompanion, calculation)}
                    />
                  )}
                </div>
              </section>
            </div>
          )}
          {active === 'stats' && (
            <CompanionStatsFields
              id={id}
              size={currentSize}
              onSizeChange={(next) =>
                setSize(earnedProfile && next === baseSize ? undefined : next)
              }
              draft={statDraft}
              defaults={{
                ...manualStatDefaults(baseline, presetRuleset),
                ...(inheritedFlight !== undefined && { 'movement.fly': inheritedFlight }),
              }}
              onChange={setStatDraft}
              source={baseline}
              saveTraining={saveTraining}
              onSaveTrainingChange={setSaveTraining}
              section={statsSection}
              onSectionChange={setStatsSection}
              notes={notesControl}
              earned={
                earnedStats?.ownerRules && {
                  proficiency: earnedStats.ownerRules.proficiency,
                  bondProficiency: classicCompanion
                    ? 0
                    : getCompanionBondProficiency(
                        earnedProfile?.creature,
                        earnedStats.ownerRules.proficiency,
                        { traits: { edits: earnedRuleEdits.traits } },
                      ),
                }
              }
              onReset={earnedProfile ? resetEarnedStats : undefined}
            />
          )}
          {active === 'rules' && (
            <CompanionRulesEditor
              edition={exampleRuleset}
              originSystem={character.originSystem}
              creature={earnedProfile?.creature ?? baseline}
              presetId={presetId}
              owner={earnedStats?.ownerRules}
              classic={classicCompanion}
              selectedKey={selectedRule}
              onSelect={setSelectedRule}
              groups={ruleSections.map((section) => ({
                section,
                changes: earnedProfile
                  ? earnedRuleEdits[section]
                  : section === 'actions' || section === 'traits'
                    ? currentRuleEdits?.[section]
                    : undefined,
                drafts: ruleDrafts[section] ?? [],
                onChangeDrafts: (drafts) =>
                  setRuleDrafts((previous) => ({ ...previous, [section]: drafts })),
              }))}
              onChangePreset={editPresetRule}
            />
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
    </>
  )
}
