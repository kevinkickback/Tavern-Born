import type { ComponentProps } from 'react'
import { toast } from 'sonner'
import { GenericEquipmentSelect } from '@/components/character/GenericEquipmentSelect'
import { RaceChoiceRow } from '@/components/character/RaceChoiceRow'
import type { StartingEquipmentBlocks } from '@/components/character/StartingEquipmentBlocks'
import {
  type WorkbenchChoiceOption,
  WorkbenchChoiceSelect,
} from '@/components/character/WorkbenchChoiceSelect'
import { Button } from '@/components/ui/button'
import {
  formatEquipmentChoiceLabel,
  getEquipmentBlockSelection,
  getStartingEquipmentChoiceLabels,
  isStartingEquipmentItemChoiceComplete,
  isStartingEquipmentPackageAvailable,
  needsStartingEquipmentPackageChoice,
  type ResolvedEquipmentBlock,
} from '@/lib/5etools/startingEquipment'
import { startingItemKey } from '@/lib/5etools/startingEquipmentPolicy'

type EquipmentPicker = Pick<
  ComponentProps<typeof StartingEquipmentBlocks>,
  'blocks' | 'choices' | 'itemChoices' | 'onBlockChange' | 'onItemChange'
>

export function getWorkbenchEquipmentDecisions(
  blocks: EquipmentPicker['blocks'],
  choices: EquipmentPicker['choices'],
  committedChoices: EquipmentPicker['choices'],
) {
  return blocks.flatMap((block) => {
    const { optionKey, needsReselection } = getEquipmentBlockSelection(block, choices)
    const pkg = block.options[optionKey]
    const choosePackage =
      block.choiceKeys.length > 1 ||
      getEquipmentBlockSelection(block, committedChoices).needsReselection
    const selectedPackage =
      !needsReselection && choices[block.index] && isStartingEquipmentPackageAvailable(pkg)
        ? optionKey
        : undefined
    const itemChoices = !needsReselection ? (pkg.genericChoices ?? []) : []
    return choosePackage || itemChoices.length > 0
      ? [{ block, optionKey, choosePackage, selectedPackage, itemChoices }]
      : []
  })
}

function packageOptions(
  block: ResolvedEquipmentBlock,
  itemChoices: EquipmentPicker['itemChoices'],
): WorkbenchChoiceOption[] {
  return block.choiceKeys.map((value) => {
    const pkg = block.options[value]
    return {
      value,
      label:
        getStartingEquipmentChoiceLabels(pkg, itemChoices).join(', ') ||
        'No additional items or coin',
      disabled: !isStartingEquipmentPackageAvailable(pkg),
    }
  })
}

export function WorkbenchEquipmentApplication({
  onApply,
  pending,
  status,
}: {
  onApply?: () => void
  pending?: boolean
  status?: string
}) {
  return (
    <RaceChoiceRow title="Starting Equipment" status={status} pending={pending}>
      {onApply && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            try {
              onApply()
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
  )
}

export function WorkbenchEquipmentChoices({
  decisions,
  picker,
  owner,
  focusFallback,
  markUnfilled,
}: {
  decisions: ReturnType<typeof getWorkbenchEquipmentDecisions>
  picker: EquipmentPicker
  owner: 'Background' | 'Class'
  focusFallback: () => void
  markUnfilled?: boolean
}) {
  const Block = owner === 'Class' ? 'fieldset' : 'div'
  const multiplePackages = decisions.filter(({ choosePackage }) => choosePackage).length > 1
  return decisions.map(({ block, optionKey, choosePackage, selectedPackage, itemChoices }) => (
    <Block
      key={block.index}
      aria-label={
        owner === 'Class'
          ? `Class starting equipment choice ${block.index + 1} configuration`
          : undefined
      }
    >
      {choosePackage &&
        (() => {
          const options = packageOptions(block, picker.itemChoices)
          return (
            <WorkbenchChoiceSelect
              title={
                multiplePackages
                  ? `Starting Equipment · Choice ${block.index + 1}`
                  : 'Starting Equipment'
              }
              label={`${owner} starting equipment choice ${block.index + 1}`}
              placeholder="Choose items"
              options={options}
              pending={markUnfilled && needsStartingEquipmentPackageChoice(block, picker.choices)}
              selected={options.find(({ value }) => value === selectedPackage)}
              changeLabel={
                selectedPackage
                  ? `Change ${options.find(({ value }) => value === selectedPackage)?.label} for starting equipment`
                  : undefined
              }
              status={
                picker.choices[block.index] && !selectedPackage
                  ? 'Saved package unavailable'
                  : undefined
              }
              onChange={(key) => picker.onBlockChange(block.index, key)}
              focusFallback={focusFallback}
            />
          )
        })()}
      {itemChoices.map((choice) => {
        const value = picker.itemChoices[choice.key] ?? []
        const title = formatEquipmentChoiceLabel(choice.token)
        const label = `Choose ${title.toLowerCase()}, starting equipment choice ${block.index + 1}`
        const complete = isStartingEquipmentItemChoiceComplete(choice, value)
        const pending = markUnfilled && choice.candidates.length > 0 && !complete
        if (choice.quantity === 1 && choice.candidates.length > 0) {
          const candidates = choice.candidates.flatMap((item) =>
            item.source ? [{ name: item.name, source: item.source }] : [],
          )
          const options = candidates.map((item) => ({
            value: startingItemKey(item),
            label: candidates.some(
              (other) => other.name === item.name && other.source !== item.source,
            )
              ? `${item.name} (${item.source})`
              : item.name,
          }))
          const selected = complete
            ? options.find((item) => item.value === startingItemKey(value[0]))
            : undefined
          return (
            <WorkbenchChoiceSelect
              key={choice.key}
              title={title}
              label={label}
              placeholder="Choose item"
              options={options}
              selected={selected}
              pending={pending}
              changeLabel={
                selected ? `Change ${selected.label} for ${title.toLowerCase()}` : undefined
              }
              status={
                value.length > 0 && !selected
                  ? `Unavailable: ${value[0].name} (${value[0].source})`
                  : undefined
              }
              onChange={(key) => {
                const item = candidates.find((candidate) => startingItemKey(candidate) === key)
                if (item) picker.onItemChange(block.index, optionKey, choice.key, [item])
              }}
              focusFallback={focusFallback}
            />
          )
        }
        return (
          <RaceChoiceRow key={choice.key} title={title} complete={complete} pending={pending}>
            <GenericEquipmentSelect
              choice={choice}
              value={value}
              layout="workbench"
              ariaLabel={label}
              onChange={(items) => picker.onItemChange(block.index, optionKey, choice.key, items)}
            />
          </RaceChoiceRow>
        )
      })}
    </Block>
  ))
}
