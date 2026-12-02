import type { Ref } from 'react'
import {
  getStartingEquipmentChoiceLabels,
  type ResolvedEquipmentBlock,
} from '@/lib/5etools/startingEquipment'
import { cn } from '@/lib/utils'

export function StartingEquipmentOffers({
  equipmentBlocks,
  ref,
  highlighted,
  unavailable,
  columns,
}: {
  equipmentBlocks: ResolvedEquipmentBlock[]
  ref?: Ref<HTMLElement>
  highlighted?: boolean
  unavailable?: string
  columns?: boolean
}) {
  const issues = new Set<string>()
  const offers = equipmentBlocks.flatMap((block) => {
    const branches = block.isFixed ? ['_'] : block.choiceKeys
    const entries = branches.flatMap((key) => {
      const pkg = block.options[key]
      if (!pkg) return []
      for (const issue of pkg.fixedIssues ?? []) issues.add(issue)
      const labels = getStartingEquipmentChoiceLabels(pkg)
      return block.isFixed
        ? labels.map((label, index) => ({ key: `${key}:${index}`, label }))
        : [{ key, label: labels.join(', ') || 'No additional items or coin' }]
    })
    return entries.length
      ? [
          {
            index: block.index,
            fixed: block.isFixed,
            hasAlternatives: branches.length > 1,
            entries,
          },
        ]
      : []
  })
  if (!offers.length && !issues.size && !unavailable) return null

  return (
    <section
      ref={ref}
      aria-label="Starting Equipment"
      className={highlighted ? 'animate-route-focus' : undefined}
    >
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Starting Equipment
      </h4>
      {offers.length > 0 && (
        <div
          className={cn(
            'border-y border-border',
            columns && 'grid @min-[21rem]:grid-cols-3 @min-[21rem]:gap-px @min-[21rem]:bg-border',
          )}
        >
          {offers.map(({ index, fixed, hasAlternatives, entries }) => {
            const fullWidth = columns && (fixed || offers.length === 1)
            return (
              <div
                key={index}
                className={cn(
                  'min-w-0 border-b border-border/50 px-4 py-2 last:border-b-0',
                  columns && 'bg-workspace-canvas @min-[21rem]:border-0 @min-[21rem]:px-2',
                  fullWidth && '@min-[21rem]:col-span-full',
                )}
              >
                {hasAlternatives && (
                  <p className="mb-1 text-xs font-medium text-muted-foreground">Choose one</p>
                )}
                <ul
                  className={cn(
                    'space-y-1',
                    fullWidth &&
                      '@min-[21rem]:grid @min-[21rem]:grid-cols-3 @min-[21rem]:gap-x-2 @min-[21rem]:space-y-0',
                  )}
                >
                  {entries.map(({ key, label }) => (
                    <li key={key} className="flex items-baseline gap-3 text-xs">
                      <span className="shrink-0 text-muted-foreground" aria-hidden="true">
                        •
                      </span>
                      <span className="min-w-0 wrap-anywhere">{label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      )}
      {[...issues].map((issue) => (
        <p key={issue} className="mt-2 text-xs text-warning-foreground">
          {issue}
        </p>
      ))}
      {unavailable && <p className="mt-2 text-xs text-warning-foreground">{unavailable}</p>}
    </section>
  )
}
