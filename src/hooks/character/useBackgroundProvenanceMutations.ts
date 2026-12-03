import { useCallback, useMemo } from 'react'
import { useStore } from 'zustand'
import { useItemLookup } from '@/hooks/data/useGameData'
import { useStartingEquipmentAuthority } from '@/hooks/data/useStartingEquipment'
import { startingEquipmentSetupHandle } from '@/lib/5etools/startingEquipmentPolicy'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  applyBackgroundAbilityChoicesCommand,
  applyBackgroundSelectionCommand,
} from '@/lib/character/commands/backgroundCommands'
import type { ProvenanceLedger } from '@/lib/provenance/types'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { emptyProvenance, useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Background5e } from '@/types/5etools'
import type { Character, StartingEquipmentItemChoices } from '@/types/character'

function buildBackgroundAbilityChoicesPatch(
  character: Character,
  ledger: ProvenanceLedger,
  background: Background5e,
  blockIndex: number,
  choices: string[],
): Partial<Character> {
  const result = applyBackgroundAbilityChoicesCommand(
    character,
    ledger,
    background,
    blockIndex,
    choices,
  )
  return {
    ...result.characterPatch,
    provenance: result.provenanceUpdate,
  }
}

export function useBackgroundProvenanceMutations() {
  const store = useCharacterEditingStore()
  const character = useStore(store, (s) => s.activeCharacter)
  const updateCharacter = useStore(store, (s) => s.updateCharacter)
  const reconcileCharacter = useCharacterStore((s) => s.reconcileCharacter)
  const itemLookup = useItemLookup()
  const { getPolicy: getEquipmentPolicy, sourceData } = useStartingEquipmentAuthority()

  const ledger = useMemo<ProvenanceLedger>(
    () => character?.provenance ?? emptyProvenance(),
    [character],
  )

  const applyBackgroundSelection = useCallback(
    (
      bg: {
        name: string
        source?: string
        skillProficiencies?: unknown[]
        languageProficiencies?: unknown[]
        toolProficiencies?: unknown[]
        startingEquipment?: unknown
        feats?: unknown[]
      },
      blockChoices: string[] = [],
      genericSelections?: Readonly<StartingEquipmentItemChoices>,
    ) => {
      const latest = store.getState().activeCharacter
      if (
        !hasCurrentCharacterSourceContext(
          latest,
          character,
          useGameDataStore.getState().gameData,
          sourceData,
        ) ||
        !latest ||
        !character ||
        startingEquipmentSetupHandle(latest, 'background') !==
          startingEquipmentSetupHandle(character, 'background')
      )
        throw new RangeError(
          'Starting equipment changed. Review the current choice before confirming.',
        )
      const sameOwner = latest.background === bg.name && latest.backgroundSource === bg.source
      const result = applyBackgroundSelectionCommand(
        latest,
        latest.provenance,
        bg as Background5e,
        blockChoices,
        itemLookup,
        genericSelections ?? (sameOwner ? (latest.backgroundEquipmentItemChoices ?? {}) : {}),
        getEquipmentPolicy(latest, 'background', bg),
        true,
      )
      updateCharacter(latest.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
    [character, store, updateCharacter, itemLookup, getEquipmentPolicy, sourceData],
  )

  const applyBackgroundAbilityChoices = useCallback(
    (
      bg: { name: string; source?: string; ability?: unknown[] },
      blockIndex: number,
      choices: string[],
    ) => {
      if (!character) return
      updateCharacter(
        character.id,
        buildBackgroundAbilityChoicesPatch(
          character,
          ledger,
          bg as Background5e,
          blockIndex,
          choices,
        ),
      )
    },
    [character, ledger, updateCharacter],
  )

  const reconcileBackgroundAbilityChoices = useCallback(
    (
      bg: { name: string; source?: string; ability?: unknown[] },
      blockIndex: number,
      choices: string[],
    ) => {
      if (!character) return
      reconcileCharacter(
        character.id,
        buildBackgroundAbilityChoicesPatch(
          character,
          ledger,
          bg as Background5e,
          blockIndex,
          choices,
        ),
      )
    },
    [character, ledger, reconcileCharacter],
  )

  return {
    applyBackgroundSelection,
    applyBackgroundAbilityChoices,
    reconcileBackgroundAbilityChoices,
  }
}
