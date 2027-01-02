import { Sword } from '@phosphor-icons/react'
import { Fragment, type ReactNode, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { AnchoredHint, WorkspacePaneHeader } from '@/components/workspace'
import { WorkspaceOriginOptions } from '@/components/workspace/WorkspaceOriginOptions'
import { useItemLookup } from '@/hooks/data/useGameData'
import { useStartingEquipmentPolicy } from '@/hooks/data/useStartingEquipment'
import { useOneTimeHint } from '@/hooks/ui/useOneTimeHint'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import {
  getProgressiveChoiceGainCount,
  getProgressiveChoiceReviewLevel,
} from '@/lib/5etools/classChoiceNormalization'
import { resolveClassEquipmentBlocks } from '@/lib/5etools/startingEquipment'
import { MAX_CHARACTER_LEVEL } from '@/lib/calculations/gameRules'
import { buildClassSpellSelectionsByLevel } from '@/lib/calculations/spellProfiles'
import {
  getClassChoiceFeatureTarget,
  getClassChoiceOptionKey,
} from '@/lib/character/classChoiceIdentity'
import type { ClassChoiceOptionView } from '@/lib/character/classChoiceOptions'
import { EPIC_BOON_LEVEL, type EpicBoonSlot } from '@/lib/character/epicBoonSlots'
import type { FeatureOptionSelectionState } from '@/lib/character/featureOptionSelections'
import type { ManagedClassSpellStatus } from '@/lib/character/managedClassSpells'
import type { OptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import {
  getOptionalClassAdoptionKey,
  optionalClassOwner,
} from '@/lib/character/optionalClassFeatureIdentity'
import {
  getSubclassConfigurations,
  hasUnavailableSubclassConfiguration,
} from '@/lib/character/subclassConfigurations'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { getClassIconUrl } from '@/lib/classIcons'
import {
  classAsiReadinessId,
  classChoiceDiagnosticReadinessId,
  classChoiceReadinessId,
  classSubclassReadinessId,
  findFocusedProvenanceChoice,
} from '@/lib/navigation/readinessFocus'
import { readinessClassKey } from '@/lib/readiness/readinessIssue'
import { cn } from '@/lib/utils'
import {
  type ClassDetailsSelection,
  getClassChoiceGainCount,
  isDeclaredProgressiveChoiceAnchor,
  isProgressiveChoiceFeature,
} from '@/pages/build/class/model/pageUtils'
import type { Class5e, Feat5e, Spell5e, Subclass5e } from '@/types/5etools'
import type { AsiChoice, Character, CharacterClassEntry, Feat } from '@/types/character'
import type { ClassChoiceDiagnostic, NormalizedCharacterChoice } from '@/types/classRules'
import {
  computeLevelDisplayData,
  countSpellGainChoices,
  isEarnedSpellChoice,
  type SpellGain,
} from '../model/levelsUtils'
import { BuildClassAsiSection } from './AsiSection'
import { BuildClassChoicesSection } from './ClassChoicesSection'
import { ClassProgressionControls } from './ClassProgressionControls'
import type { ClassFeatureDisplay, SelectedFeatureState } from './DetailsPanel'
import {
  BuildClassEquipmentOptions,
  describeClassEquipment,
  getClassEquipmentOptions,
} from './EquipmentSection'
import {
  belongsToOptionalClassFeatures,
  getClassChoicePresentationTarget,
  getVisibleOptionalClassFeatures,
  OptionalClassFeatures,
  optionalClassFeaturesOwnChoice,
  optionalClassFeaturesOwnDiagnostic,
} from './OptionalClassFeatures'
import { BuildClassPassiveFeatureList } from './PassiveFeatureList'
import { BuildClassSpellSection } from './SpellSection'
import { BuildClassSubclassSection } from './SubclassSection'

interface BuildClassLevelsPanelProps {
  weaponInscriptionControl?: ReactNode
  managedSpellStatuses?: readonly ManagedClassSpellStatus[]
  optionalClassActivity?: OptionalClassFeatureActivity
  classProgression: CharacterClassEntry[]
  onSelectClassTab: (className: string) => void
  character: Character
  levelsToShow: number[]
  subclassLevel: number | undefined
  asiLevels: number[]
  spellChoicesByLevel: Map<number, SpellGain>
  featuresByLevel: Map<number, ClassFeatureDisplay[]>
  subclassFeatureName: string | null
  selectedFeature: SelectedFeatureState | null
  viewingClassData?: Class5e
  viewingSubclass?: string
  viewingSubclassData?: Subclass5e
  detailCollapsed: boolean
  viewingClass: string
  viewingClassSource?: string
  viewingClassLevel: number
  classEquipmentBlockChoices: string[]
  classEquipmentItemChoices?: Readonly<import('@/types/character').StartingEquipmentItemChoices>
  feats: Feat5e[]
  spellByReference: Map<string, Spell5e>
  appliedAsiChoicesForClass: AsiChoice[]
  classAsiFeats: Feat[]
  epicBoonSlot?: EpicBoonSlot
  onEditEpicBoonOptions?: () => void
  asiModeByLevel: Record<string, 'asi' | 'feat'>
  usedASI: number
  totalASIAcrossClasses: number
  classChoices: NormalizedCharacterChoice[]
  classChoiceRecoveries?: readonly FeatureOptionSelectionState[]
  onRecoverClassChoice?: (state: FeatureOptionSelectionState) => void
  classChoiceDiagnostics: ClassChoiceDiagnostic[]
  selectedClassChoiceViewsById: ReadonlyMap<string, ClassChoiceOptionView[]>
  onOpenClassPicker: () => void
  onOpenSubclassPicker: () => void
  onOpenSpellPicker: (level: number) => void
  onOpenFeatPicker: (level: number, replace?: boolean) => void
  onOpenAsiPicker: (level: number, replace?: boolean) => void
  onOpenClassChoice: (choice: NormalizedCharacterChoice, progressionGainLevel?: number) => void
  onBlockChoiceChange: (blockIndex: number, choice: string) => void
  onItemChoiceChange?: (
    blockIndex: number,
    choice: string,
    key: string,
    items: import('@/types/character').StartingItemReference[],
  ) => void
  onSelectFeature: (feature: ClassDetailsSelection) => void
  onShowClassDetails: () => void
  onExpandDetails: () => void
  onSetAsiModeByLevel: (levelKey: string, mode: 'asi' | 'feat') => void
  onClearFeatSelectionsForAsi: (level: number) => void
  getOrdinalForm: (n: number) => string
  focusLevel?: number
  readinessFocus?: string | null
}

function normalized(value: string | undefined): string {
  return value?.trim().toLowerCase() ?? ''
}

function featureOwnsChoice(
  feature: ClassFeatureDisplay,
  choice: NormalizedCharacterChoice,
): boolean {
  if (feature.origin?.kind === 'declared') {
    if (JSON.stringify(feature.origin.owner) !== JSON.stringify(optionalClassOwner(choice.owner)))
      return false
    if (
      feature.origin.earnedLevel !== choice.level &&
      getProgressiveChoiceGainCount(choice, feature.origin.earnedLevel)
    )
      return isProgressiveChoiceFeature(feature, choice)
    const target = getClassChoicePresentationTarget(choice)
    if (target && target !== feature.origin.target) return false
  }
  if (normalized(feature.name) !== normalized(choice.owner.featureName)) return false
  return (
    !feature.source ||
    !choice.owner.featureSource ||
    normalized(feature.source) === normalized(choice.owner.featureSource)
  )
}

function featureOwnsDiagnostic(
  feature: ClassFeatureDisplay,
  diagnostic: ClassChoiceDiagnostic,
): boolean {
  if (feature.origin?.kind === 'declared') {
    const target =
      diagnostic.requiredChoice && getClassChoiceFeatureTarget(diagnostic.requiredChoice.target)
    if (
      !target ||
      target !== feature.origin.target ||
      JSON.stringify(feature.origin.owner) !==
        JSON.stringify(
          optionalClassOwner({
            name: diagnostic.className,
            source: diagnostic.classSource,
            subclassName: diagnostic.subclassName,
            subclassSource: diagnostic.subclassSource,
          }),
        )
    )
      return false
  }
  return normalized(feature.name) === normalized(diagnostic.featureName)
}

export function BuildClassLevelsPanel({
  weaponInscriptionControl,
  managedSpellStatuses = [],
  optionalClassActivity,
  classProgression,
  onSelectClassTab,
  character,
  levelsToShow,
  subclassLevel,
  asiLevels,
  spellChoicesByLevel,
  featuresByLevel,
  subclassFeatureName,
  selectedFeature,
  viewingClassData,
  viewingSubclass,
  viewingSubclassData,
  detailCollapsed,
  viewingClass,
  viewingClassSource,
  viewingClassLevel,
  classEquipmentBlockChoices,
  classEquipmentItemChoices = {},
  feats,
  spellByReference,
  appliedAsiChoicesForClass,
  classAsiFeats,
  epicBoonSlot,
  onEditEpicBoonOptions,
  asiModeByLevel,
  usedASI,
  totalASIAcrossClasses,
  classChoices,
  classChoiceRecoveries = [],
  onRecoverClassChoice,
  classChoiceDiagnostics,
  selectedClassChoiceViewsById,
  onOpenClassPicker,
  onOpenSubclassPicker,
  onOpenSpellPicker,
  onOpenFeatPicker,
  onOpenAsiPicker,
  onOpenClassChoice,
  onBlockChoiceChange,
  onItemChoiceChange = () => undefined,
  onSelectFeature,
  onShowClassDetails,
  onExpandDetails,
  onSetAsiModeByLevel,
  onClearFeatSelectionsForAsi,
  getOrdinalForm,
  focusLevel,
  readinessFocus,
}: BuildClassLevelsPanelProps) {
  const [requestedOptionLevel, setRequestedOptionLevel] = useState('all')
  const filterContext = JSON.stringify([
    character.id,
    viewingClass,
    viewingClassSource,
    readinessFocus,
    focusLevel,
  ])
  const [optionFilterContext, setOptionFilterContext] = useState(filterContext)
  if (optionFilterContext !== filterContext) {
    setOptionFilterContext(filterContext)
    setRequestedOptionLevel('all')
  }
  const initialClass = character.initialClass
  const viewingInitialClass =
    !!initialClass &&
    initialClass.name === viewingClass &&
    initialClass.source === viewingClassSource
  const itemLookup = useItemLookup()
  const equipmentPolicy = useStartingEquipmentPolicy(
    'class',
    viewingInitialClass ? (viewingClassData ?? initialClass) : undefined,
  )
  const startingEquipment = viewingClassData?.startingEquipment
  const equipmentBlocks = useMemo(
    () =>
      viewingInitialClass
        ? resolveClassEquipmentBlocks(
            startingEquipment,
            itemLookup,
            classEquipmentItemChoices,
            equipmentPolicy,
          )
        : [],
    [
      viewingInitialClass,
      startingEquipment,
      itemLookup,
      classEquipmentItemChoices,
      equipmentPolicy,
    ],
  )
  const equipmentOptions = getClassEquipmentOptions(
    character,
    equipmentBlocks,
    classEquipmentBlockChoices,
    !!equipmentPolicy?.ownerAvailable,
    viewingInitialClass ? startingEquipment : undefined,
  )
  const showEquipment =
    equipmentOptions.decisions.length > 0 ||
    equipmentOptions.needsApplication ||
    equipmentOptions.issues.length > 0 ||
    equipmentOptions.manualEntries.length > 0
  const configurations = getSubclassConfigurations(
    classChoices,
    viewingClassData,
    viewingSubclassData,
  ).filter((choice) => choice.level === subclassLevel && levelsToShow.includes(choice.level))
  const configurationIds = new Set(configurations.map((choice) => choice.id))
  const { ref: classPickerRef, highlighted: classPickerHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(readinessFocus === 'identity:class')
  const focusedClassChoice = findFocusedProvenanceChoice(
    readinessFocus,
    character.provenance.choices,
  )
  const focusedViewingClassChoice =
    focusedClassChoice?.sourceTag.sourceType === 'class' &&
    focusedClassChoice.sourceTag.sourceName === viewingClass
      ? focusedClassChoice
      : undefined
  const viewingClassKey = readinessClassKey({
    name: viewingClass,
    source: viewingClassSource ?? viewingClassData?.source ?? '',
  })
  const focusedNormalizedChoiceId = [
    ...classChoices,
    ...classChoiceRecoveries.map((state) => ({ id: state.selection.choiceId })),
  ].find((choice) => readinessFocus === classChoiceReadinessId(choice.id))?.id
  const isDiagnosticFocused = (diagnostic: ClassChoiceDiagnostic) =>
    readinessFocus ===
    classChoiceDiagnosticReadinessId(
      viewingClassKey,
      diagnostic.featureName,
      diagnostic.code,
      diagnostic.featureName === 'Natural Explorer' && diagnostic.requiredChoice?.target.ref
        ? { ref: diagnostic.requiredChoice.target.ref, level: diagnostic.level ?? 1 }
        : undefined,
    )
  const focusedEquipmentChoice =
    focusedViewingClassChoice?.domain === 'equipment' ? focusedViewingClassChoice : undefined
  const { ref: equipmentChoiceRef, highlighted: equipmentChoiceHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(
      !!focusedEquipmentChoice || readinessFocus === 'starting-equipment:class',
    )
  const { ref: classChoiceRef, highlighted: classChoiceHighlighted } =
    useRouteFocusTarget<HTMLElement>(
      focusedViewingClassChoice?.domain === 'features' ||
        focusedViewingClassChoice?.domain === 'feats',
    )

  const classEntryKey = (entry: CharacterClassEntry) => `${entry.name}|${entry.source ?? ''}`
  const classOptionsFilter = useRef<HTMLButtonElement>(null)
  const viewingEntry = classProgression.find(
    (entry) => entry.name === viewingClass && entry.source === viewingClassSource,
  )
  const focusedOptionalAdoption = optionalClassActivity?.states.find(
    ({ adoption }) => getOptionalClassAdoptionKey(adoption) === readinessFocus,
  )
  const { ref: levelRef, highlighted: levelHighlighted } = useRouteFocusTarget<HTMLElement>(
    focusLevel !== undefined &&
      (!readinessFocus ||
        readinessFocus.startsWith('spells:managed:') ||
        !!focusedOptionalAdoption),
  )

  const spellSelectionsByLevel = buildClassSpellSelectionsByLevel({
    character,
    className: viewingClass,
    classSource: viewingClassSource,
  })

  const classIcon = getClassIconUrl(viewingClass)
  const canMulticlass = getTotalCharacterLevel(character) < MAX_CHARACTER_LEVEL
  const hasMultipleClasses = classProgression.length > 1
  const classProgressionHint = useOneTimeHint(
    'class-multiclass-controls',
    hasMultipleClasses ? '[data-class-switcher]' : '[data-class-multiclass]:not(:disabled)',
    hasMultipleClasses || (canMulticlass && classProgression.length > 0),
    'end',
    'top',
  )

  const optionLevels = [
    ...new Set([
      ...levelsToShow,
      ...classChoiceRecoveries.map(({ selection }) => selection.classLevel),
      ...(showEquipment ? [1] : []),
    ]),
  ].sort((a, b) => a - b)
  const optionGroups = optionLevels.flatMap((lv) => {
    const earned = lv <= viewingClassLevel
    const epicBoon = lv === EPIC_BOON_LEVEL ? epicBoonSlot : undefined
    const { isSubclassLevel, isASILevel, spellGain, passiveFeatures, choiceCount } =
      computeLevelDisplayData({
        level: lv,
        subclassLevel: earned ? subclassLevel : undefined,
        subclassFeatureName,
        asiLevels: earned ? asiLevels : [],
        spellChoicesByLevel,
        featuresByLevel,
      })
    const levelClassChoices = classChoices.filter(
      (choice) =>
        earned &&
        choice.id !== epicBoonSlot?.choiceId &&
        (getClassChoiceGainCount(choice, lv) ?? choice.level === lv),
    )
    const levelSelectedViewsById = new Map(selectedClassChoiceViewsById)
    for (const choice of levelClassChoices) {
      const independentGain = getProgressiveChoiceGainCount(choice, lv)
      if (!independentGain && choice.level === lv) continue
      const saved = character.classChoiceSelections?.find((row) => row.choiceId === choice.id)
      const slots = new Map(
        (saved?.selected ?? [])
          .filter(
            (option) =>
              (independentGain
                ? getProgressiveChoiceReviewLevel(choice, option.slotLevel, viewingClassLevel)
                : option.slotLevel) === lv,
          )
          .map((option) => [getClassChoiceOptionKey(option), option.slotLevel]),
      )
      levelSelectedViewsById.set(
        choice.id,
        (selectedClassChoiceViewsById.get(choice.id) ?? []).flatMap((view) => {
          if (choice.kind === 'psionic' && 'slotLevel' in view.reference)
            return view.reference.slotLevel === lv ? [view] : []
          const slot = slots.get(getClassChoiceOptionKey(view.reference))
          if (slot === undefined) return []
          return [slot === lv ? view : { ...view, availability: 'retained' as const }]
        }),
      )
    }
    const openLevelChoice = (choice: NormalizedCharacterChoice) =>
      getProgressiveChoiceGainCount(choice, lv)
        ? onOpenClassChoice(choice, lv)
        : onOpenClassChoice(choice)
    const focusedLevelChoiceId =
      focusLevel !== undefined && focusLevel !== lv ? undefined : focusedNormalizedChoiceId
    const levelDiagnostics = classChoiceDiagnostics.filter(
      (diagnostic) => (diagnostic.level ?? 1) === lv,
    )

    const savedSpellsAtGain = managedSpellStatuses.filter(
      (row) =>
        row.choice.slot[0][1] === viewingClass.trim().toLowerCase() &&
        row.choice.slot[0][2] === viewingClassSource?.trim().toLowerCase() &&
        row.choice.slot[3] === lv,
    )
    const activeSpellsAtGain = savedSpellsAtGain.filter((row) => row.active)
    const selectedSpellCount = activeSpellsAtGain.filter(
      (row) =>
        row.choice.slot[1] !== 'subclass-spell-replacement' &&
        row.choice.slot[1] !== 'class-level-spell-replacement',
    ).length
    const pendingSpellChoices = spellGain
      ? Math.max(0, countSpellGainChoices(spellGain) - selectedSpellCount)
      : 0
    const optionalRows =
      earned && optionalClassActivity
        ? getVisibleOptionalClassFeatures({
            character,
            className: viewingClass,
            classSource: viewingClassSource,
            level: lv,
            activity: optionalClassActivity,
          })
        : []
    const groupedChoiceIds = new Set(
      levelClassChoices
        .filter((choice) => optionalClassFeaturesOwnChoice(choice, optionalRows))
        .map((choice) => choice.id),
    )
    const separateConfigurationIds = new Set(
      configurations.filter((choice) => groupedChoiceIds.has(choice.id)).map((choice) => choice.id),
    )
    const ordinaryFeatures = passiveFeatures.filter(
      (feature) => !belongsToOptionalClassFeatures(feature, optionalRows),
    )
    const featureOwnsLevelChoice = (
      feature: ClassFeatureDisplay,
      choice: NormalizedCharacterChoice,
      features: ClassFeatureDisplay[],
    ) => {
      if (getProgressiveChoiceGainCount(choice, lv) === undefined)
        return choice.level === lv && featureOwnsChoice(feature, choice)
      const anchors = features.filter(
        (candidate) =>
          featureOwnsChoice(candidate, choice) &&
          isDeclaredProgressiveChoiceAnchor(candidate, viewingClassData, viewingSubclassData),
      )
      return anchors.length === 1 && anchors[0] === feature
    }
    const matchedChoiceIds = new Set(
      ordinaryFeatures.flatMap((feature) =>
        levelClassChoices
          .filter((choice) => featureOwnsLevelChoice(feature, choice, ordinaryFeatures))
          .map((choice) => choice.id),
      ),
    )
    const diagnosticKey = (row: ClassChoiceDiagnostic) =>
      `${row.featureName}|${row.level ?? ''}|${row.code}|${row.message}`
    const matchedDiagnosticKeys = new Set(
      ordinaryFeatures.flatMap((feature) =>
        levelDiagnostics
          .filter((diagnostic) => featureOwnsDiagnostic(feature, diagnostic))
          .map(diagnosticKey),
      ),
    )
    const unmatchedChoices = levelClassChoices.filter(
      (choice) =>
        !matchedChoiceIds.has(choice.id) &&
        !configurationIds.has(choice.id) &&
        !groupedChoiceIds.has(choice.id),
    )
    const unmatchedDiagnostics = levelDiagnostics.filter(
      (diagnostic) =>
        !optionalClassFeaturesOwnDiagnostic(diagnostic, optionalRows) &&
        !matchedDiagnosticKeys.has(diagnosticKey(diagnostic)),
    )

    const renderChoices = (
      choices: NormalizedCharacterChoice[],
      diagnostics: ClassChoiceDiagnostic[],
      feature?: ClassFeatureDisplay,
    ) => (
      <BuildClassChoicesSection
        choices={choices}
        diagnostics={diagnostics}
        classLevel={viewingClassLevel}
        progressionGainLevel={lv}
        selectedViewsByChoiceId={levelSelectedViewsById}
        detailCollapsed={detailCollapsed}
        onChoose={openLevelChoice}
        onSelectFeature={onSelectFeature}
        onExpandDetails={onExpandDetails}
        feature={feature}
        resolveFeature={(choice) => {
          const atGain = (featuresByLevel.get(choice.level) ?? []).filter((candidate) =>
            featureOwnsChoice(candidate, choice),
          )
          if (atGain.length === 1) return atGain[0]
          if (atGain.length > 1 || getProgressiveChoiceGainCount(choice, lv) === undefined)
            return undefined
          const anchors = [...featuresByLevel.values()]
            .flat()
            .filter(
              (candidate) =>
                candidate.entries?.length &&
                isDeclaredProgressiveChoiceAnchor(
                  candidate,
                  viewingClassData,
                  viewingSubclassData,
                ) &&
                isProgressiveChoiceFeature(candidate, choice),
            )
          return anchors.length === 1 ? anchors[0] : undefined
        }}
        focusedChoiceId={focusedLevelChoiceId}
        isDiagnosticFocused={diagnostics.some(isDiagnosticFocused)}
      />
    )

    const renderFeatureChoices = (
      features: ClassFeatureDisplay[],
      choices = levelClassChoices.filter((choice) => !groupedChoiceIds.has(choice.id)),
      diagnostics = levelDiagnostics.filter(
        (diagnostic) => !optionalClassFeaturesOwnDiagnostic(diagnostic, optionalRows),
      ),
    ) => {
      const choicesFor = (feature: ClassFeatureDisplay) =>
        choices.filter(
          (choice) =>
            featureOwnsLevelChoice(feature, choice, features) &&
            (!configurationIds.has(choice.id) || groupedChoiceIds.has(choice.id)),
        )
      const diagnosticsFor = (feature: ClassFeatureDisplay) =>
        diagnostics.filter((diagnostic) => featureOwnsDiagnostic(feature, diagnostic))
      return features.map((feature) => {
        const featureChoices = choicesFor(feature)
        const featureDiagnostics = diagnosticsFor(feature)
        if (!featureChoices.length && !featureDiagnostics.length) return null
        const key = feature.origin
          ? JSON.stringify(feature.origin)
          : JSON.stringify([feature.name, feature.source])
        return (
          <Fragment key={key}>
            {renderChoices(featureChoices, featureDiagnostics, feature)}
          </Fragment>
        )
      })
    }
    const recoveries = classChoiceRecoveries.filter((state) => state.selection.classLevel === lv)
    const hasTrackedChoices =
      choiceCount + levelClassChoices.length + levelDiagnostics.length + recoveries.length > 0
    if (!hasTrackedChoices && optionalRows.length === 0 && !(lv === 1 && showEquipment)) return []
    const representedFeatures = new Set(
      passiveFeatures.filter((feature) => {
        const origin = feature.origin
        const hasOptionalRuleLink =
          origin?.kind === 'declared' &&
          optionalRows.some(
            ({ root, state, current }) =>
              state === 'active' &&
              current &&
              root.level === origin.earnedLevel &&
              root.target === origin.target &&
              JSON.stringify(root.owner) === JSON.stringify(origin.owner),
          )
        return (
          hasOptionalRuleLink ||
          (ordinaryFeatures.includes(feature) &&
            levelClassChoices.some(
              (choice) =>
                !configurationIds.has(choice.id) &&
                featureOwnsLevelChoice(feature, choice, ordinaryFeatures),
            ))
        )
      }),
    )
    return [
      {
        level: lv,
        representedFeatures,
        content: (
          <>
            {lv === 1 && showEquipment && (
              <div
                ref={equipmentChoiceRef}
                className={cn(equipmentChoiceHighlighted && 'animate-route-focus')}
              >
                <BuildClassEquipmentOptions
                  options={equipmentOptions}
                  blocks={equipmentBlocks}
                  choices={classEquipmentBlockChoices}
                  itemChoices={classEquipmentItemChoices}
                  onShowDetails={(details) => {
                    onSelectFeature(details)
                    if (detailCollapsed) onExpandDetails()
                  }}
                  onBlockChange={onBlockChoiceChange}
                  onItemChange={onItemChoiceChange}
                />
              </div>
            )}
            {recoveries.length > 0 && (
              <BuildClassChoicesSection
                choices={[]}
                diagnostics={[]}
                recoverySelections={recoveries}
                onRecover={onRecoverClassChoice}
                classLevel={viewingClassLevel}
                selectedViewsByChoiceId={selectedClassChoiceViewsById}
                detailCollapsed={detailCollapsed}
                onChoose={onOpenClassChoice}
                onSelectFeature={onSelectFeature}
                onExpandDetails={onExpandDetails}
                focusedChoiceId={focusedNormalizedChoiceId}
              />
            )}
            {earned && optionalClassActivity && (
              <OptionalClassFeatures
                character={character}
                className={viewingClass}
                classSource={viewingClassSource}
                level={lv}
                activity={optionalClassActivity}
                onSelectFeature={(feature) => {
                  onSelectFeature(feature)
                  if (detailCollapsed) onExpandDetails()
                }}
                renderContent={(rows) => {
                  const choices = levelClassChoices.filter((choice) =>
                    optionalClassFeaturesOwnChoice(choice, rows),
                  )
                  const features = passiveFeatures.filter(
                    (feature) =>
                      belongsToOptionalClassFeatures(feature, rows) &&
                      (!rows.some(
                        ({ root }) =>
                          !root.original &&
                          feature.origin?.kind === 'declared' &&
                          feature.origin.target === root.target &&
                          feature.origin.earnedLevel === root.level &&
                          JSON.stringify(feature.origin.owner) === JSON.stringify(root.owner),
                      ) ||
                        choices.some((choice) => featureOwnsChoice(feature, choice))),
                  )
                  if (features.length === 0 && choices.length === 0) {
                    for (const { root, state } of rows) {
                      if (state !== 'active' || !root.original) continue
                      const feature = optionalClassActivity.currentOptionalFeature(
                        root.owner,
                        root.target,
                      )
                      if (feature)
                        features.push({
                          name: feature.name,
                          source: feature.source,
                          entries: feature.entries ?? [],
                          origin: {
                            kind: 'declared',
                            owner: root.owner,
                            target: root.target,
                            earnedLevel: root.level,
                          },
                        })
                    }
                  }
                  const diagnostics = levelDiagnostics.filter((diagnostic) =>
                    optionalClassFeaturesOwnDiagnostic(diagnostic, rows),
                  )
                  const unmatched = choices.filter(
                    (choice) =>
                      !features.some((feature) =>
                        featureOwnsLevelChoice(feature, choice, features),
                      ),
                  )
                  const unmatchedDiagnostics = diagnostics.filter(
                    (diagnostic) =>
                      !features.some((feature) => featureOwnsDiagnostic(feature, diagnostic)),
                  )
                  return (
                    <>
                      {renderFeatureChoices(features, choices, diagnostics)}
                      {(unmatched.length > 0 || unmatchedDiagnostics.length > 0) &&
                        renderChoices(unmatched, unmatchedDiagnostics)}
                    </>
                  )
                }}
              />
            )}
            {isSubclassLevel && (
              <BuildClassSubclassSection
                level={lv}
                subclassFeatureName={subclassFeatureName}
                featuresByLevel={featuresByLevel}
                viewingClassData={viewingClassData}
                viewingSubclass={viewingSubclass}
                viewingSubclassData={viewingSubclassData}
                selectedFeature={selectedFeature}
                detailCollapsed={detailCollapsed}
                onSelectFeature={onSelectFeature}
                onExpandDetails={onExpandDetails}
                onOpenSubclassPicker={onOpenSubclassPicker}
                configurations={configurations}
                separateConfigurationIds={separateConfigurationIds}
                hasUnavailableConfiguration={hasUnavailableSubclassConfiguration(
                  classChoiceRecoveries,
                  viewingClassData,
                  viewingSubclassData,
                )}
                classLevel={viewingClassLevel}
                selectedViewsByChoiceId={selectedClassChoiceViewsById}
                onConfigure={onOpenClassChoice}
                highlighted={
                  readinessFocus === classSubclassReadinessId(viewingClassKey) ||
                  configurations.some(
                    (choice) =>
                      !separateConfigurationIds.has(choice.id) &&
                      choice.id === focusedNormalizedChoiceId,
                  )
                }
              />
            )}

            {isSubclassLevel && weaponInscriptionControl}

            {isASILevel && (
              <BuildClassAsiSection
                level={lv}
                viewingClass={viewingClass}
                viewingClassSource={viewingClassSource}
                viewingSubclassData={viewingSubclassData}
                featuresByLevel={featuresByLevel}
                appliedAsiChoicesForClass={appliedAsiChoicesForClass}
                featForLevel={classAsiFeats.find((feat) => feat.classLevel === lv)}
                epicBoon={epicBoon}
                onEditEpicBoonOptions={onEditEpicBoonOptions}
                asiModeByLevel={asiModeByLevel}
                usedASI={usedASI}
                totalASIAcrossClasses={totalASIAcrossClasses}
                feats={feats}
                detailCollapsed={detailCollapsed}
                onExpandDetails={onExpandDetails}
                onSelectFeature={onSelectFeature}
                onOpenAsiPicker={onOpenAsiPicker}
                onOpenFeatPicker={onOpenFeatPicker}
                onSetAsiModeByLevel={onSetAsiModeByLevel}
                onClearFeatSelectionsForAsi={onClearFeatSelectionsForAsi}
                highlighted={readinessFocus === classAsiReadinessId(viewingClassKey, lv)}
              />
            )}

            {spellGain && (
              <BuildClassSpellSection
                complete={pendingSpellChoices === 0}
                level={lv}
                spellGain={spellGain}
                isCurrentLevel={lv === viewingClassLevel}
                chosenNames={spellSelectionsByLevel.get(lv) ?? []}
                hasEarnedChoice={savedSpellsAtGain.some(({ choice }) =>
                  isEarnedSpellChoice(choice.slot),
                )}
                unavailableCount={
                  (spellSelectionsByLevel.get(lv)?.length ?? 0) - activeSpellsAtGain.length
                }
                spellByReference={spellByReference}
                detailCollapsed={detailCollapsed}
                onOpenSpellPicker={onOpenSpellPicker}
                onSelectFeature={onSelectFeature}
                onExpandDetails={onExpandDetails}
                getOrdinalForm={getOrdinalForm}
              />
            )}

            {renderFeatureChoices(ordinaryFeatures)}

            {(unmatchedChoices.length > 0 || unmatchedDiagnostics.length > 0) &&
              renderChoices(unmatchedChoices, unmatchedDiagnostics)}
          </>
        ),
      },
    ]
  })
  const representedByLevel = new Map(
    optionGroups.map(({ level, representedFeatures }) => [level, representedFeatures]),
  )
  const ruleFeatures = [...featuresByLevel]
    .sort(([a], [b]) => a - b)
    .flatMap(([level, features]) =>
      features
        .filter(
          (feature) =>
            !feature.redundantSubclassGain && !representedByLevel.get(level)?.has(feature),
        )
        .map((feature) => ({ ...feature, level })),
    )
  if (equipmentBlocks.length || equipmentOptions.manualEntries.length)
    ruleFeatures.unshift({ ...describeClassEquipment(viewingClassData, equipmentBlocks), level: 1 })
  const selectedOptionLevel = optionGroups.some(
    ({ level }) => String(level) === requestedOptionLevel,
  )
    ? requestedOptionLevel
    : 'all'
  if (requestedOptionLevel !== selectedOptionLevel) setRequestedOptionLevel(selectedOptionLevel)
  const visibleOptionGroups =
    selectedOptionLevel === 'all'
      ? optionGroups
      : optionGroups.filter(({ level }) => String(level) === selectedOptionLevel)
  const focusIsOnAnOptionLevel = optionGroups.some(({ level }) => level === focusLevel)

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg">
      <AnchoredHint
        position={classProgressionHint.position}
        width={280}
        onDismiss={classProgressionHint.dismiss}
        dismissLabel={
          hasMultipleClasses ? 'Dismiss class switcher hint' : 'Dismiss multiclass hint'
        }
      >
        {hasMultipleClasses
          ? 'Use the class dropdown to switch between your classes.'
          : 'Select Multiclass to add a level in another class.'}
      </AnchoredHint>
      <ClassProgressionControls
        key={character.id}
        entry={viewingEntry}
        onSelectClass={onSelectClassTab}
        onOpenMulticlass={classProgressionHint.dismiss}
      >
        {({ levelControls, multiclassControl }) => (
          <>
            <WorkspacePaneHeader
              title="Current class"
              className={detailCollapsed ? 'pr-20' : undefined}
            >
              <div className="ml-auto flex min-w-0 items-center gap-1.5">
                {multiclassControl}
                {hasMultipleClasses ? (
                  <Select
                    value={viewingEntry ? classEntryKey(viewingEntry) : ''}
                    onValueChange={(value) => onSelectClassTab(value)}
                    onOpenChange={(open) => {
                      if (open) classProgressionHint.dismiss()
                    }}
                  >
                    <SelectTrigger
                      aria-label="Switch class"
                      data-class-switcher
                      size="sm"
                      className="w-28 min-w-0 shrink-0 overflow-hidden px-2 text-xs [&_[data-slot=select-value]]:min-w-0"
                      title={viewingClass || undefined}
                    >
                      <SelectValue>
                        <span className="min-w-0 truncate">{viewingClass || 'Select class'}</span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent align="end">
                      {classProgression.map((entry) => (
                        <SelectItem
                          key={classEntryKey(entry)}
                          value={classEntryKey(entry)}
                          className="text-xs"
                        >
                          {entry.name}
                          {classProgression.some(
                            (other) =>
                              other !== entry && normalized(other.name) === normalized(entry.name),
                          )
                            ? ` (${entry.source || 'Unknown source'})`
                            : ''}
                          {' · Level '}
                          {entry.levels}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
              </div>
            </WorkspacePaneHeader>

            {viewingClass && classProgression.length > 0 && (
              <section
                aria-label="Selected class"
                className="mx-4 flex min-w-0 shrink-0 flex-wrap items-center gap-3 border-b border-border py-3"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-x-2">
                  <h3 className="min-w-0 text-base font-semibold">
                    <button
                      type="button"
                      onClick={onShowClassDetails}
                      aria-description="Show class overview"
                      className="flex min-w-0 max-w-full cursor-pointer items-center gap-3 rounded-lg text-left transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
                        {classIcon ? (
                          <img src={classIcon} alt="" className="size-8" />
                        ) : (
                          <Sword className="size-8" weight="duotone" aria-hidden />
                        )}
                      </span>
                      <span className="min-w-0 break-words">{viewingClass}</span>
                    </button>
                  </h3>
                  {viewingClassSource && (
                    <span className="text-sm text-muted-foreground">{viewingClassSource}</span>
                  )}
                </div>
                {levelControls}
              </section>
            )}
          </>
        )}
      </ClassProgressionControls>

      <div className="flex min-h-0 flex-1 flex-col">
        <ScrollArea className="@container min-h-0 flex-1 overflow-hidden">
          {classProgression.length === 0 ? (
            <div
              ref={classPickerRef}
              className={cn(
                'flex h-40 flex-col items-center justify-center gap-3 rounded-lg text-muted-foreground',
                classPickerHighlighted && 'animate-route-focus',
              )}
            >
              <Sword className="h-8 w-8 opacity-30" weight="duotone" />
              <p className="text-sm">No class selected</p>
              <Button size="sm" onClick={onOpenClassPicker}>
                Choose a class
              </Button>
            </div>
          ) : ruleFeatures.length ? (
            <section aria-label="Class features" className="px-4 py-2">
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <h4 className="py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Class features
                </h4>
                {optionGroups.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="not-focus-visible:sr-only"
                    onClick={() => classOptionsFilter.current?.focus()}
                  >
                    Jump to Class Options
                  </Button>
                )}
              </div>
              <BuildClassPassiveFeatureList
                passiveFeatures={ruleFeatures}
                focusLevel={focusIsOnAnOptionLevel ? undefined : focusLevel}
                selectedFeature={selectedFeature}
                viewingSubclassData={viewingSubclassData}
                detailCollapsed={detailCollapsed}
                onSelectFeature={onSelectFeature}
                onExpandDetails={onExpandDetails}
              />
            </section>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No feature data available
            </p>
          )}
        </ScrollArea>
        <WorkspaceOriginOptions
          ref={classChoiceRef}
          className={classChoiceHighlighted ? 'animate-route-focus' : undefined}
          title="Class Options"
          origin="class"
          hasChoices={optionGroups.length > 0}
          layoutKey={JSON.stringify([
            viewingClass,
            viewingClassSource,
            viewingClassLevel,
            viewingEntry?.subclass,
            viewingEntry?.subclassSource,
          ])}
          contentKey={selectedOptionLevel}
          headerAction={
            <Select value={selectedOptionLevel} onValueChange={setRequestedOptionLevel}>
              <SelectTrigger
                ref={classOptionsFilter}
                aria-label="Filter class options by level"
                size="sm"
                className="w-28 shrink-0 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="all">All levels</SelectItem>
                {optionGroups.map(({ level }) => (
                  <SelectItem key={level} value={String(level)}>
                    Level {level}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        >
          {visibleOptionGroups.map(({ level, content }) => (
            <section
              key={level}
              aria-label={`Level ${level} options`}
              ref={level === focusLevel ? levelRef : undefined}
              className={cn(
                'pb-1',
                level === focusLevel && levelHighlighted && 'animate-route-focus',
              )}
            >
              <div className="flex flex-wrap items-center gap-2 border-b border-primary/25 py-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-primary">
                  Level {level}
                </h4>
              </div>
              {content}
            </section>
          ))}
        </WorkspaceOriginOptions>
      </div>
    </div>
  )
}
