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

type Origin = 'race' | 'class' | 'background'
type PaneMeasurements = { available: number; chrome: number; rows: number }
type HeightRange = { min: number; max: number; automatic: number }

const STEP = 24

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function readHeight(key: string) {
  try {
    const saved = Number(localStorage.getItem(key))
    return Number.isFinite(saved) && saved > 0 ? saved : null
  } catch {
    return null
  }
}

function writeHeight(key: string, next: number | null) {
  try {
    if (next === null) localStorage.removeItem(key)
    else localStorage.setItem(key, String(next))
  } catch {
    // Keep using the in-memory override if preferences cannot be written.
  }
}

function measureHeight(
  { available, chrome, rows }: PaneMeasurements,
  details?: number,
): HeightRange {
  const manualMax = Math.floor(
    Math.min(available * 0.8, Math.max(available * 0.55, available - 72)),
  )
  const autoMax =
    details === undefined
      ? Math.min(manualMax, Math.floor(available * 0.5))
      : Math.max(Math.min(manualMax, chrome + 32), available - details)
  const min = Math.min(manualMax, chrome + 12)
  const autoMin = Math.min(autoMax, Math.max(min, Math.ceil(available * 0.15)))
  const automatic = clamp(rows > 0 ? chrome + rows : Math.round(available * 0.35), autoMin, autoMax)
  return { min: Math.min(min, automatic), max: Math.max(manualMax, autoMax), automatic }
}

export function WorkspaceOriginOptions({
  title,
  origin,
  headerAction,
  contentKey,
  layoutKey,
  hasChoices,
  wizardDetailsHeight,
  className,
  style,
  children,
  ...props
}: ComponentProps<'section'> & {
  title: string
  origin: Origin
  headerAction?: ReactNode
  contentKey?: Key
  layoutKey?: Key
  hasChoices: boolean
  wizardDetailsHeight?: number
}) {
  const headingId = useId()
  const contentId = useId()
  const handle = useRef<HTMLHRElement>(null)
  const header = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const measure = useRef<() => void>(() => {})
  const drag = useRef<{ id: number; y: number; height: number }>(null)
  const wizard = wizardDetailsHeight !== undefined
  const storageKey = `tb:layout:${wizard ? 'wizard' : 'build'}:${origin}:options-height`
  const [manual, setManual] = useState(() => readHeight(storageKey))
  const [preview, setPreview] = useState<number>()
  const [measurements, setMeasurements] = useState<PaneMeasurements>()
  const measurementKey = JSON.stringify([layoutKey, contentKey])

  // biome-ignore lint/correctness/useExhaustiveDependencies: Resample when the selected origin or displayed level changes.
  useLayoutEffect(() => {
    const parent = handle.current?.parentElement?.parentElement
    if (!hasChoices || !parent) return

    let width = 0
    let height = 0
    const sample = () => {
      width = parent.clientWidth
      height = parent.clientHeight
      if (!height || !width || !header.current || !rows.current || !handle.current) return
      setMeasurements({
        available: height,
        chrome: handle.current.offsetHeight + header.current.offsetHeight,
        rows: Math.ceil(rows.current.getBoundingClientRect().height),
      })
    }

    // Observe the split pane, not the option rows. Changing a choice must not move the divider.
    const onResize = () => {
      if (width !== parent.clientWidth || height !== parent.clientHeight) sample()
    }
    measure.current = sample
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onResize)
    observer?.observe(parent)
    window.addEventListener('resize', onResize)
    sample()
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [hasChoices, measurementKey])

  const range = measurements && measureHeight(measurements, wizardDetailsHeight)
  const actualHeight = (value: number) =>
    range ? clamp(Math.round(value), range.min, range.max) : Math.round(value)
  const target = preview ?? manual ?? range?.automatic
  const height = target === undefined ? undefined : actualHeight(target)
  const setHeight = (next: number | null) => {
    setManual(next)
    writeHeight(storageKey, next)
    if (next === null) measure.current()
  }

  return (
    <section
      aria-labelledby={headingId}
      hidden={!hasChoices}
      className={cn(
        'min-h-0 min-w-0 shrink-0 flex-col overflow-hidden bg-primary/10',
        hasChoices ? 'flex' : 'hidden',
        className,
      )}
      style={{ ...style, height: height ?? '35%' }}
      {...props}
    >
      <hr
        ref={handle}
        tabIndex={0}
        aria-label={`Resize ${title}`}
        aria-description="Double-click or press Enter to restore automatic sizing."
        title="Double-click to restore automatic sizing"
        aria-orientation="horizontal"
        aria-controls={contentId}
        aria-valuemin={range?.min}
        aria-valuemax={range?.max}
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
            setPreview(actualHeight(start.height + start.y - event.clientY))
        }}
        onPointerUp={(event) => {
          const start = drag.current
          if (start?.id !== event.pointerId) return
          const next = actualHeight(start.height + start.y - event.clientY)
          if (next !== start.height) setHeight(next)
          drag.current = null
          setPreview(undefined)
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id !== event.pointerId) return
          drag.current = null
          setPreview(undefined)
        }}
        onDoubleClick={() => setHeight(null)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            setHeight(null)
            return
          }
          if (!range || height === undefined) return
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
          const resized = actualHeight(next)
          if (resized !== height) setHeight(resized)
        }}
      />
      <div
        ref={header}
        className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-primary/25 bg-primary/5 px-3 py-0.5 sm:px-4"
      >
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
        <div ref={rows} className="flow-root min-w-0">
          {children}
        </div>
      </div>
    </section>
  )
}
