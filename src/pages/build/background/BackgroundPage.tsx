import { Scroll, Star } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createSearchParams, Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { BackgroundAbilityBonusPanel } from '@/components/character/AbilityBonusPanels'
import { RaceChoiceRow } from '@/components/character/RaceChoiceRow'
import { CreatorChoices } from '@/components/character/wizard/CreatorChoices'
import { getCreatorChoiceGroups } from '@/components/character/wizard/creatorChoiceGroups'
import { sortCreatorOptions } from '@/components/character/wizard/sortCreatorOptions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  AnchoredHint,
  WorkspaceBody,
  WorkspacePage,
  WorkspacePaneHeader,
  WorkspacePaneSearch,
} from '@/components/workspace'
import { WorkspaceOriginOptions } from '@/components/workspace/WorkspaceOriginOptions'
import {
  getWorkspaceSourceCode,
  useWorkspaceSourceFilter,
  WorkspaceSourceFilter,
} from '@/components/workspace/WorkspaceSourceFilter'
import { useBackgroundProvenanceMutations } from '@/hooks/character/useBackgroundProvenanceMutations'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useProvenanceLedger } from '@/hooks/character/useProvenanceLedger'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useBackgroundLookup, useFeatLookup, useItemLookup } from '@/hooks/data/useGameData'
import { useAnchoredHintPosition } from '@/hooks/ui/useAnchoredHintPosition'
import { useOneTimeHint } from '@/hooks/ui/useOneTimeHint'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { resolveBackgroundReference } from '@/lib/5etools/entityResolvers'
import { buildBackgroundLookup } from '@/lib/5etools/lookups'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import {
  getBackgroundEquipmentBlocks,
  getEquipmentBlockSelection,
  hasInvalidStartingEquipmentPackage,
  resolveBackgroundEquipmentBlocks,
} from '@/lib/5etools/startingEquipment'
import {
  getBackgroundAbilityData,
  isBackgroundAbilitySelectionComplete,
} from '@/lib/calculations/abilityScores'
import { isFixedBackgroundAbilityBlock } from '@/lib/calculations/originAbilityChoices'
import { normalizeBackgroundForOriginSystem } from '@/lib/calculations/originSystem'
import { sameStartingReference } from '@/lib/character/startingEquipmentGrants'
import { resolveFixedFeatGrant } from '@/lib/featGrants'
import { findFocusedProvenanceChoice, getReadinessFocus } from '@/lib/navigation/readinessFocus'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { isHintDismissed, setHintDismissed, subscribeToHintReset } from '@/lib/storage/hints'
import { cn } from '@/lib/utils'
import { NoCharCard } from '@/pages/_shared'
import {
  BackgroundEquipmentChoices,
  getBackgroundEquipmentDecisions,
} from '@/pages/build/background/components/BackgroundEquipmentChoices'
import { BuildBackgroundDetailsPanel } from '@/pages/build/background/components/DetailsPanel'
import {
  getBackgroundAbilitySummary,
  getBackgroundLanguageNames,
  getBackgroundSkillNames,
  getBackgroundToolNames,
} from '@/pages/build/background/model/data'
import { useBackgroundStartingEquipment } from '@/pages/build/background/model/useBackgroundStartingEquipment'
import { useCharacterStore } from '@/store/characterStore'

const EQUIPMENT_HINT_ID = 'background-starting-equipment'

