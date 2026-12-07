import type { ReactNode } from 'react'

function emphasizeBonuses(text: string) {
  const parts: ReactNode[] = []
  let offset = 0
  for (const { 0: amount, index } of text.matchAll(/[+-]\d+/g)) {
    parts.push(
      text.slice(offset, index),
      <strong key={index} className="font-bold text-foreground">
        {amount}
      </strong>,
    )
    offset = index + amount.length
  }
  parts.push(text.slice(offset))
  return parts
}

export function AbilityBonusAlternatives({ options }: { options: readonly string[] }) {
  const summaries = options.map((option) => option.replace(/(^| · )Choose /g, '$1'))
  if (summaries.length !== 2) return summaries.join(' or ')
  const branch =
    'relative col-start-2 min-w-0 pl-3.5 before:absolute before:left-0 before:w-2 before:border-l before:border-border-strong'

  return (
    <span
      data-slot="ability-bonus-alternatives"
      className="inline-grid max-w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 text-left"
    >
      <span
        className={`${branch} row-start-1 pb-1 before:top-[0.7em] before:bottom-0 before:rounded-tl-sm before:border-t`}
      >
        {emphasizeBonuses(summaries[0])}
      </span>
      <span className="col-start-1 row-span-2 row-start-1 text-xs font-normal text-muted-foreground">
        {' or '}
      </span>
      <span
        className={`${branch} row-start-2 before:top-0 before:h-[0.7em] before:rounded-bl-sm before:border-b`}
      >
        {emphasizeBonuses(summaries[1])}
      </span>
    </span>
  )
}
