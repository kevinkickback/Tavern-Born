import { FunnelSimple } from '@phosphor-icons/react'
import { type ComponentProps, type ReactNode, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { WorkspacePaneSearch } from './WorkspacePaneSearch'

const activeClass = 'border-primary/60 bg-primary/10 text-primary'

export function WorkspaceFilterSelect<T extends string>({
  label,
  options,
  value,
  onChange,
  active = value !== 'all',
}: {
  label: string
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (value: T) => void
  active?: boolean
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} size="sm" className={cn(active && activeClass)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([key, display]) => (
          <SelectItem key={key} value={key}>
            {display}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function WorkspaceFilterBar({
  searchProps,
  filterLabel,
  groupLabel,
  count,
  children,
}: {
  searchProps: ComponentProps<typeof WorkspacePaneSearch>
  filterLabel: string
  groupLabel: string
  count: number
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const filtersId = useId()
  const appliedId = useId()
  return (
    <>
      <div className="mx-auto flex w-full max-w-7xl items-center gap-2 px-3 pb-2.5">
        <WorkspacePaneSearch
          {...searchProps}
          containerClassName="min-w-0 flex-1 border-0 bg-transparent p-0"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          title={filterLabel}
          aria-label={filterLabel}
          aria-expanded={open}
          aria-controls={filtersId}
          aria-describedby={count ? appliedId : undefined}
          onClick={() => setOpen((value) => !value)}
          className={cn(
            'relative size-[var(--control-height-sm)]',
            (open || count > 0) && activeClass,
          )}
        >
          <FunnelSimple aria-hidden />
          {count > 0 && (
            <span
              aria-hidden
              className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full border border-surface-raised bg-primary text-[9px] leading-none text-primary-foreground"
            >
              {count}
            </span>
          )}
        </Button>
        {count > 0 && (
          <span id={appliedId} className="sr-only">
            {count} active {count === 1 ? 'filter' : 'filters'}
          </span>
        )}
      </div>
      <div id={filtersId} hidden={!open} className="mx-auto w-full max-w-7xl px-3 pb-2.5">
        <fieldset aria-label={groupLabel} className="flex min-w-0 flex-wrap items-center gap-2">
          {children}
        </fieldset>
      </div>
    </>
  )
}
