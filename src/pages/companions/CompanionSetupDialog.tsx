import { Info, PencilSimple, Plus, Sword } from '@phosphor-icons/react'
import {
  type FormEvent,
  type Ref,
  type RefObject,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link } from 'react-router-dom'
import { WizardNavigation, WizardStepStatus } from '@/components/character/wizard/WizardNavigation'
import { useRulesPreview } from '@/components/editor/RulesPreviewManager'
import { SelectionModal } from '@/components/modals/SelectionModal'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
  needsCompanionSetup,
  type RosterCompanion,
  resolveWildCompanionChange,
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
  getCompanionFormLimit,
  getCompanionSpellSheetRoutes,
  hasCompanionSpellForm,
  isCompanionSpellForm,
  resolveSpellCompanionSheet,
  uniqueCompanionSpellBond,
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
import {
  applyReanimatedCompanionRules,
  changeCompanionModification,
  getCompanionModificationProgress,
} from '@/lib/character/reanimatedCompanion'
import { getWildCompanionFormId, getWildCompanionFormOptions } from '@/lib/character/wildCompanion'
import { COMPANION_CONTENT_SETTINGS_PATH } from '@/lib/navigation/companionNavigation'
import { COMPANION_PLACEHOLDER_COVER } from '@/lib/schema/companionCoverIds'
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
import { CompanionCardFrame } from './CompanionCardFrame'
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
  SpellLevelField,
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
  getDefaultSpellCover,
  readCompanionCoverAssignment,
  showAutomaticCoverOnError,
} from './companionCovers'
import { SimulacrumSubjectPicker } from './SimulacrumSubjectPicker'
import { useCompanionCoverDraft } from './useCompanionCoverDraft'

