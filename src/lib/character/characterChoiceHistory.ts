import { is2024OriginLanguageChoice } from '@/lib/calculations/languageOrigin'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { ChoiceRecord } from '@/lib/provenance/types'
import type { Character } from '@/types/character'
import type {
  LanguageChoiceHistoryOwner,
  PendingLanguageChoiceHistoryEntry,
  PendingPlayerHistoryEntry,
} from '@/types/characterHistory'
import { retainCreatorClassHistory } from './characterClassChoiceHistory'
import { retainCreatorFeatHistory } from './characterFeatHistory'
import { retainCreatorFeatSetupHistory } from './characterFeatSetupHistory'
import { retainCreatorProficiencyHistory } from './characterProficiencyHistory'
import { retainCreatorRacialSpellHistory } from './characterRacialSpellHistory'
import { retainActiveSkilledHistory } from './characterSkilledHistory'
import {
  type LanguageChoiceAddress,
  languageSelectionKeys,
  matchLanguageChoice,
} from './languageChoices'

function getLanguageChoiceOwner(choice: ChoiceRecord): LanguageChoiceHistoryOwner | undefined {
  if (choice.domain !== 'languages') return
  const { sourceType, sourceName, sourceRef, grantSource, grantVariant } = choice.sourceTag
  if (grantSource || grantVariant) return
  if (is2024OriginLanguageChoice(choice)) return { type: 'origin-2024' }
  if (
    (sourceType === 'race' || sourceType === 'subrace' || sourceType === 'background') &&
    sourceName.trim() &&
    sourceRef?.trim()
  )
    return { type: sourceType, name: sourceName, source: sourceRef }
}

export function languageHistoryAddressKey({
  choiceId,
  owner,
}: Pick<PendingLanguageChoiceHistoryEntry, 'choiceId' | 'owner'>) {
  return JSON.stringify([
    choiceId,
    owner.type,
    ...('name' in owner
      ? [normalizeOwnerIdentity(owner.name), normalizeOwnerIdentity(owner.source)]
      : []),
  ])
}

export function captureLanguageChoiceHistory(
  previous: Character,
  next: Character,
  addresses: readonly LanguageChoiceAddress[],
): PendingLanguageChoiceHistoryEntry[] {
  const operationId = crypto.randomUUID()
  const at = new Date().toISOString()
  return addresses.flatMap((address) => {
    const opening = matchLanguageChoice(previous, address)
    const choice = matchLanguageChoice(next, address)
    const owner = choice && getLanguageChoiceOwner(choice)
    if (!opening || !choice || !owner) return []
    const before = languageSelectionKeys(opening.selected)
    const after = languageSelectionKeys(choice.selected)
    if (JSON.stringify(before) === JSON.stringify(after)) return []
    return [
      {
        actor: 'player',
        kind: 'language-choice',
        id: crypto.randomUUID(),
        at,
        operationId,
        owner,
        choiceId: choice.id,
        ownerLabel: choice.sourceTag.sourceName,
        before,
        after,
      },
    ]
  })
}

/** Creation can abandon a source before the player creates the character. */
export function retainActiveChoiceHistory(
  history: readonly PendingPlayerHistoryEntry[],
  character: Character,
  previous?: Character,
) {
  const skilled = retainActiveSkilledHistory(history, character)
  const featSetup = retainCreatorFeatSetupHistory(skilled, character)
  const feats = retainCreatorFeatHistory(featSetup, character)
  const racialSpells = retainCreatorRacialSpellHistory(feats, character, previous)
  const classChoices = retainCreatorClassHistory(racialSpells, character)
  const activeHistory = retainCreatorProficiencyHistory(classChoices, character)
  if (!activeHistory.some(({ kind }) => kind === 'language-choice')) return activeHistory
  const active = new Set(
    character.provenance.choices.flatMap((choice) => {
      const owner = getLanguageChoiceOwner(choice)
      return owner ? [languageHistoryAddressKey({ choiceId: choice.id, owner })] : []
    }),
  )
  return activeHistory.filter(
    (event) => event.kind !== 'language-choice' || active.has(languageHistoryAddressKey(event)),
  )
}
