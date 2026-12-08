import { Warning } from '@phosphor-icons/react'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { toast } from 'sonner'
import { useRulesPreview } from '@/components/editor/RulesPreviewManager'
import { Alert, AlertDescription } from '@/components/ui/alert'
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
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useRetainedToolProficiencyPools } from '@/hooks/data/useGameData'
import { useWizardGameData } from '@/hooks/data/useWizardGameData'
import { useAsyncAction } from '@/hooks/ui/useAsyncAction'
import { hasAvailableReprintPair } from '@/lib/5etools/reprints'
import type { AbilityScoreMethod } from '@/lib/calculations/abilityScoreMethods'
import {
  getBackgroundAbilityData,
  makeDefaultAbilityScores,
  makeDefaultStandardArrayAssignment,
} from '@/lib/calculations/abilityScores'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { ABILITY_SCORE_MIN, POINT_BUY_MIN } from '@/lib/calculations/gameRules'
import { isFixedBackgroundAbilityBlock } from '@/lib/calculations/originAbilityChoices'
import { normalizeBackgroundForOriginSystem } from '@/lib/calculations/originSystem'
import { getVariantRuleContentAvailability } from '@/lib/calculations/variantRuleAvailability'
import {
  captureAbilityAssignment,
  readAbilityAssignment,
} from '@/lib/character/abilityAssignmentHistory'
import {
  captureLanguageChoiceHistory,
  languageHistoryAddressKey,
  retainActiveChoiceHistory,
} from '@/lib/character/characterChoiceHistory'
import { captureClassChoiceHistory } from '@/lib/character/characterClassChoiceHistory'
import {
  captureFeatSetupHistory,
  featSetupHistoryAddress,
} from '@/lib/character/characterFeatSetupHistory'
import { captureProficiencyChoiceHistory } from '@/lib/character/characterProficiencyHistory'
import {
  captureSkilledSkillHistory,
  skilledHistoryAddressKey,
} from '@/lib/character/characterSkilledHistory'
import {
  type CreatorProficiencyReplacement,
  replaceCreatorProficiencyChoices,
} from '@/lib/character/commands/creatorProficiencyChoices'
import { applyCreatorRaceAsi } from '@/lib/character/commands/creatorRaceChoices'
import {
  captureOriginChoiceHistory,
  retainCreatorOriginHistory,
} from '@/lib/character/originChoiceHistory'
import { buildToolSubtypeOptionsByKind } from '@/lib/character/toolProficiencyChoices'
import { getEffectiveMaxHP } from '@/lib/characterUtils'
import { resolveRaceGrantFilterOptions } from '@/lib/provenance/raceGrantFilterOptions'
import { getEffectiveSources, normalizeSelectableAllowedSources } from '@/lib/sourceCompatibility'
import { SOURCE_PRESETS } from '@/lib/sourcePresets'
import { cn } from '@/lib/utils'
import type { createCharacterEditingDraft } from '@/store/characterEditingContext'
import { parseCharacterUpdate, useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { AbilityScores, Character } from '@/types/character'
import type {
  PendingAbilityAssignmentHistoryEntry,
  PendingOriginChoiceHistoryEntry,
} from '@/types/characterHistory'
import {
  CreatorProficiencyOverlapDialog,
  type CreatorProficiencyOverlapDraft,
} from './CreatorProficiencyOverlapDialog'
import { INITIAL_CHARACTER_DATA, WIZARD_STEPS } from './constants'
import {
  areCreatorReplacementsAvailable,
  type CreatorChoiceScope,
  type CreatorProficiencyOverlap,
  getCreatorProficiencyOverlaps,
  getCreatorReplacementCount,
} from './creatorChoiceGroups'
import {
  AbilityScoresStep,
  BackgroundStep,
  BasicsStep,
  ClassStep,
  ContentStep,
  RaceStep,
  ReviewStep,
  RulesStep,
} from './steps'
import type { CharacterWizardData, WizardStepId } from './types'
import { useCreatorDraftSession } from './useCreatorDraftSession'
import { validateStep } from './validation'
import { WizardFooter } from './WizardFooter'
import { sameWizardValue } from './wizardState'

interface CharacterCreationWizardProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  getReturnFocusTarget?: () => HTMLElement | null
}

