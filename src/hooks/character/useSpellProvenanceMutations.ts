import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { refreshNativeRacialSpellState } from '@/lib/calculations/nativeRacialSpells'
import { captureSpellHistory } from '@/lib/character/characterSpellHistory'
import {
  getManagedSpellEditConsequences,
  type ManagedClassSpellRequest,
  setManagedClassSpellChoicesCommand,
} from '@/lib/character/commands/managedClassSpellCommands'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'

export interface ManagedSpellConfirmation {
  consequences: string[]
  confirm: () => void
  cancel: () => void
}

export function useSpellProvenanceMutations() {
  const editingStore = useCharacterEditingStore()
  const mountedStore = useRef(editingStore)
  useLayoutEffect(() => {
    mountedStore.current = editingStore
  }, [editingStore])
  const characterId = useStore(editingStore, (state) => state.activeCharacter?.id)
  const editSession = useStore(editingStore, (state) => state.editSession)
  const [spellConfirmation, setSpellConfirmation] = useState<ManagedSpellConfirmation>()

  const finishClassSpellChoices = useCallback(
    function finish(
      requests: readonly ManagedClassSpellRequest[],
      reviewedConsequences?: readonly string[],
    ) {
      const { activeCharacter: latest, editSession: currentSession } = editingStore.getState()
      if (
        mountedStore.current !== editingStore ||
        !latest ||
        latest.id !== characterId ||
        editSession !== currentSession
      )
        throw new RangeError('The character changed. Reopen the spell choices.')
      const { gameData } = useGameDataStore.getState()
      const { allowedSources, originSystem, variantRules } = latest
      const current =
        gameData &&
        getCachedCharacterCalculationContext(
          latest,
          filterCharacterGameData(gameData, {
            allowedSources,
            originSystem,
            preferNewerPrintings: variantRules?.preferNewerPrintings,
          }),
          gameData.lookups,
        )
      const context = current?.classChoices.spellContext
      const result = setManagedClassSpellChoicesCommand(
        latest,
        latest.provenance,
        requests,
        context,
      )
      const consequences = getManagedSpellEditConsequences(
        latest,
        requests,
        current?.managedClassSpellStatuses ?? [],
        context,
        result,
      )
      if (
        reviewedConsequences &&
        JSON.stringify(consequences) !== JSON.stringify(reviewedConsequences)
      )
        throw new RangeError(
          'The effects of this change have changed. Review them before confirming.',
        )
      if (!reviewedConsequences && consequences.length) {
        const cancel = () => setSpellConfirmation(undefined)
        setSpellConfirmation({
          consequences,
          cancel,
          confirm: () => {
            cancel()
            try {
              finish(requests, consequences)
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : 'The spell change could not be saved.',
                { history: { title: 'The spell change could not be saved.' } },
              )
            }
          },
        })
        return
      }
      if (!Object.keys(result.characterPatch).length) return
      const next = current
        ? refreshNativeRacialSpellState(
            { ...latest, ...result.characterPatch, provenance: result.provenanceUpdate },
            current.raceResolution,
            {
              spellsByKey: current.lookups.primary.spellsByKey,
              rawSpellsByKey: current.lookups.raw.spellsByKey,
            },
          )
        : undefined
      const updates = {
        ...result.characterPatch,
        ...(next ? { spells: next.spells } : {}),
        provenance: next?.provenance ?? result.provenanceUpdate,
      }
      const events = captureSpellHistory(
        latest,
        { ...latest, ...updates },
        requests.map(({ slot }) => slot),
      )
      editingStore.getState().updateCharacter(latest.id, updates, events)
      if (editingStore.getState().activeCharacter === latest)
        throw new RangeError('The spell choices could not be applied to the draft.')
    },
    [editingStore, characterId, editSession],
  )

  return { finishClassSpellChoices, spellConfirmation }
}
