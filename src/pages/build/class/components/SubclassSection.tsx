import { CaretRight } from '@phosphor-icons/react'
import {
  choicePickerButtonClass,
  creatorChoicePillClass,
  RaceChoiceRow,
} from '@/components/character/RaceChoiceRow'
import { Button } from '@/components/ui/button'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { getRequiredChoiceSelectionCount } from '@/lib/5etools/classChoiceNormalization'
import { resolveSubclassFeatureRefs } from '@/lib/5etools/classData'
import {
  type ClassChoiceOptionView,
  getClassChoiceOptionKey,
  isClassChoiceOptionEligible,
} from '@/lib/character/classChoiceOptions'
import { cn } from '@/lib/utils'
import {
  type ClassDetailsSelection,
  createSubclassDetailsSelection,
} from '@/pages/build/class/model/pageUtils'
import type { Class5e, Subclass5e } from '@/types/5etools'
import type { NormalizedCharacterChoice } from '@/types/classRules'
import { BuildClassChosenItemBadge } from './ClassChoiceOptionRow'
import type { ClassFeatureDisplay, SelectedFeatureState } from './DetailsPanel'

interface BuildClassSubclassSectionProps {
  level: number
  subclassFeatureName: string | null
  featuresByLevel: Map<number, ClassFeatureDisplay[]>
  viewingClassData?: Class5e
  viewingSubclass?: string
  viewingSubclassData?: Subclass5e
  selectedFeature: SelectedFeatureState | null
  detailCollapsed: boolean
  onSelectFeature: (feature: ClassDetailsSelection) => void
  onExpandDetails: () => void
  onOpenSubclassPicker: () => void
  hasUnavailableConfiguration: boolean
  configurations: NormalizedCharacterChoice[]
  separateConfigurationIds?: ReadonlySet<string>
  classLevel: number
  selectedViewsByChoiceId: ReadonlyMap<string, ClassChoiceOptionView[]>
  onConfigure: (choice: NormalizedCharacterChoice) => void
  highlighted?: boolean
}

export function BuildClassSubclassSection({
  level,
  subclassFeatureName,
  featuresByLevel,
  viewingClassData,
  viewingSubclass,
  viewingSubclassData,
  selectedFeature,
  detailCollapsed,
  onSelectFeature,
  onExpandDetails,
  onOpenSubclassPicker,
  configurations,
  separateConfigurationIds = new Set(),
  hasUnavailableConfiguration,
  classLevel,
  selectedViewsByChoiceId,
  onConfigure,
  highlighted = false,
}: BuildClassSubclassSectionProps) {
  const inlineConfigurations = configurations.filter(
    (choice) => !separateConfigurationIds.has(choice.id),
  )
  const { ref: routeFocusRef, highlighted: routeFocusHighlighted } =
    useRouteFocusTarget<HTMLElement>(highlighted)
  const subclassFeature = subclassFeatureName
    ? (featuresByLevel.get(level) ?? []).find((feature) => feature.name === subclassFeatureName)
    : undefined

  const title = (viewingClassData as { subclassTitle?: string })?.subclassTitle ?? 'Subclass'
  const showSubclassDetails = () => {
    if (viewingClassData && viewingSubclassData) {
      onSelectFeature(createSubclassDetailsSelection(viewingClassData, viewingSubclassData))
    }
  }

  const complete =
    !!viewingSubclass &&
    !!viewingSubclassData &&
    !hasUnavailableConfiguration &&
    configurations.every(
      (choice) =>
        (selectedViewsByChoiceId.get(choice.id) ?? []).filter(isClassChoiceOptionEligible).length >=
        getRequiredChoiceSelectionCount(choice, classLevel),
    )
  return (
    <RaceChoiceRow
      ref={routeFocusRef}
      label={title}
      title={
        subclassFeature ? (
          <button
            type="button"
            className={cn(
              'group inline-flex items-center gap-1 text-left hover:text-primary',
              selectedFeature?.name === subclassFeature.name && 'text-primary',
            )}
            onClick={() => {
              onSelectFeature({
                origin: subclassFeature.origin,
                name: subclassFeature.name,
                source: subclassFeature.source,
                entries: resolveSubclassFeatureRefs(
                  subclassFeature.entries ?? [],
                  viewingSubclassData?.shortName,
                ),
              })
              if (detailCollapsed) onExpandDetails()
            }}
          >
            {title}
            <CaretRight
              className="size-3 shrink-0 text-muted-foreground group-hover:text-primary"
              aria-hidden
            />
          </button>
        ) : (
          title
        )
      }
      status={viewingSubclass && !viewingSubclassData ? 'Saved subclass unavailable' : undefined}
      complete={complete}
      highlighted={routeFocusHighlighted}
    >
      {viewingSubclass && (
        <Button
          variant="outline"
          size="sm"
          className={creatorChoicePillClass}
          onClick={showSubclassDetails}
        >
          <span className="truncate">{viewingSubclass}</span>
        </Button>
      )}
      {inlineConfigurations.flatMap((choice) =>
        (selectedViewsByChoiceId.get(choice.id) ?? []).map((view) => (
          <BuildClassChosenItemBadge
            key={`${choice.id}|${getClassChoiceOptionKey(view.reference)}`}
            item={{
              name: view.reference.name,
              source: view.reference.source,
              entries: view.entries,
              masteries: view.masteries,
              unavailable: !isClassChoiceOptionEligible(view),
            }}
            detailCollapsed={detailCollapsed}
            onSelectFeature={onSelectFeature}
            onExpandDetails={onExpandDetails}
          />
        )),
      )}

      {inlineConfigurations.map((choice) => (
        <Button
          key={choice.id}
          variant="outline"
          size="sm"
          className={choicePickerButtonClass}
          onClick={() => onConfigure(choice)}
        >
          {(selectedViewsByChoiceId.get(choice.id)?.length ?? 0) > 0 ? 'Change' : 'Choose'}{' '}
          {choice.label}
        </Button>
      ))}
      <Button
        variant="outline"
        size="sm"
        className={choicePickerButtonClass}
        onClick={onOpenSubclassPicker}
      >
        {viewingSubclass ? 'Change' : 'Choose'} {title.toLowerCase()}
      </Button>
    </RaceChoiceRow>
  )
}
