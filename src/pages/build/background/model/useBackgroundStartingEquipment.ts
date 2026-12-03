import { type ComponentProps, useMemo, useState } from 'react'
import { useStore } from 'zustand'
import type { StartingEquipmentBlocks } from '@/components/character/StartingEquipmentBlocks'
import type { useBackgroundProvenanceMutations } from '@/hooks/character/useBackgroundProvenanceMutations'
import { useItemLookup } from '@/hooks/data/useGameData'
import { useStartingEquipmentPolicy } from '@/hooks/data/useStartingEquipment'
import {
  getBackgroundEquipmentBlocks,
  getSelectedEquipmentPackage,
  hasInvalidStartingEquipmentPackage,
  isStartingEquipmentPackageAvailable,
  needsStartingEquipmentPackageSelection,
  resolveBackgroundEquipmentBlocks,
} from '@/lib/5etools/startingEquipment'
import { startingEquipmentSetupHandle } from '@/lib/5etools/startingEquipmentPolicy'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import { needsStartingEquipmentApplication } from '@/lib/character/startingEquipmentGrants'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Background5e, GameData } from '@/types/5etools'
import type { Character, StartingEquipmentItemChoices } from '@/types/character'

type EquipmentDraft = {
  character: Character
  background: Background5e
  store: ReturnType<typeof useCharacterEditingStore>
  catalog: GameData | null
  editSession?: symbol
  choices: string[]
  itemChoices: StartingEquipmentItemChoices
}

export function useBackgroundStartingEquipment(
  character: Character | null,
  background: Background5e | undefined,
  {
    applyBackgroundEquipment,
    readBackgroundEquipmentDraft,
  }: Pick<
    ReturnType<typeof useBackgroundProvenanceMutations>,
    'applyBackgroundEquipment' | 'readBackgroundEquipmentDraft'
  >,
) {
  const [equipmentDraft, setEquipmentDraft] = useState<EquipmentDraft>()
  const store = useCharacterEditingStore()
  const catalog = useGameDataStore((state) => state.gameData)
  const editSession = useStore(store, (state) => state.editSession)
  const itemLookup = useItemLookup()
  const policy = useStartingEquipmentPolicy('background', background)
  const draft =
    equipmentDraft &&
    character &&
    equipmentDraft.background === background &&
    equipmentDraft.store === store &&
    equipmentDraft.editSession === editSession &&
    hasCurrentCharacterSourceContext(
      character,
      equipmentDraft.character,
      catalog,
      equipmentDraft.catalog,
    ) &&
    startingEquipmentSetupHandle(character, 'background') ===
      startingEquipmentSetupHandle(equipmentDraft.character, 'background')
      ? equipmentDraft
      : undefined
  const choices = draft?.choices ?? character?.backgroundEquipmentChoices ?? []
  const itemChoices = draft?.itemChoices ?? character?.backgroundEquipmentItemChoices ?? {}
  const startingEquipment = background?.startingEquipment
  const blocks = useMemo(
    () => resolveBackgroundEquipmentBlocks(startingEquipment, itemLookup, itemChoices, policy),
    [startingEquipment, itemLookup, itemChoices, policy],
  )
  const needsApplication =
    !!character &&
    !!policy?.ownerAvailable &&
    blocks.every((block) => !needsStartingEquipmentPackageSelection(block, choices)) &&
    needsStartingEquipmentApplication(
      character,
      'background',
      getSelectedEquipmentPackage(blocks, choices),
    )

  const applyPackage = (nextChoices: string[], nextItems: StartingEquipmentItemChoices) => {
    if (!character || !background) return
    const rawBlocks = getBackgroundEquipmentBlocks(startingEquipment)
    const active = rawBlocks.map((_, index) => {
      const block = blocks.find((row) => row.index === index)
      return block?.isFixed ? '' : (nextChoices[index] ?? '')
    })
    if (hasInvalidStartingEquipmentPackage(rawBlocks, active)) {
      const current = readBackgroundEquipmentDraft(background)
      setEquipmentDraft({
        character: current,
        background,
        store,
        catalog,
        editSession,
        choices: active,
        itemChoices: nextItems,
      })
      return
    }
    applyBackgroundEquipment(background, active, active.length ? nextItems : {})
    setEquipmentDraft(undefined)
  }

  const picker = {
    blocks,
    choices,
    itemChoices,
    label: 'Background starting equipment',
    needsApplication,
    onApply: needsApplication ? () => applyPackage(choices, itemChoices) : undefined,
    onBlockChange: (block, value) => {
      const option = blocks.find(({ index }) => index === block)?.options[value]
      if (!option || !isStartingEquipmentPackageAvailable(option))
        throw new RangeError(
          'Restore the current starting equipment rules before switching packages.',
        )
      const next = [...choices]
      while (next.length <= block) next.push('')
      next[block] = value
      applyPackage(next, itemChoices)
    },
    onItemChange: (_, __, key, items) => applyPackage(choices, { ...itemChoices, [key]: items }),
  } satisfies ComponentProps<typeof StartingEquipmentBlocks>
  return {
    picker,
    policy,
    ownerAvailable: !!policy?.ownerAvailable,
    resetDraft: () => setEquipmentDraft(undefined),
  }
}
