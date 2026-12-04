import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { useStore } from 'zustand'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { captureFeatSetupHistory } from '@/lib/character/characterFeatSetupHistory'
import { captureSkilledSkillHistory } from '@/lib/character/characterSkilledHistory'
import type { CharacterCommandResult } from '@/lib/character/commands/commandResult'
import { confirmFeatOptionsCommand } from '@/lib/character/commands/confirmFeatOptions'
import {
  type FeatOptionTarget,
  removeFeatChoiceCommand,
  replaceBonusFeatSelectionsCommand,
  replaceFeatSelectionsCommand,
  resolveFeatChoiceCommand,
  resolveProficiencyChoiceCommand,
  type SelectedFeat,
} from '@/lib/character/commands/featCommands'
import { projectProficiencyCommandResult } from '@/lib/character/commands/proficiencyProjection'
import { withAdditionalFeatSkillProficiencies } from '@/lib/character/featSkillSelections'
import type { ChoiceDomain, ProvenanceLedger } from '@/lib/provenance/types'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { emptyProvenance } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'

export function useFeatProvenanceMutations(
  readAdditionalSkills?: (character: Character, feats: readonly Feat5e[]) => readonly string[],
) {
  const editingStore = useCharacterEditingStore()
  const mountedStore = useRef<typeof editingStore | null>(editingStore)
  useLayoutEffect(() => {
    mountedStore.current = editingStore
    return () => {
      mountedStore.current = null
    }
  }, [editingStore])
  const character = useStore(editingStore, (state) => state.activeCharacter)
  const characterId = character?.id
  const editSession = useStore(editingStore, (state) => state.editSession)
  const updateCharacter = useStore(editingStore, (state) => state.updateCharacter)
  const calculation = useCharacterCalculationContext(character)
  const ledger = useMemo<ProvenanceLedger>(
    () => character?.provenance ?? emptyProvenance(),
    [character],
  )

  const applyCommand = useCallback(
    (result: CharacterCommandResult) => {
      if (
        !character ||
        editingStore.getState().activeCharacter !== character ||
        (Object.keys(result.characterPatch).length === 0 && result.provenanceUpdate === ledger)
      )
        return
      const projected = projectProficiencyCommandResult(
        character,
        result,
        calculation?.classChoices.catalogs,
      )
      updateCharacter(
        character.id,
        { ...projected.characterPatch, provenance: projected.provenanceUpdate },
        undefined,
        projected.proficiencyEdit,
      )
    },
    [character, ledger, editingStore, updateCharacter, calculation],
  )

  const replaceFeatSelections = useCallback(
    (selectedFeats: SelectedFeat[]) => {
      if (!character) return
      applyCommand(replaceFeatSelectionsCommand(character, ledger, selectedFeats))
    },
    [character, ledger, applyCommand],
  )

  const replaceBonusFeatSelections = useCallback(
    (selectedFeats: Array<{ name: string; source?: string }>) => {
      if (!character) return
      applyCommand(replaceBonusFeatSelectionsCommand(character, ledger, selectedFeats))
    },
    [character, ledger, applyCommand],
  )

  const resolveFeatChoiceSelection = useCallback(
    (choiceId: string, feat: { name: string; source?: string }) => {
      if (!character) return
      applyCommand(resolveFeatChoiceCommand(character, ledger, choiceId, feat))
    },
    [character, ledger, applyCommand],
  )

  const removeFeatChoiceSelection = useCallback(
    (choiceId: string, featName: string, featSource?: string) => {
      if (!character) return
      applyCommand(removeFeatChoiceCommand(character, ledger, choiceId, featName, featSource))
    },
    [character, ledger, applyCommand],
  )

  const resolveChoiceSelection = useCallback(
    (
      domain: Extract<ChoiceDomain, 'skills' | 'languages' | 'tools' | 'armor' | 'weapons'>,
      itemName: string,
      adding: boolean,
      choiceId?: string,
    ) => {
      if (!character) return
      applyCommand(
        resolveProficiencyChoiceCommand(character, ledger, domain, itemName, adding, choiceId),
      )
    },
    [character, ledger, applyCommand],
  )

  const editFeatWithOptions = useCallback(
    (
      feat: FeatOptionTarget,
      oldOptions: FeatOptionSelections,
      newSelections: FeatOptionSelections,
      allSpells?: Spell5e[],
    ) => {
      try {
        const {
          activeCharacter: latest,
          editSession: currentSession,
          updateCharacter,
        } = editingStore.getState()
        if (
          mountedStore.current !== editingStore ||
          !latest ||
          latest.id !== characterId ||
          currentSession !== editSession
        )
          throw new RangeError('The character changed. Reopen the feat choices.')
        const { gameData } = useGameDataStore.getState()
        const rules = filterCharacterGameData(gameData, {
          allowedSources: latest.allowedSources,
          originSystem: latest.originSystem,
          preferNewerPrintings: latest.variantRules?.preferNewerPrintings,
        })
        const current = getCachedCharacterCalculationContext(latest, rules, gameData?.lookups)
        const result = confirmFeatOptionsCommand(latest, feat, oldOptions, newSelections, {
          effectiveCharacter: withAdditionalFeatSkillProficiencies(
            current.character,
            readAdditionalSkills?.(latest, rules.feats),
          ),
          feats: rules.feats,
          spells: allSpells,
          catalogs: current.classChoices.catalogs,
        })
        updateCharacter(
          latest.id,
          { ...result.characterPatch, provenance: result.provenanceUpdate },
          result.skilledChange
            ? captureSkilledSkillHistory([result.skilledChange])
            : captureFeatSetupHistory(result.featSetupChange),
        )
        if (editingStore.getState().activeCharacter === latest)
          throw new RangeError('The feat choices could not be applied to the draft.')
        return true
      } catch (error) {
        toast.info(error instanceof Error ? error.message : 'The feat choices could not be saved.')
        return false
      }
    },
    [editingStore, characterId, editSession, readAdditionalSkills],
  )

  const clearFeatWithOptions = useCallback(
    (feat: FeatOptionTarget, oldOptions: FeatOptionSelections) =>
      editFeatWithOptions(feat, oldOptions, {}),
    [editFeatWithOptions],
  )

  return {
    replaceFeatSelections,
    replaceBonusFeatSelections,
    resolveFeatChoiceSelection,
    removeFeatChoiceSelection,
    resolveChoiceSelection,
    editFeatWithOptions,
    clearFeatWithOptions,
  }
}
