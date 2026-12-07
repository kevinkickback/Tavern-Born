import { type ComponentProps, type ReactNode, useId } from 'react'
import { cn } from '@/lib/utils'

export function AbilityBonusSection({
  title,
  icon,
  actions,
  children,
  className,
  'aria-label': accessibleLabel,
  ...props
}: Omit<ComponentProps<'section'>, 'title'> & {
  title: string
  icon: ReactNode
  actions?: ReactNode
}) {
  const headingId = useId()
  return (
    <section
      {...props}
      aria-label={accessibleLabel}
      aria-labelledby={accessibleLabel ? undefined : headingId}
      className={cn(
        '@container mt-4 border-t border-primary/35 bg-primary/10 px-3 pt-3 pb-1',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="shrink-0 text-primary" aria-hidden>
            {icon}
          </span>
          <h3 id={headingId} className="min-w-0 text-sm font-semibold">
            {title}
          </h3>
        </div>
        {actions}
      </div>
      {children && <ul className="mt-2 divide-y divide-border">{children}</ul>}
    </section>
  )
}

export function AbilityBonusRow({
  label,
  children,
  wideControls = false,
}: {
  label: string
  children: ReactNode
  wideControls?: boolean
}) {
  return (
    <li
      className={cn(
        'grid min-w-0 items-center gap-2 py-2',
        wideControls
          ? '@min-[28rem]:grid-cols-[minmax(6rem,1fr)_minmax(0,3fr)]'
          : '@min-[28rem]:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)]',
      )}
    >
      <span className="min-w-0 text-sm font-medium">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-2 @min-[28rem]:justify-end">
        {children}
      </div>
    </li>
  )
}
