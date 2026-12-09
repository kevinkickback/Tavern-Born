import { PencilSimple, Plus } from '@phosphor-icons/react'
import { type FormEvent, type Ref, type RefObject, useId, useMemo, useRef, useState } from 'react'
import { WizardNavigation, WizardStepStatus } from '@/components/character/wizard/WizardNavigation'
import { useRulesPreview } from '@/components/editor/RulesPreviewManager'
import { SelectionModal } from '@/components/modals/SelectionModal'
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
import { SearchableSelect } from '@/components/ui/searchable-select'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { WorkspacePaneHeader } from '@/components/workspace/WorkspacePaneHeader'
import type {
  CompanionEditSession,
  CompanionMutations,
} from '@/hooks/character/useCompanionMutations'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { RACE_SIZE_LABELS } from '@/lib/calculations/raceUtils'
import {
  companionCreatureKey,
  getCompanionBestiaryOptions,
  getManualCompanionSheet,
  getManualCompanionStatBlockOptions,
  manualCompanionFormKey,
  resolveCompanionCreature,
} from '@/lib/character/companionBestiary'
import {
  getCompanionCoverAssignment,
  getManualCompanionRow,
  type RosterCompanion,
} from '@/lib/character/companionDetails'
import { getCompanionPreset } from '@/lib/character/companionPresets'
import {
  type CompanionRuleSection,
  changeEarnedCompanionRule,
} from '@/lib/character/companionRules'
import { getManualCompanionSaveTraining } from '@/lib/character/companionSavingThrows'
import {
  captureCompanionSnapshot,
  companionSpellFixedForm,
  companionSpellRouteId,
  companionSpellUsesSpirit,
  getCompanionSpellSheetRoutes,
  isCompanionSpellForm,
  resolveSpellCompanionSheet,
} from '@/lib/character/companionSpellSheets'
import {
  getCharacterCompanionStats,
  getCompanionBondProficiency,
} from '@/lib/character/companionStats'
import {
  getAdvisedCompanionStatBlocks,
  getManualCompanionRiderSize,
  getManualMountWarning,
  type ManualCompanionFilter,
} from '@/lib/character/manualCompanionAdvice'
import {
  initialManualStatDraft,
  manualStatDefaults,
  readManualStatDraft,
} from '@/lib/character/manualCompanionStats'
import { applyDrakeSheetRules } from '@/lib/character/rangerCompanion'
import { COMPANION_COVER_IDS } from '@/lib/schema/companionCoverIds'
import type { CompanionPresetId } from '@/lib/schema/companionPresetIds'
import {
  COMPANION_NAME_MAX_LENGTH,
  COMPANION_NOTES_MAX_LENGTH,
} from '@/lib/schema/companionTextLimits'
import {
  COMPANION_SPIRIT_TYPES,
  type CompanionCreatureReference,
  type CompanionScaleInput,
  type CompanionSnapshot,
  type CompanionSpellSetup,
  CUSTOM_COMPANION_SIZES,
  companionRuleFields,
  DRAKE_ESSENCES,
  type EarnedCompanionOverrides,
  type EarnedCompanionRuleEdit,
  getSelectableManualCompanionType,
  MANUAL_COMPANION_TYPES,
  type ManualCompanionStatistics,
  type SelectableManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import type {
  Character,
  CharacterCustomCompanion,
  CompanionRuleEntry,
  OriginSystem,
  RaceSize,
} from '@/types/character'
import { CompanionCoverOptions } from './CompanionCoverPicker'
import { CompanionCoverPreview } from './CompanionCoverPreview'
import { CompanionDetail } from './CompanionDetail'
import { CompanionMountWarning } from './CompanionMountWarning'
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
  readCompanionCoverAssignment,
  showAutomaticCoverOnError,
} from './companionCovers'
import { SimulacrumSubjectPicker } from './SimulacrumSubjectPicker'
import { useCompanionCoverDraft } from './useCompanionCoverDraft'

type EditSnapshot = CompanionEditSession & {
  companion?: RosterCompanion
  fromSpell?: boolean
}

const typeStep = { id: 'type', label: 'Type' }
const statsStep = { id: 'stats', label: 'Stats' }
const rulesStep = { id: 'rules', label: 'Actions & Traits' }
const basicSections = ['actions', 'traits'] as const
const mainEarnedSections = [...basicSections, 'bonusActions', 'reactions'] as const
const roleFilters = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'all', label: 'All creatures' },
] as const
const mountFilters = [
  roleFilters[0],
  { value: 'compatible', label: 'Compatible' },
  roleFilters[1],
] as const

