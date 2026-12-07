import { useCallback, useMemo } from 'react'
import { useStore } from 'zustand'
import { useStartingEquipmentConfirmation } from '@/hooks/character/useStartingEquipmentConfirmation'
import { useItemLookup } from '@/hooks/data/useGameData'
import { useStartingEquipmentAuthority } from '@/hooks/data/useStartingEquipment'
import {
  applyBackgroundAbilityChoicesCommand,
  applyBackgroundEquipmentChoiceCommand,
  applyBackgroundSelectionCommand,
} from '@/lib/character/commands/backgroundCommands'
import { sameStartingReference } from '@/lib/character/startingEquipmentGrants'
import type { ProvenanceLedger } from '@/lib/provenance/types'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { emptyProvenance, useCharacterStore } from '@/store/characterStore'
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
  const { confirmEquipment, readEquipmentDraft } = useStartingEquipmentConfirmation(sourceData)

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
      confirmEquipment(
        'background',
        (current) => {
          const sameOwner = current.background === bg.name && current.backgroundSource === bg.source
          return applyBackgroundSelectionCommand(
            current,
            current.provenance,
            bg as Background5e,
            blockChoices,
            itemLookup,
            genericSelections ?? (sameOwner ? (current.backgroundEquipmentItemChoices ?? {}) : {}),
            getEquipmentPolicy(current, 'background', bg),
            true,
            sourceData?.feats,
          )
        },
        { packages: 'all', items: true },
      )
    },
    [confirmEquipment, itemLookup, getEquipmentPolicy, sourceData],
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

  const applyBackgroundEquipment = useCallback(
    (background: Background5e, choices: string[], items: Readonly<StartingEquipmentItemChoices>) =>
      confirmEquipment(
        'background',
        (current) =>
          applyBackgroundEquipmentChoiceCommand(
            current,
            background,
            choices,
            itemLookup,
            items,
            getEquipmentPolicy(current, 'background', background),
          ),
        { packages: 'all', items: true },
      ),
    [confirmEquipment, itemLookup, getEquipmentPolicy],
  )

  const readBackgroundEquipmentDraft = useCallback(
    (background: Background5e) => {
      const current = readEquipmentDraft('background')
      if (
        !sameStartingReference(
          { name: current.background, source: current.backgroundSource ?? '' },
          background,
        )
      )
        throw new RangeError('Only the current Background can change starting equipment.')
      return current
    },
    [readEquipmentDraft],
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
    applyBackgroundEquipment,
    readBackgroundEquipmentDraft,
    applyBackgroundAbilityChoices,
    reconcileBackgroundAbilityChoices,
  }
}
