import { createContext, useContext } from 'react'
import { toast } from 'sonner'
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'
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
  initialHistory: readonly PendingPlayerHistoryEntry[] = [],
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
      set({
        activeCharacter: parsed.data,
        pendingHistory: groupPlayerHistory(pendingHistory, events),
      })
    },
  }))
}
