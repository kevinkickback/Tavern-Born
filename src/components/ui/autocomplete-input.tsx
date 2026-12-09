import * as Popover from '@radix-ui/react-popover'
import { Slot } from '@radix-ui/react-slot'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import ChevronDown from 'lucide-react/dist/esm/icons/chevron-down'
import { type ComponentProps, useEffect, useId, useMemo, useRef, useState } from 'react'
import { RemoveScroll } from 'react-remove-scroll'
import { cn } from '@/lib/utils'
import { Input } from './input'

type Option = { value: string; label?: string }
const keyOf = (option: Option) => JSON.stringify([option.value, option.label])

/** Editable combobox with a portalled, viewport-bounded suggestion list. */
export function AutocompleteInput({
  options,
  value,
  onValueChange,
  suggestionsLabel,
  selectionOnly = false,
  unavailableLabel,
  onFocus,
  onClick,
  onKeyDown,
  className,
  disabled,
  ...props
}: Omit<ComponentProps<typeof Input>, 'onChange' | 'value' | 'defaultValue' | 'list'> & {
  options: readonly Option[]
  value: string
  onValueChange: (value: string) => void
  suggestionsLabel: string
  /** In selection mode, value is the selected option key. Typing only filters the list. */
  selectionOnly?: boolean
  unavailableLabel?: string
}) {
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const anchorRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const scrollingByKeyboard = useRef(false)
  const [open, setOpen] = useState(false)
  const [showAll, setShowAll] = useState(true)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [search, setSearch] = useState<string>()
  const query = (selectionOnly ? (search ?? '') : value).trim().toLocaleLowerCase()
  const visible = useMemo(
    () =>
      showAll
        ? options
        : options.filter((option) =>
            (selectionOnly
              ? (option.label ?? option.value)
              : `${option.value} ${option.label ?? ''}`
            )
              .toLocaleLowerCase()
              .includes(query),
          ),
    [options, query, selectionOnly, showAll],
  )
  const activeIndex = visible.findIndex((option) => keyOf(option) === activeKey)
  const optionId = (index: number) => `${listId}-${index}`
  const expanded = open && !disabled
  const virtualized = selectionOnly && visible.length > 80
  const virtualizer = useVirtualizer({
    count: expanded && virtualized ? visible.length : 0,
    getScrollElement: () => listRef.current,
    estimateSize: () => 32,
    overscan: 5,
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range)
      // Keep the element referenced by aria-activedescendant in the document.
      if (activeIndex >= 0 && !indexes.includes(activeIndex)) indexes.push(activeIndex)
      return indexes
    },
  })
  const inputValue = selectionOnly
    ? ((expanded ? search : undefined) ??
      options.find((option) => option.value === value)?.label ??
      unavailableLabel ??
      '')
    : value
  const parentDialog = anchorRef.current?.closest<HTMLElement>('[role="dialog"]')
  useEffect(() => {
    if (expanded && activeIndex >= 0 && (!selectionOnly || scrollingByKeyboard.current)) {
      if (virtualized) virtualizer.scrollToIndex(activeIndex, { align: 'auto' })
      else document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' })
    }
  }, [expanded, activeIndex, listId, selectionOnly, virtualizer, virtualized])
  const changeOpen = (next: boolean) => {
    if (!next && selectionOnly) {
      setSearch(undefined)
      setActiveKey(null)
      scrollingByKeyboard.current = false
    }
    setOpen(next)
  }
  const choose = (option: Option) => {
    onValueChange(option.value)
    changeOpen(false)
    setActiveKey(null)
  }
  function renderOption(option: Option, index: number) {
    return (
      <button
        type="button"
        id={optionId(index)}
        key={keyOf(option)}
        role="option"
        tabIndex={-1}
        aria-selected={selectionOnly ? option.value === value : index === activeIndex}
        aria-posinset={virtualized ? index + 1 : undefined}
        aria-setsize={virtualized ? visible.length : undefined}
        className={cn(
          'block w-full cursor-default rounded-sm px-2 py-1.5 text-left text-sm',
          virtualized && 'h-8 truncate',
          index === activeIndex && 'bg-accent text-accent-foreground',
        )}
        onPointerMove={() => {
          scrollingByKeyboard.current = false
          setActiveKey(keyOf(option))
        }}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => choose(option)}
      >
        {option.label ?? option.value}
      </button>
    )
  }
  return (
    <Popover.Root open={expanded} onOpenChange={changeOpen}>
      <Popover.Anchor asChild>
        <div ref={anchorRef} className="relative">
          <Input
            {...props}
            ref={inputRef}
            value={inputValue}
            disabled={disabled}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            aria-activedescendant={expanded && activeIndex >= 0 ? optionId(activeIndex) : undefined}
            autoComplete="off"
            className={cn('pr-9', className)}
            onFocus={(event) => {
              setShowAll(true)
              setOpen(true)
              setActiveKey(null)
              if (selectionOnly) event.currentTarget.select()
              onFocus?.(event)
            }}
            onClick={(event) => {
              setOpen(true)
              if (selectionOnly && search === undefined) event.currentTarget.select()
              onClick?.(event)
            }}
            onChange={(event) => {
              if (selectionOnly) {
                setSearch(event.target.value)
                listRef.current?.scrollTo({ top: 0 })
              } else onValueChange(event.target.value)
              setShowAll(false)
              setActiveKey(null)
              setOpen(true)
            }}
            onKeyDown={(event) => {
              onKeyDown?.(event)
              if (event.defaultPrevented || event.nativeEvent.isComposing) return
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                scrollingByKeyboard.current = true
                setOpen(true)
                if (!visible.length) return
                const next =
                  event.key === 'ArrowDown'
                    ? (activeIndex + 1) % visible.length
                    : (activeIndex <= 0 ? visible.length : activeIndex) - 1
                setActiveKey(keyOf(visible[next]))
              } else if (event.key === 'Enter' && expanded && (selectionOnly || activeIndex >= 0)) {
                event.preventDefault()
                if (activeIndex >= 0) choose(visible[activeIndex])
                else if (visible.length === 1) choose(visible[0])
              } else if (event.key === 'Escape' && expanded) {
                event.preventDefault()
                event.stopPropagation()
                changeOpen(false)
              } else if (event.key === 'Tab') changeOpen(false)
            }}
          />
          <Popover.Trigger asChild>
            <button
              type="button"
              tabIndex={-1}
              disabled={disabled}
              aria-label={`Show ${suggestionsLabel.toLowerCase()}`}
              aria-haspopup="listbox"
              aria-controls={expanded ? listId : undefined}
              className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground disabled:opacity-50"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setShowAll(true)
                setActiveKey(null)
                setSearch(undefined)
              }}
            >
              <ChevronDown className="size-4" aria-hidden />
            </button>
          </Popover.Trigger>
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <RemoveScroll
          as={Slot}
          enabled={expanded}
          allowPinchZoom
          removeScrollBar={false}
          shards={parentDialog ? [parentDialog] : [anchorRef]}
        >
          <Popover.Content
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={suggestionsLabel}
            align="start"
            sideOffset={4}
            collisionPadding={8}
            className="z-[60] max-h-[min(15rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto overscroll-contain rounded-md border bg-popover p-1 text-popover-foreground shadow-md [scrollbar-gutter:stable]"
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              inputRef.current?.focus()
              if (selectionOnly && search === undefined) inputRef.current?.select()
            }}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onInteractOutside={(event) => {
              if (event.target instanceof Node && anchorRef.current?.contains(event.target))
                event.preventDefault()
            }}
            onEscapeKeyDown={(event) => {
              event.preventDefault()
              changeOpen(false)
            }}
          >
            {visible.length ? (
              virtualized ? (
                <div
                  role="presentation"
                  className="relative"
                  style={{ height: virtualizer.getTotalSize() }}
                >
                  {virtualizer.getVirtualItems().map(({ index, start }) => (
                    <div
                      role="presentation"
                      key={keyOf(visible[index])}
                      className="absolute inset-x-0 top-0"
                      style={{ transform: `translateY(${start}px)` }}
                    >
                      {renderOption(visible[index], index)}
                    </div>
                  ))}
                </div>
              ) : (
                visible.map(renderOption)
              )
            ) : (
              <div className="px-2 py-1.5 text-sm text-muted-foreground" role="status">
                No suggestions found
              </div>
            )}
          </Popover.Content>
        </RemoveScroll>
      </Popover.Portal>
    </Popover.Root>
  )
}
