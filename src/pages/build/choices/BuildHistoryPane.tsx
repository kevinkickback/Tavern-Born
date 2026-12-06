import {
  ArrowUpRight,
  Books,
  CheckSquare,
  ClockCounterClockwise,
  Heartbeat,
  type Icon,
  MagicWand,
  Package,
  TrendUp,
} from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { WorkspacePaneHeader } from '@/components/workspace'
import { cn } from '@/lib/utils'
import { useCharacterStore } from '@/store/characterStore'
import { groupBuildHistory, historyCategories, historyEditors } from './buildHistory'

const icons: Record<(typeof historyCategories)[number][0], Icon> = {
  progression: TrendUp,
  choices: CheckSquare,
  spells: MagicWand,
  equipment: Package,
  play: Heartbeat,
  catalog: Books,
}
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function BuildHistoryPane({ characterId }: { characterId: string }) {
  // The library row advances after storage acknowledges the save, independently of the draft.
  const history = useCharacterStore(
    (state) => state.characters.find(({ id }) => id === characterId)?.history,
  )
  const operations = useMemo(() => groupBuildHistory(history?.entries ?? []), [history])
  const [filter, setFilter] = useState('all')
  const [expanded, setExpanded] = useState('')
  const visible = operations.filter(
    ({ changes }) => filter === 'all' || changes.some(({ category }) => category === filter),
  )

  return (
    <section aria-label="Build history" className="flex min-h-0 flex-1 flex-col">
      <WorkspacePaneHeader
        title="History"
        icon={<ClockCounterClockwise className="size-4 text-primary" aria-hidden />}
        className="h-auto min-h-[var(--workspace-pane-header-height)] flex-wrap gap-2 py-1.5 @min-[840px]:pr-20"
      >
        {operations.length > 0 && (
          <Select
            value={filter}
            onValueChange={(value) => {
              setFilter(value)
              setExpanded('')
            }}
          >
            <SelectTrigger
              aria-label="Filter history"
              size="sm"
              className="ml-auto max-w-full bg-background"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All activity</SelectItem>
              {historyCategories.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </WorkspacePaneHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {visible.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-muted-foreground">
            {operations.length === 0 ? 'No saved history yet.' : 'No history matches this filter.'}
          </p>
        ) : (
          <Accordion
            type="single"
            collapsible
            value={expanded}
            onValueChange={setExpanded}
            className="space-y-2"
          >
            {visible.map(({ id, changes, lead, at }) => {
              const Mark = icons[lead.category]
              const catalog = lead.category === 'catalog'
              const editors = [
                ...new Set(changes.flatMap(({ editor }) => (editor ? [editor] : []))),
              ]
              return (
                <AccordionItem
                  key={id}
                  value={id}
                  className="rounded-lg border border-border bg-surface-raised/35 last:border-b data-[state=open]:border-primary/35"
                >
                  <AccordionTrigger className="min-w-0 items-center gap-2.5 px-3 py-2.5 data-[state=open]:bg-primary/5">
                    <span
                      className={cn(
                        'flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary',
                        catalog && 'bg-info/12 text-info-foreground',
                      )}
                    >
                      <Mark className="size-4" weight="duotone" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      <span className="block text-sm font-semibold">{lead.title}</span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {catalog ? 'Catalog update' : lead.ownerLabel}
                        {changes.length > 1 && ` · ${changes.length} changes`}
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent>
                    {expanded === id && (
                      <div className="space-y-3 border-t border-border px-3 pt-3">
                        <ol aria-label="Recorded changes" className="divide-y divide-border">
                          {changes.map((entry) => (
                            <li key={entry.id} className="py-2 first:pt-0 last:pb-0">
                              {entry.kind === 'class-progression' || entry.id !== lead.id ? (
                                <p className="wrap-anywhere font-medium">
                                  {entry.kind === 'class-progression'
                                    ? 'Class progression'
                                    : entry.title}
                                </p>
                              ) : null}
                              {entry.ownerLabel !== lead.ownerLabel && (
                                <p className="wrap-anywhere text-xs text-muted-foreground">
                                  {entry.ownerLabel}
                                </p>
                              )}
                              <dl className="mt-1 grid grid-cols-2 gap-2 text-xs">
                                <div className="min-w-0">
                                  <dt className="text-muted-foreground">Before</dt>
                                  <dd className="mt-0.5 wrap-anywhere">{entry.before}</dd>
                                </div>
                                <div className="min-w-0 border-l border-primary/35 pl-2">
                                  <dt className="text-muted-foreground">After</dt>
                                  <dd className="mt-0.5 wrap-anywhere">{entry.after}</dd>
                                </div>
                              </dl>
                            </li>
                          ))}
                        </ol>
                        {editors.length > 0 && (
                          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                            {editors.map((editor) => {
                              const { path, label } = historyEditors[editor]
                              return (
                                <Link
                                  key={editor}
                                  to={path}
                                  className="inline-flex min-h-6 items-center gap-1 rounded text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                                >
                                  Open {label}
                                  <ArrowUpRight className="size-3" aria-hidden />
                                </Link>
                              )
                            })}
                          </div>
                        )}
                        <time dateTime={at} className="block text-xs text-muted-foreground">
                          {timeFormat.format(new Date(at))}
                        </time>
                      </div>
                    )}
                  </AccordionContent>
                </AccordionItem>
              )
            })}
          </Accordion>
        )}
      </div>
    </section>
  )
}
