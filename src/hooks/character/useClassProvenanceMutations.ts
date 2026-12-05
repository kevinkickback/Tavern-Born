import { useCallback, useMemo } from 'react'
import { useStore } from 'zustand'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useCommitClassChoice } from '@/hooks/character/useCommitClassChoice'
import { useStartingEquipmentConfirmation } from '@/hooks/character/useStartingEquipmentConfirmation'
import { useItemLookup } from '@/hooks/data/useGameData'
import { useStartingEquipmentAuthority } from '@/hooks/data/useStartingEquipment'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  applyClassChoiceSelectionWithGrantsCommand,
  retainSavedFeatureOptionsCommand,
} from '@/lib/character/commands/classChoiceCommands'
import {
  applyClassEquipmentChoiceCommand,
  applyClassSelectionCommand,
} from '@/lib/character/commands/classCommands'
import { setHistoricalProficiencySetupCommand } from '@/lib/character/commands/historicalProficiencyCommands'
import { getOptionalPoolSelectionHandle } from '@/lib/character/optionalClassPoolSelections'
import type { ProvenanceLedger } from '@/lib/provenance/types'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { emptyProvenance } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { FavoredEnemySetup, StartingEquipmentItemChoices } from '@/types/character'
import type { NormalizedCharacterChoice, NormalizedChoiceOptionReference } from '@/types/classRules'

