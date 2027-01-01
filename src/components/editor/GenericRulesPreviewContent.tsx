import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const rulesPreviewProseClass = '[&_p]:my-0.5 [&_p+_p]:mt-1'

interface GenericRulesPreviewContentProps {
  title: string
  subtitle?: string
  titleProps?: HTMLAttributes<HTMLDivElement>
  action?: ReactNode
  scrollable?: boolean
  tall?: boolean
  children: ReactNode
}

export function GenericRulesPreviewContent({
  title,
  subtitle,
  titleProps,
  action,
  scrollable = true,
  tall,
  children,
}: GenericRulesPreviewContentProps) {
  return (
    <>
      <div className="border-b border-border px-3 py-2">
        <div className="flex items-start justify-between gap-2">
          <div {...titleProps} className={cn('min-w-0 flex-1', titleProps?.className)}>
            <h2 className="wrap-anywhere font-semibold text-base leading-tight">{title}</h2>
            {subtitle ? (
              <div className="mt-0.5 wrap-anywhere text-sm text-muted-foreground">{subtitle}</div>
            ) : null}
          </div>
          {action}
        </div>
      </div>
      <div
        data-rules-preview-scroll
        className={cn(
          'wrap-anywhere px-3 pb-3 pt-2 text-sm leading-relaxed [&_ul]:my-1 [&_ul]:ml-4 [&_ul]:list-disc [&_li]:my-0.5 [&_ol]:my-1 [&_ol]:ml-4 [&_ol]:list-decimal [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs [&_th]:border [&_th]:border-border [&_th]:bg-muted/20 [&_th]:px-1.5 [&_th]:py-1 [&_td]:border [&_td]:border-border [&_td]:px-1.5 [&_td]:py-1',
          scrollable &&
            (tall ? 'max-h-[min(24rem,50vh)] overflow-y-auto' : 'max-h-[220px] overflow-y-auto'),
        )}
      >
        {children}
      </div>
    </>
  )
}
