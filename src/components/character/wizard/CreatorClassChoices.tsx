import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CreatorChoicePill, RaceChoiceRow } from '@/components/character/RaceChoiceRow'
import { GuidedLevelChoices } from '@/components/modals/GuidedLevelChoices'
import { SubclassSelectionModal } from '@/components/modals/SubclassSelectionModal'
import { Button } from '@/components/ui/button'
import { getSelectedSubclassData, getSubclassSelectionInfo } from '@/lib/5etools/classData'
import { findClassReference } from '@/lib/5etools/classReference'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { isSubclassEligible } from '@/lib/calculations/subclassEligibility'
import {
  getClassProgressionRestriction,
  selectSubclass,
} from '@/lib/character/commands/classCommands'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import type { Class5e, Subclass5e } from '@/types/5etools'
import type { Character } from '@/types/character'

export function CreatorClassChoices({
  character,
  context,
  classes,
  onStatusChange,
}: {
  character: Character
  context: CharacterCalculationContext
  classes: Class5e[]
  onStatusChange: (available: boolean, pending: boolean) => void
}) {
  const store = useCharacterEditingStore()
  const [pickerOpen, setPickerOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const entry = character.classProgression[0]
  const profiles = context.character.spells.spellProfiles
  const [guided, setGuided] = useState({ available: false, pending: false })
  const cls = entry && findClassReference(entry, classes)
  const { subclassLevel, subclassFeatureName } = getSubclassSelectionInfo(cls)
  const subclasses =
    entry && subclassLevel === 1
      ? (cls?.subclasses ?? []).filter((subclass) => {
          const target = { subclass: subclass.name, subclassSource: subclass.source }
          return (
            !!subclass.source &&
            getSelectedSubclassData(cls, target) === subclass &&
            !getClassProgressionRestriction(character, [{ ...entry, ...target }]) &&
            isSubclassEligible({
              subclass,
              className: entry.name,
              classSource: entry.source,
              character,
              effectiveAbilityScores: context.abilityScores.total,
              classChoiceFeatureCatalogs: context.classChoices.catalogs,
              classChoicePrerequisites: context.classChoices.prerequisites,
              effectiveSpellProfiles: profiles,
            })
          )
        })
      : []
  const title =
    typeof cls?.subclassTitle === 'string' ? cls.subclassTitle : (subclassFeatureName ?? 'Subclass')
  const selected = subclasses.find(
    (row) => row.name === entry?.subclass && row.source === entry?.subclassSource,
  )
  const select = (subclass: Subclass5e) => {
    if (!entry || !subclasses.includes(subclass) || store.getState().activeCharacter !== character)
      return
    try {
      const result = selectSubclass(
        character,
        character.provenance,
        subclass.name,
        subclass.source,
        undefined,
        {
          viewingEntry: entry,
          raceResolution: context.raceResolution,
          spellsByKey: context.lookups.primary.spellsByKey,
          rawSpellsByKey: context.lookups.raw.spellsByKey,
          classChoiceFeatureCatalogs: context.classChoices.catalogs,
          spellContext: context.classChoices.spellContext,
        },
      )
      store.getState().updateCharacter(character.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
      setPickerOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The subclass could not be selected.')
    }
  }

  const needsSubclass = subclasses.length > 0 && !selected
  const available = subclasses.length > 0 || guided.available
  const pending = needsSubclass || guided.pending
  useLayoutEffect(() => onStatusChange(available, pending), [available, pending, onStatusChange])
  return (
    <>
      {subclasses.length > 0 && (
        <RaceChoiceRow title={title} pending={needsSubclass} complete={!needsSubclass}>
          {selected && (
            <CreatorChoicePill description={selected.source}>{selected.name}</CreatorChoicePill>
          )}
          <Button
            ref={trigger}
            type="button"
            size="sm"
            variant="outline"
            aria-label={`${selected ? 'Change' : 'Choose'} ${title}`}
            onClick={() => setPickerOpen(true)}
          >
            {selected ? 'Change' : 'Choose'}
          </Button>
        </RaceChoiceRow>
      )}
      {pickerOpen && subclasses.length > 0 && (
        <SubclassSelectionModal
          open
          onOpenChange={setPickerOpen}
          title={`Choose ${title}`}
          subclasses={subclasses}
          selectedSubclass={selected}
          returnFocusRef={trigger}
          onConfirm={select}
        />
      )}
      {entry && (
        <GuidedLevelChoices
          character={character}
          entry={entry}
          onStatusChange={(available, pending) =>
            setGuided((old) =>
              old.available === available && old.pending === pending ? old : { available, pending },
            )
          }
        />
      )}
    </>
  )
}