const STEP_COMPONENTS = {
  basics: BasicsStep,
  rules: RulesStep,
  content: ContentStep,
  race: RaceStep,
  class: ClassStep,
  background: BackgroundStep,
  abilities: AbilityScoresStep,
  review: ReviewStep,
} satisfies Record<WizardStepId, unknown>

const proficiencyScopes: Record<CreatorChoiceScope, CreatorChoiceScope[]> = {
  race: ['race'],
  class: ['race', 'class'],
  background: ['race', 'class', 'background'],
}

function creatorOverlapKey({ id, grant }: CreatorProficiencyOverlap) {
  return JSON.stringify([
    id,
    grant.sourceType,
    grant.sourceName,
    grant.sourceRef,
    grant.grantVariant,
  ])
}

function getDefaultAbilityScoresForMethod(method: AbilityScoreMethod): AbilityScores {
  if (method === 'standard-array') return makeDefaultStandardArrayAssignment()
  if (method === 'custom') return makeDefaultAbilityScores(ABILITY_SCORE_MIN)
  return makeDefaultAbilityScores(POINT_BUY_MIN)
}

function originForm(data: CharacterWizardData) {
  return {
    ...data,
    backgroundAsiBlockIndex: data.backgroundAsi?.blockIndex,
    backgroundAsiChoices: data.backgroundAsi?.choices,
  }
}

