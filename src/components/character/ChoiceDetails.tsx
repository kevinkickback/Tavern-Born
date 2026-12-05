import { CaretLeft } from '@phosphor-icons/react'
import { createContext, useContext } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import { Button } from '@/components/ui/button'

export type ChoiceDetails = { name: string; source?: string; entries: unknown[] }
export const ChoiceDetailsContext = createContext<((details: ChoiceDetails) => void) | null>(null)

export function useChoiceDetails() {
  return useContext(ChoiceDetailsContext)
}

export function ChoiceDetailsContent({
  details,
  onBack,
}: {
  details: ChoiceDetails
  onBack: () => void
}) {
  return (
    <div className="space-y-3">
      <Button type="button" variant="ghost" size="sm" onClick={onBack}>
        <CaretLeft aria-hidden /> Back to details
      </Button>
      <div>
        <h3 className="font-display text-xl font-semibold">{details.name}</h3>
        {details.source && <p className="text-xs text-muted-foreground">{details.source}</p>}
      </div>
      <GameContent entry={details.entries} className="space-y-2 text-sm leading-relaxed" />
    </div>
  )
}
