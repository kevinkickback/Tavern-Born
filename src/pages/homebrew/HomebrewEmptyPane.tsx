import { Books } from '@phosphor-icons/react'
import type { ReactNode } from 'react'

export function HomebrewEmptyPane({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col p-4 text-center">
      <div className="m-auto flex max-w-sm flex-col items-center">
        <Books weight="duotone" aria-hidden className="size-9 text-muted-foreground" />
        <h2 className="mt-4 text-base font-semibold">{title}</h2>
        <div className="mt-1 space-y-3 text-sm text-muted-foreground">{children}</div>
      </div>
    </div>
  )
}
