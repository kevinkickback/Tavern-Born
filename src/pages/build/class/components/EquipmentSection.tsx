import { useRef } from 'react'
import {
  type ChoiceDetails,
  ChoiceDetailsContext,
  useChoiceDetails,
} from '@/components/character/ChoiceDetails'
import {
  getWorkbenchEquipmentDecisions,
  WorkbenchEquipmentApplication,
  WorkbenchEquipmentChoices,
} from '@/components/character/WorkbenchEquipmentChoices'
import { GameContent } from '@/components/editor/GameContent'
import {
  getEquipmentBlockSelection,
  getManualClassEquipmentEntries,
  getSelectedEquipmentPackage,
  type ResolvedEquipmentBlock,
} from '@/lib/5etools/startingEquipment'
import { needsStartingEquipmentApplication } from '@/lib/character/startingEquipmentGrants'
import type {
  Character,
  StartingEquipmentItemChoices,
  StartingItemReference,
} from '@/types/character'

export function getClassEquipmentOptions(
  character: Character,
  blocks: readonly ResolvedEquipmentBlock[],
  choices: readonly string[],
  ownerAvailable: boolean,
  startingEquipment?: unknown,
) {
  const committedPackage = getSelectedEquipmentPackage(blocks, choices)
  const decisions = ownerAvailable ? getWorkbenchEquipmentDecisions(blocks, choices, choices) : []
  const needsApplication =
    ownerAvailable &&
    blocks.length > 0 &&
    blocks.every((block) => !getEquipmentBlockSelection(block, choices).needsReselection) &&
    needsStartingEquipmentApplication(character, 'class', committedPackage)
  const issues = [
    ...new Set(
      blocks.flatMap((block) => {
        const { optionKey } = getEquipmentBlockSelection(block, choices)
        return block.options[optionKey].fixedIssues ?? []
      }),
    ),
  ]
  if (!ownerAvailable && blocks.length)
    issues.push('Restore the class source to change its starting equipment.')
  const manualEntries = ownerAvailable ? getManualClassEquipmentEntries(startingEquipment) : []
  return { decisions, needsApplication, issues, manualEntries }
}

export { describeClassEquipment } from '@/lib/5etools/startingEquipment'

export function BuildClassEquipmentOptions({
  options,
  blocks,
  choices,
  itemChoices,
  onBlockChange,
  onItemChange,
  onShowDetails,
}: {
  options: ReturnType<typeof getClassEquipmentOptions>
  blocks: readonly ResolvedEquipmentBlock[]
  choices: readonly string[]
  itemChoices: Readonly<StartingEquipmentItemChoices>
  onBlockChange: (block: number, option: string) => void
  onShowDetails?: (details: ChoiceDetails) => void
  onItemChange: (block: number, option: string, key: string, items: StartingItemReference[]) => void
}) {
  const focusRef = useRef<HTMLDivElement>(null)
  const parentDetails = useChoiceDetails()
  return (
    <div ref={focusRef} tabIndex={-1}>
      {options.manualEntries.length > 0 && (
        <section
          aria-label="Manual starting equipment"
          className="space-y-2 rounded-lg border p-3 text-sm"
        >
          <p>
            Choose the equipment below and add it in Inventory. Roll or enter any starting gold
            manually.
          </p>
          <GameContent entry={options.manualEntries} />
        </section>
      )}
      <ChoiceDetailsContext.Provider value={onShowDetails ?? parentDetails}>
        <WorkbenchEquipmentChoices
          owner="Class"
          decisions={options.decisions}
          picker={{ choices, itemChoices, onBlockChange, onItemChange }}
          focusFallback={() => focusRef.current?.focus()}
        />
      </ChoiceDetailsContext.Provider>
      {(options.needsApplication || options.issues.length > 0) && (
        <WorkbenchEquipmentApplication
          status={options.issues.join(' ') || undefined}
          onApply={
            options.needsApplication
              ? () => {
                  const first = blocks[0]
                  if (first)
                    onBlockChange(first.index, getEquipmentBlockSelection(first, choices).optionKey)
                }
              : undefined
          }
        />
      )}
    </div>
  )
}
