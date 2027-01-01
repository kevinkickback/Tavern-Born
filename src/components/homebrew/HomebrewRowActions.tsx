import { DotsThree, type Icon } from '@phosphor-icons/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function HomebrewRowActions({
  name,
  actions,
  onAction,
}: {
  name: string
  onAction?: (trigger: HTMLButtonElement | null) => void
  actions: { id: string; label: string; icon: Icon; run: () => void }[]
}) {
  const host = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  const overflowRef = useRef(false)
  const [open, setOpen] = useState(false)
  const primary = useRef<HTMLButtonElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const element = host.current
    const row = element?.closest('li')
    const selection = row?.querySelector<HTMLElement>('[data-entry-selection]')
    if (!element || !row || !selection) return
    const context = document.createElement('canvas').getContext('2d')
    const measure = () => {
      const style = getComputedStyle(selection)
      const words = Array.from(
        selection.querySelectorAll<HTMLElement>('[data-entry-name], [data-entry-summary]'),
      ).map((text) => {
        if (!context) return 0
        context.font = getComputedStyle(text).font
        return Math.max(
          0,
          ...(text.textContent ?? '').split(/\s+/).map((word) => context.measureText(word).width),
        )
      })
      const icon = selection.querySelector<SVGElement>('svg')?.getBoundingClientRect().width ?? 0
      const buttonWidth = primary.current?.getBoundingClientRect().width ?? 56
      const available =
        row.clientWidth -
        actions.length * buttonWidth -
        icon -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) -
        parseFloat(style.columnGap)
      const next =
        available <
        Math.max(
          ...words,
          selection.querySelector<HTMLElement>('[data-slot=badge]')?.offsetWidth ?? 0,
        )
      if (next === overflowRef.current) return
      const active = document.activeElement
      const moveFocus = element.contains(active) && active !== primary.current
      overflowRef.current = next
      setOverflow(next)
      if (moveFocus) requestAnimationFrame(() => (next ? more.current : primary.current)?.focus())
    }
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    observer.observe(selection)
    measure()
    return () => observer.disconnect()
  }, [actions.length])
  useLayoutEffect(() => {
    if (!overflow && open) {
      setOpen(false)
      primary.current?.focus()
    }
  }, [overflow, open])
  const buttonClass =
    'h-auto min-h-10 w-14 self-stretch rounded-none border-0 border-l border-border p-0 hover:bg-primary hover:text-primary-foreground focus-visible:ring-inset'
  return (
    <div ref={host} className="flex self-stretch" data-row-actions>
      {actions
        .filter((_, index) => !overflow || index === 0)
        .map(({ id, label, icon: Icon, run }, index) => (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <Button
                ref={index === 0 ? primary : undefined}
                variant="ghost"
                data-homebrew-action={id}
                className={`${buttonClass} ${id === 'discard' ? 'text-destructive hover:bg-destructive/20 hover:text-destructive' : ''}`}
                aria-label={`${label} ${name}`}
                onClick={(event) => {
                  onAction?.(event.currentTarget)
                  run()
                }}
              >
                <Icon aria-hidden className="size-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        ))}
      {overflow && (
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              ref={more}
              variant="ghost"
              className={buttonClass}
              aria-label={`More actions for ${name}`}
            >
              <DotsThree aria-hidden className="size-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {actions.slice(1).map(({ id, label, icon: Icon, run }) => (
              <DropdownMenuItem
                key={id}
                onSelect={() => {
                  onAction?.(more.current)
                  run()
                }}
                variant={id === 'discard' ? 'destructive' : 'default'}
              >
                <Icon aria-hidden />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
