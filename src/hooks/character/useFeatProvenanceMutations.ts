import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useStore } from 'zustand'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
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
import { getRevisedMagicInitiateLists } from '@/lib/character/revisedMagicInitiate'
import {
  getFeatSelectionKey,
  isExactOriginFeatChoice,
  isRevisedMagicInitiate,
} from '@/lib/provenance/featSelectionIdentity'
import {
  getSavedRevisedHumanFeat,
  isRevisedHumanFeatAddress,
} from '@/lib/provenance/revisedHumanFeatIdentity'
import type { ChoiceDomain, ChoiceRecord, ProvenanceLedger } from '@/lib/provenance/types'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { emptyProvenance } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Feat5e, GameData, Spell5e } from '@/types/5etools'
import type { AsiChoice, Character, FeatOptionSelections } from '@/types/character'

function isCurrentFeatChoiceSelection(
  rules: Pick<GameData, 'feats' | 'backgrounds' | 'races'>,
  choice: ChoiceRecord,
  character: Character,
  feat: { name: string; source?: string },
) {
  return resolveCurrentOriginFeatChoicePool(
    rules.feats,
    choice,
    character,
    rules.backgrounds,
    rules.races,
  ).eligibleFeats.some((option) => getFeatSelectionKey(option) === getFeatSelectionKey(feat))
}

export function useFeatProvenanceMutations(
  readAdditionalSkills?: (character: Character, feats: readonly Feat5e[]) => readonly string[],
  readAdditionalTools?: (character: Character, feats: readonly Feat5e[]) => readonly string[],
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
    (selectedFeats: SelectedFeat[], asiChoices?: AsiChoice[]) => {
      if (!character) return
      const result = replaceFeatSelectionsCommand(character, ledger, selectedFeats)
      applyCommand(
        asiChoices
          ? { ...result, characterPatch: { ...result.characterPatch, asiChoices } }
          : result,
      )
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
      if (!character || editingStore.getState().activeCharacter !== character) return false
      const choice = ledger.choices.find(({ id, domain }) => id === choiceId && domain === 'feats')
      if (!choice) return false
      const initiate = character.originSystem === '2024' && isRevisedMagicInitiate(feat)
      const requiresExactPool =
        isExactOriginFeatChoice(choice) ||
        isRevisedHumanFeatAddress(choice) ||
        (character.originSystem === '2024' &&
          choice.sourceTag.sourceType === 'background' &&
          !!getSavedRevisedHumanFeat(ledger))
      let exactOptionPool: string[] | undefined
      if (initiate || requiresExactPool) {
        const rules = filterCharacterGameData(useGameDataStore.getState().gameData, {
          allowedSources: character.allowedSources,
          originSystem: character.originSystem,
          preferNewerPrintings: character.variantRules?.preferNewerPrintings,
        })
        if (initiate) {
          const matches = rules.feats.filter(isRevisedMagicInitiate)
          if (
            matches.length !== 1 ||
            !getRevisedMagicInitiateLists(character, matches[0], calculation?.lookups.primary, {
              ...feat,
              provenanceChoiceId: choiceId,
            }).length
          ) {
            toast.info('All Magic Initiate spell lists are already assigned or unavailable.')
            return false
          }
        }
        if (requiresExactPool) {
          const current = resolveCurrentOriginFeatChoicePool(
            rules.feats,
            choice,
            character,
            rules.backgrounds,
            rules.races,
          )
          if (
            !current.eligibleFeats.some(
              (option) => getFeatSelectionKey(option) === getFeatSelectionKey(feat),
            )
          ) {
            toast.info('The feat or its origin source is currently unavailable.')
            return false
          }
          exactOptionPool = current.exactOptionPool
        }
      }
      const result = resolveFeatChoiceCommand(character, ledger, choiceId, feat, exactOptionPool)
      if (result.provenanceUpdate === ledger) return false
      applyCommand(result)
      return true
    },
    [character, ledger, applyCommand, calculation, editingStore],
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
        resolveProficiencyChoiceCommand(
          character,
          ledger,
          domain,
          itemName,
          adding,
          choiceId,
          calculation?.classChoices.catalogs,
        ),
      )
    },
    [character, ledger, applyCommand, calculation],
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
        const choice =
          feat.provenanceChoiceId &&
          latest.provenance.choices.find(
            ({ id, domain }) => id === feat.provenanceChoiceId && domain === 'feats',
          )
        if (
          choice &&
          (isExactOriginFeatChoice(choice) || isRevisedHumanFeatAddress(choice)) &&
          !isCurrentFeatChoiceSelection(rules, choice, latest, feat)
        )
          throw new RangeError(
            'The feat or its background is unavailable from the current sources.',
          )
        const current = getCachedCharacterCalculationContext(latest, rules, gameData?.lookups)
        const result = confirmFeatOptionsCommand(latest, feat, oldOptions, newSelections, {
          effectiveCharacter: withAdditionalFeatSkillProficiencies(
            current.effectiveCharacter,
            readAdditionalSkills?.(current.effectiveCharacter, rules.feats),
            readAdditionalTools?.(current.effectiveCharacter, rules.feats),
          ),
          effectiveAbilityScores: current.abilityScores.total,
          feats: rules.feats,
          spells: allSpells,
          catalogs: current.classChoices.catalogs,
          lookups: current.lookups.primary,
          rawLookups: current.lookups.raw,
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
        toast.info(
          error instanceof Error ? error.message : 'The feat choices could not be saved.',
          { history: { title: 'The feat choices could not be saved.' } },
        )
        return false
      }
    },
    [editingStore, characterId, editSession, readAdditionalSkills, readAdditionalTools],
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
