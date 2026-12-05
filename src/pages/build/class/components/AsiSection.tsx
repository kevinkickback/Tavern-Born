import {
  choicePickerButtonClass,
  creatorChoicePillClass,
  RaceChoiceRow,
} from '@/components/character/RaceChoiceRow'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { resolveSubclassFeatureRefs } from '@/lib/5etools/classData'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { formatAbilityBonus } from '@/lib/calculations/abilityScoreDisplay'
import type { EpicBoonSlot } from '@/lib/character/epicBoonSlots'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import type { Feat5e, Subclass5e } from '@/types/5etools'
import type { AsiChoice, Feat } from '@/types/character'
import type { ClassFeatureDisplay, SelectedFeatureState } from './DetailsPanel'

interface BuildClassAsiSectionProps {
  level: number
  viewingClass: string
  viewingClassSource?: string
  viewingSubclassData?: Subclass5e
  featuresByLevel: Map<number, ClassFeatureDisplay[]>
  appliedAsiChoicesForClass: AsiChoice[]
  featForLevel?: Feat
  epicBoon?: EpicBoonSlot
  onEditEpicBoonOptions?: () => void
  asiModeByLevel: Record<string, 'asi' | 'feat'>
  usedASI: number
  totalASIAcrossClasses: number
  feats: Feat5e[]
  detailCollapsed: boolean
  onExpandDetails: () => void
  onSelectFeature: (feature: SelectedFeatureState) => void
  onAsiReset: (level: number) => void
  onOpenAsiPicker: (level: number) => void
  onOpenFeatPicker: (level: number) => void
  onSetAsiModeByLevel: (levelKey: string, mode: 'asi' | 'feat') => void
  onClearFeatSelectionsForAsi: (level: number) => void
  highlighted?: boolean
}

