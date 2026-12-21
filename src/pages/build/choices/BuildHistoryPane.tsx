import {
  ArrowUpRight,
  Books,
  CaretRight,
  CheckSquare,
  ClockCounterClockwise,
  Heartbeat,
  type Icon,
  MagicWand,
  Package,
  TrendUp,
} from '@phosphor-icons/react'
import { Header, Trigger } from '@radix-ui/react-accordion'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { GameContent } from '@/components/editor/GameContent'
import { Accordion, AccordionContent, AccordionItem } from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { WorkspacePaneHeader } from '@/components/workspace'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { resolveClassProgressionRules } from '@/lib/5etools/classData'
import { cn } from '@/lib/utils'
import { useCharacterStore } from '@/store/characterStore'
import type { Class5e } from '@/types/5etools'
import { buildAccordionCaretClass, buildAccordionTriggerClass } from './buildAccordionStyles'
import {
  buildHistoryRows,
  type HistoryCategory,
  historyEditors,
  historyFilters,
} from './buildHistory'

const icons: Record<HistoryCategory, Icon> = {
  progression: TrendUp,
  choices: CheckSquare,
  spells: MagicWand,
  equipment: Package,
  play: Heartbeat,
  catalog: Books,
}
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

type CatalogMembers = NonNullable<ReturnType<typeof buildHistoryRows>[number]['members']>

function CatalogHistoryTag({
  reference: { kind, name, source, parent },
  classes,
}: {
  reference: CatalogMembers[number]['reference']
  classes: readonly Class5e[]
}) {
  const label = `${name} (${source.trim()})${parent ? ` · ${parent.name} (${parent.source.trim()})` : ''}`
  const fields = parent ? [name, parent.name, parent.source, source] : [name, source]
  const exactSubclass =
    kind !== 'subclass' ||
    (parent &&
      resolveClassProgressionRules({ ...parent, subclass: name, subclassSource: source }, classes))
  const linkable =
    kind !== 'subrace' &&
    exactSubclass &&
    fields.every((field) => field.trim() && !/[|{}<>]/.test(field))
  return (
    <Badge
      asChild
      variant="outline"
      className="max-w-full whitespace-normal wrap-anywhere text-left"
    >
      <div>
        {linkable ? (
          <GameContent
            entry={`{@${kind} ${[...fields, label].join('|')}}`.replace(/&/g, '&amp;')}
          />
        ) : (
          label
        )}
      </div>
    </Badge>
  )
}

function GroupedCatalogChanges({ members }: { members: CatalogMembers }) {
  const gameData = useFilteredGameData()
  const variedBefore = new Set(members.map(({ before }) => before)).size > 1
  const afterStates = [...new Set(members.map(({ after }) => after))]
  return (
    <>
      {afterStates.length === 1 && afterStates[0]}
      <ul className="mt-1.5 space-y-1.5" aria-label="Catalog changes">
        {members.map(({ id, reference, ownerLabel, before, after }) => {
          const detail = [
            ownerLabel !== reference.name && ownerLabel,
            afterStates.length > 1 && after,
            variedBefore && `Was ${before.toLowerCase()}`,
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <li key={id}>
              <CatalogHistoryTag reference={reference} classes={gameData?.classes ?? []} />
              {detail && <p className="mt-0.5 text-muted-foreground">{detail}</p>}
            </li>
          )
        })}
      </ul>
    </>
  )
}

