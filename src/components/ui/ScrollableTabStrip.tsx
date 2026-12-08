import { CaretLeft, CaretRight } from '@phosphor-icons/react'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import './scrollableTabStrip.css'

const selectedTabSelector = '[role="tab"][aria-selected="true"]'

function revealSelectedTab(viewport: HTMLDivElement) {
  const selected = viewport.querySelector<HTMLElement>(selectedTabSelector)
  if (!selected) return
  const offset = selected.getBoundingClientRect()
  const container = viewport.getBoundingClientRect()
  if (offset.left < container.left) viewport.scrollLeft += offset.left - container.left
  else if (offset.right > container.right) viewport.scrollLeft += offset.right - container.right
}

export function ScrollableTabStrip({
  active,
  label,
  className,
  stackNarrowControls,
  children,
}: {
  active: string
  label: string
  className?: string
  stackNarrowControls?: boolean
  children: ReactNode
}) {
  const strip = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ overflow: false, canGoBack: false, canGoForward: false })

  useLayoutEffect(() => {
    const outer = strip.current
    const region = viewport.current
    const list = region?.firstElementChild
    if (!outer || !region || !list) return

    const measure = () => {
      // Compare with the space available before adding the controls, so they disappear when tabs fit.
      const overflow = list.scrollWidth > outer.clientWidth + 1
      const canGoBack = overflow && region.scrollLeft > 1
      const canGoForward =
        overflow && region.scrollLeft + region.clientWidth < region.scrollWidth - 1
      const focused = document.activeElement
      if (!overflow && outer.contains(focused) && !region.contains(focused)) {
        region.querySelector<HTMLElement>(selectedTabSelector)?.focus({ preventScroll: true })
      }
      setScroll((previous) =>
        previous.overflow === overflow &&
        previous.canGoBack === canGoBack &&
        previous.canGoForward === canGoForward
          ? previous
          : { overflow, canGoBack, canGoForward },
      )
    }
    const observer = new ResizeObserver(() => {
      revealSelectedTab(region)
      measure()
    })
    observer.observe(outer)
    observer.observe(region)
    observer.observe(list)
    region.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => {
      observer.disconnect()
      region.removeEventListener('scroll', measure)
    }
  }, [])

  useLayoutEffect(() => {
    if (!active || !scroll.overflow) return
    const region = viewport.current
    if (region) revealSelectedTab(region)
  }, [active, scroll.overflow])

  function move(direction: -1 | 1) {
    const region = viewport.current
    const enabled = direction < 0 ? scroll.canGoBack : scroll.canGoForward
    if (region && enabled) region.scrollLeft += direction * Math.max(64, region.clientWidth * 0.75)
  }

  return (
    <div ref={strip} className={cn('tab-scroll-strip h-full min-w-0 flex-1', className)}>
      <div
        className="tab-scroll-layout flex h-full min-w-0 items-center gap-1"
        data-stack-controls={stackNarrowControls && scroll.overflow ? '' : undefined}
      >
        {scroll.overflow && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className={cn('size-7 shrink-0', !scroll.canGoBack && 'pointer-events-none opacity-50')}
            aria-label={`Scroll ${label} left`}
            aria-disabled={!scroll.canGoBack}
            tabIndex={scroll.canGoBack ? 0 : -1}
            onClick={() => move(-1)}
          >
            <CaretLeft aria-hidden />
          </Button>
        )}
        <div
          ref={viewport}
          data-slot="tab-scroll-viewport"
          className="h-full min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
        >
          {children}
        </div>
        {scroll.overflow && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className={cn(
              'size-7 shrink-0',
              !scroll.canGoForward && 'pointer-events-none opacity-50',
            )}
            aria-label={`Scroll ${label} right`}
            aria-disabled={!scroll.canGoForward}
            tabIndex={scroll.canGoForward ? 0 : -1}
            onClick={() => move(1)}
          >
            <CaretRight aria-hidden />
          </Button>
        )}
      </div>
    </div>
  )
}
