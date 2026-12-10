import { Funnel, MagnifyingGlass, X } from '@phosphor-icons/react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { type ReactNode, type RefObject, useCallback, useMemo, useRef, useState } from 'react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { savedSelectionsFirst } from '@/lib/selectionOrder'
import { cn } from '@/lib/utils'
import { toast } from '@/store/notificationToast'

export type ActiveFilters = Record<string, Set<string>>

const MODAL_ROW_ESTIMATE = 148
const MODAL_LIST_INITIAL_RECT = { width: 800, height: 600 }
const estimateModalRowSize = () => MODAL_ROW_ESTIMATE

interface FilterOption {
  value: string
  label: string
}

export interface FilterSection {
  key: string
  label: string
  type: 'checkboxes' | 'switches'
  options: FilterOption[]
  columns?: 1 | 2
  disabledValues?: Set<string>
}

export interface CategoryLimit<T> {
  key: string
  label: string
  max: number
  test: (item: T) => boolean
  showCount?: boolean
}

export interface SelectionModalProps<T> {
  open: boolean
  onOpenChange: (open: boolean) => void
  returnFocusRef?: RefObject<HTMLElement | null>
  fallbackFocusRef?: RefObject<HTMLElement | null>
  title: string
  items: T[]
  getItemId: (item: T) => string
  getItemLabel?: (item: T) => string
  renderCard: (
    item: T,
    isSelected: boolean,
    canSelect: boolean,
    selectedIds: ReadonlySet<string>,
  ) => ReactNode
  matchItem: (item: T, search: string, activeFilters: ActiveFilters) => boolean
  matchDraftItem?: (item: T, selectedIds: ReadonlySet<string>, filters: ActiveFilters) => boolean
  filterSections?: FilterSection[]
  categories?: CategoryLimit<T>[]
  selectionHint?: ReactNode
  renderSelectionDetails?: (selected: readonly T[]) => ReactNode
  canSelect?: (item: T, selectedIds: Set<string>, allItems: T[]) => boolean
  isItemEligible?: (item: T) => boolean
  swapOnLimit?: boolean
  initialSelectedIds?: string[]
  /** Existing picks to show first when a replacement draft intentionally opens empty. */
  initialPriorityIds?: readonly string[]
  /** Labels for saved selections whose catalog items are currently unavailable. */
  unavailableSelectionLabels?: ReadonlyMap<string, string>
  countUnavailableSelections?: boolean
  getConfirmationError?: (
    selectedIds: ReadonlySet<string>,
    filters: ActiveFilters,
  ) => string | undefined
  initialFilters?: ActiveFilters
  /** Controllers with multi-step setup own successful confirmation and closing. */
  closeOnConfirm?: boolean
  onClearSavedSelection?: () => void
  /** Optional bounded quantities; ordinary selectors retain their existing Set semantics. */
  quantitySelection?: { max: number; initialQuantities?: Readonly<Record<string, number>> }
  onConfirm: (
    selectedIds: string[],
    selectedItems: T[],
    filters: ActiveFilters,
    quantities?: Readonly<Record<string, number>>,
  ) => void
}

function buildInitialFilters(sections: FilterSection[]): ActiveFilters {
  return Object.fromEntries(sections.map((s) => [s.key, new Set<string>()]))
}

function defaultCanSelect<T>(
  item: T,
  selectedIds: Set<string>,
  allItems: T[],
  getItemId: (item: T) => string,
  categories: CategoryLimit<T>[],
): boolean {
  for (const cat of categories) {
    if (cat.max === Number.POSITIVE_INFINITY || !cat.test(item)) continue
    const count = allItems.filter((i) => cat.test(i) && selectedIds.has(getItemId(i))).length
    if (count >= cat.max) return false
  }
  return true
}