export function BuildHistoryPane({ characterId }: { characterId: string }) {
  const history = useCharacterStore(
    (state) => state.characters.find(({ id }) => id === characterId)?.history,
  )
  const draft = useCharacterStore((state) =>
    state.activeCharacter?.id === characterId
      ? state.getDraftHistory(state.activeCharacter)
      : undefined,
  )
  const entries = useMemo(() => buildHistoryRows(history?.entries ?? [], draft), [history, draft])
  const [filter, setFilter] = useState('all')
  const [expanded, setExpanded] = useState('')
  const visible = entries.filter(({ category }) => filter === 'all' || category === filter)

  return (
    <section aria-label="Build history" className="flex min-h-0 flex-1 flex-col">
      <WorkspacePaneHeader
        title="History"
        icon={<ClockCounterClockwise className="size-4 text-primary" aria-hidden />}
        className="h-auto min-h-[var(--workspace-pane-header-height)] flex-wrap gap-2 py-1.5 @min-[840px]:pr-20"
      >
        {entries.length > 0 && (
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
              {historyFilters.map(([value, label]) => (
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
            {entries.length === 0 ? 'No history yet.' : 'No history matches this filter.'}
          </p>
        ) : (
          <Accordion type="single" collapsible value={expanded} onValueChange={setExpanded} asChild>
            <ol aria-label="History timeline">
              {visible.map(
                ({
                  id,
                  category,
                  title,
                  ownerLabel,
                  before,
                  after,
                  at,
                  editor,
                  unsaved,
                  members,
                }) => {
                  const Mark = icons[category]
                  const catalog = category === 'catalog'
                  const destination = editor && historyEditors[editor]
                  const grouped = members && members.length > 1 ? members : undefined
                  const open = expanded === id
                  return (
                    <AccordionItem
                      key={id}
                      value={id}
                      asChild
                      className="group relative border-0 pb-2 pl-6 last:pb-0"
                    >
                      <li>
                        <span
                          aria-hidden
                          className="pointer-events-none absolute inset-y-0 left-2 w-px bg-primary/35 group-first:top-6 group-last:bottom-auto group-last:h-6 group-only:hidden"
                        />
                        <span
                          aria-hidden
                          className={cn(
                            'pointer-events-none absolute top-6 left-2 size-2.5 -translate-1/2 rounded-full border border-primary bg-primary ring-2 ring-workspace-pane',
                            catalog && 'border-info bg-info',
                            unsaved && 'border-2 bg-workspace-pane',
                          )}
                        />
                        <div
                          className={cn(
                            'rounded-md',
                            open && 'border border-primary/35 bg-surface-raised/40',
                          )}
                        >
                          <Header>
                            <Trigger
                              data-slot="accordion-trigger"
                              className={cn(
                                buildAccordionTriggerClass,
                                'items-start gap-2 py-2',
                                open && 'border-0 bg-primary/5 hover:bg-primary/5',
                              )}
                            >
                              <span
                                className={cn(
                                  'flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary',
                                  catalog && 'bg-info/12 text-info-foreground',
                                )}
                              >
                                <Mark className="size-4" weight="duotone" aria-hidden />
                              </span>
                              <span className="min-w-0 flex-1 wrap-anywhere">
                                <span className="block text-sm font-semibold">{title}</span>
                                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-normal text-muted-foreground">
                                  <span>{catalog ? 'Catalog update' : ownerLabel}</span>
                                  {unsaved && (
                                    <span className="rounded border border-primary/30 bg-primary/10 px-1.5 leading-4 font-medium text-primary">
                                      Unsaved
                                    </span>
                                  )}
                                </span>
                              </span>
                              <CaretRight
                                aria-hidden
                                className={cn(
                                  buildAccordionCaretClass,
                                  'self-center',
                                  open && 'rotate-90 text-primary',
                                )}
                              />
                            </Trigger>
                          </Header>
                          <AccordionContent className="pb-3">
                            {open && (
                              <div className="space-y-2.5 border-t border-border px-3 pt-3">
                                <dl className="grid grid-cols-2 gap-2 text-xs">
                                  <div className="min-w-0">
                                    <dt className="text-muted-foreground">Before</dt>
                                    <dd className="mt-0.5 wrap-anywhere">
                                      {grouped
                                        ? [...new Set(grouped.map((member) => member.before))].join(
                                            ' / ',
                                          )
                                        : before}
                                    </dd>
                                  </div>
                                  <div className="min-w-0 border-l border-primary/35 pl-2">
                                    <dt className="text-muted-foreground">After</dt>
                                    <dd className="mt-0.5 wrap-anywhere">
                                      {grouped ? (
                                        <GroupedCatalogChanges members={grouped} />
                                      ) : (
                                        after
                                      )}
                                    </dd>
                                  </div>
                                </dl>
                                {destination && (
                                  <Link
                                    to={destination.path}
                                    className="inline-flex min-h-6 items-center gap-1 rounded text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                                  >
                                    Open {destination.label}
                                    <ArrowUpRight className="size-3" aria-hidden />
                                  </Link>
                                )}
                                <time dateTime={at} className="block text-xs text-muted-foreground">
                                  {timeFormat.format(new Date(at))}
                                </time>
                              </div>
                            )}
                          </AccordionContent>
                        </div>
                      </li>
                    </AccordionItem>
                  )
                },
              )}
            </ol>
          </Accordion>
        )}
      </div>
    </section>
  )
}
