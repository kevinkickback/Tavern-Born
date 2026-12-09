import type { Ref } from 'react'
import { useCompanionMutations } from '@/hooks/character/useCompanionMutations'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { canRemoveCompanion } from '@/lib/character/commands/companionCommands'
import { getCompanionCoverAssignment, type RosterCompanion } from '@/lib/character/companionDetails'
import { getCompanionSpellSheetRoutes } from '@/lib/character/companionSpellSheets'
import type { Character } from '@/types/character'
import { CompanionCardFrame } from './CompanionCardFrame'
import { CompanionSetupDialog } from './CompanionSetupDialog'
import { RemoveCompanionCardButton } from './CustomCompanionForms'
import { getDefaultCompanionCover, readCompanionCoverAssignment } from './companionCovers'
import { WildCompanionForms } from './WildCompanionForm'

export function CompanionRoster({
  character,
  calculation,
  companions,
  selectedId,
  addButton,
  onSelect,
  onCreated,
  onRemoved,
}: {
  character: Character
  calculation: CharacterCalculationContext
  companions: readonly RosterCompanion[]
  selectedId?: string
  addButton: Ref<HTMLButtonElement>
  onSelect: (id: string, trigger: HTMLButtonElement) => void
  onCreated: (id: string) => void
  onRemoved: (id: string) => void
}) {
  const mutations = useCompanionMutations()
  const results = [...companions].sort((left, right) => left.name.localeCompare(right.name))

  return (
    <div className="@container p-4">
      <div className="flex flex-wrap justify-end gap-2 empty:hidden [&:not(:empty)]:mb-3">
        <WildCompanionForms {...{ character, calculation, mutations }} />
        {getCompanionSpellSheetRoutes(calculation).length > 0 && (
          <CompanionSetupDialog
            character={character}
            calculation={calculation}
            mutations={mutations}
            onCreated={onCreated}
            fromSpell
          />
        )}
      </div>
      <ul aria-label="Companion roster" className="companion-roster-grid">
        <li className="companion-roster-item">
          <CompanionSetupDialog
            character={character}
            calculation={calculation}
            mutations={mutations}
            triggerRef={addButton}
            onCreated={onCreated}
          />
        </li>
        {results.map((companion) => {
          const manuallyAdded = companion.kind === 'manual' && !companion.custom.spellSetup
          const subtitle =
            companion.kind === 'manual'
              ? (companion.custom.spellSetup?.spell.name ?? companion.manualCompanionType)
              : companion.featureName
          const automatic = getDefaultCompanionCover(companion)
          const { cover, transform } = readCompanionCoverAssignment(
            getCompanionCoverAssignment(character, companion),
          )
          return (
            <li key={companion.id} className="companion-roster-item">
              <button
                type="button"
                aria-pressed={companion.id === selectedId}
                aria-description={
                  manuallyAdded
                    ? 'Manually added companion'
                    : companion.kind === 'manual'
                      ? 'Spell companion'
                      : 'Feature-granted companion'
                }
                className="companion-roster-card"
                onClick={(event) => onSelect(companion.id, event.currentTarget)}
              >
                <CompanionCardFrame
                  name={companion.name}
                  subtitle={subtitle}
                  manuallyAdded={manuallyAdded}
                  cover={cover ?? automatic}
                  automatic={automatic}
                  transform={transform}
                  sourceUnavailable={!companion.creature}
                />
              </button>
              <div className="companion-roster-tools">
                <CompanionSetupDialog
                  character={character}
                  companion={companion}
                  calculation={calculation}
                  mutations={mutations}
                />
                {canRemoveCompanion(companion) && (
                  <RemoveCompanionCardButton
                    character={character}
                    calculation={calculation}
                    companion={companion}
                    mutations={mutations}
                    onRemoved={onRemoved}
                  />
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
