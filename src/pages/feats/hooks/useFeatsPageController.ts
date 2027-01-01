import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { CompactPane } from '@/components/ui/SplitPane'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { useProvenanceLedger } from '@/hooks/character/useProvenanceLedger'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useClassLookup, useFeatLookup, useSpellLookup } from '@/hooks/data/useGameData'
import { useAnchoredHintPosition } from '@/hooks/ui/useAnchoredHintPosition'
import { isArcanaCastingFeat } from '@/lib/5etools/arcanaFeatSpellRules'
import { resolveFeatReference } from '@/lib/5etools/entityResolvers'
import { hasExpertiseChoice } from '@/lib/5etools/featExpertiseRules'
import { getFeatOptionalFeatureKind } from '@/lib/5etools/featOptionalFeatureRules'
import { hasAuditedFeatProficiencyTarget } from '@/lib/5etools/featProficiencyRules'
import { getDeclaredFeatOptionGroups } from '@/lib/5etools/homebrewChoiceRules'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { isRevisedWeaponMaster } from '@/lib/5etools/revisedWeaponMasterRules'
import {
  buildFeatModalFeats,
  resolveCurrentOriginFeatChoicePool,
} from '@/lib/calculations/featChoices'
import {
  buildPrerequisiteSnapshot,
  checkAllPrerequisites,
  hasStrictFeatPrerequisite,
  type PrereqCharacterSnapshot,
} from '@/lib/calculations/prerequisites'
import { getRacialSourceDisplayName } from '@/lib/calculations/raceDisplay'
import { hasClassFeatSpellSetup } from '@/lib/character/classFeatChoices'
import {
  isClassicBackgroundFeatGrant,
  resolveCurrentClassicBackgroundFeat,
} from '@/lib/character/classicBackgroundFeatAuthority'
import { isAuthoredFeatSpellSetupTarget } from '@/lib/character/classicBackgroundFeatSpells'
import type { FeatOptionTarget } from '@/lib/character/commands/featCommandIdentity'
import {
  getFeatOptionOwnerKey,
  getFeatSelectionKey,
  isFeatOptionTargetActive,
} from '@/lib/character/commands/featCommandIdentity'
import { isCoreFeatSpellSetupTarget } from '@/lib/character/coreFeatCasting'
import { projectEpicBoonSlots } from '@/lib/character/epicBoonSlots'
import { getFeatSetupFocusKey, getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { getFeatSetupStatus, isFeatSetupComplete } from '@/lib/character/featSetupProgress'
import { getRevisedMagicInitiateLists } from '@/lib/character/revisedMagicInitiate'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import {
  getFixedFeatOptionKey,
  getFixedSpellcastingClass,
  resolveFixedFeatGrant,
} from '@/lib/featGrants'
import {
  type FeatSelectionKind,
  isExactOriginFeatChoice,
  isRevisedMagicInitiate,
} from '@/lib/provenance/featSelectionIdentity'
import { isRevisedHumanFeatAddress } from '@/lib/provenance/revisedHumanFeatIdentity'
import type { ChoiceRecord, SourceTag } from '@/lib/provenance/types'
import { isHintDismissed, setHintDismissed } from '@/lib/storage/hints'
import { getAsiFeatSlots } from '@/pages/build/class/model/pageUtils'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, Feat, FeatOptionSelections } from '@/types/character'

const FEATS_EDIT_HINT_ID = 'feats-edit-setup'
const FEATS_EDIT_BTN_SELECTOR = '[data-feat-edit-setup-btn="true"]'
export const FEATS_HINT_WIDTH = 300
const EMPTY_STRINGS: string[] = []

export type FeatView = 'all' | 'character' | 'bonus'
export type FeatOptionsTarget = Feat5e &
  FeatOptionTarget & {
    fixedSpellcastingClass?: string
    initialOptions?: FeatOptionSelections
  }
export type SelectedFeatIdentity = { name: string; source: string; ownerKey?: string }

export function getChoiceFeatSelections(
  choice: ChoiceRecord,
): Array<{ name: string; source?: string; options?: FeatOptionSelections }> {
  return choice.selectedRefs ?? choice.selected.map((name) => ({ name }))
}

export function isSelectedFeat(
  selected: SelectedFeatIdentity | null,
  name: string,
  source: string | undefined,
): boolean {
  return (
    selected !== null && getFeatSelectionKey(selected) === getFeatSelectionKey({ name, source })
  )
}

export function getFeatCardOwnerKey(target: FeatOptionTarget, provider?: SourceTag) {
  const focusKey = getFeatSetupFocusKey(target, provider)
  if (focusKey) return focusKey
  // A retained feat still needs a tile identity when its printing is unknown.
  const ownerKey = getFeatOptionOwnerKey(target)
  return provider
    ? JSON.stringify([
        ownerKey,
        provider.sourceType,
        provider.sourceName,
        provider.sourceRef,
        provider.grantSource,
        provider.grantVariant,
      ])
    : ownerKey
}

