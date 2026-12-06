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

  return (
    <Button
      type="button"
      variant={onPortrait ? 'outline' : 'ghost'}
      size="icon"
      aria-label={`Favorite ${name}`}
      aria-pressed={favorite}
      title={favorite ? 'Remove from favorites' : 'Add to favorites'}
      className={cn(
        'size-8 shrink-0 text-muted-foreground transition-colors',
        onPortrait && 'bg-background/85 backdrop-blur-sm',
        favorite && 'text-primary hover:text-primary',
      )}
      onClick={(event) => {
        event.stopPropagation()
        toggleFavorite(id)
      }}
    >
      <Star weight={favorite ? 'fill' : 'regular'} aria-hidden />
    </Button>
  )
}
