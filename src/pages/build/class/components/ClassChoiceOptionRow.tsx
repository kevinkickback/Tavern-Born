import { CaretRight, Warning } from '@phosphor-icons/react'
import { Link } from 'react-router-dom'
import { creatorChoicePillClass, RaceChoiceRow } from '@/components/character/RaceChoiceRow'
import { Button } from '@/components/ui/button'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { decodeClassProficiencyChoiceId } from '@/lib/5etools/classProficiencyIdentity'
import { classProficiencyRule, isOwnedExpertiseTarget } from '@/lib/5etools/classProficiencyRules'
import { optionalClassProficiencyRule } from '@/lib/5etools/ownedClassProficiencyRules'
import { BUILD_CHOICES_PATH } from '@/lib/character/buildChoices'
import {
  getAutomaticToolFallback,
  getHistoricalProficiencyRule,
} from '@/lib/character/historicalProficiencyChoices'
import { addReadinessFocus, classChoiceReadinessId } from '@/lib/navigation/readinessFocus'
import { cn } from '@/lib/utils'
import { useCharacterStore } from '@/store/characterStore'
import type { ClassFeatureDisplay, SelectedFeatureState } from './DetailsPanel'

interface ChosenItem {
  origin?: SelectedFeatureState['origin']
  name: string
  source?: string
  entries?: unknown[]
  masteries?: Array<{ name: string; source?: string; entries: unknown[] }>
  unavailable?: boolean
}

interface ClassChoiceOptionRowProps {
  id: string
  label?: string
  feature?: ClassFeatureDisplay
  selectedCount: number
  totalAllowed?: number
  recovery?: boolean
  recoveryHint?: string
  isFull: boolean
  chosenItems: ChosenItem[]
  detailCollapsed: boolean
  onChoose: () => void
  onSelectFeature: (feature: SelectedFeatureState) => void
  onExpandDetails: () => void
  highlighted?: boolean
}

export function ClassChoiceOptionRow({
  id,
  label,
  feature,
  selectedCount,
  totalAllowed,
  recovery = false,
  recoveryHint,
  isFull,
  chosenItems,
  detailCollapsed,
  onChoose,
  onSelectFeature,
  onExpandDetails,
  highlighted = false,
}: ClassChoiceOptionRowProps) {
  const { ref: routeFocusRef, highlighted: routeFocusHighlighted } =
    useRouteFocusTarget<HTMLElement>(highlighted)
  const proficiencyChoice = decodeClassProficiencyChoiceId(id)
  const optionalSkill =
    proficiencyChoice?.domain === 'skills' &&
    !!optionalClassProficiencyRule(proficiencyChoice.target)
  const saved = useCharacterStore((state) => state.activeCharacter)
  const historical = !getAutomaticToolFallback(id) && !!getHistoricalProficiencyRule(id)
  const setup = historical
    ? saved?.classChoiceSelections?.find((row) => row.choiceId === id)?.proficiencyAtGain
    : undefined
  const subclassFeatureName =
    feature?.origin?.kind === 'declared' && feature.origin.owner[0] === 'subclass'
      ? feature.name
      : undefined
  const specificProficiency =
    proficiencyChoice?.trigger || proficiencyChoice?.domain === 'skill-or-language'
  const displayLabel = specificProficiency ? label : (subclassFeatureName ?? label)
  const caption = displayLabel ?? feature?.name ?? 'Class choice'
  const openDetails =
    feature &&
    (() => {
      onSelectFeature({
        origin: feature.origin,
        name: feature.name,
        source: feature.source,
        entries: feature.entries ?? [],
      })
      if (detailCollapsed) onExpandDetails()
    })
  const status = recovery
    ? (recoveryHint ?? 'Saved choice — source rules unavailable')
    : historical && !setup
      ? 'Confirm proficiency at acquisition'
      : historical && setup?.alreadyProficient === false
        ? 'Proficiency setup confirmed'
        : !isFull && totalAllowed !== undefined
          ? `${selectedCount} / ${totalAllowed} chosen`
          : undefined

  return (
    <RaceChoiceRow
      ref={routeFocusRef}
      label={label ?? feature?.name}
      title={
        openDetails ? (
          <button
            type="button"
            onClick={openDetails}
            className="group inline-flex items-center gap-1 text-left hover:text-primary"
          >
            {caption}
            <CaretRight
              className="size-3 shrink-0 text-muted-foreground group-hover:text-primary"
              aria-hidden
            />
          </button>
        ) : (
          caption
        )
      }
      status={status}
      complete={isFull}
      highlighted={routeFocusHighlighted}
    >
      {!isFull &&
        !recovery &&
        proficiencyChoice?.domain === 'expertise' &&
        isOwnedExpertiseTarget(proficiencyChoice.target) &&
        !classProficiencyRule(proficiencyChoice.target)?.domains.some(
          (domain) => domain.coupled,
        ) && <PendingProficiencyHint />}

      {chosenItems.length > 0 && (
        <div className="contents">
          {chosenItems.map((item) => (
            <BuildClassChosenItemBadge
              key={`${id}|${item.name}|${item.source ?? ''}`}
              item={item}
              detailCollapsed={detailCollapsed}
              onSelectFeature={onSelectFeature}
              onExpandDetails={onExpandDetails}
            />
          ))}
        </div>
      )}
      {optionalSkill ? (
        <Button asChild variant="outline" size="sm" className="flex-shrink-0 ml-2 h-7 text-xs">
          <Link to={addReadinessFocus(BUILD_CHOICES_PATH, classChoiceReadinessId(id))}>
            {recovery ? 'Review saved skill' : selectedCount > 0 ? 'Edit skill' : 'Choose skill'}
          </Link>
        </Button>
      ) : (
        <Button
          variant="outline"
          size="sm"
          className="flex-shrink-0 ml-2 h-7 text-xs"
          onClick={onChoose}
        >
          {recovery
            ? 'Review saved choice'
            : historical && !setup
              ? 'Confirm setup'
              : historical && setup?.alreadyProficient === false
                ? 'Edit setup'
                : selectedCount > 0
                  ? 'Edit'
                  : 'Choose'}
        </Button>
      )}
    </RaceChoiceRow>
  )
}

