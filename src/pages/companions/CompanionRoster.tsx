import { ListBullets, MagnifyingGlass, PawPrint, SquaresFour } from '@phosphor-icons/react'
import { type Ref, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { getCharacterCompanionRoster } from '@/lib/character/companionDetails'
import { cn } from '@/lib/utils'
import { AddCompanionModal } from './CustomCompanionForms'

type Companion = ReturnType<typeof getCharacterCompanionRoster>['managed'][number]
type RosterView = 'cards' | 'list'

const sortOptions = [
  ['name-asc', 'Name (A–Z)'],
  ['name-desc', 'Name (Z–A)'],
  ['type', 'Companion type'],
] as const

function companionType(companion: Companion) {
  return companion.kind === 'manual' ? companion.manualCompanionType : companion.label
}

export function CompanionRoster({
  characterId,
  companions,
  selectedId,
  addButton,
  onSelect,
  onCreated,
}: {
  characterId: string
  companions: readonly Companion[]
  selectedId?: string
  addButton: Ref<HTMLButtonElement>
  onSelect: (id: string, trigger: HTMLButtonElement) => void
  onCreated: (id: string) => void
}) {
  const [view, setView] = useState<RosterView>('cards')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<string>('name-asc')
  const search = query.trim().toLowerCase()
  const results = companions
    .filter((companion) =>
      [companion.name, companion.baseName, companion.source, companionType(companion)].some(
        (value) => value?.toLowerCase().includes(search),
      ),
    )
    .sort((left, right) => {
      const byName = left.name.localeCompare(right.name)
      if (sort === 'type') return companionType(left).localeCompare(companionType(right)) || byName
      return sort === 'name-desc' ? -byName : byName
    })

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <AddCompanionModal characterId={characterId} triggerRef={addButton} onCreated={onCreated} />
        <div className="ml-auto inline-flex gap-0.5 rounded-md border border-border bg-muted/30 p-0.5">
          <Button
            type="button"
            variant={view === 'cards' ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={view === 'cards'}
            onClick={() => setView('cards')}
          >
            <SquaresFour aria-hidden /> Cards
          </Button>
          <Button
            type="button"
            variant={view === 'list' ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={view === 'list'}
            onClick={() => setView('list')}
          >
            <ListBullets aria-hidden /> List
          </Button>
        </div>
      </div>
      {companions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-44 flex-1">
            <MagnifyingGlass
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label="Search companions"
              placeholder="Search companions"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-9"
            />
          </div>
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger aria-label="Sort companions">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sortOptions.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {results.length ? (
        <ul
          aria-label="Companion roster"
          className={cn('grid gap-2', view === 'cards' && 'companion-roster-grid')}
        >
          {results.map((companion) => {
            const selected = companion.id === selectedId
            const type = companionType(companion)
            const subtitle = [
              type,
              companion.kind === 'manual' ? 'Manual' : companion.source,
              !companion.creature && 'Source unavailable',
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <li key={companion.id} className="min-w-0">
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={selected}
                  className={cn(
                    'h-auto w-full justify-start gap-3 whitespace-normal p-3 text-left',
                    view === 'cards' && 'companion-roster-card',
                    selected && 'border-primary bg-primary/10',
                  )}
                  onClick={(event) => onSelect(companion.id, event.currentTarget)}
                >
                  <PawPrint aria-hidden className="shrink-0 text-primary" />
                  <span className="min-w-0 space-y-1">
                    <span className="block wrap-anywhere font-display font-semibold">
                      {companion.name}
                    </span>
                    <span className="block wrap-anywhere text-xs text-muted-foreground">
                      {subtitle}
                    </span>
                  </span>
                </Button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {companions.length ? 'No companions match your search.' : 'No companions yet.'}
        </p>
      )}
    </div>
  )
}
