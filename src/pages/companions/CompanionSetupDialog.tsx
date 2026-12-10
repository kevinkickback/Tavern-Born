import { PencilSimple, Plus, Sword } from '@phosphor-icons/react'
import { type FormEvent, type Ref, type RefObject, useId, useMemo, useRef, useState } from 'react'
import { WizardNavigation, WizardStepStatus } from '@/components/character/wizard/WizardNavigation'
import { useRulesPreview } from '@/components/editor/RulesPreviewManager'
import { SelectionModal } from '@/components/modals/SelectionModal'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import type {
  CompanionEditSession,
  CompanionMutations,
} from '@/hooks/character/useCompanionMutations'
import { getCreatureSpellcastingRules } from '@/lib/5etools/creatureStatBlock'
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
  canEmpowerFamiliar,
  getBattleFamiliarSetup,
  getCalculatedCompanionRoster,
  getCompanionCoverAssignment,
  getEmpoweredFamiliarRow,
  getManualCompanionRow,
  getNewCompanionSpellSheetRoutes,
  getVestigeSemblanceRow,
  getWildFamiliarSetup,
  type RosterCompanion,
  updateCompanionDetails,
} from '@/lib/character/companionDetails'
import { getCompanionPreset } from '@/lib/character/companionPresets'
import {
  type CompanionRuleSection,
  changeEarnedCompanionRule,
  editablePresetRules,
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
  getFamiliarBenefits,
  getFamiliarCastingChoices,
  matchesFamiliarForm,
} from '@/lib/character/familiarCompanionRules'
import {
  getAdvisedCompanionStatBlocks,
  getManualCompanionRiderSize,
  getManualMountWarning,
} from '@/lib/character/manualCompanionAdvice'
import {
  initialManualStatDraft,
  manualStatDefaults,
  readManualStatDraft,
} from '@/lib/character/manualCompanionStats'
import { applyDrakeSheetRules } from '@/lib/character/rangerCompanion'
import { applyReanimatedCompanionRules } from '@/lib/character/reanimatedCompanion'
import { getWildCompanionFormId, getWildCompanionFormOptions } from '@/lib/character/wildCompanion'
import { COMPANION_COVER_IDS } from '@/lib/schema/companionCoverIds'
import type { CompanionPresetId } from '@/lib/schema/companionPresetIds'
import {
  COMPANION_NAME_MAX_LENGTH,
  COMPANION_NOTES_MAX_LENGTH,
} from '@/lib/schema/companionTextLimits'
import {
  COMPANION_SPIRIT_TYPES,
  type CompanionCreatureReference,
  type CompanionSnapshot,
  type CompanionSpellSetup,
  CUSTOM_COMPANION_SIZES,
  companionRuleFields,
  DRAKE_ESSENCES,
  type EarnedCompanionOverrides,
  type EarnedCompanionRuleEdit,
  getSelectableManualCompanionType,
  MANUAL_COMPANION_TYPES,
  type SelectableManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import type {
  Character,
  CharacterCustomCompanion,
  CompanionRuleEntry,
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
import { CompanionSectionHeading } from './CompanionSectionHeading'
import {
  BattleFamiliarFields,
  FamiliarBenefitFields,
  SpellSetupSelect,
  SummonFields,
} from './CompanionSpellSetupFields'
import { type CompanionStatSection, CompanionStatsFields } from './CompanionStatsFields'
import { CompanionFieldHelp, CompanionTypeField } from './CustomCompanionForms'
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
  battle?: NonNullable<ReturnType<typeof getEmpoweredFamiliarRow>>
}

const typeStep = { id: 'type', label: 'Type' }
const statsStep = { id: 'stats', label: 'Stats' }
const rulesStep = { id: 'rules', label: 'Actions & Traits' }
const mainRuleSections = ['actions', 'traits', 'bonusActions', 'reactions'] as const
const extraRuleSections = ['legendaryActions', 'mythicActions'] as const
const allRuleSections = [...mainRuleSections, ...extraRuleSections]
const presetFilters = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'all', label: 'All creatures' },
] as const

