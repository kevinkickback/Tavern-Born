import { useRef } from 'react'
import { toast } from 'sonner'
import { RaceChoiceRow } from '@/components/character/RaceChoiceRow'
import {
  getWorkbenchEquipmentDecisions,
  WorkbenchEquipmentChoices,
} from '@/components/character/WorkbenchEquipmentChoices'
import { Button } from '@/components/ui/button'
import {
  getEquipmentBlockSelection,
  getSelectedEquipmentPackage,
  getStartingEquipmentChoiceLabels,
  type ResolvedEquipmentBlock,
} from '@/lib/5etools/startingEquipment'
import { needsStartingEquipmentApplication } from '@/lib/character/startingEquipmentGrants'
import type { Class5e } from '@/types/5etools'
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
  return { decisions, needsApplication, issues }
}

export function describeClassEquipment(
  cls: Class5e | undefined,
  blocks: readonly ResolvedEquipmentBlock[],
) {
  const source = cls?.startingEquipment as
    | { default?: unknown[]; entries?: unknown[]; goldAlternative?: string }
    | undefined
  const descriptions = blocks.flatMap((block) => {
    const options = Object.values(block.options).flatMap((option) => {
      const labels = [
        ...option.items.map((item) => {
          const label = `${item.quantity > 1 ? `${item.quantity}× ` : ''}${item.name}`
          return item.source && !/[|{}<>]/.test(item.name + item.source)
            ? `{@item ${item.name}|${item.source}|${label}}`.replace(/&/g, '&amp;')
            : label
        }),
        ...getStartingEquipmentChoiceLabels({ ...option, items: [] }),
      ]
      return labels.length ? [labels.join(', ')] : []
    })
    return options.length ? [{ type: 'list', items: options }] : []
  })
  return {
    name: 'Starting equipment',
    source: cls?.source ?? '',
    entries: [
      ...(source?.default ?? source?.entries ?? []),
      ...descriptions,
      ...(source?.goldAlternative
        ? [
            {
              type: 'entries',
              name: 'Rolled starting gold (manual setup)',
              entries: [source.goldAlternative],
            },
          ]
        : []),
    ],
  }
}

export function BuildClassEquipmentOptions({
  options,
  blocks,
  choices,
  itemChoices,
  onBlockChange,
  onItemChange,
}: {
  options: ReturnType<typeof getClassEquipmentOptions>
  blocks: readonly ResolvedEquipmentBlock[]
  choices: readonly string[]
  itemChoices: Readonly<StartingEquipmentItemChoices>
  onBlockChange: (block: number, option: string) => void
  onItemChange: (block: number, option: string, key: string, items: StartingItemReference[]) => void
}) {
  const focusRef = useRef<HTMLDivElement>(null)
  return (
    <div ref={focusRef} tabIndex={-1}>
      <WorkbenchEquipmentChoices
        owner="Class"
        decisions={options.decisions}
        picker={{ blocks, choices, itemChoices, onBlockChange, onItemChange }}
        focusFallback={() => focusRef.current?.focus()}
      />
      {(options.needsApplication || options.issues.length > 0) && (
        <RaceChoiceRow title="Starting Equipment" status={options.issues.join(' ') || undefined}>
          {options.needsApplication && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const first = blocks[0]
                if (!first) return
                try {
                  onBlockChange(first.index, getEquipmentBlockSelection(first, choices).optionKey)
                } catch (error) {
                  toast.error(
                    error instanceof Error ? error.message : 'The package could not be applied.',
                  )
                }
              }}
            >
              Apply current package
            </Button>
          )}
        </RaceChoiceRow>
      )}
    </div>
  )
}
