import { useLayoutEffect, useRef, useState } from 'react'
import { useChoiceDetails } from '@/components/character/ChoiceDetails'
import {
  CreatorChoicePill,
  choicePickerButtonClass,
  RaceChoiceRow,
} from '@/components/character/RaceChoiceRow'
import { GuidedLevelChoices } from '@/components/modals/GuidedLevelChoices'
import { SubclassSelectionModal } from '@/components/modals/SubclassSelectionModal'
import { Button } from '@/components/ui/button'
import {
  getSelectedSubclassData,
  getSubclassFeatureGroups,
  getSubclassSelectionInfo,
} from '@/lib/5etools/classData'
import { findClassReference } from '@/lib/5etools/classReference'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { isSubclassEligible } from '@/lib/calculations/subclassEligibility'
import { captureSpellHistory } from '@/lib/character/characterSpellHistory'
import {
  getClassProgressionRestriction,
  selectSubclass,
} from '@/lib/character/commands/classCommands'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { toast } from '@/store/notificationToast'
import type { Class5e, Subclass5e } from '@/types/5etools'
import type { Character } from '@/types/character'

export function CreatorClassChoices({
  character,
  context,
  classes,
  onAvailabilityChange,
}: {
  character: Character
  context: CharacterCalculationContext
  classes: Class5e[]
  onAvailabilityChange: (available: boolean) => void
}) {
  const store = useCharacterEditingStore()
  const showDetails = useChoiceDetails()
  const [pickerOpen, setPickerOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const entry = character.classProgression[0]
  const profiles = context.character.spells.spellProfiles
  const [guidedAvailable, setGuidedAvailable] = useState(false)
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
      const patch = {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      }
      store
        .getState()
        .updateCharacter(
          character.id,
          patch,
          captureSpellHistory(
            character,
            { ...character, ...patch },
            character.managedClassSpellChoices?.map(({ slot }) => slot) ?? [],
          ),
        )
      setPickerOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The subclass could not be selected.', {
        history: { title: 'The subclass could not be selected.' },
      })
    }
  }

  const needsSubclass = subclasses.length > 0 && !selected
  const available = subclasses.length > 0 || guidedAvailable
  useLayoutEffect(() => onAvailabilityChange(available), [available, onAvailabilityChange])
  return (
    <>
      {subclasses.length > 0 && (
        <RaceChoiceRow title={title} pending={needsSubclass} complete={!needsSubclass}>
          {selected && (
            <CreatorChoicePill
              description={selected.source}
              action={
                showDetails
                  ? {
                      label: 'View ' + selected.name + ' details',
                      onClick: () =>
                        showDetails({
                          name: selected.name,
                          source: selected.source,
                          entries: [
                            ...(selected.entries ?? []),
                            ...getSubclassFeatureGroups(selected).flatMap(({ features }) =>
                              features.map(({ name, entries }) => ({
                                type: 'entries',
                                name,
                                entries: entries ?? [],
                              })),
                            ),
                          ],
                        }),
                    }
                  : undefined
              }
            >
              {selected.name}
            </CreatorChoicePill>
          )}
          <Button
            ref={trigger}
            type="button"
            size="sm"
            variant="outline"
            className={choicePickerButtonClass}
            onClick={() => setPickerOpen(true)}
          >
            {selected ? 'Change' : 'Choose'} {title.toLowerCase()}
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
          onAvailabilityChange={setGuidedAvailable}
        />
      )}
    </>
  )
}
