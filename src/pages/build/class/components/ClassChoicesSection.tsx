import { WarningCircle } from '@phosphor-icons/react'
import { Badge } from '@/components/ui/badge'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import {
  getProgressiveChoiceGainCount,
  getRequiredChoiceSelectionCount,
} from '@/lib/5etools/classChoiceNormalization'
import {
  getClassChoiceOptionKey,
  getInvocationCantripLabel,
} from '@/lib/character/classChoiceIdentity'
import {
  type ClassChoiceOptionView,
  getClassChoiceCompletionCount,
  isClassChoiceOptionEligible,
} from '@/lib/character/classChoiceOptions'
import type { FeatureOptionSelectionState } from '@/lib/character/featureOptionSelections'
import { optionalClassOwner } from '@/lib/character/optionalClassFeatureIdentity'
import type { ClassChoiceDiagnostic, NormalizedCharacterChoice } from '@/types/classRules'
import { getClassChoiceGainCount } from '../model/pageUtils'
import { ClassChoiceOptionRow } from './ClassChoiceOptionRow'
import type { ClassFeatureDisplay, SelectedFeatureState } from './DetailsPanel'

interface ClassChoicesSectionProps {
  choices: NormalizedCharacterChoice[]
  recoverySelections?: readonly FeatureOptionSelectionState[]
  onRecover?: (state: FeatureOptionSelectionState) => void
  diagnostics: ClassChoiceDiagnostic[]
  classLevel: number
  progressionGainLevel?: number
  selectedViewsByChoiceId: ReadonlyMap<string, ClassChoiceOptionView[]>
  detailCollapsed: boolean
  onChoose: (choice: NormalizedCharacterChoice) => void
  onSelectFeature: (feature: SelectedFeatureState) => void
  onExpandDetails: () => void
  feature?: ClassFeatureDisplay
  resolveFeature?: (choice: NormalizedCharacterChoice) => ClassFeatureDisplay | undefined
  focusedChoiceId?: string
  isDiagnosticFocused?: boolean
}

export function BuildClassChoicesSection({
  choices,
  recoverySelections = [],
  onRecover,
  diagnostics,
  classLevel,
  progressionGainLevel,
  selectedViewsByChoiceId,
  detailCollapsed,
  onChoose,
  onSelectFeature,
  onExpandDetails,
  feature,
  resolveFeature,
  focusedChoiceId,
  isDiagnosticFocused = false,
}: ClassChoicesSectionProps) {
  const { ref: diagnosticRef, highlighted: diagnosticHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(isDiagnosticFocused)
  return (
    <div ref={diagnosticRef} className={diagnosticHighlighted ? 'animate-route-focus' : undefined}>
      {recoverySelections.map((state) => (
        <ClassChoiceOptionRow
          key={state.selection.choiceId}
          id={state.selection.choiceId}
          label={state.selection.label}
          recovery
          feature={{
            name: state.selection.label,
            entries: ['Restore the source to review the rules for this saved choice.'],
          }}
          recoveryHint={
            state.enemy?.complete && !state.enemy.languageAvailable
              ? 'Saved language unavailable — enemy selection retained'
              : undefined
          }
          selectedCount={state.selection.selected.length}
          isFull={false}
          chosenItems={state.selection.selected.map((row, index) => ({
            name: state.psionic
              ? (state.details[index]?.name ?? row.name)
              : (getInvocationCantripLabel(row) ?? row.name),
            source: state.psionic ? (state.details[index]?.source ?? row.source) : row.source,
            entries: state.details[index]?.entries,
            unavailable: state.psionic ? !state.details[index]?.available : true,
          }))}
          detailCollapsed={detailCollapsed}
          onChoose={() => onRecover?.(state)}
          onSelectFeature={onSelectFeature}
          onExpandDetails={onExpandDetails}
          highlighted={focusedChoiceId === state.selection.choiceId}
        />
      ))}
      {choices.map((choice) => {
        const required =
          (progressionGainLevel === undefined
            ? undefined
            : getClassChoiceGainCount(choice, progressionGainLevel)) ??
          getRequiredChoiceSelectionCount(choice, classLevel)
        const views = selectedViewsByChoiceId.get(choice.id) ?? []
        const selectedCount = getClassChoiceCompletionCount(choice, views)
        return (
          <ClassChoiceOptionRow
            key={choice.id}
            id={choice.id}
            label={choice.label}
            feature={
              feature ??
              resolveFeature?.(choice) ?? {
                name: choice.owner.featureName ?? choice.label,
                source:
                  choice.owner.featureSource ?? choice.owner.subclassSource ?? choice.owner.source,
                entries:
                  required > 0
                    ? ['Choose ' + required + (required === 1 ? ' option.' : ' options.')]
                    : [],
              }
            }
            selectedCount={selectedCount}
            isFull={
              progressionGainLevel !== undefined &&
              getProgressiveChoiceGainCount(choice, progressionGainLevel) !== undefined
                ? selectedCount === required && views.length === selectedCount
                : selectedCount >= required
            }
            chosenItems={views.map((view) => ({
              origin: {
                kind: 'choice' as const,
                owner: optionalClassOwner(choice.owner),
                choiceId: choice.id,
                earnedLevel: choice.level,
                optionKey: getClassChoiceOptionKey(view.reference),
              },
              name: view.displayLabel ?? view.reference.name,
              source: view.reference.source,
              entries: view.entries,
              masteries: view.masteries,
              unavailable: !isClassChoiceOptionEligible(view),
            }))}
            detailCollapsed={detailCollapsed}
            onChoose={() => onChoose(choice)}
            onSelectFeature={onSelectFeature}
            onExpandDetails={onExpandDetails}
            highlighted={focusedChoiceId === choice.id}
          />
        )
      })}

      {diagnostics.map((diagnostic) => (
        <div
          key={`${diagnostic.featureName}|${diagnostic.level ?? ''}|${diagnostic.code}|${diagnostic.requiredChoice?.target.ref ?? ''}|${diagnostic.message}`}
          className="border-b border-border py-3"
        >
          <div className="flex items-start gap-2">
            <WarningCircle className="mt-0.5 size-4 shrink-0 text-warning" weight="fill" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                {(!feature?.name ||
                  diagnostic.featureName.trim().toLowerCase() !==
                    feature.name.trim().toLowerCase()) && <span>{diagnostic.featureName}</span>}
                <Badge variant="outline" className="h-5 px-1.5 py-0 text-[10px]">
                  Needs review
                </Badge>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {diagnostic.requiredChoice || diagnostic.code === 'unverified-required-choice'
                  ? diagnostic.message
                  : 'This choice is present in the source data, but Tavern Born could not safely determine its options or count. No rule was guessed.'}
              </p>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
