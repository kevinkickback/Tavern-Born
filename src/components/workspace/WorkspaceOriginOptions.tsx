import { SlidersHorizontal } from '@phosphor-icons/react'
import { type ComponentProps, type Key, type ReactNode, useId } from 'react'
import { cn } from '@/lib/utils'

export function WorkspaceOriginOptions({
  title,
  headerAction,
  contentKey,
  emptyMessage,
  className,
  children,
  ...props
}: ComponentProps<'section'> & {
  title: string
  headerAction?: ReactNode
  contentKey?: Key
  emptyMessage?: string
}) {
  const headingId = useId()
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'flex h-[clamp(8rem,35dvh,22.5rem)] max-h-[50%] shrink-0 flex-col overflow-hidden border-t border-primary/35 bg-primary/10',
        className,
      )}
      {...props}
    >
      <div className="flex min-h-[41px] shrink-0 items-center justify-between gap-2 border-b border-primary/25 bg-primary/5 px-4 py-1">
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
        key={contentKey}
        className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [&_[data-slot=choice-row]]:border-border"
      >
        {emptyMessage ? (
          <div className="flex min-h-full items-center justify-center gap-3 py-3 text-xs text-muted-foreground">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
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