export function CompanionSetupDialog({
  character,
  companion,
  calculation,
  mutations,
  triggerRef,
  onCreated,
  fromSpell,
  battle,
}: {
  character: Character
  companion?: RosterCompanion
  calculation: CharacterCalculationContext
  mutations: CompanionMutations
  triggerRef?: Ref<HTMLButtonElement>
  battle?: EditSnapshot['battle']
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
                battle,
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
            aria-label={
              battle ? `Edit Battle Familiar PDF for ${companion.name}` : `Edit ${companion.name}`
            }
            className="companion-roster-tool"
          >
            {battle ? <Sword aria-hidden /> : <PencilSimple aria-hidden />}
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
  const { character, companion, calculation, battle: editedBattle } = snapshot
  const id = useId()
  const creating = !companion
  const manual = !editedBattle && companion?.kind === 'manual' ? companion.custom : undefined
  const [battleSetup, setBattleSetup] = useState(
    !editedBattle && companion ? getBattleFamiliarSetup(companion) : undefined,
  )
  const [previewBattle, setPreviewBattle] = useState(false)
  const [semblanceForm, setSemblanceForm] = useState(
    companion && companion.kind !== 'manual' ? companion.details?.semblanceForm : undefined,
  )
  const fromSpell = !!(snapshot.fromSpell || manual?.spellSetup)
  const [spellSetup, setSpellSetup] = useState<CompanionSpellSetup | undefined>(manual?.spellSetup)
  const [subjectSnapshot, setSubjectSnapshot] = useState(manual?.snapshot)
  const [snapshotCharacterId, setSnapshotCharacterId] = useState(manual?.snapshotCharacterId)
  const routes = useMemo(
    () =>
      fromSpell || (!editedBattle && companion && canEmpowerFamiliar(companion))
        ? getCompanionSpellSheetRoutes(calculation)
        : [],
    [calculation, companion, editedBattle, fromSpell],
  )
  const routeId = spellSetup && companionSpellRouteId(spellSetup.spell, spellSetup.profileId)
  const route = routes.find(({ id }) => id === routeId)
  const battleRoutes = routes.filter(({ kind }) => kind === 'battleFamiliar')
  const battleRouteId =
    battleSetup && companionSpellRouteId(battleSetup.spell, battleSetup.profileId)
  const battleRoute = battleRoutes.find(({ id }) => id === battleRouteId)
  const existingFamiliar =
    creating &&
    character.customCompanions?.some(({ spellSetup }) => spellSetup?.spell.name === 'Find Familiar')
  const spellRoutes = useMemo(
    () => (fromSpell && creating ? getNewCompanionSpellSheetRoutes(calculation) : routes),
    [calculation, creating, fromSpell, routes],
  )
  const fixedForm = route && companionSpellFixedForm(route)
  const familiarChoices =
    route?.familiar && route.kind === 'familiar'
      ? getFamiliarCastingChoices(route.familiar, route.spell)
      : undefined
  const spiritTypes = familiarChoices?.undead
    ? [...COMPANION_SPIRIT_TYPES, 'undead' as const]
    : COMPANION_SPIRIT_TYPES
  const supportsManual = creating || !!manual
  const wildForm = !editedBattle && companion?.kind === 'reference' ? companion.wildForm : undefined
  const [wildSelection, setWildSelection] = useState<{ reference?: CompanionCreatureReference }>()
  const [wildFamiliarOptions, setWildFamiliarOptions] = useState(
    companion?.kind === 'reference' ? companion.details?.familiarOptions : undefined,
  )
  const originalWildOptions =
    companion?.kind === 'reference' ? companion.details?.familiarOptions : undefined
  const familiarOptionsChanged =
    JSON.stringify(originalWildOptions) !== JSON.stringify(wildFamiliarOptions)
  const wildFamiliarChoices = useMemo(
    () =>
      wildForm?.source === 'XPHB' && wildForm.declaration
        ? getFamiliarCastingChoices(
            getFamiliarBenefits(character, calculation.lookups.primary),
            getWildFamiliarSetup().spell,
          )
        : undefined,
    [calculation.lookups.primary, character, wildForm],
  )
  const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
  const displayedCompanion = useMemo(() => {
    if ((!wildSelection && !familiarOptionsChanged) || !wildForm || !companion) return companion
    const wildCompanionForms = {
      ...character.wildCompanionForms,
      [wildForm.source]: wildSelection ? wildSelection.reference : wildForm.reference,
    }
    return getCalculatedCompanionRoster(calculation, {
      ...character,
      wildCompanionForms,
      companionDetails: updateCompanionDetails(character.companionDetails, companion.id, {
        ...character.companionDetails?.[companion.id],
        familiarOptions: wildFamiliarOptions,
      }),
    }).managed.find((row) => row.id === companion.id)
  }, [
    calculation,
    character,
    companion,
    familiarOptionsChanged,
    wildFamiliarOptions,
    wildForm,
    wildSelection,
  ])
  const earnedProfile =
    !editedBattle &&
    displayedCompanion &&
    displayedCompanion.kind !== 'manual' &&
    (displayedCompanion.creature || wildForm)
      ? displayedCompanion
      : undefined
  const [resetReference, setResetReference] = useState(false)
  const supportsEditor = supportsManual || !!earnedProfile || !!editedBattle
  const classicCompanion = earnedProfile?.kind === 'choice' && !!earnedProfile.classicRangerLevel
  const savedOverrides = editedBattle?.overrides ?? earnedProfile?.overrides
  const resetIncludesRules = !!editedBattle || earnedProfile?.kind === 'reference'
  const drake = earnedProfile?.kind === 'feature' ? earnedProfile.drakeSheet : undefined
  const [essence, setEssence] = useState(earnedProfile?.details?.drakeEssence)
  const reanimation = earnedProfile?.kind === 'reference' ? earnedProfile.reanimation : undefined
  const [referenceOptions, setReferenceOptions] = useState(
    earnedProfile?.details?.referenceOptions ?? [],
  )
  const availableReferenceOptions = reanimation?.rules.options ?? []
  const activeReferenceOptions = referenceOptions.filter((name) =>
    availableReferenceOptions.some((option) => option.name === name),
  )
  const earnedCreature =
    editedBattle?.creature ??
    (drake
      ? applyDrakeSheetRules(drake.base, drake.rules, essence)
      : reanimation
        ? applyReanimatedCompanionRules(reanimation.base, reanimation.rules, referenceOptions)
        : earnedProfile?.creature)
  const earnedStats = editedBattle
    ? getCharacterCompanionStats({ ...editedBattle, overrides: undefined }, calculation)
    : earnedProfile &&
      getCharacterCompanionStats(
        { ...earnedProfile, creature: earnedCreature, overrides: undefined },
        calculation,
      )
  const initialName = editedBattle?.name ?? manual?.name ?? earnedProfile?.details?.name ?? ''
  const initialNotes = manual?.notes ?? earnedProfile?.details?.notes ?? ''
  const initialCover = companion && getCompanionCoverAssignment(character, companion)
  const [name, setName] = useState(initialName)
  const [notes, setNotes] = useState(initialNotes)
  const [type, setType] = useState(manual?.companionType)
  const [statBlockFilter, setStatBlockFilter] = useState('recommended')
  const [size, setSize] = useState(manual?.size ?? savedOverrides?.size)
  const creatures = catalogs?.creatures
  const wildOptions = useMemo(
    () =>
      wildForm
        ? [
            {
              value: getWildCompanionFormId(undefined),
              label: `${wildForm.defaultCreature.name} (bundled)`,
              reference: undefined,
            },
            ...getWildCompanionFormOptions(wildForm, catalogs).map(({ name, source }) => ({
              value: getWildCompanionFormId({ name, source }),
              label: `${name} · ${source}`,
              reference: { name, source },
            })),
          ]
        : [],
    [catalogs, wildForm],
  )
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
  const chosenCreature = familiarChoices?.undead && resolveCompanionCreature(bestiary, creatures)
  const undeadForm =
    !!chosenCreature &&
    matchesFamiliarForm(chosenCreature, route?.familiar?.necromancer?.forms ?? [])
  const [formEdits, setFormEdits] = useState(manual?.formEdits ?? {})
  const [formStatistics, setFormStatistics] = useState(manual?.statistics)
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
  const [ruleDrafts, setRuleDrafts] = useState<
    Partial<Record<CompanionRuleSection, CompanionRuleDraft[]>>
  >(() =>
    Object.fromEntries(
      allRuleSections.map((section) => [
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
      allRuleSections.map((section) => [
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
  const originSystem = character.originSystem
  const recommendationRole = getSelectableManualCompanionType(type)
  const statBlockKey = manualCompanionFormKey(presetId, bestiary)
  const statBlockOptions = useMemo(
    () =>
      supportsManual && !fromSpell
        ? getAdvisedCompanionStatBlocks(
            getManualCompanionStatBlockOptions(
              creatures,
              originSystem,
              [presetId, manual?.preset].filter((id) => id !== undefined),
              formEdits,
            ),
            {
              type: recommendationRole,
              rider: riderSize,
              edition: originSystem,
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
      originSystem,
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
    !recommendationRole || statBlockFilter === 'all'
      ? statBlockOptions
      : statBlockOptions.filter((option) => option.recommended)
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
  const spellSkillBond =
    spellBase &&
    spellBase.spellLevelBond !== undefined &&
    (editablePresetRules(baseline, 'traits', earnedRuleEdits.traits).some(
      ({ entry }) => entry.name === 'Magic Bond' || entry.name === 'Talented',
    ) ||
      ruleDrafts.traits?.some(({ name }) => name === 'Magic Bond'))
      ? spellBase.spellLevelBond
      : undefined
  const spellcastingRules = getCreatureSpellcastingRules(baseline?.spellcasting)
  const ruleSections = [
    ...mainRuleSections,
    ...extraRuleSections.filter((section) => {
      const field = companionRuleFields[section]
      return (
        baseline?.[field]?.length ||
        spellcastingRules.some((rule) => rule.field === field) ||
        ruleDrafts[section]?.length ||
        earnedRuleEdits[section]?.length
      )
    }),
  ]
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
  const exampleRuleset =
    (editedBattle ? '2024' : earnedRuleset) ||
    (fromSpell ? (manual?.rulesBasis ?? manual?.statistics?.ruleset ?? originSystem) : originSystem)
  const subtitle =
    companion && companion.kind !== 'manual'
      ? companion.featureName
      : (spellSetup?.spell.name ?? MANUAL_COMPANION_TYPES[type ?? 'custom'])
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
  const previewName = draftName || displayedCompanion?.baseName || 'Unnamed companion'
  const basePreview = getDetailsPreview()
  const empoweredPreview =
    basePreview && battleSetup && getEmpoweredFamiliarRow(basePreview, battleSetup, calculation)
  const semblanceOptions =
    companion?.kind === 'feature' && 'semblance' in companion
      ? companion.semblance?.forms
      : undefined
  const alternatePreview =
    empoweredPreview ||
    (basePreview && getVestigeSemblanceRow(basePreview, semblanceForm, calculation))
  const previewCompanion = previewBattle && alternatePreview ? alternatePreview : basePreview

  function getDetailsPreview() {
    if (active !== 'type') return
    if (editedBattle) return { ...editedBattle, overrides: buildEarnedOverrides() }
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
      battleFamiliar: battleSetup,
      snapshot: subjectSnapshot,
      snapshotCharacterId,
      rulesBasis: manual?.rulesBasis,
      formEdits: Object.keys(formEdits).length ? formEdits : undefined,
      ...readManualStatDraft(statDraft, formStatistics, saveTraining),
      rules: readRuleEdits(),
    }
  }

  function readRuleEdits() {
    const rules: EarnedCompanionOverrides['rules'] = {}
    for (const section of allRuleSections) {
      const added = serializeCompanionRules(ruleDrafts[section] ?? [])
      const edits = earnedRuleEdits[section]
      if (added?.length || edits?.length)
        rules[section] = { added, edits: edits?.length ? edits : undefined }
    }
    return Object.keys(rules).length ? rules : undefined
  }

  function buildEarnedOverrides(): EarnedCompanionOverrides | undefined {
    const stats = readManualStatDraft(
      statDraft,
      resetReference ? undefined : savedOverrides?.statistics,
      saveTraining,
    )
    const overrides = {
      ...stats,
      size,
      rules: readRuleEdits(),
    }
    return Object.values(overrides).some((value) => value !== undefined) ? overrides : undefined
  }

  function loadEarnedOverrides(overrides?: EarnedCompanionOverrides) {
    setSize(overrides?.size)
    setStatDraft(initialManualStatDraft(overrides))
    setSaveTraining(overrides?.statistics?.saveTraining ?? {})
    setEarnedRuleEdits(
      Object.fromEntries(
        allRuleSections.map((section) => [section, overrides?.rules?.[section]?.edits]),
      ),
    )
    setRuleDrafts(
      Object.fromEntries(
        allRuleSections.map((section) => [
          section,
          (overrides?.rules?.[section]?.added ?? []).map(createCompanionRuleDraft),
        ]),
      ),
    )
    setSelectedRule(undefined)
    setError(undefined)
  }

  function selectWildForm(reference?: CompanionCreatureReference) {
    if (!wildForm) return
    const wildCompanionForms = { ...character.wildCompanionForms, [wildForm.source]: reference }
    const row = getCalculatedCompanionRoster(calculation, {
      ...character,
      wildCompanionForms,
    }).managed.find((row) => row.id === companion?.id)
    if (row?.kind !== 'reference' || !row.creature) return
    setWildSelection({ reference })
    setResetReference(false)
    loadEarnedOverrides(row.overrides)
  }

  function resetEarnedStats() {
    if (resetIncludesRules) {
      setResetReference(true)
      loadEarnedOverrides()
      return
    }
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
    setFormStatistics(next?.statistics)
    setPresetId(nextPreset)
    setBestiary(nextBestiary)
    setSpellSetup(nextSpell)
    setSubjectSnapshot(nextSnapshot)
    setSnapshotCharacterId(nextSnapshotCharacterId)
    setSize(next?.size)
    setStatDraft(initialManualStatDraft(next))
    setSaveTraining(
      getManualCompanionSaveTraining(
        nextPreset
          ? getCompanionPreset(nextPreset).creature
          : (nextSnapshot ?? resolveCompanionCreature(nextBestiary, creatures)),
        next?.statistics,
      ),
    )
    setEarnedRuleEdits(
      Object.fromEntries(
        allRuleSections.map((section) => [section, next?.rules?.[section]?.edits]),
      ),
    )
    setRuleDrafts(
      Object.fromEntries(
        allRuleSections.map((section) => [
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
    if (active === 'type' && wildForm && !earnedCreature) {
      reportFieldError(`${id}-wild-form`, 'Choose an available Wild Companion form.')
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
        draft: editedBattle
          ? { kind: 'battle', overrides: buildEarnedOverrides() }
          : supportsManual
            ? { kind: 'manual', record: buildManualDraft(manual?.id ?? crypto.randomUUID(), name) }
            : {
                kind: 'earned',
                wildForm: wildSelection,
                familiarOptionsChanged,
                battleFamiliarChanged:
                  JSON.stringify(battleSetup) !==
                  JSON.stringify(companion && getBattleFamiliarSetup(companion)),
                details: earnedProfile && {
                  name,
                  notes,
                  overrides: buildEarnedOverrides(),
                  drakeEssence: drake ? essence : undefined,
                  semblanceForm,
                  referenceOptions: reanimation ? referenceOptions : undefined,
                  familiarOptions: wildFamiliarOptions,
                  battleFamiliar: battleSetup,
                },
              },
        cover:
          !editedBattle && coverChanged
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

  const hasResettableEdits =
    size !== undefined ||
    Object.keys(saveTraining).length > 0 ||
    Object.entries(statDraft).some(
      ([field, value]) =>
        value !== undefined &&
        (resetIncludesRules || (field !== 'currentHp' && field !== 'temporaryHp')),
    ) ||
    (resetIncludesRules &&
      (allRuleSections.some(
        (section) => ruleDrafts[section]?.length || earnedRuleEdits[section]?.length,
      ) ||
        (!resetReference &&
          (savedOverrides?.statistics?.spellcastingText ||
            savedOverrides?.statistics?.ownerScaling))))

  const notesControl = (
    <div className="space-y-2">
      <CompanionSectionHeading>
        <Label htmlFor={`${id}-notes`}>Notes</Label>
      </CompanionSectionHeading>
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
        <DialogTitle ref={titleRef} tabIndex={-1} className="wrap-anywhere outline-none">
          {editedBattle
            ? `Edit Battle Familiar PDF for ${editedBattle.name}`
            : companion
              ? `Edit ${(supportsEditor && draftName) || companion.name}`
              : 'Add companion'}
        </DialogTitle>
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
                    <div className="min-w-0 space-y-2">
                      <Label htmlFor={`${id}-name`}>Name</Label>
                      <Input
                        data-active-step-heading
                        id={`${id}-name`}
                        required={supportsManual}
                        readOnly={!!editedBattle}
                        maxLength={COMPANION_NAME_MAX_LENGTH}
                        placeholder={earnedProfile?.baseName}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        {...fieldError(`${id}-name`)}
                      />
                    </div>
                    {editedBattle && (
                      <p className="text-sm text-muted-foreground">
                        These edits apply to the Battle Familiar PDF presentation.
                      </p>
                    )}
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
                                next.kind === 'familiar' || next.kind === 'battleFamiliar'
                                  ? 'familiar'
                                  : next.kind === 'servant' || next.kind === 'homunculus'
                                    ? 'pet'
                                    : next.kind === 'animateDead' ||
                                        next.kind === 'simulacrum' ||
                                        next.kind === 'summon'
                                      ? 'follower'
                                      : 'mount',
                              )
                              selectBase(
                                undefined,
                                undefined,
                                {
                                  spell: { name: next.spell.name, source: next.spell.source },
                                  profileId: next.profileId,
                                  level: next.castModes?.[0]?.levels[0] ?? next.spell.level,
                                  spirit: companionSpellUsesSpirit(next) ? 'fey' : undefined,
                                  castMode: next.castModes?.[0].mode,
                                  ...(next.kind === 'battleFamiliar' && {
                                    battleForm: 'Brute' as const,
                                  }),
                                  ...(next.kind === 'summon' && {
                                    summonForm: next.templateForms?.[0]?.label,
                                  }),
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
                              {spellRoutes.map(({ id, spell, label }) => (
                                <SelectItem key={id} value={id}>
                                  {spell.name} · {spell.source} · {label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {existingFamiliar && (
                            <p className="text-sm text-muted-foreground">
                              Open your saved familiar to change its casting source or form.
                            </p>
                          )}
                        </div>
                        {route && spellSetup && (
                          <>
                            {route.mascot && !route.mascot.forms.length && (
                              <p className="col-span-2 text-sm text-muted-foreground">
                                Select a Strixhaven Initiate college to unlock its mascot form.
                              </p>
                            )}
                            {!route.castModes && (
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
                            )}
                            {companionSpellUsesSpirit(route) &&
                              (undeadForm ? (
                                <div className="space-y-2 text-sm">
                                  <p className="font-medium">Creature type</p>
                                  <p>Undead</p>
                                </div>
                              ) : (
                                <div className="space-y-2">
                                  <Label htmlFor={`${id}-spirit`}>Spirit type</Label>
                                  <Select
                                    value={spellSetup.spirit}
                                    onValueChange={(value) => {
                                      const spirit = spiritTypes.find((option) => option === value)
                                      if (spirit)
                                        selectBase(presetId, bestiary, { ...spellSetup, spirit })
                                    }}
                                  >
                                    <SelectTrigger id={`${id}-spirit`} className="capitalize">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {spiritTypes.map((option) => (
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
                              ))}
                            {route.kind === 'summon' && route.castModes && (
                              <div className="col-span-2">
                                <SummonFields
                                  id={`${id}-summon`}
                                  setup={spellSetup}
                                  modes={route.castModes}
                                  route={route}
                                  onChange={(next) => {
                                    if (next.summonForm === spellSetup.summonForm)
                                      setSpellSetup(next)
                                    else selectBase(undefined, undefined, next)
                                  }}
                                />
                              </div>
                            )}
                            {route.kind === 'battleFamiliar' && route.castModes && (
                              <div className="col-span-2">
                                <BattleFamiliarFields
                                  id={`${id}-battle`}
                                  setup={spellSetup}
                                  modes={route.castModes}
                                  onChange={(next) => {
                                    if (next.battleForm === spellSetup.battleForm)
                                      setSpellSetup(next)
                                    else selectBase(undefined, undefined, next)
                                  }}
                                />
                              </div>
                            )}
                            <FamiliarBenefitFields
                              id={`${id}-spell-benefits`}
                              values={spellSetup.familiarOptions}
                              available={{
                                ...familiarChoices,
                                ...(route.investment && { chainMovement: ['fly', 'swim'] }),
                              }}
                              onChange={(familiarOptions) =>
                                setSpellSetup({ ...spellSetup, familiarOptions })
                              }
                            />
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
                            {!fixedForm && !route.castModes && (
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
                      <div className="grid grid-cols-2 gap-3">
                        <CompanionTypeField
                          id={`${id}-type`}
                          value={type}
                          onChange={selectType}
                          required={creating}
                          errorId={fieldError(`${id}-type`)['aria-describedby']}
                        />
                        <div className="min-w-0 space-y-2">
                          <div className="flex min-h-5 items-center gap-1">
                            <Label htmlFor={`${id}-preset`}>Preset</Label>
                            <CompanionFieldHelp
                              label="preset"
                              text="Presets fill in a creature’s stats, traits, and actions."
                            />
                          </div>
                          <SearchableSelect
                            key={type ?? 'unselected'}
                            id={`${id}-preset`}
                            label="Preset"
                            searchLabel="Search presets"
                            disabled={!type}
                            value={statBlockKey}
                            unavailableLabel={
                              bestiary &&
                              `${bestiary.name} · ${bestiary.source} (source unavailable)`
                            }
                            options={statBlockOptions}
                            listedOptions={listedStatBlocks}
                            filter={
                              recommendationRole && {
                                label: 'Show presets',
                                value: statBlockFilter,
                                options: presetFilters,
                                onValueChange: setStatBlockFilter,
                              }
                            }
                            guidance={
                              type === 'mount'
                                ? riderSize
                                  ? `${RACE_SIZE_LABELS[riderSize]} rider`
                                  : 'Rider size is unavailable.'
                                : undefined
                            }
                            onValueChange={(value) => {
                              const option = statBlockOptions.find((entry) => entry.value === value)
                              if (option) selectBase(option.preset, option.bestiary)
                            }}
                          />
                        </div>
                      </div>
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
                            spellSetup &&
                              familiarChoices?.undead &&
                              matchesFamiliarForm(item, route?.familiar?.necromancer?.forms ?? [])
                              ? { ...spellSetup, spirit: 'undead' }
                              : spellSetup,
                            snapshot,
                          )
                        }}
                      />
                    )}
                    {(!!semblanceOptions?.length || semblanceForm) && (
                      <SpellSetupSelect
                        id={`${id}-semblance`}
                        label="Semblance of Life PDF form"
                        value={semblanceForm ?? 'none'}
                        options={[
                          { value: 'none', label: 'Print base form' },
                          ...(semblanceOptions ?? []).map(({ label }) => ({ label, value: label })),
                          ...(semblanceForm &&
                          !semblanceOptions?.some(({ label }) => label === semblanceForm)
                            ? [
                                {
                                  value: semblanceForm,
                                  label: `${semblanceForm} · source unavailable`,
                                },
                              ]
                            : []),
                        ]}
                        onChange={(value) => {
                          setSemblanceForm(value === 'none' ? undefined : value)
                          setPreviewBattle(value !== 'none')
                        }}
                      />
                    )}
                    {basePreview &&
                      canEmpowerFamiliar(basePreview) &&
                      (battleRoutes.length > 0 || battleSetup) && (
                        <details
                          className="space-y-2 text-sm"
                          open={battleSetup ? true : undefined}
                        >
                          <summary>Battle Familiar PDF presentation</summary>
                          <SpellSetupSelect
                            id={`${id}-battle-source`}
                            label="Battle Familiar source"
                            value={battleRouteId ?? 'none'}
                            options={[
                              { value: 'none', label: 'Clear Battle Familiar setup' },
                              ...battleRoutes.map(({ id, label }) => ({ value: id, label })),
                              ...(battleSetup && !battleRoute && battleRouteId
                                ? [{ value: battleRouteId, label: 'Saved source unavailable' }]
                                : []),
                            ]}
                            onChange={(value) => {
                              if (value === 'none') {
                                setBattleSetup(undefined)
                                setPreviewBattle(false)
                                return
                              }
                              const selected = battleRoutes.find(({ id }) => id === value)
                              const mode = selected?.castModes?.[0]
                              if (selected && mode) {
                                setBattleSetup({
                                  spell: {
                                    name: selected.spell.name,
                                    source: selected.spell.source,
                                  },
                                  profileId: selected.profileId,
                                  castMode: mode.mode,
                                  level: mode.levels[0],
                                  battleForm: 'Brute',
                                  spirit: 'fey',
                                  printInPdf: battleSetup?.printInPdf,
                                })
                                setPreviewBattle(true)
                              }
                            }}
                          />
                          {battleSetup && battleRoute?.castModes && (
                            <BattleFamiliarFields
                              id={`${id}-empowered`}
                              setup={battleSetup}
                              modes={battleRoute.castModes}
                              onChange={(next) => {
                                setBattleSetup({
                                  ...next,
                                  printInPdf: battleSetup.printInPdf,
                                  overrides:
                                    next.battleForm === battleSetup.battleForm
                                      ? battleSetup.overrides
                                      : undefined,
                                })
                                setPreviewBattle(true)
                              }}
                            />
                          )}
                          {battleSetup && (
                            <div className="flex items-center gap-2">
                              <Checkbox
                                id={`${id}-print-empowered`}
                                checked={battleSetup.printInPdf !== false}
                                onCheckedChange={(value) =>
                                  setBattleSetup({
                                    ...battleSetup,
                                    printInPdf: value === true ? undefined : false,
                                  })
                                }
                              />
                              <Label htmlFor={`${id}-print-empowered`}>
                                Print empowered version with companion references
                              </Label>
                            </div>
                          )}
                        </details>
                      )}
                    {wildForm && (
                      <div className="space-y-2">
                        <Label htmlFor={`${id}-wild-form`}>Wild Companion form</Label>
                        <SearchableSelect
                          id={`${id}-wild-form`}
                          label="Wild Companion form"
                          searchLabel="Search forms"
                          value={getWildCompanionFormId(
                            wildSelection ? wildSelection.reference : wildForm.reference,
                          )}
                          options={wildOptions}
                          unavailableLabel={
                            wildForm.reference &&
                            `${wildForm.reference.name} · ${wildForm.reference.source} (source unavailable)`
                          }
                          onValueChange={(value) => {
                            const option = wildOptions.find((entry) => entry.value === value)
                            if (option) selectWildForm(option.reference)
                          }}
                        />
                      </div>
                    )}
                    {wildFamiliarChoices && (
                      <div className="grid grid-cols-2 gap-3">
                        <FamiliarBenefitFields
                          id={`${id}-wild-benefits`}
                          values={wildFamiliarOptions}
                          available={wildFamiliarChoices}
                          onChange={setWildFamiliarOptions}
                        />
                      </div>
                    )}
                    {reanimation && availableReferenceOptions.length > 0 && (
                      <fieldset className="space-y-2">
                        <legend className="text-sm font-medium">
                          Modifications ({activeReferenceOptions.length}/{reanimation.rules.max})
                        </legend>
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                          {availableReferenceOptions.map(({ name }) => (
                            <label
                              key={name}
                              htmlFor={`${id}-modification-${name.replace(/ /gu, '-')}`}
                              className="flex items-center gap-2 text-sm"
                            >
                              <Checkbox
                                id={`${id}-modification-${name.replace(/ /gu, '-')}`}
                                checked={activeReferenceOptions.includes(name)}
                                disabled={
                                  !activeReferenceOptions.includes(name) &&
                                  activeReferenceOptions.length >= reanimation.rules.max
                                }
                                onCheckedChange={(selected) =>
                                  setReferenceOptions((previous) =>
                                    selected === true
                                      ? [...previous, name]
                                      : previous.filter((option) => option !== name),
                                  )
                                }
                              />
                              {name}
                            </label>
                          ))}
                        </div>
                      </fieldset>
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
                        {earnedProfile.kind === 'reference'
                          ? 'Included when companion feature references are selected for PDF export.'
                          : 'Any form choices are managed in the owning feature.'}
                      </p>
                    )}
                  </div>
                )}
                {!editedBattle && (
                  <section aria-label="Cover library" className="companion-add-library">
                    <header className="companion-section-toolbar">
                      <CompanionSectionHeading as="h2">Cover library</CompanionSectionHeading>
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
                    </header>
                    <div id={`${id}-cover-controls`} className="flex min-h-0 flex-1 flex-col">
                      {framingOpen ? (
                        <CompanionCoverPreview
                          name={previewName}
                          subtitle={subtitle}
                          manuallyAdded={supportsManual && !fromSpell}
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
                )}
              </div>
              <div className="companion-add-preview">
                <section
                  aria-label="Details preview"
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable companion details also need keyboard access.
                  tabIndex={0}
                  className="companion-add-preview-body companion-preview-focus"
                >
                  <header className="companion-section-toolbar">
                    <CompanionSectionHeading as="h2">Details preview</CompanionSectionHeading>
                    {alternatePreview && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-pressed={previewBattle}
                        onClick={() => setPreviewBattle(!previewBattle)}
                      >
                        {previewBattle
                          ? empoweredPreview
                            ? 'Show base familiar'
                            : 'Show base Vestige'
                          : empoweredPreview
                            ? 'Preview Battle Familiar'
                            : 'Preview Semblance of Life'}
                      </Button>
                    )}
                  </header>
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
                setSize((earnedProfile || editedBattle) && next === baseSize ? undefined : next)
              }
              draft={statDraft}
              defaults={{
                ...manualStatDefaults(baseline, exampleRuleset),
                ...(inheritedFlight !== undefined && { 'movement.fly': inheritedFlight }),
              }}
              onChange={setStatDraft}
              fieldError={fieldError}
              onFieldChange={clearFieldError}
              source={baseline}
              frozenSource={!!subjectSnapshot}
              languageCatalog={catalogs?.languages}
              startingCurrentHp={editedBattle?.currentHp}
              startingTemporaryHp={
                editedBattle?.temporaryHp ??
                (spellBase || undefined)?.startingTemporaryHp ??
                (earnedProfile && 'startingTemporaryHp' in earnedProfile
                  ? earnedProfile.startingTemporaryHp
                  : undefined)
              }
              skillBondProficiency={editedBattle ? earnedStats?.bondProficiency : spellSkillBond}
              saveTraining={saveTraining}
              onSaveTrainingChange={setSaveTraining}
              section={statsSection}
              onSectionChange={(section) => {
                setStatsSection(section)
                setError(undefined)
              }}
              notes={editedBattle ? null : notesControl}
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
              onReset={
                (earnedProfile || editedBattle) && hasResettableEdits ? resetEarnedStats : undefined
              }
              resetIncludesRules={resetIncludesRules}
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
