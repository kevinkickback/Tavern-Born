import * as Popover from '@radix-ui/react-popover'
import { Slot } from '@radix-ui/react-slot'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import ChevronDown from 'lucide-react/dist/esm/icons/chevron-down'
import { type KeyboardEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { RemoveScroll } from 'react-remove-scroll'
import { cn } from '@/lib/utils'
import { Button } from './button'
import { Input } from './input'
import { ToggleGroup, ToggleGroupItem } from './toggle-group'

export function SearchableSelect({
  id,
  label,
  searchLabel,
  disabled,
  options,
  listedOptions = options,
  filter,
  guidance,
  value,
  unavailableLabel,
  onValueChange,
}: {
  id: string
  label: string
  searchLabel: string
  disabled?: boolean
  options: readonly { value: string; label: string; hint?: string }[]
  listedOptions?: readonly { value: string; label: string; hint?: string }[]
  filter?: {
    label: string
    value: string
    options: readonly { value: string; label: string }[]
    onValueChange: (value: string) => void
  }
  guidance?: string
  value: string
  unavailableLabel?: string
  onValueChange: (value: string) => void
}) {
  const listId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  // The portal mounts after the first open render, so track when the list node actually exists.
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const leavingByTab = useRef(false)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [activeIndex, setActiveIndex] = useState(-1)
  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return query
      ? listedOptions.filter((option) => option.label.toLocaleLowerCase().includes(query))
      : listedOptions
  }, [listedOptions, search])
  const selectedLabel = options.find((option) => option.value === value)?.label ?? unavailableLabel
  const active = activeIndex >= 0 && activeIndex < visible.length
  const virtualized = visible.length > 80
  const virtualizer = useVirtualizer({
    count: visible.length,
    enabled: open && virtualized,
    getItemKey: useCallback((index: number) => visible[index].value, [visible]),
    getScrollElement: () => scrollElement,
    estimateSize: () => 32,
    initialRect: { width: 0, height: 256 },
    overscan: 5,
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range)
      if (active && !indices.includes(activeIndex)) indices.push(activeIndex)
      return indices
    },
  })
  const parentDialog = trigger.current?.closest<HTMLElement>('[role="dialog"]')
  useEffect(() => {
    if (!open || !active) return
    if (virtualized) virtualizer.scrollToIndex(activeIndex, { align: 'auto' })
    else document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active, activeIndex, listId, virtualized, virtualizer])

  function changeOpen(next: boolean) {
    if (!next) {
      setSearch('')
      setActiveIndex(-1)
    }
    setOpen(next)
  }

  function choose(index: number) {
    onValueChange(visible[index].value)
    changeOpen(false)
  }

  function leaveByKeyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
    // Continue native tab order from the trigger instead of looping in the portal.
    event.stopPropagation()
    leavingByTab.current = true
    trigger.current?.focus()
    changeOpen(false)
  }

  function renderOption(index: number, start?: number) {
    const option = visible[index]
    return (
      <button
        type="button"
        id={`${listId}-${index}`}
        key={option.value}
        role="option"
        aria-label={option.label}
        aria-description={option.hint}
        tabIndex={-1}
        aria-selected={option.value === value}
        aria-posinset={virtualized ? index + 1 : undefined}
        aria-setsize={virtualized ? visible.length : undefined}
        className={cn(
          'block h-8 w-full cursor-pointer truncate rounded px-2 text-left text-sm hover:bg-secondary',
          option.value === value && 'bg-primary/10',
          index === activeIndex && 'bg-secondary',
          start !== undefined && 'absolute inset-x-0 top-0',
        )}
        style={start === undefined ? undefined : { transform: `translateY(${start}px)` }}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => choose(index)}
      >
        {option.label}
        {option.hint && <span className="ml-2 text-xs text-muted-foreground">{option.hint}</span>}
      </button>
    )
  }

  return (
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger asChild>
        <Button
          ref={trigger}
          id={id}
          type="button"
          disabled={disabled}
          variant="outline"
          aria-label={label}
          aria-describedby={`${id}-value`}
          className="h-9 w-full justify-between px-3 font-normal"
        >
          <span id={`${id}-value`} className="truncate">
            {selectedLabel}
          </span>
          <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <RemoveScroll
          as={Slot}
          removeScrollBar={false}
          allowPinchZoom
          shards={parentDialog ? [parentDialog] : [trigger]}
        >
          <Popover.Content
            aria-label={`Choose ${label.toLocaleLowerCase()}`}
            align="start"
            sideOffset={6}
            collisionPadding={12}
            className={cn(
              'z-[60] flex max-h-[min(20rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) max-w-[var(--radix-popover-content-available-width)] flex-col overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md',
              virtualized && 'h-[min(20rem,var(--radix-popover-content-available-height))]',
            )}
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              scrollElement?.scrollTo({ top: 0 })
              searchInput.current?.focus()
            }}
            onCloseAutoFocus={(event) => {
              if (leavingByTab.current) {
                event.preventDefault()
                leavingByTab.current = false
              }
            }}
          >
            <div className="shrink-0 space-y-2 border-b p-2">
              {guidance && <p className="text-xs text-muted-foreground">{guidance}</p>}
              {filter && (
                <ToggleGroup
                  type="single"
                  role="radiogroup"
                  aria-label={filter.label}
                  value={filter.value}
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onValueChange={(next) => {
                    if (!next) return
                    filter.onValueChange(next)
                    setActiveIndex(-1)
                    scrollElement?.scrollTo({ top: 0 })
                  }}
                >
                  {filter.options.map((option) => (
                    <ToggleGroupItem
                      key={option.value}
                      value={option.value}
                      className="px-1.5 text-xs leading-tight whitespace-normal"
                      onKeyDown={(event) => {
                        if (event.shiftKey) leaveByKeyboard(event)
                      }}
                    >
                      {option.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )}
              <Input
                ref={searchInput}
                aria-label={searchLabel}
                placeholder={`${searchLabel}…`}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={open}
                aria-controls={listId}
                aria-activedescendant={active ? `${listId}-${activeIndex}` : undefined}
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  setActiveIndex(-1)
                  scrollElement?.scrollTo({ top: 0 })
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault()
                    if (!visible.length) return
                    setActiveIndex(
                      event.key === 'ArrowDown'
                        ? (activeIndex + 1) % visible.length
                        : (activeIndex <= 0 ? visible.length : activeIndex) - 1,
                    )
                  } else if (event.key === 'Enter') {
                    event.preventDefault()
                    if (active) choose(activeIndex)
                    else if (visible.length === 1) choose(0)
                  } else if (!filter || !event.shiftKey) leaveByKeyboard(event)
                }}
              />
            </div>
            <div
              ref={setScrollElement}
              id={listId}
              role="listbox"
              aria-label={`Available ${label.toLocaleLowerCase()}s`}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 [scrollbar-gutter:stable]"
            >
              {virtualized ? (
                <div
                  role="presentation"
                  className="relative"
                  style={{ height: virtualizer.getTotalSize() }}
                >
                  {virtualizer
                    .getVirtualItems()
                    .map(({ index, start }) => renderOption(index, start))}
                </div>
              ) : (
                visible.map((_, index) => renderOption(index))
              )}
            </div>
            {!visible.length && (
              <p role="status" className="px-3 pb-2 text-sm text-muted-foreground">
                No matching options.
              </p>
            )}
          </Popover.Content>
        </RemoveScroll>
      </Popover.Portal>
    </Popover.Root>
  )
}
