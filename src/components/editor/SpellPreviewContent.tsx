import { Fragment, type HTMLAttributes, type ReactNode } from 'react'
import { RenderedHtml } from '@/components/editor/RenderedHtml'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import {
  formatCastingTime,
  formatComponents,
  formatDuration,
  formatRange,
  formatSpellLevel,
  formatSpellSchool,
} from '@/lib/calculations/spellUtils'
import { getEntryWithHoverTitles } from '@/lib/renderer/recursiveTooltip'
import { cn } from '@/lib/utils'
import type { Spell5e } from '@/types/5etools'

export type PreviewSpell = Pick<
  Spell5e,
  | 'name'
  | 'source'
  | 'page'
  | 'level'
  | 'school'
  | 'subschools'
  | 'components'
  | 'entries'
  | 'entriesHigherLevel'
> &
  Partial<Pick<Spell5e, 'time' | 'range' | 'duration'>>

interface SpellPreviewContentProps {
  spell: PreviewSpell
  sourceContext?: string
  titleProps?: HTMLAttributes<HTMLDivElement>
  action?: ReactNode
  scrollable?: boolean
  renderEntry?: (entry: unknown, className: string) => ReactNode
}

const entryClassName =
  '[&_p]:my-0.5 [&_p+_p]:mt-1 [&_ul]:my-1 [&_ul]:ml-4 [&_ul]:list-disc [&_li]:my-0.5 [&_ol]:my-1 [&_ol]:ml-4 [&_ol]:list-decimal [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs [&_th]:border [&_th]:border-border [&_th]:bg-muted/20 [&_th]:px-1.5 [&_th]:py-1 [&_td]:border [&_td]:border-border [&_td]:px-1.5 [&_td]:py-1'

export function SpellPreviewContent({
  spell,
  sourceContext,
  titleProps,
  action,
  scrollable = true,
  renderEntry,
}: SpellPreviewContentProps) {
  const entries = [...(spell.entries ?? []), ...(spell.entriesHigherLevel ?? [])]
  const duplicateCounts = new Map<string, number>()
  const renderedEntries = entries.map((entry) => {
    const html = getEntryWithHoverTitles(entry)
    const duplicateCount = duplicateCounts.get(html) ?? 0
    duplicateCounts.set(html, duplicateCount + 1)
    const key = `${duplicateCount}|${html}`
    return (
      <Fragment key={key}>
        {renderEntry ? (
          renderEntry(entry, entryClassName)
        ) : (
          <RenderedHtml html={html} className={entryClassName} />
        )}
      </Fragment>
    )
  })
  return (
    <>
      <div className="border-b border-border px-3 py-2">
        <div className="flex items-start justify-between gap-2">
          <div {...titleProps} className={cn('min-w-0 flex-1', titleProps?.className)}>
            <h2 className="wrap-anywhere font-semibold text-xl leading-tight">{spell.name}</h2>
            <div className="mt-0.5 text-sm text-muted-foreground">
              {formatSpellLevel(spell.level)} {formatSpellSchool(spell)}
            </div>
          </div>
          {action}
        </div>
      </div>
      <div className="px-3 py-2">
        <div className="space-y-1 rounded border border-border bg-muted/15 p-2 text-sm">
          <div className="flex items-start gap-2">
            <span className="min-w-[82px] font-semibold">Casting Time:</span>
            <span>{formatCastingTime(spell.time, { showCondition: true })}</span>
          </div>
          <div className="flex items-start gap-2">
            <span className="min-w-[82px] font-semibold">Range:</span>
            <span>{formatRange(spell.range)}</span>
          </div>
          <div className="flex items-start gap-2">
            <span className="min-w-[82px] font-semibold">Components:</span>
            <span>{formatComponents(spell.components)}</span>
          </div>
          <div className="flex items-start gap-2">
            <span className="min-w-[82px] font-semibold">Duration:</span>
            <span>{formatDuration(spell.duration)}</span>
          </div>
        </div>
      </div>
      <div
        data-rules-preview-scroll
        className={cn(
          'space-y-1.5 px-3 pb-3 text-sm leading-relaxed',
          scrollable && 'max-h-[220px] overflow-y-auto',
        )}
      >
        {renderedEntries}
      </div>
      <div className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
        <div className="flex items-start justify-between gap-3">
          <div className="text-left text-primary">
            {sourceContext ? `Source: ${sourceContext}` : ''}
          </div>
          <div className="text-right italic">
            {spell.source}
            {spell.page !== undefined ? ` ${formatSourcePage(spell.page)}` : ''}
          </div>
        </div>
      </div>
    </>
  )
}
