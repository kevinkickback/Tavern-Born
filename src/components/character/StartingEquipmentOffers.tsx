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

function EquipmentOfferList({
  entries,
  className,
}: {
  entries: EquipmentOffer[]
  className?: string
}) {
  return (
    <ul className={cn('grid list-disc gap-x-5 gap-y-0.5 pl-4 text-xs', className)}>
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
        <div className="@container border-y border-border">
          <div
            className={cn(
              'grid gap-x-4 gap-y-3 px-2 py-2',
              mixed && '@min-[21rem]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]',
            )}
          >
            {included.length > 0 && (
              <div className="min-w-0">
                {mixed && (
                  <h5 className="mb-1 text-xs font-medium text-muted-foreground">Included</h5>
                )}
                <EquipmentOfferList
                  entries={included}
                  className={
                    included.length < 2
                      ? undefined
                      : mixed
                        ? '@min-[35rem]:grid-cols-2'
                        : equipmentColumns(included.length)
                  }
                />
              </div>
            )}
            {choices.length > 0 && (
              <div
                className={cn(
                  'grid min-w-0 gap-x-4 gap-y-3',
                  mixed &&
                    'border-t border-border/70 pt-2 @min-[21rem]:border-t-0 @min-[21rem]:border-l @min-[21rem]:pt-0 @min-[21rem]:pl-4',
                  !mixed && equipmentColumns(choices.length),
                )}
              >
                {choices.map(({ index, hasAlternatives, entries }) => (
                  <div key={index} className="min-w-0">
                    {hasAlternatives && (
                      <h5 className="mb-1 text-xs font-medium text-muted-foreground">Choose one</h5>
                    )}
                    <EquipmentOfferList
                      entries={entries}
                      className={
                        !mixed && choices.length === 1
                          ? equipmentColumns(entries.length)
                          : undefined
                      }
                    />
                  </div>
                ))}
              </div>
            )}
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