type EditSnapshot = CompanionEditSession & {
  companion?: RosterCompanion
  spellOptions?: readonly CompanionSpellRoute[]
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
  openRequest,
  onCreated,
  spellOptions,
  battle,
}: {
  character: Character
  companion?: RosterCompanion
  calculation: CharacterCalculationContext
  mutations: CompanionMutations
  triggerRef?: Ref<HTMLButtonElement>
  openRequest?: () => boolean
  battle?: EditSnapshot['battle']
  onCreated?: (id: string, focusAdd?: boolean) => void
  spellOptions?: readonly CompanionSpellRoute[]
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const { setPortalHost } = useRulesPreview()
  const rosterTrigger = useRef<HTMLButtonElement>(null)
  const pending = companion && needsCompanionSetup(companion)
  const setupName = pending ? companion?.name : spellOptions?.[0]?.spell.name
  const setupAutomatic = pending ? getDefaultCompanionCover(companion) : COMPANION_PLACEHOLDER_COVER
  const pendingCover = readCompanionCoverAssignment(
    pending && companion ? getCompanionCoverAssignment(character, companion) : undefined,
  )
  const [snapshot, setSnapshot] = useState<EditSnapshot>()

  useLayoutEffect(() => {
    if (openRequest?.()) {
      setSnapshot({ ...mutations.begin(character, calculation), companion, spellOptions, battle })
    }
  }, [battle, calculation, character, companion, mutations, openRequest, spellOptions])

  return (
    <Dialog
      open={!!snapshot}
      onOpenChange={(open) =>
        setSnapshot(
          open
            ? { ...mutations.begin(character, calculation), companion, spellOptions, battle }
            : undefined,
        )
      }
    >
      <DialogTrigger asChild>
        {setupName ? (
          <button
            ref={rosterTrigger}
            type="button"
            aria-label={companion ? `Set up ${setupName}` : `Add companion from ${setupName}`}
            className="companion-roster-card companion-setup-card"
          >
            <CompanionCardFrame
              name={setupName}
              subtitle={companion ? 'Set up companion' : 'Add from spell'}
              manuallyAdded={false}
              cover={pendingCover.cover ?? setupAutomatic}
              automatic={setupAutomatic}
              transform={pendingCover.transform}
            />
          </button>
        ) : companion ? (
          <Button
            ref={rosterTrigger}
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
            onCreated={(id, focusAdd) => {
              const row = companion && rosterTrigger.current?.closest('li')
              onCreated?.(id, focusAdd)
              if (row) {
                requestAnimationFrame(() =>
                  row.querySelector<HTMLButtonElement>('.companion-roster-card')?.focus(),
                )
              }
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

type CompanionSpellRoute = ReturnType<typeof getCompanionSpellSheetRoutes>[number]

const companionSpellTypes: Partial<
  Record<CompanionSpellRoute['kind'], SelectableManualCompanionType>
> = {
  familiar: 'familiar',
  battleFamiliar: 'familiar',
  servant: 'pet',
  homunculus: 'pet',
  animateDead: 'follower',
  createUndead: 'follower',
  createMagen: 'follower',
  simulacrum: 'follower',
  summon: 'follower',
}

function initialCompanionSpellSetup(
  route: CompanionSpellRoute,
  calculation: CharacterCalculationContext,
): CompanionSpellSetup {
  const { spell, profileId, kind, castModes, templateForms } = route
  const creatures = calculation.lookups.primary.classChoiceFeatureCatalogs?.creatures
  const availableCast =
    kind === 'createUndead'
      ? castModes
          ?.flatMap(({ mode, levels }) => levels.map((level) => ({ mode, level })))
          .find(({ level }) =>
            creatures?.some(
              (creature) =>
                getCompanionFormLimit(route, { level }, creature) > 0 &&
                resolveCompanionCreature(creature, creatures) === creature,
            ),
          )
      : undefined
  return {
    spell: { name: spell.name, source: spell.source },
    profileId,
    level: availableCast?.level ?? castModes?.[0]?.levels[0] ?? spell.level,
    spirit: companionSpellUsesSpirit(route) ? 'fey' : undefined,
    castMode: availableCast?.mode ?? castModes?.[0]?.mode,
    battleForm: kind === 'battleFamiliar' ? 'Brute' : undefined,
    summonForm: kind === 'summon' ? templateForms?.[0]?.label : undefined,
  }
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
  onCreated?: (id: string, focusAdd?: boolean) => void
}) {
  const { character, companion, calculation, battle: editedBattle, spellOptions } = snapshot
  const id = useId()
  const creating = !companion
  const pending = companion && needsCompanionSetup(companion)
  const manual = !editedBattle && companion?.kind === 'manual' ? companion.custom : undefined
  const [battleSetup, setBattleSetup] = useState(
    !editedBattle && companion ? getBattleFamiliarSetup(companion) : undefined,
  )
  const [previewBattle, setPreviewBattle] = useState(false)
  const [semblanceForm, setSemblanceForm] = useState(
    companion && companion.kind !== 'manual' ? companion.details?.semblanceForm : undefined,
  )
  const fromSpell = !!(spellOptions || manual?.spellSetup)
  const routes = useMemo(
    () =>
      spellOptions ??
      (fromSpell || (!editedBattle && companion && canEmpowerFamiliar(companion))
        ? getCompanionSpellSheetRoutes(calculation)
        : []),
    [calculation, companion, editedBattle, fromSpell, spellOptions],
  )
  const initialRoute = spellOptions?.[0]
  const [spellSetup, setSpellSetup] = useState(
    () =>
      manual?.spellSetup ?? (initialRoute && initialCompanionSpellSetup(initialRoute, calculation)),
  )
  const [subjectSnapshot, setSubjectSnapshot] = useState(manual?.snapshot)
  const [snapshotCharacterId, setSnapshotCharacterId] = useState(manual?.snapshotCharacterId)
  const routeId = spellSetup && companionSpellRouteId(spellSetup.spell, spellSetup.profileId)
  const route = routes.find(({ id }) => id === routeId)
  const eligibleSpellRoutes = useMemo(
    () =>
      fromSpell && companion
        ? getNewCompanionSpellSheetRoutes(
            calculation,
            getCalculatedCompanionRoster(calculation).managed.filter(
              ({ id }) => id !== companion.id,
            ),
            routes,
          )
        : routes,
    [calculation, companion, fromSpell, routes],
  )
  const chooseSpellSource = eligibleSpellRoutes.some(({ id }) => id !== routeId)
  const battleRoutes = routes.filter(({ kind }) => kind === 'battleFamiliar')
  const battleRouteId =
    battleSetup && companionSpellRouteId(battleSetup.spell, battleSetup.profileId)
  const battleRoute = battleRoutes.find(({ id }) => id === battleRouteId)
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
  const wildDrafts = useRef(
    new Map<string, { overrides?: EarnedCompanionOverrides; reset: boolean }>(),
  )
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
    const staged = {
      ...character,
      companionDetails: updateCompanionDetails(character.companionDetails, companion.id, {
        ...character.companionDetails?.[companion.id],
        familiarOptions: wildFamiliarOptions,
      }),
    }
    try {
      return resolveWildCompanionChange(
        calculation,
        staged,
        companion.id,
        wildForm.source,
        wildSelection ? wildSelection.reference : wildForm.reference,
      ).row
    } catch {
      return companion
    }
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
  const { required: requiredReferenceOptions, selected: activeReferenceOptions } = reanimation
    ? getCompanionModificationProgress(reanimation.rules, referenceOptions)
    : { required: 0, selected: [] }
  const modificationsReady = activeReferenceOptions.length >= requiredReferenceOptions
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
  const [type, setType] = useState(
    manual?.companionType ?? (initialRoute && (companionSpellTypes[initialRoute.kind] ?? 'mount')),
  )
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
        ? getCompanionBestiaryOptions(creatures).filter((item) =>
            isCompanionSpellForm(route, item, spellSetup),
          )
        : [],
    [creatures, fromSpell, route, spellSetup],
  )
  const [bestiaryOpen, setBestiaryOpen] = useState(false)
  const bestiaryButton = useRef<HTMLButtonElement>(null)
  const [bestiary, setBestiary] = useState(manual?.bestiary)
  const familiarFormOptions =
    route?.kind === 'familiar'
      ? spellBestiaryOptions.map((item) => ({
          value: companionCreatureKey(item),
          label: `${item.name} · ${item.source}`,
        }))
      : []
  if (route?.kind === 'familiar' && bestiary) {
    const value = companionCreatureKey(bestiary)
    if (!familiarFormOptions.some((option) => option.value === value)) {
      familiarFormOptions.unshift({ value, label: `${bestiary.name} · source unavailable` })
    }
  }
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
  const adjustCover = useRef<HTMLButtonElement>(null)
  const automatic = fromSpell
    ? getDefaultSpellCover(spellSetup?.spell, bestiary)
    : getDefaultCompanionCover(displayedCompanion)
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
  const bannerCover = supportsEditor ? (cover ?? automatic) : undefined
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
    spellSetup && !chooseSpellSource && `${spellSetup.spell.name} · ${spellSetup.spell.source}`,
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

  function loadRuleDrafts(rules: EarnedCompanionOverrides['rules']) {
    setEarnedRuleEdits(
      Object.fromEntries(allRuleSections.map((section) => [section, rules?.[section]?.edits])),
    )
    setRuleDrafts(
      Object.fromEntries(
        allRuleSections.map((section) => [
          section,
          (rules?.[section]?.added ?? []).map(createCompanionRuleDraft),
        ]),
      ),
    )
  }

  function loadEarnedOverrides(overrides?: EarnedCompanionOverrides) {
    setSize(overrides?.size)
    setStatDraft(initialManualStatDraft(overrides))
    setSaveTraining(overrides?.statistics?.saveTraining ?? {})
    loadRuleDrafts(overrides?.rules)
    setSelectedRule(undefined)
    setError(undefined)
  }

  function selectWildForm(reference?: CompanionCreatureReference) {
    if (!wildForm || !companion) return
    const original = getWildCompanionFormId(wildForm.reference)
    const current = getWildCompanionFormId(
      wildSelection ? wildSelection.reference : wildForm.reference,
    )
    const next = getWildCompanionFormId(reference)
    if (current === next) return
    try {
      const { row } = resolveWildCompanionChange(
        calculation,
        character,
        companion.id,
        wildForm.source,
        reference,
      )
      wildDrafts.current.set(current, { overrides: buildEarnedOverrides(), reset: resetReference })
      const draft = wildDrafts.current.get(next)
      setWildSelection(next === original ? undefined : { reference })
      setResetReference(draft?.reset ?? false)
      loadEarnedOverrides(draft ? draft.overrides : row.overrides)
    } catch (failure) {
      setError({
        message: failure instanceof Error ? failure.message : 'This form is unavailable.',
      })
    }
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
    loadRuleDrafts(next?.rules)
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
      if (route?.kind === 'familiar') {
        reportFieldError(`${id}-familiar-form`, 'Choose an available familiar form.')
      } else if (
        route &&
        !fixedForm &&
        route.kind !== 'summon' &&
        route.kind !== 'battleFamiliar'
      ) {
        reportFieldError(`${id}-spell-form`, 'Choose an available creature form.')
      } else {
        setError({ message: 'The companion stat block is unavailable.' })
      }
      return
    }
    if (active === 'type' && pending && !modificationsReady) {
      reportFieldError(
        `${id}-modifications`,
        `Choose ${requiredReferenceOptions} ${requiredReferenceOptions === 1 ? 'modification' : 'modifications'}.`,
      )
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
      cover !== originalArt ||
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
            ? { assignment: createCompanionCoverAssignment(cover, transform) }
            : undefined,
      })
      onClose()
      if (newId) onCreated?.(newId, !!(spellSetup && uniqueCompanionSpellBond(spellSetup.spell)))
      else if (companion && reanimation && pending === modificationsReady) onCreated?.(companion.id)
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
            : pending
              ? `Set up ${companion?.name}`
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
                    <div
                      className={
                        supportsManual && fromSpell && chooseSpellSource
                          ? 'companion-identity-pair'
                          : undefined
                      }
                    >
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
                      {supportsManual && fromSpell && chooseSpellSource && (
                        <SpellSetupSelect
                          id={`${id}-spell`}
                          label="Casting source"
                          placeholder="Choose a casting source"
                          errorId={fieldError(`${id}-spell`)['aria-describedby']}
                          value={routeId ?? ''}
                          options={[
                            ...(spellSetup && !route && routeId
                              ? [
                                  {
                                    value: routeId,
                                    label: `${spellSetup.spell.name} · source unavailable`,
                                  },
                                ]
                              : []),
                            ...(route && !eligibleSpellRoutes.includes(route)
                              ? [route, ...eligibleSpellRoutes]
                              : eligibleSpellRoutes
                            ).map(({ id, spell, label }) => ({
                              value: id,
                              label: `${spell.name} · ${spell.source} · ${label}`,
                            })),
                          ]}
                          onChange={(value) => {
                            const next = routes.find(({ id }) => id === value)
                            if (!next) return
                            setError(undefined)
                            setType(companionSpellTypes[next.kind] ?? 'mount')
                            selectBase(
                              undefined,
                              undefined,
                              initialCompanionSpellSetup(next, calculation),
                            )
                          }}
                        />
                      )}
                    </div>
                    {editedBattle && (
                      <p className="text-sm text-muted-foreground">
                        These edits apply to the Battle Familiar PDF presentation.
                      </p>
                    )}
                    {supportsManual && fromSpell && (
                      <div className="companion-spell-fields">
                        {!chooseSpellSource && !route && (
                          <p className="col-span-full text-sm text-muted-foreground">
                            The saved casting source is unavailable.{' '}
                            <Link to={COMPANION_CONTENT_SETTINGS_PATH} className="underline">
                              Manage additional content
                            </Link>
                          </p>
                        )}
                        {route &&
                          route.kind !== 'simulacrum' &&
                          (!hasCompanionSpellForm(route, calculation) ||
                            (bestiary && !resolveCompanionCreature(bestiary, creatures))) && (
                            <p className="col-span-full text-sm text-muted-foreground">
                              The companion form is unavailable.{' '}
                              <Link to="/sources" className="underline">
                                Character sources
                              </Link>
                              {' · '}
                              <Link to={COMPANION_CONTENT_SETTINGS_PATH} className="underline">
                                Additional content
                              </Link>
                            </p>
                          )}
                        {route && spellSetup && (
                          <>
                            {route.mascot && !route.mascot.forms.length && (
                              <p className="col-span-full text-sm text-muted-foreground">
                                Select a Strixhaven Initiate college to unlock its mascot form.
                              </p>
                            )}
                            {route.kind === 'familiar' && (
                              <SpellSetupSelect
                                id={`${id}-familiar-form`}
                                label="Familiar form"
                                placeholder="Choose a familiar"
                                errorId={fieldError(`${id}-familiar-form`)['aria-describedby']}
                                value={bestiary ? companionCreatureKey(bestiary) : ''}
                                options={familiarFormOptions}
                                onChange={(key) => {
                                  const form = spellBestiaryOptions.find(
                                    (item) => companionCreatureKey(item) === key,
                                  )
                                  if (!form) return
                                  clearFieldError(`${id}-familiar-form`)
                                  const specialForm =
                                    familiarChoices?.undead &&
                                    matchesFamiliarForm(
                                      form,
                                      route.familiar?.necromancer?.forms ?? [],
                                    )
                                  const spirit = specialForm
                                    ? 'undead'
                                    : undeadForm
                                      ? 'fey'
                                      : spellSetup.spirit
                                  selectBase(
                                    undefined,
                                    { name: form.name, source: form.source },
                                    { ...spellSetup, spirit },
                                  )
                                }}
                              />
                            )}
                            {!route.castModes && (
                              <SpellLevelField
                                id={`${id}-spell-level`}
                                level={spellSetup.level}
                                levels={route.levels}
                                scales={
                                  route.kind === 'revisedSteed' ||
                                  route.kind === 'servant' ||
                                  route.kind === 'animateDead'
                                }
                                returnFocusId={`${id}-${chooseSpellSource ? 'spell' : 'name'}`}
                                onChange={(level) =>
                                  setSpellSetup({ ...spellSetup, level, quantity: undefined })
                                }
                              />
                            )}
                            {companionSpellUsesSpirit(route) &&
                              (undeadForm ? (
                                <div className="min-w-0 space-y-2">
                                  <Label htmlFor={`${id}-spirit`}>Creature type</Label>
                                  <Input id={`${id}-spirit`} readOnly value="Undead" />
                                </div>
                              ) : (
                                <SpellSetupSelect
                                  id={`${id}-spirit`}
                                  label="Spirit type"
                                  value={spellSetup.spirit}
                                  options={spiritTypes.map((spirit) => ({
                                    value: spirit,
                                    label: spirit,
                                  }))}
                                  onChange={(value) => {
                                    const spirit = spiritTypes.find((option) => option === value)
                                    if (spirit)
                                      selectBase(presetId, bestiary, { ...spellSetup, spirit })
                                  }}
                                />
                              ))}
                            {route.kind === 'summon' && route.castModes && (
                              <div className="col-span-full">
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
                              <div className="col-span-full">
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
                            {route.castModes &&
                              route.kind !== 'summon' &&
                              route.kind !== 'battleFamiliar' && (
                                <>
                                  <SpellSetupSelect
                                    id={`${id}-creation-cast-mode`}
                                    label="Casting mode"
                                    value={spellSetup.castMode ?? route.castModes[0]?.mode}
                                    options={route.castModes.map(({ mode }) => ({
                                      value: mode,
                                      label:
                                        mode === 'feature'
                                          ? 'Feature cast'
                                          : mode === 'pact'
                                            ? 'Pact Magic slot'
                                            : 'Spellcasting slot',
                                    }))}
                                    onChange={(value) => {
                                      const mode = route.castModes?.find(
                                        ({ mode }) => mode === value,
                                      )
                                      if (mode?.levels[0])
                                        setSpellSetup({
                                          ...spellSetup,
                                          castMode: mode.mode,
                                          level: mode.levels[0],
                                          quantity: undefined,
                                          undeadUpcast: undefined,
                                        })
                                    }}
                                  />
                                  <SpellLevelField
                                    id={`${id}-creation-spell-level`}
                                    level={spellSetup.level}
                                    levels={
                                      route.castModes.find(
                                        ({ mode }) => mode === spellSetup.castMode,
                                      )?.levels ?? route.levels
                                    }
                                    returnFocusId={`${id}-creation-cast-mode`}
                                    onChange={(level) =>
                                      setSpellSetup({
                                        ...spellSetup,
                                        level,
                                        quantity: undefined,
                                        undeadUpcast: undefined,
                                      })
                                    }
                                  />
                                </>
                              )}
                            {route.undeadThralls?.revised && route.spell.school === 'N' && (
                              <label
                                htmlFor={`${id}-undead-spellbook`}
                                className="flex items-center gap-2 text-sm"
                              >
                                <Checkbox
                                  id={`${id}-undead-spellbook`}
                                  checked={!!spellSetup.undeadSpellbook}
                                  onCheckedChange={(value) =>
                                    setSpellSetup({
                                      ...spellSetup,
                                      undeadSpellbook: value === true ? true : undefined,
                                    })
                                  }
                                />
                                Caster holds their spellbook
                              </label>
                            )}
                            {route.kind === 'animateDead' &&
                              route.undeadThralls?.revised &&
                              spellSetup.level < 9 && (
                                <label
                                  htmlFor={`${id}-undead-upcast`}
                                  className="flex items-center gap-2 text-sm"
                                >
                                  <Checkbox
                                    id={`${id}-undead-upcast`}
                                    checked={!!spellSetup.undeadUpcast}
                                    onCheckedChange={(value) =>
                                      setSpellSetup({
                                        ...spellSetup,
                                        undeadUpcast: value === true ? true : undefined,
                                        quantity: undefined,
                                      })
                                    }
                                  />
                                  Increase effective spell level by 1
                                </label>
                              )}
                            {(route.kind === 'animateDead' ||
                              (route.kind === 'createUndead' && bestiary)) && (
                              <SpellSetupSelect
                                id={`${id}-undead-quantity`}
                                label="Creatures represented"
                                value={String(spellSetup.quantity ?? 1)}
                                options={Array.from(
                                  { length: getCompanionFormLimit(route, spellSetup, bestiary) },
                                  (_, index) => {
                                    const quantity = String(index + 1)
                                    return { value: quantity, label: quantity }
                                  },
                                )}
                                onChange={(value) =>
                                  setSpellSetup({ ...spellSetup, quantity: Number(value) })
                                }
                              />
                            )}
                            {route.kind !== 'familiar' &&
                              !fixedForm &&
                              route.kind !== 'summon' &&
                              route.kind !== 'battleFamiliar' && (
                                <div className="space-y-2">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    id={`${id}-spell-form`}
                                    {...fieldError(`${id}-spell-form`)}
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
                    {supportsManual && fromSpell && route?.kind !== 'familiar' && bestiaryOpen && (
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
                          clearFieldError(`${id}-spell-form`)
                          const quantity = spellSetup?.quantity
                          const nextSetup =
                            route?.kind === 'createUndead' && spellSetup && quantity !== undefined
                              ? {
                                  ...spellSetup,
                                  quantity: Math.min(
                                    quantity,
                                    getCompanionFormLimit(route, spellSetup, item),
                                  ),
                                }
                              : spellSetup
                          selectBase(
                            undefined,
                            { name: item.name, source: item.source },
                            nextSetup,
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
                      <fieldset
                        className="space-y-2"
                        tabIndex={-1}
                        id={`${id}-modifications`}
                        {...fieldError(`${id}-modifications`)}
                      >
                        <legend className="text-sm font-medium">
                          Modifications ({activeReferenceOptions.length}/{requiredReferenceOptions})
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
                                  activeReferenceOptions.length >= requiredReferenceOptions
                                }
                                onCheckedChange={(selected) => {
                                  clearFieldError(`${id}-modifications`)
                                  setReferenceOptions((previous) =>
                                    changeCompanionModification(
                                      reanimation.rules,
                                      previous,
                                      name,
                                      selected === true,
                                    ),
                                  )
                                }}
                              />
                              {name}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    )}
                    {drake && (
                      <SpellSetupSelect
                        id={`${id}-essence`}
                        label="Draconic Essence"
                        value={essence ?? 'unspecified'}
                        options={[
                          { value: 'unspecified', label: 'Choose at the table' },
                          ...DRAKE_ESSENCES.map((option) => ({ value: option, label: option })),
                        ]}
                        onChange={(value) =>
                          setEssence(DRAKE_ESSENCES.find((option) => option === value))
                        }
                      />
                    )}
                    {earnedProfile && (
                      <Alert role="note" className="border-primary/30 bg-primary/5">
                        <Info aria-hidden="true" className="text-primary" />
                        <AlertTitle>
                          Granted by {earnedProfile.label}
                          {earnedProfile.featureSource ? ` · ${earnedProfile.featureSource}` : ''}
                        </AlertTitle>
                        <AlertDescription>
                          <p>
                            You can override the default stats, actions, and traits in the next
                            steps.
                          </p>
                          {earnedProfile.kind === 'reference' && (
                            <p>
                              Print this sheet by enabling Companion feature references in PDF
                              export.
                            </p>
                          )}
                        </AlertDescription>
                      </Alert>
                    )}
                  </div>
                )}
                {!editedBattle && (
                  <section aria-label="Cover library" className="companion-add-library">
                    <header className="companion-section-toolbar">
                      <CompanionSectionHeading as="h2">Cover library</CompanionSectionHeading>
                      {cover && !framingOpen && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={uploading}
                          onClick={() => {
                            adjustCover.current?.focus()
                            selectCover(undefined, automatic)
                          }}
                        >
                          Use default cover
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        ref={adjustCover}
                        disabled={uploading}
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
                          cover={cover}
                          automatic={automatic}
                          transform={transform}
                          uploading={uploading}
                          onTransformChange={setTransform}
                        />
                      ) : (
                        <CompanionCoverOptions
                          automatic={automatic}
                          selected={cover}
                          onChange={(next) => selectCover(next, automatic)}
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
