import { Badge } from '@/components/ui/badge'
import { useCharacterReadiness } from '@/hooks/character/useCharacterReadiness'
import { cn } from '@/lib/utils'
import type { Character } from '@/types/character'

interface CharacterReadinessBadgeProps {
  character: Character
  className?: string
  compact?: boolean
  accent?: boolean
}

export function CharacterReadinessBadge({
  character,
  className,
  compact = false,
  accent = false,
}: CharacterReadinessBadgeProps) {
  const readiness = useCharacterReadiness(character)
  if (!readiness) return null

  const ready = readiness.status === 'ready'
  return (
    <Badge
      variant={ready ? 'default' : 'outline'}
      className={cn(
        !ready &&
          (accent
            ? 'border-primary/50 bg-background/80 text-primary'
            : 'border-warning/50 bg-background/80 text-warning-foreground'),
        className,
      )}
      aria-label={
        ready
          ? 'Character ready'
          : `${readiness.blockingIssues.length} ${readiness.blockingIssues.length === 1 ? 'item' : 'items'} to review`
      }
    >
      {ready
        ? 'Ready'
        : compact
          ? readiness.blockingIssues.length
          : `${readiness.blockingIssues.length} to review`}
    </Badge>
  )
}
