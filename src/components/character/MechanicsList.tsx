import type { ReactNode } from 'react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

export function MechanicsList({
  title,
  count,
  emptyMessage,
  children,
  accent = false,
}: {
  title: string
  count: number
  emptyMessage: string
  children: ReactNode
  accent?: boolean
}) {
  return (
    <Accordion type="single" collapsible defaultValue="entries">
      <AccordionItem value="entries" className="border-0">
        <AccordionTrigger
          className={cn(
            'rounded-md px-3 py-2.5 hover:no-underline data-[state=open]:rounded-b-none',
            accent
              ? 'bg-primary/10 hover:bg-primary/15'
              : 'bg-surface-raised/65 hover:bg-surface-raised',
          )}
        >
          <span className="font-semibold">{title}</span>
          <Badge variant="outline" className="ml-auto tabular-nums">
            {count}
          </Badge>
        </AccordionTrigger>
        <AccordionContent className="border-b border-border bg-workspace-pane/55 p-0">
          {count ? (
            <ul className="divide-y divide-border">{children}</ul>
          ) : (
            <p className="px-3 py-3 text-sm text-muted-foreground">{emptyMessage}</p>
          )}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}

export function MechanicsRow({ children, className }: { children: ReactNode; className?: string }) {
  return <li className={cn('min-w-0 wrap-anywhere px-3 py-2.5 text-sm', className)}>{children}</li>
}
