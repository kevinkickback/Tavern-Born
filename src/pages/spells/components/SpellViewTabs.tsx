import { CaretLeft, CaretRight } from '@phosphor-icons/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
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
  const viewport = useRef<HTMLDivElement>(null)
  const tabList = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ overflow: false, canGoBack: false, canGoForward: false })

  useLayoutEffect(() => {
    const region = viewport.current
    const list = tabList.current
    if (!region || !list) return
    const measure = () => {
      const canGoBack = region.scrollLeft > 1
      const canGoForward = region.scrollLeft + region.clientWidth < region.scrollWidth - 1
      const overflow = canGoBack || canGoForward
      setScroll((previous) =>
        previous.overflow === overflow &&
        previous.canGoBack === canGoBack &&
        previous.canGoForward === canGoForward
          ? previous
          : { overflow, canGoBack, canGoForward },
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(region)
    observer.observe(list)
    region.addEventListener('scroll', measure)
    measure()
    return () => {
      observer.disconnect()
      region.removeEventListener('scroll', measure)
    }
  }, [])

  useLayoutEffect(() => {
    const region = viewport.current
    const selected = tabList.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!region || !selected) return
    const offset = selected.getBoundingClientRect()
    const container = region.getBoundingClientRect()
    if (offset.left < container.left) region.scrollLeft += offset.left - container.left
    else if (offset.right > container.right) region.scrollLeft += offset.right - container.right
  }, [active, scroll.overflow])

  const move = (direction: number) => {
    const region = viewport.current
    if (region) region.scrollLeft += direction * Math.max(64, region.clientWidth * 0.75)
  }

  return (
    <div className="flex h-full min-w-0 flex-1 items-center gap-1">
      {scroll.overflow && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          aria-label="Scroll spell tabs left"
          disabled={!scroll.canGoBack}
          onClick={() => move(-1)}
        >
          <CaretLeft aria-hidden />
        </Button>
      )}
      <div ref={viewport} className="h-full min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">
        <div
          ref={tabList}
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
      </div>
      {scroll.overflow && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          aria-label="Scroll spell tabs right"
          disabled={!scroll.canGoForward}
          onClick={() => move(1)}
        >
          <CaretRight aria-hidden />
        </Button>
      )}
    </div>
  )
}