function SelectionModalInner<T>({
  titleRef,
  title,
  items,
  getItemId,
  getItemLabel,
  renderCard,
  matchItem,
  matchDraftItem,
  filterSections = [],
  categories = [],
  selectionHint,
  renderSelectionDetails,
  canSelect,
  isItemEligible,
  swapOnLimit = false,
  initialSelectedIds = [],
  initialPriorityIds = initialSelectedIds,
  unavailableSelectionLabels,
  countUnavailableSelections = false,
  getConfirmationError,
  initialFilters,
  onConfirm,
  closeOnConfirm = true,
  onClearSavedSelection,
  quantitySelection,
  onClose,
}: Omit<SelectionModalProps<T>, 'open' | 'onOpenChange' | 'returnFocusRef' | 'fallbackFocusRef'> & {
  titleRef: RefObject<HTMLHeadingElement | null>
  onClose: () => void
}) {
  const [search, setSearch] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(filterSections.length > 0)
  const [activeFilters, setActiveFilters] = useState<ActiveFilters>(() => {
    const base = buildInitialFilters(filterSections)
    if (!initialFilters) return base
    return { ...base, ...initialFilters }
  })
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () =>
      new Set([
        ...initialSelectedIds,
        ...Object.keys(quantitySelection?.initialQuantities ?? {}).filter(
          (id) => (quantitySelection?.initialQuantities?.[id] ?? 0) > 0,
        ),
      ]),
  )
  const [quantities, setQuantities] = useState<Record<string, number>>(() => ({
    ...quantitySelection?.initialQuantities,
  }))
  const [savedPriorityIds] = useState(() => new Set([...selectedIds, ...initialPriorityIds]))
  const selectedQuantity = [...selectedIds].reduce(
    (sum, id) => sum + (quantitySelection ? (quantities[id] ?? 1) : 1),
    0,
  )
  const quantityOf = (id: string) => (quantitySelection ? (quantities[id] ?? 1) : 1)
  const scrollParentRef = useRef<HTMLDivElement>(null)

  const resetScroll = useCallback(() => {
    if (scrollParentRef.current) scrollParentRef.current.scrollTop = 0
  }, [])

  const matchingItems = useMemo(() => {
    const matching = items.filter((item) => matchItem(item, search, activeFilters))
    const multiSelect = quantitySelection
      ? quantitySelection.max > 1
      : categories.length !== 1 || categories[0].max > 1
    return savedPriorityIds.size && multiSelect
      ? savedSelectionsFirst(matching, (item) => savedPriorityIds.has(getItemId(item)))
      : matching
  }, [
    items,
    search,
    activeFilters,
    matchItem,
    getItemId,
    savedPriorityIds,
    quantitySelection,
    categories,
  ])
  const filteredItems = useMemo(
    () =>
      matchDraftItem
        ? matchingItems.filter((item) => matchDraftItem(item, selectedIds, activeFilters))
        : matchingItems,
    [matchingItems, matchDraftItem, selectedIds, activeFilters],
  )

  const getVirtualItemKey = useCallback(
    (index: number) => getItemId(filteredItems[index]),
    [filteredItems, getItemId],
  )
  const getScrollElement = useCallback(() => scrollParentRef.current, [])
  const rowVirtualizer = useVirtualizer({
    count: filteredItems.length,
    estimateSize: estimateModalRowSize,
    getItemKey: getVirtualItemKey,
    getScrollElement,
    initialRect: MODAL_LIST_INITIAL_RECT,
    overscan: 4,
  })

  const selectedItems = useMemo(
    () => items.filter((item) => selectedIds.has(getItemId(item))),
    [items, selectedIds, getItemId],
  )

  const unavailableSelections = useMemo(() => {
    const availableIds = new Set(items.map(getItemId))
    return [...selectedIds].flatMap((id) => {
      const label = unavailableSelectionLabels?.get(id)
      return !availableIds.has(id) && label ? [{ id, label }] : []
    })
  }, [items, getItemId, selectedIds, unavailableSelectionLabels])

  const categoryCounts = useMemo(
    () =>
      categories
        .filter((cat) => cat.showCount !== false)
        .map((cat) => ({
          ...cat,
          selected:
            selectedItems
              .filter((i) => cat.test(i))
              .reduce(
                (sum, item) => sum + (quantitySelection ? (quantities[getItemId(item)] ?? 1) : 1),
                0,
              ) +
            (countUnavailableSelections && categories.length === 1
              ? unavailableSelections.reduce(
                  (sum, item) => sum + (quantitySelection ? (quantities[item.id] ?? 1) : 1),
                  0,
                )
              : 0),
        })),
    [
      categories,
      selectedItems,
      unavailableSelections,
      countUnavailableSelections,
      quantitySelection,
      quantities,
      getItemId,
    ],
  )

  const checkCanSelect = useCallback(
    (item: T): boolean => {
      if (quantitySelection && selectedQuantity >= quantitySelection.max) return false
      if (
        quantitySelection &&
        categories.some(
          (category) =>
            category.test(item) &&
            selectedItems
              .filter((selected) => category.test(selected))
              .reduce((sum, selected) => sum + (quantities[getItemId(selected)] ?? 1), 0) >=
              category.max,
        )
      )
        return false
      if (canSelect) return canSelect(item, selectedIds, items)
      return defaultCanSelect(item, selectedIds, items, getItemId, categories)
    },
    [
      canSelect,
      selectedIds,
      items,
      getItemId,
      categories,
      quantitySelection,
      selectedQuantity,
      selectedItems,
      quantities,
    ],
  )

  const toggleItem = useCallback(
    (item: T) => {
      const id = getItemId(item)
      const alreadySelected = selectedIds.has(id)
      if (!alreadySelected && isItemEligible?.(item) === false) return
      if (!alreadySelected && !checkCanSelect(item)) {
        if (swapOnLimit) {
          if (quantitySelection) {
            setSelectedIds(new Set([id]))
            setQuantities({ [id]: 1 })
            return
          }
          setSelectedIds((prev) => {
            const next = new Set(prev)
            for (const sid of next) {
              next.delete(sid)
              break
            }
            next.add(id)
            return next
          })
          return
        }
        toast.warning('Selection limit reached for this category.')
        return
      }
      if (quantitySelection)
        setQuantities((previous) => {
          const next = { ...previous }
          if (alreadySelected) delete next[id]
          else next[id] = 1
          return next
        })
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    },
    [getItemId, selectedIds, isItemEligible, checkCanSelect, swapOnLimit, quantitySelection],
  )

  const handleCheckbox = useCallback(
    (sectionKey: string, optionValue: string, checked: boolean) => {
      resetScroll()
      setActiveFilters((prev) => {
        const next = { ...prev, [sectionKey]: new Set(prev[sectionKey]) }
        if (checked) next[sectionKey].add(optionValue)
        else next[sectionKey].delete(optionValue)
        return next
      })
    },
    [resetScroll],
  )

  const handleSwitch = useCallback(
    (sectionKey: string, optionValue: string, enabled: boolean) => {
      resetScroll()
      setActiveFilters((prev) => {
        const next = { ...prev, [sectionKey]: new Set(prev[sectionKey]) }
        if (enabled) next[sectionKey].add(optionValue)
        else next[sectionKey].delete(optionValue)
        return next
      })
    },
    [resetScroll],
  )

  const clearSearch = () => {
    setSearch('')
    resetScroll()
  }

  const quantityIncomplete = !!quantitySelection && selectedQuantity !== quantitySelection.max
  const confirmationError = quantityIncomplete
    ? undefined
    : getConfirmationError?.(selectedIds, activeFilters)
  const handleConfirm = () => {
    if (quantityIncomplete || confirmationError) return
    if (!quantitySelection) {
      onConfirm([...selectedIds], selectedItems, activeFilters)
      if (closeOnConfirm) onClose()
      return
    }
    try {
      onConfirm(
        [...selectedIds],
        selectedItems,
        activeFilters,
        quantitySelection
          ? Object.fromEntries([...selectedIds].map((id) => [id, quantityOf(id)]))
          : undefined,
      )
      if (closeOnConfirm) onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The selection could not be applied.', {
        history: { title: 'The selection could not be applied.' },
      })
    }
  }

  const allAccordionKeys = filterSections.map((s) => s.key)

  const sidebar = (
    <Accordion type="multiple" defaultValue={allAccordionKeys} className="w-full">
      {filterSections.map((section) => (
        <AccordionItem
          key={section.key}
          value={section.key}
          className="border-b border-border/50 last:border-b-0"
        >
          <AccordionTrigger className="px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-muted-foreground hover:no-underline hover:text-foreground">
            {section.label}
          </AccordionTrigger>
          <AccordionContent className="px-4 pb-3 pt-0">
            {section.type === 'checkboxes' && (
              <div
                className={cn(
                  'grid gap-y-2 gap-x-1',
                  section.columns === 1 ? 'grid-cols-1' : 'grid-cols-2',
                )}
              >
                {section.options.map((opt) => {
                  const checked = activeFilters[section.key]?.has(opt.value) ?? false
                  const disabled = section.disabledValues?.has(opt.value) ?? false
                  const filterId = `sm-filter-${section.key}-${opt.value}`
                  return (
                    <div
                      key={opt.value}
                      className={cn(
                        'flex items-center gap-1.5',
                        disabled && 'opacity-35 cursor-not-allowed',
                      )}
                    >
                      <Checkbox
                        id={filterId}
                        checked={checked}
                        disabled={disabled}
                        onCheckedChange={(c) => handleCheckbox(section.key, opt.value, !!c)}
                        className="h-4 w-4 rounded-sm"
                      />
                      <Label
                        htmlFor={filterId}
                        className={cn(
                          'text-sm font-normal leading-none',
                          disabled ? 'cursor-not-allowed' : 'cursor-pointer',
                        )}
                      >
                        {opt.label}
                      </Label>
                    </div>
                  )
                })}
              </div>
            )}
            {section.type === 'switches' && (
              <div className="space-y-2">
                {section.options.map((opt) => {
                  const enabled = activeFilters[section.key]?.has(opt.value) ?? false
                  const switchId = `sm-switch-${section.key}-${opt.value}`
                  return (
                    <div key={opt.value} className="flex items-center gap-2">
                      <Switch
                        id={switchId}
                        checked={enabled}
                        onCheckedChange={(c) => handleSwitch(section.key, opt.value, c)}
                      />
                      <Label htmlFor={switchId} className="text-sm font-normal cursor-pointer">
                        {opt.label}
                      </Label>
                    </div>
                  )
                })}
              </div>
            )}
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  )

  const statusText =
    selectedItems.length === 0
      ? 'No selections'
      : selectedItems
          .slice(0, 5)
          .map((i) => {
            if (getItemLabel) return getItemLabel(i)
            if (typeof i === 'object' && i !== null && 'name' in i) {
              const maybeName = (i as { name?: unknown }).name
              if (typeof maybeName === 'string') return maybeName
            }
            return getItemId(i)
          })
          .join(', ') + (selectedItems.length > 5 ? `, +${selectedItems.length - 5} more` : '')

  return (
    <>
      <DialogHeader className="flex-shrink-0 gap-3 border-b border-border bg-surface-raised px-5 py-4 pr-12">
        <div className="flex min-w-0 items-center justify-between gap-4">
          <DialogTitle
            ref={titleRef}
            tabIndex={-1}
            className="truncate text-lg leading-tight outline-none"
          >
            {title}
          </DialogTitle>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {filteredItems.length.toLocaleString()} results
          </span>
        </div>
        <DialogDescription className="sr-only">
          Browse and select items. Use the search and filters to narrow results.
        </DialogDescription>
        <div className="flex items-center gap-2">
          {filterSections.length > 0 && (
            <Button
              type="button"
              variant={sidebarOpen ? 'secondary' : 'outline'}
              size="sm"
              className="size-9 shrink-0 p-0"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? 'Hide filters' : 'Show filters'}
              aria-expanded={sidebarOpen}
            >
              <Funnel className="size-4" weight={sidebarOpen ? 'fill' : 'regular'} />
            </Button>
          )}
          <div className="relative flex-1">
            <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={`Search ${title.toLowerCase()}`}
              placeholder="Search available options"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                resetScroll()
              }}
              className="h-9 bg-workspace-pane pl-9 pr-16 text-sm shadow-none"
            />
            {search && (
              <button
                type="button"
                onClick={clearSearch}
                className="absolute right-2 top-1/2 flex -translate-y-1/2 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="h-3 w-3" />
                Clear
              </button>
            )}
          </div>
        </div>
      </DialogHeader>
      <div className="flex min-h-0 flex-1 flex-row overflow-hidden bg-workspace-detail">
        {filterSections.length > 0 && (
          <div
            className="flex-shrink-0 overflow-y-auto border-r border-border bg-workspace-pane transition-[width,opacity] duration-200 ease-out"
            inert={!sidebarOpen}
            style={{
              width: sidebarOpen ? '15rem' : 0,
              opacity: sidebarOpen ? 1 : 0,
              pointerEvents: sidebarOpen ? undefined : 'none',
            }}
          >
            {sidebar}
          </div>
        )}
        <div
          ref={scrollParentRef}
          data-selection-scroll-container
          className="min-w-0 flex-1 overflow-y-auto"
        >
          {filteredItems.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-16">
              No results match your filters.
            </p>
          ) : (
            <div
              className="relative w-full"
              style={{ height: rowVirtualizer.getTotalSize() }}
              data-selection-list-size={filteredItems.length}
            >
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const item = filteredItems[virtualRow.index]
                const id = getItemId(item)
                const isSelected = selectedIds.has(id)
                const canSel =
                  isSelected ||
                  (isItemEligible?.(item) !== false && (checkCanSelect(item) || swapOnLimit))
                return (
                  <div
                    key={virtualRow.key}
                    ref={rowVirtualizer.measureElement}
                    data-index={virtualRow.index}
                    className="absolute left-0 top-0 w-full px-3 py-1"
                    style={{ transform: `translateY(${virtualRow.start}px)` }}
                  >
                    <button
                      type="button"
                      onClick={() => toggleItem(item)}
                      disabled={!isSelected && !canSel}
                      aria-pressed={isSelected}
                      className={cn(
                        'w-full text-left rounded-md border bg-surface-raised transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isSelected
                          ? 'border-primary/60 bg-primary/10'
                          : canSel
                            ? 'cursor-pointer border-border-subtle hover:border-border-strong hover:bg-surface-hover'
                            : 'cursor-not-allowed border-border-subtle opacity-40',
                      )}
                    >
                      {renderCard(item, isSelected, canSel, selectedIds)}
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
      {quantitySelection && quantitySelection.max > 1 && selectedItems.length > 0 && (
        <section
          className="max-h-44 shrink-0 overflow-y-auto border-t border-border bg-surface-raised px-5 py-3"
          aria-label="Selected item quantities"
        >
          {selectedItems.map((item) => {
            const id = getItemId(item)
            const label = getItemLabel?.(item) ?? id
            return (
              <div
                key={id}
                className="flex min-w-0 items-center justify-between gap-3 py-1 text-sm"
              >
                <span className="min-w-0 truncate">{label}</span>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Decrease ${label} quantity`}
                    onClick={() => {
                      const next = quantityOf(id) - 1
                      setQuantities((previous) => ({ ...previous, [id]: next }))
                      if (!next)
                        setSelectedIds((previous) => {
                          const ids = new Set(previous)
                          ids.delete(id)
                          return ids
                        })
                    }}
                  >
                    −
                  </Button>
                  <output className="tabular-nums" aria-label={`${label} quantity`}>
                    {quantityOf(id)}
                  </output>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Increase ${label} quantity`}
                    disabled={!checkCanSelect(item)}
                    onClick={() =>
                      setQuantities((previous) => ({ ...previous, [id]: (previous[id] ?? 1) + 1 }))
                    }
                  >
                    +
                  </Button>
                </div>
              </div>
            )
          })}
        </section>
      )}
      <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-4 border-t border-border bg-surface-raised px-5 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap mb-0.5">
            <span className="text-xs font-semibold uppercase text-muted-foreground">Selected</span>
            {categories.length > 0 ? (
              categoryCounts.map((cat) => {
                const full = cat.max !== Number.POSITIVE_INFINITY && cat.selected >= cat.max
                return (
                  <Badge
                    key={cat.key}
                    variant={full ? 'default' : 'secondary'}
                    className={cn('h-6 px-2 text-xs tabular-nums', full && 'bg-primary')}
                  >
                    {cat.selected}/{cat.max === Number.POSITIVE_INFINITY ? '∞' : cat.max}{' '}
                    {cat.label}
                  </Badge>
                )
              })
            ) : (
              <Badge variant="secondary" className="h-6 px-2 text-xs tabular-nums">
                {selectedQuantity}
              </Badge>
            )}
            {selectionHint && <div className="text-xs text-muted-foreground">{selectionHint}</div>}
          </div>
          {!quantitySelection && selectedItems.length > 0 && (
            <p className="text-xs text-muted-foreground truncate leading-none mt-1">{statusText}</p>
          )}
          {renderSelectionDetails?.(selectedItems)}
          {unavailableSelections.length > 0 && (
            <fieldset className="mt-2 flex flex-wrap gap-1" aria-label="Unavailable selected items">
              {unavailableSelections.map(({ id, label }) => (
                <Button
                  key={id}
                  variant="outline"
                  size="sm"
                  aria-label={`Deselect ${label}`}
                  onClick={() =>
                    setSelectedIds((previous) => {
                      const next = new Set(previous)
                      next.delete(id)
                      return next
                    })
                  }
                >
                  {label} (unavailable)
                  <X aria-hidden="true" />
                </Button>
              ))}
            </fieldset>
          )}
          {confirmationError && (
            <p className="mt-2 text-xs text-muted-foreground">{confirmationError}</p>
          )}
        </div>
        <div className="flex max-w-full shrink-0 flex-wrap gap-2">
          {onClearSavedSelection && selectedIds.size === 0 && (
            <Button variant="ghost" onClick={onClearSavedSelection}>
              Clear saved choice
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleConfirm} disabled={quantityIncomplete || !!confirmationError}>
            Confirm
          </Button>
        </div>
      </div>
    </>
  )
}

export function SelectionModal<T>(props: SelectionModalProps<T>) {
  const { open, onOpenChange, returnFocusRef, fallbackFocusRef, ...rest } = props
  const titleRef = useRef<HTMLHeadingElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[min(90vh,56rem)] w-full flex-col gap-0 overflow-hidden border-border bg-workspace-detail p-0 sm:max-w-5xl"
        initialFocusRef={titleRef}
        onOpenAutoFocus={() => {
          const active = document.activeElement
          previousFocus.current = active instanceof HTMLElement ? active : null
        }}
        onCloseAutoFocus={(event) => {
          const target = [
            returnFocusRef?.current,
            previousFocus.current,
            fallbackFocusRef?.current,
          ].find(
            (element) =>
              element?.isConnected &&
              !element.matches('body, :disabled') &&
              !element.closest('[data-state="closed"]:is([role="dialog"], [role="alertdialog"])'),
          )
          if (!target) return
          event.preventDefault()
          target.focus({ preventScroll: true })
        }}
      >
        <SelectionModalInner
          key={String(open)}
          {...rest}
          titleRef={titleRef}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}
