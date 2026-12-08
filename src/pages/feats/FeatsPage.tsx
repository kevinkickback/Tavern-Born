import { Plus, Star, WarningCircle } from '@phosphor-icons/react'
import { useId, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { FeatSelectionModal } from '@/components/modals/FeatSelectionModal'
import { SourcesAccordion } from '@/components/provenance/SourcesAccordion'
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
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { SplitPane } from '@/components/ui/SplitPane'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  AnchoredHint,
  WorkspaceBody,
  WorkspacePage,
  WorkspacePaneHeader,
} from '@/components/workspace'
import { getClassFeatureSpellSemantics } from '@/lib/5etools/featureSpellSemantics'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { hasStrictFeatPrerequisite } from '@/lib/calculations/prerequisiteRules'
import { getRacialSourceDisplayName } from '@/lib/calculations/raceDisplay'
import {
  type FeatClassSlot,
  formatFeatClassSlot,
  getFeatClassSlot,
} from '@/lib/character/featClassSlot'
import { getFeatSetupFocusKey } from '@/lib/character/featSetupOwners'
import { getReadinessFocus } from '@/lib/navigation/readinessFocus'
import {
  getFeatSelectionKey,
  isExactOriginFeatChoice,
} from '@/lib/provenance/featSelectionIdentity'
import { dismissConfirmation, isConfirmationDismissed } from '@/lib/storage/hints'
import { cn } from '@/lib/utils'
import { isClassAsiFeatForSlot } from '@/pages/build/class/model/asi'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { NoCharCard } from '../_shared'
import { AsiFeatPicker, type AsiFeatPickerTarget } from './components/AsiFeatPicker'
import { FeatDetailCard, FeatDetailsInspector } from './components/FeatCards'
import {
  FEATS_HINT_WIDTH,
  type FeatView,
  getChoiceFeatSelections,
  getFeatCardOwnerKey,
  isSelectedFeat,
  useFeatsPageController,
} from './hooks/useFeatsPageController'

const REMOVE_FEAT_CONFIRMATION = 'remove-feat'

