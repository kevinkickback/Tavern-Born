import type { ReactNode } from 'react'
import { getBundledFileUrl } from '@/lib/assetUrls'
import { cn } from '@/lib/utils'

export function BuildDetailHeader({
  kind,
  className,
  children,
}: {
  kind: 'race' | 'class' | 'background'
  className?: string
  children: ReactNode
}) {
  return (
    <section
      className={cn(
        'relative isolate grid shrink-0 overflow-hidden border-b border-border bg-surface-raised/60',
        className,
      )}
    >
      <img
        src={getBundledFileUrl(`assets/images/ui/build-${kind}-header.webp`)}
        alt=""
        width={720}
        height={240}
        decoding="async"
        className="pointer-events-none absolute inset-0 -z-10 size-full select-none mask-[linear-gradient(to_right,#0004,black_70%)] object-cover object-right opacity-30 dark:opacity-75"
      />
      <div className="min-h-0 overflow-auto px-5 py-4">{children}</div>
    </section>
  )
}
