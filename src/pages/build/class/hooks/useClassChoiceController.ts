import { useEffect, useMemo, useState } from 'react'
import { useClassProvenanceMutations } from '@/hooks/character/useClassProvenanceMutations'
import { useItemPropertyLookup, useItemTypeLookup } from '@/hooks/data/useGameData'
import { BLESSED_STRIKES_ID } from '@/lib/5etools/blessedStrikesSource'
import {
  getProgressiveChoiceGainCount,
  getProgressiveChoiceReviewLevel,
  getRequiredChoiceSelectionCount,
} from '@/lib/5etools/classChoiceNormalization'
import { getClassOrderById } from '@/lib/5etools/classOrderIdentity'
import {
  canonicalProficiencyName,
  getProficiencyOption,
} from '@/lib/5etools/classProficiencyIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import { ELEMENTAL_FURY_ID } from '@/lib/5etools/elementalFurySource'
import { decodeFavoredEnemyChoiceId } from '@/lib/5etools/favoredEnemyIdentity'
import { decodeFeatureOptionReference } from '@/lib/5etools/featureOptionIdentity'
import { decodeLegacySubclassChoice } from '@/lib/5etools/legacySubclassChoiceIdentity'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { getPsionicEntries } from '@/lib/5etools/psionicEntries'
import { decodePsionicChoiceId } from '@/lib/5etools/psionicIdentity'
import { getPsionicKey } from '@/lib/5etools/psionics'
import { isRevisedAffinityChoiceId } from '@/lib/5etools/revisedElementalAffinity'
import { buildSpokenLanguageSuggestions } from '@/lib/5etools/spokenLanguageSuggestions'
import { getSubclassFeatureConfigurationRule } from '@/lib/5etools/subclassFeatureConfiguration'
import {
  type InvocationCantripsByOwner,
  isRevisedInvocationPoolId,
} from '@/lib/5etools/warlockInvocationCantripSource'
import { isInvocationPool } from '@/lib/character/atWillInvocationRules'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import { getEffectiveClassChoiceSelections } from '@/lib/character/classChoiceActivity'
import { getFeatureOwnerKey, getInvocationCantripLabel } from '@/lib/character/classChoiceIdentity'
import {
  type ClassChoiceCatalogs,
  type ClassChoiceOptionView,
  getCharacterClassChoiceDiagnostics,
  getCharacterClassChoices,
  getClassChoiceOptionKey,
  isClassChoiceOptionEligible,
  isClassChoiceOptionEligibleInDraft,
  resolveClassChoiceOptions,
} from '@/lib/character/classChoiceOptions'
import { hasClassFeatSpellSetup } from '@/lib/character/classFeatChoices'
import {
  hasClassProficiencyRecovery,
  refreshClassProficiencyState,
} from '@/lib/character/classProficiencySelections'
import { applyClassChoiceSelectionCommand } from '@/lib/character/commands/classChoiceCommands'
import { getCompanionSelectionStates } from '@/lib/character/companionSelections'
import { getFeatInvocationKeys } from '@/lib/character/eldritchAdept'
import {
  hasFavoredEnemyRecovery,
  isFavoredEnemySetupComplete,
  scopeFavoredEnemyOptions,
} from '@/lib/character/favoredEnemySelections'
import {
  type FeatureOptionSelectionState,
  getFeatureOptionSelectionStates,
  hasProjectedBranchRecovery,
  hasRevisedHunterRecovery,
} from '@/lib/character/featureOptionSelections'
import {
  getAutomaticToolFallback,
  getHistoricalProficiencyRule,
  resolveAvailableHistoricalChoices,
} from '@/lib/character/historicalProficiencyChoices'
import {
  getMysticDisciplinesKnownBeforeAcquisition,
  getSavedDisciplineAllocationKey,
} from '@/lib/character/mysticDisciplineHistory'
import { getMysticDisciplineState } from '@/lib/character/mysticDisciplineReplacement'
import {
  hasNaturalExplorerRecovery,
  scopeNaturalExplorerOptions,
} from '@/lib/character/naturalExplorerSelections'
import { getOptionalClassPoolSelectionSection } from '@/lib/character/optionalClassAdoptionRules'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import { getOptionalPoolSelectionHandle } from '@/lib/character/optionalClassPoolSelections'
import { getOptionalFeatureFollowUp } from '@/lib/character/optionalFeatureChoices'
import { getSubclassConfigurations } from '@/lib/character/subclassConfigurations'
import { getInvocationOwnershipKey } from '@/lib/character/warlockInvocationChoices'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Class5e, Race5e, Subclass5e } from '@/types/5etools'
import type { Character, CharacterClassEntry, FavoredEnemySetup } from '@/types/character'
import type { NormalizedCharacterChoice } from '@/types/classRules'

interface ClassChoiceControllerParams {
  character: Character | null
  viewingClassData?: Class5e
  viewingClassEntry?: CharacterClassEntry
  viewingSubclassData?: Subclass5e
  viewingClassLevel: number
  knownWarlockCantrips?: InvocationCantripsByOwner
  includeClassFeatureVariants?: boolean
  catalogs: Omit<
    ClassChoiceCatalogs,
    'itemPropertyByAbbr' | 'itemTypeByAbbr' | 'weaponProficiencies'
  >
  configurationPaused?: boolean
  races?: readonly Race5e[]
  onFeatOptionsRequired?: (feat: ClassChoiceCatalogs['feats'][number], choiceId: string) => void
}