function PendingProficiencyHint() {
  const savedCharacter = useCharacterStore((state) => state.activeCharacter)
  const calculation = useCharacterCalculationContext(savedCharacter)
  const character = calculation?.character ?? savedCharacter
  const pending = character?.provenance?.choices.some(
    (choice) =>
      ['skills', 'tools', 'languages', 'armor', 'weapons'].includes(choice.domain) &&
      choice.selected.length < choice.chooseCount,
  )
  if (!pending) return null
  return (
    <p className="basis-full text-xs text-muted-foreground @lg:text-right">
      <Link className="text-primary underline" to={BUILD_CHOICES_PATH}>
        You still have proficiency choices to make.
      </Link>
    </p>
  )
}

export function BuildClassChosenItemBadge({
  item,
  detailCollapsed,
  onSelectFeature,
  onExpandDetails,
}: {
  item: ChosenItem
  detailCollapsed: boolean
  onSelectFeature: ClassChoiceOptionRowProps['onSelectFeature']
  onExpandDetails: () => void
}) {
  const showDetails = () => {
    onSelectFeature({
      origin: item.origin,
      name: item.name,
      source: item.source,
      entries: item.entries ?? [],
    })
    if (detailCollapsed) onExpandDetails()
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={showDetails}
      className={cn(
        creatorChoicePillClass,
        'hover:bg-primary/20 hover:text-primary',
        item.unavailable &&
          'border-warning/30 bg-warning/5 text-warning-foreground hover:bg-warning/15 hover:text-warning-foreground',
      )}
      data-availability={item.unavailable ? 'unavailable' : 'eligible'}
    >
      {item.unavailable && <Warning className="size-3 text-warning" weight="fill" />}
      <span className="min-w-0 truncate">{item.name}</span>
      {(item.masteries?.length ?? 0) > 0 && (
        <span className="text-muted-foreground">
          · {item.masteries?.map((mastery) => mastery.name).join(', ')}
        </span>
      )}
      {item.unavailable && <span className="text-warning-foreground">· Unavailable</span>}
    </Button>
  )
}
