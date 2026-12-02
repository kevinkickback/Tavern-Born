import { useLayoutEffect, useRef } from 'react'
import {
  getWorkbenchEquipmentDecisions,
  WorkbenchEquipmentApplication,
  WorkbenchEquipmentChoices,
} from '@/components/character/WorkbenchEquipmentChoices'
import { useClassProvenanceMutations } from '@/hooks/character/useClassProvenanceMutations'
import { useItemLookup } from '@/hooks/data/useGameData'
import { useStartingEquipmentPolicy } from '@/hooks/data/useStartingEquipment'
import {
  getEquipmentBlockSelection,
  resolveClassEquipmentBlocks,
} from '@/lib/5etools/startingEquipment'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { useBackgroundStartingEquipment } from '@/pages/build/background/model/useBackgroundStartingEquipment'
import {
  BuildClassEquipmentOptions,
  getClassEquipmentOptions,
} from '@/pages/build/class/components/EquipmentSection'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import type { Background5e, Class5e } from '@/types/5etools'
import type { Character } from '@/types/character'

export function CreatorStartingEquipment({
  character,
  rules,
  background,
  onAvailabilityChange,
}: {
  character: Character
  rules?: Class5e
  background?: Background5e
  onAvailabilityChange?: (available: boolean) => void
}) {
  const editing = useCharacterEditingStore()
  const lookup = useItemLookup()
  const focusRef = useRef<HTMLDivElement>(null)
  const { applyClassEquipmentChoice } = useClassProvenanceMutations()
  const classPolicy = useStartingEquipmentPolicy('class', rules)
  const { picker, policy, ownerAvailable } = useBackgroundStartingEquipment(
    character,
    background,
    (_owner, selected, items) => {
      if (!background || !policy || editing.getState().activeCharacter !== character) return
      const result = applyBackgroundSelectionCommand(
        character,
        character.provenance,
        background,
        selected ?? [],
        lookup,
        items ?? {},
        policy,
        true,
      )
      editing.getState().updateCharacter(character.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
  )
  const entry = character.classProgression[0]
  const key = entry ? `${entry.name}|${entry.source}` : ''
  const choices = character.classEquipmentChoices?.[key] ?? []
  const itemChoices = character.classEquipmentItemChoices?.[key] ?? {}
  const blocks = rules
    ? resolveClassEquipmentBlocks(rules.startingEquipment, lookup, itemChoices, classPolicy)
    : []
  const classOptions = getClassEquipmentOptions(
    character,
    blocks,
    choices,
    !!classPolicy?.ownerAvailable,
  )
  const backgroundDecisions = ownerAvailable
    ? getWorkbenchEquipmentDecisions(
        picker.blocks,
        picker.choices,
        character.backgroundEquipmentChoices ?? [],
      )
    : []
  const canApplyBackground =
    picker.needsApplication &&
    picker.blocks.every(
      (block) => !getEquipmentBlockSelection(block, picker.choices).needsReselection,
    )
  const needsApplication = rules ? classOptions.needsApplication : canApplyBackground
  const available =
    (rules ? classOptions.decisions : backgroundDecisions).length > 0 || needsApplication
  useLayoutEffect(() => onAvailabilityChange?.(available), [available, onAvailabilityChange])

  if (!available) return null
  if (rules)
    return (
      <BuildClassEquipmentOptions
        options={classOptions}
        blocks={blocks}
        choices={choices}
        itemChoices={itemChoices}
        onBlockChange={(index, choice) => applyClassEquipmentChoice(rules, index, choice)}
        onItemChange={(index, choice, id, items) =>
          applyClassEquipmentChoice(rules, index, choice, { ...itemChoices, [id]: items })
        }
      />
    )
  return (
    <div ref={focusRef} tabIndex={-1}>
      {canApplyBackground && <WorkbenchEquipmentApplication onApply={picker.onApply} />}
      <WorkbenchEquipmentChoices
        owner="Background"
        decisions={backgroundDecisions}
        picker={picker}
        focusFallback={() => focusRef.current?.focus()}
      />
    </div>
  )
}
