import { useStore } from 'zustand'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { captureLanguageChoiceHistory } from '@/lib/character/characterChoiceHistory'
import { confirmLanguageChoice } from '@/lib/character/commands/confirmLanguageChoice'
import type { LanguageChoiceAddress } from '@/lib/character/languageChoices'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'

export function useLanguageChoiceMutations() {
  const store = useCharacterEditingStore()
  const character = useStore(store, (state) => state.activeCharacter)
  const editSession = useStore(store, (state) => state.editSession)
  const renderedData = useGameDataStore((state) => state.gameData)
  return (
    address: LanguageChoiceAddress,
    opening: readonly string[],
    selected: readonly string[],
    {
      capture = true,
      additionalLanguages = [],
    }: { capture?: boolean; additionalLanguages?: readonly string[] } = {},
  ): boolean => {
    const state = store.getState()
    const { gameData } = useGameDataStore.getState()
    if (
      !character ||
      state.activeCharacter !== character ||
      state.editSession !== editSession ||
      gameData !== renderedData
    )
      return false
    const rules = filterCharacterGameData(gameData, {
      allowedSources: character.allowedSources,
      originSystem: character.originSystem,
      preferNewerPrintings: character.variantRules?.preferNewerPrintings,
    })
    const calculation = getCachedCharacterCalculationContext(character, rules, gameData?.lookups)
    const result = confirmLanguageChoice(character, address, opening, selected, {
      rules,
      currentLanguages: [...calculation.character.proficiencies.languages, ...additionalLanguages],
      catalogs: calculation.classChoices.catalogs,
    })
    if (!result) return false
    if (result.provenanceUpdate === character.provenance) return true
    const patch = { ...result.characterPatch, provenance: result.provenanceUpdate }
    state.updateCharacter(
      character.id,
      patch,
      capture ? captureLanguageChoiceHistory(character, { ...character, ...patch }, [address]) : [],
    )
    return store.getState().activeCharacter !== character
  }
}
