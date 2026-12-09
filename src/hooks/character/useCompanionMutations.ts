import { useCommitClassChoice } from '@/hooks/character/useCommitClassChoice'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  removeCompanionCommand,
  saveCompanionCommand,
} from '@/lib/character/commands/companionCommands'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { validateCharacterData } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'

export interface CompanionEditSession {
  character: Character
  calculation: CharacterCalculationContext
  session?: symbol
  sourceData: GameData | null
}

export type CompanionMutations = ReturnType<typeof useCompanionMutations>

export function useCompanionMutations() {
  const store = useCharacterEditingStore()
  const sourceData = useGameDataStore((state) => state.gameData)
  const commitClassChoice = useCommitClassChoice()

  function begin(
    character: Character,
    calculation: CharacterCalculationContext,
  ): CompanionEditSession {
    return { character, calculation, session: store.getState().editSession, sourceData }
  }

  function current(opening: CompanionEditSession, requireCurrentSource: boolean) {
    const state = store.getState()
    const before = opening.character
    if (state.activeCharacter !== before || state.editSession !== opening.session)
      throw new RangeError('The character changed. Reopen this dialog and try again.')
    if (
      requireCurrentSource &&
      !hasCurrentCharacterSourceContext(
        state.activeCharacter,
        before,
        useGameDataStore.getState().gameData,
        opening.sourceData,
      )
    )
      throw new RangeError('The companion’s source changed. Reopen this dialog and try again.')
    return state
  }

  function save(opening: CompanionEditSession, input: Parameters<typeof saveCompanionCommand>[2]) {
    const state = current(opening, false)
    const { characterPatch, createdId } = saveCompanionCommand(
      opening.character,
      opening.calculation,
      input,
    )
    if ('companionDetails' in characterPatch) current(opening, true)
    if (Object.keys(characterPatch).length) {
      const before = opening.character
      const validation = validateCharacterData({ ...before, ...characterPatch })
      if (validation) throw new RangeError(validation)
      state.updateCharacter(before.id, characterPatch)
      if (store.getState().activeCharacter === before)
        throw new Error('The companion changes couldn’t be applied.')
    }
    return createdId
  }

  function remove(opening: CompanionEditSession, id: string) {
    const state = current(opening, false)
    const before = opening.character
    const { kind, ...result } = removeCompanionCommand(before, opening.calculation, id)
    if (kind === 'choice') {
      current(opening, true)
      commitClassChoice(before, result)
    } else state.updateCharacter(before.id, result.characterPatch)
    if (store.getState().activeCharacter === before)
      throw new Error('The companion changes couldn’t be applied.')
  }

  return { begin, save, remove }
}