function matchesFeatCard(picked: SelectedFeatIdentity | null, row: SelectedFeatIdentity) {
  return (
    isSelectedFeat(picked, row.name, row.source) &&
    (!picked?.ownerKey || picked.ownerKey === row.ownerKey)
  )
}

function toSelectedFeat(target: FeatOptionTarget): SelectedFeatIdentity {
  return {
    name: target.name,
    source: target.source ?? '',
    ownerKey: getFeatCardOwnerKey(target),
  }
}

function toSelectedChoiceFeats(choices: ChoiceRecord[]) {
  return choices.flatMap((choice) =>
    getChoiceFeatSelections(choice).map((feat) =>
      toSelectedFeat({ ...feat, provenanceChoiceId: choice.id }),
    ),
  )
}

export function useFeatsPageController() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const character = useCharacterStore((state) => state.activeCharacter)
  const calculationContext = useCharacterCalculationContext(character)
  const epicBoonSlots = calculationContext?.classChoices.epicBoonSlots
  const visibleCharacter = useMemo(
    () => (character && epicBoonSlots ? projectEpicBoonSlots(character, epicBoonSlots) : character),
    [character, epicBoonSlots],
  )
  const canEditOptionTarget = useCallback(
    (target: FeatOptionTarget) =>
      !!visibleCharacter &&
      useCharacterStore.getState().activeCharacter === character &&
      isFeatOptionTargetActive(visibleCharacter, target),
    [character, visibleCharacter],
  )
  const { backgrounds, classes, feats, races, spells } = useFilteredGameData()
  const getChoiceFeatData = (
    choice: ChoiceRecord,
    selection: { name: string; source?: string },
  ) => {
    const candidates =
      character && (isExactOriginFeatChoice(choice) || isRevisedHumanFeatAddress(choice))
        ? resolveCurrentOriginFeatChoicePool(feats, choice, character, backgrounds, races)
            .eligibleFeats
        : feats
    return candidates.find(
      (feat) =>
        !!selection.source?.trim() && getFeatSelectionKey(feat) === getFeatSelectionKey(selection),
    )
  }
  const rawFeatLookup = useFeatLookup()
  const rawFeats = useMemo(() => Object.values(rawFeatLookup), [rawFeatLookup])
  const rawSpellLookup = useSpellLookup()
  const rawSpells = useMemo(() => Object.values(rawSpellLookup), [rawSpellLookup])
  const {
    replaceFeatSelections,
    replaceBonusFeatSelections,
    removeFeatChoiceSelection,
    editFeatWithOptions,
    clearFeatWithOptions,
  } = useFeatProvenanceMutations()
  const { ledger, getSourcesRowsBySection } = useProvenanceLedger()
  const [listCollapsed, setListCollapsed] = useState(false)
  const [detailCollapsed, setDetailCollapsed] = useState(false)
  const linkedFeatName = searchParams.get('feat')
  const linkedFeatSource = searchParams.get('source')
  const exactFocus = searchParams.get('featOwner')
  const requestedOwner =
    character && exactFocus
      ? getFeatSetupOwners(calculationContext?.character ?? character, feats as Feat5e[]).find(
          (owner) => owner.focusKey === exactFocus,
        )
      : undefined
  const focusedOwner =
    requestedOwner &&
    linkedFeatName &&
    linkedFeatSource &&
    getFeatSelectionKey(requestedOwner.target) ===
      getFeatSelectionKey({ name: linkedFeatName, source: linkedFeatSource })
      ? requestedOwner
      : undefined
  const hasLinkedFeat =
    exactFocus !== null ? !!focusedOwner : !!linkedFeatName && !!linkedFeatSource
  const focusLinkedConfiguration = searchParams.get('focus') === 'feat'
  const [compactPane, setCompactPane] = useState<CompactPane>(
    hasLinkedFeat && !focusLinkedConfiguration ? 'right' : 'left',
  )
  const [pickedFeat, setPickedFeat] = useState<SelectedFeatIdentity | null>(() =>
    focusedOwner
      ? {
          name: focusedOwner.target.name,
          source: focusedOwner.target.source,
          ownerKey: focusedOwner.focusKey,
        }
      : hasLinkedFeat && linkedFeatName && linkedFeatSource
        ? { name: linkedFeatName, source: linkedFeatSource }
        : null,
  )
  const [featView, setFeatView] = useState<FeatView>(() => {
    const linkedView = searchParams.get('view')
    return linkedView === 'character' || linkedView === 'bonus' ? linkedView : 'all'
  })
  const [bonusDraft, setBonusDraft] = useState<{
    character: Character
    catalog: ReturnType<typeof useGameDataStore.getState>['gameData']
  } | null>(null)
  const bonusModalOpen = !!bonusDraft
  const setBonusModalOpen = (open: boolean) => {
    setBonusDraft(
      open && character ? { character, catalog: useGameDataStore.getState().gameData } : null,
    )
  }
  const [featOptionsTarget, setFeatOptionsTarget] = useState<FeatOptionsTarget | null>(null)
  const isSetupComplete = useCallback(
    (
      ref: { name: string; source?: string },
      options?: FeatOptionSelections,
      owner: Omit<FeatOptionTarget, 'name' | 'source'> = { selectionKind: 'ordinary' },
    ) => {
      const matches = (feats as Feat5e[]).filter(
        (feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(ref),
      )
      const data = matches.length === 1 ? matches[0] : undefined
      if (
        character &&
        (options?.expertiseSkill !== undefined ||
          isAuthoredFeatSpellSetupTarget(character, { ...ref, ...owner }) ||
          isCoreFeatSpellSetupTarget(character, { ...ref, ...owner }, data) ||
          isArcanaCastingFeat(ref.name, ref.source) ||
          hasAuditedFeatProficiencyTarget(ref) ||
          isRevisedWeaponMaster(ref) ||
          getFeatOptionalFeatureKind(ref) ||
          (data && getDeclaredFeatOptionGroups(data).length > 0) ||
          (data && hasExpertiseChoice(data)) ||
          hasClassFeatSpellSetup(character, owner.classFeatChoiceId, ref.name, ref.source))
      )
        return getFeatSetupStatus(
          character,
          calculationContext?.character ?? character,
          { ...ref, ...owner },
          feats as Feat5e[],
          calculationContext?.classChoices.catalogs,
          calculationContext?.lookups.primary,
          calculationContext?.abilityScores.total,
        ).complete
      return isFeatSetupComplete(data, options)
    },
    [feats, character, calculationContext],
  )
  const currentOptions = useCallback(
    (target: FeatOptionsTarget) => {
      const current = useCharacterStore.getState().activeCharacter
      return current === character && visibleCharacter
        ? getFeatSetupOwners(visibleCharacter, feats as Feat5e[]).find(
            (owner) =>
              getFeatSelectionKey(owner.target) === getFeatSelectionKey(target) &&
              getFeatOptionOwnerKey(owner.target) === getFeatOptionOwnerKey(target),
          )?.options
        : undefined
    },
    [character, visibleCharacter, feats],
  )
  const [featEditCandidate, setFeatEditCandidate] = useState<{
    feat5e: FeatOptionsTarget
    priorOptions: FeatOptionSelections
  } | null>(null)
  const [featEditTarget, setFeatEditTarget] = useState<{
    feat5e: FeatOptionsTarget
    priorOptions: FeatOptionSelections
  } | null>(null)
  const focusedFeatOwnerKey = focusedOwner?.focusKey
  const focusedName = focusedOwner?.target.name
  const focusedSource = focusedOwner?.target.source
  const focusedView = focusedOwner?.view
  useEffect(() => {
    if (exactFocus === null) {
      if (linkedFeatName && linkedFeatSource)
        setPickedFeat({ name: linkedFeatName, source: linkedFeatSource })
      return
    }
    setPickedFeat(
      focusedFeatOwnerKey && focusedName && focusedSource
        ? { name: focusedName, source: focusedSource, ownerKey: focusedFeatOwnerKey }
        : null,
    )
    if (focusedView) setFeatView(focusedView)
    setCompactPane('left')
    setFeatOptionsTarget(null)
    setFeatEditCandidate(null)
    setFeatEditTarget(null)
  }, [
    exactFocus,
    focusedFeatOwnerKey,
    focusedName,
    focusedSource,
    focusedView,
    linkedFeatName,
    linkedFeatSource,
  ])
  const classLookup = useClassLookup()

  const handleSelectFeat = useCallback(
    (featName: string, featSource: string, ownerKey?: string) => {
      setPickedFeat({ name: featName, source: featSource, ownerKey })
      setDetailCollapsed(false)
      setCompactPane('right')
    },
    [],
  )

  const classProgression = useMemo(() => getCharacterClassEntries(character), [character])
  const asiSlots = useMemo(
    () => getAsiFeatSlots(character, classProgression, classes, epicBoonSlots),
    [character, classProgression, classes, epicBoonSlots],
  )
  const availableAsiSlots = asiSlots.filter((slot) => slot.available)
  const remainingASI = availableAsiSlots.length
  const classProgressionFeats = useMemo(
    () =>
      (visibleCharacter?.classFeatChoices ?? []).flatMap((choice) =>
        choice.feats.map((feat) => ({ choice, feat })),
      ),
    [visibleCharacter?.classFeatChoices],
  )
  const characterSnapshot = useMemo<PrereqCharacterSnapshot>(
    () =>
      buildPrerequisiteSnapshot({
        character: calculationContext?.character ?? character,
        classProgression,
        classLookup,
        effectiveAbilityScores: calculationContext?.abilityScores.total,
        classChoiceFeatureCatalogs: calculationContext?.classChoices.catalogs,
        classChoicePrerequisites: calculationContext?.classChoices.prerequisites,
        effectiveSpellProfiles: calculationContext?.character.spells.spellProfiles,
        featCatalog: feats,
        featOriginLookups: calculationContext?.lookups.primary,
      }),
    [character, classProgression, calculationContext, classLookup, feats],
  )

  const {
    resolvedOriginChoices,
    resolvedRacialChoices,
    pendingOriginChoices,
    pendingRacialChoices,
  } = useMemo(() => {
    const origin = ledger.choices.filter(
      (choice) => choice.domain === 'feats' && choice.sourceTag.sourceType === 'background',
    )
    const racial = ledger.choices.filter(
      (choice) =>
        choice.domain === 'feats' &&
        (choice.sourceTag.sourceType === 'race' || choice.sourceTag.sourceType === 'subrace'),
    )
    return {
      resolvedOriginChoices: origin.filter((choice) => choice.selected.length > 0),
      resolvedRacialChoices: racial.filter((choice) => choice.selected.length > 0),
      pendingOriginChoices: origin.filter((choice) => choice.selected.length === 0),
      pendingRacialChoices: racial.filter((choice) => choice.selected.length === 0),
    }
  }, [ledger.choices])

  const fixedGrantedFeats = useMemo(
    () =>
      Object.entries(ledger.feats).flatMap(([name, tags]) =>
        tags
          .filter((tag) => tag.grantType === 'fixed')
          .map((tag) => {
            const resolved = resolveFixedFeatGrant(feats as Feat5e[], name, tag, rawFeats)
            const sourceScoped = !!character && isClassicBackgroundFeatGrant(character, name, tag)
            return {
              name: resolved.name,
              source: resolved.source,
              sourceType: tag.sourceType,
              sourceLabel: `${tag.sourceType}: ${tag.sourceName}`,
              sourceDisplayLabel: `${tag.sourceType}: ${getRacialSourceDisplayName(character, tag)}`,
              sourceScoped,
              featData: sourceScoped
                ? resolveCurrentClassicBackgroundFeat(
                    character,
                    name,
                    tag,
                    feats,
                    calculationContext?.lookups.primary ?? {},
                  )
                : resolved.feat,
              optionsSaved:
                character?.fixedFeatOptions?.[
                  getFixedFeatOptionKey(resolved.name, resolved.source, resolved.variant)
                ] !== undefined,
              optionsComplete: isSetupComplete(
                resolved,
                character?.fixedFeatOptions?.[
                  getFixedFeatOptionKey(resolved.name, resolved.source, resolved.variant)
                ],
                { fixedGrant: true, grantVariant: resolved.variant },
              ),
              grantVariant: resolved.variant,
              variantLabel: resolved.variantLabel,
              fixedSpellcastingClass: resolved.fixedSpellcastingClass,
              ownerKey: getFeatCardOwnerKey(
                {
                  name: resolved.name,
                  source: resolved.source,
                  fixedGrant: true,
                  grantVariant: resolved.variant,
                },
                tag,
              ),
            }
          }),
      ),
    [
      character,
      ledger.feats,
      feats,
      rawFeats,
      isSetupComplete,
      calculationContext?.lookups.primary,
    ],
  )
  const { originFixedFeats, racialFixedFeats } = useMemo(
    () => ({
      originFixedFeats: fixedGrantedFeats.filter((feat) => feat.sourceType === 'background'),
      racialFixedFeats: fixedGrantedFeats.filter(
        (feat) => feat.sourceType === 'race' || feat.sourceType === 'subrace',
      ),
    }),
    [fixedGrantedFeats],
  )

  const hasCharacterSection =
    (visibleCharacter?.feats?.length ?? 0) > 0 ||
    classProgressionFeats.length > 0 ||
    racialFixedFeats.length > 0 ||
    resolvedRacialChoices.length > 0 ||
    originFixedFeats.length > 0 ||
    resolvedOriginChoices.length > 0
  const characterFeatCount =
    (visibleCharacter?.feats?.length ?? 0) +
    classProgressionFeats.length +
    racialFixedFeats.length +
    resolvedRacialChoices.reduce((sum, choice) => sum + choice.selected.length, 0) +
    originFixedFeats.length +
    resolvedOriginChoices.reduce((sum, choice) => sum + choice.selected.length, 0)
  const bonusFeats = character?.specialFeats ?? []
  const bonusInitialSelectedIds = useMemo(
    () => (character?.specialFeats ?? []).map(getFeatSelectionKey),
    [character?.specialFeats],
  )
  const bonusModalFeats = useMemo(() => {
    const actor = calculationContext?.character ?? character
    const owned = new Set(
      actor
        ? getFeatSetupOwners(actor, [])
            .filter(({ target }) => target.selectionKind !== 'bonus')
            .map(({ target }) => getFeatSelectionKey(target))
        : [],
    )
    const strict = new Map<string, number>()
    for (const feat of feats) {
      if (!hasStrictFeatPrerequisite(feat.name, feat.source)) continue
      const key = getFeatSelectionKey(feat)
      strict.set(key, (strict.get(key) ?? 0) + 1)
    }
    return buildFeatModalFeats({
      availableFeats: feats.filter((feat) => {
        const key = getFeatSelectionKey(feat)
        if (character && isRevisedMagicInitiate(feat))
          return (
            getRevisedMagicInitiateLists(character, feat, calculationContext?.lookups.primary)
              .length > 0
          )
        return (
          !strict.has(key) ||
          (!owned.has(key) && strict.get(key) === 1 && !feat.sourceIdentityConflict)
        )
      }),
      selectedFeats: character?.specialFeats ?? [],
      createFallback: (selected) => ({ ...selected, source: selected.source ?? '', entries: [] }),
    })
  }, [feats, character, calculationContext])

  const handleRemoveFeat = useCallback(
    (removed: Feat) => {
      if (!character || useCharacterStore.getState().activeCharacter !== character) return
      const remaining = character.feats.filter((feat) => feat.id !== removed.id)
      replaceFeatSelections(remaining)
      if (matchesFeatCard(pickedFeat, toSelectedFeat({ ...removed, selectionKind: 'ordinary' })))
        setPickedFeat(null)
    },
    [character, replaceFeatSelections, pickedFeat],
  )
  const handleRemoveGrantedChoice = useCallback(
    (choiceId: string, featName: string, featSource?: string) => {
      if (!character || useCharacterStore.getState().activeCharacter !== character) return
      removeFeatChoiceSelection(choiceId, featName, featSource)
      if (
        matchesFeatCard(
          pickedFeat,
          toSelectedFeat({ name: featName, source: featSource, provenanceChoiceId: choiceId }),
        )
      )
        setPickedFeat(null)
    },
    [character, removeFeatChoiceSelection, pickedFeat],
  )
  const handleBonusModalConfirm = useCallback(
    (selectedFeats: Feat5e[]) => {
      setBonusDraft(null)
      if (
        !bonusDraft ||
        bonusDraft.character !== useCharacterStore.getState().activeCharacter ||
        bonusDraft.catalog !== useGameDataStore.getState().gameData
      ) {
        toast.info('The character or available feats changed. Reopen the bonus feat picker.')
        return
      }
      const previousIds = new Set(
        (bonusDraft.character.specialFeats ?? []).map(getFeatSelectionKey),
      )
      const addsIneligibleFeat = selectedFeats.some(({ name, source }) => {
        const key = getFeatSelectionKey({ name, source })
        if (!hasStrictFeatPrerequisite(name, source) || previousIds.has(key)) return false
        const current = bonusModalFeats.find((feat) => getFeatSelectionKey(feat) === key)
        return !current || !checkAllPrerequisites(current, characterSnapshot).met
      })
      if (addsIneligibleFeat) {
        toast.info('Review the selected feat’s prerequisite and current grants.')
        return
      }
      replaceBonusFeatSelections(selectedFeats)
      setFeatView((view) => (view === 'character' ? 'bonus' : view))
      const newlyAdded = selectedFeats.find(
        (feat) => !previousIds.has(getFeatSelectionKey(feat)) && hasFeatOptions(feat),
      )
      if (newlyAdded) setFeatOptionsTarget({ ...newlyAdded, selectionKind: 'bonus' })
    },
    [bonusDraft, bonusModalFeats, characterSnapshot, replaceBonusFeatSelections],
  )
  const handleRemoveBonusFeat = useCallback(
    (featName: string, featSource: string) => {
      if (!character || useCharacterStore.getState().activeCharacter !== character) return
      replaceBonusFeatSelections(
        (character.specialFeats ?? []).filter(
          (feat) =>
            getFeatSelectionKey(feat) !==
            getFeatSelectionKey({ name: featName, source: featSource }),
        ),
      )
      if (
        matchesFeatCard(
          pickedFeat,
          toSelectedFeat({ name: featName, source: featSource, selectionKind: 'bonus' }),
        )
      )
        setPickedFeat(null)
    },
    [character, replaceBonusFeatSelections, pickedFeat],
  )
  const openClassSpellSetup = useCallback(
    (name: string, source: string, choiceId?: string) => {
      if (!hasClassFeatSpellSetup(visibleCharacter, choiceId, name, source)) return false
      const owner = visibleCharacter?.classFeatChoices?.find((row) => row.id === choiceId)
      const feat = owner?.feats.find(
        (row) => getFeatSelectionKey(row) === getFeatSelectionKey({ name, source }),
      )
      if (owner && feat)
        navigate(
          `/build/class?${new URLSearchParams({ class: `${owner.className}|${owner.classSource}`, ...(feat.classLevel !== undefined ? { level: String(feat.classLevel) } : {}) })}`,
        )
      return true
    },
    [visibleCharacter, navigate],
  )
  const handleCompleteSetup = useCallback(
    (
      featName: string,
      featSource: string,
      grantVariant?: string,
      provenanceChoiceId?: string,
      classFeatChoiceId?: string,
      fixedGrant?: boolean,
      selectionKind: FeatSelectionKind = 'ordinary',
      ordinaryFeat?: Feat,
    ) => {
      if (openClassSpellSetup(featName, featSource, classFeatChoiceId)) return
      const feat5e =
        (feats as Feat5e[]).find(
          (feat) =>
            getFeatSelectionKey(feat) ===
            getFeatSelectionKey({ name: featName, source: featSource }),
        ) ??
        (fixedGrant
          ? resolveFeatReference(
              { name: featName, source: featSource },
              { featsByKey: rawFeatLookup },
            )
          : undefined)
      if (!feat5e) return
      const target: FeatOptionsTarget = {
        ...ordinaryFeat,
        ...feat5e,
        grantVariant,
        fixedGrant,
        fixedSpellcastingClass: getFixedSpellcastingClass(feat5e, grantVariant),
        provenanceChoiceId,
        classFeatChoiceId,
        selectionKind:
          fixedGrant || grantVariant !== undefined || provenanceChoiceId || classFeatChoiceId
            ? undefined
            : selectionKind,
      }
      if (canEditOptionTarget(target))
        setFeatOptionsTarget({ ...target, initialOptions: currentOptions(target) })
    },
    [feats, rawFeatLookup, currentOptions, openClassSpellSetup, canEditOptionTarget],
  )
  const handleCompleteBonusSetup = useCallback(
    (name: string, source: string) =>
      handleCompleteSetup(name, source, undefined, undefined, undefined, undefined, 'bonus'),
    [handleCompleteSetup],
  )
  const handleFeatOptionsFinish = useCallback(
    (selections: FeatOptionSelections) => {
      if (!featOptionsTarget) return
      if (!canEditOptionTarget(featOptionsTarget)) {
        toast.info('This feat changed while setup was open. Reopen it to use the current choices.')
        setFeatOptionsTarget(null)
        return
      }
      if (
        editFeatWithOptions(
          featOptionsTarget,
          featOptionsTarget.initialOptions ?? {},
          selections,
          featOptionsTarget.fixedGrant ? rawSpells : (spells as Spell5e[]),
        )
      )
        setFeatOptionsTarget(null)
    },
    [featOptionsTarget, editFeatWithOptions, rawSpells, spells, canEditOptionTarget],
  )
  const handleFeatOptionsClear = useCallback(() => {
    if (!featOptionsTarget?.initialOptions) return
    if (!canEditOptionTarget(featOptionsTarget)) {
      toast.info('This feat changed while setup was open. Reopen it to use the current choices.')
      setFeatOptionsTarget(null)
      return
    }
    if (clearFeatWithOptions(featOptionsTarget, featOptionsTarget.initialOptions))
      setFeatOptionsTarget(null)
  }, [featOptionsTarget, clearFeatWithOptions, canEditOptionTarget])
  const handleEditSetup = useCallback(
    (
      featName: string,
      featSource: string,
      grantVariant?: string,
      provenanceChoiceId?: string,
      classFeatChoiceId?: string,
      fixedGrant?: boolean,
      ordinaryFeat?: Feat,
    ) => {
      if (openClassSpellSetup(featName, featSource, classFeatChoiceId)) return
      const feat5e =
        (feats as Feat5e[]).find(
          (feat) =>
            getFeatSelectionKey(feat) ===
            getFeatSelectionKey({ name: featName, source: featSource }),
        ) ??
        (fixedGrant
          ? resolveFeatReference(
              { name: featName, source: featSource },
              { featsByKey: rawFeatLookup },
            )
          : undefined)
      const fixedOptions =
        fixedGrant || grantVariant !== undefined
          ? character?.fixedFeatOptions?.[getFixedFeatOptionKey(featName, featSource, grantVariant)]
          : undefined
      const existing =
        ordinaryFeat ??
        (visibleCharacter?.feats ?? []).find(
          (feat) =>
            getFeatSelectionKey(feat) ===
            getFeatSelectionKey({ name: featName, source: featSource }),
        )
      const choiceOptions = provenanceChoiceId
        ? character?.provenance?.choices
            .find((choice) => choice.domain === 'feats' && choice.id === provenanceChoiceId)
            ?.selectedRefs?.find(
              (selected) =>
                getFeatSelectionKey(selected) ===
                getFeatSelectionKey({ name: featName, source: featSource }),
            )?.options
        : undefined
      const classOptions = classFeatChoiceId
        ? visibleCharacter?.classFeatChoices
            ?.find((choice) => choice.id === classFeatChoiceId)
            ?.feats.find(
              (feat) =>
                getFeatSelectionKey(feat) ===
                getFeatSelectionKey({ name: featName, source: featSource }),
            )?.options
        : undefined
      const priorOptions = provenanceChoiceId
        ? choiceOptions
        : classFeatChoiceId
          ? classOptions
          : fixedGrant || grantVariant !== undefined
            ? fixedOptions
            : existing?.options
      if (!priorOptions) return
      const editingFeat = feat5e ?? { name: featName, source: featSource, entries: [] }
      setFeatEditCandidate({
        feat5e: {
          ...ordinaryFeat,
          ...editingFeat,
          grantVariant,
          fixedGrant,
          fixedSpellcastingClass: getFixedSpellcastingClass(editingFeat, grantVariant),
          provenanceChoiceId,
          classFeatChoiceId,
          selectionKind:
            fixedGrant || grantVariant !== undefined || provenanceChoiceId || classFeatChoiceId
              ? undefined
              : 'ordinary',
        },
        priorOptions,
      })
    },
    [
      feats,
      rawFeatLookup,
      visibleCharacter?.feats,
      character?.fixedFeatOptions,
      character?.provenance?.choices,
      visibleCharacter?.classFeatChoices,
      openClassSpellSetup,
    ],
  )
  const handleEditBonusSetup = useCallback(
    (featName: string, featSource: string) => {
      const feat5e = (feats as Feat5e[]).find(
        (feat) =>
          getFeatSelectionKey(feat) === getFeatSelectionKey({ name: featName, source: featSource }),
      )
      const existing = (character?.specialFeats ?? []).find(
        (feat) =>
          getFeatSelectionKey(feat) === getFeatSelectionKey({ name: featName, source: featSource }),
      )
      if (existing?.options) {
        setFeatEditCandidate({
          feat5e: {
            ...(feat5e ?? { name: featName, source: featSource, entries: [] }),
            selectionKind: 'bonus',
          },
          priorOptions: existing.options,
        })
      }
    },
    [character?.specialFeats, feats],
  )
  const handleEditConfirm = useCallback(() => {
    if (!featEditCandidate) return
    setFeatEditTarget(featEditCandidate)
    setFeatEditCandidate(null)
  }, [featEditCandidate])
  const handleEditFinish = useCallback(
    (selections: FeatOptionSelections) => {
      if (!featEditTarget) return
      if (!canEditOptionTarget(featEditTarget.feat5e)) {
        toast.info('This feat changed while setup was open. Reopen it to use the current choices.')
        setFeatEditTarget(null)
        return
      }
      if (
        editFeatWithOptions(
          featEditTarget.feat5e,
          featEditTarget.priorOptions,
          selections,
          featEditTarget.feat5e.fixedGrant ? rawSpells : (spells as Spell5e[]),
        )
      )
        setFeatEditTarget(null)
    },
    [featEditTarget, editFeatWithOptions, rawSpells, spells, canEditOptionTarget],
  )

  const handleEditClear = useCallback(() => {
    if (!featEditTarget || !canEditOptionTarget(featEditTarget.feat5e)) return
    if (clearFeatWithOptions(featEditTarget.feat5e, featEditTarget.priorOptions))
      setFeatEditTarget(null)
  }, [featEditTarget, clearFeatWithOptions, canEditOptionTarget])

  const pendingOptionFeatIds = useMemo(
    () =>
      new Set(
        (visibleCharacter?.feats ?? [])
          .filter((feat) => {
            if (isSetupComplete(feat, feat.options)) return false
            const data = (feats as Feat5e[]).find(
              (candidate) => getFeatSelectionKey(candidate) === getFeatSelectionKey(feat),
            )
            return data ? hasFeatOptions(data) : false
          })
          .map(({ id }) => id),
      ),
    [visibleCharacter?.feats, feats, isSetupComplete],
  )
  const pendingOptionBonusFeatIds = useMemo(
    () =>
      new Set(
        (character?.specialFeats ?? [])
          .filter((feat) => {
            if (isSetupComplete(feat, feat.options, { selectionKind: 'bonus' })) return false
            const data = (feats as Feat5e[]).find(
              (candidate) => getFeatSelectionKey(candidate) === getFeatSelectionKey(feat),
            )
            return data ? hasFeatOptions(data) : false
          })
          .map(getFeatSelectionKey),
      ),
    [character?.specialFeats, feats, isSetupComplete],
  )
  const proficientSkillNames =
    calculationContext?.character.proficiencies.skills ??
    character?.proficiencies.skills ??
    EMPTY_STRINGS
  const configuredChoiceOptionCount = [...resolvedRacialChoices, ...resolvedOriginChoices].reduce(
    (count, choice) =>
      count + getChoiceFeatSelections(choice).filter((selection) => selection.options).length,
    0,
  )
  const configuredOptionFeatCount =
    (visibleCharacter?.feats ?? []).filter((feat) => feat.options).length +
    (character?.specialFeats ?? []).filter((feat) => feat.options).length +
    classProgressionFeats.filter(({ feat }) => feat.options).length +
    configuredChoiceOptionCount
  const [showEditHint, setShowEditHint] = useState(() => !isHintDismissed(FEATS_EDIT_HINT_ID))
  const hintPosition = useAnchoredHintPosition({
    enabled: showEditHint && configuredOptionFeatCount > 0,
    selector: FEATS_EDIT_BTN_SELECTOR,
  })
  const handleDismissEditHint = useCallback(() => {
    setShowEditHint(false)
    setHintDismissed(FEATS_EDIT_HINT_ID, true)
  }, [])
  const pendingClassOptionCount = classProgressionFeats.filter(({ choice, feat }) => {
    if (isSetupComplete(feat, feat.options, { classFeatChoiceId: choice.id })) return false
    const data = (feats as Feat5e[]).find(
      (candidate) => getFeatSelectionKey(candidate) === getFeatSelectionKey(feat),
    )
    return data ? hasFeatOptions(data) : false
  }).length
  const pendingChoiceOptionCount = [...resolvedRacialChoices, ...resolvedOriginChoices].reduce(
    (count, choice) =>
      count +
      getChoiceFeatSelections(choice).filter((selection) => {
        if (isSetupComplete(selection, selection.options, { provenanceChoiceId: choice.id }))
          return false
        const data = getChoiceFeatData(choice, selection)
        return data ? hasFeatOptions(data) : false
      }).length,
    0,
  )
  const pendingOptionCount =
    pendingOptionFeatIds.size +
    pendingOptionBonusFeatIds.size +
    pendingClassOptionCount +
    pendingChoiceOptionCount
  const hasPendingWarnings =
    remainingASI > 0 ||
    pendingRacialChoices.length > 0 ||
    pendingOriginChoices.length > 0 ||
    pendingOptionCount > 0
  // Match the grid order and use the same exact owner as an explicit tile click.
  const characterSelections: SelectedFeatIdentity[] = [
    ...(visibleCharacter?.feats ?? []).map((feat) =>
      toSelectedFeat({ ...feat, selectionKind: 'ordinary' }),
    ),
    ...classProgressionFeats.map(({ choice, feat }) =>
      toSelectedFeat({ ...feat, classFeatChoiceId: choice.id }),
    ),
    ...racialFixedFeats,
    ...toSelectedChoiceFeats(resolvedRacialChoices),
    ...originFixedFeats,
    ...toSelectedChoiceFeats(resolvedOriginChoices),
  ]
  const bonusSelections = bonusFeats.map((feat) =>
    toSelectedFeat({ ...feat, selectionKind: 'bonus' }),
  )
  const visibleSelections =
    featView === 'all'
      ? [...characterSelections, ...bonusSelections]
      : featView === 'character'
        ? characterSelections
        : bonusSelections
  const selectedFeat =
    visibleSelections.find((row) => matchesFeatCard(pickedFeat, row)) ??
    (hasLinkedFeat &&
    linkedFeatName &&
    linkedFeatSource &&
    isSelectedFeat(pickedFeat, linkedFeatName, linkedFeatSource) &&
    (!focusedFeatOwnerKey || pickedFeat?.ownerKey === focusedFeatOwnerKey)
      ? pickedFeat
      : null) ??
    (exactFocus === null ? (visibleSelections[0] ?? null) : null)
  const activeFeatName = selectedFeat?.name ?? null
  const activeExactOrigin =
    selectedFeat &&
    resolvedOriginChoices.find(
      (choice) =>
        isExactOriginFeatChoice(choice) &&
        getFeatCardOwnerKey({ ...selectedFeat, provenanceChoiceId: choice.id }) ===
          selectedFeat.ownerKey,
    )
  const activeClassicFixed =
    selectedFeat?.ownerKey &&
    fixedGrantedFeats.find(
      (feat) =>
        feat.sourceScoped &&
        feat.ownerKey === selectedFeat.ownerKey &&
        isSelectedFeat(selectedFeat, feat.name, feat.source),
    )
  const activeFeatData =
    selectedFeat && activeExactOrigin
      ? getChoiceFeatData(activeExactOrigin, selectedFeat)
      : activeClassicFixed
        ? activeClassicFixed.featData
        : (feats.find((feat) => isSelectedFeat(selectedFeat, feat.name, feat.source)) ??
          fixedGrantedFeats.find(
            (feat) => isSelectedFeat(selectedFeat, feat.name, feat.source) && !feat.sourceScoped,
          )?.featData)

  return {
    focusedFeatOwnerKey,
    activeFeatData,
    activeFeatName,
    asiSlots,
    availableAsiSlots,
    bonusFeats,
    bonusInitialSelectedIds,
    bonusModalFeats,
    bonusModalOpen,
    character: visibleCharacter,
    characterFeatCount,
    characterSnapshot,
    classProgressionFeats,
    compactPane,
    detailCollapsed,
    featEditCandidate,
    featEditTarget,
    featOptionsTarget,
    isSetupComplete,
    feats: feats as Feat5e[],
    featView,
    getSourcesRowsBySection,
    getChoiceFeatData,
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
    showBonusGroup: featView === 'all' || featView === 'bonus',
    showCharacterGroup: featView === 'all' || featView === 'character',
    showEditHint,
  }
}
