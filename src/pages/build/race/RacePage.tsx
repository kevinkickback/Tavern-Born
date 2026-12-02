import {
  ArrowsOutCardinal,
  Check,
  Eye,
  Lightning,
  PersonSimple,
  SlidersHorizontal,
  Sparkle,
  Star,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RacialAbilityBonusPanel } from '@/components/character/AbilityBonusPanels'
import { RaceChoiceRow } from '@/components/character/RaceChoiceRow'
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  AnchoredHint,
  WorkspaceBody,
  WorkspaceDetailContent,
  WorkspacePage,
  WorkspacePaneHeader,
  WorkspacePaneSearch,
} from '@/components/workspace'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { useProvenanceLedger } from '@/hooks/character/useProvenanceLedger'
import { useRaceProvenanceMutations } from '@/hooks/character/useRaceProvenanceMutations'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useOneTimeHint } from '@/hooks/ui/useOneTimeHint'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { featCategoryToFull } from '@/lib/5etools/classData'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { formatAbilityBonus, getAsiDisplay } from '@/lib/calculations/abilityScoreDisplay'
import { hasFlexibleRaceOriginAsi } from '@/lib/calculations/abilityScores'
import { resolveFeatChoicePool } from '@/lib/calculations/featChoices'
import { normalizeRaceSelectionForOriginSystem } from '@/lib/calculations/originSystem'
import { buildPrerequisiteSnapshot } from '@/lib/calculations/prerequisites'
import {
  getSubraceDisplayName,
  isSubraceDisplayNameAmbiguous,
} from '@/lib/calculations/raceDisplay'
import {
  getAvailableSubraces,
  getDamageTraitDisplay,
  getDarkvisionDisplay,
  getEffectiveRaceSize,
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
} from '@/lib/navigation/readinessFocus'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { isSelectedRaceOwner } from '@/lib/provenance/raceOwnership'
import { cn } from '@/lib/utils'
import { NoCharCard } from '@/pages/_shared'
import { useCharacterStore } from '@/store/characterStore'
import type { Feat5e, Race5e, Spell5e } from '@/types/5etools'
import type { FeatOptionSelections } from '@/types/character'

type FeatOptionsTarget = Feat5e & { provenanceChoiceId?: string }

function getSubraceSelectionValue(name: string, source?: string) {
  return JSON.stringify([name, source ?? ''])
}

function getRaceSourceCode(source: string) {
  return source.trim().toUpperCase()
}

