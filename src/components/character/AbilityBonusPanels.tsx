import { Sparkle } from '@phosphor-icons/react'
import { type ReactNode, type Ref, useId } from 'react'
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
  formatModifier,
  hasUnresolvedRaceAbilityChoices,
  isBackgroundAbilitySelectionComplete,
  type RaceAbilityData,
} from '@/lib/calculations/abilityScores'
import {
  type getRaceAbilityDistributions,
  updateRaceAsiChoices,
} from '@/lib/calculations/originAbilityChoices'
import { cn } from '@/lib/utils'
import type { RaceAbilityDistributionIndex } from '@/types/character'
import { AbilityBonusRow, AbilityBonusSection } from './AbilityBonusSection'
import { RaceChoiceRow } from './RaceChoiceRow'

interface PanelFocus {
  sectionRef?: Ref<HTMLElement>
  highlighted?: boolean
}

function DistributionChoices<T extends number>({
  label,
  options,
  active,
  onChange,
}: {
  label: string
  options: readonly { value: T; label: string; controls: ReactNode }[]
  active: number
  onChange: (value: T) => void
}) {
  const id = useId()
  const connected = options.length === 2

  return (
    <div
      className={cn(
        'grid w-fit max-w-full min-w-0',
        connected && 'grid-cols-[auto_minmax(0,1fr)] gap-x-1.5',
      )}
      role="radiogroup"
      aria-label={label}
    >
      {connected && (
        <span
          aria-hidden
          className="col-start-1 row-start-2 -translate-y-1/2 self-start text-xs text-muted-foreground"
        >
          or
        </span>
      )}
      {options.map(({ value, label, controls }, index) => (
        <fieldset
          key={value}
          aria-label={label}
          className={cn(
            'relative grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 py-2',
            connected &&
              'col-start-2 pl-4 before:absolute before:left-0 before:w-2.5 before:border-l before:border-border-strong',
            connected &&
              (index === 0
                ? 'row-start-1 before:top-1/2 before:bottom-0 before:rounded-tl-sm before:border-t'
                : 'row-start-2 before:top-0 before:h-1/2 before:rounded-bl-sm before:border-b'),
          )}
        >
          <input
            type="radio"
            name={id}
            aria-label={label}
            value={value}
            checked={active === value}
            onChange={() => onChange(value)}
            className="size-4 shrink-0 cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:scheme-dark"
          />
          <div className="flex min-w-0 flex-wrap items-center gap-2">{controls}</div>
        </fieldset>
      ))}
    </div>
  )
}

