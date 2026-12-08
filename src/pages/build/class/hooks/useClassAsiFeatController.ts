import { useMemo, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { isNormallySelectableFeat } from '@/lib/5etools/classData'
import { findClassReference } from '@/lib/5etools/classReference'
import { deriveFeatOptionSteps, hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { buildFeatModalFeats } from '@/lib/calculations/featChoices'
import { getAbilityScoreCap } from '@/lib/calculations/gameRules'
import {
  buildPrerequisiteSnapshot,
  checkAllPrerequisites,
  hasStrictFeatPrerequisite,
} from '@/lib/calculations/prerequisites'
import { getFeatOptionOwnerKey } from '@/lib/character/commands/featCommandIdentity'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  type FeatOptionTarget,
  replaceFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import { projectProficiencyCommandResult } from '@/lib/character/commands/proficiencyProjection'
import {
  countReservedEpicBoonFeatSlots,
  EPIC_BOON_LEVEL,
  type EpicBoonSlot,
  isEpicBoonAsiFeat,
  replaceEpicBoonSelection,
  withoutEpicBoonSelection,
} from '@/lib/character/epicBoonSlots'
import { getFeatPrerequisiteEvidence } from '@/lib/character/featPrerequisiteEvidence'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import {
  getClassFeatAcquisitionProgression,
  getRevisedClassFeatSlot,
} from '@/lib/character/revisedClassFeatSlot'
import { getRevisedMagicInitiateLists } from '@/lib/character/revisedMagicInitiate'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import { getFeatSelectionKey, isRevisedMagicInitiate } from '@/lib/provenance/featSelectionIdentity'
import {
  applyClassAsiChoice,
  isAsiChoiceForSlot,
  isClassAsiFeatForSlot,
  resetClassAsiChoice,
} from '@/pages/build/class/model/asi'
import { countTotalAsiAcrossClasses } from '@/pages/build/class/model/pageUtils'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Class5e, Feat5e, GameData, Spell5e } from '@/types/5etools'
import type { AbilityName, Character, FeatOptionSelections } from '@/types/character'

function epicBoonEditContext(character: Character, slot: EpicBoonSlot) {
  return { character, choiceId: slot.choiceId, data: useGameDataStore.getState().gameData }
}

type EpicBoonEditContext = ReturnType<typeof epicBoonEditContext>
type PendingFeat = Feat5e &
  FeatOptionTarget & { initialOptions?: FeatOptionSelections; epicBoon?: EpicBoonEditContext }

interface ImprovementReplacement {
  type: 'asi' | 'feat'
  level: number
  name: string
  source: string
  character: Character
  data: GameData | null
}

interface ClassAsiFeatControllerParams {
  character: Character | null
  viewingClass?: string
  viewingClassSource?: string
  classLookup: Record<string, Class5e | undefined>
  feats: Feat5e[]
  initialFeatPickerLevel?: number
  initialAsiPickerLevel?: number
}

export function useClassAsiFeatController({
  character,
  viewingClass,
  viewingClassSource,
  classLookup,
  feats,
  initialFeatPickerLevel,
  initialAsiPickerLevel,
}: ClassAsiFeatControllerParams) {
  const editingStore = useCharacterEditingStore()
  const calculationContext = useCharacterCalculationContext(character)
  const updateCharacter = useStore(editingStore, (state) => state.updateCharacter)
  const { replaceFeatSelections, editFeatWithOptions } = useFeatProvenanceMutations()
  const [featPickerOpen, setFeatPickerOpen] = useState(initialFeatPickerLevel !== undefined)
  const [featPickerLevel, setFeatLevel] = useState<number | null>(initialFeatPickerLevel ?? null)
  const [asiPickerLevel, setAsiLevel] = useState<number | null>(initialAsiPickerLevel ?? null)
  const [asiModeByLevel, setAsiModeByLevel] = useState<Record<string, 'asi' | 'feat'>>({})
  const [replacement, setReplacement] = useState<ImprovementReplacement | null>(null)
  const [optionsPendingFeat, setPendingFeat] = useState<PendingFeat | null>(null)
  const featPickerOrigin = useRef<EpicBoonEditContext | null>(null)
  const asiPickerOrigin = useRef<EpicBoonEditContext | null>(null)
  const viewed = { name: viewingClass, source: viewingClassSource }
  const epicBoonSlot = calculationContext?.classChoices.epicBoonSlots.find((slot) =>
    findClassReference(viewed, [slot.owner]),
  )
  const isEpicBoonEditCurrent = (edit: EpicBoonEditContext | null | undefined) =>
    !!edit &&
    edit.character === character &&
    edit.character === editingStore.getState().activeCharacter &&
    edit.choiceId === epicBoonSlot?.choiceId &&
    edit.data === useGameDataStore.getState().gameData
  const rememberReplacement = (type: ImprovementReplacement['type'], level: number | null) => {
    setReplacement(
      level !== null && character && viewingClass && viewingClassSource
        ? {
            type,
            level,
            name: viewingClass,
            source: viewingClassSource,
            character,
            data: useGameDataStore.getState().gameData,
          }
        : null,
    )
  }
  const isCurrentReplacement = (edit: ImprovementReplacement, level: number) =>
    edit.character === character &&
    edit.name === viewingClass &&
    edit.source === viewingClassSource &&
    edit.level === level &&
    edit.data === useGameDataStore.getState().gameData
  const setFeatPickerLevel = (level: number | null, replace = false) => {
    rememberReplacement('feat', replace ? level : null)
    featPickerOrigin.current =
      level === EPIC_BOON_LEVEL && epicBoonSlot && character
        ? epicBoonEditContext(character, epicBoonSlot)
        : null
    setFeatLevel(level)
  }
  const setAsiPickerLevel = (level: number | null, replace = false) => {
    rememberReplacement('asi', replace ? level : null)
    asiPickerOrigin.current =
      level === EPIC_BOON_LEVEL && epicBoonSlot && character
        ? epicBoonEditContext(character, epicBoonSlot)
        : null
    setAsiLevel(level)
  }
  const currentOptions = (target: FeatOptionTarget) => {
    const current = editingStore.getState().activeCharacter
    return current
      ? getFeatSetupOwners(current, feats).find(
          (owner) =>
            getFeatSelectionKey(owner.target) === getFeatSelectionKey(target) &&
            getFeatOptionOwnerKey(owner.target) === getFeatOptionOwnerKey(target),
        )?.options
      : undefined
  }
  const setOptionsPendingFeat = (target: PendingFeat | null) =>
    setPendingFeat(target ? { ...target, initialOptions: currentOptions(target) } : null)
  const editEpicBoonOptions = () => {
    const selected = epicBoonSlot?.feat
    if (
      !character ||
      !epicBoonSlot ||
      !selected ||
      editingStore.getState().activeCharacter !== character
    )
      return
    const feat = feats.find((row) => getFeatSelectionKey(row) === getFeatSelectionKey(selected))
    if (!feat || !hasFeatOptions(feat)) return
    setOptionsPendingFeat({
      ...selected,
      ...feat,
      selectionKind: 'ordinary',
      epicBoon: epicBoonEditContext(character, epicBoonSlot),
    })
  }
  const classProgression = getCharacterClassEntries(character)
  const effectiveFeats = character?.feats ?? []

  const appliedAsiChoicesForClass = useMemo(
    () =>
      (character?.asiChoices ?? []).filter(
        (choice) =>
          !!viewingClass &&
          !!viewingClassSource &&
          isAsiChoiceForSlot(choice, viewingClass, viewingClassSource),
      ),
    [character?.asiChoices, viewingClass, viewingClassSource],
  )
  const classAsiFeats = useMemo(
    () =>
      effectiveFeats.filter(
        (feat) =>
          Boolean(viewingClass) &&
          feat.classLevel != null &&
          isClassAsiFeatForSlot(feat, viewingClass ?? '', viewingClassSource),
      ),
    [effectiveFeats, viewingClass, viewingClassSource],
  )
  const characterSnapshot = useMemo(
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
    [character, calculationContext, classProgression, classLookup, feats],
  )
  const totalAsi = useMemo(
    () =>
      countTotalAsiAcrossClasses({
        classProgression,
        character,
        classLookup,
      }),
    [classProgression, character, classLookup],
  )
  const viewedClass = findClassReference(
    { name: viewingClass, source: viewingClassSource },
    Object.values(classLookup),
  )
  const revisedFeatSlot =
    viewedClass?.edition === 'one' ||
    viewingClassSource?.toUpperCase() === 'XPHB' ||
    (!viewedClass && character?.originSystem === '2024')
  const epicFeatPicker = featPickerLevel === EPIC_BOON_LEVEL ? epicBoonSlot : undefined
  const epicAsiPicker = asiPickerLevel === EPIC_BOON_LEVEL ? epicBoonSlot : undefined
  const epicPicker = epicFeatPicker ?? epicAsiPicker
  const withoutEpicPick = useMemo(
    () =>
      epicPicker && character ? withoutEpicBoonSelection(character, epicPicker.owner) : character,
    [epicPicker, character],
  )
  const epicReplacementContext = useMemo(
    () =>
      withoutEpicPick && withoutEpicPick !== character && calculationContext
        ? createCharacterCalculationContext(
            withoutEpicPick,
            calculationContext.lookups.primary,
            calculationContext.lookups.raw,
          )
        : calculationContext,
    [withoutEpicPick, character, calculationContext],
  )
  const epicBoonAsiBefore = epicAsiPicker
    ? epicReplacementContext?.abilityScores.intrinsic
    : undefined
  const featPickerReplacesAsi = replacement?.type === 'feat'
  const remainingAsiChoices = useMemo(
    () =>
      featPickerReplacesAsi &&
      character &&
      viewingClass &&
      viewingClassSource &&
      featPickerLevel !== null
        ? resetClassAsiChoice({
            currentAsiChoices: character.asiChoices ?? [],
            className: viewingClass,
            classSource: viewingClassSource,
            level: featPickerLevel,
          })
        : null,
    [featPickerReplacesAsi, character, viewingClass, viewingClassSource, featPickerLevel],
  )
  const remainingFeatSelections = useMemo(() => {
    if (replacement?.type !== 'asi' || !character || !viewingClass || asiPickerLevel === null)
      return undefined
    const otherFeats = character.feats.filter(
      (feat) => !isClassAsiFeatForSlot(feat, viewingClass, viewingClassSource, asiPickerLevel),
    )
    return otherFeats.length !== character.feats.length ? otherFeats : undefined
  }, [replacement, character, viewingClass, viewingClassSource, asiPickerLevel])
  const asiBefore = useMemo(() => {
    if (epicAsiPicker) return epicBoonAsiBefore
    if (
      asiPickerLevel == null ||
      !calculationContext ||
      !character ||
      !viewingClass ||
      !viewingClassSource
    )
      return undefined
    const otherChoices = resetClassAsiChoice({
      currentAsiChoices: character.asiChoices ?? [],
      className: viewingClass,
      classSource: viewingClassSource,
      level: asiPickerLevel,
    })
    const withoutFeat = remainingFeatSelections
      ? applyCharacterCommandResult(
          character,
          projectProficiencyCommandResult(
            character,
            replaceFeatSelectionsCommand(character, character.provenance, remainingFeatSelections),
            calculationContext.classChoices.catalogs,
          ),
        )
      : character
    return otherChoices || withoutFeat !== character
      ? createCharacterCalculationContext(
          otherChoices ? { ...withoutFeat, asiChoices: otherChoices } : withoutFeat,
          calculationContext.lookups.primary,
          calculationContext.lookups.raw,
        ).abilityScores.intrinsic
      : calculationContext.abilityScores.intrinsic
  }, [
    asiPickerLevel,
    calculationContext,
    character,
    epicAsiPicker,
    epicBoonAsiBefore,
    viewingClass,
    viewingClassSource,
    remainingFeatSelections,
  ])
  const slot = useMemo(() => {
    const catalogs = calculationContext?.classChoices.catalogs
    if (epicPicker)
      return epicPicker.current && withoutEpicPick && catalogs
        ? getRevisedClassFeatSlot(
            withoutEpicPick,
            { ...epicPicker.owner, level: EPIC_BOON_LEVEL },
            catalogs,
          )
        : undefined
    if (
      !revisedFeatSlot ||
      !character ||
      !viewingClass ||
      !viewingClassSource ||
      featPickerLevel == null ||
      !catalogs ||
      (!remainingAsiChoices &&
        appliedAsiChoicesForClass.some((choice) => choice.level === featPickerLevel))
    )
      return undefined
    return getRevisedClassFeatSlot(
      remainingAsiChoices ? { ...character, asiChoices: remainingAsiChoices } : character,
      { name: viewingClass, source: viewingClassSource, level: featPickerLevel },
      catalogs,
    )
  }, [
    revisedFeatSlot,
    character,
    viewingClass,
    viewingClassSource,
    featPickerLevel,
    calculationContext,
    appliedAsiChoicesForClass,
    epicPicker,
    withoutEpicPick,
    remainingAsiChoices,
  ])
  const featPickerSnapshot = useMemo(() => {
    if ((!slot && !remainingAsiChoices) || !character || !viewingClass || !calculationContext)
      return characterSnapshot
    const otherFeats = character.feats.filter(
      (feat) =>
        !isClassAsiFeatForSlot(
          feat,
          viewingClass,
          viewingClassSource,
          featPickerLevel ?? undefined,
        ),
    )
    const withoutFeat =
      otherFeats.length === character.feats.length
        ? character
        : applyCharacterCommandResult(
            character,
            replaceFeatSelectionsCommand(character, character.provenance, otherFeats),
          )
    const remaining =
      epicReplacementContext && epicPicker
        ? epicReplacementContext
        : withoutFeat === character && !remainingAsiChoices
          ? calculationContext
          : createCharacterCalculationContext(
              remainingAsiChoices
                ? { ...withoutFeat, asiChoices: remainingAsiChoices }
                : withoutFeat,
              calculationContext.lookups.primary,
              calculationContext.lookups.raw,
            )
    if (!slot) return { ...characterSnapshot, abilityScores: remaining.abilityScores.total }
    return {
      ...characterSnapshot,
      ...slot,
      ...getFeatPrerequisiteEvidence(remaining.character, remaining.classChoices.catalogs, feats, {
        progression: slot.progression,
        maximumLevel: slot.maximumCharacterLevel,
        rawClasses: remaining.lookups.raw.classesByKey,
        originLookups: remaining.lookups.primary,
      }),
      abilityScores: remaining.abilityScores.total,
      features: remaining.character.features,
      spells:
        remaining === calculationContext
          ? characterSnapshot.spells
          : buildPrerequisiteSnapshot({
              character: remaining.character,
              effectiveSpellProfiles: remaining.character.spells.spellProfiles,
            }).spells,
      progression: slot.progression.map((entry) => ({
        ...findClassReference(entry, characterSnapshot.progression),
        ...entry,
      })),
    }
  }, [
    slot,
    character,
    viewingClass,
    viewingClassSource,
    featPickerLevel,
    calculationContext,
    characterSnapshot,
    epicPicker,
    epicReplacementContext,
    feats,
    remainingAsiChoices,
  ])
  const classicFeatPrerequisites = useMemo(() => {
    if (!character || character.originSystem !== '2014' || !calculationContext || !featPickerLevel)
      return undefined
    const owner = findClassReference(
      { name: viewingClass, source: viewingClassSource },
      character.classProgression,
    )
    if (!owner || featPickerLevel > owner.levels) return undefined
    const { progression, maximumCharacterLevel } = getClassFeatAcquisitionProgression(
      character,
      owner,
      featPickerLevel,
    )
    return {
      ...featPickerSnapshot,
      progression,
      maximumCharacterLevel,
      ...getFeatPrerequisiteEvidence(
        calculationContext.character,
        calculationContext.classChoices.catalogs,
        feats,
        {
          progression,
          maximumLevel: maximumCharacterLevel,
          originLookups: calculationContext.lookups.primary,
        },
      ),
    }
  }, [
    character,
    calculationContext,
    viewingClass,
    viewingClassSource,
    featPickerLevel,
    featPickerSnapshot,
    feats,
  ])
  const prerequisiteSnapshotForFeat = (feat: Feat5e) =>
    (hasStrictFeatPrerequisite(feat.name, feat.source) ? classicFeatPrerequisites : undefined) ??
    featPickerSnapshot

  const featModalFeats = useMemo(() => {
    const counts = new Map<string, number>()
    for (const feat of feats) {
      if (!slot && !hasStrictFeatPrerequisite(feat.name, feat.source)) continue
      const key = getFeatSelectionKey(feat)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const ownerCharacter = epicFeatPicker
      ? (withoutEpicPick ?? character)
      : (calculationContext?.character ?? character)
    const savedInitiateOwner = epicFeatPicker ? (withoutEpicPick ?? character) : character
    const owned = new Set(
      ownerCharacter && counts.size
        ? getFeatSetupOwners(ownerCharacter, []).map((owner) => getFeatSelectionKey(owner.target))
        : [],
    )
    const current = new Set(
      classAsiFeats.filter((feat) => feat.classLevel === featPickerLevel).map(getFeatSelectionKey),
    )
    const available = feats.filter((feat) => {
      const key = getFeatSelectionKey(feat)
      if (!revisedFeatSlot) {
        if (!isNormallySelectableFeat(feat)) return false
        return (
          !hasStrictFeatPrerequisite(feat.name, feat.source) ||
          (!feat.sourceIdentityConflict &&
            counts.get(key) === 1 &&
            (current.has(key) || !owned.has(key)))
        )
      }
      if (!slot) return false
      const openOriginFeat = feat.category === 'O' && !!slot.openFeatCategories
      const canAcquire = isRevisedMagicInitiate(feat)
        ? openOriginFeat &&
          !!savedInitiateOwner &&
          getRevisedMagicInitiateLists(
            savedInitiateOwner,
            feat,
            calculationContext?.lookups.primary,
          ).length > 0
        : !owned.has(key) ||
          (feat.repeatable === true &&
            !deriveFeatOptionSteps(feat).some((step) => step.kind === 'spellcastingClass'))
      return (
        !!feat.source?.trim() &&
        feat.sourceIdentityConflict !== true &&
        counts.get(key) === 1 &&
        (!epicFeatPicker || !isEpicBoonAsiFeat(feat)) &&
        (current.has(key) || canAcquire) &&
        (isNormallySelectableFeat(feat) ||
          (slot.openFeatCategories && (feat.category === 'O' || feat.category === 'EB')))
      )
    })
    if (epicFeatPicker) {
      const ordinaryElsewhere = new Set(withoutEpicPick?.feats.map(getFeatSelectionKey))
      return available.filter(
        (feat) => isRevisedMagicInitiate(feat) || !ordinaryElsewhere.has(getFeatSelectionKey(feat)),
      )
    }
    const merged = buildFeatModalFeats({
      availableFeats: available,
      selectedFeats: effectiveFeats.filter(
        (feat) => !isRevisedMagicInitiate(feat) || current.has(getFeatSelectionKey(feat)),
      ),
      createFallback: (selected) =>
        ({ name: selected.name, source: selected.source, entries: [] }) as Feat5e,
    })
    const assignedElsewhere = new Set(
      effectiveFeats
        .filter(
          (feat) =>
            !viewingClass ||
            !isClassAsiFeatForSlot(
              feat,
              viewingClass,
              viewingClassSource,
              featPickerLevel ?? undefined,
            ),
        )
        .map(getFeatSelectionKey),
    )
    return merged.filter(
      (feat) => isRevisedMagicInitiate(feat) || !assignedElsewhere.has(getFeatSelectionKey(feat)),
    )
  }, [
    feats,
    effectiveFeats,
    featPickerLevel,
    viewingClass,
    viewingClassSource,
    revisedFeatSlot,
    character,
    classAsiFeats,
    slot,
    epicFeatPicker,
    withoutEpicPick,
    calculationContext,
  ])
  const featPickerInitialSelectedIds = useMemo(() => {
    if (epicFeatPicker) return epicFeatPicker.feat ? [getFeatSelectionKey(epicFeatPicker.feat)] : []
    return classAsiFeats
      .filter((feat) => feat.classLevel === featPickerLevel)
      .map(getFeatSelectionKey)
  }, [classAsiFeats, featPickerLevel, epicFeatPicker])

  const updateEpicBoon = (
    slot: EpicBoonSlot,
    replacement: Parameters<typeof replaceEpicBoonSelection>[2],
  ) => {
    if (!character || editingStore.getState().activeCharacter !== character) return false
    const catalogs = calculationContext?.classChoices.catalogs
    const next = replaceEpicBoonSelection(
      character,
      slot,
      replacement,
      catalogs
        ? {
            catalogs,
            feats,
            prerequisites: featPickerSnapshot,
            rawClasses: calculationContext?.lookups.raw.classesByKey,
            originLookups: calculationContext?.lookups.primary,
          }
        : undefined,
    )
    if (next === character) return false
    const patch: Partial<Character> = {}
    if (next.feats !== character.feats) patch.feats = next.feats
    if (next.classFeatChoices !== character.classFeatChoices)
      patch.classFeatChoices = next.classFeatChoices
    if (next.classChoiceSelections !== character.classChoiceSelections)
      patch.classChoiceSelections = next.classChoiceSelections
    if (next.asiChoices !== character.asiChoices) patch.asiChoices = next.asiChoices
    if (next.spells !== character.spells) patch.spells = next.spells
    if (next.proficiencies !== character.proficiencies) patch.proficiencies = next.proficiencies
    if (next.provenance !== character.provenance) patch.provenance = next.provenance
    updateCharacter(character.id, patch)
    return true
  }

  const confirmFeat = (selectedFeats: Feat5e[]) => {
    if (
      !character ||
      editingStore.getState().activeCharacter !== character ||
      !viewingClass ||
      !viewingClassSource ||
      featPickerLevel == null
    )
      return
    if (epicFeatPicker || featPickerOrigin.current) {
      if (
        !epicFeatPicker ||
        !isEpicBoonEditCurrent(featPickerOrigin.current) ||
        selectedFeats.length > 1
      ) {
        toast.info('This Epic Boon slot changed. Reopen it to see the current choices.')
        return
      }
      const selected = selectedFeats[0]
      const key = selected && getFeatSelectionKey(selected)
      if (key && featPickerInitialSelectedIds.includes(key)) {
        setFeatPickerOpen(false)
        setFeatPickerLevel(null)
        return
      }
      const live = key && featModalFeats.find((feat) => getFeatSelectionKey(feat) === key)
      if (
        !live ||
        !checkAllPrerequisites(live, featPickerSnapshot).met ||
        !updateEpicBoon(epicFeatPicker, { feat: live })
      ) {
        toast.info('Choose a currently eligible feat for this Epic Boon slot.')
        return
      }
      const active = editingStore.getState().activeCharacter
      if (active && active !== character && hasFeatOptions(live)) {
        const saved = active.feats.find(
          (row) =>
            getFeatSelectionKey(row) === key &&
            isClassAsiFeatForSlot(row, viewingClass, viewingClassSource, featPickerLevel),
        )
        setOptionsPendingFeat({
          ...saved,
          ...live,
          selectionKind: 'ordinary',
          epicBoon: epicBoonEditContext(active, epicFeatPicker),
        })
      }
      setFeatPickerOpen(false)
      setFeatPickerLevel(null)
      return
    }
    if (
      replacement?.type === 'feat' &&
      (!isCurrentReplacement(replacement, featPickerLevel) ||
        !remainingAsiChoices ||
        selectedFeats.length !== 1)
    ) {
      toast.info('Choose a feat for the current improvement slot.')
      return
    }
    const selected = selectedFeats[0]
    if (
      !featPickerReplacesAsi &&
      selectedFeats.length === 1 &&
      featPickerInitialSelectedIds.includes(getFeatSelectionKey(selected))
    ) {
      setFeatPickerOpen(false)
      setFeatPickerLevel(null)
      return
    }
    if (
      revisedFeatSlot ||
      (selected && hasStrictFeatPrerequisite(selected.name, selected.source))
    ) {
      if (selectedFeats.length > 1) return
      if (selected) {
        const key = getFeatSelectionKey(selected)
        const live = featModalFeats.find((feat) => getFeatSelectionKey(feat) === key)
        if (
          (revisedFeatSlot && !slot) ||
          !live ||
          !checkAllPrerequisites(live, prerequisiteSnapshotForFeat(live)).met
        ) {
          toast.info('Review this slot’s feat prerequisites and try again.')
          return
        }
        selectedFeats = [live]
      }
    }
    const previousKeys = new Set(
      classAsiFeats.filter((feat) => feat.classLevel === featPickerLevel).map(getFeatSelectionKey),
    )
    const otherFeats = effectiveFeats.filter(
      (feat) => !isClassAsiFeatForSlot(feat, viewingClass, viewingClassSource, featPickerLevel),
    )
    const scopedSelections = selectedFeats.slice(0, 1).map((feat) => ({
      ...feat,
      className: viewingClass,
      classSource: viewingClassSource,
      classLevel: featPickerLevel,
    }))
    replaceFeatSelections([...otherFeats, ...scopedSelections], remainingAsiChoices ?? undefined)
    if (remainingAsiChoices && editingStore.getState().activeCharacter === character) return
    const newlyAdded = selectedFeats.find(
      (feat) => !previousKeys.has(getFeatSelectionKey(feat)) && hasFeatOptions(feat),
    )
    if (newlyAdded) {
      const saved = editingStore
        .getState()
        .activeCharacter?.feats.find(
          (row) =>
            getFeatSelectionKey(row) === getFeatSelectionKey(newlyAdded) &&
            isClassAsiFeatForSlot(row, viewingClass, viewingClassSource, featPickerLevel),
        )
      if (saved) setOptionsPendingFeat({ ...saved, ...newlyAdded, selectionKind: 'ordinary' })
    }
    setFeatPickerOpen(false)
    setFeatPickerLevel(null)
  }
  const clearFeatSelection = (level: number) => {
    if (!viewingClass) return
    if (level === EPIC_BOON_LEVEL && epicBoonSlot) {
      updateEpicBoon(epicBoonSlot, null)
      return
    }
    replaceFeatSelections(
      effectiveFeats.filter(
        (feat) => !isClassAsiFeatForSlot(feat, viewingClass, viewingClassSource, level),
      ),
    )
  }
  const applyAsi = (level: number, abilityChanges: Record<string, 1 | 2>) => {
    if (
      !character ||
      editingStore.getState().activeCharacter !== character ||
      !viewingClass ||
      !viewingClassSource
    )
      return
    if (epicAsiPicker || asiPickerOrigin.current) {
      const feat = feats.find(isEpicBoonAsiFeat)
      if (
        !epicAsiPicker?.allowsAsi ||
        !isEpicBoonEditCurrent(asiPickerOrigin.current) ||
        !slot ||
        !epicBoonAsiBefore ||
        !feat ||
        !checkAllPrerequisites(feat, featPickerSnapshot).met ||
        !updateEpicBoon(epicAsiPicker, { abilityChanges, before: epicBoonAsiBefore })
      ) {
        toast.info('Review the Ability Score Improvement prerequisites and score limits.')
        return
      }
      setAsiPickerLevel(null)
      return
    }
    const cap = getAbilityScoreCap(character.variantRules?.allowAbilityScoresAbove20)
    if (
      asiPickerLevel !== level ||
      !asiBefore ||
      (replacement?.type === 'asi' &&
        (!isCurrentReplacement(replacement, level) || !remainingFeatSelections)) ||
      !Object.keys(abilityChanges).every((ability) => asiBefore[ability as AbilityName] < cap)
    )
      return
    const asiChoices = applyClassAsiChoice({
      currentAsiChoices: character.asiChoices ?? [],
      className: viewingClass,
      classSource: viewingClassSource,
      level,
      abilityChanges,
    })
    if (remainingFeatSelections) {
      replaceFeatSelections(remainingFeatSelections, asiChoices)
      if (editingStore.getState().activeCharacter === character) return
    } else updateCharacter(character.id, { asiChoices })
    setAsiPickerLevel(null)
  }
  const resetAsi = (level: number) => {
    if (!character || !viewingClass || !viewingClassSource) return
    if (level === EPIC_BOON_LEVEL && epicBoonSlot) {
      updateEpicBoon(epicBoonSlot, null)
      return
    }
    const asiChoices = resetClassAsiChoice({
      currentAsiChoices: character.asiChoices ?? [],
      className: viewingClass,
      classSource: viewingClassSource,
      level,
    })
    if (!asiChoices) return
    updateCharacter(character.id, { asiChoices })
    clearAsiMode(`${level}|${viewingClass}|${viewingClassSource ?? ''}`)
  }
  const setAsiMode = (levelKey: string, mode: 'asi' | 'feat') => {
    setAsiModeByLevel((previous) => ({ ...previous, [levelKey]: mode }))
  }
  const clearAsiMode = (levelKey: string) => {
    setAsiModeByLevel((previous) => {
      const next = { ...previous }
      delete next[levelKey]
      return next
    })
  }

  return {
    asiBefore,
    characterSnapshot,
    featPickerSnapshot,
    epicBoonSlot,
    editEpicBoonOptions,
    epicBoonAsiPicker:
      epicAsiPicker && epicBoonAsiBefore
        ? { existing: epicAsiPicker.asi?.abilityChanges }
        : undefined,
    requireFeatPrerequisites: (feat: Feat5e) =>
      !!revisedFeatSlot || hasStrictFeatPrerequisite(feat.name, feat.source),
    prerequisiteSnapshotForFeat,
    totalAsi,
    usedAsi:
      (calculationContext?.character.feats.length ?? character?.feats.length ?? 0) +
      countReservedEpicBoonFeatSlots(calculationContext?.classChoices.epicBoonSlots),
    effectiveFeats,
    appliedAsiChoicesForClass,
    classAsiFeats,
    featModalFeats,
    featPickerReplacesAsi,
    featPickerInitialSelectedIds,
    featPickerOpen,
    setFeatPickerOpen,
    featPickerLevel,
    setFeatPickerLevel,
    asiPickerLevel,
    setAsiPickerLevel,
    asiModeByLevel,
    optionsPendingFeat,
    setOptionsPendingFeat,
    confirmFeat,
    clearFeatSelection,
    applyAsi,
    resetAsi,
    setAsiMode,
    clearAsiMode,
    commitFeatWithOptions: (
      feat: PendingFeat,
      selections: FeatOptionSelections,
      allSpells: Spell5e[],
    ) => {
      if (
        (feat.epicBoon &&
          (!isEpicBoonEditCurrent(feat.epicBoon) ||
            !epicBoonSlot?.feat ||
            getFeatSelectionKey(epicBoonSlot.feat) !== getFeatSelectionKey(feat))) ||
        JSON.stringify(currentOptions(feat) ?? {}) !== JSON.stringify(feat.initialOptions ?? {})
      ) {
        toast.info('This feat changed while setup was open. Reopen it to use the current choices.')
        return false
      }
      return editFeatWithOptions(feat, feat.initialOptions ?? {}, selections, allSpells)
    },
  }
}
