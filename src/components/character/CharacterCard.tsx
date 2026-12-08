import { type MouseEvent, memo, useRef } from 'react'
import { AdditionalContentBadge } from '@/components/character/AdditionalContentBadge'
import { CharacterCardActions } from '@/components/character/CharacterCardActions'
import { CharacterCardFrame } from '@/components/character/CharacterCardFrame'
import { CharacterFavoriteButton } from '@/components/character/CharacterFavoriteButton'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { getCharacterClassEntries, getTotalCharacterLevel } from '@/lib/characterUtils'
import { cn } from '@/lib/utils'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'
import type { Character } from '@/types/character'

interface CharacterCardProps {
  character: Character
  onLoad: (id: string, opener: HTMLButtonElement | null) => void
  onDelete: (id: string) => void
  onExport: (character: Character) => void
  onDuplicate: (character: Character) => void
  isActive?: boolean
  selectionMode?: boolean
  isSelected?: boolean
  onToggleSelect?: (id: string) => void
  highlighted?: boolean
  usesAdditionalContent?: boolean
  isLibraryPending?: boolean
}

export const CharacterCard = memo(function CharacterCard({
  character,
  onLoad,
  onDelete,
  onExport,
  onDuplicate,
  isActive = false,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
  highlighted = false,
  usesAdditionalContent = false,
  isLibraryPending = false,
}: CharacterCardProps) {
  const name = character.name || 'Unnamed Character'
  const { ref: routeFocusRef, highlighted: routeFocusHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(highlighted)
  const openButton = useRef<HTMLButtonElement>(null)
  const favorite = useAppPreferencesStore((state) =>
    state.favoriteCharacterIds.includes(character.id),
  )

  const handleCardClick = (event: MouseEvent<HTMLDivElement>) => {
    if (
      event.target instanceof Element &&
      event.target.closest('[data-slot="character-card-actions"]')
    ) {
      return
    }
    if (selectionMode) {
      if (isLibraryPending) return
      onToggleSelect?.(character.id)
    } else {
      onLoad(character.id, openButton.current)
    }
  }

  return (
    <Card
      data-slot="character-card-hit-area"
      className="group/card block cursor-pointer rounded-none border-0 bg-transparent p-0 shadow-none has-[[data-slot=character-card-open]:focus-visible]:outline-2 has-[[data-slot=character-card-open]:focus-visible]:outline-offset-2 has-[[data-slot=character-card-open]:focus-visible]:outline-ring"
      onClick={handleCardClick}
      onPointerDownCapture={(event) => {
        if (event.button !== 0 || event.pointerType === 'touch') return
        const button =
          event.target instanceof Element &&
          event.target.closest('button[data-card-pointer-refocus]:focus-visible')
        // Let the browser refocus an already keyboard-focused button in pointer mode.
        if (button instanceof HTMLButtonElement) button.blur()
      }}
    >
      <Card
        ref={routeFocusRef}
        className={cn(
          '@container relative aspect-[3/2] overflow-hidden border motion-safe:transition-colors group-hover/card:border-accent',
          isActive && 'border-2 border-accent',
          isSelected && 'ring-2 ring-primary/50',
          favorite && 'character-card-favorite',
          routeFocusHighlighted && 'animate-route-focus',
        )}
      >
        <CharacterCardFrame
          image={character.portrait}
          imageAlt={`${character.name || 'Character'} portrait`}
          name={character.name}
          renderNameControl={
            selectionMode
              ? undefined
              : (label) => (
                  <button
                    type="button"
                    ref={openButton}
                    data-slot="character-card-open"
                    data-card-pointer-refocus=""
                    aria-current={isActive || undefined}
                    className="block w-full cursor-pointer text-right focus-visible:outline-none"
                  >
                    {label}
                  </button>
                )
          }
          level={getTotalCharacterLevel(character)}
          race={character.race}
          classes={getCharacterClassEntries(character)}
          originSystem={character.originSystem}
          lastModified={character.lastModified}
          transform={character.portraitTransform}
          statusBadge={!selectionMode && usesAdditionalContent && <AdditionalContentBadge />}
          selectionControl={
            selectionMode && (
              <Checkbox
                disabled={isLibraryPending}
                checked={isSelected}
                onCheckedChange={() => onToggleSelect?.(character.id)}
                onClick={(event) => event.stopPropagation()}
                aria-label={`Select ${character.name || 'character'}`}
                className="border-white shadow-md"
              />
            )
          }
        />

        {!selectionMode && (
          <CharacterCardActions
            name={character.name}
            pending={isLibraryPending}
            favorite={<CharacterFavoriteButton id={character.id} name={name} onPortrait />}
            actions={{
              duplicate: () => onDuplicate(character),
              export: () => onExport(character),
              delete: () => onDelete(character.id),
            }}
          />
        )}
      </Card>
    </Card>
  )
})