function BonusSelect({
  label,
  amount,
  selected,
  abilities,
  taken,
  disabled,
  clearable,
  onChange,
}: {
  label: string
  amount: number
  selected: string
  abilities: AbilityName[]
  taken: Set<string>
  disabled?: boolean
  clearable?: boolean
  onChange: (ability: string) => void
}) {
  return (
    <div
      className={cn(
        'flex w-24 items-center gap-1 rounded-md border border-border bg-background/35 p-1 pl-2',
        disabled && 'opacity-65',
      )}
    >
      <span className="shrink-0 text-xs font-semibold text-muted-foreground">+{amount}</span>
      <Select
        value={selected}
        disabled={disabled}
        onValueChange={(value) => onChange(value === 'clear' ? '' : value)}
      >
        <SelectTrigger
          className="h-8 min-w-0 flex-1 gap-1 border-0 bg-transparent px-1 text-xs shadow-none focus:ring-0 *:data-[slot=select-value]:grow *:data-[slot=select-value]:justify-center"
          aria-label={label}
        >
          <SelectValue placeholder="Ability" />
        </SelectTrigger>
        <SelectContent>
          {clearable && selected && <SelectItem value="clear">Clear selection</SelectItem>}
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

export function RacialAbilityBonusPanel({
  data: { fixed, choices },
  layout,
  selections,
  distribution,
  onChoicesChange,
  onlyIndex,
  ...focus
}: PanelFocus & {
  data: RaceAbilityData
  layout?: 'inline'
  selections: string[][]
  distribution?: {
    active: RaceAbilityDistributionIndex
    options: NonNullable<ReturnType<typeof getRaceAbilityDistributions>>
    onChange: (value: RaceAbilityDistributionIndex) => void
  }
  onChoicesChange: (next: string[][]) => void
  onlyIndex?: number
}) {
  if (fixed.length === 0 && choices.length === 0) return null

  const renderChoices = (blocks: RaceAbilityData['choices'], picks: string[][], disabled = false) =>
    blocks.flatMap((block, blockIndex) =>
      onlyIndex !== undefined && onlyIndex !== blockIndex
        ? []
        : Array.from({ length: block.count }, (_, slotIndex) => {
            const taken = new Set(
              blocks.flatMap((_, groupIndex) =>
                (picks[groupIndex] ?? []).filter(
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
                selected={picks[blockIndex]?.[slotIndex] ?? ''}
                abilities={block.from}
                taken={taken}
                disabled={disabled}
                clearable
                onChange={(ability) =>
                  onChoicesChange(updateRaceAsiChoices(selections, blockIndex, slotIndex, ability))
                }
              />
            )
          }),
    )
  const renderFixed = (bonuses: RaceAbilityData['fixed']) =>
    bonuses.map((bonus) => (
      <Badge key={`${bonus.source}|${bonus.ability}|${bonus.value}`} variant="outline">
        {formatAbilityBonus(bonus.ability, bonus.value)}
      </Badge>
    ))
  const fixedLabels = (bonuses: RaceAbilityData['fixed']) =>
    bonuses.map(({ ability, value }) => formatAbilityBonus(ability, value))
  const sharedFixed = distribution?.options.every(
    (option) => fixedLabels(option.fixed).join() === fixedLabels(fixed).join(),
  )
  const labels = distribution?.options.map((option) =>
    [
      ...(sharedFixed ? [] : fixedLabels(option.fixed)),
      ...option.choices.flatMap(({ amount, count }) =>
        Array<string>(count).fill(formatModifier(amount)),
      ),
    ].join(' / '),
  )
  const choiceControls = distribution ? (
    <DistributionChoices
      label="Racial bonus distribution"
      options={distribution.options.map(({ value, fixed, choices }, index) => {
        const label = labels?.[index]
        const selected = value === distribution.active
        return {
          value,
          label:
            label && labels?.indexOf(label) === labels?.lastIndexOf(label)
              ? label
              : `Option ${value + 1}`,
          controls: (
            <>
              {!sharedFixed && renderFixed(fixed)}
              {renderChoices(choices, selected ? selections : [], !selected)}
            </>
          ),
        }
      })}
      active={distribution.active}
      onChange={distribution.onChange}
    />
  ) : (
    renderChoices(choices, selections)
  )

  if (layout === 'inline')
    return (
      <RaceChoiceRow
        label="Ability Score Improvement"
        title="Ability Score Improvement"
        complete={!hasUnresolvedRaceAbilityChoices({ fixed, choices }, selections)}
      >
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
    >
      {(!distribution || sharedFixed) && fixed.length > 0 && (
        <AbilityBonusRow label="Fixed bonuses">{renderFixed(fixed)}</AbilityBonusRow>
      )}
      {(distribution || choices.length > 0) && (
        <AbilityBonusRow label="Choose abilities" wideControls={!!distribution}>
          {choiceControls}
        </AbilityBonusRow>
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
  const hasDistributions = data.blocks.length > 1
  const renderChoices = (entry: BackgroundAbilityData['blocks'][number], index: number) => {
    const active = index === blockIndex
    const picks = active ? choices : []
    return entry.weights.map((amount, slotIndex) => (
      <BonusSelect
        // biome-ignore lint/suspicious/noArrayIndexKey: duplicate weights are distinct positional slots
        key={`${amount}|${slotIndex}`}
        label={`Background ability bonus +${amount}${entry.weights.filter((weight) => weight === amount).length > 1 ? `, choice ${slotIndex + 1}` : ''}`}
        amount={amount}
        selected={picks[slotIndex] ?? ''}
        abilities={entry.from}
        taken={new Set(picks.filter((_, index) => index !== slotIndex))}
        disabled={!active || fixedAssignment}
        onChange={(ability) =>
          onChoicesChange(
            index,
            entry.weights.map((_, index) => (index === slotIndex ? ability : (picks[index] ?? ''))),
          )
        }
      />
    ))
  }
  const choiceControls = hasDistributions ? (
    <DistributionChoices
      label="Background bonus distribution"
      options={data.blocks.map((entry, value) => ({
        value,
        label: entry.weights.map((weight) => `+${weight}`).join(' / '),
        controls: renderChoices(entry, value),
      }))}
      active={blockIndex}
      onChange={(index) => onChoicesChange(index, [])}
    />
  ) : (
    block && renderChoices(block, blockIndex)
  )
  if (layout === 'inline')
    return (
      <RaceChoiceRow
        label="Ability Score Improvement"
        title="Ability Score Improvement"
        complete={complete}
      >
        {fixedAssignment && block && !complete && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onChoicesChange(blockIndex, [...block.from])}
          >
            Apply bonuses
          </Button>
        )}
        {(hasDistributions || !fixedAssignment) && (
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
    >
      {block || hasDistributions ? (
        <AbilityBonusRow
          label={fixedAssignment && !hasDistributions ? 'Fixed bonuses' : 'Choose abilities'}
          wideControls={hasDistributions}
        >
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