export function FeatsPage() {
  const [searchParams] = useSearchParams()
  const readinessFocus = getReadinessFocus(searchParams)
  const controller = useFeatsPageController()
  const {
    activeFeatData,
    focusedFeatOwnerKey,
    activeFeatName,
    asiSlots,
    availableAsiSlots,
    bonusFeats,
    bonusInitialSelectedIds,
    bonusModalFeats,
    bonusModalOpen,
    character,
    characterFeatCount,
    characterSnapshot,
    classProgressionFeats,
    compactPane,
    detailCollapsed,
    featEditCandidate,
    featEditTarget,
    featOptionsTarget,
    isSetupComplete,
    feats,
    featView,
    getChoiceFeatData,
    getSourcesRowsBySection,
    handleBonusModalConfirm,
    handleCompleteSetup,
    handleCompleteBonusSetup,
    handleDismissEditHint,
    handleEditBonusSetup,
    handleEditConfirm,
    handleEditClear,
    handleEditFinish,
    handleEditSetup,
    handleFeatOptionsFinish,
    handleFeatOptionsClear,
    handleRemoveBonusFeat,
    handleRemoveFeat,
    handleRemoveGrantedChoice,
    handleSelectFeat,
    hasCharacterSection,
    hasPendingWarnings,
    hintPosition,
    listCollapsed,
    originFixedFeats,
    pendingOptionBonusFeatIds,
    pendingOptionCount,
    pendingOptionFeatIds,
    pendingOriginChoices,
    pendingRacialChoices,
    proficientSkillNames,
    racialFixedFeats,
    remainingASI,
    resolvedOriginChoices,
    resolvedRacialChoices,
    selectedFeat,
    setBonusModalOpen,
    setCompactPane,
    setDetailCollapsed,
    setFeatEditCandidate,
    setFeatEditTarget,
    setFeatOptionsTarget,
    setFeatView,
    setListCollapsed,
    showBonusGroup,
    showCharacterGroup,
    showEditHint,
  } = controller
  const [addChoice, setAddChoice] = useState<{ characterId: string; chooseSlot: boolean } | null>(
    null,
  )
  const addFeatButton = useRef<HTMLButtonElement>(null)
  const [asiPicker, setAsiPicker] = useState<AsiFeatPickerTarget | null>(null)
  const [removal, setRemoval] = useState<{
    character: Character
    name: string
    slot?: FeatClassSlot
    isAsi: boolean
    remove: () => void
  } | null>(null)
  const [skipRemovalWarning, setSkipRemovalWarning] = useState(false)
  const skipWarningId = useId()

  const openAsiPicker = (slot: FeatClassSlot) => {
    const current = useCharacterStore.getState().activeCharacter
    if (!current || current.id !== character?.id) return
    setAddChoice(null)
    setAsiPicker({ slot, character: current, catalog: useGameDataStore.getState().gameData })
  }
  const bonusFeatAction = bonusFeats.length ? 'Manage bonus feats' : 'Add bonus feats'
  const openAddFeat = () => {
    if (!character) return
    if (availableAsiSlots.length) setAddChoice({ characterId: character.id, chooseSlot: false })
    else setBonusModalOpen(true)
  }
  const requestRemoval = (
    name: string,
    remove: () => void,
    slot?: FeatClassSlot,
    isAsi = false,
  ) => {
    const current = useCharacterStore.getState().activeCharacter
    if (!current || current.id !== character?.id) return
    if (isConfirmationDismissed(REMOVE_FEAT_CONFIRMATION)) {
      remove()
      return
    }
    setSkipRemovalWarning(false)
    setRemoval({ character: current, name, slot, isAsi, remove })
  }

  const isFocusedFeat = (name: string, source: string, ownerKey?: string) =>
    searchParams.has('featOwner')
      ? !!ownerKey && ownerKey === focusedFeatOwnerKey
      : (readinessFocus?.startsWith(`feat:setup:${getEntityLookupKey(name, source)}:`) ?? false) ||
        (searchParams.get('focus') === 'feat' &&
          !!searchParams.get('source') &&
          getFeatSelectionKey({
            name: searchParams.get('feat') ?? '',
            source: searchParams.get('source') ?? '',
          }) === getFeatSelectionKey({ name, source }) &&
          isSelectedFeat(selectedFeat, name, source))
  const isSelectedFeatCard = (name: string, source: string, ownerKey?: string) =>
    isSelectedFeat(selectedFeat, name, source) &&
    (!selectedFeat?.ownerKey || selectedFeat.ownerKey === ownerKey)

  if (!character) {
    return <NoCharCard icon={<Star weight="duotone" />} noun="manage feats" />
  }

  return (
    <WorkspacePage className="p-3">
      <WorkspaceBody className="flex overflow-hidden">
        <SplitPane
          className="h-full overflow-visible"
          leftCollapsed={listCollapsed}
          rightCollapsed={detailCollapsed}
          onLeftCollapsedChange={setListCollapsed}
          onRightCollapsedChange={setDetailCollapsed}
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Feats"
          compactRightLabel="Feat details"
          rightFixedWidth="var(--workspace-master-width)"
          left={
            <>
              <WorkspacePaneHeader ariaLabel="Feat view">
                <div className="h-full min-w-0 flex-1 overflow-x-auto">
                  <div
                    className="inline-flex h-full min-w-max items-stretch gap-5"
                    role="tablist"
                    aria-label="Feat view"
                  >
                    {(
                      [
                        {
                          value: 'all',
                          label: 'All',
                          count: characterFeatCount + bonusFeats.length,
                        },
                        { value: 'character', label: 'Character', count: characterFeatCount },
                        { value: 'bonus', label: 'Bonus', count: bonusFeats.length },
                      ] as Array<{ value: FeatView; label: string; count: number }>
                    ).map(({ value, label, count }) => {
                      const active = featView === value
                      return (
                        <button
                          key={value}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setFeatView(value)}
                          className={cn(
                            'relative flex h-full cursor-pointer items-center gap-2 border-b-2 px-1 text-xs font-semibold transition-colors',
                            active
                              ? 'border-primary text-foreground'
                              : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                          )}
                        >
                          <span>{label}</span>
                          <span
                            className={cn(
                              'flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none',
                              'bg-primary/15 text-primary',
                            )}
                          >
                            {count}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
                <Button
                  size="sm"
                  className={cn('h-8 shrink-0 text-xs', detailCollapsed && '@min-[840px]:mr-16')}
                  ref={addFeatButton}
                  onClick={openAddFeat}
                >
                  <Plus aria-hidden />
                  {availableAsiSlots.length ? 'Add feat' : bonusFeatAction}
                </Button>
              </WorkspacePaneHeader>
              {/* Keep the grid sized to the viewport when the set of visible tiles changes. */}
              <ScrollArea className="flex-1 overflow-hidden [&_[data-slot=scroll-area-viewport]>div]:block!">
                <div className="w-full space-y-4 p-4">
                  <AnchoredHint
                    position={showEditHint ? hintPosition : null}
                    width={FEATS_HINT_WIDTH}
                    onDismiss={handleDismissEditHint}
                    dismissOnReferenceAction
                  >
                    You can revise a configured feat's choices here.
                  </AnchoredHint>

                  {/* Pending choice warnings */}
                  {hasPendingWarnings && featView !== 'bonus' && (
                    <div
                      data-slot="feat-warnings"
                      className="divide-y divide-warning/20 border-l-2 border-warning bg-warning/5"
                    >
                      {remainingASI > 0 && (
                        <div className="flex items-center gap-3 px-4 py-2.5">
                          <WarningCircle
                            className="h-4 w-4 text-warning flex-shrink-0"
                            weight="fill"
                          />
                          <div className="flex-1 min-w-0">
                            <span className="text-sm font-medium text-warning-foreground">
                              {remainingASI} ASI slot{remainingASI !== 1 ? 's' : ''} available
                            </span>
                            <span className="text-xs text-muted-foreground ml-2">
                              Use Add feat to fill a slot, or choose a stat increase on the Class
                              page.
                            </span>
                          </div>
                        </div>
                      )}
                      {pendingRacialChoices.length > 0 && (
                        <div className="flex items-center gap-3 px-4 py-2.5">
                          <WarningCircle
                            className="h-4 w-4 text-warning flex-shrink-0"
                            weight="fill"
                          />
                          <div className="flex-1 min-w-0">
                            <span className="text-sm font-medium text-warning-foreground">
                              {pendingRacialChoices.length} racial feat
                              {pendingRacialChoices.length !== 1 ? 's' : ''} pending
                            </span>
                            <span className="text-xs text-muted-foreground ml-2">
                              Visit the Race page to make your selection.
                            </span>
                          </div>
                        </div>
                      )}
                      {pendingOriginChoices.length > 0 && (
                        <div className="flex items-center gap-3 px-4 py-2.5">
                          <WarningCircle
                            className="h-4 w-4 text-warning flex-shrink-0"
                            weight="fill"
                          />
                          <div className="flex-1 min-w-0">
                            <span className="text-sm font-medium text-warning-foreground">
                              {pendingOriginChoices.length} origin feat
                              {pendingOriginChoices.length !== 1 ? 's' : ''} pending
                            </span>
                            <span className="text-xs text-muted-foreground ml-2">
                              Visit the Background page to make your selection.
                            </span>
                          </div>
                        </div>
                      )}
                      {pendingOptionCount > 0 && (
                        <div className="flex items-center gap-3 px-4 py-2.5">
                          <WarningCircle
                            className="h-4 w-4 text-warning flex-shrink-0"
                            weight="fill"
                          />
                          <div className="flex-1 min-w-0">
                            <span className="text-sm font-medium text-warning-foreground">
                              {pendingOptionCount}{' '}
                              {pendingOptionCount === 1 ? 'feat needs' : 'feats need'} setup
                            </span>
                            <span className="text-xs text-muted-foreground ml-2">
                              Use the highlighted Complete setup button on each feat.
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {(showCharacterGroup && hasCharacterSection) ||
                  (showBonusGroup && bonusFeats.length > 0) ? (
                    <div className="grid max-w-5xl grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] items-start gap-2.5">
                      {showCharacterGroup && (
                        <>
                          {(character.feats ?? []).map((feat) => {
                            const slot = getFeatClassSlot(feat)
                            const asiSlot =
                              slot &&
                              asiSlots.find(({ className, classSource, classLevel }) =>
                                isClassAsiFeatForSlot(slot, className, classSource, classLevel),
                              )
                            const featData = (feats as Feat5e[]).find(
                              (candidate) =>
                                getFeatSelectionKey(candidate) === getFeatSelectionKey(feat),
                            )
                            const isPending = pendingOptionFeatIds.has(feat.id)
                            const isConfigured = !isPending && !!feat.options
                            return (
                              <FeatDetailCard
                                key={feat.id}
                                feat={feat}
                                featData={featData}
                                characterSnapshot={characterSnapshot}
                                highlighted={isFocusedFeat(
                                  feat.name,
                                  feat.source,
                                  getFeatSetupFocusKey({ ...feat, selectionKind: 'ordinary' }),
                                )}
                                selected={isSelectedFeatCard(
                                  feat.name,
                                  feat.source,
                                  getFeatSetupFocusKey({ ...feat, selectionKind: 'ordinary' }),
                                )}
                                onSelect={(name, source) =>
                                  handleSelectFeat(
                                    name,
                                    source,
                                    getFeatSetupFocusKey({ ...feat, selectionKind: 'ordinary' }),
                                  )
                                }
                                grantedBy={
                                  slot
                                    ? `${asiSlot ? 'ASI · ' : ''}${formatFeatClassSlot(asiSlot ?? slot, character.classProgression)}`
                                    : undefined
                                }
                                onReplace={asiSlot ? () => openAsiPicker(asiSlot) : undefined}
                                onRemove={() =>
                                  requestRemoval(
                                    feat.name,
                                    () => handleRemoveFeat(feat),
                                    slot,
                                    !!asiSlot,
                                  )
                                }
                                onCompleteSetup={
                                  isPending
                                    ? () =>
                                        handleCompleteSetup(
                                          feat.name,
                                          feat.source,
                                          undefined,
                                          undefined,
                                          undefined,
                                          undefined,
                                          'ordinary',
                                          feat,
                                        )
                                    : undefined
                                }
                                onEditSetup={
                                  isConfigured
                                    ? () =>
                                        handleEditSetup(
                                          feat.name,
                                          feat.source,
                                          undefined,
                                          undefined,
                                          undefined,
                                          undefined,
                                          feat,
                                        )
                                    : undefined
                                }
                                optionsPending={isPending}
                                optionsConfigured={isConfigured}
                              />
                            )
                          })}
                          {classProgressionFeats.map(({ choice, feat }) => {
                            const featData = (feats as Feat5e[]).find(
                              (candidate) =>
                                getFeatSelectionKey(candidate) === getFeatSelectionKey(feat),
                            )
                            const needsOptions = !!featData && hasFeatOptions(featData)
                            return (
                              <FeatDetailCard
                                key={JSON.stringify([choice.id, getFeatSelectionKey(feat)])}
                                feat={feat}
                                featData={featData}
                                characterSnapshot={characterSnapshot}
                                highlighted={isFocusedFeat(
                                  feat.name,
                                  feat.source,
                                  getFeatSetupFocusKey({ ...feat, classFeatChoiceId: choice.id }),
                                )}
                                selected={isSelectedFeatCard(
                                  feat.name,
                                  feat.source,
                                  getFeatSetupFocusKey({ ...feat, classFeatChoiceId: choice.id }),
                                )}
                                onSelect={(name, source) =>
                                  handleSelectFeat(
                                    name,
                                    source,
                                    getFeatSetupFocusKey({
                                      ...feat,
                                      classFeatChoiceId: choice.id,
                                    }),
                                  )
                                }
                                grantedBy={`${choice.className}: ${choice.progressionName}`}
                                classFeatChoiceId={choice.id}
                                optionsPending={
                                  needsOptions &&
                                  !isSetupComplete(feat, feat.options, {
                                    classFeatChoiceId: choice.id,
                                  })
                                }
                                optionsConfigured={
                                  (!!feat.options ||
                                    feat.classSpellSetup ||
                                    !!getClassFeatureSpellSemantics(
                                      'feat',
                                      feat.name,
                                      feat.source,
                                    )) &&
                                  (!needsOptions ||
                                    isSetupComplete(feat, feat.options, {
                                      classFeatChoiceId: choice.id,
                                    }))
                                }
                                onCompleteSetup={handleCompleteSetup}
                                onEditSetup={handleEditSetup}
                              />
                            )
                          })}
                          {racialFixedFeats.map((granted) => (
                            <FeatDetailCard
                              key={`fixed-${granted.name}|${granted.source}|${granted.grantVariant ?? ''}|${granted.sourceLabel}`}
                              feat={{
                                id: `fixed-${granted.name}`,
                                name: granted.name,
                                source: granted.source,
                              }}
                              featData={granted.featData}
                              characterSnapshot={characterSnapshot}
                              selected={isSelectedFeatCard(
                                granted.name,
                                granted.source,
                                granted.ownerKey,
                              )}
                              highlighted={isFocusedFeat(
                                granted.name,
                                granted.source,
                                granted.ownerKey,
                              )}
                              onSelect={(name, source) =>
                                handleSelectFeat(name, source, granted.ownerKey)
                              }
                              grantedBy={granted.sourceDisplayLabel}
                              grantVariant={granted.grantVariant}
                              fixedGrant
                              grantVariantLabel={granted.variantLabel}
                              optionsPending={
                                !!granted.featData &&
                                hasFeatOptions(granted.featData, granted.sourceScoped) &&
                                !granted.optionsComplete
                              }
                              optionsConfigured={
                                granted.optionsSaved &&
                                (!granted.featData || granted.optionsComplete)
                              }
                              onCompleteSetup={handleCompleteSetup}
                              onEditSetup={handleEditSetup}
                            />
                          ))}
                          {resolvedRacialChoices.flatMap((choice) =>
                            getChoiceFeatSelections(choice).map((selection) => {
                              const data = (feats as Feat5e[]).find(
                                (feat) =>
                                  !!selection.source?.trim() &&
                                  getFeatSelectionKey(feat) === getFeatSelectionKey(selection),
                              )
                              const selectedName = data?.name ?? selection.name
                              const selectedSource = selection.source ?? data?.source ?? ''
                              const ownerKey = getFeatCardOwnerKey({
                                name: selectedName,
                                source: selectedSource,
                                provenanceChoiceId: choice.id,
                              })
                              const needsOptions = !!data && hasFeatOptions(data)
                              return (
                                <FeatDetailCard
                                  key={JSON.stringify([choice.id, getFeatSelectionKey(selection)])}
                                  feat={{
                                    id: `choice-${choice.id}-${selectedName}|${selectedSource}`,
                                    name: selectedName,
                                    source: selectedSource,
                                  }}
                                  featData={data}
                                  characterSnapshot={characterSnapshot}
                                  selected={isSelectedFeatCard(
                                    selectedName,
                                    selectedSource,
                                    ownerKey,
                                  )}
                                  highlighted={isFocusedFeat(
                                    selectedName,
                                    selectedSource,
                                    ownerKey,
                                  )}
                                  onSelect={(name, source) =>
                                    handleSelectFeat(name, source, ownerKey)
                                  }
                                  grantedBy={`${choice.sourceTag.sourceType}: ${getRacialSourceDisplayName(character, choice.sourceTag)}`}
                                  onRemove={() =>
                                    requestRemoval(selection.name, () =>
                                      handleRemoveGrantedChoice(
                                        choice.id,
                                        selection.name,
                                        selection.source,
                                      ),
                                    )
                                  }
                                  provenanceChoiceId={choice.id}
                                  optionsPending={
                                    needsOptions &&
                                    !isSetupComplete(selection, selection.options, {
                                      provenanceChoiceId: choice.id,
                                    })
                                  }
                                  optionsConfigured={
                                    !!selection.options &&
                                    (!needsOptions ||
                                      isSetupComplete(selection, selection.options, {
                                        provenanceChoiceId: choice.id,
                                      }))
                                  }
                                  onCompleteSetup={handleCompleteSetup}
                                  onEditSetup={handleEditSetup}
                                />
                              )
                            }),
                          )}
                          {originFixedFeats.map((granted) => (
                            <FeatDetailCard
                              key={`fixed-${granted.name}|${granted.source}|${granted.grantVariant ?? ''}|${granted.sourceLabel}`}
                              feat={{
                                id: `fixed-${granted.name}`,
                                name: granted.name,
                                source: granted.source,
                              }}
                              featData={granted.featData}
                              characterSnapshot={characterSnapshot}
                              selected={isSelectedFeatCard(
                                granted.name,
                                granted.source,
                                granted.ownerKey,
                              )}
                              highlighted={isFocusedFeat(
                                granted.name,
                                granted.source,
                                granted.ownerKey,
                              )}
                              onSelect={(name, source) =>
                                handleSelectFeat(name, source, granted.ownerKey)
                              }
                              grantedBy={granted.sourceDisplayLabel}
                              grantVariant={granted.grantVariant}
                              fixedGrant
                              grantVariantLabel={granted.variantLabel}
                              optionsPending={
                                !!granted.featData &&
                                hasFeatOptions(granted.featData, granted.sourceScoped) &&
                                !granted.optionsComplete
                              }
                              optionsConfigured={
                                granted.optionsSaved &&
                                (!granted.featData || granted.optionsComplete)
                              }
                              onCompleteSetup={handleCompleteSetup}
                              onEditSetup={handleEditSetup}
                              isOrigin
                            />
                          ))}
                          {resolvedOriginChoices.flatMap((choice) =>
                            getChoiceFeatSelections(choice).map((selection) => {
                              const data = getChoiceFeatData(choice, selection)
                              const selectedName = data?.name ?? selection.name
                              const selectedSource = selection.source ?? data?.source ?? ''
                              const ownerKey = getFeatCardOwnerKey({
                                name: selectedName,
                                source: selectedSource,
                                provenanceChoiceId: choice.id,
                              })
                              const needsOptions = !!data && hasFeatOptions(data)
                              return (
                                <FeatDetailCard
                                  key={JSON.stringify([choice.id, getFeatSelectionKey(selection)])}
                                  feat={{
                                    id: `choice-${choice.id}-${selectedName}|${selectedSource}`,
                                    name: selectedName,
                                    source: selectedSource,
                                  }}
                                  featData={data}
                                  characterSnapshot={characterSnapshot}
                                  selected={isSelectedFeatCard(
                                    selectedName,
                                    selectedSource,
                                    ownerKey,
                                  )}
                                  highlighted={isFocusedFeat(
                                    selectedName,
                                    selectedSource,
                                    ownerKey,
                                  )}
                                  onSelect={(name, source) =>
                                    handleSelectFeat(name, source, ownerKey)
                                  }
                                  grantedBy={`${choice.sourceTag.sourceType}: ${getRacialSourceDisplayName(character, choice.sourceTag)}`}
                                  onRemove={() =>
                                    requestRemoval(selection.name, () =>
                                      handleRemoveGrantedChoice(
                                        choice.id,
                                        selection.name,
                                        selection.source,
                                      ),
                                    )
                                  }
                                  provenanceChoiceId={choice.id}
                                  optionsPending={
                                    needsOptions &&
                                    !isSetupComplete(selection, selection.options, {
                                      provenanceChoiceId: choice.id,
                                    })
                                  }
                                  optionsConfigured={
                                    !!selection.options &&
                                    (!!data || !isExactOriginFeatChoice(choice)) &&
                                    (!needsOptions ||
                                      isSetupComplete(selection, selection.options, {
                                        provenanceChoiceId: choice.id,
                                      }))
                                  }
                                  onCompleteSetup={handleCompleteSetup}
                                  onEditSetup={handleEditSetup}
                                  isOrigin
                                />
                              )
                            }),
                          )}
                        </>
                      )}
                      {showBonusGroup &&
                        bonusFeats.map((feat) => {
                          const featData = (feats as Feat5e[]).find(
                            (entry) => getFeatSelectionKey(entry) === getFeatSelectionKey(feat),
                          )
                          const isPending = pendingOptionBonusFeatIds.has(getFeatSelectionKey(feat))
                          const isConfigured = !isPending && !!feat.options
                          return (
                            <FeatDetailCard
                              key={feat.id}
                              feat={feat}
                              featData={featData}
                              characterSnapshot={characterSnapshot}
                              highlighted={isFocusedFeat(
                                feat.name,
                                feat.source,
                                getFeatSetupFocusKey({ ...feat, selectionKind: 'bonus' }),
                              )}
                              selected={isSelectedFeatCard(
                                feat.name,
                                feat.source,
                                getFeatSetupFocusKey({ ...feat, selectionKind: 'bonus' }),
                              )}
                              onSelect={(name, source) =>
                                handleSelectFeat(
                                  name,
                                  source,
                                  getFeatSetupFocusKey({ ...feat, selectionKind: 'bonus' }),
                                )
                              }
                              onRemove={() =>
                                requestRemoval(feat.name, () =>
                                  handleRemoveBonusFeat(feat.name, feat.source),
                                )
                              }
                              onCompleteSetup={isPending ? handleCompleteBonusSetup : undefined}
                              onEditSetup={isConfigured ? handleEditBonusSetup : undefined}
                              optionsPending={isPending}
                              optionsConfigured={isConfigured}
                              isBonus
                            />
                          )
                        })}
                    </div>
                  ) : (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      {featView === 'bonus' ? 'No bonus feats yet.' : 'No feats yet.'}
                    </p>
                  )}
                </div>
              </ScrollArea>
              <div className="border-t border-border px-4 pb-4">
                <SourcesAccordion
                  sectionId="feats"
                  title="Sources"
                  rows={getSourcesRowsBySection('feats')}
                />
              </div>
            </>
          }
          right={
            <FeatDetailsInspector
              featName={activeFeatName}
              featData={activeFeatData}
              characterSnapshot={characterSnapshot}
            />
          }
        />
      </WorkspaceBody>

      <Dialog
        open={addChoice?.characterId === character.id}
        onOpenChange={(open) => {
          if (!open) setAddChoice(null)
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{addChoice?.chooseSlot ? 'Choose an ASI slot' : 'Add feat'}</DialogTitle>
            <DialogDescription>
              {addChoice?.chooseSlot
                ? 'Choose the class and level that grant this feat.'
                : 'Use an earned Ability Score Improvement slot or manage your bonus feats.'}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-56 space-y-2 overflow-y-auto">
            {addChoice?.chooseSlot ? (
              availableAsiSlots.map((slot) => (
                <Button
                  key={JSON.stringify([slot.className, slot.classSource, slot.classLevel])}
                  variant="outline"
                  className="w-full justify-start"
                  onClick={() => openAsiPicker(slot)}
                >
                  {formatFeatClassSlot(slot)}
                  <span className="ml-auto text-xs text-muted-foreground">{slot.classSource}</span>
                </Button>
              ))
            ) : (
              <>
                <Button
                  className="w-full"
                  disabled={!availableAsiSlots.length}
                  onClick={() => {
                    if (availableAsiSlots.length === 1) openAsiPicker(availableAsiSlots[0])
                    else setAddChoice({ characterId: character.id, chooseSlot: true })
                  }}
                >
                  Choose an ASI feat
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    setAddChoice(null)
                    setBonusModalOpen(true)
                  }}
                >
                  {bonusFeatAction}
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {asiPicker && (
        <AsiFeatPicker
          target={asiPicker}
          fallbackFocusRef={addFeatButton}
          onClose={() => setAsiPicker(null)}
          onSave={() => setFeatView((view) => (view === 'bonus' ? 'character' : view))}
        />
      )}

      <AlertDialog
        open={removal?.character.id === character.id}
        onOpenChange={(open) => {
          if (!open) setRemoval(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removal?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {removal?.slot ? (
                <>
                  This removes the feat and frees the class slot at{' '}
                  {formatFeatClassSlot(removal.slot, removal.character.classProgression)}.
                  {removal.isAsi &&
                    ' Use Add feat to fill the ASI slot or choose a stat increase on the Class page.'}
                </>
              ) : (
                'This removes the feat and the benefits from this selection.'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex items-center gap-2">
            <Checkbox
              id={skipWarningId}
              checked={skipRemovalWarning}
              onCheckedChange={(checked) => setSkipRemovalWarning(checked === true)}
            />
            <Label htmlFor={skipWarningId}>Don’t warn me again</Label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (removal?.character !== useCharacterStore.getState().activeCharacter) return
                if (skipRemovalWarning) dismissConfirmation(REMOVE_FEAT_CONFIRMATION)
                removal?.remove()
              }}
            >
              Remove feat
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bonus feat modal — no selection limit */}
      <FeatSelectionModal
        open={bonusModalOpen}
        title={bonusFeatAction}
        onOpenChange={setBonusModalOpen}
        fallbackFocusRef={addFeatButton}
        feats={bonusModalFeats}
        maxSelections={Number.POSITIVE_INFINITY}
        initialSelectedIds={bonusInitialSelectedIds}
        characterSnapshot={characterSnapshot}
        requirePrerequisites={({ name, source }) => hasStrictFeatPrerequisite(name, source)}
        onConfirm={handleBonusModalConfirm}
      />

      {/* Feat options wizard — opened via "Complete setup" on a pending feat */}
      {featOptionsTarget && (
        <FeatOptionsModal
          open={true}
          onOpenChange={(isOpen) => {
            if (!isOpen) setFeatOptionsTarget(null)
          }}
          feat={featOptionsTarget}
          fixedSpellcastingClass={featOptionsTarget.fixedSpellcastingClass}
          proficientSkillNames={proficientSkillNames}
          initialSelections={featOptionsTarget.initialOptions}
          optionTarget={featOptionsTarget}
          onClear={featOptionsTarget.initialOptions ? handleFeatOptionsClear : undefined}
          onFinish={handleFeatOptionsFinish}
          onDismiss={() => setFeatOptionsTarget(null)}
        />
      )}

      {/* Edit feat options confirmation dialog */}
      <AlertDialog
        open={!!featEditCandidate}
        onOpenChange={(open) => {
          if (!open) setFeatEditCandidate(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Edit feat setup?</AlertDialogTitle>
            <AlertDialogDescription>
              Changing spell or proficiency selections may affect your prepared spells. Your current
              choices will be replaced. Continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleEditConfirm}>Continue</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Feat options wizard — opened after confirming Edit feat options */}
      {featEditTarget && (
        <FeatOptionsModal
          open={true}
          onOpenChange={(isOpen) => {
            if (!isOpen) setFeatEditTarget(null)
          }}
          feat={featEditTarget.feat5e}
          fixedSpellcastingClass={featEditTarget.feat5e.fixedSpellcastingClass}
          proficientSkillNames={proficientSkillNames}
          initialSelections={featEditTarget.priorOptions}
          optionTarget={featEditTarget.feat5e}
          onClear={handleEditClear}
          onFinish={handleEditFinish}
          onDismiss={() => setFeatEditTarget(null)}
        />
      )}
    </WorkspacePage>
  )
}