export function BuildClassAsiSection({
  level,
  viewingClass,
  viewingClassSource,
  viewingSubclassData,
  featuresByLevel,
  appliedAsiChoicesForClass,
  featForLevel: ordinaryFeat,
  epicBoon,
  onEditEpicBoonOptions,
  asiModeByLevel,
  usedASI,
  totalASIAcrossClasses,
  feats,
  detailCollapsed,
  onExpandDetails,
  onSelectFeature,
  onAsiReset,
  onOpenAsiPicker,
  onOpenFeatPicker,
  onSetAsiModeByLevel,
  onClearFeatSelectionsForAsi,
  highlighted = false,
}: BuildClassAsiSectionProps) {
  const { ref: routeFocusRef, highlighted: routeFocusHighlighted } =
    useRouteFocusTarget<HTMLElement>(highlighted)
  const existingAsi = epicBoon
    ? epicBoon.asi
    : appliedAsiChoicesForClass.find((ac) => ac.level === level)
  const featForLevel = epicBoon ? epicBoon.feat : ordinaryFeat
  const epicFeat =
    epicBoon &&
    featForLevel &&
    feats.find((feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(featForLevel))
  const levelKey = `${level}|${viewingClass}|${viewingClassSource ?? ''}`
  const mode = existingAsi ? 'asi' : featForLevel ? 'feat' : (asiModeByLevel[levelKey] ?? 'feat')
  const isApplied = !!existingAsi || !!featForLevel
  const needsRecovery = epicBoon?.state === 'unavailable' || epicBoon?.state === 'conflict'
  const title = epicBoon ? 'Epic Boon' : 'Ability Score Improvement'
  const recoveryStatus =
    epicBoon?.state === 'conflict'
      ? 'Multiple saved choices claim this Epic Boon. Choose one replacement or clear the slot.'
      : epicBoon?.state === 'unavailable'
        ? epicBoon.hasClaims
          ? 'This Epic Boon is unavailable. Restore its source or clear the saved choice.'
          : 'Restore the source to choose an Epic Boon for this level.'
        : undefined
  const asiFeature = (featuresByLevel.get(level) ?? []).find(
    (feature) => feature.name === 'Ability Score Improvement',
  )
  const featData =
    featForLevel &&
    (epicFeat ??
      feats.find((feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(featForLevel)))
  const showDetails = (feature: SelectedFeatureState) => {
    onSelectFeature(feature)
    if (detailCollapsed) onExpandDetails()
  }
  return (
    <RaceChoiceRow
      ref={routeFocusRef}
      label={title}
      title={title}
      status={
        recoveryStatus ??
        (!isApplied && usedASI > 0 && !epicBoon
          ? `${usedASI} of ${totalASIAcrossClasses} feat slots used`
          : undefined)
      }
      complete={isApplied && !needsRecovery}
      highlighted={routeFocusHighlighted}
    >
      {!epicBoon && !isApplied && (
        <Select
          value={mode}
          onValueChange={(value) => {
            if (value !== 'asi' && value !== 'feat') return
            onSetAsiModeByLevel(levelKey, value)
            if (value === 'asi') onClearFeatSelectionsForAsi(level)
          }}
        >
          <SelectTrigger aria-label="Improvement type" size="sm" className="bg-background">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="feat">Take a Feat</SelectItem>
            <SelectItem value="asi">Ability Score Increase</SelectItem>
          </SelectContent>
        </Select>
      )}
      {existingAsi &&
        Object.entries(existingAsi.abilityChanges).map(([ability, bonus]) => (
          <Button
            key={ability}
            variant="outline"
            size="sm"
            className={creatorChoicePillClass}
            onClick={() => {
              if (asiFeature)
                showDetails({
                  origin: asiFeature.origin,
                  name: asiFeature.name,
                  source: asiFeature.source,
                  entries: resolveSubclassFeatureRefs(
                    asiFeature.entries ?? [],
                    viewingSubclassData?.shortName,
                  ),
                })
            }}
          >
            {formatAbilityBonus(ability, bonus)}
          </Button>
        ))}
      {!existingAsi && featForLevel && (
        <Button
          variant="outline"
          size="sm"
          className={creatorChoicePillClass}
          onClick={() => {
            if (featData)
              showDetails({
                name: featData.name,
                source: featData.source,
                entries: featData.entries ?? [],
              })
          }}
        >
          {featForLevel.name}
        </Button>
      )}
      {epicBoon ? (
        <>
          {epicFeat && hasFeatOptions(epicFeat) && (
            <Button variant="outline" size="sm" onClick={onEditEpicBoonOptions}>
              Edit Feat Options
            </Button>
          )}
          {epicBoon.current && (
            <Button variant="outline" size="sm" onClick={() => onOpenFeatPicker(level)}>
              {isApplied || needsRecovery ? 'Replace with Feat' : 'Choose'}
            </Button>
          )}
          {epicBoon.allowsAsi && (
            <Button variant="outline" size="sm" onClick={() => onOpenAsiPicker(level)}>
              {existingAsi ? 'Edit Ability Score Improvement' : 'Ability Score Improvement'}
            </Button>
          )}
          {epicBoon.hasClaims && (
            <Button variant="ghost" size="sm" onClick={() => onClearFeatSelectionsForAsi(level)}>
              Clear Epic Boon
            </Button>
          )}
        </>
      ) : isApplied ? (
        <>
          {existingAsi && (
            <Button variant="ghost" size="sm" onClick={() => onAsiReset(level)}>
              Clear
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className={choicePickerButtonClass}
            onClick={() => (existingAsi ? onOpenAsiPicker(level) : onOpenFeatPicker(level))}
          >
            Edit
          </Button>
        </>
      ) : mode === 'asi' ? (
        <Button
          size="sm"
          variant="outline"
          className={choicePickerButtonClass}
          onClick={() => onOpenAsiPicker(level)}
        >
          Assign
        </Button>
      ) : (
        <Button
          variant="outline"
          size="sm"
          className={choicePickerButtonClass}
          onClick={() => onOpenFeatPicker(level)}
        >
          Choose
        </Button>
      )}
    </RaceChoiceRow>
  )
}
