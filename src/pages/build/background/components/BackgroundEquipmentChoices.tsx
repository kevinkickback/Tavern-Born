import { type ComponentProps, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { GenericEquipmentSelect } from '@/components/character/GenericEquipmentSelect'
import { CreatorChoicePill, RaceChoiceRow } from '@/components/character/RaceChoiceRow'
import type { StartingEquipmentBlocks } from '@/components/character/StartingEquipmentBlocks'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  formatEquipmentChoiceLabel,
  getEquipmentBlockSelection,
  isStartingEquipmentItemChoiceComplete,
  isStartingEquipmentPackageAvailable,
  type ResolvedEquipmentBlock,
} from '@/lib/5etools/startingEquipment'
import { startingItemKey } from '@/lib/5etools/startingEquipmentPolicy'
import { getBackgroundEquipmentLabels } from '@/pages/build/background/model/data'

type EquipmentPicker = ComponentProps<typeof StartingEquipmentBlocks>

export function getBackgroundEquipmentDecisions(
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

type EquipmentOption = { value: string; label: string; disabled?: boolean }

function EquipmentChoiceSelect({
  title,
  label,
  placeholder,
  options,
  selected,
  status,
  onChange,
  focusFallback,
}: {
  title: string
  label: string
  placeholder: string
  options: EquipmentOption[]
  selected?: EquipmentOption
  status?: string
  onChange: (value: string) => void
  focusFallback: () => void
}) {
  const [editing, setEditing] = useState(false)
  const chooser = useRef<HTMLButtonElement>(null)
  const tag = useRef<HTMLButtonElement>(null)
  const returnToTag = useRef(false)
  useLayoutEffect(() => {
    if (editing) chooser.current?.focus()
    else if (returnToTag.current) {
      returnToTag.current = false
      tag.current?.focus()
    }
  }, [editing])
  const isChosen = !!selected && !editing
  return (
    <RaceChoiceRow title={title} complete={isChosen} status={status}>
      {isChosen ? (
        <CreatorChoicePill
          description={selected.label}
          remove={{
            label: `Change ${selected.label} for ${title.toLowerCase()}`,
            onClick: () => setEditing(true),
            ref: tag,
          }}
        >
          {selected.label}
        </CreatorChoicePill>
      ) : (
        <Select
          onOpenChange={(open) => {
            if (!open) setEditing(false)
          }}
          value=""
          onValueChange={(key) => {
            try {
              onChange(key)
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : 'The choice could not be applied.',
              )
            }
          }}
        >
          <SelectTrigger
            ref={chooser}
            aria-label={label}
            onKeyDown={(event) => {
              if (!editing || event.key !== 'Escape') return
              event.preventDefault()
              returnToTag.current = true
              setEditing(false)
            }}
          >
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent
            className="max-w-sm"
            onCloseAutoFocus={(event) => {
              if (tag.current) {
                event.preventDefault()
                tag.current.focus()
              } else if (!chooser.current) {
                event.preventDefault()
                focusFallback()
              }
            }}
          >
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
                <span>{option.label}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </RaceChoiceRow>
  )
}

function packageOptions(
  block: ResolvedEquipmentBlock,
  itemChoices: EquipmentPicker['itemChoices'],
): EquipmentOption[] {
  return block.choiceKeys.map((value) => {
    const pkg = block.options[value]
    return {
      value,
      label:
        getBackgroundEquipmentLabels(pkg, itemChoices).join(', ') || 'No additional items or coin',
      disabled: !isStartingEquipmentPackageAvailable(pkg),
    }
  })
}

export function BackgroundEquipmentChoices({
  decisions,
  picker,
  focusFallback,
}: {
  decisions: ReturnType<typeof getBackgroundEquipmentDecisions>
  picker: EquipmentPicker
  focusFallback: () => void
}) {
  const multiplePackages = decisions.filter(({ choosePackage }) => choosePackage).length > 1
  return decisions.map(({ block, optionKey, choosePackage, selectedPackage, itemChoices }) => (
    <div key={block.index}>
      {choosePackage &&
        (() => {
          const options = packageOptions(block, picker.itemChoices)
          return (
            <EquipmentChoiceSelect
              title={
                multiplePackages
                  ? `Starting Equipment · Choice ${block.index + 1}`
                  : 'Starting Equipment'
              }
              label={`Background starting equipment choice ${block.index + 1}`}
              placeholder="Choose items"
              options={options}
              selected={options.find(({ value }) => value === selectedPackage)}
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
            <EquipmentChoiceSelect
              key={choice.key}
              title={title}
              label={label}
              placeholder="Choose item"
              options={options}
              selected={selected}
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
          <RaceChoiceRow key={choice.key} title={title} complete={complete}>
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
    </div>
  ))
}