export function BuildBackgroundPage() {
  const [searchParams] = useSearchParams()
  const character = useCharacterStore((state) => state.activeCharacter)
  const calculationContext = useCharacterCalculationContext(character)
  const rules = useFilteredGameData()
  const { backgrounds, feats, sources } = rules
  const itemLookup = useItemLookup()
  const rawBackgroundLookup = useBackgroundLookup()
  const rawFeatLookup = useFeatLookup()
  const rawFeats = useMemo(() => Object.values(rawFeatLookup), [rawFeatLookup])
  const filteredBackgroundLookup = useMemo(() => buildBackgroundLookup(backgrounds), [backgrounds])
  const orderedBackgrounds = useMemo(() => sortCreatorOptions(backgrounds), [backgrounds])
  const availableSourceCodes = useMemo(
    () => new Set(backgrounds.map(({ source }) => getWorkspaceSourceCode(source))),
    [backgrounds],
  )
  const sourceFilter = useWorkspaceSourceFilter(availableSourceCodes, sources)
  const { activeSource } = sourceFilter
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [detailCollapsed, setDetailCollapsed] = useState(false)
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [bgSearch, setBgSearch] = useState('')
  const { applyBackgroundSelection, applyBackgroundAbilityChoices } =
    useBackgroundProvenanceMutations()
  const { ledger } = useProvenanceLedger()
  const selectedBackgroundRef = useRef<HTMLDivElement | null>(null)
  const optionsRef = useRef<HTMLElement>(null)
  const paneHint = useOneTimeHint(
    'background-workspace-panes',
    '[data-background-workspace] :is([data-slot="split-pane-compact-controls"], [data-slot="split-pane-collapse-controls"])',
    Boolean(character),
  )
  const [showEquipmentHint, setShowEquipmentHint] = useState(
    () => !isHintDismissed(EQUIPMENT_HINT_ID),
  )
  useEffect(() => subscribeToHintReset(() => setShowEquipmentHint(true)), [])

  const filteredBackgrounds = useMemo(() => {
    const search = bgSearch.trim().toLowerCase()
    return orderedBackgrounds.filter(
      (background) =>
        (!activeSource || getWorkspaceSourceCode(background.source) === activeSource) &&
        background.name.toLowerCase().includes(search),
    )
  }, [activeSource, bgSearch, orderedBackgrounds])
  const selectedBg = character
    ? resolveBackgroundReference(
        { name: character.background, source: character.backgroundSource },
        { backgroundsByKey: filteredBackgroundLookup },
        { backgroundsByKey: rawBackgroundLookup },
      )
    : undefined
  const normalizedBg = normalizeBackgroundForOriginSystem(
    selectedBg,
    character?.originSystem ?? '2014',
  )
  const bgEquipmentChoices = character?.backgroundEquipmentChoices ?? []
  const bgEquipmentItemChoices = character?.backgroundEquipmentItemChoices ?? {}
  const {
    picker: equipmentPicker,
    committedBlocks,
    ownerAvailable,
  } = useBackgroundStartingEquipment(character, selectedBg, applyBackgroundSelection)
  const equipmentBlocks = equipmentPicker.blocks
  const equipmentDecisions = ownerAvailable
    ? getBackgroundEquipmentDecisions(equipmentBlocks, equipmentPicker.choices, bgEquipmentChoices)
    : []
  const equipmentUnavailable = !ownerAvailable && committedBlocks.length > 0
  const canShowEquipmentHint =
    showEquipmentHint &&
    character?.originSystem === '2024' &&
    ownerAvailable &&
    equipmentBlocks.some((block) => !block.isFixed && block.choiceKeys.length > 1)
  const equipmentHintPosition = useAnchoredHintPosition({
    enabled: canShowEquipmentHint,
    selector: '[data-background-equipment-hint]',
  })
  const optionCountByBackground = useMemo(() => {
    const counts = new Map<string, number>()
    for (const bg of backgrounds) {
      const key = JSON.stringify([bg.name, bg.source])
      const count = resolveBackgroundEquipmentBlocks(bg.startingEquipment, itemLookup).reduce(
        (total, block) => total + block.choiceKeys.length,
        0,
      )
      counts.set(key, count)
    }
    return counts
  }, [backgrounds, itemLookup])

  const fixedBgFeats = useMemo(() => {
    if (!selectedBg) return []
    return Object.entries(ledger.feats).flatMap(([name, tags]) =>
      tags
        .filter(
          (tag) =>
            tag.sourceType === 'background' &&
            tag.grantType === 'fixed' &&
            normalizeOwnerIdentity(tag.sourceName) === normalizeOwnerIdentity(selectedBg.name) &&
            normalizeOwnerIdentity(tag.sourceRef) === normalizeOwnerIdentity(selectedBg.source),
        )
        .map((tag) => resolveFixedFeatGrant(feats, name, tag, rawFeats)),
    )
  }, [selectedBg, ledger.feats, feats, rawFeats])
  const choiceGroups = useMemo(() => {
    if (!selectedBg || !calculationContext) return undefined
    const groups = getCreatorChoiceGroups(calculationContext.character, rules, 'background')
    return {
      ...groups,
      choices: groups.choices.filter(({ sourceTag }) => sourceTag.sourceType === 'background'),
      fixedFeatOwners: [],
    }
  }, [selectedBg, calculationContext, rules])
  const readinessFocus = getReadinessFocus(searchParams)
  const focusedChoice = findFocusedProvenanceChoice(readinessFocus, ledger.choices)
  const focusedOptionId = choiceGroups?.choices.find(
    (choice) => choice.id === focusedChoice?.id,
  )?.id
  const unavailableFeatChoices = selectedBg
    ? ledger.choices.filter(
        (choice) =>
          choice.domain === 'feats' &&
          choice.sourceTag.sourceType === 'background' &&
          normalizeOwnerIdentity(choice.sourceTag.sourceName) ===
            normalizeOwnerIdentity(selectedBg.name) &&
          normalizeOwnerIdentity(choice.sourceTag.sourceRef) ===
            normalizeOwnerIdentity(selectedBg.source) &&
          !choiceGroups?.choices.some(({ id }) => id === choice.id),
      )
    : []
  const unavailableFeatFocus = useRouteFocusTarget<HTMLElement>(
    unavailableFeatChoices.some(({ id }) => id === focusedChoice?.id),
  )
  const { ref: backgroundSelectionRef, highlighted: backgroundSelectionHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(readinessFocus === 'identity:background')
  const equipmentFocused =
    (focusedChoice?.sourceTag.sourceType === 'background' &&
      focusedChoice.domain === 'equipment') ||
    readinessFocus === 'starting-equipment:background'
  const equipmentFocusesDetails = equipmentFocused && equipmentDecisions.length === 0
  const lastEquipmentAttention = useRef<string | null>(null)
  const { ref: equipmentChoiceRef, highlighted: equipmentChoiceHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(equipmentFocused)
  useEffect(() => {
    if (equipmentFocused && lastEquipmentAttention.current !== readinessFocus)
      setCompactPane(equipmentFocusesDetails ? 'right' : 'left')
    lastEquipmentAttention.current = readinessFocus
  }, [equipmentFocused, equipmentFocusesDetails, readinessFocus])

  useEffect(() => {
    const target = bgSearch || activeSource ? backgroundSelectionRef : selectedBackgroundRef
    target.current?.scrollIntoView({ behavior: 'auto', block: 'start', inline: 'nearest' })
  }, [activeSource, backgroundSelectionRef, bgSearch])

  if (!character) {
    return <NoCharCard icon={<Scroll weight="duotone" />} noun="choose a background" />
  }

  const selectedBackgroundKey = selectedBg
    ? JSON.stringify([selectedBg.name, selectedBg.source])
    : null
  const handleBackground = (name: string, source: string) => {
    const bg = resolveBackgroundReference(
      { name, source },
      { backgroundsByKey: filteredBackgroundLookup },
      { backgroundsByKey: rawBackgroundLookup },
    )
    if (!bg) return
    const sameOwner = sameStartingReference(
      { name: character.background, source: character.backgroundSource ?? '' },
      bg,
    )
    if (
      sameOwner &&
      hasInvalidStartingEquipmentPackage(
        getBackgroundEquipmentBlocks(bg.startingEquipment),
        bgEquipmentChoices,
      )
    )
      return
    try {
      applyBackgroundSelection(
        bg,
        sameOwner ? bgEquipmentChoices : [],
        sameOwner ? bgEquipmentItemChoices : undefined,
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The background could not be selected.')
    }
  }

  const bgAsiData = getBackgroundAbilityData(normalizedBg)
  const savedBlockIndex = character.backgroundAsiBlockIndex ?? 0
  const blockIndex = bgAsiData.blocks[savedBlockIndex] ? savedBlockIndex : 0
  const block = bgAsiData.blocks[blockIndex]
  const abilityChoices =
    blockIndex === savedBlockIndex ? (character.backgroundAsiChoices ?? []) : []
  const fixedAssignment = isFixedBackgroundAbilityBlock(block)
  const hasAbilityOptions = !!block && (!fixedAssignment || bgAsiData.blocks.length > 1)
  const canApplyFixedAbility =
    !!block &&
    fixedAssignment &&
    !isBackgroundAbilitySelectionComplete(bgAsiData, blockIndex, abilityChoices)
  const summary = getBackgroundAbilitySummary(bgAsiData, blockIndex, abilityChoices)
  const configurableFeats = fixedBgFeats.filter(({ feat }) => feat && hasFeatOptions(feat))
  const applyCurrentEquipment =
    equipmentPicker.needsApplication &&
    equipmentBlocks.every(
      (block) => !getEquipmentBlockSelection(block, equipmentPicker.choices).needsReselection,
    )
      ? equipmentPicker.onApply
      : undefined
  const hasOptions =
    hasAbilityOptions ||
    equipmentDecisions.length > 0 ||
    configurableFeats.length > 0 ||
    unavailableFeatChoices.length > 0 ||
    !!choiceGroups?.choices.length
  const emptyMessage = hasOptions
    ? undefined
    : equipmentUnavailable
      ? 'Restore the background’s sources to see its options.'
      : selectedBg
        ? 'This background has no options to configure.'
        : character.background
          ? 'Restore the background’s sources to see its options.'
          : 'Select a background to see its options.'

  return (
    <WorkspacePage className="p-3" data-background-workspace>
      <AnchoredHint
        position={paneHint.position}
        width={290}
        onDismiss={paneHint.dismiss}
        dismissLabel="Dismiss Background pane hint"
        dismissOnReferenceAction
      >
        Use these controls to expand or close the background list or background details.
      </AnchoredHint>
      <WorkspaceBody className="flex overflow-hidden">
        <SplitPane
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
          leftCollapsed={leftCollapsed}
          rightCollapsed={detailCollapsed}
          onLeftCollapsedChange={setLeftCollapsed}
          onRightCollapsedChange={setDetailCollapsed}
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Backgrounds & options"
          compactRightLabel="Background details"
          rightWidth="@min-[840px]:flex-1"
          left={
            <div className="flex h-full min-h-0 flex-col">
              <WorkspacePaneHeader
                ariaLabel="Available backgrounds"
                className={detailCollapsed ? 'pr-20' : undefined}
              >
                <WorkspacePaneSearch
                  aria-label="Search backgrounds"
                  placeholder="Search available backgrounds"
                  value={bgSearch}
                  onChange={(event) => setBgSearch(event.target.value)}
                  containerClassName="min-w-0 flex-1 translate-y-px border-0 bg-transparent p-0"
                />
                <WorkspaceSourceFilter label="Background source" {...sourceFilter} />
                <span className="w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {filteredBackgrounds.length} / {backgrounds.length}
                </span>
              </WorkspacePaneHeader>
              <ScrollArea className="flex-1 overflow-hidden">
                <div
                  ref={backgroundSelectionRef}
                  className={cn(
                    'rounded-lg',
                    backgroundSelectionHighlighted && 'animate-route-focus',
                  )}
                >
                  {filteredBackgrounds.length === 0 && orderedBackgrounds.length > 0 && (
                    <p className="px-4 py-3 text-xs text-muted-foreground">
                      No backgrounds match your filters.
                    </p>
                  )}
                  {filteredBackgrounds.map((bg) => {
                    const key = JSON.stringify([bg.name, bg.source])
                    const isSelected = selectedBackgroundKey === key
                    const optionCount = optionCountByBackground.get(key) ?? 0
                    return (
                      <div
                        key={key}
                        ref={isSelected ? selectedBackgroundRef : null}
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
                          aria-pressed={isSelected}
                          onClick={() => handleBackground(bg.name, bg.source)}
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
                            {bg.name.charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-sm truncate">{bg.name}</div>
                          </div>
                        </button>
                        <div className="flex max-w-[50%] min-w-0 flex-wrap items-center justify-end gap-1">
                          {optionCount > 0 && (
                            <Badge variant="secondary" className="px-1.5 py-0 text-xs">
                              {optionCount} item option{optionCount === 1 ? '' : 's'}
                            </Badge>
                          )}
                          <Badge variant="outline" className="text-xs">
                            {bg.source}
                          </Badge>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </ScrollArea>
              <WorkspaceOriginOptions
                ref={optionsRef}
                tabIndex={-1}
                title="Background Options"
                emptyMessage={emptyMessage}
              >
                {hasAbilityOptions && normalizedBg && (
                  <BackgroundAbilityBonusPanel
                    layout="inline"
                    data={bgAsiData}
                    block={block}
                    blockIndex={blockIndex}
                    choices={abilityChoices}
                    fixedAssignment={fixedAssignment}
                    onChoicesChange={(index, picks) => {
                      const selectedBlock = bgAsiData.blocks[index]
                      applyBackgroundAbilityChoices(
                        normalizedBg,
                        index,
                        selectedBlock && isFixedBackgroundAbilityBlock(selectedBlock)
                          ? [...selectedBlock.from]
                          : picks,
                      )
                    }}
                  />
                )}
                {configurableFeats.length > 0 && (
                  <RaceChoiceRow title="Origin Feat">
                    {configurableFeats.map(({ name, source, variant }) => (
                      <Button
                        key={JSON.stringify([name, source, variant])}
                        asChild
                        size="sm"
                        variant="outline"
                        title={name}
                      >
                        <Link
                          to={{
                            pathname: '/feats',
                            search: createSearchParams({
                              view: 'character',
                              feat: name,
                              source,
                              focus: 'feat',
                            }).toString(),
                          }}
                        >
                          Configure feat
                        </Link>
                      </Button>
                    ))}
                  </RaceChoiceRow>
                )}
                {!!choiceGroups?.choices.length && (
                  <CreatorChoices
                    key={JSON.stringify([selectedBackgroundKey, focusedOptionId])}
                    scope="background"
                    groups={choiceGroups}
                    layout="workbench"
                    focusedChoiceId={focusedOptionId}
                  />
                )}
                {unavailableFeatChoices.map(({ id }) => (
                  <RaceChoiceRow
                    key={id}
                    ref={id === focusedChoice?.id ? unavailableFeatFocus.ref : undefined}
                    highlighted={id === focusedChoice?.id && unavailableFeatFocus.highlighted}
                    title="Origin Feat"
                  >
                    <p className="text-xs text-warning-foreground">
                      Restore the required sources to see eligible feats.
                    </p>
                  </RaceChoiceRow>
                ))}
                {equipmentDecisions.length > 0 && (
                  <div
                    ref={equipmentChoiceRef}
                    className={equipmentChoiceHighlighted ? 'animate-route-focus' : undefined}
                    data-background-equipment-hint
                  >
                    <BackgroundEquipmentChoices
                      key={selectedBackgroundKey}
                      decisions={equipmentDecisions}
                      picker={equipmentPicker}
                      focusFallback={() => optionsRef.current?.focus()}
                    />
                  </div>
                )}
              </WorkspaceOriginOptions>
            </div>
          }
          right={
            <div className="flex h-full min-h-0 flex-col">
              <WorkspacePaneHeader title="Background details" className="pr-20" />
              {selectedBg && (
                <section className="max-h-[45%] shrink-0 overflow-auto border-b border-border bg-surface-raised/60 px-5 py-4">
                  <div className="mx-auto w-full max-w-4xl">
                    <h3 className="truncate font-display text-xl font-semibold leading-tight text-foreground">
                      {selectedBg.name}
                    </h3>
                    <div className="mt-1 flex items-center gap-2">
                      <Badge variant="outline" className="text-xs">
                        {selectedBg.source}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {selectedBg.edition === 'one' ? '2024 rules' : '2014 rules'}
                      </span>
                    </div>
                    {(block || fixedBgFeats.length > 0) && (
                      <div className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-3 border-t border-border pt-3">
                        {block && (
                          <div className="min-w-0">
                            <h4 className="text-xs font-semibold">Ability Bonuses</h4>
                            <p className="mt-1 text-xs text-muted-foreground">{summary.current}</p>
                            <p className="mt-1 max-w-prose text-xs text-muted-foreground">
                              {summary.options}
                            </p>
                            {canApplyFixedAbility && normalizedBg && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="mt-2"
                                onClick={() =>
                                  applyBackgroundAbilityChoices(normalizedBg, blockIndex, [
                                    ...block.from,
                                  ])
                                }
                              >
                                Apply bonuses
                              </Button>
                            )}
                          </div>
                        )}
                        {fixedBgFeats.length > 0 && (
                          <div className="min-w-0">
                            <h4 className="text-xs font-semibold">Origin Feat</h4>
                            {fixedBgFeats.map((grant) => (
                              <div
                                key={JSON.stringify([grant.name, grant.source, grant.variant])}
                                className="mt-1"
                              >
                                <Badge
                                  variant="outline"
                                  className="max-w-full whitespace-normal text-xs"
                                >
                                  <Star className="size-3 shrink-0" weight="duotone" />
                                  {grant.variantLabel
                                    ? `${grant.name} (${grant.variantLabel})`
                                    : grant.name}
                                </Badge>
                                {!grant.feat && (
                                  <p className="mt-1 text-xs text-warning-foreground">
                                    {grant.source
                                      ? `Feat data unavailable (${grant.source}).`
                                      : 'The granted feat does not identify its source. Reload its granting content before configuring it.'}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              )}
              <BuildBackgroundDetailsPanel
                selectedBackground={selectedBg}
                skillNames={getBackgroundSkillNames(selectedBg)}
                languageNames={getBackgroundLanguageNames(selectedBg)}
                toolNames={getBackgroundToolNames(selectedBg)}
                equipmentBlocks={committedBlocks}
                bgEquipmentChoices={bgEquipmentChoices}
                onApplyEquipment={applyCurrentEquipment}
                equipmentUnavailable={equipmentUnavailable}
                equipmentFocusRef={equipmentFocusesDetails ? equipmentChoiceRef : undefined}
                equipmentHighlighted={equipmentFocusesDetails && equipmentChoiceHighlighted}
                missingBackground={!!character.background && !selectedBg}
              />
            </div>
          }
        />
      </WorkspaceBody>
      <AnchoredHint
        position={canShowEquipmentHint ? equipmentHintPosition : null}
        width={288}
        onDismiss={() => {
          setHintDismissed(EQUIPMENT_HINT_ID, true)
          setShowEquipmentHint(false)
        }}
        dismissLabel="Dismiss background starting equipment hint"
      >
        Choose a starting package for this background. You can change it from its tag.
      </AnchoredHint>
    </WorkspacePage>
  )
}
