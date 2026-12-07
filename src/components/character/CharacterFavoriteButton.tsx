import { Star } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'

export function CharacterFavoriteButton({
  id,
  name,
  onPortrait = false,
}: {
  id: string
  name: string
  onPortrait?: boolean
}) {
  const favorite = useAppPreferencesStore((state) => state.favoriteCharacterIds.includes(id))
  const toggleFavorite = useAppPreferencesStore((state) => state.toggleCharacterFavorite)
  const controlId = `character-favorite-${id}`

  return (
    <Button
      type="button"
      id={controlId}
      variant={onPortrait ? 'outline' : 'ghost'}
      size="icon"
      aria-label={`Favorite ${name}`}
      aria-pressed={favorite}
      data-card-pointer-refocus={onPortrait ? '' : undefined}
      title={favorite ? 'Remove from favorites' : 'Add to favorites'}
      className={cn(
        'shrink-0 text-muted-foreground transition-colors',
        onPortrait
          ? 'size-auto aspect-square w-full bg-background/85 p-0 backdrop-blur-sm'
          : 'size-8',
        favorite && 'text-amber-500 hover:text-amber-500',
      )}
      onClick={(event) => {
        event.stopPropagation()
        const hadFocus = document.activeElement === event.currentTarget
        toggleFavorite(id)
        if (hadFocus) {
          requestAnimationFrame(() => {
            if (document.activeElement === document.body)
              document.getElementById(controlId)?.focus()
          })
        }
      }}
    >
      <Star weight={favorite ? 'fill' : 'regular'} aria-hidden />
    </Button>
  )
}
