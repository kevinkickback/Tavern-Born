import { PawPrint } from '@phosphor-icons/react'
import type { Ref } from 'react'
import type { getCharacterCompanionRoster } from '@/lib/character/companionDetails'
import type { Character } from '@/types/character'
import { AddCompanionModal, RemoveCompanionCardButton } from './CustomCompanionForms'
import {
  getCompanionCoverUrl,
  getDefaultCompanionCover,
  showAutomaticCoverOnError,
} from './companionCovers'

type Companion = ReturnType<typeof getCharacterCompanionRoster>['managed'][number]

function companionType(companion: Companion) {
  return companion.kind === 'manual' ? companion.manualCompanionType : companion.label
}

export function CompanionRoster({
  character,
  companions,
  selectedId,
  addButton,
  onSelect,
  onCreated,
  onRemoved,
}: {
  character: Character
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
          <AddCompanionModal
            characterId={character.id}
            originSystem={character.originSystem}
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
          const cover = character.companionCovers?.[companion.id] ?? automatic
          return (
            <li key={companion.id} className="companion-roster-item">
              <button
                type="button"
                aria-pressed={companion.id === selectedId}
                className="companion-roster-card"
                onClick={(event) => onSelect(companion.id, event.currentTarget)}
              >
                <img
                  className="companion-roster-cover"
                  src={getCompanionCoverUrl(cover)}
                  alt=""
                  onError={(event) => showAutomaticCoverOnError(event.currentTarget, automatic)}
                  loading="lazy"
                />
                <span className="companion-roster-card-text">
                  <span className="companion-roster-card-name font-display" title={companion.name}>
                    {companion.name}
                  </span>
                  <span className="companion-roster-card-source">
                    <PawPrint aria-hidden />
                    <span>{subtitle}</span>
                  </span>
                  {!companion.creature && (
                    <span className="companion-roster-card-status">Source unavailable</span>
                  )}
                </span>
              </button>
              {companion.kind === 'manual' && (
                <RemoveCompanionCardButton
                  characterId={character.id}
                  companion={companion.custom}
                  onRemoved={onRemoved}
                />
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
