import { MagicWand, Star } from '@phosphor-icons/react'
import { useLayoutEffect, useMemo, useState } from 'react'
import { useChoiceDetails } from '@/components/character/ChoiceDetails'
import {
  CreatorChoicePill,
  CreatorSpellPills,
  RaceChoiceRow,
} from '@/components/character/RaceChoiceRow'
import {
  getCreatorFeatSetupStatus,
  hasReachableFeatSetup,
} from '@/components/character/wizard/creatorChoiceGroups'
import { ManagedSpellConfirmationDialog } from '@/components/modals/ManagedSpellConfirmationDialog'
import { Button } from '@/components/ui/button'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useClassChoiceFeatureCatalogs } from '@/hooks/character/useClassChoiceFeatureCatalogs'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useClassLookup } from '@/hooks/data/useGameData'
import { isArcanaCastingFeat } from '@/lib/5etools/arcanaFeatSpellRules'
import {
  getProgressiveChoiceGainCount,
  getProgressiveChoiceReviewLevel,
  getRequiredChoiceSelectionCount,
} from '@/lib/5etools/classChoiceNormalization'
import { getSelectedSubclassData } from '@/lib/5etools/classData'
import { findClassReference } from '@/lib/5etools/classReference'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { isRevisedInvocationPoolId } from '@/lib/5etools/revisedInvocationPoolIdentity'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { getAbilityScoreCap, getASILevelsFromClass } from '@/lib/calculations/gameRules'
import { checkAllPrerequisites } from '@/lib/calculations/prerequisites'
import { formatSpellReference } from '@/lib/calculations/spellIdentity'
import { getOrdinalForm } from '@/lib/calculations/spellUtils'
import {
  type ClassChoiceOptionView,
  getClassChoiceOptionKey,
  isClassChoiceOptionEligible,
  isClassChoiceOptionEligibleInDraft,
} from '@/lib/character/classChoiceOptions'
import { hasClassFeatSpellSetup } from '@/lib/character/classFeatChoices'
import { EPIC_BOON_LEVEL } from '@/lib/character/epicBoonSlots'
import {
  getManagedClassSpellFeatureLabel,
  getManagedClassSpellOwnerEntry,
  managedClassSpellId,
} from '@/lib/character/managedClassSpellIdentity'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import {
  getClassLevelSpellReplacementOffers,
  getManagedClassSpellPool,
} from '@/lib/character/managedClassSpells'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { classChoiceReadinessId } from '@/lib/navigation/readinessFocus'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { validateClassChoices } from '@/lib/readiness/classReadiness'
import { AsiPickerDialog } from '@/pages/build/class/components/AsiPickerDialog'
import { ClassChoiceSelectionModal } from '@/pages/build/class/components/ClassChoiceSelectionModal'
import { ManagedClassSpellsDialog } from '@/pages/build/class/components/ManagedClassSpellsDialog'
import { useClassAsiFeatController } from '@/pages/build/class/hooks/useClassAsiFeatController'
import { useClassChoiceController } from '@/pages/build/class/hooks/useClassChoiceController'
import { useClassSpellChoiceController } from '@/pages/build/class/hooks/useClassSpellChoiceController'
import { getCreatorClassSpellStatus } from '@/pages/build/class/model/creatorClassSpellStatus'
import { classSpellPickerLabel, isEarnedSpellChoice } from '@/pages/build/class/model/levelsUtils'
import { getClassChoiceGainCount } from '@/pages/build/class/model/pageUtils'
import { toast } from '@/store/notificationToast'
import type { OptionalFeatureLike } from '@/types/5etools'
import type { Character, CharacterClassEntry } from '@/types/character'
import { FeatOptionsModal } from './FeatOptionsModal'
import { FeatSelectionModal } from './FeatSelectionModal'
import { GuidedLevelUpItem } from './GuidedLevelUpItem'