export function CompanionSetupDialog({
  character,
  companion,
  calculation,
  mutations,
  triggerRef,
  onCreated,
  fromSpell,
}: {
  character: Character
  companion?: RosterCompanion
  calculation: CharacterCalculationContext
  mutations: CompanionMutations
  triggerRef?: Ref<HTMLButtonElement>
  onCreated?: (id: string) => void
  fromSpell?: boolean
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
                ...mutations.begin(character, calculation),
                companion,
                fromSpell,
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
        ) : fromSpell ? (
          <Button type="button" variant="outline" size="sm">
            Set up from a spell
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
            riderSize={getManualCompanionRiderSize(calculation)}
            onSave={mutations.save}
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
  snapshot,
  riderSize,
  onSave,
  onClose,
  onCreated,
}: {
  titleRef: RefObject<HTMLHeadingElement | null>
  snapshot: EditSnapshot
  riderSize?: RaceSize
  onSave: CompanionMutations['save']
  onClose: () => void
  onCreated?: (id: string) => void
}) {
  const { character, companion, calculation } = snapshot
  const id = useId()
  const creating = !companion
  const manual = companion?.kind === 'manual' ? companion.custom : undefined
  const fromSpell = !!(snapshot.fromSpell || manual?.spellSetup)
  const [spellSetup, setSpellSetup] = useState<CompanionSpellSetup | undefined>(manual?.spellSetup)
  const [subjectSnapshot, setSubjectSnapshot] = useState(manual?.snapshot)
  const [snapshotCharacterId, setSnapshotCharacterId] = useState(manual?.snapshotCharacterId)
  const routes = useMemo(
    () => (fromSpell ? getCompanionSpellSheetRoutes(calculation) : []),
    [calculation, fromSpell],
  )
  const routeId = spellSetup && companionSpellRouteId(spellSetup.spell, spellSetup.profileId)
  const route = routes.find(({ id }) => id === routeId)
  const fixedForm = route && companionSpellFixedForm(route)
  const supportsManual = creating || !!manual
  const earnedProfile =
    companion && companion.kind !== 'manual' && companion.creature ? companion : undefined
  const supportsEditor = supportsManual || !!earnedProfile
  const classicCompanion = earnedProfile?.kind === 'choice' && !!earnedProfile.classicRangerLevel
  const savedOverrides = earnedProfile?.overrides
  const drake = earnedProfile?.kind === 'feature' ? earnedProfile.drakeSheet : undefined
  const [essence, setEssence] = useState(earnedProfile?.details?.drakeEssence)
  const earnedCreature = drake
    ? applyDrakeSheetRules(drake.base, drake.rules, essence)
    : earnedProfile?.creature
  const earnedStats =
    earnedProfile &&
    getCharacterCompanionStats(
      { ...earnedProfile, creature: earnedCreature, overrides: undefined },
      calculation,
    )
  const initialName = manual?.name ?? earnedProfile?.details?.name ?? ''
  const initialNotes = manual?.notes ?? earnedProfile?.details?.notes ?? ''
  const initialCover = companion && getCompanionCoverAssignment(character, companion)
  const [name, setName] = useState(initialName)
  const [notes, setNotes] = useState(initialNotes)
  const [type, setType] = useState(manual?.companionType)
  const [statBlockFilter, setStatBlockFilter] = useState<ManualCompanionFilter>('recommended')
  const [size, setSize] = useState(manual?.size ?? savedOverrides?.size)
  const [basis, setBasis] = useState<OriginSystem | undefined>(
    manual?.rulesBasis ?? manual?.statistics?.ruleset,
  )
  const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
  const creatures = catalogs?.creatures
  const spellBestiaryOptions = useMemo(
    () =>
      fromSpell && route
        ? getCompanionBestiaryOptions(creatures).filter((item) => isCompanionSpellForm(route, item))
        : [],
    [creatures, fromSpell, route],
  )
  const [bestiaryOpen, setBestiaryOpen] = useState(false)
  const bestiaryButton = useRef<HTMLButtonElement>(null)
  const [bestiary, setBestiary] = useState(manual?.bestiary)
  const [formEdits, setFormEdits] = useState(manual?.formEdits ?? {})
  const [formSheet, setFormSheet] = useState(manual)
  const [scaling, setScaling] = useState(manual?.statistics?.ownerScaling)
  const scaleOptions: { value: CompanionScaleInput; label: string }[] = [
    { value: 'character-level', label: 'Character level' },
    { value: 'proficiency', label: 'Proficiency bonus' },
    ...character.classProgression.flatMap(({ name, source }) => {
      const casting = calculation.classCasting.details.some(
        ({ className, classSource }) => className === name && classSource === source,
      )
      const inputs = [
        ['class-level', 'level'],
        ...(casting
          ? ([
              ['casting-modifier', 'casting ability modifier'],
              ['spell-attack', 'spell attack modifier'],
              ['spell-save', 'spell save DC'],
            ] as const)
          : []),
      ] as const
      return inputs.map(([input, label]) => ({
        value: { input, name, source } as CompanionScaleInput,
        label: `${name} ${label} · ${source}`,
      }))
    }),
  ]
  const [statDraft, setStatDraft] = useState(() => initialManualStatDraft(manual ?? savedOverrides))
  const [saveTraining, setSaveTraining] = useState(
    () =>
      savedOverrides?.statistics?.saveTraining ??
      getManualCompanionSaveTraining(
        manual?.preset
          ? getCompanionPreset(manual.preset).creature
          : resolveCompanionCreature(manual?.bestiary, creatures),
        manual?.statistics,
      ),
  )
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
    : mainEarnedSections
  const [ruleDrafts, setRuleDrafts] = useState<
    Partial<Record<CompanionRuleSection, CompanionRuleDraft[]>>
  >(() =>
    Object.fromEntries(
      ruleSections.map((section) => [
        section,
        (
          (savedOverrides?.rules ?? manual?.rules)?.[section]?.added ??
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
      ruleSections.map((section) => [
        section,
        (savedOverrides?.rules ?? manual?.rules)?.[section]?.edits ??
          ((section === 'actions' || section === 'traits') &&
          manual?.presetRuleEdits?.preset === manual?.preset
            ? manual?.presetRuleEdits?.[section]
            : undefined),
      ]),
    ),
  )
  const [step, setStep] = useState(1)
  const [statsSection, setStatsSection] = useState<CompanionStatSection>('core')
  const [selectedRule, setSelectedRule] = useState<string>()
  const [error, setError] = useState<{ message: string; fieldId?: string }>()
  const errorId = `${id}-error`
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
  const rulesBasis = basis ?? character.originSystem
  const recommendationRole = getSelectableManualCompanionType(type)
  const statBlockKey = manualCompanionFormKey(presetId, bestiary)
  const statBlockOptions = useMemo(
    () =>
      supportsManual && !fromSpell
        ? getAdvisedCompanionStatBlocks(
            getManualCompanionStatBlockOptions(
              creatures,
              rulesBasis,
              [presetId, manual?.preset].filter((id) => id !== undefined),
              formEdits,
            ),
            {
              type: recommendationRole,
              rider: riderSize,
              edition: rulesBasis,
              catalogs,
              sizeOverrides:
                size === undefined ? formEdits : { ...formEdits, [statBlockKey]: { size } },
            },
          )
        : [],
    [
      supportsManual,
      fromSpell,
      creatures,
      rulesBasis,
      presetId,
      manual?.preset,
      formEdits,
      recommendationRole,
      riderSize,
      catalogs,
      size,
      statBlockKey,
    ],
  )
  const listedStatBlocks =
    statBlockFilter === 'all'
      ? statBlockOptions
      : statBlockOptions.filter((option) => option[statBlockFilter])
  const selectedPreset = presetId ? getCompanionPreset(presetId) : undefined
  const spellBase =
    fromSpell &&
    type &&
    resolveSpellCompanionSheet(
      {
        id: 'preview',
        name,
        size: size ?? 'M',
        companionType: type,
        spellSetup,
        bestiary,
        snapshot: subjectSnapshot,
        snapshotCharacterId,
      },
      calculation,
      creatures,
    )
  const baseline =
    earnedStats?.defaultCreature ??
    (spellBase || undefined)?.creature ??
    selectedPreset?.creature ??
    resolveCompanionCreature(bestiary, creatures)
  const inheritedFlight =
    earnedProfile && 'flyMatchesWalk' in earnedProfile && earnedProfile.flyMatchesWalk
      ? statDraft['movement.walk']
      : undefined
  const sourceSize = baseline?.size?.[0]
  const baseSize =
    sourceSize && sourceSize in CUSTOM_COMPANION_SIZES
      ? (sourceSize as CharacterCustomCompanion['size'])
      : (selectedPreset?.size ?? 'M')
  const currentSize = size ?? baseSize
  const mountWarning =
    supportsManual && !fromSpell && (size !== undefined || !!baseline || active !== 'type')
      ? getManualMountWarning({ companionType: type, size: currentSize }, riderSize)
      : undefined
  const earnedRuleset =
    earnedProfile &&
    (['PHB', 'TCE', 'FTD', 'XGE'].includes(earnedProfile.featureSource ?? '')
      ? '2014'
      : ['XPHB', 'EFA', 'AU', 'RHW'].includes(earnedProfile.featureSource ?? '')
        ? '2024'
        : character.originSystem)
  const presetRuleset = presetId
    ? presetId.startsWith('2014:')
      ? '2014'
      : '2024'
    : earnedRuleset || character.originSystem
  const exampleRuleset = earnedRuleset || (presetId ? presetRuleset : rulesBasis)
  const subtitle =
    companion && companion.kind !== 'manual'
      ? [companion.label, companion.source].filter(Boolean).join(' · ')
      : type
        ? `${MANUAL_COMPANION_TYPES[type]} · Manual`
        : 'Manual'
  const bannerCover = supportsEditor ? (selectedCover ?? automatic) : undefined
  const draftName = name.trim()
  const presetName = selectedPreset?.creature.name
  const hasOtherBundledPrinting =
    selectedPreset &&
    statBlockOptions.some(
      ({ preset }) =>
        preset &&
        preset !== selectedPreset.id &&
        getCompanionPreset(preset).creature.name === presetName,
    )
  const headerDetails = [
    companion ? undefined : draftName,
    earnedProfile?.label ?? (type && MANUAL_COMPANION_TYPES[type]),
    hasOtherBundledPrinting ? `${presetName} · ${selectedPreset.id.split(':')[0]}` : presetName,
    bestiary?.name,
    snapshotCharacterId && subjectSnapshot?.name,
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
            creature: earnedCreature,
            name: previewName,
            notes: notes.trim() || undefined,
            overrides: buildEarnedOverrides(),
          }
        : companion
    }
    return getManualCompanionRow(
      buildManualDraft(manual?.id ?? 'preview', previewName),
      character.originSystem,
      creatures,
      calculation,
    )
  }

  function buildManualDraft(id: string, name: string): CharacterCustomCompanion {
    return {
      id,
      name,
      notes: notes.trim() || undefined,
      size: currentSize,
      companionType: type,
      preset: presetId,
      bestiary,
      spellSetup,
      snapshot: subjectSnapshot,
      snapshotCharacterId,
      rulesBasis: basis,
      formEdits: Object.keys(formEdits).length ? formEdits : undefined,
      ...readManualStatDraft(
        { ...statDraft, ruleset: undefined },
        formSheet?.statistics,
        saveTraining,
        scaling,
      ),
      rules: readRuleEdits(),
    }
  }

  function readRuleEdits() {
    const rules: EarnedCompanionOverrides['rules'] = {}
    for (const section of ruleSections) {
      const added = serializeCompanionRules(ruleDrafts[section] ?? [])
      const edits = earnedRuleEdits[section]
      if (added?.length || edits?.length)
        rules[section] = { added, edits: edits?.length ? edits : undefined }
    }
    return Object.keys(rules).length ? rules : undefined
  }

  function buildEarnedOverrides(): EarnedCompanionOverrides | undefined {
    const stats = readManualStatDraft(statDraft, savedOverrides?.statistics, saveTraining)
    const overrides = {
      ...stats,
      size,
      rules: readRuleEdits(),
    }
    return Object.values(overrides).some((value) => value !== undefined) ? overrides : undefined
  }

  function resetEarnedStats() {
    setSize(undefined)
    setStatDraft({ currentHp: statDraft.currentHp, temporaryHp: statDraft.temporaryHp })
    setSaveTraining({})
    setError(undefined)
  }

  function selectType(next: SelectableManualCompanionType) {
    setType(next)
    setStatBlockFilter('recommended')
    clearFieldError(`${id}-type`)
  }

  function selectBase(
    nextPreset?: CompanionPresetId,
    nextBestiary?: CompanionCreatureReference,
    nextSpell = spellSetup,
    nextSnapshot?: CompanionSnapshot,
    nextSnapshotCharacterId?: string,
  ) {
    const oldKey = manualCompanionFormKey(presetId, bestiary, spellSetup, snapshotCharacterId)
    const newKey = manualCompanionFormKey(
      nextPreset,
      nextBestiary,
      nextSpell,
      nextSnapshotCharacterId,
    )
    if (oldKey === newKey) {
      if (nextSnapshot) setSubjectSnapshot(nextSnapshot)
      return
    }
    const next = formEdits[newKey]
    const form = next && { ...buildManualDraft(manual?.id ?? 'preview', previewName), ...next }
    const previous = getManualCompanionSheet(buildManualDraft(manual?.id ?? 'preview', previewName))
    const saved = { ...formEdits }
    // Derived size alone cannot turn a browse-only visit into a saved form edit.
    const { size: _derivedSize, ...edits } = previous
    const sizeOverride =
      size !== undefined && (size !== baseSize || (!baseline && (bestiary || spellSetup)))
    if (sizeOverride || Object.values(edits).some((value) => value !== undefined))
      saved[oldKey] = previous
    delete saved[newKey]
    setFormEdits(saved)
    setFormSheet(form)
    setPresetId(nextPreset)
    setBestiary(nextBestiary)
    setSpellSetup(nextSpell)
    setSubjectSnapshot(nextSnapshot)
    setSnapshotCharacterId(nextSnapshotCharacterId)
    setSize(next?.size)
    setStatDraft(initialManualStatDraft(next))
    setScaling(next?.statistics?.ownerScaling)
    setSaveTraining(
      getManualCompanionSaveTraining(
        nextPreset
          ? getCompanionPreset(nextPreset).creature
          : (nextSnapshot ?? resolveCompanionCreature(nextBestiary, creatures)),
        next?.statistics,
      ),
    )
    setEarnedRuleEdits(
      Object.fromEntries(ruleSections.map((section) => [section, next?.rules?.[section]?.edits])),
    )
    setRuleDrafts(
      Object.fromEntries(
        ruleSections.map((section) => [
          section,
          (next?.rules?.[section]?.added ?? []).map(createCompanionRuleDraft),
        ]),
      ),
    )
  }

  function editPresetRule(
    section: CompanionRuleSection,
    original: CompanionRuleEntry,
    replacement: CompanionRuleEntry | null,
  ) {
    setEarnedRuleEdits((edits) => ({
      ...edits,
      [section]: changeEarnedCompanionRule(edits[section] ?? [], original, replacement),
    }))
  }

  function goToStep(next: number) {
    setStep(next)
    setError(undefined)
    requestAnimationFrame(() => {
      if (body.current) body.current.scrollTop = 0
      body.current
        ?.querySelector<HTMLElement>('[data-active-step-heading]')
        ?.focus({ preventScroll: true })
    })
  }

  function reportFieldError(fieldId: string, message: string) {
    setError({ fieldId, message })
    requestAnimationFrame(() => document.getElementById(fieldId)?.focus())
  }

  function fieldError(fieldId: string) {
    return error?.fieldId === fieldId ? { 'aria-invalid': true, 'aria-describedby': errorId } : {}
  }

  function clearFieldError(fieldId: string) {
    setError((previous) => (previous?.fieldId === fieldId ? undefined : previous))
  }

  function revealInvalidField(event: FormEvent<HTMLFormElement>) {
    const input = event.target
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return
    if (!input.id) return
    event.preventDefault()
    if (revealingInvalid.current) return
    revealingInvalid.current = true
    const panel = input.closest<HTMLElement>('[hidden][data-companion-panel]')?.dataset
      .companionPanel
    if (panel && active === 'stats') setStatsSection(panel as CompanionStatSection)
    else if (panel && active === 'rules') setSelectedRule(panel)
    reportFieldError(input.id, input.validationMessage)
    requestAnimationFrame(() => {
      revealingInvalid.current = false
    })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (uploading) return
    if (active === 'type' && supportsManual && !name.trim()) {
      reportFieldError(`${id}-name`, 'Enter a name for your companion.')
      return
    }
    if (active === 'type' && creating && !type) {
      reportFieldError(
        fromSpell ? `${id}-spell` : `${id}-type`,
        fromSpell ? 'Select a companion spell.' : 'Select a companion type.',
      )
      return
    }
    if (active === 'type' && creating && fromSpell && !spellBase) {
      reportFieldError(`${id}-spell`, 'Choose an available creature form and spell source.')
      return
    }
    if (step < steps.length) {
      goToStep(step + 1)
      return
    }
    const { cover: originalArt, transform: originalFrame = DEFAULT_COMPANION_COVER_TRANSFORM } =
      readCompanionCoverAssignment(initialCover)
    const coverChanged =
      selectedCover !== originalArt ||
      transform.zoom !== originalFrame.zoom ||
      transform.panX !== originalFrame.panX ||
      transform.panY !== originalFrame.panY ||
      transform.rotation !== originalFrame.rotation
    try {
      const newId = onSave(snapshot, {
        id: companion?.id,
        draft: supportsManual
          ? { kind: 'manual', record: buildManualDraft(manual?.id ?? crypto.randomUUID(), name) }
          : {
              kind: 'earned',
              details: earnedProfile && {
                name,
                notes,
                overrides: buildEarnedOverrides(),
                drakeEssence: drake ? essence : undefined,
              },
            },
        cover: coverChanged
          ? { assignment: createCompanionCoverAssignment(selectedCover, transform) }
          : undefined,
      })
      onClose()
      if (newId) onCreated?.(newId)
    } catch (failure) {
      setError({
        message:
          failure instanceof Error ? failure.message : 'The companion changes couldn’t be applied.',
      })
    }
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
      <form
        className="companion-edit-form"
        onSubmit={submit}
        onInvalidCapture={revealInvalidField}
        onChange={(event) => {
          if (event.target instanceof HTMLElement) clearFieldError(event.target.id)
        }}
      >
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
                        {...fieldError(`${id}-name`)}
                      />
                    </div>
                    {supportsManual && fromSpell && (
                      <div className="grid grid-cols-2 gap-3">
                        <div className="col-span-2 space-y-2">
                          <Label htmlFor={`${id}-spell`}>Companion spell</Label>
                          <Select
                            value={routeId ?? ''}
                            onValueChange={(value) => {
                              const next = routes.find(({ id }) => id === value)
                              if (!next) return
                              setType(
                                next.kind === 'familiar'
                                  ? 'familiar'
                                  : next.kind === 'servant' || next.kind === 'homunculus'
                                    ? 'pet'
                                    : next.kind === 'animateDead' || next.kind === 'simulacrum'
                                      ? 'follower'
                                      : 'mount',
                              )
                              selectBase(
                                undefined,
                                undefined,
                                {
                                  spell: { name: next.spell.name, source: next.spell.source },
                                  profileId: next.profileId,
                                  level: next.spell.level,
                                  spirit: companionSpellUsesSpirit(next) ? 'fey' : undefined,
                                },
                                undefined,
                              )
                            }}
                          >
                            <SelectTrigger id={`${id}-spell`} {...fieldError(`${id}-spell`)}>
                              <SelectValue placeholder="Choose a spell" />
                            </SelectTrigger>
                            <SelectContent>
                              {spellSetup && !route && routeId && (
                                <SelectItem value={routeId}>
                                  {spellSetup.spell.name} · source unavailable
                                </SelectItem>
                              )}
                              {routes.map(({ id, spell, label }) => (
                                <SelectItem key={id} value={id}>
                                  {spell.name} · {spell.source} · {label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        {route && spellSetup && (
                          <>
                            <div className="space-y-2">
                              <Label htmlFor={`${id}-spell-level`}>Spell level for sheet</Label>
                              <Select
                                value={String(spellSetup.level)}
                                onValueChange={(value) =>
                                  setSpellSetup({
                                    ...spellSetup,
                                    level: Number(value),
                                    quantity: undefined,
                                  })
                                }
                              >
                                <SelectTrigger id={`${id}-spell-level`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {route.levels.map((level) => (
                                    <SelectItem key={level} value={String(level)}>
                                      {level}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            {companionSpellUsesSpirit(route) && (
                              <div className="space-y-2">
                                <Label htmlFor={`${id}-spirit`}>Spirit type</Label>
                                <Select
                                  value={spellSetup.spirit}
                                  onValueChange={(value) => {
                                    const spirit = COMPANION_SPIRIT_TYPES.find(
                                      (option) => option === value,
                                    )
                                    if (spirit)
                                      selectBase(presetId, bestiary, { ...spellSetup, spirit })
                                  }}
                                >
                                  <SelectTrigger id={`${id}-spirit`} className="capitalize">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {COMPANION_SPIRIT_TYPES.map((option) => (
                                      <SelectItem
                                        key={option}
                                        value={option}
                                        className="capitalize"
                                      >
                                        {option}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            )}
                            {route.kind === 'animateDead' && (
                              <div className="space-y-2">
                                <Label htmlFor={`${id}-undead-quantity`}>
                                  Creatures represented
                                </Label>
                                <Select
                                  value={String(spellSetup.quantity ?? 1)}
                                  onValueChange={(value) =>
                                    setSpellSetup({ ...spellSetup, quantity: Number(value) })
                                  }
                                >
                                  <SelectTrigger id={`${id}-undead-quantity`}>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {Array.from(
                                      { length: 1 + (spellSetup.level - route.spell.level) * 2 },
                                      (_, index) => index + 1,
                                    ).map((quantity) => (
                                      <SelectItem key={quantity} value={String(quantity)}>
                                        {quantity}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            )}
                            {!fixedForm && (
                              <div className="space-y-2">
                                <Button
                                  type="button"
                                  variant="outline"
                                  ref={bestiaryButton}
                                  onClick={() => setBestiaryOpen(true)}
                                >
                                  {bestiary
                                    ? `${bestiary.name} · ${bestiary.source}`
                                    : 'Choose creature form'}
                                </Button>
                                {route.kind === 'simulacrum' && (
                                  <SimulacrumSubjectPicker
                                    sourceData={snapshot.sourceData}
                                    spellSource={route.spell.source}
                                    selectedId={snapshotCharacterId}
                                    savedName={
                                      snapshotCharacterId ? subjectSnapshot?.name : undefined
                                    }
                                    onSelect={(id, captured) =>
                                      selectBase(undefined, undefined, spellSetup, captured, id)
                                    }
                                  />
                                )}
                              </div>
                            )}
                            {(route.kind === 'legacySteed' || route.kind === 'greaterSteed') && (
                              <div className="space-y-2">
                                <Label htmlFor={`${id}-steed-language`}>Language understood</Label>
                                <Input
                                  id={`${id}-steed-language`}
                                  maxLength={80}
                                  value={spellSetup.language ?? ''}
                                  onChange={(event) =>
                                    setSpellSetup({
                                      ...spellSetup,
                                      language: event.target.value || undefined,
                                    })
                                  }
                                />
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                    {supportsManual && !fromSpell && (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <CompanionTypeField
                            id={`${id}-type`}
                            value={type}
                            onChange={selectType}
                            required={creating}
                            errorId={fieldError(`${id}-type`)['aria-describedby']}
                          />
                          <div className="min-w-0 space-y-2">
                            <Label htmlFor={`${id}-stat-block`}>Stat block</Label>
                            <SearchableSelect
                              id={`${id}-stat-block`}
                              label="Stat block"
                              searchLabel="Search stat blocks"
                              value={statBlockKey}
                              unavailableLabel={
                                bestiary &&
                                `${bestiary.name} · ${bestiary.source} (source unavailable)`
                              }
                              options={statBlockOptions}
                              listedOptions={listedStatBlocks}
                              filter={
                                recommendationRole && {
                                  label: 'Show stat blocks',
                                  value: statBlockFilter,
                                  options: type === 'mount' ? mountFilters : roleFilters,
                                  onValueChange: (value) => {
                                    const option = (
                                      type === 'mount' ? mountFilters : roleFilters
                                    ).find((item) => item.value === value)
                                    if (option) setStatBlockFilter(option.value)
                                  },
                                }
                              }
                              guidance={
                                type === 'mount'
                                  ? riderSize
                                    ? `${RACE_SIZE_LABELS[riderSize]} rider. Compatibility checks size. Suitability and willingness are table decisions.`
                                    : 'Character size is unavailable for compatibility checks.'
                                  : undefined
                              }
                              onValueChange={(value) => {
                                const option = statBlockOptions.find(
                                  (entry) => entry.value === value,
                                )
                                if (option) selectBase(option.preset, option.bestiary)
                              }}
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 items-end gap-3">
                          <div className="space-y-2">
                            <Label htmlFor={`${id}-rules-basis`}>Rules basis</Label>
                            <Select
                              value={basis ?? 'character'}
                              onValueChange={(value) =>
                                setBasis(value === '2014' || value === '2024' ? value : undefined)
                              }
                            >
                              <SelectTrigger id={`${id}-rules-basis`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="character">
                                  Character default · {character.originSystem}
                                </SelectItem>
                                <SelectItem value="2014">2014</SelectItem>
                                <SelectItem value="2024">2024</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                      </>
                    )}
                    {supportsManual && fromSpell && bestiaryOpen && (
                      <SelectionModal
                        open
                        onOpenChange={setBestiaryOpen}
                        returnFocusRef={bestiaryButton}
                        title="Choose from Bestiary"
                        items={spellBestiaryOptions}
                        getItemId={companionCreatureKey}
                        getItemLabel={(item) => `${item.name} · ${item.source}`}
                        matchItem={(item, search) =>
                          `${item.name} ${item.source}`.toLowerCase().includes(search.toLowerCase())
                        }
                        renderCard={(item) => (
                          <div>
                            <strong>{item.name}</strong>
                            <p>{item.source}</p>
                          </div>
                        )}
                        renderSelectionDetails={([item]) => {
                          if (!item) return null
                          const row = getManualCompanionRow(
                            {
                              id: 'preview',
                              name: item.name,
                              size: 'M',
                              bestiary: { name: item.name, source: item.source },
                              companionType: type,
                            },
                            character.originSystem,
                            creatures,
                          )
                          return (
                            <CompanionDetail
                              companion={row}
                              stats={getCharacterCompanionStats(row, calculation)}
                            />
                          )
                        }}
                        categories={[
                          { key: 'creature', label: 'Creature', max: 1, test: () => true },
                        ]}
                        swapOnLimit
                        onConfirm={(_, [item]) => {
                          if (!item) return
                          const snapshot =
                            route?.kind === 'simulacrum'
                              ? captureCompanionSnapshot(item)
                              : undefined
                          if (route?.kind === 'simulacrum' && !snapshot) {
                            setError({
                              message: 'This creature could not be saved as a companion snapshot.',
                            })
                            return
                          }
                          selectBase(
                            undefined,
                            { name: item.name, source: item.source },
                            spellSetup,
                            snapshot,
                          )
                        }}
                      />
                    )}
                    {drake && (
                      <div className="space-y-2">
                        <Label htmlFor={`${id}-essence`}>Draconic Essence</Label>
                        <Select
                          value={essence ?? 'unspecified'}
                          onValueChange={(value) =>
                            setEssence(DRAKE_ESSENCES.find((option) => option === value))
                          }
                        >
                          <SelectTrigger id={`${id}-essence`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="unspecified">Choose at the table</SelectItem>
                            {DRAKE_ESSENCES.map((option) => (
                              <SelectItem key={option} value={option} className="capitalize">
                                {option}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    {earnedProfile && (
                      <p className="text-sm text-muted-foreground">
                        Granted by {earnedProfile.label}
                        {earnedProfile.featureSource ? ` · ${earnedProfile.featureSource}` : ''}.{' '}
                        Any form choices are managed in the owning feature.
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
                      aria-controls={`${id}-cover-controls`}
                      onClick={() => setFramingOpen(!framingOpen)}
                    >
                      {framingOpen ? 'Back to images' : 'Adjust cover'}
                    </Button>
                  </WorkspacePaneHeader>
                  <div id={`${id}-cover-controls`} className="flex min-h-0 flex-1 flex-col">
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
                  </div>
                </section>
              </div>
              <div className="companion-add-preview">
                <section
                  aria-label="Details preview"
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable companion details also need keyboard access.
                  tabIndex={0}
                  className="companion-add-preview-body companion-preview-focus"
                >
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
                </section>
              </div>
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
              fieldError={fieldError}
              onFieldChange={clearFieldError}
              source={baseline}
              frozenSource={!!subjectSnapshot}
              saveTraining={saveTraining}
              onSaveTrainingChange={setSaveTraining}
              section={statsSection}
              onSectionChange={(section) => {
                setStatsSection(section)
                setError(undefined)
              }}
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
              scaling={
                supportsManual &&
                !fromSpell && (
                  <section className="companion-stat-block" aria-label="Owner scaling">
                    <h4>
                      Owner scaling{' '}
                      <small>Add to the base stat. An entered total takes precedence.</small>
                    </h4>
                    <div className="companion-stat-combat">
                      {(
                        [
                          ['armorClass', 'Armor Class scaling'],
                          ['maxHp', 'Maximum HP scaling'],
                          ['walkingSpeed', 'Walking speed scaling'],
                        ] as const
                      ).map(([field, label]) => (
                        <div key={field} className="space-y-1">
                          <Label htmlFor={`${id}-scale-${field}`}>{label}</Label>
                          <Select
                            value={scaling?.[field] ? JSON.stringify(scaling[field]) : 'none'}
                            onValueChange={(value) => {
                              const next: NonNullable<ManualCompanionStatistics['ownerScaling']> = {
                                ...scaling,
                              }
                              const option = scaleOptions.find(
                                ({ value: input }) => JSON.stringify(input) === value,
                              )
                              if (option) next[field] = option.value
                              else delete next[field]
                              setScaling(Object.keys(next).length ? next : {})
                            }}
                          >
                            <SelectTrigger id={`${id}-scale-${field}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">Off</SelectItem>
                              {scaling?.[field] &&
                                !scaleOptions.some(
                                  ({ value }) =>
                                    JSON.stringify(value) === JSON.stringify(scaling[field]),
                                ) && (
                                  <SelectItem value={JSON.stringify(scaling[field])}>
                                    Owner source unavailable
                                  </SelectItem>
                                )}
                              {scaleOptions.map(({ value, label }) => (
                                <SelectItem
                                  key={JSON.stringify(value)}
                                  value={JSON.stringify(value)}
                                >
                                  {label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      ))}
                    </div>
                  </section>
                )
              }
            />
          )}
          {active === 'rules' && (
            <CompanionRulesEditor
              edition={exampleRuleset}
              originSystem={character.originSystem}
              creature={earnedCreature ?? baseline}
              presetId={presetId}
              owner={earnedStats?.ownerRules}
              classic={classicCompanion}
              selectedKey={selectedRule}
              onSelect={(selection) => {
                setSelectedRule(selection)
                setError(undefined)
              }}
              fieldError={fieldError}
              onFieldChange={clearFieldError}
              groups={ruleSections.map((section) => ({
                section,
                changes: earnedRuleEdits[section],
                drafts: ruleDrafts[section] ?? [],
                onChangeDrafts: (drafts) =>
                  setRuleDrafts((previous) => ({ ...previous, [section]: drafts })),
              }))}
              onChangePreset={editPresetRule}
            />
          )}
        </div>
        {supportsManual && !fromSpell && (
          <CompanionMountWarning message={mountWarning} className="px-4 pb-2" />
        )}
        {error && (
          <p id={errorId} role="alert" className="companion-add-error">
            {error.message}
          </p>
        )}
        <DialogFooter className="companion-edit-footer">
          {steps.length > 1 && (
            <div className="min-w-0 max-w-full">
              <WizardStepStatus
                currentStep={step}
                totalSteps={steps.length}
                label={steps[step - 1].label}
                className="sr-only"
              />
              <WizardNavigation
                steps={steps}
                label="Companion editing progress"
                currentStep={step}
                completedThrough={step - 1}
                onRevisit={goToStep}
                isPending={uploading}
              />
            </div>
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
