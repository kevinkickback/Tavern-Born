import {
  getLanguageChoiceOptions,
  type LanguageChoiceAddress,
  type LanguageChoiceCatalog,
  languageSelectionKeys,
  matchLanguageChoice,
  sameLanguageSelection,
} from '@/lib/character/languageChoices'
import { normalizeKey } from '@/lib/provenance/normalization'
import type { Character } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from '../classChoiceFeatureCatalogs'
import { applyCharacterCommandResult } from './featCommandSupport'
import { resolveProficiencyChoiceCommand } from './featCommands'

export function confirmLanguageChoice(
  character: Character,
  address: LanguageChoiceAddress,
  opening: readonly string[],
  selected: readonly string[],
  authorization: {
    rules: LanguageChoiceCatalog
    currentLanguages?: readonly string[]
    catalogs?: ClassChoiceFeatureCatalogs
  },
) {
  const choice = matchLanguageChoice(character, address)
  const keys = languageSelectionKeys(selected)
  if (
    !choice ||
    !sameLanguageSelection(choice.selected, opening) ||
    keys.length !== selected.length ||
    keys.length > choice.chooseCount ||
    keys.includes('')
  )
    return
  if (sameLanguageSelection(choice.selected, selected))
    return { characterPatch: {}, provenanceUpdate: character.provenance }

  const removed = choice.selected.filter((name) => !keys.includes(normalizeKey(name)))
  const retained = new Set(choice.selected.map(normalizeKey))
  const added = keys.filter((key) => !retained.has(key))
  const eligible = new Map(
    getLanguageChoiceOptions(
      character,
      choice,
      authorization.rules,
      authorization.currentLanguages ?? character.proficiencies.languages,
    ).map((name) => [normalizeKey(name), name]),
  )
  if (added.some((key) => !eligible.has(key))) return

  let current = character
  let patch: Partial<Character> = {}
  const apply = (name: string, adding: boolean) => {
    const result = resolveProficiencyChoiceCommand(
      current,
      current.provenance,
      'languages',
      name,
      adding,
      choice.id,
      authorization.catalogs,
    )
    patch = { ...patch, ...result.characterPatch }
    current = applyCharacterCommandResult(current, result)
  }
  for (const name of removed) apply(name, false)
  for (const key of added) {
    const name = eligible.get(key)
    if (name) apply(name, true)
  }
  const provenanceUpdate = {
    ...current.provenance,
    choices: current.provenance.choices.map((row) => {
      if (row.id !== choice.id) return row
      const byKey = new Map(row.selected.map((name) => [normalizeKey(name), name]))
      return {
        ...row,
        selected: selected.flatMap((name) => {
          const applied = byKey.get(normalizeKey(name))
          return applied ? [applied] : []
        }),
      }
    }),
  }
  return { characterPatch: patch, provenanceUpdate }
}
