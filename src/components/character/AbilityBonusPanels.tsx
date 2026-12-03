import { Sparkle } from '@phosphor-icons/react'
import type { Ref } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatAbilityBonus } from '@/lib/calculations/abilityScoreDisplay'
import {
  ABILITY_ABBREVIATIONS,
  type AbilityName,
  type BackgroundAbilityData,
  hasUnresolvedRaceAbilityChoices,
  isBackgroundAbilitySelectionComplete,
  type RaceAbilityData,
  type RaceLineageAsiBlockIndex,
} from '@/lib/calculations/abilityScores'
import { updateRaceAsiChoices } from '@/lib/calculations/originAbilityChoices'
import { cn } from '@/lib/utils'
import { AbilityBonusRow, AbilityBonusSection } from './AbilityBonusSection'
import { RaceChoiceRow } from './RaceChoiceRow'

interface PanelFocus {
  sectionRef?: Ref<HTMLElement>
  highlighted?: boolean
}

function DistributionPicker<T extends number>({
  label,
  options,
  active,
  onChange,
}: {
  label: string
  options: readonly { value: T; label: string }[]
  active: number
  onChange: (value: T) => void
}) {
  return (
    <fieldset
      className="inline-flex w-fit flex-wrap gap-1 rounded-md border border-border bg-background/45 p-1"
      aria-label={label}
    >
      {options.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={active === value}
          onClick={() => {
            if (active !== value) onChange(value)
          }}
          className={cn(
            'flex h-8 items-center rounded px-3 text-xs font-semibold transition-colors',
            active === value
              ? 'bg-secondary text-foreground'
              : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
          )}
        >
          {label}
        </button>
      ))}
    </fieldset>
  )
}

