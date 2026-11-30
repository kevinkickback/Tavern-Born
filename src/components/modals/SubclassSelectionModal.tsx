import { memo, type RefObject, useCallback, useMemo } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import { type ActiveFilters, SelectionModal } from '@/components/modals/SelectionModal'
import { Badge } from '@/components/ui/badge'
import { getSubclassSelectionKey } from '@/lib/5etools/classData'
import type { Subclass5e } from '@/types/5etools'

type SubclassOption = Subclass5e

const SubclassCard = memo(function SubclassCard({
  subclass,
  isSelected,
}: {
  subclass: SubclassOption
  isSelected: boolean
}) {
  const intro =
    subclass.entries?.find(
      (entry) =>
        typeof entry === 'string' &&
        entry.trim().length > 0 &&
        !/^\{@i [^{}]+\}$/u.test(entry.trim()),
    ) ??
    subclass.entries?.find((entry) => typeof entry === 'string' && entry.trim().length > 0) ??
    subclass.entries?.find((entry) => typeof entry === 'object' && entry !== null)
  return (
    <div className="min-w-0 p-3.5">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-semibold wrap-anywhere">{subclass.name}</span>
        <div className="ml-auto flex shrink-0 gap-1">
          {subclass.source && (
            <Badge variant="outline" className="h-5 px-1.5 py-0 text-xs text-muted-foreground">
              {subclass.source}
            </Badge>
          )}
          {isSelected && (
            <Badge className="h-5 bg-accent px-1.5 py-0 text-xs text-accent-foreground">✓</Badge>
          )}
        </div>
      </div>
      {intro !== undefined && (
        <GameContent entry={intro} className="text-sm leading-snug text-muted-foreground" />
      )}
    </div>
  )
})

export interface SubclassSelectionModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  subclasses: SubclassOption[]
  selectedSubclass?: Pick<Subclass5e, 'name' | 'source'>
  returnFocusRef?: RefObject<HTMLElement | null>
  onConfirm: (subclass: SubclassOption) => void
}

export function SubclassSelectionModal({
  open,
  onOpenChange,
  title,
  subclasses,
  selectedSubclass,
  returnFocusRef,
  onConfirm,
}: SubclassSelectionModalProps) {
  const matchItem = useCallback((item: SubclassOption, search: string, _filters: ActiveFilters) => {
    const label = `${item.name} ${item.source ?? ''}`.toLowerCase()
    if (
      search &&
      !search
        .toLowerCase()
        .split(/\s+/)
        .every((term) => label.includes(term))
    )
      return false
    return true
  }, [])

  const renderCard = useCallback(
    (item: SubclassOption, isSelected: boolean) => (
      <SubclassCard subclass={item} isSelected={isSelected} />
    ),
    [],
  )

  const categories = useMemo(
    () => [{ key: 'all', label: 'selected', max: 1, test: () => true }],
    [],
  )

  const canSelect = useCallback((item: SubclassOption, selectedIds: Set<string>) => {
    if (selectedIds.has(getSubclassSelectionKey(item))) return true
    return selectedIds.size < 1
  }, [])

  const initialSelectedIds = useMemo(
    () => {
      if (!selectedSubclass) return []
      const selected = subclasses.find(
        (subclass) =>
          subclass.name === selectedSubclass.name && subclass.source === selectedSubclass.source,
      )
      return selected ? [getSubclassSelectionKey(selected)] : []
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only selection inputs should trigger recompute.
    [selectedSubclass, subclasses],
  )

  return (
    <SelectionModal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      returnFocusRef={returnFocusRef}
      items={subclasses}
      getItemId={getSubclassSelectionKey}
      renderCard={renderCard}
      matchItem={matchItem}
      categories={categories}
      canSelect={canSelect}
      swapOnLimit
      initialSelectedIds={initialSelectedIds}
      closeOnConfirm={false}
      getConfirmationError={(selection) => (selection.size ? undefined : 'Choose a subclass.')}
      onConfirm={(_ids, items) => {
        if (items.length > 0) onConfirm(items[0])
      }}
    />
  )
}
