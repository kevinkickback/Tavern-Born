import type { Ref } from 'react'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import type { getCharacterCompanionRoster } from '@/lib/character/companionDetails'
import type { Character } from '@/types/character'
import { CompanionCardFrame } from './CompanionCardFrame'
import { CompanionSetupDialog } from './CompanionSetupDialog'
import { canRemoveCompanion, RemoveCompanionCardButton } from './CustomCompanionForms'
import { getDefaultCompanionCover, readCompanionCoverAssignment } from './companionCovers'

type Companion = ReturnType<typeof getCharacterCompanionRoster>['managed'][number]

function companionType(companion: Companion) {
  return companion.kind === 'manual' ? companion.manualCompanionType : companion.label
}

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
  companions: readonly Companion[]
  selectedId?: string
  addButton: Ref<HTMLButtonElement>
  onSelect: (id: string, trigger: HTMLButtonElement) => void
  onCreated: (id: string) => void
  onRemoved: (id: string) => void
}) {
  const results = [...companions].sort((left, right) => left.name.localeCompare(right.name))

  return (
    <div className="@container p-4">
      <ul aria-label="Companion roster" className="companion-roster-grid">
        <li className="companion-roster-item">
          <CompanionSetupDialog
            character={character}
            calculation={calculation}
            triggerRef={addButton}
            onCreated={onCreated}
          />
        </li>
        {results.map((companion) => {
          const subtitle = [
            companionType(companion),
            companion.kind === 'manual' ? 'Manual' : companion.source,
          ]
            .filter(Boolean)
            .join(' · ')
          const automatic = getDefaultCompanionCover(companion)
          const { cover, transform } = readCompanionCoverAssignment(
            character.companionCovers?.[companion.id],
          )
          return (
            <li key={companion.id} className="companion-roster-item">
              <button
                type="button"
                aria-pressed={companion.id === selectedId}
                className="companion-roster-card"
                onClick={(event) => onSelect(companion.id, event.currentTarget)}
              >
                <CompanionCardFrame
                  name={companion.name}
                  subtitle={subtitle}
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
                />
                {canRemoveCompanion(companion) && (
                  <RemoveCompanionCardButton
                    character={character}
                    calculation={calculation}
                    companion={companion}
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