function BonusSelect({
  label,
  amount,
  selected,
  abilities,
  taken,
  disabled,
  onChange,
}: {
  label: string
  amount: number
  selected: string
  abilities: AbilityName[]
  taken: Set<string>
  disabled?: boolean
  onChange: (ability: string) => void
}) {
  return (
    <div className="flex w-24 items-center gap-1 rounded-md border border-border bg-background/35 p-1 pl-2">
      <span className="shrink-0 text-xs font-semibold text-muted-foreground">+{amount}</span>
      <Select value={selected} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger
          className="h-8 min-w-0 flex-1 gap-1 border-0 bg-transparent px-1 text-xs shadow-none focus:ring-0"
          aria-label={label}
        >
          <SelectValue placeholder="Ability" />
        </SelectTrigger>
        <SelectContent>
          {abilities.map((ability) => (
            <SelectItem
              key={ability}
              value={ability}
              disabled={taken.has(ability)}
              className="text-xs"
            >
              {ABILITY_ABBREVIATIONS[ability]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

const RACIAL_DISTRIBUTIONS = [
  { value: 0, label: '+2 / +1' },
  { value: 1, label: '+1 / +1 / +1' },
] as const

export function RacialAbilityBonusPanel({
  data: { fixed, choices },
  layout,
  selections,
  distribution,
  onDistributionChange,
  onChoicesChange,
  onlyIndex,
  ...focus
}: PanelFocus & {
  data: RaceAbilityData
  layout?: 'inline'
  selections: string[][]
  distribution: RaceLineageAsiBlockIndex
  onDistributionChange?: (value: RaceLineageAsiBlockIndex) => void
  onChoicesChange: (next: string[][]) => void
  onlyIndex?: number
}) {
  if (fixed.length === 0 && choices.length === 0) return null

  const distributionPicker = onDistributionChange && (
    <DistributionPicker
      label="Racial bonus distribution"
      options={RACIAL_DISTRIBUTIONS}
      active={distribution}
      onChange={onDistributionChange}
    />
  )
  const choiceControls = choices.flatMap((block, blockIndex) =>
    onlyIndex !== undefined && onlyIndex !== blockIndex
      ? []
      : Array.from({ length: block.count }, (_, slotIndex) => {
          const taken = new Set(
            choices.flatMap((_, groupIndex) =>
              (selections[groupIndex] ?? []).filter(
                (_, index) => groupIndex !== blockIndex || index !== slotIndex,
              ),
            ),
          )
          return (
            <BonusSelect
              // biome-ignore lint/suspicious/noArrayIndexKey: ability choice slots are stored by block and slot position
              key={`${blockIndex}|${slotIndex}|${block.amount}|${block.from.join(',')}`}
              label={`Racial ability bonus +${block.amount}, group ${blockIndex + 1}, choice ${slotIndex + 1}`}
              amount={block.amount}
              selected={selections[blockIndex]?.[slotIndex] ?? ''}
              abilities={block.from}
              taken={taken}
              onChange={(ability) =>
                onChoicesChange(updateRaceAsiChoices(selections, blockIndex, slotIndex, ability))
              }
            />
          )
        }),
  )

  if (layout === 'inline')
    return (
      <RaceChoiceRow
        label="Ability Score Improvement"
        title="Ability Score Improvement"
        complete={!hasUnresolvedRaceAbilityChoices({ fixed, choices }, selections)}
      >
        {distributionPicker}
        <div className="flex min-w-0 flex-wrap items-center gap-2 @lg:justify-end">
          {choiceControls}
        </div>
      </RaceChoiceRow>
    )

  return (
    <AbilityBonusSection
      title="Racial bonuses"
      icon={<Sparkle className="size-4" />}
      data-testid="race-ability-choices"
      ref={focus.sectionRef}
      className={focus.highlighted ? 'animate-route-focus' : undefined}
      actions={distributionPicker}
    >
      {fixed.length > 0 && (
        <AbilityBonusRow label="Fixed bonuses">
          {fixed.map((bonus) => (
            <Badge key={`${bonus.source}|${bonus.ability}|${bonus.value}`} variant="outline">
              {formatAbilityBonus(bonus.ability, bonus.value)}
            </Badge>
          ))}
        </AbilityBonusRow>
      )}
      {choiceControls.length > 0 && (
        <AbilityBonusRow label="Choose abilities">{choiceControls}</AbilityBonusRow>
      )}
    </AbilityBonusSection>
  )
}

export function BackgroundAbilityBonusPanel({
  data,
  layout,
  block,
  blockIndex,
  choices,
  fixedAssignment,
  onChoicesChange,
  ...focus
}: PanelFocus & {
  data: BackgroundAbilityData
  layout?: 'inline'
  block?: BackgroundAbilityData['blocks'][number]
  blockIndex: number
  choices: string[]
  fixedAssignment?: boolean
  onChoicesChange: (index: number, choices: string[]) => void
}) {
  if (data.blocks.length === 0) return null

  const complete = isBackgroundAbilitySelectionComplete(data, blockIndex, choices)
  const distributionPicker = data.blocks.length > 1 && (
    <DistributionPicker
      label="Background bonus distribution"
      options={data.blocks.map((entry, value) => ({
        value,
        label: entry.weights.map((weight) => `+${weight}`).join(' / '),
      }))}
      active={blockIndex}
      onChange={(index) => onChoicesChange(index, [])}
    />
  )
  const choiceControls = block?.weights.map((amount, slotIndex) => (
    <BonusSelect
      // biome-ignore lint/suspicious/noArrayIndexKey: duplicate weights are distinct positional slots
      key={`${amount}|${slotIndex}`}
      label={`Background ability bonus +${amount}${block.weights.filter((weight) => weight === amount).length > 1 ? `, choice ${slotIndex + 1}` : ''}`}
      amount={amount}
      selected={choices[slotIndex] ?? ''}
      abilities={block.from}
      taken={new Set(choices.filter((_, index) => index !== slotIndex))}
      disabled={fixedAssignment}
      onChange={(ability) =>
        onChoicesChange(
          blockIndex,
          block.weights.map((_, index) => (index === slotIndex ? ability : (choices[index] ?? ''))),
        )
      }
    />
  ))
  if (layout === 'inline')
    return (
      <RaceChoiceRow
        label="Ability Score Improvement"
        title="Ability Score Improvement"
        complete={complete}
      >
        {distributionPicker}
        {fixedAssignment && block && !complete && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onChoicesChange(blockIndex, [...block.from])}
          >
            Apply bonuses
          </Button>
        )}
        {!fixedAssignment && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 @lg:justify-end">
            {choiceControls}
          </div>
        )}
      </RaceChoiceRow>
    )

  return (
    <AbilityBonusSection
      title="Ability Score Improvements"
      aria-label="Background ability score improvements"
      icon={<Sparkle className="size-4" />}
      data-testid="background-ability-choices"
      ref={focus.sectionRef}
      className={focus.highlighted ? 'animate-route-focus' : undefined}
      actions={distributionPicker}
    >
      {block ? (
        <AbilityBonusRow label={fixedAssignment ? 'Fixed bonuses' : 'Choose abilities'}>
          {choiceControls}
        </AbilityBonusRow>
      ) : (
        <li className="py-2 text-xs text-muted-foreground">
          These bonuses are no longer available with the current source data.
        </li>
      )}
    </AbilityBonusSection>
  )
}
