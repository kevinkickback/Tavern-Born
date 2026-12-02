import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  getSubraceDisplayName,
  isSubraceDisplayNameAmbiguous,
} from '@/lib/calculations/raceDisplay'
import {
  getEffectiveRaceSize,
  getRaceSizeOptions,
  RACE_SIZE_LABELS,
} from '@/lib/calculations/raceUtils'
import type { Race5e } from '@/types/5etools'
import type { RaceSize } from '@/types/character'
import { RaceChoiceRow } from './RaceChoiceRow'

type SubraceReference = { name: string; source?: string }

function subraceKey({ name, source }: SubraceReference) {
  return JSON.stringify([name, source ?? ''])
}

const triggerClass = 'h-8 min-w-40 max-w-full bg-background text-xs'

export function SubraceOption({
  parentName,
  options,
  selected,
  ancestry,
  pending,
  onChange,
}: {
  parentName: string
  options: readonly Race5e[]
  selected?: SubraceReference
  ancestry: boolean
  pending?: boolean
  onChange: (subrace: Race5e) => void
}) {
  const title = ancestry ? 'Draconic Ancestry' : 'Subrace'
  const selectedKey = selected ? subraceKey(selected) : ''
  const names =
    selected && !options.some((option) => subraceKey(option) === selectedKey)
      ? [...options, { name: selected.name }]
      : options
  const label = (option: SubraceReference) => {
    const name = getSubraceDisplayName(parentName, option.name)
    return option.source && isSubraceDisplayNameAmbiguous(parentName, name, names) ? (
      <>
        {name}
        {' · '}
        <span className="text-muted-foreground">{option.source}</span>
      </>
    ) : (
      name
    )
  }
  return (
    <RaceChoiceRow title={title} pending={pending} complete={!!selected && pending === false}>
      <Select
        value={selectedKey}
        onValueChange={(value) => {
          const next = options.find((option) => subraceKey(option) === value)
          if (next) onChange(next)
        }}
      >
        <SelectTrigger aria-label={title} className={triggerClass}>
          <SelectValue placeholder={ancestry ? 'Choose an ancestry' : 'Choose a subrace'}>
            {selected && label(selected)}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={subraceKey(option)} value={subraceKey(option)} className="text-xs">
              {label(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </RaceChoiceRow>
  )
}

export function RaceSizeOption({
  race,
  selected,
  onChange,
}: {
  race?: Race5e
  selected?: RaceSize
  onChange: (size: RaceSize) => void
}) {
  const options = getRaceSizeOptions(race)
  if (options.length < 2) return null
  return (
    <RaceChoiceRow title="Size">
      <Select
        value={getEffectiveRaceSize(race, selected)}
        onValueChange={(value) => {
          const next = options.find((size) => size === value)
          if (next) onChange(next)
        }}
      >
        <SelectTrigger aria-label="Racial size" className={triggerClass}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((size) => (
            <SelectItem key={size} value={size}>
              {RACE_SIZE_LABELS[size]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </RaceChoiceRow>
  )
}
