import { Badge } from '@/components/ui/badge'
import { useCharacterReadiness } from '@/hooks/character/useCharacterReadiness'
import { cn } from '@/lib/utils'
import type { Character } from '@/types/character'

interface CharacterReadinessBadgeProps {
  character: Character
  className?: string
  compact?: boolean
}

export function CharacterReadinessBadge({
  character,
  className,
  compact = false,
}: CharacterReadinessBadgeProps) {
  const readiness = useCharacterReadiness(character)
  if (!readiness) return null

  const count = readiness.blockingIssues.length
  const ready = readiness.status === 'ready'
  const label = `${count} ${count === 1 ? 'item' : 'items'} to review`
  return (
    <Badge
      variant={ready ? 'default' : 'outline'}
      className={cn(
        !ready && 'border-warning/50 bg-background/80 text-warning-foreground',
        className,
      )}
      aria-label={ready ? 'Character ready' : label}
    >
      {ready ? 'Ready' : compact ? count : `${count} to review`}
    </Badge>
  )
}