export function CharacterCreationWizard({
  open: requestedOpen,
  onOpenChange,
  getReturnFocusTarget,
}: CharacterCreationWizardProps) {
  const dialogTitle = useRef<HTMLHeadingElement>(null)
  const activating = useGameDataStore((state) => state.isCatalogActivating)
  const protectCatalog = useGameDataStore((state) => state.protectCatalog)
  const open = requestedOpen && !activating
  useLayoutEffect(() => {
    if (open) return protectCatalog()
  }, [open, protectCatalog])
  const { setPortalHost } = useRulesPreview()
  const addCharacter = useCharacterStore((state) => state.addCharacter)
  const setActiveCharacter = useCharacterStore((state) => state.setActiveCharacter)
  const isBundledSrd = useGameDataStore(
    (state) => (state.sessionBundledSource ?? state.dataSourceConfig)?.type === 'bundled',
  )
  const gameData = useGameDataStore((state) => state.gameData)
  const retainedToolPools = useRetainedToolProficiencyPools()
  const [currentStep, setCurrentStep] = useState(1)
  const [completedThrough, setCompletedThrough] = useState(0)
  const activeStep = WIZARD_STEPS[currentStep - 1]
  const stepId = activeStep?.id
  const StepIcon = activeStep?.icon
  const [characterData, setCharacterData] = useState<CharacterWizardData>(INITIAL_CHARACTER_DATA)
  const originHistory = useRef<PendingOriginChoiceHistoryEntry[]>([])
  const abilityHistory = useRef<PendingAbilityAssignmentHistoryEntry[]>([])
  const originalValues = useRef<Record<string, unknown>>({})
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [confirmResetChoices, setConfirmResetChoices] = useState(false)
  const [overlapDraft, setOverlapDraft] = useState<
    CreatorProficiencyOverlapDraft & {
      store: ReturnType<typeof createCharacterEditingDraft>
      editSession?: symbol
    }
  >()
  const overlapOrigin = useRef<HTMLElement | null>(null)
  const continueAfterOverlap = useRef(false)
  const acknowledgedOverlaps = useRef(new Set<string>())
  const resetChoicesOrigin = useRef<HTMLElement | null>(null)
  const discardOrigin = useRef<HTMLElement | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const { isPending: isCreating, run: runCreation } = useAsyncAction()
  const wizardData = useWizardGameData({
    allowedSources: characterData.allowedSources,
    originSystem: characterData.originSystem,
    preferNewerPrintings: characterData.variantRules?.preferNewerPrintings,
  })
  const raceResolution = useMemo(
    () =>
      wizardData.resolveRace({
        name: characterData.race,
        source: characterData.raceSource,
        subraceName: characterData.subrace,
        subraceSource: characterData.subraceSource,
      }),
    [
      wizardData.resolveRace,
      characterData.race,
      characterData.raceSource,
      characterData.subrace,
      characterData.subraceSource,
    ],
  )
  const resolveRaceChoiceOptions = useCallback(
    (domain: 'armor' | 'weapons', fromFilter: string) =>
      resolveRaceGrantFilterOptions(domain, fromFilter, {
        items: wizardData.items,
        itemsBase: wizardData.itemsBase,
      }),
    [wizardData.items, wizardData.itemsBase],
  )
  const preferNewerPrintingsAvailable = useMemo(() => {
    if (!gameData) return false
    const effectiveSources = getEffectiveSources(
      characterData.allowedSources ?? [],
      characterData.originSystem,
      wizardData.sources,
    )
    return hasAvailableReprintPair(gameData, effectiveSources)
  }, [characterData.allowedSources, characterData.originSystem, gameData, wizardData.sources])
  const variantRuleAvailability = getVariantRuleContentAvailability({
    classes: wizardData.classes,
    classFeatures: wizardData.classFeatures,
    optionalFeatures: wizardData.optionalfeatures,
    preferNewerPrintingsAvailable,
  })

  useEffect(() => {
    if (!open || wizardData.sources.length === 0) return
    setCharacterData((previous) => {
      if ('allowedSources' in originalValues.current) return previous
      const ruleset = previous.originSystem
      const selected = normalizeSelectableAllowedSources(
        previous.allowedSources,
        ruleset,
        wizardData.sources,
      )
      const recommended = SOURCE_PRESETS.find((preset) => preset.id === 'recommended')
      const availableSources = new Set(wizardData.sources.map((source) => source.abbreviation))
      const allowedSources =
        selected.length > 0
          ? selected
          : normalizeSelectableAllowedSources(
              recommended?.abbreviations.filter((source) => availableSources.has(source)) ?? [],
              ruleset,
              wizardData.sources,
            )
      return sameWizardValue(allowedSources, previous.allowedSources, true)
        ? previous
        : { ...previous, allowedSources }
    })
  }, [open, wizardData.sources])

  const resetAndClose = () => {
    discardOrigin.current = null
    setConfirmDiscard(false)
    setConfirmResetChoices(false)
    setOverlapDraft(undefined)
    overlapOrigin.current = null
    continueAfterOverlap.current = false
    acknowledgedOverlaps.current.clear()
    resetChoicesOrigin.current = null
    originalValues.current = {}
    originHistory.current = []
    abilityHistory.current = []
    setCurrentStep(1)
    setCompletedThrough(0)
    setCharacterData(INITIAL_CHARACTER_DATA)
    draftSession.reset()
    setValidationError(null)
    onOpenChange(false)
  }

  const handleClose = () => {
    if (isCreating) return
    const hasUnsavedInput = Object.entries(originalValues.current).some(
      ([key, value]) =>
        !sameWizardValue(
          value,
          characterData[key as keyof CharacterWizardData],
          key === 'allowedSources',
        ),
    )
    if (hasUnsavedInput) {
      discardOrigin.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      setConfirmDiscard(true)
    } else resetAndClose()
  }

  const background = wizardData.resolveBackground({
    name: characterData.background,
    source: characterData.backgroundSource,
  })
  const backgroundAbilityData = getBackgroundAbilityData(
    normalizeBackgroundForOriginSystem(background, characterData.originSystem),
  )
  const backgroundBlockIndex = characterData.backgroundAsi?.blockIndex ?? 0
  const backgroundBlock = backgroundAbilityData.blocks[backgroundBlockIndex]
  const fixedBackgroundAsi = backgroundBlock && isFixedBackgroundAbilityBlock(backgroundBlock)
  const backgroundAsi = fixedBackgroundAsi
    ? { blockIndex: backgroundBlockIndex, choices: backgroundBlock.from }
    : characterData.backgroundAsi
  const classEntity = wizardData.resolveClass({
    name: characterData.class,
    source: characterData.classSource,
  })
  const draftSession = useCreatorDraftSession({
    open,
    step: stepId,
    data: characterData,
    resolution: raceResolution,
    rules: wizardData,
    lookups: gameData?.lookups,
    resolveOptions: resolveRaceChoiceOptions,
    classEntity,
    background,
    backgroundAsi,
    hasBackgroundAsi: backgroundAbilityData.blocks.length > 0,
  })
  const { race: raceDraft, originStore: originDraftStore, laterOrigin } = draftSession

  const handleFinish = () =>
    runCreation(
      async () => {
        if (useGameDataStore.getState().gameData !== gameData)
          throw new RangeError(
            'Content changed. Review the current selections before creating the character.',
          )
        const editing = originDraftStore?.getState()
        const draft = editing?.activeCharacter
        if (
          !draft ||
          draft.background !== background?.name ||
          draft.backgroundSource !== background?.source
        )
          throw new RangeError(
            'Review the current character choices before creating the character.',
          )
        const character: Character = {
          ...applyCreatorRaceAsi(
            draft,
            raceResolution,
            characterData.raceAsiBlockIndex,
            characterData.raceAsiChoices,
          ),
          name: characterData.name,
          portrait: characterData.portrait,
          portraitTransform: characterData.portraitTransform,
          abilityScores: characterData.abilityScores,
          variantRules: {
            ...characterData.variantRules,
            abilityScoreMethod: characterData.abilityScoreMethod,
          },
          details: {
            ...draft.details,
            age: characterData.age ?? undefined,
            gender: characterData.gender,
            height: characterData.height || undefined,
            weight: characterData.weight || undefined,
            eyes: characterData.eyes || undefined,
            hair: characterData.hair || undefined,
          },
        }
        const context = getCachedCharacterCalculationContext(
          character,
          wizardData,
          gameData?.lookups,
        )
        const maximum = getEffectiveMaxHP(
          character,
          context.classes,
          context.abilityScores.total,
          context.effects.sourceDeclarations,
        )
        const baseAbilityHistory = abilityHistory.current.length
          ? abilityHistory.current
          : captureAbilityAssignment(null, readAbilityAssignment(character))
        const saved = await addCharacter(
          {
            ...character,
            ...(character.hitPointsInitialized && {
              hitPoints: { ...character.hitPoints, current: maximum },
            }),
          },
          [
            ...captureOriginChoiceHistory({}, character, 'identities'),
            ...[
              ...baseAbilityHistory,
              ...retainCreatorOriginHistory(originHistory.current, character).filter(
                ({ kind }) =>
                  kind !== 'origin-racial-abilities' || character.originSystem !== '2024',
              ),
              ...retainActiveChoiceHistory(editing?.pendingHistory ?? [], character),
            ].sort((left, right) => left.at.localeCompare(right.at)),
          ],
        )
        setActiveCharacter(saved.id)
        resetAndClose()
        toast.success('Character created')
      },
      (error) => {
        const message =
          error instanceof Error ? error.message : 'Could not save the character. Please try again.'
        setValidationError(message)
        toast.error(message)
      },
    )

  const getCurrentOverlaps = () => {
    if (stepId !== 'race' && stepId !== 'class' && stepId !== 'background') return undefined
    const raceStore = raceDraft.store
    const race = raceStore?.getState().activeCharacter
    const store = stepId === 'race' ? raceStore : originDraftStore
    const character = store?.getState().activeCharacter
    if (!store || !character || !raceStore || !race) return undefined
    const calculation = getCachedCharacterCalculationContext(
      character,
      wizardData,
      gameData?.lookups,
    )
    const effective = (stepId === 'race' ? laterOrigin : undefined) ?? calculation.character
    const overlaps = proficiencyScopes[stepId]
      .flatMap((scope) =>
        getCreatorProficiencyOverlaps(
          scope === 'race' ? race : character,
          wizardData,
          scope,
          effective,
          calculation.classChoices,
          retainedToolPools,
        ),
      )
      .filter(
        (overlap) =>
          overlap.options.length > 0 ||
          !acknowledgedOverlaps.current.has(creatorOverlapKey(overlap)),
      )
    return { scope: stepId, store, character, raceStore, race, calculation, overlaps }
  }

  const saveReplacementChoices = () => {
    if (!overlapDraft) return
    const current = getCurrentOverlaps()
    try {
      if (
        !current ||
        current.scope !== overlapDraft.scope ||
        current.store !== overlapDraft.store ||
        current.store.getState().editSession !== overlapDraft.editSession ||
        current.overlaps.length !== overlapDraft.overlaps.length ||
        current.overlaps.some((overlap) => {
          const opening = overlapDraft.overlaps.find(({ id }) => id === overlap.id)
          return !opening || JSON.stringify(opening.feat) !== JSON.stringify(overlap.feat)
        })
      )
        throw new RangeError('The overlapping choices changed. Return to the step and try again.')

      if (!areCreatorReplacementsAvailable(current.overlaps, overlapDraft.picks))
        throw new RangeError('Choose available proficiencies for the replacement choices.')
      const replacements = current.overlaps.flatMap((overlap) => {
        const replacement = overlapDraft.picks[overlap.id]
        return replacement ? [{ ...overlap, replacement }] : []
      })
      if (replacements.length !== getCreatorReplacementCount(current.overlaps))
        throw new RangeError('Choose all available replacements before continuing.')

      const toolPools = buildToolSubtypeOptionsByKind(wizardData)
      const prepareDraft = (character: Character, picks: CreatorProficiencyReplacement[]) => {
        const result = replaceCreatorProficiencyChoices(
          character,
          picks,
          toolPools,
          wizardData.spells,
          current.calculation.classChoices,
          {
            feats: wizardData.feats,
            languageRules: wizardData,
            retainedToolPools,
            effectiveCharacter: (draft) =>
              getCachedCharacterCalculationContext(draft, wizardData, gameData?.lookups).character,
          },
        )
        const { data } = parseCharacterUpdate(character, {
          ...result.characterPatch,
          provenance: result.provenanceUpdate,
        })
        if (!data) throw new Error('Could not save the replacement choices. Try again.')
        const languageIds = new Set(
          picks.flatMap(({ domain, choiceId, feat, guided }) =>
            domain === 'languages' && !feat && !guided ? [choiceId] : [],
          ),
        )
        return {
          data,
          changes: result.skilledChanges,
          featSetupChanges: result.featSetupChanges.flatMap(captureFeatSetupHistory),
          classChanges: captureClassChoiceHistory(character, data),
          languageChanges: captureLanguageChoiceHistory(
            character,
            data,
            character.provenance.choices.filter(({ id }) => languageIds.has(id)),
          ),
          proficiencyChanges: captureProficiencyChoiceHistory(result.proficiencyChoiceChanges),
        }
      }
      if (replacements.length) {
        const next = prepareDraft(current.character, replacements)
        const changes = [
          ...captureSkilledSkillHistory(next.changes),
          ...next.featSetupChanges,
          ...next.languageChanges,
          ...next.classChanges,
          ...next.proficiencyChanges,
        ]
        const operationId = changes[0]?.operationId
        const events = operationId ? changes.map((entry) => ({ ...entry, operationId })) : []
        const raceReplacements = replacements.filter(({ scope }) => scope === 'race')
        const mirror = (() => {
          if (current.store === current.raceStore || !raceReplacements.length) return
          const race = prepareDraft(current.race, raceReplacements)
          const raceAddresses = new Set(race.changes.map(skilledHistoryAddressKey))
          const raceFeatSetups = new Set(race.featSetupChanges.map(featSetupHistoryAddress))
          const raceLanguages = new Set(race.languageChanges.map(languageHistoryAddressKey))
          const raceProficiencies = new Set(race.proficiencyChanges.map(({ choiceId }) => choiceId))
          const raceHistory = [
            ...current.raceStore.getState().pendingHistory,
            ...events.filter((event) => {
              if (event.kind === 'language-choice')
                return raceLanguages.has(languageHistoryAddressKey(event))
              if (event.kind === 'proficiency-choice') return raceProficiencies.has(event.choiceId)
              if (event.kind === 'feat-setup')
                return raceFeatSetups.has(featSetupHistoryAddress(event))
              return (
                event.kind === 'skilled-skills' &&
                raceAddresses.has(skilledHistoryAddressKey(event))
              )
            }),
          ]
          return { character: race.data, events: raceHistory }
        })()
        draftSession.commitOverlap(current.store, { character: next.data, events }, mirror)
      }
      for (const overlap of current.overlaps) {
        if (!overlapDraft.picks[overlap.id])
          acknowledgedOverlaps.current.add(creatorOverlapKey(overlap))
      }
      continueAfterOverlap.current = true
      setOverlapDraft(undefined)
    } catch (error) {
      setOverlapDraft({
        ...overlapDraft,
        error: error instanceof Error ? error.message : 'Could not save the replacement choices.',
      })
    }
  }

  const handleNext = (resetChoicesConfirmed = false) => {
    if (!stepId) return
    const current = getCurrentOverlaps()
    const overlaps = current?.overlaps
    if (current && overlaps?.length) {
      overlapOrigin.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      setValidationError(null)
      setOverlapDraft({
        store: current.store,
        editSession: current.store.getState().editSession,
        scope: current.scope,
        overlaps,
        replacementCount: getCreatorReplacementCount(overlaps),
        picks: {},
      })
      return
    }
    const validation = validateStep(stepId, characterData, wizardData)
    if (!validation.valid) {
      setValidationError(validation.error || 'Please complete this step')
      return
    }
    if (stepId === 'race' && !raceDraft.store) {
      setValidationError(raceDraft.error ?? 'Wait for the race choices to load.')
      return
    }
    if ((stepId === 'class' || stepId === 'background') && !originDraftStore) {
      setValidationError(draftSession.error ?? 'Wait for the choices to load.')
      return
    }
    if (stepId === 'race' && draftSession.shouldResetOrigin) {
      if (!resetChoicesConfirmed) {
        resetChoicesOrigin.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null
        setConfirmResetChoices(true)
        return
      }
      draftSession.discardOrigin()
    }
    setValidationError(null)
    if (currentStep < WIZARD_STEPS.length) {
      setCompletedThrough(Math.max(completedThrough, currentStep))
      setCurrentStep(currentStep + 1)
    } else handleFinish()
  }

  useLayoutEffect(() => {
    if (!open || overlapDraft || !continueAfterOverlap.current) return
    continueAfterOverlap.current = false
    handleNext()
  })

  const revisitStep = (step: number) => {
    if (isCreating || step < 1 || step >= currentStep) return
    setValidationError(null)
    setCurrentStep(step)
  }

  const updateCharacterData = (updates: Partial<CharacterWizardData>) => {
    const normalizedUpdates = { ...updates }
    if (normalizedUpdates.abilityScoreMethod !== undefined && !normalizedUpdates.abilityScores) {
      normalizedUpdates.abilityScores = getDefaultAbilityScoresForMethod(
        normalizedUpdates.abilityScoreMethod,
      )
    }
    if (
      (updates.originSystem !== undefined && updates.originSystem !== characterData.originSystem) ||
      (updates.background !== undefined && updates.background !== characterData.background) ||
      (updates.backgroundSource !== undefined &&
        updates.backgroundSource !== characterData.backgroundSource)
    ) {
      normalizedUpdates.backgroundAsi = undefined
    }
    const changed = Object.entries(normalizedUpdates).some(
      ([key, value]) =>
        !sameWizardValue(
          value,
          characterData[key as keyof CharacterWizardData],
          key === 'allowedSources',
        ),
    )
    if (changed && completedThrough >= currentStep) setCompletedThrough(currentStep - 1)
    for (const [key, value] of Object.entries(normalizedUpdates)) {
      if (
        key in originalValues.current &&
        sameWizardValue(value, originalValues.current[key], key === 'allowedSources')
      ) {
        delete originalValues.current[key]
      } else if (
        !(key in originalValues.current) &&
        !sameWizardValue(
          value,
          characterData[key as keyof CharacterWizardData],
          key === 'allowedSources',
        )
      ) {
        originalValues.current[key] = characterData[key as keyof CharacterWizardData]
      }
    }
    if (changed) {
      const opening = originForm(characterData)
      const closing = originForm({ ...characterData, ...normalizedUpdates })
      if ('abilityScores' in normalizedUpdates || 'abilityScoreMethod' in normalizedUpdates) {
        abilityHistory.current.push(
          ...captureAbilityAssignment(
            { method: opening.abilityScoreMethod, scores: opening.abilityScores },
            { method: closing.abilityScoreMethod, scores: closing.abilityScores },
          ),
        )
      }
      originHistory.current = [
        ...retainCreatorOriginHistory(originHistory.current, closing, opening),
        ...captureOriginChoiceHistory(opening, closing, 'options'),
      ]
    }
    setCharacterData((previous) => ({ ...previous, ...normalizedUpdates }))
    setValidationError(null)
  }

  const Step = stepId ? STEP_COMPONENTS[stepId] : undefined
  const renderIntro = (titleAccessory?: ReactNode, actions?: ReactNode) =>
    activeStep &&
    StepIcon && (
      <div
        className={cn(
          'min-w-0 shrink-0 pb-[calc(0.25rem+var(--text-sm)*var(--leading-relaxed))]',
          stepId === 'content' ? 'mb-1' : 'mb-3',
        )}
      >
        <p className="flex items-center gap-3 text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground after:h-px after:flex-1 after:bg-border">
          {activeStep.section}
        </p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight sm:text-3xl">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-primary/35 bg-primary/10 text-primary">
                <StepIcon className="size-5" weight="duotone" aria-hidden="true" />
              </span>
              {activeStep.title}
            </h2>
            {titleAccessory}
          </div>
          {actions}
        </div>
      </div>
    )
  const intro = stepId === 'content' ? null : renderIntro()
  const usesSplitLayout = stepId === 'basics' || stepId === 'rules'

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        aria-describedby={undefined}
        viewportPortalHostRef={setPortalHost}
        onOpenAutoFocus={(event) => {
          const title = dialogTitle.current
          if (!title) return
          event.preventDefault()
          title.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          const target = getReturnFocusTarget?.()
          if (!target?.isConnected) return
          event.preventDefault()
          target.focus({ preventScroll: true })
        }}
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          // The dialog sees Escape before an inline selector can cancel its edit.
          if (event.target instanceof HTMLElement && event.target.closest('[data-choice-editing]'))
            event.preventDefault()
        }}
        closeDisabled={isCreating}
        aria-busy={isCreating}
        className="character-wizard-modal flex flex-col gap-0 overflow-hidden border-border bg-workspace-detail p-0 [&_[data-slot=dialog-close]]:right-3 [&_[data-slot=dialog-close]]:top-3 [&_[data-slot=dialog-close]]:z-20 [&_[data-slot=dialog-close]]:flex [&_[data-slot=dialog-close]]:size-8 [&_[data-slot=dialog-close]]:items-center [&_[data-slot=dialog-close]]:justify-center [&_[data-slot=dialog-close]]:border [&_[data-slot=dialog-close]]:border-border [&_[data-slot=dialog-close]]:bg-workspace-pane"
      >
        <header className="flex h-14 shrink-0 items-center border-b border-border bg-workspace-canvas px-4 pr-14 sm:px-6">
          <DialogTitle
            ref={dialogTitle}
            tabIndex={-1}
            className="text-sm font-semibold outline-none"
          >
            Create new character
          </DialogTitle>
        </header>
        <div
          key={stepId}
          className={cn(
            'min-h-0 min-w-0 flex-1',
            !usesSplitLayout && 'flex flex-col p-4 sm:px-6 lg:py-6',
            stepId === 'content' ? 'overflow-hidden max-lg:py-3' : 'overflow-y-auto',
          )}
        >
          {validationError && stepId !== 'basics' && (
            <Alert
              variant="destructive"
              className={cn('mb-4 shrink-0', stepId === 'rules' && 'mx-4 mt-4 sm:mx-6')}
            >
              <Warning className="size-4" />
              <AlertDescription>{validationError}</AlertDescription>
            </Alert>
          )}
          {!usesSplitLayout && intro}
          {Step && (
            <Step
              intro={intro}
              renderIntro={renderIntro}
              data={fixedBackgroundAsi ? { ...characterData, backgroundAsi } : characterData}
              onChange={updateCharacterData}
              nameError={stepId === 'basics' ? validationError : null}
              isBundledSrd={isBundledSrd}
              races={wizardData.races}
              raceDraft={raceDraft}
              laterOriginDraft={laterOrigin}
              choiceCatalog={wizardData}
              originDraftStore={originDraftStore}
              recursiveLookup={wizardData.recursiveLookup}
              classes={wizardData.classes}
              backgrounds={wizardData.backgrounds}
              backgroundAbilityData={backgroundAbilityData}
              raceResolution={raceResolution}
              sources={wizardData.sources}
              variantRuleAvailability={variantRuleAvailability}
            />
          )}
        </div>
        <WizardFooter
          currentStep={currentStep}
          completedThrough={completedThrough}
          onRevisit={revisitStep}
          onNext={() => handleNext()}
          isPending={isCreating}
        />
        <CreatorProficiencyOverlapDialog
          draft={overlapDraft}
          onPick={(id, name) =>
            setOverlapDraft(
              (draft) =>
                draft && {
                  ...draft,
                  picks: { ...draft.picks, [id]: name },
                  error: undefined,
                },
            )
          }
          onReturn={() => setOverlapDraft(undefined)}
          onSave={saveReplacementChoices}
          onCloseAutoFocus={(event) => {
            if (overlapOrigin.current?.isConnected) {
              event.preventDefault()
              overlapOrigin.current.focus()
            }
          }}
        />
        <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
          <AlertDialogContent
            onCloseAutoFocus={(event) => {
              if (discardOrigin.current?.isConnected) {
                event.preventDefault()
                discardOrigin.current.focus()
              }
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>Discard character creation?</AlertDialogTitle>
              <AlertDialogDescription>
                Your unsaved character details and choices will be lost.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep editing</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={resetAndClose}
              >
                Discard changes
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <AlertDialog open={confirmResetChoices} onOpenChange={setConfirmResetChoices}>
          <AlertDialogContent
            onCloseAutoFocus={(event) => {
              if (resetChoicesOrigin.current?.isConnected) {
                event.preventDefault()
                resetChoicesOrigin.current.focus()
              }
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>Reset remaining character choices?</AlertDialogTitle>
              <AlertDialogDescription>
                Your race or source rules changed. Continuing will reset your Class and Background
                choices.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep editing</AlertDialogCancel>
              <AlertDialogAction onClick={() => handleNext(true)}>
                Reset and continue
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}
