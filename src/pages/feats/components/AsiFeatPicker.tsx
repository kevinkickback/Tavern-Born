import { type RefObject, useEffect, useState } from 'react'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { FeatSelectionModal } from '@/components/modals/FeatSelectionModal'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useClassLookup } from '@/hooks/data/useGameData'
import { type FeatClassSlot, formatFeatClassSlot } from '@/lib/character/featClassSlot'
import { useClassAsiFeatController } from '@/pages/build/class/hooks/useClassAsiFeatController'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character } from '@/types/character'

export interface AsiFeatPickerTarget {
  slot: FeatClassSlot
  character: Character
  catalog: ReturnType<typeof useGameDataStore.getState>['gameData']
}

export function AsiFeatPicker({
  target,
  fallbackFocusRef,
  onClose,
  onSave,
}: {
  target: AsiFeatPickerTarget
  fallbackFocusRef: RefObject<HTMLElement | null>
  onClose: () => void
  onSave: () => void
}) {
  const character = useCharacterStore((state) => state.activeCharacter)
  const classLookup = useClassLookup()
  const { feats, spells } = useFilteredGameData()
  const { slot } = target
  const controller = useClassAsiFeatController({
    character,
    viewingClass: slot.className,
    viewingClassSource: slot.classSource,
    initialFeatPickerLevel: slot.classLevel,
    classLookup,
    feats: feats as Feat5e[],
  })
  const { optionsPendingFeat, featPickerOpen, setOptionsPendingFeat } = controller
  const currentCharacter = character?.id === target.character.id
  const [setupCharacter, setSetupCharacter] = useState<Character | null>(null)

  useEffect(() => {
    if (!currentCharacter || (!featPickerOpen && !optionsPendingFeat)) onClose()
  }, [currentCharacter, featPickerOpen, optionsPendingFeat, onClose])

  if (!currentCharacter) return null
  return (
    <>
      <FeatSelectionModal
        open={featPickerOpen}
        onOpenChange={controller.setFeatPickerOpen}
        fallbackFocusRef={fallbackFocusRef}
        title={`${controller.featPickerInitialSelectedIds.length ? 'Change ASI feat' : 'Choose an ASI feat'} · ${formatFeatClassSlot(slot, character?.classProgression)}`}
        feats={controller.featModalFeats}
        maxSelections={1}
        minSelections={1}
        initialSelectedIds={controller.featPickerInitialSelectedIds}
        characterSnapshot={controller.featPickerSnapshot}
        requirePrerequisites={controller.requireFeatPrerequisites}
        prerequisiteSnapshotForFeat={controller.prerequisiteSnapshotForFeat}
        onConfirm={(feats) => {
          const before = useCharacterStore.getState().activeCharacter
          if (
            before !== target.character ||
            useGameDataStore.getState().gameData !== target.catalog
          ) {
            toast.info('This ASI slot changed. Reopen it to see the current choices.')
            return
          }
          controller.confirmFeat(feats)
          const after = useCharacterStore.getState().activeCharacter
          if (after !== before) {
            setSetupCharacter(after)
            onSave()
          }
        }}
      />
      {optionsPendingFeat && (
        <FeatOptionsModal
          open
          onOpenChange={(open) => {
            if (!open) setOptionsPendingFeat(null)
          }}
          feat={optionsPendingFeat}
          initialSelections={optionsPendingFeat.initialOptions}
          optionTarget={optionsPendingFeat}
          proficientSkillNames={character?.proficiencies?.skills ?? []}
          onFinish={(selections) => {
            if (
              !setupCharacter ||
              useCharacterStore.getState().activeCharacter !== setupCharacter ||
              useGameDataStore.getState().gameData !== target.catalog
            ) {
              toast.info('This feat or its rules changed. Reopen setup to use the current choices.')
              setOptionsPendingFeat(null)
            } else if (
              controller.commitFeatWithOptions(optionsPendingFeat, selections, spells as Spell5e[])
            ) {
              setOptionsPendingFeat(null)
            }
          }}
          onDismiss={() => setOptionsPendingFeat(null)}
        />
      )}
    </>
  )
}
