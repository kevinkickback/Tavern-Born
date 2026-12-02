import type { Ref } from 'react'
import {
  getStartingEquipmentChoiceLabels,
  type ResolvedEquipmentBlock,
} from '@/lib/5etools/startingEquipment'
import { cn } from '@/lib/utils'

type EquipmentOffer = { key: string; label: string }

function equipmentColumns(count: number) {
  if (count < 2) return undefined
  return count === 2
    ? '@min-[21rem]:grid-cols-2'
    : '@min-[21rem]:grid-cols-2 @min-[35rem]:grid-cols-3'
}

function EquipmentOfferList({ entries }: { entries: EquipmentOffer[] }) {
  return (
    <ul
      className={cn(
        'grid list-disc gap-x-5 gap-y-0.5 pl-4 text-xs',
        equipmentColumns(entries.length),
      )}
    >
      {entries.map(({ key, label }) => (
        <li key={key} className="min-w-0 wrap-anywhere marker:text-muted-foreground">
          {label}
        </li>
      ))}
    </ul>
  )
}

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
  const included: EquipmentOffer[] = []
  const choices: { index: number; hasAlternatives: boolean; entries: EquipmentOffer[] }[] = []
  for (const block of equipmentBlocks) {
    const branches = block.isFixed ? ['_'] : block.choiceKeys
    const entries = branches.flatMap((key) => {
      const pkg = block.options[key]
      if (!pkg) return []
      for (const issue of pkg.fixedIssues ?? []) issues.add(issue)
      const labels = getStartingEquipmentChoiceLabels(pkg)
      return block.isFixed
        ? labels.map((label, index) => ({ key: `${block.index}:${index}`, label }))
        : [{ key, label: labels.join(', ') || 'No additional items or coin' }]
    })
    if (block.isFixed) included.push(...entries)
    else if (entries.length)
      choices.push({ index: block.index, hasAlternatives: branches.length > 1, entries })
  }
  if (!included.length && !choices.length && !issues.size && !unavailable) return null
  const mixed = included.length > 0 && choices.length > 0

  return (
    <section
      ref={ref}
      aria-label="Starting Equipment"
      className={highlighted ? 'animate-route-focus' : undefined}
    >
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Starting Equipment
      </h4>
      {(included.length > 0 || choices.length > 0) && (
        <div className="border-y border-border">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11.5rem),1fr))] gap-x-4 gap-y-3 px-2 py-2">
            {included.length > 0 && (
              <div className="@container min-w-0">
                {mixed && (
                  <h5 className="mb-1 text-xs font-medium text-muted-foreground">Included</h5>
                )}
                <EquipmentOfferList entries={included} />
              </div>
            )}
            {choices.map(({ index, hasAlternatives, entries }) => (
              <div key={index} className="@container min-w-0">
                {hasAlternatives && (
                  <h5 className="mb-1 text-xs font-medium text-muted-foreground">Choose one</h5>
                )}
                <EquipmentOfferList entries={entries} />
              </div>
            ))}
          </div>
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