const EMPTY_WEAPON_PROFICIENCIES: readonly string[] = []

function getOptionalPoolSelectionHandleForChoice(
  id: string,
  character: Character | null | undefined,
) {
  const row = character?.classChoiceSelections?.find((selection) => selection.choiceId === id)
  return (row && getOptionalPoolSelectionHandle(row)) ?? ''
}

export function useClassChoiceController({
  character: savedCharacter,
  viewingClassData,
  viewingClassEntry,
  viewingSubclassData,
  viewingClassLevel,
  knownWarlockCantrips,
  includeClassFeatureVariants = false,
  catalogs,
  onFeatOptionsRequired,
  configurationPaused = false,
  races,
}: ClassChoiceControllerParams) {
  const editingStore = useCharacterEditingStore()
  const sourceData = useGameDataStore((state) => state.gameData)
  const character = useMemo(
    () =>
      savedCharacter &&
      refreshClassProficiencyState(savedCharacter, catalogs.classes ?? [], {
        ...catalogs,
        featExpertiseFeats: catalogs.feats,
      }),
    [savedCharacter, catalogs],
  )
  const { applyClassChoiceSelection, retainSavedFeatureOptions, setHistoricalProficiencySetup } =
    useClassProvenanceMutations()
  const activity = useMemo(
    () => character && createOptionalClassFeatureActivity(character, catalogs),
    [character, catalogs],
  )
  const itemTypeByAbbr = useItemTypeLookup()
  const itemPropertyByAbbr = useItemPropertyLookup()
  const weaponProficiencies = character?.proficiencies.weapons ?? EMPTY_WEAPON_PROFICIENCIES
  const ownerContext = (subclassName?: string, subclassSource?: string, actor = character) =>
    JSON.stringify([
      actor?.id,
      getFeatureOwnerKey(
        viewingClassEntry?.name ?? viewingClassData?.name ?? '',
        viewingClassEntry?.source ?? viewingClassData?.source,
        subclassName,
        subclassSource,
      ),
      viewingClassLevel,
      includeClassFeatureVariants,
      actor?.optionalClassFeatureAdoptions,
    ])
  const contextKey = ownerContext(
    viewingClassEntry?.subclass ?? viewingSubclassData?.name,
    viewingClassEntry?.subclassSource ?? viewingSubclassData?.source,
  )
  const [request, setRequest] = useState<{
    id: string
    contextKey: string
    savedHandle?: string
    progressionGainLevel?: number
  } | null>(null)
  const [queue, setQueue] = useState<{
    ids: string[]
    contextKey: string
    catalogs: typeof catalogs
    configurationHandles: ReadonlyMap<string, string>
  } | null>(null)
  const enemySuggestions = useMemo(
    () =>
      request?.id && decodeFavoredEnemyChoiceId(request.id)
        ? buildSpokenLanguageSuggestions(catalogs.creatures, races ?? [], catalogs.languages ?? [])
        : undefined,
    [request?.id, catalogs.creatures, races, catalogs.languages],
  )
  const choices = useMemo(
    () =>
      viewingClassData && activity && character
        ? resolveAvailableHistoricalChoices(
            character,
            getCharacterClassChoices(
              viewingClassData,
              viewingSubclassData,
              activity,
              catalogs,
            ).filter((choice) => choice.level <= viewingClassLevel),
          )
        : [],
    [
      activity,
      includeClassFeatureVariants,
      viewingClassData,
      viewingClassLevel,
      viewingSubclassData,
      catalogs,
      character,
    ],
  )
  const persistedSelectionByChoiceId = useMemo(() => {
    const selections = character
      ? getEffectiveClassChoiceSelections(
          character,
          viewingClassData ? [viewingClassData] : [],
          catalogs,
        )
      : []
    const masteryIds = new Set(
      choices.filter((choice) => choice.optionFilter?.requiresMastery).map((choice) => choice.id),
    )
    const seen = new Set<string>()
    const byId = new Map<string, (typeof selections)[number]>()
    for (const entry of selections) {
      if (entry.inactive) continue
      if (masteryIds.has(entry.choiceId) && seen.has(entry.choiceId)) {
        byId.delete(entry.choiceId)
        continue
      }
      seen.add(entry.choiceId)
      byId.set(entry.choiceId, entry)
    }
    return byId
  }, [character, viewingClassData, catalogs, choices])
  const resolvedCatalogs = useMemo<ClassChoiceCatalogs>(
    () => ({ ...catalogs, itemPropertyByAbbr, itemTypeByAbbr, weaponProficiencies }),
    [catalogs, itemPropertyByAbbr, itemTypeByAbbr, weaponProficiencies],
  )
  const companionStates = useMemo(
    () =>
      character
        ? getCompanionSelectionStates(
            character,
            resolvedCatalogs.classes ?? (viewingClassData ? [viewingClassData] : []),
            resolvedCatalogs,
          )
        : [],
    [character, viewingClassData, resolvedCatalogs],
  )
  const featureOptionStates = useMemo(
    () =>
      character
        ? [
            ...getFeatureOptionSelectionStates(
              character,
              viewingClassData ? [viewingClassData] : [],
              resolvedCatalogs,
              knownWarlockCantrips,
            ),
            ...companionStates.filter((state) => state.recovery && !state.choice),
          ]
        : [],
    [character, viewingClassData, resolvedCatalogs, companionStates, knownWarlockCantrips],
  )
  const recoveries = useMemo(() => {
    const viewed = viewingClassEntry ?? viewingClassData
    return featureOptionStates.filter((state) => {
      if (!state.recovery) return false
      if (
        state.storm ||
        state.literalGroup ||
        state.proficiency ||
        state.optionalPool ||
        state.psionic ||
        state.legacySubclass ||
        state.companion ||
        state.classOrder ||
        state.projectedBranch ||
        state.revisedInvocations ||
        isRevisedAffinityChoiceId(state.selection.choiceId)
      )
        return (
          !!state.owner &&
          !!viewed &&
          getFeatureOwnerKey(state.selection.className, state.selection.classSource) ===
            getFeatureOwnerKey(viewed.name, viewed.source)
        )
      return !!state.classData && (!state.selection.subclassName || !!state.subclass)
    })
  }, [featureOptionStates, viewingClassEntry, viewingClassData])
  const visibleChoices = useMemo(
    () =>
      choices.filter(
        (choice) => !recoveries.some((state) => state.selection.choiceId === choice.id),
      ),
    [choices, recoveries],
  )
  const featInvocations = useMemo(
    () =>
      character && choices.some(isInvocationPool)
        ? getFeatInvocationKeys(character, {
            ...catalogs,
            featExpertiseFeats: catalogs.feats,
          })
        : undefined,
    [character, choices, catalogs],
  )
  const optionViewsByChoiceId = useMemo(
    () =>
      new Map(
        choices.map((choice) => {
          const selected = persistedSelectionByChoiceId.get(choice.id)?.selected ?? []
          const state = featureOptionStates.find((entry) => entry.selection.choiceId === choice.id)
          const baseViews =
            state?.options ??
            scopeFavoredEnemyOptions(
              choice,
              scopeNaturalExplorerOptions(
                choice,
                resolveClassChoiceOptions(
                  choice,
                  resolvedCatalogs,
                  selected,
                  viewingClassLevel,
                  character ?? undefined,
                  knownWarlockCantrips,
                ),
                character?.classChoiceSelections ?? [],
              ),
              character?.classChoiceSelections ?? [],
            )
          const views =
            featInvocations?.size && isInvocationPool(choice)
              ? baseViews.map((view) =>
                  featInvocations.has(getInvocationOwnershipKey(view.reference))
                    ? {
                        ...view,
                        availability: 'retained' as const,
                        unavailableReason: 'Already learned through a feat.',
                      }
                    : view,
                )
              : baseViews
          return [
            choice.id,
            state
              ? views.map((view) => {
                  const index = state.selection.selected.findIndex(
                    (row) =>
                      getClassChoiceOptionKey(row) === getClassChoiceOptionKey(view.reference),
                  )
                  if (state.enemy)
                    return {
                      ...view,
                      setupComplete: isFavoredEnemySetupComplete(state),
                      entries:
                        index < 0 ? view.entries : (state.details[index]?.entries ?? view.entries),
                    }
                  return index < 0
                    ? view
                    : { ...view, entries: state.details[index]?.entries ?? view.entries }
                })
              : views,
          ]
        }),
      ),
    [
      choices,
      persistedSelectionByChoiceId,
      resolvedCatalogs,
      viewingClassLevel,
      featureOptionStates,
      character,
      knownWarlockCantrips,
      featInvocations,
    ],
  )
  const selectionByChoiceId = persistedSelectionByChoiceId
  const mysticSlots = useMemo(
    () =>
      character?.mysticDisciplineReplacements?.length
        ? getMysticDisciplineState(character, resolvedCatalogs).slots
        : [],
    [character, resolvedCatalogs],
  )
  const selectedViewsByChoiceId = useMemo(
    () =>
      new Map(
        choices.map((choice) => {
          const slots = mysticSlots.filter((slot) => slot.selection.choiceId === choice.id)
          if (slots.length)
            return [
              choice.id,
              slots.map(
                ({ current, printing }): ClassChoiceOptionView => ({
                  reference: current,
                  availability: printing ? 'eligible' : 'retained',
                  entries: printing ? getPsionicEntries(printing) : [],
                }),
              ),
            ]
          const selectedKeys = new Set(
            (selectionByChoiceId.get(choice.id)?.selected ?? []).map(getClassChoiceOptionKey),
          )
          const selected = (optionViewsByChoiceId.get(choice.id) ?? []).filter((option) =>
            selectedKeys.has(getClassChoiceOptionKey(option.reference)),
          )
          const companionMissing =
            choice.kind === 'creature' &&
            !companionStates.some(
              (state) => state.selection.choiceId === choice.id && state.creature,
            )
          return [
            choice.id,
            companionMissing
              ? selected.map((option) => ({
                  ...option,
                  availability: 'retained' as const,
                  entries: [],
                }))
              : selected,
          ]
        }),
      ),
    [choices, optionViewsByChoiceId, selectionByChoiceId, companionStates, mysticSlots],
  )
  const configurations = useMemo(
    () => getSubclassConfigurations(visibleChoices, viewingClassData, viewingSubclassData),
    [visibleChoices, viewingClassData, viewingSubclassData],
  )
  const queuedChoice =
    queue?.contextKey === contextKey && queue.catalogs === catalogs
      ? queue.ids
          .map((id) => configurations.find((choice) => choice.id === id))
          .find(
            (choice) =>
              choice &&
              (!queue.configurationHandles.has(choice.id) ||
                queue.configurationHandles.get(choice.id) ===
                  getOptionalPoolSelectionHandleForChoice(choice.id, character)) &&
              (selectedViewsByChoiceId.get(choice.id) ?? []).filter(isClassChoiceOptionEligible)
                .length < getRequiredChoiceSelectionCount(choice, viewingClassLevel),
          )
      : undefined
  useEffect(() => {
    if (queue && !queuedChoice) setQueue(null)
    if (request && request.contextKey !== contextKey) setRequest(null)
    if (request?.savedHandle !== undefined) {
      const latest = (
        isRevisedInvocationPoolId(request.id) || request.progressionGainLevel !== undefined
          ? savedCharacter
          : character
      )?.classChoiceSelections?.find((row) => row.choiceId === request.id)
      if ((latest ? getOptionalPoolSelectionHandle(latest) : '') !== request.savedHandle)
        setRequest(null)
    }
    if (
      request &&
      !choices.some((choice) => choice.id === request.id) &&
      !recoveries.some((state) => state.selection.choiceId === request.id)
    )
      setRequest(null)
  }, [queue, queuedChoice, request, contextKey, choices, recoveries, character, savedCharacter])
  const activeId =
    request?.contextKey === contextKey
      ? request.id
      : configurationPaused
        ? undefined
        : queuedChoice?.id
  const activeSaved = featureOptionStates.find((state) => state.selection.choiceId === activeId)
  const resolvedActiveChoice = choices.find((choice) => choice.id === activeId)
  const activeRemovalOnly =
    (activeSaved?.recovery &&
      !((activeSaved.enemy || activeSaved.revisedInvocations) && activeSaved.choice)) ??
    false
  const activeDisplayChoice =
    activeRemovalOnly && activeSaved
      ? {
          id: activeSaved.selection.choiceId,
          label: activeSaved.selection.label,
          kind: activeSaved.selection.kind,
          optionFilter: undefined,
        }
      : resolvedActiveChoice
  const activeGainLevel =
    request?.contextKey === contextKey ? request.progressionGainLevel : undefined
  const savedOptions = activeId ? (selectionByChoiceId.get(activeId)?.selected ?? []) : []
  const savedOptionsInGain =
    activeGainLevel === undefined || !resolvedActiveChoice
      ? savedOptions
      : savedOptions.filter(
          (option) =>
            getProgressiveChoiceReviewLevel(
              resolvedActiveChoice,
              option.slotLevel,
              viewingClassLevel,
            ) === activeGainLevel,
        )
  // The picker edits the current view of an earned allocation. Keep its original
  // identity when writing a retained slot back through the class-choice command.
  const replayedSlots = mysticSlots.filter(
    (slot) => !activeRemovalOnly && slot.replaced && slot.selection.choiceId === activeId,
  )
  const replacedSlotsInGain = replayedSlots.filter((slot) =>
    savedOptionsInGain.includes(slot.original),
  )
  const replacementsInGain = new Map(
    replacedSlotsInGain.map((slot) => [getClassChoiceOptionKey(slot.current), slot]),
  )
  const historicalOptionKeys = new Set(
    replacedSlotsInGain.map((slot) => getClassChoiceOptionKey(slot.original)),
  )
  const optionsInGain = savedOptionsInGain.map(
    (option) => replacedSlotsInGain.find((slot) => slot.original === option)?.current ?? option,
  )
  const gainKeys = new Set(optionsInGain.map(getClassChoiceOptionKey))
  const knownDisciplinesAtGain =
    character?.mysticDisciplineReplacements?.length &&
    activeGainLevel !== undefined &&
    resolvedActiveChoice &&
    decodePsionicChoiceId(resolvedActiveChoice.id)?.pool === 'discipline'
      ? getMysticDisciplinesKnownBeforeAcquisition(character, activeGainLevel)
      : undefined
  const otherGainKeys = new Set(
    savedOptions
      .filter((option) => !savedOptionsInGain.includes(option))
      .map(getClassChoiceOptionKey),
  )
  const unplacedKeys = new Set(
    activeGainLevel === undefined
      ? []
      : optionsInGain
          .filter((option) => option.slotLevel !== activeGainLevel)
          .map(getClassChoiceOptionKey),
  )
  const activeSavedOptions = optionsInGain
  const recoveryKey =
    activeSaved?.psionic && character?.mysticDisciplineReplacements?.length
      ? getSavedDisciplineAllocationKey
      : getClassChoiceOptionKey
  const savedOptionViews: ClassChoiceOptionView[] =
    activeRemovalOnly && activeSaved
      ? activeSaved.selection.selected.map((saved, index) => {
          const reference =
            mysticSlots.find(
              (slot) => slot.selection === activeSaved.selection && slot.original === saved,
            )?.current ?? saved
          return {
            reference,
            selectionKey: recoveryKey(saved),
            availability: 'retained' as const,
            displayLabel:
              activeSaved.psionic && activeSaved.details[index]
                ? [reference.name, reference.source].filter(Boolean).join(' · ')
                : getInvocationCantripLabel(reference),
            entries: activeSaved.details[index]?.entries ?? [],
          }
        })
      : resolvedActiveChoice
        ? (optionViewsByChoiceId.get(resolvedActiveChoice.id) ?? [])
        : []
  const allActiveOptionViews = [
    ...savedOptionViews.flatMap((view) => {
      const key = getClassChoiceOptionKey(view.reference)
      if (replacementsInGain.has(key)) return []
      return historicalOptionKeys.has(key)
        ? [
            {
              ...view,
              availability: 'retained' as const,
              unavailableReason: 'This discipline was replaced in this slot.',
            },
          ]
        : [view]
    }),
    ...[...replacementsInGain.values()].map(
      ({ current, printing }): ClassChoiceOptionView => ({
        reference: current,
        availability: printing ? 'eligible' : 'retained',
        entries: printing ? getPsionicEntries(printing) : [],
        searchText: printing ? `${printing.name} ${printing.order ?? ''}` : current.name,
        presentation: {
          kind: 'feature',
          featureTypeLabels: [`${printing?.order ?? 'Unknown order'} discipline`],
        },
      }),
    ),
  ]
  const filteredOptionViews =
    otherGainKeys.size || unplacedKeys.size || activeGainLevel !== undefined
      ? allActiveOptionViews
          .filter((view) =>
            knownDisciplinesAtGain
              ? gainKeys.has(getClassChoiceOptionKey(view.reference)) ||
                !knownDisciplinesAtGain.has(
                  getPsionicKey(view.reference.name, view.reference.source ?? ''),
                )
              : !otherGainKeys.has(getClassChoiceOptionKey(view.reference)),
          )
          .map((view) =>
            unplacedKeys.has(getClassChoiceOptionKey(view.reference))
              ? {
                  ...view,
                  availability: 'retained' as const,
                  unavailableReason:
                    'Saved without a current earned slot. Remove it to make a new pick.',
                }
              : activeGainLevel !== undefined && (view.minimumClassLevel ?? 1) > activeGainLevel
                ? {
                    ...view,
                    availability: 'retained' as const,
                    unavailableReason:
                      'Requires class level ' + view.minimumClassLevel + ' when learned.',
                  }
                : view,
          )
      : allActiveOptionViews
  const activeOptionViews: ClassChoiceOptionView[] = filteredOptionViews.map((view) => {
    const { name, source, entityType } = view.reference
    if (!character || activeRemovalOnly || entityType !== 'optionalFeature' || !source) return view
    const followUp = getOptionalFeatureFollowUp(
      character,
      `${name}|${source}`,
      resolvedCatalogs,
      'maneuver',
    )
    if (followUp?.kind !== 'maneuver') return view
    const saved = activeSavedOptions.find(
      (row) => getClassChoiceOptionKey(row) === getClassChoiceOptionKey(view.reference),
    )
    return {
      ...view,
      followUp,
      reference: { ...view.reference, optionalFeatureFollowUp: saved?.optionalFeatureFollowUp },
    }
  })
  const activeOptionKeys = new Set(
    activeOptionViews.map(
      (option) => option.selectionKey ?? getClassChoiceOptionKey(option.reference),
    ),
  )
  const activeInitialSelectedIds = activeDisplayChoice
    ? (activeRemovalOnly && activeSaved ? activeSaved.selection.selected : activeSavedOptions)
        .map(activeRemovalOnly ? recoveryKey : getClassChoiceOptionKey)
        .filter((key) => activeOptionKeys.has(key))
    : []
  const activeRequiredCount =
    !activeRemovalOnly && resolvedActiveChoice
      ? activeGainLevel === undefined
        ? getRequiredChoiceSelectionCount(resolvedActiveChoice, viewingClassLevel)
        : (getProgressiveChoiceGainCount(resolvedActiveChoice, activeGainLevel) ?? 0)
      : 0
  const previousKeys = new Set(activeSavedOptions.map(getClassChoiceOptionKey))
  const getConfirmedSelections = (selected: ClassChoiceOptionView[]) => {
    if (isRevisedInvocationPoolId(resolvedActiveChoice?.id)) return selected
    const eligible = selected.filter(isClassChoiceOptionEligible)
    const retained = selected.filter((option) => !isClassChoiceOptionEligible(option))
    return [...eligible, ...retained.slice(0, Math.max(0, activeRequiredCount - eligible.length))]
  }
  const getPersistedSelections = (selected: ClassChoiceOptionView[]) =>
    selected.map(
      ({ reference }) =>
        replacementsInGain.get(getClassChoiceOptionKey(reference))?.original ?? reference,
    )
  const psionicPool = activeId && decodePsionicChoiceId(activeId)?.pool
  const getDraftError =
    !activeRemovalOnly &&
    savedCharacter?.mysticDisciplineReplacements?.length &&
    resolvedActiveChoice &&
    (psionicPool === 'discipline' || psionicPool === 'bonus-discipline')
      ? (selected: ClassChoiceOptionView[]) => {
          const confirmed = getConfirmedSelections(selected)
          if (
            previousKeys.size === confirmed.length &&
            confirmed.every((view) => previousKeys.has(getClassChoiceOptionKey(view.reference)))
          )
            return undefined
          try {
            applyClassChoiceSelectionCommand(
              savedCharacter,
              resolvedActiveChoice,
              getPersistedSelections(confirmed),
              {
                classes: resolvedCatalogs.classes ?? (viewingClassData ? [viewingClassData] : []),
                catalogs: resolvedCatalogs,
              },
              undefined,
              request?.savedHandle,
              activeGainLevel,
            )
          } catch (error) {
            return error instanceof RangeError ? error.message : 'Review the discipline choices.'
          }
        }
      : undefined
  const close = () => {
    setRequest(null)
    setQueue(null)
  }
  const confirm = (selected: ClassChoiceOptionView[]) => {
    if (!character || !activeDisplayChoice) return
    if (activeRemovalOnly && activeSaved) {
      const keys = selected.map(
        (option) => option.selectionKey ?? getClassChoiceOptionKey(option.reference),
      )
      const previous = new Set(activeSaved.selection.selected.map(recoveryKey))
      if (keys.some((key) => !previous.has(key))) {
        toast.error('Source rules changed. Review the saved choices before confirming.')
        return
      }
      try {
        retainSavedFeatureOptions(
          activeSaved.selection.choiceId,
          keys,
          activeSaved.optionalPool ||
            activeSaved.psionic ||
            activeSaved.legacySubclass ||
            activeSaved.companion ||
            activeSaved.classOrder ||
            activeSaved.projectedBranch ||
            activeSaved.revisedInvocations ||
            isRevisedAffinityChoiceId(activeSaved.selection.choiceId) ||
            getSubclassFeatureConfigurationRule(activeSaved.selection.choiceId)
            ? request?.savedHandle
            : undefined,
        )
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : 'The saved choice changed. Review it before confirming.',
          { history: { title: 'The saved choice changed. Review it before confirming.' } },
        )
        return
      }
      close()
      return
    }
    const current = resolvedActiveChoice
    if (!current) return
    {
      const currentViews = new Map(
        activeOptionViews.map((view) => [getClassChoiceOptionKey(view.reference), view]),
      )
      const previous = new Set(activeSavedOptions.map(getClassChoiceOptionKey))
      const draft = new Set(selected.map((view) => getClassChoiceOptionKey(view.reference)))
      if (
        selected.some((view) => {
          const key = getClassChoiceOptionKey(view.reference)
          const live = currentViews.get(key)
          return !live || (!isClassChoiceOptionEligibleInDraft(live, draft) && !previous.has(key))
        })
      ) {
        toast.error('Source rules changed. Review the available choices before confirming.')
        return
      }
      selected = selected.flatMap((view) => {
        const live = currentViews.get(getClassChoiceOptionKey(view.reference))
        return live
          ? [
              {
                ...live,
                reference: live.followUp
                  ? {
                      ...live.reference,
                      optionalFeatureFollowUp: view.reference.optionalFeatureFollowUp,
                    }
                  : live.reference,
              },
            ]
          : []
      })
    }
    const confirmedSelections = getConfirmedSelections(selected)
    try {
      const unchanged =
        previousKeys.size === confirmedSelections.length &&
        (activeGainLevel === undefined ||
          activeSavedOptions.length === confirmedSelections.length) &&
        (current.kind !== 'creature' ||
          !previousKeys.size ||
          companionStates.some((state) => state.selection.choiceId === current.id)) &&
        confirmedSelections.every(({ reference }) => {
          const key = getClassChoiceOptionKey(reference)
          const prior = activeSavedOptions.find((row) => getClassChoiceOptionKey(row) === key)
          return (
            previousKeys.has(key) &&
            JSON.stringify(prior?.optionalFeatureFollowUp) ===
              JSON.stringify(reference.optionalFeatureFollowUp)
          )
        })
      if (!unchanged) {
        applyClassChoiceSelection(
          current,
          getPersistedSelections(confirmedSelections),
          undefined,
          activeGainLevel !== undefined ||
            current.id === BLESSED_STRIKES_ID ||
            isRevisedInvocationPoolId(current.id) ||
            current.id === ELEMENTAL_FURY_ID ||
            isRevisedAffinityChoiceId(current.id) ||
            getClassOrderById(current.id)
            ? request?.savedHandle
            : getSubclassFeatureConfigurationRule(current.id)
              ? (request?.savedHandle ?? queue?.configurationHandles.get(current.id))
              : decodeLegacySubclassChoice(current.id)
                ? (request?.savedHandle ??
                  (activeSaved ? getOptionalPoolSelectionHandle(activeSaved.selection) : ''))
                : undefined,
          activeGainLevel,
        )
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'This choice could not be verified. Review the current source rules.',
        {
          history: { title: 'This choice could not be verified. Review the current source rules.' },
        },
      )
      return
    }
    if (current.kind === 'feat' && onFeatOptionsRequired) {
      const newlyAdded = confirmedSelections.find(
        (option) => !previousKeys.has(getClassChoiceOptionKey(option.reference)),
      )
      const feat = newlyAdded
        ? catalogs.feats.find(
            (entry) =>
              entry.name === newlyAdded.reference.name &&
              (!newlyAdded.reference.source || entry.source === newlyAdded.reference.source),
          )
        : undefined
      if (
        feat &&
        hasFeatOptions(feat) &&
        !hasClassFeatSpellSetup(
          editingStore.getState().activeCharacter,
          current.id,
          feat.name,
          feat.source,
        )
      )
        onFeatOptionsRequired(feat, current.id)
    }
    setRequest(null)
    setQueue((pending) =>
      pending ? { ...pending, ids: pending.ids.filter((id) => id !== current.id) } : null,
    )
  }

  return {
    choices: visibleChoices,
    configurations,
    configureSubclass: (subclass: Subclass5e) => {
      if (!viewingClassData || !character) return
      const latest = editingStore.getState().activeCharacter
      if (
        !hasCurrentCharacterSourceContext(
          latest,
          savedCharacter,
          useGameDataStore.getState().gameData,
          sourceData,
        ) ||
        !latest
      )
        return
      const owner = findClassReference(viewingClassData, latest.classProgression)
      if (
        !owner ||
        owner.levels !== viewingClassLevel ||
        owner.subclass !== subclass.name ||
        owner.subclassSource !== subclass.source
      )
        return
      const candidates = getSubclassConfigurations(
        getCharacterClassChoices(
          viewingClassData,
          subclass,
          createOptionalClassFeatureActivity(latest, catalogs),
          catalogs,
        ),
        viewingClassData,
        subclass,
      ).filter((choice) => choice.level <= viewingClassLevel)
      setRequest(null)
      setQueue({
        ids: candidates.map((choice) => choice.id),
        contextKey: ownerContext(subclass.name, subclass.source, latest),
        catalogs,
        configurationHandles: new Map(
          candidates
            .filter((choice) => getSubclassFeatureConfigurationRule(choice.id))
            .map((choice) => [
              choice.id,
              getOptionalPoolSelectionHandleForChoice(choice.id, latest),
            ]),
        ),
      })
    },
    recoveries,
    diagnostics:
      viewingClassData && activity
        ? getCharacterClassChoiceDiagnostics(
            viewingClassData,
            viewingSubclassData,
            activity,
            catalogs,
          ).filter(
            (diagnostic) =>
              (diagnostic.level === undefined || diagnostic.level <= viewingClassLevel) &&
              !hasFavoredEnemyRecovery(diagnostic, featureOptionStates) &&
              !hasNaturalExplorerRecovery(diagnostic, featureOptionStates) &&
              !hasClassProficiencyRecovery(diagnostic, featureOptionStates) &&
              !hasRevisedHunterRecovery(diagnostic, featureOptionStates) &&
              !hasProjectedBranchRecovery(diagnostic, featureOptionStates),
          )
        : [],
    selectionByChoiceId,
    optionViewsByChoiceId,
    selectedViewsByChoiceId,
    removeOption: (choice: NormalizedCharacterChoice, optionKey: string, gain?: number) => {
      const saved = savedCharacter?.classChoiceSelections?.find((row) => row.choiceId === choice.id)
      if (!saved) return
      const selections =
        gain === undefined
          ? saved.selected
          : saved.selected.filter(
              (option) =>
                getProgressiveChoiceReviewLevel(choice, option.slotLevel, viewingClassLevel) ===
                gain,
            )
      const remaining = selections.filter((option) => getClassChoiceOptionKey(option) !== optionKey)
      if (selections.length - remaining.length !== 1) return
      const expected = getOptionalPoolSelectionHandle(saved)
      try {
        const latest = editingStore.getState().activeCharacter
        if (getOptionalPoolSelectionHandleForChoice(choice.id, latest) !== expected)
          throw new RangeError('The saved choice changed. Review it before confirming.')
        applyClassChoiceSelection(choice, remaining, undefined, expected, gain)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not remove this choice.', {
          history: { title: 'Could not remove this choice.' },
        })
      }
    },
    activeChoice: activeDisplayChoice,
    activeGainLevel,
    activeRemovalOnly,
    activeOptionViews,
    activeInitialSelectedIds,
    activeRequiredCount,
    getDraftError,
    enemySetup:
      activeDisplayChoice?.id && decodeFavoredEnemyChoiceId(activeDisplayChoice.id)
        ? {
            selection: activeSaved?.selection,
            removalOnly: activeRemovalOnly,
            suggestions: enemySuggestions,
            knownLanguages: character?.proficiencies.languages,
            types: activeOptionViews.filter(
              (v) =>
                v.availability === 'eligible' &&
                v.reference.entityType === 'featureOption' &&
                (() => {
                  const t = decodeFeatureOptionReference(v.reference)
                  return t?.format === 'source-group' && t.group === 'enemy-type'
                })(),
            ),
            languages: [
              ...new Map(
                (catalogs.languages ?? []).flatMap((l) => {
                  const name = canonicalProficiencyName(l.name)
                  return name ? [[name, getProficiencyOption('languages', name)] as const] : []
                }),
              ).values(),
            ].sort((a, b) => a.name.localeCompare(b.name)),
            onConfirm: (selected: ClassChoiceOptionView[], setup: FavoredEnemySetup) => {
              if (!resolvedActiveChoice) return
              try {
                applyClassChoiceSelection(
                  resolvedActiveChoice,
                  selected.map((v) => v.reference),
                  setup,
                  request?.savedHandle,
                )
                close()
              } catch (e) {
                toast.error(e instanceof Error ? e.message : 'Review this enemy setup.', {
                  history: { title: 'Review this enemy setup.' },
                })
              }
            },
            onClear: () => {
              if (!activeSaved) {
                close()
                return
              }
              try {
                retainSavedFeatureOptions(activeSaved.selection.choiceId, [], request?.savedHandle)
                close()
              } catch (e) {
                toast.error(e instanceof Error ? e.message : 'Could not clear this setup.', {
                  history: { title: 'Could not clear this setup.' },
                })
              }
            },
          }
        : undefined,
    historicalSetup:
      activeDisplayChoice?.id &&
      !activeRemovalOnly &&
      !getAutomaticToolFallback(activeDisplayChoice.id) &&
      getHistoricalProficiencyRule(activeDisplayChoice.id)
        ? {
            name: getHistoricalProficiencyRule(activeDisplayChoice.id)!.proficiencyAtGain!,
            alreadyProficient: selectionByChoiceId.get(activeDisplayChoice.id)?.proficiencyAtGain
              ?.alreadyProficient,
            onConfirm: (alreadyProficient: boolean) => {
              if (!resolvedActiveChoice) return
              try {
                setHistoricalProficiencySetup(
                  resolvedActiveChoice,
                  alreadyProficient,
                  request?.savedHandle,
                )
                if (alreadyProficient) {
                  const savedHandle = getOptionalPoolSelectionHandleForChoice(
                    resolvedActiveChoice.id,
                    editingStore.getState().activeCharacter,
                  )
                  setRequest((opening) =>
                    opening?.id === resolvedActiveChoice.id && opening.contextKey === contextKey
                      ? { ...opening, savedHandle }
                      : opening,
                  )
                } else close()
              } catch (error) {
                toast.error(
                  error instanceof Error ? error.message : 'This setup could not be verified.',
                  { history: { title: 'This setup could not be verified.' } },
                )
              }
            },
          }
        : undefined,
    open: (choice: NormalizedCharacterChoice, progressionGainLevel?: number) => {
      setQueue(null)
      const saved = (
        isRevisedInvocationPoolId(choice.id) || progressionGainLevel !== undefined
          ? savedCharacter
          : character
      )?.classChoiceSelections?.find((row) => row.choiceId === choice.id)
      setRequest((previous) =>
        previous?.id === choice.id &&
        previous.contextKey === contextKey &&
        previous.progressionGainLevel === progressionGainLevel
          ? previous
          : {
              id: choice.id,
              contextKey,
              progressionGainLevel,
              savedHandle:
                progressionGainLevel !== undefined ||
                (saved && getOptionalClassPoolSelectionSection(saved))
                  ? saved
                    ? getOptionalPoolSelectionHandle(saved)
                    : ''
                  : choice.kind === 'creature' ||
                      isRevisedInvocationPoolId(choice.id) ||
                      choice.id === BLESSED_STRIKES_ID ||
                      choice.id === ELEMENTAL_FURY_ID ||
                      isRevisedAffinityChoiceId(choice.id) ||
                      getClassOrderById(choice.id) ||
                      getSubclassFeatureConfigurationRule(choice.id) ||
                      getHistoricalProficiencyRule(choice.id) ||
                      decodeFavoredEnemyChoiceId(choice.id) ||
                      decodeLegacySubclassChoice(choice.id)
                    ? saved
                      ? getOptionalPoolSelectionHandle(saved)
                      : ''
                    : undefined,
            },
      )
    },
    openRecovery: (state: FeatureOptionSelectionState) => {
      setQueue(null)
      setRequest((previous) =>
        previous?.id === state.selection.choiceId && previous.contextKey === contextKey
          ? previous
          : {
              id: state.selection.choiceId,
              contextKey,
              savedHandle:
                state.optionalPool ||
                state.enemy ||
                state.psionic ||
                state.legacySubclass ||
                state.companion ||
                state.classOrder ||
                state.projectedBranch ||
                state.revisedInvocations ||
                isRevisedAffinityChoiceId(state.selection.choiceId) ||
                getSubclassFeatureConfigurationRule(state.selection.choiceId)
                  ? getOptionalPoolSelectionHandle(state.selection)
                  : undefined,
            },
      )
    },
    close,
    confirm,
  }
}
