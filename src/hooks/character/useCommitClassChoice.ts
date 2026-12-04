import { useCallback } from 'react'
import { captureClassChoiceHistory } from '@/lib/character/characterClassChoiceHistory'
import { captureFeatSetupHistory } from '@/lib/character/characterFeatSetupHistory'
import type { CharacterCommandResult } from '@/lib/character/commands/commandResult'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import type { Character } from '@/types/character'

export function useCommitClassChoice() {
  const store = useCharacterEditingStore()
  return useCallback(
    (character: Character, result: CharacterCommandResult) => {
      const state = store.getState()
      if (
        state.activeCharacter !== character ||
        (!Object.keys(result.characterPatch).length &&
          result.provenanceUpdate === character.provenance)
      )
        return
      const patch = { ...result.characterPatch, provenance: result.provenanceUpdate }
      state.updateCharacter(
        character.id,
        patch,
        [
          ...captureClassChoiceHistory(character, { ...character, ...patch }),
          ...captureFeatSetupHistory(result.featSetupChange),
        ],
        result.proficiencyEdit,
      )
    },
    [store],
  )
}