export function GuidedLevelChoices({
  character,
  entry,
  onAvailabilityChange,
  onEmpty,
}: {
  character: Character
  entry: CharacterClassEntry
  onAvailabilityChange?: (available: boolean) => void
  onEmpty?: () => void
}) {
  const gameData = useFilteredGameData()
  const showDetails = useChoiceDetails()
  const {
    classes,
    creatures,
    feats,
    items,
    itemsBase,
    itemMasteries,
    optionalfeatures,
    races,
    spells,
  } = gameData
  const featureCatalogs = useClassChoiceFeatureCatalogs()
  const classLookup = useClassLookup()
  const calculation = useCharacterCalculationContext(character)
  const spellDetails = (reference: string) =>
    calculation && resolveSpellReference(reference, calculation.lookups.primary.spellsByKey ?? {})
  const rules = findClassReference(entry, classes)
  const subclass = getSelectedSubclassData(rules, entry)
  const level = entry.levels
  const catalogs = useMemo(
    () => ({
      ...featureCatalogs,
      creatures,
      feats,
      items,
      itemsBase,
      itemMasteries,
      optionalFeatures: optionalfeatures as OptionalFeatureLike[],
      weaponProficiencies:
        calculation?.character.proficiencies.weapons ?? character.proficiencies.weapons,
    }),
    [
      featureCatalogs,
      creatures,
      feats,
      items,
      itemsBase,
      itemMasteries,
      optionalfeatures,
      calculation,
      character.proficiencies.weapons,
    ],
  )
  const asi = useClassAsiFeatController({
    character,
    viewingClass: entry.name,
    viewingClassSource: entry.source,
    classLookup,
    feats,
  })
  const choices = useClassChoiceController({
    character,
    viewingClassData: rules,
    viewingClassEntry: entry,
    viewingSubclassData: subclass,
    viewingClassLevel: level,
    knownWarlockCantrips: calculation?.classChoices.prerequisites.knownWarlockCantrips,
    includeClassFeatureVariants: character.variantRules?.optionalClassFeatures,
    catalogs,
    races,
    configurationPaused: !!asi.optionsPendingFeat,
    onFeatOptionsRequired: (feat, choiceId) =>
      asi.setOptionsPendingFeat({ ...feat, classFeatChoiceId: choiceId }),
  })
  const casting = useClassSpellChoiceController(rules, subclass)
  const [spellPicker, setSpellPicker] = useState<'spells' | 'replacement' | null>(null)
  const boon = level === EPIC_BOON_LEVEL ? asi.epicBoonSlot : undefined
  const earned = choices.choices.filter(
    (choice) =>
      choice.id !== boon?.choiceId &&
      (choice.level === level || (getClassChoiceGainCount(choice, level) ?? 0) > 0),
  )
  const hasAsi = getASILevelsFromClass(rules).includes(level) || !!boon
  const abilityChoice =
    boon?.asi ?? asi.appliedAsiChoicesForClass.find((row) => row.level === level)
  const chosenFeat = boon?.feat ?? asi.classAsiFeats.find((feat) => feat.classLevel === level)
  const featRules =
    chosenFeat &&
    feats.find((feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(chosenFeat))
  const spellGain = casting.choicesByLevel.get(level)
  const pendingFeat = asi.optionsPendingFeat
  const creator = !!onAvailabilityChange
  const incomplete = useMemo(
    () =>
      new Set(
        creator && calculation
          ? validateClassChoices(character, calculation, catalogs).map((issue) => issue.id)
          : [],
      ),
    [creator, character, calculation, catalogs],
  )
  const meetsPrerequisites = (view: ClassChoiceOptionView) =>
    checkAllPrerequisites(view, asi.characterSnapshot, {
      className: entry.name,
      classSource: entry.source,
    }).met
  const actionable = earned.filter(
    (choice) =>
      (choices.optionViewsByChoiceId.get(choice.id) ?? []).some(
        (view) => isClassChoiceOptionEligible(view) && meetsPrerequisites(view),
      ) || (choices.selectedViewsByChoiceId.get(choice.id)?.length ?? 0) > 0,
  )
  const pendingChoiceIds = new Set(
    actionable
      .filter((choice) => {
        if (
          creator &&
          calculation &&
          character.classFeatChoices
            ?.find((row) => row.id === choice.id)
            ?.feats.some((selected) => {
              const feat = feats.find(
                (row) => getFeatSelectionKey(row) === getFeatSelectionKey(selected),
              )
              return (
                !!feat &&
                hasFeatOptions(feat) &&
                !hasClassFeatSpellSetup(character, choice.id, feat.name, feat.source) &&
                hasReachableFeatSetup(
                  character,
                  calculation.character,
                  { ...feat, classFeatChoiceId: choice.id },
                  feat,
                  gameData,
                  calculation.lookups.primary,
                  calculation.abilityScores.total,
                )
              )
            })
        )
          return true
        if (!incomplete.has(classChoiceReadinessId(choice.id))) return false
        const selected = choices.selectedViewsByChoiceId.get(choice.id) ?? []
        if (selected.some((view) => view.setupComplete === false)) return true
        const picked = new Set(selected.map(({ reference }) => getClassChoiceOptionKey(reference)))
        return (choices.optionViewsByChoiceId.get(choice.id) ?? []).some(
          (view) =>
            isClassChoiceOptionEligibleInDraft(view, picked) &&
            meetsPrerequisites(view) &&
            !picked.has(getClassChoiceOptionKey(view.reference)),
        )
      })
      .map(({ id }) => id),
  )
  const spellStatus = useMemo(() => {
    if (!calculation) return { available: !!spellGain, pending: false, complete: false }
    return getCreatorClassSpellStatus(character, entry, calculation, !creator)
  }, [calculation, spellGain, entry, character, creator])
  const replacementSlots = useMemo(() => {
    if (creator || !calculation) return []
    const { catalogs, prerequisites, spellContext } = calculation.classChoices
    const ordinary = getClassLevelSpellReplacementOffers(
      character,
      entry,
      spellContext,
      calculation.managedClassSpellStatuses,
    )
    if (!spellGain?.canSwap) return ordinary
    const bonus = getManagedClassSpellSlots(entry, character, catalogs, prerequisites).filter(
      (slot) =>
        slot[1] === 'subclass-spell-replacement' &&
        slot[3] === level &&
        (character.managedClassSpellChoices?.some(
          (choice) => managedClassSpellId(choice.slot) === managedClassSpellId(slot),
        ) ||
          getManagedClassSpellPool(character, slot, spellContext).spells.length > 0),
    )
    return [...ordinary, ...bonus]
  }, [calculation, character, creator, entry, level, spellGain])
  const hasSeparateSpellEdits =
    !creator && (spellGain?.canTranscribeRituals || spellGain?.spellbookSpecialty)
  const guidedAsiComplete =
    !!abilityChoice ||
    (!!chosenFeat &&
      !!featRules &&
      (!hasFeatOptions(featRules) ||
        (!!calculation &&
          getCreatorFeatSetupStatus(
            character,
            calculation.character,
            { ...chosenFeat, selectionKind: 'ordinary' },
            featRules,
            feats,
            calculation.classChoices.catalogs,
            calculation.lookups.primary,
            calculation.abilityScores.total,
          ).complete)))
  const showSpells = spellStatus.available || !!hasSeparateSpellEdits
  const available = actionable.length > 0 || hasAsi || showSpells || replacementSlots.length > 0
  useLayoutEffect(() => {
    onAvailabilityChange?.(available)
    if (!available) onEmpty?.()
  }, [available, onAvailabilityChange, onEmpty])
  const spellsChosen = (calculation?.managedClassSpellStatuses ?? []).filter(
    ({ choice }) =>
      choice.slot[1] !== 'subclass-spell-replacement' &&
      choice.slot[1] !== 'class-level-spell-replacement' &&
      choice.slot[3] === level &&
      getManagedClassSpellOwnerEntry(choice.slot, [entry]),
  )
  const spellPills = spellsChosen.map(({ active, choice, reason }) => {
    const { slot, target } = choice
    const spellLabel =
      !active ||
      spellsChosen.some(
        ({ choice: other }) =>
          other.target.name === target.name && other.target.source !== target.source,
      )
        ? `${target.name} (${target.source})`
        : target.name
    const details = active && spellDetails(formatSpellReference(target.name, target.source))
    const specialty = slot[1] === 'class-spellbook-specialty'
    const label = specialty
      ? `${spellLabel} · ${getManagedClassSpellFeatureLabel(slot) ?? 'Spellbook specialty'}`
      : spellLabel
    return (
      <CreatorChoicePill
        key={managedClassSpellId(slot)}
        action={
          showDetails && details
            ? {
                label: 'View ' + spellLabel + ' details',
                onClick: () => showDetails({ ...details, entries: details.entries ?? [] }),
              }
            : undefined
        }
        description={
          active
            ? `Source ${target.source}`
            : (reason ?? 'This saved spell is currently unavailable.')
        }
        remove={
          creator || specialty
            ? undefined
            : {
                label: `Remove ${label}`,
                onClick: () => {
                  try {
                    casting.finishClassSpellChoices([{ slot, expected: choice }])
                  } catch (error) {
                    toast.error(
                      error instanceof Error ? error.message : 'Could not remove spell.',
                      { history: { title: 'Could not remove spell.' } },
                    )
                  }
                },
              }
        }
      >
        {active ? label : `${label} · Unavailable`}
      </CreatorChoicePill>
    )
  })
  const spellActions = (spellsChosen.length > 0 ||
    !spellStatus.complete ||
    hasSeparateSpellEdits) && (
    <Button size="sm" variant="outline" onClick={() => setSpellPicker('spells')}>
      {classSpellPickerLabel(
        spellGain,
        spellsChosen.some(({ choice }) => isEarnedSpellChoice(choice.slot)),
        'separate',
      )}
    </Button>
  )
  const spellDetail =
    spellGain &&
    [
      spellGain.cantrips > 0 &&
        `${spellGain.cantrips} ${spellGain.cantrips === 1 ? 'cantrip' : 'cantrips'}`,
      spellGain.spells > 0 &&
        `${spellGain.spells} ${spellGain.spells === 1 ? 'spell' : 'spells'}${spellGain.maxSpellLevel > 0 ? ` (up to ${getOrdinalForm(spellGain.maxSpellLevel)} level)` : ''}`,
      spellGain.savantSpellbook?.name,
      spellGain.spellbookSpecialty?.name,
      spellGain.canTranscribeRituals && 'Transcribe rituals',
    ]
      .filter(Boolean)
      .join(' · ')

  const abilityTitle = boon ? 'Epic Boon' : 'Ability scores or feat'
  const abilityValue =
    abilityChoice &&
    Object.entries(abilityChoice.abilityChanges)
      .map(([ability, value]) => `${formatProficiencyLabel(ability)} +${value}`)
      .join(', ')
  const featSummary = chosenFeat && (
    <>
      <CreatorChoicePill
        action={
          showDetails && featRules
            ? {
                label: 'View ' + chosenFeat.name + ' details',
                onClick: () => showDetails({ ...featRules, entries: featRules.entries ?? [] }),
              }
            : undefined
        }
        description={chosenFeat.source ? `Source ${chosenFeat.source}` : undefined}
        remove={{
          label: `Remove ${chosenFeat.name}`,
          onClick: () => asi.clearFeatSelection(level),
        }}
      >
        {chosenFeat.name}
      </CreatorChoicePill>
      <CreatorSpellPills
        spells={chosenFeat.options?.spells}
        resolveDetails={spellDetails}
        onChange={
          !creator &&
          !boon &&
          featRules &&
          chosenFeat.options &&
          !isArcanaCastingFeat(featRules.name, featRules.source)
            ? (spellsSelected) =>
                asi.commitFeatWithOptions(
                  {
                    ...chosenFeat,
                    ...featRules,
                    selectionKind: 'ordinary',
                    initialOptions: chosenFeat.options,
                  },
                  { ...chosenFeat.options, spells: spellsSelected },
                  spells,
                )
            : undefined
        }
      />
    </>
  )
  const showFeatAction = !abilityChoice && (!boon || boon.current)
  const showAsiAction = !chosenFeat && (!boon || boon.allowsAsi)
  const showFeatOptions = featRules && hasFeatOptions(featRules)
  const abilityActions = (showAsiAction || showFeatAction || abilityChoice || showFeatOptions) && (
    <>
      {showAsiAction && (
        <Button size="sm" variant="outline" onClick={() => asi.setAsiPickerLevel(level)}>
          {abilityChoice ? 'Reassign bonuses' : 'Assign bonuses'}
        </Button>
      )}
      {showFeatAction && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            asi.setFeatPickerLevel(level)
            asi.setFeatPickerOpen(true)
          }}
        >
          {chosenFeat ? 'Change feat' : 'Choose feat'}
        </Button>
      )}
      {abilityChoice && (
        <Button size="sm" variant="ghost" onClick={() => asi.resetAsi(level)}>
          Clear choice
        </Button>
      )}
      {showFeatOptions && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (boon) asi.editEpicBoonOptions()
            else
              asi.setOptionsPendingFeat({ ...chosenFeat, ...featRules, selectionKind: 'ordinary' })
          }}
        >
          Edit feat options
        </Button>
      )}
    </>
  )

  return (
    <div className={creator ? 'min-w-0' : '@container space-y-4'}>
      {actionable.length > 0 && (
        <section>
          {!creator && <h3 className="mb-1 text-sm font-semibold">Features & choices</h3>}
          <ul className={creator ? undefined : 'space-y-2'}>
            {actionable.map((choice) => {
              const progressive = getProgressiveChoiceGainCount(choice, level)
              const views = choices.selectedViewsByChoiceId.get(choice.id) ?? []
              const selection = character.classChoiceSelections?.find(
                (row) => row.choiceId === choice.id,
              )
              const pickedViews = progressive
                ? views.filter((view) => {
                    if (choice.kind === 'psionic' && 'slotLevel' in view.reference)
                      return view.reference.slotLevel === level
                    return selection?.selected.some(
                      (option) =>
                        getClassChoiceOptionKey(option) ===
                          getClassChoiceOptionKey(view.reference) &&
                        getProgressiveChoiceReviewLevel(choice, option.slotLevel, level) === level,
                    )
                  })
                : views
              const picked = pickedViews.length
              const count = progressive || getRequiredChoiceSelectionCount(choice, level)
              const complete =
                count > 0 &&
                pickedViews.filter(isClassChoiceOptionEligible).length >= count &&
                !pickedViews.some((view) => view.setupComplete === false)
              // Compound setups keep their dedicated editor. An ordinary pill represents one saved pick.
              const independentlyRemovable =
                !!selection &&
                !selection.favoredEnemy &&
                !selection.proficiencyAtGain &&
                !isRevisedInvocationPoolId(choice.id) &&
                choice.kind !== 'creature' &&
                choice.kind !== 'psionic'
              const removableKeys = new Set(
                independentlyRemovable
                  ? selection.selected
                      .map(getClassChoiceOptionKey)
                      .filter(
                        (key, index, keys) =>
                          index === keys.indexOf(key) && index === keys.lastIndexOf(key),
                      )
                  : [],
              )
              const featOptions =
                character.classFeatChoices
                  ?.find((row) => row.id === choice.id)
                  ?.feats.flatMap((selected) => {
                    const feat = feats.find(
                      (row) => getFeatSelectionKey(row) === getFeatSelectionKey(selected),
                    )
                    return feat && hasFeatOptions(feat) ? [{ feat, options: selected.options }] : []
                  }) ?? []
              const choicePending = pendingChoiceIds.has(choice.id)
              const controls = (
                <>
                  {featOptions.map(({ feat }) => (
                    <Button
                      key={getFeatSelectionKey(feat)}
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        asi.setOptionsPendingFeat({ ...feat, classFeatChoiceId: choice.id })
                      }
                    >
                      Edit {feat.name} options
                    </Button>
                  ))}
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`${picked ? 'Change' : 'Choose'} ${choice.label}`}
                    onClick={() =>
                      choices.open(choice, progressive === undefined ? undefined : level)
                    }
                  >
                    {picked ? 'Change' : 'Choose'}
                  </Button>
                </>
              )
              const picks = (pickedViews.length > 0 ||
                featOptions.some(({ options }) => options?.spells?.length)) && (
                <>
                  {pickedViews.map((view) => {
                    const { reference, selectionKey, displayLabel } = view
                    const key = getClassChoiceOptionKey(reference)
                    const label =
                      displayLabel ??
                      (choice.kind === 'proficiency'
                        ? formatProficiencyLabel(reference.name)
                        : reference.name)
                    return (
                      <CreatorChoicePill
                        key={selectionKey ?? key}
                        action={
                          showDetails && view.entries?.length
                            ? {
                                label: 'View ' + label + ' details',
                                onClick: () =>
                                  showDetails({
                                    name: label,
                                    source: reference.source,
                                    entries: view.entries ?? [],
                                  }),
                              }
                            : undefined
                        }
                        description={reference.source ? `Source ${reference.source}` : undefined}
                        remove={
                          isClassChoiceOptionEligible(view) && removableKeys.has(key)
                            ? {
                                label: `Remove ${label}`,
                                onClick: () =>
                                  choices.removeOption(
                                    choice,
                                    key,
                                    progressive === undefined ? undefined : level,
                                  ),
                              }
                            : undefined
                        }
                      >
                        {label}
                      </CreatorChoicePill>
                    )
                  })}
                  {featOptions.map(({ feat, options }) => (
                    <CreatorSpellPills
                      key={getFeatSelectionKey(feat)}
                      spells={options?.spells}
                      resolveDetails={spellDetails}
                      onChange={
                        !creator && options && !isArcanaCastingFeat(feat.name, feat.source)
                          ? (spellsSelected) =>
                              asi.commitFeatWithOptions(
                                { ...feat, classFeatChoiceId: choice.id, initialOptions: options },
                                { ...options, spells: spellsSelected },
                                spells,
                              )
                          : undefined
                      }
                    />
                  ))}
                </>
              )
              const row = {
                title: choice.label,
                pending: choicePending,
                complete,
              }
              return (
                <li key={choice.id}>
                  {creator ? (
                    <RaceChoiceRow title={row.title} pending={choicePending} complete={complete}>
                      {picks}
                      {controls}
                    </RaceChoiceRow>
                  ) : (
                    <GuidedLevelUpItem
                      {...row}
                      pending={
                        choicePending ||
                        (!!calculation &&
                          featOptions.some(
                            ({ feat }) =>
                              !getCreatorFeatSetupStatus(
                                character,
                                calculation.character,
                                { ...feat, classFeatChoiceId: choice.id },
                                feat,
                                feats,
                                calculation.classChoices.catalogs,
                                calculation.lookups.primary,
                                calculation.abilityScores.total,
                              ).complete,
                          ))
                      }
                      summary={picks && <div className="flex flex-wrap gap-2">{picks}</div>}
                    >
                      {controls}
                    </GuidedLevelUpItem>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {hasAsi &&
        (creator ? (
          <RaceChoiceRow
            title={boon ? abilityTitle : 'Ability Score Improvement'}
            complete={guidedAsiComplete}
          >
            {abilityValue && <CreatorChoicePill>{abilityValue}</CreatorChoicePill>}
            {featSummary}
            {abilityActions}
          </RaceChoiceRow>
        ) : (
          <GuidedLevelUpItem
            title={abilityTitle}
            detail={!boon && 'Choose an ability score increase or a feat'}
            icon={<Star className="size-4" weight="duotone" aria-hidden />}
            complete={guidedAsiComplete}
            summary={
              abilityValue || featSummary ? (
                <div className="flex flex-wrap gap-2">
                  {abilityValue && <CreatorChoicePill>{abilityValue}</CreatorChoicePill>}
                  {featSummary}
                </div>
              ) : undefined
            }
          >
            {abilityActions}
          </GuidedLevelUpItem>
        ))}
      {showSpells &&
        (creator ? (
          <RaceChoiceRow
            title="Spells"
            pending={spellStatus.pending}
            complete={spellStatus.complete}
          >
            {spellPills}
            {spellActions}
          </RaceChoiceRow>
        ) : (
          <GuidedLevelUpItem
            title="Spells"
            detail={spellDetail || 'Review spells at this level'}
            icon={<MagicWand className="size-4" weight="duotone" aria-hidden />}
            pending={spellStatus.pending}
            complete={spellStatus.complete}
            summary={
              spellPills.length > 0 && <div className="flex flex-wrap gap-2">{spellPills}</div>
            }
          >
            {spellActions}
          </GuidedLevelUpItem>
        ))}

      {replacementSlots.length > 0 && (
        <GuidedLevelUpItem
          title="Spell replacement"
          detail="Replace a previously learned spell with a different one."
          icon={<MagicWand className="size-4" weight="duotone" aria-hidden />}
        >
          <Button size="sm" variant="outline" onClick={() => setSpellPicker('replacement')}>
            Choose spell
          </Button>
        </GuidedLevelUpItem>
      )}
      {choices.activeChoice && (
        <ClassChoiceSelectionModal
          key={JSON.stringify([
            choices.activeChoice.id,
            choices.activeRemovalOnly,
            choices.activeGainLevel,
          ])}
          choice={choices.activeChoice}
          removalOnly={choices.activeRemovalOnly}
          options={choices.activeOptionViews}
          maximumSelections={choices.activeRequiredCount}
          initialSelectedIds={choices.activeInitialSelectedIds}
          characterSnapshot={asi.characterSnapshot}
          className={entry.name}
          classSource={entry.source}
          onClose={choices.close}
          onConfirm={choices.confirm}
          getDraftError={choices.getDraftError}
          historicalSetup={choices.historicalSetup}
          enemySetup={choices.enemySetup}
        />
      )}
      {asi.asiPickerLevel !== null && asi.asiBefore && (
        <AsiPickerDialog
          open
          level={level}
          baseScores={asi.asiBefore}
          scoreCap={getAbilityScoreCap(character.variantRules?.allowAbilityScoresAbove20)}
          requireFullIncrease={!!asi.epicBoonAsiPicker}
          existingChanges={abilityChoice?.abilityChanges}
          onApply={(changes) => asi.applyAsi(level, changes)}
          onClose={() => asi.setAsiPickerLevel(null)}
        />
      )}
      {asi.featPickerOpen && (
        <FeatSelectionModal
          open
          onOpenChange={(open) => {
            asi.setFeatPickerOpen(open)
            if (!open) asi.setFeatPickerLevel(null)
          }}
          feats={asi.featModalFeats}
          maxSelections={1}
          initialSelectedIds={asi.featPickerInitialSelectedIds}
          characterSnapshot={asi.featPickerSnapshot}
          requirePrerequisites={asi.requireFeatPrerequisites}
          prerequisiteSnapshotForFeat={asi.prerequisiteSnapshotForFeat}
          onConfirm={asi.confirmFeat}
        />
      )}
      {pendingFeat && (
        <FeatOptionsModal
          open
          onOpenChange={(open) => {
            if (!open) asi.setOptionsPendingFeat(null)
          }}
          feat={pendingFeat}
          initialSelections={pendingFeat.initialOptions}
          optionTarget={pendingFeat}
          proficientSkillNames={character.proficiencies.skills}
          onFinish={(selections) => {
            if (asi.commitFeatWithOptions(pendingFeat, selections, spells))
              asi.setOptionsPendingFeat(null)
          }}
          onDismiss={() => asi.setOptionsPendingFeat(null)}
        />
      )}
      {spellPicker && calculation && (
        <ManagedClassSpellsDialog
          character={character}
          entry={entry}
          level={level}
          context={calculation.classChoices.spellContext}
          statuses={calculation.managedClassSpellStatuses}
          editSlots={spellPicker === 'replacement' ? replacementSlots : undefined}
          showReplacements={spellPicker === 'replacement'}
          showSingleReplacementClear={false}
          finishLabel={spellPicker === 'replacement' ? 'Finish' : undefined}
          onFinish={casting.finishClassSpellChoices}
          onOpenChange={(open) => {
            if (!open) setSpellPicker(null)
          }}
        />
      )}
      {casting.spellConfirmation && (
        <ManagedSpellConfirmationDialog confirmation={casting.spellConfirmation} />
      )}
    </div>
  )
}
