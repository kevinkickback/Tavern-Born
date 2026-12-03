import { ArrowLeft, Sidebar } from '@phosphor-icons/react'
import { type CSSProperties, type ReactNode, useState } from 'react'
import { cn } from '@/lib/utils'

export type CompactPane = 'left' | 'right'

interface SplitPaneProps {
  /** Inner content of the left pane. */
  left: ReactNode
  /** Inner content of the right pane (outer sizing div already stripped). */
  right: ReactNode
  /** Optional fixed width of the left/master pane when both panes are visible. */
  leftWidth?: string
  /** Optional fixed CSS width for a right-side inspector, mirroring leftWidth. */
  rightFixedWidth?: string
  leftCollapsed: boolean
  rightCollapsed: boolean
  onLeftCollapsedChange: (collapsed: boolean) => void
  onRightCollapsedChange: (collapsed: boolean) => void
  /** Active pane below the shared compact breakpoint. Uncontrolled when omitted. */
  compactPane?: CompactPane
  /** Called when the compact pane switcher changes panes. */
  onCompactPaneChange?: (pane: CompactPane) => void
  compactLeftLabel?: string
  compactRightLabel?: string
  leftCollapseLabel?: string
  rightCollapseLabel?: string
  className?: string
  leftClassName?: string
  rightClassName?: string
}

function paneClass(active: boolean, collapsed: boolean, fixed: boolean) {
  return cn(
    'min-h-0 min-w-0 flex-1 flex-col overflow-hidden @min-[840px]:flex @min-[840px]:motion-safe:duration-300 @min-[840px]:motion-safe:ease-in-out',
    active ? 'flex' : 'hidden',
    // On open, make the pane visible in time for callers to focus its content.
    collapsed
      ? '@min-[840px]:motion-safe:transition-[flex-grow,flex-basis,opacity,visibility]'
      : '@min-[840px]:motion-safe:transition-[flex-grow,flex-basis,opacity]',
    collapsed
      ? '@min-[840px]:invisible @min-[840px]:pointer-events-none @min-[840px]:grow-0 @min-[840px]:basis-[0px] @min-[840px]:opacity-0 @min-[840px]:[interactivity:inert]'
      : fixed
        ? '@min-[840px]:grow-0 @min-[840px]:basis-[var(--split-pane-basis)]'
        : '@min-[840px]:grow @min-[840px]:basis-[0px]',
  )
}

/**
 * Split-pane layout for editor workspaces.
 *
 * Desktop panes keep a flex item throughout the transition. A fixed pane uses a basis,
 * and a flexible pane grows into the remaining space.
 *
 * Collapse state is controlled by the caller. Compact-pane state can be
 * controlled with `compactPane` or starts on the left.
 */
export function SplitPane({
  left,
  right,
  leftWidth,
  rightFixedWidth,
  leftCollapsed,
  rightCollapsed,
  onLeftCollapsedChange,
  onRightCollapsedChange,
  compactPane,
  onCompactPaneChange,
  compactLeftLabel = 'List',
  compactRightLabel = 'Details',
  leftCollapseLabel = 'list',
  rightCollapseLabel = 'details',
  className,
  leftClassName,
  rightClassName,
}: SplitPaneProps) {
  const [internalCompactPane, setInternalCompactPane] = useState<CompactPane>('left')
  const activeCompactPane = compactPane ?? internalCompactPane
  const setActiveCompactPane = (pane: CompactPane) => {
    if (compactPane === undefined) setInternalCompactPane(pane)
    onCompactPaneChange?.(pane)
  }

  const fixedLeftWidth = rightCollapsed ? undefined : leftWidth
  const fixedRightWidth = leftWidth || leftCollapsed ? undefined : rightFixedWidth

  return (
    <div
      data-slot="split-pane"
      className={cn('@container relative flex min-h-0 flex-1 flex-col overflow-hidden', className)}
    >
      <div
        data-slot="split-pane-compact-controls"
        className="flex h-10 shrink-0 items-center border-b border-border bg-surface-raised/45 p-1 @min-[840px]:hidden"
        role="tablist"
        aria-label="Workspace pane"
      >
        {(
          [
            { value: 'left', label: compactLeftLabel },
            { value: 'right', label: compactRightLabel },
          ] as const
        ).map(({ value, label }) => {
          const active = activeCompactPane === value
          return (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveCompactPane(value)}
              className={cn(
                'flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center rounded px-3 text-xs font-semibold transition-colors',
                active
                  ? 'bg-surface-selected text-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              )}
            >
              {value === 'left' && activeCompactPane === 'right' && (
                <ArrowLeft className="mr-1.5 size-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{label}</span>
            </button>
          )
        })}
      </div>

      <div
        className={cn(
          'relative flex min-h-0 flex-1 flex-col overflow-hidden @min-[840px]:flex-row @min-[840px]:motion-safe:transition-[column-gap] @min-[840px]:motion-safe:duration-300 @min-[840px]:motion-safe:ease-in-out',
          leftCollapsed || rightCollapsed ? 'gap-0' : '@min-[840px]:gap-3',
        )}
      >
        <div
          data-slot="split-pane-collapse-controls"
          className="absolute top-2 right-2 z-10 hidden gap-1 @min-[840px]:flex"
        >
          {/* Left-pane toggle */}
          <button
            type="button"
            onClick={() => onLeftCollapsedChange(!leftCollapsed)}
            disabled={rightCollapsed}
            title={`${leftCollapsed ? 'Expand' : 'Collapse'} ${leftCollapseLabel} panel`}
            className="flex size-7 cursor-pointer items-center justify-center rounded-md border border-border-strong bg-surface-raised text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Sidebar className="h-3.5 w-3.5" weight={leftCollapsed ? 'regular' : 'fill'} />
          </button>
          {/* Right-pane toggle */}
          <button
            type="button"
            onClick={() => onRightCollapsedChange(!rightCollapsed)}
            disabled={leftCollapsed}
            title={`${rightCollapsed ? 'Expand' : 'Collapse'} ${rightCollapseLabel} panel`}
            className="flex size-7 cursor-pointer items-center justify-center rounded-md border border-border-strong bg-surface-raised text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Sidebar
              className="h-3.5 w-3.5"
              weight={rightCollapsed ? 'regular' : 'fill'}
              style={{ transform: 'scaleX(-1)' }}
            />
          </button>
        </div>

        <div
          data-slot="split-pane-left"
          className={paneClass(activeCompactPane === 'left', leftCollapsed, !!fixedLeftWidth)}
          style={{ '--split-pane-basis': fixedLeftWidth } as CSSProperties}
        >
          <div
            className={cn(
              'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-workspace-pane',
              leftClassName,
            )}
          >
            {left}
          </div>
        </div>
        <div
          data-slot="split-pane-right"
          className={paneClass(activeCompactPane === 'right', rightCollapsed, !!fixedRightWidth)}
          style={{ '--split-pane-basis': fixedRightWidth } as CSSProperties}
        >
          <div
            className={cn(
              'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-workspace-detail',
              rightClassName,
            )}
          >
            {right}
          </div>
        </div>
      </div>
    </div>
  )
}
