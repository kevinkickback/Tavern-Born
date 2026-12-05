import { CaretRight } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function ClassOptionRulesLink({
  children,
  onClick,
  active,
}: {
  children: ReactNode
  onClick: () => void
  active?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'group inline-flex items-center gap-1 text-left hover:text-primary',
        active && 'text-primary',
      )}
    >
      {children}
      <CaretRight
        className="size-3 shrink-0 text-muted-foreground group-hover:text-primary"
        aria-hidden
      />
    </button>
  )
}
