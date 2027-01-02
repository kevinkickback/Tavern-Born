import {
  ArrowsOutCardinal,
  Eye,
  Lightning,
  PersonSimple,
  Sparkle,
  Star,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AbilityBonusAlternatives } from '@/components/character/AbilityBonusAlternatives'
import { RacialAbilityBonusPanel } from '@/components/character/AbilityBonusPanels'
import {
  type ChoiceDetails,
  ChoiceDetailsContent,
  ChoiceDetailsContext,
} from '@/components/character/ChoiceDetails'
import { CreatorChoicePill, RaceChoiceRow } from '@/components/character/RaceChoiceRow'
import { RaceSizeOption, SubraceOption } from '@/components/character/RaceIdentityOptions'
import { CreatorChoices } from '@/components/character/wizard/CreatorChoices'
import { getCreatorChoiceGroups } from '@/components/character/wizard/creatorChoiceGroups'
import { sortCreatorOptions } from '@/components/character/wizard/sortCreatorOptions'
import { GameContent } from '@/components/editor/GameContent'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { FeatSelectionModal } from '@/components/modals/FeatSelectionModal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  AnchoredHint,
  WorkspaceBody,
  WorkspaceDetailContent,
  WorkspacePage,
  WorkspacePaneHeader,
  WorkspacePaneSearch,
} from '@/components/workspace'
import { useKeepSelectionInView } from '@/components/workspace/useKeepSelectionInView'
import { WorkspaceOriginOptions } from '@/components/workspace/WorkspaceOriginOptions'
import {
  getWorkspaceSourceCode,
  useWorkspaceSourceFilter,
  WorkspaceSourceFilter,
} from '@/components/workspace/WorkspaceSourceFilter'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { useProvenanceLedger } from '@/hooks/character/useProvenanceLedger'
import { useRaceProvenanceMutations } from '@/hooks/character/useRaceProvenanceMutations'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useRetainedToolProficiencyPools } from '@/hooks/data/useGameData'
import { useOneTimeHint } from '@/hooks/ui/useOneTimeHint'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { featCategoryToFull } from '@/lib/5etools/classData'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { getAsiDisplay } from '@/lib/calculations/abilityScoreDisplay'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { getRaceAbilityDistributions } from '@/lib/calculations/originAbilityChoices'
import { normalizeRaceSelectionForOriginSystem } from '@/lib/calculations/originSystem'
import { buildPrerequisiteSnapshot } from '@/lib/calculations/prerequisites'
import { getSubraceDisplayName } from '@/lib/calculations/raceDisplay'
import {
  getAvailableSubraces,
  getDamageTraitDisplay,
  getDarkvisionDisplay,
  getLanguageDisplay,
  getRaceSizeOptions,
  getRaceTraits,
  getSpeedDisplay,
  mergeRaceWithSubrace,
  RACE_SIZE_LABELS,
  requiresDraconicAncestry,
} from '@/lib/calculations/raceUtils'
import { getFeatChoiceSelectedRefs } from '@/lib/character/commands/featCommandSupport'
import { matchesGameDataEntry } from '@/lib/characterUtils'
import {
  findFocusedProvenanceChoice,
  getReadinessFocus,
  isRaceAbilityChoiceReadinessFocus,
  racialCastingAbilityReadinessId,
} from '@/lib/navigation/readinessFocus'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { isSelectedRaceOwner } from '@/lib/provenance/raceOwnership'
import { isRevisedHumanFeatAddress } from '@/lib/provenance/revisedHumanFeatIdentity'
import { cn } from '@/lib/utils'
import { NoCharCard } from '@/pages/_shared'
import { BuildDetailHeader } from '@/pages/build/BuildDetailHeader'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Feat5e, Race5e, Spell5e } from '@/types/5etools'
import type { FeatOptionSelections } from '@/types/character'

type FeatOptionsTarget = Feat5e & { provenanceChoiceId: string }

