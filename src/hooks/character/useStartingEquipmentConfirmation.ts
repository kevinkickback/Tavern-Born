import { useCallback, useLayoutEffect, useRef } from 'react'
import { useStore } from 'zustand'
import { startingEquipmentSetupHandle } from '@/lib/5etools/startingEquipmentPolicy'
import {
  captureStartingEquipmentHistory,
  type StartingEquipmentHistoryIntent,
} from '@/lib/character/characterEquipmentHistory'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import type { CharacterCommandResult } from '@/lib/character/commands/commandResult'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'

/** Quantity pickers retain this callback from opening through confirmation. */
export function useStartingEquipmentConfirmation(sourceData: GameData | null) {
  const store = useCharacterEditingStore()
  const opening = useStore(store, (state) => state.activeCharacter)
  const session = useStore(store, (state) => state.editSession)
  const mounted = useRef<typeof store | null>(store)
  useLayoutEffect(() => {
    mounted.current = store
    return () => {
      mounted.current = null
    }
  }, [store])

  const readEquipmentDraft = useCallback(
    (role: 'class' | 'background') => {
      const { activeCharacter: current, editSession } = store.getState()
      if (
        mounted.current !== store ||
        session !== editSession ||
        !current ||
        !opening ||
        !hasCurrentCharacterSourceContext(
          current,
          opening,
          useGameDataStore.getState().gameData,
          sourceData,
        ) ||
        startingEquipmentSetupHandle(current, role) !== startingEquipmentSetupHandle(opening, role)
      )
        throw new RangeError(
          'Starting equipment changed. Review the current choice before confirming.',
        )
      return current
    },
    [store, opening, session, sourceData],
  )

  const confirmEquipment = useCallback(
    (
      role: 'class' | 'background',
      apply: (character: Character) => CharacterCommandResult,
      intent?: StartingEquipmentHistoryIntent,
    ) => {
      const current = readEquipmentDraft(role)
      const result = apply(current)
      store
        .getState()
        .updateCharacter(
          current.id,
          { ...result.characterPatch, provenance: result.provenanceUpdate },
          intent && captureStartingEquipmentHistory(current, result.characterPatch, role, intent),
        )
      if (store.getState().activeCharacter === current)
        throw new RangeError('The starting equipment could not be applied to the draft.')
    },
    [store, readEquipmentDraft],
  )
  return { confirmEquipment, readEquipmentDraft }
}
