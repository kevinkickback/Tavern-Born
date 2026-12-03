import type { PrereqCharacterSnapshot } from '@/lib/calculations/prerequisites'
import type { useClassChoiceController } from '../hooks/useClassChoiceController'
import { ClassChoiceSelectionModal } from './ClassChoiceSelectionModal'

export function CurrentClassChoiceModal({
  controller,
  characterSnapshot,
  className,
  classSource,
  onCancel,
  startLanguageReplacement,
}: {
  controller: ReturnType<typeof useClassChoiceController>
  characterSnapshot: PrereqCharacterSnapshot
  className?: string
  classSource?: string
  onCancel?: () => void
  startLanguageReplacement?: boolean
}) {
  const choice = controller.activeChoice
  if (!choice) return null
  return (
    <ClassChoiceSelectionModal
      key={JSON.stringify([choice.id, controller.activeRemovalOnly, controller.activeGainLevel])}
      choice={choice}
      removalOnly={controller.activeRemovalOnly}
      options={controller.activeOptionViews}
      maximumSelections={controller.activeRequiredCount}
      initialSelectedIds={controller.activeInitialSelectedIds}
      startLanguageReplacement={startLanguageReplacement}
      characterSnapshot={characterSnapshot}
      className={className}
      classSource={classSource}
      onClose={onCancel ?? controller.close}
      onConfirm={controller.confirm}
      getDraftError={controller.getDraftError}
      historicalSetup={controller.historicalSetup}
      enemySetup={controller.enemySetup}
    />
  )
}
