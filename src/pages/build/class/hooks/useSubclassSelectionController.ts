import { useMemo, useState } from 'react'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useUnifiedClassSelection } from '@/hooks/character/useUnifiedClassSelection'
import { getSelectedSubclassData } from '@/lib/5etools/classData'
import { isSubclassEligible } from '@/lib/calculations/subclassEligibility'
import { getImplicitSource } from '@/lib/sourcePresets'
import {
  type ClassDetailsSelection,
  createSubclassDetailsSelection,
} from '@/pages/build/class/model/pageUtils'
import { toast } from '@/store/notificationToast'
import type { Class5e, Subclass5e } from '@/types/5etools'
import type { Character, CharacterClassEntry } from '@/types/character'

interface SubclassSelectionControllerParams {
  character: Character | null
  viewingClassData?: Class5e
  viewingClass?: string
  viewingClassSource?: string
  viewingEntry?: CharacterClassEntry
  classProgression: CharacterClassEntry[]
  onSelectionApplied: (feature: ClassDetailsSelection) => void
}

export function useSubclassSelectionController({
  character,
  viewingClassData,
  viewingClass,
  viewingClassSource,
  viewingEntry,
  classProgression,
  onSelectionApplied,
}: SubclassSelectionControllerParams) {
  const { selectSubclass } = useUnifiedClassSelection()
  const calculationContext = useCharacterCalculationContext(character)
  const [pickerOpen, setPickerOpen] = useState(false)
  const subclasses = useMemo(() => {
    if (!character || !viewingClass) return []
    const allowedSources = character?.allowedSources
    const implicitSource = getImplicitSource(character?.originSystem ?? '2014')
    const effectiveSources =
      allowedSources && allowedSources.length > 0
        ? allowedSources.some((source) => source.toUpperCase() === implicitSource.toUpperCase())
          ? allowedSources
          : [...allowedSources, implicitSource]
        : undefined
    const enabledSources = effectiveSources?.map((source) => source.toUpperCase())

    return (viewingClassData?.subclasses ?? []).filter(
      (subclass) =>
        (!enabledSources || enabledSources.includes(subclass.source.toUpperCase())) &&
        isSubclassEligible({
          subclass,
          className: viewingClass,
          classSource: viewingClassSource,
          character,
          effectiveAbilityScores: calculationContext?.abilityScores.total,
          classChoiceFeatureCatalogs: calculationContext?.classChoices.catalogs,
          classChoicePrerequisites: calculationContext?.classChoices.prerequisites,
          effectiveSpellProfiles: calculationContext?.character.spells.spellProfiles,
        }),
    )
  }, [
    character,
    calculationContext,
    viewingClass,
    viewingClassSource,
    viewingClassData?.subclasses,
  ])
  const subclassTitle =
    typeof viewingClassData?.subclassTitle === 'string'
      ? viewingClassData.subclassTitle
      : 'Subclass'
  const viewingSubclass = viewingEntry?.subclass
  const viewingSubclassData = viewingEntry
    ? getSelectedSubclassData(viewingClassData, viewingEntry)
    : undefined

  const select = (subclass: Subclass5e) => {
    if (!viewingClassData) return
    try {
      selectSubclass(subclass.name, subclass.source, classProgression, viewingEntry)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The subclass could not be selected.', {
        history: { title: 'The subclass could not be selected.' },
      })
      return
    }
    onSelectionApplied(createSubclassDetailsSelection(viewingClassData, subclass))
    setPickerOpen(false)
  }

  return {
    pickerOpen,
    setPickerOpen,
    subclasses,
    subclassTitle,
    viewingSubclass,
    viewingSubclassData,
    select,
  }
}
