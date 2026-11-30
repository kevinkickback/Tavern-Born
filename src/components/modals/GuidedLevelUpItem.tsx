import type { ReactNode } from 'react'
import { CreatorChoiceComplete } from '@/components/character/RaceChoiceRow'
import { cn } from '@/lib/utils'

export const guidedLevelSurface = 'rounded-lg border border-border bg-workspace-pane'
export const guidedLevelRow =
  'flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5'

export function GuidedLevelUpItem({
  title,
  detail,
  icon,
  complete,
  pending,
  warning,
  summary,
  children,
}: {
  title: string
  detail?: ReactNode
  icon?: ReactNode
  complete?: boolean
  pending?: boolean
  warning?: boolean
  summary?: ReactNode
  children?: ReactNode
}) {
  return (
    <section
      data-guided-level-item=""
      className={cn(guidedLevelSurface, warning && 'border-warning/35 bg-warning/5')}
    >
      <div className={guidedLevelRow}>
        <div className="flex min-w-36 max-w-full flex-1 items-start gap-2">
          {icon && <span className="mt-0.5 shrink-0 text-primary">{icon}</span>}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="text-sm font-semibold wrap-anywhere">{title}</h3>
              {complete && !pending && <CreatorChoiceComplete />}
            </div>
            {detail && (
              <p className="mt-0.5 text-xs text-muted-foreground wrap-anywhere">{detail}</p>
            )}
          </div>
        </div>
        {children && <div className="flex max-w-full flex-wrap items-center gap-2">{children}</div>}
      </div>
      {summary && <div className="min-w-0 border-t border-border px-3 py-2 text-sm">{summary}</div>}
    </section>
  )
}
