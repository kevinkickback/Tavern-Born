import type { Icon } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { Label } from '@/components/ui/label'

interface CharacteristicsFieldProps {
  id: string
  label: string
  children: ReactNode
}

export function CharacteristicsField({ id, label, children }: CharacteristicsFieldProps) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label
        htmlFor={id}
        className="text-xs font-medium text-muted-foreground uppercase tracking-wide"
      >
        {label}
      </Label>
      {children}
    </div>
  )
}

export function CharacteristicsIdentityTile({
  id,
  label,
  icon: FieldIcon,
  children,
}: CharacteristicsFieldProps & { icon: Icon }) {
  return (
    <div className="relative min-w-0 space-y-1 rounded-md border border-border bg-surface-raised p-3 @min-[50rem]:p-4 @min-[50rem]:pl-16">
      <Label
        htmlFor={id}
        className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
      >
        <span
          aria-hidden="true"
          className="flex size-5 shrink-0 items-center justify-center rounded-md bg-surface-selected @min-[50rem]:absolute @min-[50rem]:top-1/2 @min-[50rem]:left-4 @min-[50rem]:size-9 @min-[50rem]:-translate-y-1/2"
        >
          <FieldIcon className="size-3.5 text-primary @min-[50rem]:size-4" weight="bold" />
        </span>
        {label}
      </Label>
      {children}
    </div>
  )
}
