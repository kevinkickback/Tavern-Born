import { CaretDown } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  WorkspaceFilterSelect as FilterSelect,
  WorkspaceFilterBar,
} from '@/components/workspace/WorkspaceFilterBar'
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
  const count = countSpellFilters(filters)

  return (
    <WorkspaceFilterBar
      searchProps={{
        'aria-label': 'Search spells',
        placeholder: 'Search spells…',
        value: search,
        onChange: (event) => onSearchChange(event.currentTarget.value),
      }}
      filterLabel="Filter spells"
      groupLabel="Spell filters"
      count={count}
    >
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
    </WorkspaceFilterBar>
  )
}
