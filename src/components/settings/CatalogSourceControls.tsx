import { CheckCircle, CloudArrowDown, Database, FolderOpen } from '@phosphor-icons/react'
import { type ReactNode, useId } from 'react'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

export function CatalogSourceSummary({
  type,
  title,
  status,
  rows,
}: {
  type: 'local' | 'remote' | 'bundled'
  title: string
  status: string
  rows: readonly (readonly [string, string | undefined])[]
}) {
  const Icon = type === 'local' ? FolderOpen : type === 'remote' ? CloudArrowDown : Database
  return (
    <div className="space-y-3 rounded-md border border-border bg-workspace-pane p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="size-[1.125rem] shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-sm font-medium">{title}</span>
        </div>
        <Badge variant={status === 'Active' ? 'default' : 'outline'} className="gap-1">
          {status === 'Active' && <CheckCircle className="size-3.5" aria-hidden />}
          {status}
        </Badge>
      </div>
      <dl className="space-y-1">
        {rows.map(
          ([label, value]) =>
            value && (
              <div key={label} className="flex gap-2 text-xs">
                <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-all">{value}</dd>
              </div>
            ),
        )}
      </dl>
    </div>
  )
}

export function CatalogAutoCheck({
  checked,
  onCheckedChange,
  label,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  label: string
}) {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className="mr-2 inline-flex min-h-9 items-center gap-2 text-sm text-muted-foreground"
      title="Checks about once a day when Tavern Born is opened or focused."
    >
      Check automatically
      <Switch id={id} aria-label={label} checked={checked} onCheckedChange={onCheckedChange} />
    </label>
  )
}

export function CatalogSourceTabs({
  value,
  onChange,
  children,
  disabled,
}: {
  value: 'local' | 'remote'
  onChange: (value: 'local' | 'remote') => void
  children: ReactNode
  disabled?: boolean
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next === 'local' ? 'local' : 'remote')}>
      <div className="mx-auto w-full max-w-xl">
        <TabsList className="grid w-full grid-cols-2" aria-label="Source location">
          <TabsTrigger value="remote" disabled={disabled} className="gap-2">
            <CloudArrowDown className="size-[1.125rem]" />
            Online
          </TabsTrigger>
          <TabsTrigger value="local" disabled={disabled} className="gap-2">
            <FolderOpen className="size-[1.125rem]" />
            This Computer
          </TabsTrigger>
        </TabsList>
      </div>
      {children}
    </Tabs>
  )
}

export function formatCatalogDate(value?: string | null) {
  return value ? new Date(value).toLocaleString() : 'Not yet'
}
