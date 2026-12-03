import { CaretDown, FunnelSimple } from '@phosphor-icons/react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { WorkspacePaneSearch } from '@/components/workspace'
import { SPELL_SCHOOL_NAMES } from '@/lib/calculations/spellUtils'
import { cn } from '@/lib/utils'
import {
  ALL_SPELL_FILTERS,
  countSpellFilters,
  type PreparationFilter,
  type SpellFilterComponent,
  type SpellFilters,
  type SpellFilterTag,
} from '../spellFilters'

const preparationOptions = [
  ['all', 'All preparation states'],
  ['prepared', 'Prepared'],
  ['unprepared', 'Unprepared'],
] as const satisfies readonly (readonly [PreparationFilter, string])[]

const levelOptions = [
  ['all', 'All levels'],
  ...Array.from(
    { length: 10 },
    (_, level) => [String(level), level === 0 ? 'Cantrips' : `Level ${level}`] as const,
  ),
] as const

const schoolOptions = [
  ['all', 'All schools'],
  ...Object.entries(SPELL_SCHOOL_NAMES).sort((a, b) => a[1].localeCompare(b[1])),
] as const

const tagOptions = [
  ['ritual', 'Ritual'],
  ['concentration', 'Concentration'],
] as const satisfies readonly (readonly [SpellFilterTag, string])[]

const componentOptions = [
  ['v', 'Verbal (V)', 'V'],
  ['s', 'Somatic (S)', 'S'],
  ['m', 'Material (M)', 'M'],
] as const satisfies readonly (readonly [SpellFilterComponent, string, string])[]

const activeClass = 'border-primary/60 bg-primary/10 text-primary'

function FilterSelect<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} size="sm" className={cn(value !== 'all' && activeClass)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([key, display]) => (
          <SelectItem key={key} value={key}>
            {display}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function MultiFilter<T extends string>({
  label,
  options,
  selected,
  onChange,
}: {
  label: string
  options: readonly (readonly [T, string, string?])[]
  selected: readonly T[]
  onChange: (values: readonly T[]) => void
}) {
  const summary = options
    .filter(([value]) => selected.includes(value))
    .map(([, name, short]) => short ?? name)
    .join(', ')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" className={cn(summary && activeClass)}>
          {summary ? `${label}: ${summary}` : label}
          <CaretDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {options.map(([value, name]) => (
          <DropdownMenuCheckboxItem
            key={value}
            checked={selected.includes(value)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) =>
              onChange(checked ? [...selected, value] : selected.filter((entry) => entry !== value))
            }
          >
            {name}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function SpellFilterBar({
  search,
  onSearchChange,
  filters,
  onFiltersChange,
}: {
  search: string
  onSearchChange: (value: string) => void
  filters: SpellFilters
  onFiltersChange: (value: SpellFilters) => void
}) {
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filtersId = useId()
  const appliedId = useId()
  const count = countSpellFilters(filters)

  return (
    <>
      <div className="mx-auto flex w-full max-w-7xl items-center gap-2 px-3 pb-2.5">
        <WorkspacePaneSearch
          aria-label="Search spells"
          placeholder="Search spells…"
          value={search}
          onChange={(event) => onSearchChange(event.currentTarget.value)}
          containerClassName="min-w-0 flex-1 border-0 bg-transparent p-0"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          title="Filter spells"
          aria-label="Filter spells"
          aria-expanded={filtersOpen}
          aria-controls={filtersId}
          aria-describedby={count ? appliedId : undefined}
          onClick={() => setFiltersOpen((open) => !open)}
          className={cn(
            'relative size-[var(--control-height-sm)]',
            (filtersOpen || count > 0) && activeClass,
          )}
        >
          <FunnelSimple aria-hidden />
          {count > 0 && (
            <span
              aria-hidden
              className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full border border-surface-raised bg-primary text-[9px] leading-none text-primary-foreground"
            >
              {count}
            </span>
          )}
        </Button>
        {count > 0 && (
          <span id={appliedId} className="sr-only">
            {count} active {count === 1 ? 'filter' : 'filters'}
          </span>
        )}
      </div>
      <div id={filtersId} hidden={!filtersOpen} className="mx-auto w-full max-w-7xl px-3 pb-2.5">
        <fieldset aria-label="Spell filters" className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={count === 0}
            className={cn(count === 0 && activeClass)}
            onClick={() => onFiltersChange(ALL_SPELL_FILTERS)}
          >
            All
          </Button>
          <FilterSelect
            label="Preparation"
            options={preparationOptions}
            value={filters.preparation}
            onChange={(preparation) => onFiltersChange({ ...filters, preparation })}
          />
          <FilterSelect
            label="Level"
            options={levelOptions}
            value={filters.level}
            onChange={(level) => onFiltersChange({ ...filters, level })}
          />
          <FilterSelect
            label="School"
            options={schoolOptions}
            value={filters.school}
            onChange={(school) => onFiltersChange({ ...filters, school })}
          />
          <MultiFilter
            label="Tags"
            options={tagOptions}
            selected={filters.tags}
            onChange={(tags) => onFiltersChange({ ...filters, tags })}
          />
          <MultiFilter
            label="Components"
            options={componentOptions}
            selected={filters.components}
            onChange={(components) => onFiltersChange({ ...filters, components })}
          />
        </fieldset>
      </div>
    </>
  )
}
