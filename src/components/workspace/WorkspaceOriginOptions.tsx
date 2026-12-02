import { SlidersHorizontal } from '@phosphor-icons/react'
import {
  type ComponentProps,
  type Key,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { cn } from '@/lib/utils'

const STEP = 24

export function WorkspaceOriginOptions({
  title,
  headerAction,
  contentKey,
  emptyMessage,
  className,
  style,
  children,
  wizard = false,
  ...props
}: ComponentProps<'section'> & {
  title: string
  headerAction?: ReactNode
  contentKey?: Key
  emptyMessage?: string
  wizard?: boolean
}) {
  const headingId = useId()
  const contentId = useId()
  const handle = useRef<HTMLHRElement>(null)
  const drag = useRef<{ id: number; y: number; height: number }>(null)
  const [requested, setRequested] = useState<number>()
  const [range, setRange] = useState({ min: 120, max: 360, preferred: 240 })

  useLayoutEffect(() => {
    const parent = handle.current?.parentElement?.parentElement
    if (!parent) return
    const measure = () => {
      const available = parent.clientHeight
      if (!available) return
      const max = Math.round(
        Math.min(
          available * 0.8,
          Math.max(available * 0.55, available - 72),
          window.innerHeight * 0.75,
        ),
      )
      const min = Math.min(max, 128, Math.round(available * 0.55))
      const preferred = Math.round(
        wizard ? available * 0.52 : Math.min(360, window.innerHeight * 0.35),
      )
      setRange((current) =>
        current.min === min && current.max === max && current.preferred === preferred
          ? current
          : { min, max, preferred },
      )
    }
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(parent)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [wizard])

  const clamp = (height: number) => Math.min(range.max, Math.max(range.min, Math.round(height)))
  const height = clamp(requested ?? range.preferred)

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden bg-primary/10',
        className,
      )}
      style={{ ...style, height }}
      {...props}
    >
      <hr
        ref={handle}
        tabIndex={0}
        aria-label={`Resize ${title}`}
        aria-orientation="horizontal"
        aria-controls={contentId}
        aria-valuemin={range.min}
        aria-valuemax={range.max}
        aria-valuenow={height}
        className="relative m-0 grid h-3 border-0 shrink-0 cursor-row-resize touch-none select-none place-items-center before:absolute before:inset-x-0 before:top-1/2 before:border-t before:border-primary/40 after:relative after:h-1 after:w-8 after:rounded-full after:bg-primary/60 hover:before:border-primary hover:after:bg-primary focus-visible:after:bg-primary focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring"
        onPointerDown={(event) => {
          if (event.button !== 0 || drag.current) return
          const section = event.currentTarget.parentElement
          if (!section) return
          event.currentTarget.focus({ preventScroll: true })
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { id: event.pointerId, y: event.clientY, height: section.offsetHeight }
        }}
        onPointerMove={(event) => {
          const start = drag.current
          if (start?.id === event.pointerId)
            setRequested(clamp(start.height + start.y - event.clientY))
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id === event.pointerId) drag.current = null
        }}
        onKeyDown={(event) => {
          const next =
            event.key === 'ArrowUp'
              ? height + STEP
              : event.key === 'ArrowDown'
                ? height - STEP
                : event.key === 'Home'
                  ? range.min
                  : event.key === 'End'
                    ? range.max
                    : undefined
          if (next === undefined) return
          event.preventDefault()
          setRequested(clamp(next))
        }}
      />
      <div className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-primary/25 bg-primary/5 px-3 py-0.5 sm:px-4">
        <h3
          id={headingId}
          className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground"
        >
          <SlidersHorizontal className="size-4 shrink-0 text-primary" aria-hidden="true" />
          {title}
        </h3>
        {headerAction}
      </div>
      <div
        id={contentId}
        key={contentKey}
        className={cn(
          '@container min-h-0 flex-1 overflow-y-auto px-3 sm:px-4 [&_[data-slot=choice-row]]:border-border',
          wizard ? 'md:overscroll-contain' : 'overscroll-contain',
        )}
      >
        {emptyMessage ? (
          <div className="flex min-h-full items-center justify-center gap-3 py-3 text-xs text-muted-foreground">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <SlidersHorizontal className="size-4" aria-hidden="true" />
            </span>
            <p>{emptyMessage}</p>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  )
}
