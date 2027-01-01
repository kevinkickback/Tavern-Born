import { BookOpen } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import type { RecursiveLookup } from '@/lib/renderer/recursiveTooltip'

export function CreatorEntityDetails({
  entity,
  subtitle,
  placeholder,
  children,
}: {
  entity?: { name: string; source: string; page?: import('@/types/5etools').SourcePage }
  subtitle?: string
  placeholder: ReactNode
  children: ReactNode
}) {
  const source = entity && (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-workspace-pane px-2 py-0.5 text-xs text-muted-foreground">
      <BookOpen className="size-3.5" aria-hidden="true" />
      <span className="font-mono">{entity.source}</span>
      {entity.page !== undefined && <span>{formatSourcePage(entity.page)}</span>}
    </span>
  )
  return (
    <div className="@container flex min-w-0 flex-1 flex-col rounded-lg border border-border bg-workspace-canvas p-3 sm:px-4 md:min-h-min md:overflow-hidden">
      {entity ? (
        <>
          <div className="mb-3 flex shrink-0 items-start gap-x-3 border-b border-border pb-2">
            <h3 className="min-w-0 flex-1 text-xl font-semibold tracking-tight wrap-anywhere">
              {entity.name}
              {subtitle && <span className="text-primary"> ({subtitle})</span>}
            </h3>
            {source}
          </div>
          {children}
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center text-center text-sm text-muted-foreground">
          {placeholder}
        </div>
      )}
    </div>
  )
}

export function DetailSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 px-2.5 py-1.5 text-center wrap-anywhere">
      <h3 className="text-xs text-muted-foreground">{label}</h3>
      <div className="mt-0.5 text-sm font-medium">{children}</div>
    </div>
  )
}

export function DetailFeatures({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5 border-t border-border/70 pt-2">
      <h4 className="text-xs font-semibold text-muted-foreground">{label}</h4>
      <div className="flex flex-wrap items-start gap-1.5">{children}</div>
    </section>
  )
}

export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-3 gap-y-0.5 border-b border-border/70 py-1.5 last:border-0 @min-[19rem]:grid-cols-[minmax(7rem,1fr)_2fr]">
      <h3 className="text-xs font-semibold">{label}</h3>
      {children}
    </div>
  )
}

export function DetailHtmlSection({
  label,
  html,
  recursiveLookup,
}: {
  label: string
  html: string | null
  recursiveLookup?: RecursiveLookup
}) {
  return (
    <DetailSection label={label}>
      {html ? (
        <GameContent
          entry={html}
          recursiveLookup={recursiveLookup}
          className="text-sm [&_a]:text-primary [&_a]:no-underline"
        />
      ) : (
        <p className="text-sm text-muted-foreground">—</p>
      )}
    </DetailSection>
  )
}
