import { useMemo, useRef, useState } from 'react'
import { ItemCard } from '@/components/modals/ItemSelectionModal'
import { SelectionModal } from '@/components/modals/SelectionModal'
import { Button } from '@/components/ui/button'
import { useItemLookup, useItemTextContext } from '@/hooks/data/useGameData'
import {
  formatEquipmentChoiceLabel,
  type GenericEquipmentChoice,
  isStartingEquipmentItemChoiceComplete,
} from '@/lib/5etools/startingEquipment'
import { startingItemKey } from '@/lib/5etools/startingEquipmentPolicy'
import type { StartingItemReference } from '@/types/character'
import { CreatorChoiceComplete, CreatorChoicePill } from './RaceChoiceRow'

export interface GenericEquipmentSelectProps {
  choice: GenericEquipmentChoice
  value: readonly StartingItemReference[]
  onChange: (items: StartingItemReference[]) => void
  ariaLabel?: string
  showCompletion?: boolean
  layout?: 'workbench'
}

export function GenericEquipmentSelect({
  choice,
  value,
  onChange,
  ariaLabel = 'Choose a specific item',
  showCompletion,
  layout,
}: GenericEquipmentSelectProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const confirmation = useRef(onChange)
  const lookup = useItemLookup()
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
  const complete = isStartingEquipmentItemChoiceComplete(choice, value)
  const choiceLabel = formatEquipmentChoiceLabel(choice.token)
  const openPicker = () => {
    confirmation.current = onChange
    setOpen(true)
  }
  const summary =
    layout === 'workbench' && complete
      ? [...new Map(value.map((ref) => [startingItemKey(ref), ref]))]
          .map(([key, ref]) => {
            const count = initialQuantities[key]
            const ambiguous = choice.candidates.some(
              (candidate) => candidate.name === ref.name && candidate.source !== ref.source,
            )
            return `${count > 1 ? `${count}× ` : ''}${ref.name}${ambiguous ? ` (${ref.source})` : ''}`
          })
          .join(', ')
      : ''
  return (
    <>
      {layout === 'workbench' ? (
        complete ? (
          <CreatorChoicePill
            description={summary}
            remove={{
              label: `Change ${choiceLabel.toLowerCase()}: ${summary}`,
              onClick: openPicker,
              ref: trigger,
            }}
          >
            {summary}
          </CreatorChoicePill>
        ) : (
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            size="sm"
            aria-label={ariaLabel}
            disabled={items.length === 0}
            onClick={openPicker}
          >
            Choose {choice.quantity === 1 ? 'item' : `${choice.quantity} items`}
          </Button>
        )
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="text-xs font-medium text-foreground">{choiceLabel}</p>
              {showCompletion && value.length === choice.quantity && unavailable.size === 0 && (
                <CreatorChoiceComplete />
              )}
            </div>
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
        selectionHint="Only items allowed by this starting choice are shown."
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
