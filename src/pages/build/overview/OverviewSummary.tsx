import {
  ABILITY_ABBREVIATIONS,
  ABILITY_NAMES,
  formatModifier,
} from '@/lib/calculations/abilityScores'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getProficiencyBonus } from '@/lib/calculations/gameRules'
import { getRaceDisplayName } from '@/lib/calculations/raceDisplay'
import { getCharacterClassEntries, getTotalCharacterLevel } from '@/lib/characterUtils'
import { resolvePortraitSrc } from '@/lib/portraitConstants'
import { cn } from '@/lib/utils'

function OverviewStat({
  label,
  value,
  accent,
}: {
  label: string
  value: string | number
  accent?: 'armor' | 'health'
}) {
  return (
    <div className="min-w-0 text-center">
      <div className="text-[0.6875rem] font-semibold uppercase leading-tight text-muted-foreground">
        {label}
      </div>
      <div
        className={cn(
          'mt-1 text-2xl font-semibold leading-tight tabular-nums',
          accent === 'armor' && 'text-primary',
          accent === 'health' && 'text-red-800 dark:text-red-400',
        )}
      >
        {value}
      </div>
    </div>
  )
}

export function OverviewSummary({
  calculation,
  effectiveAC,
  effectiveMaxHP,
  passivePerception,
}: {
  calculation: CharacterCalculationContext
  effectiveAC: number
  effectiveMaxHP: number
  passivePerception: number
}) {
  const { character } = calculation
  const level = getTotalCharacterLevel(character)
  const classes = getCharacterClassEntries(character)

  const identity = (
    <div className="overview-identity flex min-w-0 items-center gap-3">
      {character.portrait && (
        <div className="overview-portrait">
          <img
            src={resolvePortraitSrc(character.portrait)}
            alt={`${character.name || 'Character'} portrait`}
            className="block h-full w-full object-cover"
          />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <h2 className="break-words text-xl font-bold leading-tight">
          {character.name || 'Unnamed Character'}
        </h2>
        <p className="mt-1 break-words text-sm text-muted-foreground">
          Level {level} ·{' '}
          {getRaceDisplayName(character.race, character.subrace) || 'Species undecided'}
          {' · '}
          <span className="text-foreground">
            {classes
              .slice(0, 3)
              .map(({ name, subclass }) => (subclass ? `${name} (${subclass})` : name))
              .join(' / ') || 'Class undecided'}
            {classes.length > 3 && ` +${classes.length - 3} more`}
          </span>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {character.background || 'Background undecided'} · {character.originSystem} rules
        </p>
      </div>
    </div>
  )

  const combat = (
    <div
      data-slot="overview-combat-stats"
      className="overview-combat flex flex-wrap items-end gap-2 border-t border-border pt-3"
    >
      <OverviewStat label="Armor Class" value={effectiveAC} accent="armor" />
      <OverviewStat label="Max HP" value={effectiveMaxHP} accent="health" />
      <OverviewStat label="Proficiency" value={formatModifier(getProficiencyBonus(level))} />
      <OverviewStat label="Initiative" value={formatModifier(calculation.initiativeModifier)} />
      <OverviewStat label="Passive Perception" value={passivePerception} />
    </div>
  )

  const abilities = (
    <div data-slot="overview-ability-scores" className="overview-abilities">
      <div className="overview-ability-values">
        {ABILITY_NAMES.map((ability) => (
          <div
            key={ability}
            className="min-w-0 text-center"
            data-testid={`overview-ability-${ability}`}
          >
            <div className="text-[0.6875rem] font-semibold leading-tight text-muted-foreground">
              {ABILITY_ABBREVIATIONS[ability]}
            </div>
            <div className="mt-1 text-2xl font-semibold leading-tight tabular-nums">
              {calculation.abilityScores.total[ability]}
            </div>
            <div className="text-xs tabular-nums text-muted-foreground">
              ({formatModifier(calculation.abilityScores.modifiers[ability])})
            </div>
          </div>
        ))}
      </div>
    </div>
  )

  return (
    <section
      aria-label="Character overview"
      className="overview-portrait-summary rounded-xl border border-border"
    >
      <div
        className="overview-portrait-banner"
        data-has-portrait={!!character.portrait || undefined}
      >
        {identity}
        {combat}
      </div>
      {abilities}
    </section>
  )
}
