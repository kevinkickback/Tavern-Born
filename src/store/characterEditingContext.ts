import { createContext, useContext } from 'react'
import { toast } from 'sonner'
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { retainActiveChoiceHistory } from '@/lib/character/characterChoiceHistory'
import { withFeatChoiceHistory } from '@/lib/character/characterFeatHistory'
import { withProficiencyChoiceHistory } from '@/lib/character/characterProficiencyHistory'
import { groupPlayerHistory } from '@/lib/character/characterSpellHistory'
import type { Character } from '@/types/character'
import type { PendingPlayerHistoryEntry } from '@/types/characterHistory'
import { parseCharacterUpdate, useCharacterStore } from './characterStore'

interface CharacterEditingState {
  activeCharacter: Character | null
  editSession?: symbol
  updateCharacter: (
    id: string,
    updates: Partial<Character>,
    pendingHistory?: readonly PendingPlayerHistoryEntry[],
  ) => void | Promise<void>
}

type CharacterEditingStore = Pick<
  StoreApi<CharacterEditingState>,
  'getState' | 'getInitialState' | 'subscribe'
>

export const CharacterEditingContext = createContext<CharacterEditingStore>(useCharacterStore)

export function useCharacterEditingStore() {
  return useContext(CharacterEditingContext)
}

export function useEditingCharacter() {
  return useStore(useCharacterEditingStore(), (state) => state.activeCharacter)
}

export function createCharacterEditingDraft(
  character: Character | null,
  {
    initialHistory = [],
    creating = false,
  }: { initialHistory?: readonly PendingPlayerHistoryEntry[]; creating?: boolean } = {},
) {
  return createStore<
    CharacterEditingState & { pendingHistory: readonly PendingPlayerHistoryEntry[] }
  >((set, get) => ({
    activeCharacter: character,
    editSession: Symbol(),
    pendingHistory: initialHistory,
    updateCharacter: (id, updates, events = []) => {
      const { activeCharacter: current, pendingHistory } = get()
      if (current?.id !== id) return
      const parsed = parseCharacterUpdate(current, updates)
      if (!parsed.data) {
        toast.error('The choice could not be applied to this draft.')
        return
      }
      const accepted = groupPlayerHistory(
        pendingHistory,
        withProficiencyChoiceHistory(
          current,
          parsed.data,
          updates,
          withFeatChoiceHistory(current, parsed.data, updates, events),
        ),
      )
      set({
        activeCharacter: parsed.data,
        pendingHistory: creating ? retainActiveChoiceHistory(accepted, parsed.data) : accepted,
      })
    },
  }))
}
