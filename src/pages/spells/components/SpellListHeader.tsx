import { CaretDown, MagnifyingGlass, Plus } from '@phosphor-icons/react'
import { type RefObject, useRef } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { AcquisitionKind } from '../spellAcquisition'
import type { PreparationFilter } from './SpellProfileManager'

export interface SpellOffer {
  id: string
  label: string
  kind?: AcquisitionKind
  remaining: number
  open: () => void
}

interface Props {
  total: number
  preparation: { id: string; label: string; count: number; limit: number }[]
  offers: SpellOffer[]
  addButtonRef: RefObject<HTMLButtonElement | null>
  search: string
  onSearchChange: (value: string) => void
  preparationFilter: PreparationFilter
  onPreparationFilterChange: (value: PreparationFilter) => void
}

const FILTERS = [
  ['all', 'All'],
  ['prepared', 'Prepared'],
  ['unprepared', 'Unprepared'],
] as const

export function SpellListHeader({
  total,
  preparation,
  offers,
  addButtonRef,
  search,
  onSearchChange,
  preparationFilter,
  onPreparationFilterChange,
}: Props) {
  const openingPicker = useRef(false)
  const counts = new Map<AcquisitionKind, number>()
  let remaining = 0
  for (const { kind, remaining: count } of offers) {
    remaining += count
    if (kind && count) counts.set(kind, (counts.get(kind) ?? 0) + count)
  }
  const breakdown = [...counts]
    .map(([kind, count]) => `${count} ${kind}${count === 1 ? '' : 's'}`)
    .join(' · ')
  const primary = offers[0]
  return (
    <div className="shrink-0 border-b border-border bg-workspace-pane">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2.5">
        <span
          className="mr-auto shrink-0 text-xs text-muted-foreground @min-[46rem]/spell-list:mr-0"
          aria-live="polite"
        >
          <strong className="text-sm font-semibold tabular-nums text-foreground">{total}</strong>{' '}
          total {total === 1 ? 'spell' : 'spells'}
        </span>
        {preparation.length > 0 && (
          <div
            className="order-2 flex basis-full flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-muted-foreground @min-[46rem]/spell-list:order-none @min-[46rem]/spell-list:flex-1 @min-[46rem]/spell-list:basis-0"
            aria-live="polite"
          >
            {preparation.map(({ id, label, count, limit }) => (
              <span key={id}>
                {label}{' '}
                <span className="whitespace-nowrap">
                  <strong className="text-sm font-semibold tabular-nums text-foreground">
                    {count}/{limit}
                  </strong>{' '}
                  prepared
                </span>
              </span>
            ))}
          </div>
        )}
        <div className="order-1 ml-auto flex @min-[46rem]/spell-list:order-none">
          <Button
            type="button"
            size="sm"
            ref={addButtonRef}
            aria-haspopup="dialog"
            disabled={!primary}
            title={primary?.label ?? 'No spells available to add'}
            onClick={primary?.open}
            className={cn(offers.length > 1 && 'rounded-r-none')}
          >
            <Plus className="size-4" aria-hidden />
            Add spells{remaining > 0 ? ` (${remaining})` : ''}
          </Button>
          {offers.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  aria-label="Choose spell acquisition source"
                  className="rounded-l-none border-l border-current/25 px-2"
                >
                  <CaretDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="max-h-[min(60vh,25rem)] max-w-[min(90vw,22rem)] overflow-y-auto"
                onCloseAutoFocus={(event) => {
                  if (!openingPicker.current) return
                  openingPicker.current = false
                  event.preventDefault()
                }}
              >
                {offers.map((offer) => (
                  <DropdownMenuItem
                    key={offer.id}
                    onSelect={() => {
                      openingPicker.current = true
                      offer.open()
                    }}
                    className="justify-between gap-3"
                  >
                    <span>{offer.label}</span>
                    {offer.remaining > 0 && (
                      <span className="text-xs tabular-nums">{offer.remaining}</span>
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {breakdown && (
          <p className="order-3 basis-full text-xs text-muted-foreground">
            <span className="sr-only">Remaining spell selections. </span>
            {breakdown}
          </p>
        )}
      </div>
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-2 px-3 pb-2.5">
        <div className="relative min-w-32 flex-1 @min-[32rem]/spell-list:max-w-72">
          <MagnifyingGlass
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search spells"
            placeholder="Search spells…"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            className="h-8 pl-8 text-sm"
          />
        </div>
        {preparation.length > 0 && (
          <fieldset className="inline-flex flex-wrap gap-0.5 rounded-md bg-surface-raised p-0.5">
            <legend className="sr-only">Preparation filter</legend>
            {FILTERS.map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={preparationFilter === value}
                onClick={() => onPreparationFilterChange(value)}
                className={cn(
                  'h-7 px-2 text-xs text-muted-foreground',
                  preparationFilter === value &&
                    'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground',
                )}
              >
                {label}
              </Button>
            ))}
          </fieldset>
        )}
      </div>
    </div>
  )
}
