import { useLayoutEffect, useRef } from 'react'
import {
  getWorkbenchEquipmentDecisions,
  WorkbenchEquipmentApplication,
  WorkbenchEquipmentChoices,
} from '@/components/character/WorkbenchEquipmentChoices'
import { useBackgroundProvenanceMutations } from '@/hooks/character/useBackgroundProvenanceMutations'
import { useClassProvenanceMutations } from '@/hooks/character/useClassProvenanceMutations'
import { useItemLookup } from '@/hooks/data/useGameData'
import { useStartingEquipmentPolicy } from '@/hooks/data/useStartingEquipment'
import { resolveClassEquipmentBlocks } from '@/lib/5etools/startingEquipment'
import { useBackgroundStartingEquipment } from '@/pages/build/background/model/useBackgroundStartingEquipment'
import {
  BuildClassEquipmentOptions,
  getClassEquipmentOptions,
} from '@/pages/build/class/components/EquipmentSection'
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
  const lookup = useItemLookup()
  const focusRef = useRef<HTMLDivElement>(null)
  const { applyClassEquipmentChoice } = useClassProvenanceMutations()
  const classPolicy = useStartingEquipmentPolicy('class', rules)
  const backgroundMutations = useBackgroundProvenanceMutations()
  const { picker, ownerAvailable } = useBackgroundStartingEquipment(
    character,
    background,
    backgroundMutations,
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
    rules?.startingEquipment,
  )
  const backgroundDecisions = ownerAvailable
    ? getWorkbenchEquipmentDecisions(
        picker.blocks,
        picker.choices,
        character.backgroundEquipmentChoices ?? [],
      )
    : []
  const needsApplication = rules ? classOptions.needsApplication : picker.needsApplication
  const available =
    (rules ? classOptions.decisions : backgroundDecisions).length > 0 ||
    needsApplication ||
    (!!rules && classOptions.manualEntries.length > 0)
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
      {picker.onApply && <WorkbenchEquipmentApplication onApply={picker.onApply} />}
      <WorkbenchEquipmentChoices
        owner="Background"
        decisions={backgroundDecisions}
        picker={picker}
        focusFallback={() => focusRef.current?.focus()}
      />
    </div>
  )
}