export function BuildRacePage() {
  const [searchParams] = useSearchParams()
  const character = useCharacterStore((s) => s.activeCharacter)
  const calculationContext = useCharacterCalculationContext(character)
  const rules = useFilteredGameData()
  const { races, feats, spells, sources } = rules
  const { applyRaceSelection, applySubraceChange, applyRaceAsiChoices, applyRaceAsiDistribution } =
    useRaceProvenanceMutations()
  const { resolveFeatChoiceSelection, commitFeatWithOptions } = useFeatProvenanceMutations()
  const { ledger } = useProvenanceLedger()
  const [raceSearch, setRaceSearch] = useState('')
  const [raceSourceFilter, setRaceSourceFilter] = useState('all')
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [detailCollapsed, setDetailCollapsed] = useState(false)
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [featModalOpen, setFeatModalOpen] = useState(false)
  const [activeFeatChoiceId, setActiveFeatChoiceId] = useState<string | null>(null)
  const [optionsPendingFeat, setOptionsPendingFeat] = useState<{
    target: FeatOptionsTarget
    options?: FeatOptionSelections
  } | null>(null)
  const choicesHeadingId = useId()
  const selectedRaceRef = useRef<HTMLDivElement | null>(null)
  const workspacePaneHint = useOneTimeHint(
    'race-workspace-panes',
    '[data-race-workspace] :is([data-slot="split-pane-compact-controls"], [data-slot="split-pane-collapse-controls"])',
    Boolean(character),
  )

  const raceCatalog = useMemo(
    () =>
      sortCreatorOptions(races).map((race) => {
        const namedSubraces = getAvailableSubraces(race)
        const sourceCodes = new Set(
          [race.source, ...namedSubraces.map((subrace) => subrace.source || race.source)]
            .map(getRaceSourceCode)
            .filter(Boolean),
        )
        return { race, namedSubraces, sourceCodes }
      }),
    [races],
  )
  const sourceOptions = useMemo(() => {
    const names = new Map(
      sources.map(({ abbreviation, name }) => [getRaceSourceCode(abbreviation), name]),
    )
    const codes = new Set(raceCatalog.flatMap(({ sourceCodes }) => [...sourceCodes]))
    return [...codes]
      .map((code) => ({ code, name: names.get(code) ?? code }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
  }, [raceCatalog, sources])
  const activeSource = sourceOptions.find(({ code }) => code === raceSourceFilter)?.code ?? 'all'
  if (raceSourceFilter !== activeSource) setRaceSourceFilter(activeSource)

  const filteredRaces = useMemo(() => {
    const q = raceSearch.trim().toLowerCase()
    return raceCatalog.filter(
      ({ race, sourceCodes }) =>
        (activeSource === 'all' || sourceCodes.has(activeSource)) &&
        race.name.toLowerCase().includes(q),
    )
  }, [activeSource, raceCatalog, raceSearch])

  const catalogRace = races.find((r) =>
    matchesGameDataEntry(character?.race, character?.raceSource, r),
  ) as Race5e | undefined
  const selectedRace = calculationContext?.raceResolution.parentRace
  const requiresAncestry = requiresDraconicAncestry(selectedRace)
  const subraceLabel = requiresAncestry ? 'Draconic Ancestry' : 'Subrace'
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
  const subraceLabels =
    savedSubraceUnavailable && character.subrace
      ? [...subraces, { name: character.subrace }]
      : subraces
  const renderSubraceLabel = (name: string, source?: string) =>
    source && isSubraceDisplayNameAmbiguous(parentName, name, subraceLabels) ? (
      <>
        {name}
        {' · '}
        <span className="text-muted-foreground">{source}</span>
      </>
    ) : (
      name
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
  const effectiveSize = getEffectiveRaceSize(
    displayRace,
    character?.raceSize,
    hasResolvedRaceSelection,
  )
  const effectiveSizeOption = sizeOptions.find((size) => size === effectiveSize)
  const canChooseSize = Boolean(catalogRace) && hasResolvedRaceSelection && sizeOptions.length > 1
  const raceAsiData = calculationContext?.abilityScores.raceAsiData
  const flexibleRaceAsi = hasFlexibleRaceOriginAsi(
    calculationContext?.abilityScores.normalizedRaceSelection.race,
    calculationContext?.abilityScores.normalizedRaceSelection.subrace,
  )
  const canChooseAsi =
    hasResolvedRaceSelection &&
    character?.originSystem === '2014' &&
    Boolean(raceAsiData?.choices.length)
  const supportingChoices = useMemo(() => {
    if (!calculationContext) return undefined
    const groups = getCreatorChoiceGroups(calculationContext.character, rules, 'race')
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
  }, [calculationContext, rules, selectedRace, selectedSubrace])
  const asi = hasResolvedRaceSelection
    ? getAsiDisplay(
        calculationContext?.abilityScores.normalizedRaceSelection.race,
        (character?.raceAsiBlockIndex ?? 0) as 0 | 1,
        calculationContext?.character.raceAsiChoices,
        calculationContext?.abilityScores.normalizedRaceSelection.subrace,
      )
    : Object.entries(calculationContext?.abilityScores.racialBonuses ?? {}).map(
        ([ability, value]) => formatAbilityBonus(ability, value),
      )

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
    if (!activeFeatChoice) return { eligibleFeats: [], initialFilters: undefined }
    return resolveFeatChoicePool(feats as Feat5e[], activeFeatChoice.optionPool)
  }, [activeFeatChoice, feats])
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

  const handleOpenFeatModal = useCallback((choiceId: string) => {
    setActiveFeatChoiceId(choiceId)
    setFeatModalOpen(true)
  }, [])

  const handleFeatModalConfirm = useCallback(
    (selectedFeats: Feat5e[]) => {
      if (!activeFeatChoiceId || selectedFeats.length === 0) return
      const feat = selectedFeats[0]
      const selected = activeFeatChoice && getFeatChoiceSelectedRefs(activeFeatChoice)[0]
      if (selected && getFeatSelectionKey(selected) === getFeatSelectionKey(feat)) {
        setFeatModalOpen(false)
        setActiveFeatChoiceId(null)
        return
      }
      resolveFeatChoiceSelection(activeFeatChoiceId, { name: feat.name, source: feat.source })
      setFeatModalOpen(false)
      setActiveFeatChoiceId(null)
      if (hasFeatOptions(feat)) {
        setOptionsPendingFeat({ target: { ...feat, provenanceChoiceId: activeFeatChoiceId } })
      }
    },
    [activeFeatChoice, activeFeatChoiceId, resolveFeatChoiceSelection],
  )

  const hasChoices =
    (selectedRace && subraces.length > 0) ||
    requiresAncestry ||
    canChooseSize ||
    canChooseAsi ||
    selectedRaceFeatChoices.length > 0 ||
    Boolean(supportingChoices)
  const readinessFocus = getReadinessFocus(searchParams)
  const focusedChoice = findFocusedProvenanceChoice(
    readinessFocus,
    character?.provenance?.choices ?? [],
  )
  const { ref: choicesRef, highlighted: choicesHighlighted } = useRouteFocusTarget<HTMLElement>(
    selectedRaceFeatChoices.some((choice) => choice.id === focusedChoice?.id) ||
      (supportingChoices?.choices.some((choice) => choice.id === focusedChoice?.id) ?? false) ||
      (canChooseAsi && isRaceAbilityChoiceReadinessFocus(readinessFocus)),
  )
  const { ref: raceSelectionRef, highlighted: raceSelectionHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(readinessFocus === 'identity:race')

  useEffect(() => {
    const target = raceSearch || activeSource !== 'all' ? raceSelectionRef : selectedRaceRef
    target.current?.scrollIntoView({ behavior: 'auto', block: 'start', inline: 'nearest' })
  }, [activeSource, raceSearch, raceSelectionRef])

  if (!character) {
    return <NoCharCard icon={<PersonSimple weight="duotone" />} noun="choose a race" />
  }

  return (
    <WorkspacePage className="p-3" data-race-workspace>
      <AnchoredHint
        position={workspacePaneHint.position}
        width={290}
        onDismiss={workspacePaneHint.dismiss}
        dismissLabel="Dismiss Race pane hint"
        dismissOnReferenceAction
      >
        Use these controls to expand or close the race list or race details.
      </AnchoredHint>
      <WorkspaceBody className="flex overflow-hidden">
        <SplitPane
          rightWidth="@min-[840px]:flex-1"
          leftCollapsed={leftCollapsed}
          rightCollapsed={detailCollapsed}
          onLeftCollapsedChange={setLeftCollapsed}
          onRightCollapsedChange={setDetailCollapsed}
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Races & options"
          compactRightLabel="Race details"
          className={cn(
            'my-0 h-full overflow-visible',
            !leftCollapsed && !detailCollapsed && 'gap-3',
          )}
          leftClassName={cn(
            'rounded-lg bg-workspace-pane',
            leftCollapsed ? 'border-0 @min-[840px]:hidden' : 'border border-border',
          )}
          rightClassName={cn(
            'rounded-lg bg-workspace-detail',
            detailCollapsed ? 'border-0 @min-[840px]:hidden' : 'border border-border',
          )}
          left={
            <div className="flex h-full min-h-0 flex-col">
              <WorkspacePaneHeader
                ariaLabel="Available races"
                className={detailCollapsed ? 'pr-20' : undefined}
              >
                <WorkspacePaneSearch
                  aria-label="Search races"
                  placeholder="Search available races"
                  value={raceSearch}
                  onChange={(event) => setRaceSearch(event.target.value)}
                  containerClassName="min-w-0 flex-1 translate-y-px border-0 bg-transparent p-0"
                />
                <Select value={activeSource} onValueChange={setRaceSourceFilter}>
                  <SelectTrigger
                    aria-label="Race source"
                    size="sm"
                    className="w-32 shrink-0 px-2 text-xs"
                  >
                    <SelectValue>
                      <span className="truncate">
                        {activeSource === 'all' ? 'All sources' : activeSource}
                      </span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end" className="max-w-xs">
                    <SelectItem value="all">All sources</SelectItem>
                    {sourceOptions.map(({ code, name }) => (
                      <SelectItem key={code} value={code}>
                        <span className="whitespace-normal">
                          {name === code ? code : `${name} (${code})`}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {filteredRaces.length} / {races.length}
                </span>
              </WorkspacePaneHeader>
              <ScrollArea className="flex-1 overflow-hidden">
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
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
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
                          <Badge variant="outline" className="text-xs">
                            {race.source}
                          </Badge>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </ScrollArea>

              <section
                ref={choicesRef}
                aria-labelledby={choicesHeadingId}
                className={cn(
                  'flex h-[clamp(8rem,25dvh,22.5rem)] max-h-[50%] shrink-0 flex-col overflow-hidden border-t border-primary/35 bg-primary/10',
                  choicesHighlighted && 'animate-route-focus',
                )}
              >
                <h3
                  id={choicesHeadingId}
                  className="flex shrink-0 items-center gap-2 border-b border-primary/25 bg-primary/5 px-4 py-2.5 text-sm font-semibold text-foreground"
                >
                  <SlidersHorizontal className="size-4 text-primary" aria-hidden="true" />
                  Race Options
                </h3>
                <div className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">
                  {selectedRace && subraces.length > 0 && (
                    <RaceChoiceRow title={subraceLabel}>
                      <Select
                        value={
                          selectedSubrace
                            ? getSubraceSelectionValue(selectedSubrace.name, selectedSubrace.source)
                            : character.subrace
                              ? getSubraceSelectionValue(character.subrace, character.subraceSource)
                              : ''
                        }
                        onValueChange={(value) => {
                          const nextSubrace = subraces.find(
                            (candidate) =>
                              getSubraceSelectionValue(candidate.name, candidate.source) === value,
                          )
                          if (!nextSubrace) return
                          applySubraceChange(selectedRace, nextSubrace)
                        }}
                      >
                        <SelectTrigger
                          aria-label={subraceLabel}
                          className="h-8 min-w-40 max-w-full bg-background text-xs"
                        >
                          <SelectValue
                            placeholder={
                              requiresAncestry ? 'Choose an ancestry' : 'Choose a subrace'
                            }
                          >
                            {renderSubraceLabel(subraceName, subraceSource)}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {subraces.map((subrace) => (
                            <SelectItem
                              key={getSubraceSelectionValue(subrace.name, subrace.source)}
                              value={getSubraceSelectionValue(subrace.name, subrace.source)}
                              className="text-xs"
                            >
                              {renderSubraceLabel(
                                getSubraceDisplayName(parentName, subrace.name),
                                subrace.source,
                              )}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </RaceChoiceRow>
                  )}
                  {requiresAncestry && subraces.length === 0 && (
                    <p className="py-3 text-xs text-muted-foreground">
                      No draconic ancestries are available from the selected content.
                    </p>
                  )}

                  {selectedRaceFeatChoices.map((choice) => {
                    const selectedRef = getFeatChoiceSelectedRefs(choice)[0]
                    const isResolved = !!selectedRef
                    const hasLoadedOwner =
                      choice.sourceTag.sourceType === 'race'
                        ? Boolean(selectedRace)
                        : Boolean(selectedSubrace)
                    const poolLabel = choice.optionPool
                      .filter((option) => option.startsWith('category:'))
                      .map((option) => featCategoryToFull(option.replace('category:', '')))
                      .join(', ')
                    const resolvedFeat = selectedRef?.source?.trim()
                      ? (feats as Feat5e[]).find(
                          (feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(selectedRef),
                        )
                      : undefined

                    return (
                      <RaceChoiceRow key={choice.id} title="Racial feat">
                        {isResolved ? (
                          <>
                            <Badge
                              variant="outline"
                              className="h-auto max-w-full shrink whitespace-normal border-success/50 px-2 text-xs text-success"
                            >
                              <Check className="size-3 shrink-0" aria-hidden="true" />
                              {resolvedFeat?.name ?? selectedRef?.name}
                              {selectedRef?.source && ` · ${selectedRef.source}`}
                            </Badge>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 px-2 text-xs"
                              onClick={() => handleOpenFeatModal(choice.id)}
                            >
                              Change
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
                                {selectedRef?.options ? 'Edit feat options' : 'Configure feat'}
                              </Button>
                            )}
                          </>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 text-xs"
                            onClick={() => handleOpenFeatModal(choice.id)}
                          >
                            <Star className="size-3.5" weight="duotone" />
                            {poolLabel ? `Choose ${poolLabel} feat` : 'Choose feat'}
                          </Button>
                        )}
                      </RaceChoiceRow>
                    )
                  })}
                  {canChooseSize && (
                    <RaceChoiceRow title="Size">
                      <Select
                        value={character.raceSize ?? ''}
                        onValueChange={(value) => {
                          const raceSize = sizeOptions.find((size) => size === value)
                          const store = useCharacterStore.getState()
                          if (raceSize && store.activeCharacter === character)
                            store.updateCharacter(character.id, { raceSize })
                        }}
                      >
                        <SelectTrigger
                          aria-label="Racial size"
                          className="h-8 min-w-40 max-w-full bg-background text-xs"
                        >
                          <SelectValue placeholder="Choose size" />
                        </SelectTrigger>
                        <SelectContent>
                          {sizeOptions.map((value) => (
                            <SelectItem key={value} value={value}>
                              {RACE_SIZE_LABELS[value]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </RaceChoiceRow>
                  )}
                  {canChooseAsi && raceAsiData && (
                    <RacialAbilityBonusPanel
                      layout="inline"
                      data={raceAsiData}
                      selections={calculationContext?.character.raceAsiChoices ?? []}
                      distribution={character.raceAsiBlockIndex === 1 ? 1 : 0}
                      onDistributionChange={
                        flexibleRaceAsi && selectedRace
                          ? (value) =>
                              applyRaceAsiDistribution(selectedRace, selectedSubrace, value)
                          : undefined
                      }
                      onChoicesChange={applyRaceAsiChoices}
                    />
                  )}
                  {supportingChoices && (
                    <CreatorChoices
                      key={JSON.stringify([
                        selectedRaceKey,
                        character.subrace,
                        character.subraceSource,
                      ])}
                      scope="race"
                      groups={supportingChoices}
                      layout="workbench"
                    />
                  )}
                  {!hasChoices && (
                    <div className="flex min-h-full items-center justify-center gap-3 py-3 text-xs text-muted-foreground">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
                        <SlidersHorizontal className="size-4" aria-hidden="true" />
                      </span>
                      <p>
                        {displayRace
                          ? 'This race has no options to configure.'
                          : character.race
                            ? 'Restore the race’s sources to see its options.'
                            : 'Select a race to see its options.'}
                      </p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          }
          right={
            <div className="flex h-full min-h-0 flex-col">
              <WorkspacePaneHeader title="Race details" className="pr-20" />
              {(displayRace || character.race) && (
                <section className="shrink-0 border-b border-border bg-surface-raised/60 px-5 py-4">
                  <div className="mx-auto flex w-full max-w-4xl flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h3 className="truncate font-display text-xl font-semibold leading-tight text-foreground">
                        {selectedRace?.name ?? (character.race || displayRace?.name)}
                      </h3>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="text-xs">
                          {selectedRace?.source ?? character.raceSource ?? displayRace?.source}
                        </Badge>
                        {subraceName && (
                          <span className="truncate text-xs text-muted-foreground">
                            {subraceName}
                          </span>
                        )}
                        {savedSubraceUnavailable && subraceSource && (
                          <Badge variant="outline" className="text-xs">
                            Saved subrace source {subraceSource}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                </section>
              )}
              <ScrollArea className="flex-1 overflow-hidden">
                <WorkspaceDetailContent>
                  {displayRace ? (
                    <div className="space-y-6">
                      <div className="grid grid-cols-2 border-y border-border">
                        {[
                          {
                            icon: <Sparkle className="size-4 text-primary" weight="fill" />,
                            label: 'Ability Bonuses',
                            value: (() => {
                              if (asi.length > 0) return asi.join(' · ')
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
                            value: effectiveSizeOption
                              ? RACE_SIZE_LABELS[effectiveSizeOption]
                              : (effectiveSize ?? '—'),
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
                              <p className="mt-0.5 line-clamp-2 text-sm font-semibold tabular-nums">
                                {value}
                              </p>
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
          }
        />
      </WorkspaceBody>

      <FeatSelectionModal
        open={featModalOpen}
        onOpenChange={(open) => {
          setFeatModalOpen(open)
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
            commitFeatWithOptions(optionsPendingFeat.target, selections, spells as Spell5e[])
            setOptionsPendingFeat(null)
          }}
          onDismiss={() => setOptionsPendingFeat(null)}
        />
      )}
    </WorkspacePage>
  )
}
