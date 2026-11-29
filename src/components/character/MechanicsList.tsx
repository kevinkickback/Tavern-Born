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
}: {
  title: string
  count: number
  emptyMessage: string
  children: ReactNode
}) {
  return (
    <Accordion type="single" collapsible defaultValue="entries">
      <AccordionItem value="entries" className="border-0">
        <AccordionTrigger className="rounded-md bg-surface-raised/65 px-3 py-2.5 hover:bg-surface-raised hover:no-underline data-[state=open]:rounded-b-none">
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
