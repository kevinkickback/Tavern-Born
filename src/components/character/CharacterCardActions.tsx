import { CopySimple, DownloadSimple, Trash } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { CHARACTER_CARD_REVEAL_CLASS } from '@/components/character/CharacterCardFrame'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface CharacterCardActionsProps {
  name?: string
  actions?: {
    duplicate: () => void
    export: () => void
    delete: () => void
  }
  pending?: boolean
}

const buttons = [
  { action: 'duplicate', label: 'Duplicate', icon: CopySimple },
  { action: 'export', label: 'Export', icon: DownloadSimple },
  { action: 'delete', label: 'Delete', icon: Trash },
] as const

export function CharacterActionButtons({
  name,
  actions,
  pending,
  onPortrait = false,
}: CharacterCardActionsProps & { onPortrait?: boolean }) {
  return (
    <TooltipProvider delayDuration={300}>
      {buttons.map(({ action, label, icon: Icon }) => {
        const destructive = action === 'delete'
        const button = (
          <Button
            key={action}
            type="button"
            variant={onPortrait ? (destructive ? 'destructive' : 'outline') : 'ghost'}
            size="icon"
            aria-label={`${label} ${name || 'character'}`}
            data-card-pointer-refocus={onPortrait && action === 'export' ? '' : undefined}
            disabled={pending && action !== 'export'}
            className={cn(
              onPortrait
                ? cn(
                    'size-auto aspect-square w-full p-0',
                    destructive ? 'dark:bg-destructive/80' : 'bg-background/75 backdrop-blur-sm',
                  )
                : cn('size-8', destructive && 'hover:text-destructive'),
            )}
            onClick={actions?.[action]}
          >
            <Icon className="size-[18px]" aria-hidden="true" />
          </Button>
        )
        if (!actions) return button
        return (
          <Tooltip key={action}>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent>{label} character</TooltipContent>
          </Tooltip>
        )
      })}
    </TooltipProvider>
  )
}

export function CharacterCardActions({
  favorite,
  ...props
}: CharacterCardActionsProps & { favorite?: ReactNode }) {
  return (
    <div
      data-slot="character-card-actions"
      aria-hidden={!props.actions || undefined}
      inert={!props.actions}
      onPointerDownCapture={(event) => {
        if (event.button !== 0 || event.pointerType === 'touch') return
        const button =
          event.target instanceof Element &&
          event.target.closest('button[data-card-pointer-refocus]:focus-visible')
        // Let the browser refocus an already keyboard-focused button in pointer mode.
        if (button instanceof HTMLButtonElement) button.blur()
      }}
      className={cn(
        'absolute bottom-3 left-2.5 z-10 grid gap-[3px]',
        favorite
          ? 'w-[9.5rem] max-w-[calc(40%-0.625rem)] grid-cols-4'
          : 'w-[7.125rem] max-w-[calc(36%-0.625rem)] grid-cols-3',
        props.actions && CHARACTER_CARD_REVEAL_CLASS,
      )}
    >
      {favorite}
      <CharacterActionButtons {...props} onPortrait />
    </div>
  )
}
