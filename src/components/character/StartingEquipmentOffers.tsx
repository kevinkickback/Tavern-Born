import type { Ref } from 'react'
import {
  getStartingEquipmentChoiceLabels,
  type ResolvedEquipmentBlock,
} from '@/lib/5etools/startingEquipment'

export function StartingEquipmentOffers({
  equipmentBlocks,
  ref,
  highlighted,
  unavailable,
}: {
  equipmentBlocks: ResolvedEquipmentBlock[]
  ref?: Ref<HTMLElement>
  highlighted?: boolean
  unavailable?: string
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
      ? [{ index: block.index, hasAlternatives: branches.length > 1, entries }]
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
        <div className="border-y border-border">
          {offers.map(({ index, hasAlternatives, entries }) => (
            <div key={index} className="border-b border-border/50 px-4 py-2 last:border-b-0">
              {hasAlternatives && (
                <p className="mb-1 text-xs font-medium text-muted-foreground">Choose one</p>
              )}
              <ul className="space-y-1">
                {entries.map(({ key, label }) => (
                  <li key={key} className="flex items-baseline gap-3 text-xs">
                    <span className="shrink-0 text-muted-foreground" aria-hidden="true">
                      •
                    </span>
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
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
