import {
  choicePickerButtonClass,
  creatorChoicePillClass,
  RaceChoiceRow,
} from '@/components/character/RaceChoiceRow'
import { Button } from '@/components/ui/button'
import { resolveSpellReferenceFromMap } from '@/lib/calculations/spellIdentity'
import { formatSpellLevel } from '@/lib/calculations/spellUtils'
import type { Spell5e } from '@/types/5etools'
import { classSpellPickerLabel, countSpellGainChoices, type SpellGain } from '../model/levelsUtils'
import type { SelectedFeatureState } from './DetailsPanel'

interface BuildClassSpellSectionProps {
  level: number
  spellGain: SpellGain
  isCurrentLevel: boolean
  chosenNames: string[]
  hasEarnedChoice: boolean
  unavailableCount?: number
  complete?: boolean
  spellByReference: Map<string, Spell5e>
  detailCollapsed: boolean
  onOpenSpellPicker: (level: number) => void
  onSelectFeature: (feature: SelectedFeatureState) => void
  onExpandDetails: () => void
  getOrdinalForm: (n: number) => string
}

export function BuildClassSpellSection({
  level,
  spellGain,
  isCurrentLevel,
  chosenNames,
  hasEarnedChoice,
  unavailableCount = 0,
  complete,
  spellByReference,
  detailCollapsed,
  onOpenSpellPicker,
  onSelectFeature,
  onExpandDetails,
  getOrdinalForm,
}: BuildClassSpellSectionProps) {
  const hasRitualBook = spellGain.canTranscribeRituals || spellGain.hasTranscribedRituals
  const hasNewSelections = countSpellGainChoices(spellGain) > 0

  const title = hasNewSelections
    ? 'Spell Selection'
    : hasRitualBook
      ? 'Ritual Book'
      : 'Spell Replacement'
  const detail = hasNewSelections
    ? [
        spellGain.cantrips > 0 &&
          `${spellGain.cantrips} cantrip${spellGain.cantrips > 1 ? 's' : ''}`,
        spellGain.spells > 0 &&
          `${spellGain.spells} spell${spellGain.spells > 1 ? 's' : ''}${spellGain.maxSpellLevel > 0 ? ` (up to ${getOrdinalForm(spellGain.maxSpellLevel)}-level)` : ''}`,
        spellGain.savantSpellbook &&
          `${spellGain.savantSpellbook.name} (${spellGain.savantSpellbook.count} extra spellbook ${spellGain.savantSpellbook.count === 1 ? 'choice' : 'choices'}, up to ${getOrdinalForm(spellGain.savantSpellbook.maxSpellLevel)} level)`,
        spellGain.spellbookSpecialty &&
          `${spellGain.spellbookSpecialty.name} (${spellGain.spellbookSpecialty.count} choices)`,
        spellGain.canSwap && 'Optional bonus spell replacement',
        spellGain.hasClassLevelReplacement && 'Spell replacement',
        hasRitualBook &&
          (spellGain.canTranscribeRituals ? 'Transcribe rituals' : 'Review transcribed rituals'),
      ]
        .filter(Boolean)
        .join(' · ')
    : spellGain.canTranscribeRituals
      ? 'Transcribe rituals you’ve found'
      : spellGain.hasTranscribedRituals
        ? 'Review transcribed rituals'
        : spellGain.hasClassLevelReplacement
          ? 'Review the spell replacement at this level'
          : 'Replace one bonus spell'

  return (
    <RaceChoiceRow
      title={title}
      label={title}
      detail={detail}
      status={
        unavailableCount > 0
          ? `${unavailableCount} saved choice${unavailableCount === 1 ? '' : 's'} unavailable`
          : undefined
      }
      complete={hasNewSelections && complete && unavailableCount === 0}
    >
      {[...new Set(chosenNames)].map((name) => {
        const spell = resolveSpellReferenceFromMap(name, spellByReference)
        return (
          <Button
            variant="outline"
            size="sm"
            key={spell ? `${spell.name}|${spell.source ?? ''}` : name}
            type="button"
            onClick={() => {
              if (!spell) return
              onSelectFeature({
                name: spell.name,
                source: spell.source,
                entries: spell.entries ?? [],
              })
              if (detailCollapsed) onExpandDetails()
            }}
            className={creatorChoicePillClass}
          >
            <span className="font-medium">{spell?.name ?? name}</span>
            {spell && (
              <span className="text-muted-foreground opacity-80">
                {formatSpellLevel(spell.level)}
              </span>
            )}
          </Button>
        )
      })}

      <Button
        variant="outline"
        size="sm"
        className={choicePickerButtonClass}
        aria-description={title}
        onClick={() => onOpenSpellPicker(level)}
      >
        {classSpellPickerLabel(spellGain, hasEarnedChoice, isCurrentLevel ? 'choose' : 'review')}
      </Button>
    </RaceChoiceRow>
  )
}