export function BuildRacePage() {
  const [searchParams] = useSearchParams()
  const character = useCharacterStore((s) => s.activeCharacter)
  const calculationContext = useCharacterCalculationContext(character)
  const rules = useFilteredGameData()
  const retainedToolPools = useRetainedToolProficiencyPools()
  const { races, feats, spells, sources } = rules
  const { applyRaceSelection, applySubraceChange, applyRaceAsiChoices, applyRaceAsiDistribution } =
    useRaceProvenanceMutations()
  const { resolveFeatChoiceSelection, removeFeatChoiceSelection, editFeatWithOptions } =
    useFeatProvenanceMutations()
  const { ledger } = useProvenanceLedger()
  const [raceSearch, setRaceSearch] = useState('')
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [detailCollapsed, setDetailCollapsed] = useState(false)
  const [choicePreview, setChoicePreview] = useState<{ owner: string; details: ChoiceDetails }>()
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [activeFeatChoiceId, setActiveFeatChoiceId] = useState<string | null>(null)
  const [optionsPendingFeat, setOptionsPendingFeat] = useState<{
    target: FeatOptionsTarget
    options?: FeatOptionSelections
  } | null>(null)
  const selectedRaceRef = useRef<HTMLDivElement | null>(null)

  const raceCatalog = useMemo(
    () =>
      sortCreatorOptions(races).map((race) => {
        const namedSubraces = getAvailableSubraces(race)
        const sourceCodes = new Set(
          [race.source, ...namedSubraces.map((subrace) => subrace.source || race.source)]
            .map(getWorkspaceSourceCode)
            .filter(Boolean),
        )
        return { race, namedSubraces, sourceCodes }
      }),
    [races],
  )
  const availableSourceCodes = useMemo(
    () => new Set(raceCatalog.flatMap(({ sourceCodes }) => [...sourceCodes])),
    [raceCatalog],
  )
  const sourceFilter = useWorkspaceSourceFilter(availableSourceCodes, sources)
  const { activeSource } = sourceFilter

  const filteredRaces = useMemo(() => {
    const q = raceSearch.trim().toLowerCase()
    return raceCatalog.filter(
      ({ race, sourceCodes }) =>
        (!activeSource || sourceCodes.has(activeSource)) && race.name.toLowerCase().includes(q),
    )
  }, [activeSource, raceCatalog, raceSearch])

  const catalogRace = races.find((r) =>
    matchesGameDataEntry(character?.race, character?.raceSource, r),
  ) as Race5e | undefined
  const selectedRace = calculationContext?.raceResolution.parentRace
  const requiresAncestry = requiresDraconicAncestry(selectedRace)
  const subraces = getAvailableSubraces(catalogRace)
  const selectedSubrace = calculationContext?.raceResolution.subraceData
  const parentName = selectedRace?.name ?? character?.race ?? ''
  const subraceName = getSubraceDisplayName(
    parentName,
    selectedSubrace?.name ?? character?.subrace ?? '',
  )
  const subraceSource = selectedSubrace?.source ?? character?.subraceSource
  const savedSubraceUnavailable =
    character?.subrace &&
    !subraces.some(
      (subrace) =>
        normalizeOwnerIdentity(subrace.name) === normalizeOwnerIdentity(character.subrace) &&
        normalizeOwnerIdentity(subrace.source) === normalizeOwnerIdentity(subraceSource),
    )
  const normalizedSelection = normalizeRaceSelectionForOriginSystem(
    selectedRace,
    selectedSubrace,
    character?.originSystem ?? '2014',
  )
  const displayRace =
    normalizedSelection.race && normalizedSelection.subrace
      ? mergeRaceWithSubrace(normalizedSelection.race, normalizedSelection.subrace)
      : (normalizedSelection.subrace ?? normalizedSelection.race)
  const selectedRaceKey = catalogRace ? `${catalogRace.name}|${catalogRace.source ?? ''}` : null
  const hasResolvedRaceSelection =
    Boolean(calculationContext?.raceResolution.parentRace) &&
    (!character?.subrace || Boolean(calculationContext?.raceResolution.subraceData))
  const sizeOptions = getRaceSizeOptions(displayRace)
  const canChooseSize = Boolean(catalogRace) && hasResolvedRaceSelection && sizeOptions.length > 1
  const raceAsiData = calculationContext?.abilityScores.raceAsiData
  const raceAsiBlockIndex = calculationContext?.character.raceAsiBlockIndex ?? 0
  const raceDistributions = getRaceAbilityDistributions(
    calculationContext?.abilityScores.normalizedRaceSelection.race,
    calculationContext?.abilityScores.normalizedRaceSelection.subrace,
  )
  const canChooseAsi =
    hasResolvedRaceSelection &&
    character?.originSystem === '2014' &&
    Boolean(raceAsiData?.choices.length || raceDistributions)
  const supportingChoices = useMemo(() => {
    if (!calculationContext) return undefined
    const groups = getCreatorChoiceGroups(calculationContext.character, rules, 'race', {
      lookups: calculationContext.lookups.primary,
      effectiveAbilityScores: calculationContext.abilityScores.total,
      retainedToolPools,
      effective: calculationContext.effectiveCharacter,
      authority: useGameDataStore.getState().gameData ?? undefined,
    })
    const hasLoadedOwner = (sourceType: string | undefined) =>
      Boolean(sourceType === 'race' ? selectedRace : selectedSubrace)
    const choices = groups.choices.filter(
      (choice) => choice.domain !== 'feats' && hasLoadedOwner(choice.sourceTag.sourceType),
    )
    const fixedFeatOwners = groups.fixedFeatOwners.filter(({ provider }) =>
      hasLoadedOwner(provider?.sourceType),
    )
    if (!choices.length && !groups.racialProfiles.length && !fixedFeatOwners.length)
      return undefined
    return { ...groups, choices, fixedFeatOwners }
  }, [calculationContext, rules, retainedToolPools, selectedRace, selectedSubrace])
  const abilityOffers = (raceDistributions?.map(({ value }) => value) ?? ([0] as const))
    .map((index) =>
      getAsiDisplay(normalizedSelection.race, index, undefined, normalizedSelection.subrace).join(
        ' · ',
      ),
    )
    .filter(Boolean)

  // Racial feat choices from provenance
  const selectedRaceFeatChoices = useMemo(
    () =>
      character
        ? ledger.choices.filter(
            (choice) =>
              choice.domain === 'feats' && isSelectedRaceOwner(choice.sourceTag, character),
          )
        : [],
    [character, ledger.choices],
  )

  const activeFeatChoice = useMemo(
    () => selectedRaceFeatChoices.find((choice) => choice.id === activeFeatChoiceId),
    [selectedRaceFeatChoices, activeFeatChoiceId],
  )

  const { eligibleFeats: featModalFeats, initialFilters: featModalInitialFilters } = useMemo(() => {
    if (!activeFeatChoice || !character) return { eligibleFeats: [], initialFilters: undefined }
    return resolveCurrentOriginFeatChoicePool(
      feats as Feat5e[],
      activeFeatChoice,
      character,
      rules.backgrounds,
      rules.races,
    )
  }, [activeFeatChoice, character, feats, rules.backgrounds, rules.races])
  const featModalSelectedIds = useMemo(() => {
    if (!activeFeatChoice) return []
    const selected = getFeatChoiceSelectedRefs(activeFeatChoice)[0]
    if (!selected?.source?.trim()) return []
    const key = getFeatSelectionKey(selected)
    return featModalFeats.some((feat) => getFeatSelectionKey(feat) === key) ? [key] : []
  }, [activeFeatChoice, featModalFeats])
  const characterSnapshot = useMemo(
    () =>
      buildPrerequisiteSnapshot({
        character,
        effectiveAbilityScores: calculationContext?.abilityScores.total,
        classChoiceFeatureCatalogs: calculationContext?.classChoices.catalogs,
        classChoicePrerequisites: calculationContext?.classChoices.prerequisites,
        effectiveSpellProfiles: calculationContext?.character.spells.spellProfiles,
        featCatalog: feats,
        featOriginLookups: calculationContext?.lookups.primary,
        classLookup: calculationContext?.lookups.raw.classesByKey,
      }),
    [character, calculationContext, feats],
  )

  const handleFeatModalConfirm = useCallback(
    (selectedFeats: Feat5e[]) => {
      if (!activeFeatChoiceId || selectedFeats.length === 0) return
      const feat = selectedFeats[0]
      const selected = activeFeatChoice && getFeatChoiceSelectedRefs(activeFeatChoice)[0]
      if (selected && getFeatSelectionKey(selected) === getFeatSelectionKey(feat)) {
        setActiveFeatChoiceId(null)
        return
      }
      if (!resolveFeatChoiceSelection(activeFeatChoiceId, { name: feat.name, source: feat.source }))
        return
      setActiveFeatChoiceId(null)
      if (hasFeatOptions(feat)) {
        setOptionsPendingFeat({ target: { ...feat, provenanceChoiceId: activeFeatChoiceId } })
      }
    },
    [activeFeatChoice, activeFeatChoiceId, resolveFeatChoiceSelection],
  )

  const hasChoices =
    (selectedRace && subraces.length > 0) ||
    canChooseSize ||
    canChooseAsi ||
    selectedRaceFeatChoices.length > 0 ||
    Boolean(supportingChoices)
  const selectionHint = useOneTimeHint(
    'race-selection-and-options',
    hasChoices
      ? '[data-race-workspace] [aria-label="Resize Race Options"]'
      : '[data-race-workspace] [data-race-selector]',
    Boolean(character && races.length),
  )
  const readinessFocus = getReadinessFocus(searchParams)
  const focusedChoice = findFocusedProvenanceChoice(
    readinessFocus,
    character?.provenance?.choices ?? [],
  )
  const focusedRacialAbilityId = supportingChoices?.racialProfiles.find(
    ({ id }) => readinessFocus === racialCastingAbilityReadinessId(id),
  )?.id
  const { ref: choicesRef, highlighted: choicesHighlighted } = useRouteFocusTarget<HTMLElement>(
    selectedRaceFeatChoices.some((choice) => choice.id === focusedChoice?.id) ||
      (supportingChoices?.choices.some((choice) => choice.id === focusedChoice?.id) ?? false) ||
      (canChooseAsi && isRaceAbilityChoiceReadinessFocus(readinessFocus)),
  )
  const { ref: raceSelectionRef, highlighted: raceSelectionHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(readinessFocus === 'identity:race')
  useKeepSelectionInView(raceSelectionRef, selectedRaceRef, selectedRaceKey)

  useEffect(() => {
    const target = raceSearch || activeSource ? raceSelectionRef : selectedRaceRef
    target.current?.scrollIntoView({ behavior: 'auto', block: 'start', inline: 'nearest' })
  }, [activeSource, raceSearch, raceSelectionRef])

  const choiceOwner = JSON.stringify([
    character?.id,
    selectedRaceKey,
    character?.subrace,
    character?.subraceSource,
  ])
  const choiceDetails = choicePreview?.owner === choiceOwner ? choicePreview.details : undefined
  useEffect(() => {
    if (choicePreview && choicePreview.owner !== choiceOwner) setChoicePreview(undefined)
  }, [choiceOwner, choicePreview])

  if (!character) {
    return <NoCharCard icon={<PersonSimple weight="duotone" />} noun="choose a race" />
  }

  const showChoiceDetails = (details: ChoiceDetails) => {
    setChoicePreview({ owner: choiceOwner, details })
    setDetailCollapsed(false)
    setCompactPane('right')
  }

  return (
    <WorkspacePage className="p-3" data-race-workspace>
      <AnchoredHint
        position={selectionHint.position}
        width={290}
        onDismiss={selectionHint.dismiss}
        dismissLabel="Dismiss race selection and options hint"
        dismissOnReferenceAction={!!hasChoices}
      >
        {hasChoices
          ? 'Slide the divider up or down to resize the options list.'
          : 'Choose a race to see its options.'}
      </AnchoredHint>
      <WorkspaceBody className="flex overflow-hidden">
        <SplitPane
          leftCollapsed={leftCollapsed}
          rightCollapsed={detailCollapsed}
          onLeftCollapsedChange={setLeftCollapsed}
          onRightCollapsedChange={setDetailCollapsed}
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Races & options"
          compactRightLabel="Race details"
          className="h-full overflow-visible"
          left={
            <div className="flex h-full min-h-0 flex-col">
              <WorkspacePaneHeader
                ariaLabel="Available races"
                className={detailCollapsed ? 'pr-20' : undefined}
              >
                <WorkspacePaneSearch
                  aria-label="Search races"
                  data-race-selector
                  placeholder="Search available races"
                  value={raceSearch}
                  onChange={(event) => setRaceSearch(event.target.value)}
                  containerClassName="min-w-0 flex-1 translate-y-px border-0 bg-transparent p-0"
                />
                <WorkspaceSourceFilter label="Race source" {...sourceFilter} />
                <span className="w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {filteredRaces.length} / {races.length}
                </span>
              </WorkspacePaneHeader>
              <div className="flex min-h-0 flex-1 flex-col">
                <ScrollArea className="min-h-0 flex-1 overflow-hidden">
                  <div
                    ref={raceSelectionRef}
                    className={cn('rounded-lg', raceSelectionHighlighted && 'animate-route-focus')}
                  >
                    {filteredRaces.length === 0 && raceCatalog.length > 0 && (
                      <p className="px-4 py-3 text-xs text-muted-foreground">
                        No races match your filters.
                      </p>
                    )}
                    {filteredRaces.map(({ race, namedSubraces }) => {
                      const raceKey = `${race.name}|${race.source ?? ''}`
                      const isSelected = selectedRaceKey === raceKey
                      const hasSubraces = namedSubraces.length > 0
                      return (
                        <div
                          key={raceKey}
                          ref={isSelected ? selectedRaceRef : null}
                          className={cn(
                            'relative flex w-full items-center gap-3 border-b border-border/70 px-3 py-2.5 transition-colors [scroll-margin-top:8px]',
                            isSelected
                              ? 'bg-surface-selected text-foreground'
                              : 'hover:bg-surface-hover',
                          )}
                        >
                          {isSelected && (
                            <span className="absolute inset-y-1.5 left-0 w-0.5 bg-primary" />
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (!isSelected) {
                                applyRaceSelection(race, namedSubraces[0], 0)
                              }
                            }}
                            aria-pressed={isSelected}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left after:absolute after:inset-0 after:content-['']"
                          >
                            <div
                              aria-hidden="true"
                              className={cn(
                                'flex size-8 shrink-0 select-none items-center justify-center rounded-md text-xs font-semibold',
                                isSelected
                                  ? 'bg-primary/20 text-primary'
                                  : 'bg-muted text-muted-foreground',
                              )}
                            >
                              {race.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-sm truncate">{race.name}</div>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            {hasSubraces && (
                              <Badge variant="secondary" className="px-1.5 py-0 text-xs">
                                {namedSubraces.length} subraces
                              </Badge>
                            )}
                            <Badge variant="outline">{race.source}</Badge>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </ScrollArea>

                <WorkspaceOriginOptions
                  ref={choicesRef}
                  title="Race Options"
                  origin="race"
                  hasChoices={!!hasChoices}
                  layoutKey={JSON.stringify([
                    selectedRaceKey,
                    selectedSubrace?.name,
                    selectedSubrace?.source,
                  ])}
                  className={choicesHighlighted ? 'animate-route-focus' : undefined}
                >
                  {selectedRace && subraces.length > 0 && (
                    <SubraceOption
                      parentName={parentName}
                      options={subraces}
                      selected={
                        selectedSubrace ??
                        (character.subrace
                          ? { name: character.subrace, source: character.subraceSource }
                          : undefined)
                      }
                      ancestry={requiresAncestry}
                      onChange={(subrace) => applySubraceChange(selectedRace, subrace)}
                    />
                  )}

                  {selectedRaceFeatChoices.map((choice) => {
                    const selectedRef = getFeatChoiceSelectedRefs(choice)[0]
                    const isResolved = !!selectedRef
                    const human = isRevisedHumanFeatAddress(choice)
                    const eligible = human
                      ? resolveCurrentOriginFeatChoicePool(
                          feats as Feat5e[],
                          choice,
                          character,
                          rules.backgrounds,
                          rules.races,
                        ).eligibleFeats
                      : (feats as Feat5e[])
                    const hasLoadedOwner =
                      choice.sourceTag.sourceType === 'race'
                        ? Boolean(selectedRace)
                        : Boolean(selectedSubrace)
                    const poolLabel = choice.optionPool
                      .filter((option) => option.startsWith('category:'))
                      .map((option) => featCategoryToFull(option.replace('category:', '')))
                      .join(', ')
                    const resolvedFeat = selectedRef?.source?.trim()
                      ? eligible.find(
                          (feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(selectedRef),
                        )
                      : undefined

                    return (
                      <RaceChoiceRow key={choice.id} title="Racial feat">
                        {isResolved ? (
                          <>
                            <CreatorChoicePill
                              description={selectedRef?.source}
                              remove={
                                human && selectedRef
                                  ? {
                                      label: `Remove ${selectedRef.name}`,
                                      onClick: () =>
                                        removeFeatChoiceSelection(
                                          choice.id,
                                          selectedRef.name,
                                          selectedRef.source,
                                        ),
                                    }
                                  : undefined
                              }
                              action={
                                resolvedFeat
                                  ? {
                                      label: 'View ' + resolvedFeat.name + ' details',
                                      onClick: () => {
                                        showChoiceDetails({
                                          ...resolvedFeat,
                                          entries: resolvedFeat.entries ?? [],
                                        })
                                      },
                                    }
                                  : undefined
                              }
                            >
                              {resolvedFeat?.name ?? selectedRef?.name}
                              {selectedRef?.source && ' · ' + selectedRef.source}
                            </CreatorChoicePill>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 px-2 text-xs"
                              disabled={human && !eligible.length}
                              onClick={() => setActiveFeatChoiceId(choice.id)}
                            >
                              Change feat
                            </Button>
                            {hasLoadedOwner && resolvedFeat && hasFeatOptions(resolvedFeat) && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 text-xs"
                                onClick={() =>
                                  setOptionsPendingFeat({
                                    target: { ...resolvedFeat, provenanceChoiceId: choice.id },
                                    options: selectedRef?.options,
                                  })
                                }
                              >
                                {selectedRef?.options ? 'Edit feat options' : 'Complete setup'}
                              </Button>
                            )}
                          </>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 text-xs"
                            disabled={human && !eligible.length}
                            onClick={() => setActiveFeatChoiceId(choice.id)}
                          >
                            <Star className="size-3.5" weight="duotone" />
                            {poolLabel ? `Choose ${poolLabel} feat` : 'Choose feat'}
                          </Button>
                        )}
                      </RaceChoiceRow>
                    )
                  })}
                  {canChooseSize && (
                    <RaceSizeOption
                      race={displayRace}
                      selected={character.raceSize}
                      onChange={(raceSize) => {
                        const store = useCharacterStore.getState()
                        if (store.activeCharacter === character)
                          store.updateCharacter(character.id, { raceSize })
                      }}
                    />
                  )}
                  {canChooseAsi && raceAsiData && (
                    <RacialAbilityBonusPanel
                      layout="inline"
                      data={raceAsiData}
                      selections={calculationContext?.character.raceAsiChoices ?? []}
                      distribution={
                        raceDistributions && selectedRace
                          ? {
                              active: raceAsiBlockIndex,
                              options: raceDistributions,
                              onChange: (value) =>
                                applyRaceAsiDistribution(selectedRace, selectedSubrace, value),
                            }
                          : undefined
                      }
                      onChoicesChange={applyRaceAsiChoices}
                    />
                  )}
                  {supportingChoices && (
                    <ChoiceDetailsContext.Provider value={showChoiceDetails}>
                      <CreatorChoices
                        key={JSON.stringify([
                          selectedRaceKey,
                          character.subrace,
                          character.subraceSource,
                        ])}
                        scope="race"
                        groups={supportingChoices}
                        focusedChoiceId={focusedChoice?.id}
                        focusedRacialAbilityId={focusedRacialAbilityId}
                      />
                    </ChoiceDetailsContext.Provider>
                  )}
                </WorkspaceOriginOptions>
              </div>
            </div>
          }
          right={
            choiceDetails ? (
              <>
                <WorkspacePaneHeader title="Choice details" className="pr-20" />
                <ScrollArea className="flex-1 overflow-hidden">
                  <div className="p-4">
                    <ChoiceDetailsContent
                      details={choiceDetails}
                      onBack={() => setChoicePreview(undefined)}
                    />
                  </div>
                </ScrollArea>
              </>
            ) : (
              <div className="flex h-full min-h-0 flex-col">
                <WorkspacePaneHeader title="Race details" className="pr-20" />
                {(displayRace || character.race) && (
                  <BuildDetailHeader kind="race">
                    <div className="mx-auto flex w-full max-w-4xl flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0">
                        <h3 className="truncate font-display text-xl font-semibold leading-tight text-foreground">
                          {selectedRace?.name ?? (character.race || displayRace?.name)}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <Badge variant="outline">
                            {selectedRace?.source ?? character.raceSource ?? displayRace?.source}
                          </Badge>
                          {subraceName && (
                            <span className="truncate text-xs text-muted-foreground">
                              {subraceName}
                            </span>
                          )}
                          {savedSubraceUnavailable && subraceSource && (
                            <Badge variant="outline">Saved subrace source {subraceSource}</Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  </BuildDetailHeader>
                )}
                <ScrollArea className="flex-1 overflow-hidden">
                  <WorkspaceDetailContent>
                    {requiresAncestry && subraces.length === 0 && (
                      <p className="mb-4 text-sm text-muted-foreground">
                        No draconic ancestries are available from the selected content.
                      </p>
                    )}
                    {displayRace ? (
                      <div className="space-y-6">
                        <div className="grid grid-cols-2 border-y border-border">
                          {[
                            {
                              icon: <Sparkle className="size-4 text-primary" weight="fill" />,
                              label: 'Ability Bonuses',
                              value: (() => {
                                if (abilityOffers.length)
                                  return character.originSystem === '2014' ? (
                                    <AbilityBonusAlternatives options={abilityOffers} />
                                  ) : (
                                    abilityOffers.join(' or ')
                                  )
                                return character.originSystem === '2024'
                                  ? 'Provided by background'
                                  : 'No racial bonus'
                              })(),
                            },
                            {
                              icon: (
                                <ArrowsOutCardinal className="size-4 text-primary" weight="fill" />
                              ),
                              label: 'Size',
                              value: sizeOptions.length
                                ? sizeOptions.map((size) => RACE_SIZE_LABELS[size]).join(' or ')
                                : (displayRace.size?.[0] ?? '—'),
                            },
                            {
                              icon: <Lightning className="size-4 text-primary" weight="fill" />,
                              label: 'Speed',
                              value: getSpeedDisplay(displayRace),
                            },
                            {
                              icon: <Eye className="size-4 text-primary" weight="fill" />,
                              label: 'Darkvision',
                              value: getDarkvisionDisplay(displayRace),
                            },
                          ].map(({ icon, label, value }, index) => (
                            <div
                              key={label}
                              className={cn(
                                'flex min-h-16 items-center gap-3 px-3 py-2.5',
                                index % 2 === 0 && 'border-r border-border',
                                index < 2 && 'border-b border-border',
                              )}
                            >
                              {icon}
                              <div className="min-w-0 flex-1">
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                  {label}
                                </p>
                                <p className="mt-0.5 text-sm font-semibold tabular-nums">{value}</p>
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="border-y border-border">
                          {[
                            { label: 'Languages', value: getLanguageDisplay(displayRace) || '—' },
                            {
                              label: 'Resistances',
                              value: getDamageTraitDisplay(displayRace.resist),
                            },
                            {
                              label: 'Immunities',
                              value: getDamageTraitDisplay(displayRace.immune),
                            },
                            {
                              label: 'Cond. Immune',
                              value: getDamageTraitDisplay(displayRace.conditionImmune),
                            },
                          ].map(({ label, value }, i, arr) => (
                            <div
                              key={label}
                              className={cn(
                                'flex items-start gap-3 px-4 py-2.5',
                                i < arr.length - 1 && 'border-b border-border/70',
                              )}
                            >
                              <span className="text-xs font-semibold text-foreground min-w-[90px] pt-0.5 shrink-0">
                                {label}
                              </span>
                              <span className="text-xs text-muted-foreground leading-relaxed">
                                {value}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="mx-auto w-full max-w-[72ch] space-y-6">
                          {getRaceTraits(displayRace).length > 0 && (
                            <section>
                              <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                Traits
                              </h4>
                              <div className="border-t border-border">
                                {getRaceTraits(displayRace).map((trait) => (
                                  <div key={trait.key} className="border-b border-border py-3">
                                    <div className="mb-1.5 text-sm font-semibold">{trait.name}</div>
                                    <GameContent
                                      entry={trait.entries}
                                      className="text-sm leading-relaxed text-muted-foreground [&_ul]:ml-4 [&_ul]:list-disc [&_li]:my-1 [&_p]:my-1 [&_strong]:font-semibold [&_em]:italic"
                                    />
                                  </div>
                                ))}
                              </div>
                            </section>
                          )}

                          {(displayRace.entries ?? [])
                            .filter((entry) => typeof entry === 'string')
                            .map((entry) => (
                              <GameContent
                                key={entry as string}
                                entry={entry}
                                className="text-sm leading-relaxed [&_ul]:ml-4 [&_ul]:list-disc [&_li]:my-1"
                              />
                            ))}
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
                        {character.race
                          ? 'Race rules unavailable. Restore the selected sources to view details.'
                          : 'Select a race to view details'}
                      </div>
                    )}
                  </WorkspaceDetailContent>
                </ScrollArea>
              </div>
            )
          }
        />
      </WorkspaceBody>

      <FeatSelectionModal
        open={activeFeatChoiceId !== null}
        onOpenChange={(open) => {
          if (!open) setActiveFeatChoiceId(null)
        }}
        feats={featModalFeats}
        maxSelections={1}
        initialSelectedIds={featModalSelectedIds}
        characterSnapshot={characterSnapshot}
        onConfirm={handleFeatModalConfirm}
        initialFilters={featModalInitialFilters}
      />

      {optionsPendingFeat && (
        <FeatOptionsModal
          open={true}
          onOpenChange={(isOpen) => {
            if (!isOpen) setOptionsPendingFeat(null)
          }}
          feat={optionsPendingFeat.target}
          optionTarget={optionsPendingFeat.target}
          initialSelections={optionsPendingFeat.options}
          proficientSkillNames={character?.proficiencies?.skills ?? []}
          onFinish={(selections) => {
            if (
              editFeatWithOptions(
                optionsPendingFeat.target,
                optionsPendingFeat.options ?? {},
                selections,
                spells as Spell5e[],
              )
            )
              setOptionsPendingFeat(null)
          }}
          onDismiss={() => setOptionsPendingFeat(null)}
        />
      )}
    </WorkspacePage>
  )
}
