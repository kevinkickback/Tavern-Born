import { Check } from '@phosphor-icons/react'
import type { MouseEventHandler, ReactNode, Ref } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { getSpellNameKey, parseSpellReference } from '@/lib/calculations/spellIdentity'
import { cn } from '@/lib/utils'
import { type ChoiceDetails, useChoiceDetails } from './ChoiceDetails'

export const choicePickerButtonClass = 'h-8 min-w-20 text-xs'

export const creatorChoicePillClass =
  'h-7 max-w-full rounded-full border-primary/30 bg-primary/10 px-2.5 text-xs text-primary'

export function CreatorChoicePill({
  children,
  remove,
  action,
  description,
}: {
  children: ReactNode
  remove?: { label: string; onClick: () => void; ref?: Ref<HTMLButtonElement> }
  action?: {
    label: string
    onClick: MouseEventHandler<HTMLButtonElement>
    ref?: Ref<HTMLButtonElement>
  }
  description?: string
}) {
  if (action && remove) {
    return (
      <span
        className={cn(creatorChoicePillClass, 'inline-flex min-w-0 items-center border p-0')}
        title={description}
      >
        <Button
          variant="ghost"
          size="sm"
          type="button"
          className="h-full min-w-0 shrink rounded-full px-2.5 text-xs hover:bg-primary/20 hover:text-primary"
          aria-label={action.label}
          aria-description={description}
          onClick={action.onClick}
        >
          <span className="truncate">{children}</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          ref={remove.ref}
          className="h-full rounded-full px-2 text-xs hover:bg-primary/20 hover:text-primary"
          aria-label={remove.label}
          aria-description={description}
          onClick={remove.onClick}
        >
          <span aria-hidden="true">×</span>
        </Button>
      </span>
    )
  }
  const control = remove ?? action
  return control ? (
    <Button
      ref={control.ref}
      type="button"
      size="sm"
      variant="outline"
      className={cn(creatorChoicePillClass, 'hover:bg-primary/20 hover:text-primary')}
      aria-label={control.label}
      aria-description={description}
      title={description}
      onClick={control.onClick}
    >
      <span className="min-w-0 truncate">{children}</span>
      {remove && <span aria-hidden="true">×</span>}
    </Button>
  ) : (
    <Badge variant="outline" className={creatorChoicePillClass} title={description}>
      <span className="min-w-0 truncate">{children}</span>
    </Badge>
  )
}

export function CreatorChoiceComplete() {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
      <Check className="size-3.5" weight="bold" aria-hidden="true" />
      Complete
    </span>
  )
}

export function CreatorSpellPills({
  spells,
  onChange,
  resolveDetails,
}: {
  spells?: readonly string[]
  onChange?: (spells: string[]) => void
  resolveDetails?: (
    reference: string,
  ) => (Omit<ChoiceDetails, 'entries'> & { entries?: unknown[] }) | null | undefined
}) {
  const references = [...new Set(spells)]
  const showDetails = useChoiceDetails()
  return references.map((reference) => {
    const { name, source } = parseSpellReference(reference)
    const duplicated = references.some(
      (other) => other !== reference && getSpellNameKey(other) === getSpellNameKey(reference),
    )
    const details = showDetails && resolveDetails?.(reference)
    const label = duplicated && source ? `${name} (${source})` : name
    return (
      <CreatorChoicePill
        key={reference}
        action={
          details && showDetails
            ? {
                label: 'View ' + label + ' details',
                onClick: () => showDetails({ ...details, entries: details.entries ?? [] }),
              }
            : undefined
        }
        description={source ? `Source ${source}` : undefined}
        remove={
          onChange && {
            label: `Remove ${label}`,
            onClick: () => onChange((spells ?? []).filter((pick) => pick !== reference)),
          }
        }
      >
        {label}
      </CreatorChoicePill>
    )
  })
}

export function RaceChoiceRow({
  ref,
  label,
  title,
  detail,
  status,
  pending,
  complete,
  highlighted,
  children,
}: {
  ref?: Ref<HTMLElement>
  label?: string
  title: ReactNode
  detail?: ReactNode
  status?: string
  pending?: boolean
  complete?: boolean
  highlighted?: boolean
  children: ReactNode
}) {
  return (
    <section
      ref={ref}
      role={label ? 'group' : undefined}
      aria-label={label}
      data-slot="choice-row"
      className={cn(
        'grid min-w-0 gap-2 border-b border-border/70 py-3 @lg:grid-cols-[minmax(8rem,1fr)_minmax(0,1.7fr)] @lg:items-center @lg:gap-4',
        highlighted && 'animate-route-focus',
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h4 className="text-sm font-semibold">{title}</h4>
          {status && <span className="text-xs text-muted-foreground">{status}</span>}
          {complete && !pending && <CreatorChoiceComplete />}
        </div>
        {detail && <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>}
      </div>
      <div
        data-slot="choice-controls"
        className="flex min-w-0 flex-wrap items-center gap-2 @lg:justify-end"
      >
        {children}
      </div>
    </section>
  )
}
