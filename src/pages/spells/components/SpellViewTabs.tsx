import { ScrollableTabStrip } from '@/components/ui/ScrollableTabStrip'
import { handleTabListKeyDown } from '@/components/ui/tabKeyboardNavigation'
import { cn } from '@/lib/utils'

export function SpellViewTabs<T extends string>({
  tabs,
  active,
  counts,
  onChange,
}: {
  tabs: readonly { value: T; label: string }[]
  active: T
  counts: Partial<Record<T, number>>
  onChange: (value: T) => void
}) {
  return (
    <ScrollableTabStrip active={active} label="spell tabs">
      <div
        role="tablist"
        aria-label="Spell view"
        onKeyDown={handleTabListKeyDown}
        className="inline-flex h-full min-w-max items-stretch gap-4"
      >
        {tabs.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={active === value}
            tabIndex={active === value ? 0 : -1}
            onClick={() => onChange(value)}
            className={cn(
              'flex h-full cursor-pointer items-center gap-2 border-b-2 px-1 text-xs font-semibold transition-colors focus-visible:outline-primary focus-visible:-outline-offset-2',
              active === value
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
            )}
          >
            <span>{label}</span>
            <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/15 px-1 text-[10px] font-bold leading-none text-primary">
              {counts[value]}
            </span>
          </button>
        ))}
      </div>
    </ScrollableTabStrip>
  )
}
