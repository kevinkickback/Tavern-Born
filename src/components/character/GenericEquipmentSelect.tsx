import { useMemo, useRef, useState } from 'react'
import { ItemCard } from '@/components/modals/ItemSelectionModal'
import { SelectionModal } from '@/components/modals/SelectionModal'
import { Button } from '@/components/ui/button'
import { useItemLookup, useItemTextContext } from '@/hooks/data/useGameData'
import {
  formatEquipmentChoiceLabel,
  type GenericEquipmentChoice,
} from '@/lib/5etools/startingEquipment'
import { startingItemKey } from '@/lib/5etools/startingEquipmentPolicy'
import { getItemPreviewEntries } from '@/lib/renderer/recursiveTooltip'
import type { StartingItemReference } from '@/types/character'
import { useChoiceDetails } from './ChoiceDetails'
import { CreatorChoicePill, choicePickerButtonClass } from './RaceChoiceRow'

export interface GenericEquipmentSelectProps {
  choice: GenericEquipmentChoice
  value: readonly StartingItemReference[]
  onChange: (items: StartingItemReference[]) => void
  ariaLabel?: string
  layout?: 'workbench'
}

export function GenericEquipmentSelect({
  choice,
  value,
  onChange,
  ariaLabel = 'Choose a specific item',
  layout,
}: GenericEquipmentSelectProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const confirmation = useRef(onChange)
  const lookup = useItemLookup()
  const showDetails = useChoiceDetails()
  const textContext = useItemTextContext()
  const items = useMemo(
    () =>
      choice.candidates.flatMap((ref) => {
        const item = lookup.get(
          `${ref.name.trim().toLowerCase()}|${ref.source?.trim().toLowerCase()}`,
        )
        return item ? [item] : []
      }),
    [choice, lookup],
  )
  const initialQuantities = Object.fromEntries(
    value.map((ref) => [
      startingItemKey(ref),
      value.filter((other) => startingItemKey(other) === startingItemKey(ref)).length,
    ]),
  )
  const unavailable = new Map(
    value
      .filter((ref) => !items.some((item) => startingItemKey(item) === startingItemKey(ref)))
      .map((ref) => [startingItemKey(ref), `${ref.name} (${ref.source})`]),
  )
  const choiceLabel = formatEquipmentChoiceLabel(choice.token)
  const openPicker = () => {
    confirmation.current = onChange
    setOpen(true)
  }
  const selections = [...new Map(value.map((ref) => [startingItemKey(ref), ref]))].map(
    ([key, ref]) => {
      const count = initialQuantities[key]
      const ambiguous = choice.candidates.some(
        (candidate) => candidate.name === ref.name && candidate.source !== ref.source,
      )
      const label =
        (count > 1 ? count + '× ' : '') + ref.name + (ambiguous ? ' (' + ref.source + ')' : '')
      const item = items.find((candidate) => startingItemKey(candidate) === key)
      return { key, label, item }
    },
  )
  return (
    <>
      {layout === 'workbench' ? (
        <>
          {selections.map(({ key, label, item }) => (
            <CreatorChoicePill
              key={key}
              description={label}
              action={
                showDetails && item
                  ? {
                      label: 'View ' + label + ' details',
                      onClick: () =>
                        showDetails({
                          name: item.name,
                          source: item.source,
                          entries: getItemPreviewEntries(item, {
                            items: lookup,
                            itemTextContext: textContext,
                          }),
                        }),
                    }
                  : undefined
              }
            >
              {label}
            </CreatorChoicePill>
          ))}
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            size="sm"
            className={choicePickerButtonClass}
            aria-label={value.length > 0 ? ariaLabel.replace(/^Choose /i, 'Edit ') : ariaLabel}
            disabled={items.length === 0}
            onClick={openPicker}
          >
            {value.length > 0 ? 'Edit' : 'Choose'}
          </Button>
        </>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-foreground">{choiceLabel}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {value.length} / {choice.quantity} selected
            </p>
          </div>
          <Button
            ref={trigger}
            type="button"
            variant={value.length ? 'outline' : 'default'}
            size="sm"
            aria-label={ariaLabel}
            className="h-7 shrink-0 text-xs"
            onClick={openPicker}
          >
            {value.length ? 'Edit' : 'Choose'}
          </Button>
        </div>
      )}
      {unavailable.size > 0 && (
        <p className="text-xs text-muted-foreground">
          Unavailable: {[...unavailable.values()].join(', ')}
        </p>
      )}
      {choice.diagnostic && (
        <p className="mt-1 text-xs text-muted-foreground">{choice.diagnostic}</p>
      )}
      <SelectionModal
        open={open}
        onOpenChange={setOpen}
        returnFocusRef={trigger}
        title="Starting items"
        items={items}
        getItemId={startingItemKey}
        getItemLabel={(item) => `${item.name} (${item.source})`}
        renderCard={(item, selected) => (
          <ItemCard item={item} isSelected={selected} textContext={textContext} fullDescription />
        )}
        matchItem={(item, search) =>
          `${item.name} ${item.source}`.toLowerCase().includes(search.toLowerCase())
        }
        initialSelectedIds={value.map(startingItemKey)}
        quantitySelection={{ max: choice.quantity, initialQuantities }}
        unavailableSelectionLabels={unavailable}
        countUnavailableSelections
        categories={[{ key: 'starting', label: 'items', max: choice.quantity, test: () => true }]}
        swapOnLimit={choice.quantity === 1}
        getConfirmationError={(ids) =>
          [...ids].some((id) => !items.some((item) => startingItemKey(item) === id))
            ? 'Replace unavailable starting items before confirming.'
            : undefined
        }
        onConfirm={(_, selected, __, counts) =>
          confirmation.current(
            selected.flatMap((item) =>
              Array.from({ length: counts?.[startingItemKey(item)] ?? 1 }, () => ({
                name: item.name,
                source: item.source,
              })),
            ),
          )
        }
      />
    </>
  )
}