export function useClassProvenanceMutations() {
  const editingStore = useCharacterEditingStore()
  const character = useStore(editingStore, (s) => s.activeCharacter)
  const editSession = useStore(editingStore, (s) => s.editSession)
  const sourceData = useGameDataStore((state) => state.gameData)
  const updateCharacter = useStore(editingStore, (s) => s.updateCharacter)
  const itemLookup = useItemLookup()
  const calculationContext = useCharacterCalculationContext(character)
  const { getPolicy: getEquipmentPolicy } = useStartingEquipmentAuthority()
  const { confirmEquipment } = useStartingEquipmentConfirmation(sourceData)

  const ledger = useMemo<ProvenanceLedger>(
    () => character?.provenance ?? emptyProvenance(),
    [character],
  )
  const commitClassChoice = useCommitClassChoice()

  const applyClassSelection = useCallback(
    (
      cls: {
        name: string
        source: string
        proficiency?: string[]
        startingEquipment?: unknown
        startingProficiencies?: {
          armor?: string[]
          weapons?: string[]
          tools?: string[]
          toolProficiencies?: Record<
            string,
            number | boolean | { choose?: { from?: string[]; count?: number } }
          >[]
          skills?: Array<string | Record<string, unknown>>
        }
      },
      subclass?: { name: string; source?: string },
    ) => {
      const latest = editingStore.getState().activeCharacter
      if (
        !hasCurrentCharacterSourceContext(
          latest,
          character,
          useGameDataStore.getState().gameData,
          sourceData,
        )
      )
        throw new RangeError('Source rules changed. Review the current Class before confirming.')
      if (!latest) return
      const result = applyClassSelectionCommand(
        latest,
        latest.provenance,
        cls,
        subclass,
        itemLookup,
        {
          startingEquipmentPolicy: getEquipmentPolicy(latest, 'class', cls),
          raceResolution: calculationContext?.raceResolution,
          spellsByKey: calculationContext?.lookups.primary.spellsByKey,
          rawSpellsByKey: calculationContext?.lookups.raw.spellsByKey,
          classChoiceFeatureCatalogs: calculationContext?.classChoices.catalogs,
          spellContext: calculationContext?.classChoices.spellContext,
        },
      )
      updateCharacter(latest.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
    [
      editingStore,
      character,
      updateCharacter,
      itemLookup,
      calculationContext,
      getEquipmentPolicy,
      sourceData,
    ],
  )

  const applyClassEquipmentChoice = useCallback(
    (
      cls: {
        name: string
        source: string
        startingEquipment?: unknown
      },
      blockIndex: number,
      choice: string,
      genericSelections?: Readonly<StartingEquipmentItemChoices>,
    ) => {
      confirmEquipment(
        'class',
        (current) =>
          applyClassEquipmentChoiceCommand(
            current,
            current.provenance,
            cls,
            blockIndex,
            choice,
            itemLookup,
            genericSelections,
            getEquipmentPolicy(current, 'class', cls),
          ),
        genericSelections ? { items: true } : { packages: blockIndex },
      )
    },
    [confirmEquipment, itemLookup, getEquipmentPolicy],
  )

  const applyClassChoiceSelection = useCallback(
    (
      choice: NormalizedCharacterChoice,
      selected: readonly NormalizedChoiceOptionReference[],
      favoredEnemy?: FavoredEnemySetup,
      expectedSelectionHandle?: string,
      progressionGainLevel?: number,
    ) => {
      const latest = editingStore.getState().activeCharacter
      if (
        editingStore.getState().editSession !== editSession ||
        !hasCurrentCharacterSourceContext(
          latest,
          character,
          useGameDataStore.getState().gameData,
          sourceData,
        )
      )
        throw new RangeError('Source rules changed. Review the current choice before confirming.')
      if (!latest) return
      const current =
        calculationContext &&
        createCharacterCalculationContext(
          latest,
          calculationContext.lookups.primary,
          calculationContext.lookups.raw,
        )
      const result = applyClassChoiceSelectionWithGrantsCommand(
        latest,
        latest.provenance,
        choice,
        selected,
        current?.classChoices,
        favoredEnemy,
        expectedSelectionHandle,
        progressionGainLevel,
      )
      commitClassChoice(latest, result)
    },
    [editingStore, character, editSession, sourceData, commitClassChoice, calculationContext],
  )

  const retainSavedFeatureOptions = useCallback(
    (choiceId: string, keys: readonly string[], expectedSelectionHandle?: string) => {
      if (!character) return
      const latest = editingStore.getState().activeCharacter
      if (
        !latest ||
        latest.id !== character.id ||
        editingStore.getState().editSession !== editSession
      )
        throw new RangeError('The active character changed. Review the saved choice.')
      const current =
        calculationContext &&
        hasCurrentCharacterSourceContext(
          latest,
          character,
          useGameDataStore.getState().gameData,
          sourceData,
        )
          ? createCharacterCalculationContext(
              latest,
              calculationContext.lookups.primary,
              calculationContext.lookups.raw,
            )
          : undefined
      const result = retainSavedFeatureOptionsCommand(
        latest,
        latest.provenance,
        choiceId,
        keys,
        current?.classChoices,
        expectedSelectionHandle,
      )
      commitClassChoice(latest, result)
    },
    [editingStore, character, editSession, sourceData, commitClassChoice, calculationContext],
  )

  return {
    setHistoricalProficiencySetup: (
      choice: NormalizedCharacterChoice,
      alreadyProficient: boolean,
      expectedSelectionHandle?: string,
    ) => {
      if (!character || !calculationContext?.classChoices.catalogs) return
      const state = editingStore.getState()
      if (
        state.activeCharacter !== character ||
        state.editSession !== editSession ||
        useGameDataStore.getState().gameData !== sourceData
      )
        throw new RangeError('The character or its sources changed. Review the current choice.')
      const prior = character.classChoiceSelections?.find(({ choiceId }) => choiceId === choice.id)
      if (
        expectedSelectionHandle !== undefined &&
        expectedSelectionHandle !== (prior ? getOptionalPoolSelectionHandle(prior) : '')
      )
        throw new RangeError('The saved proficiency setup changed. Review the current choice.')
      if (prior?.proficiencyAtGain?.alreadyProficient === alreadyProficient) return
      const result = setHistoricalProficiencySetupCommand(
        character,
        ledger,
        choice,
        alreadyProficient,
        calculationContext.classChoices.catalogs,
      )
      commitClassChoice(character, result)
    },
    applyClassSelection,
    applyClassEquipmentChoice,
    applyClassChoiceSelection,
    retainSavedFeatureOptions,
  }
}
