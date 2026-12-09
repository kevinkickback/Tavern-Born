import { useRef, useState } from 'react'
import { SelectionModal } from '@/components/modals/SelectionModal'
import { Button } from '@/components/ui/button'
import {
  type CompanionEditSession,
  type CompanionMutations,
  useCompanionMutations,
} from '@/hooks/character/useCompanionMutations'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { companionCreatureKey } from '@/lib/character/companionBestiary'
import {
  getWildCompanionFormOptions,
  getWildCompanionReferences,
} from '@/lib/character/wildCompanion'
import { toast } from '@/store/notificationToast'
import type { Character } from '@/types/character'

export function WildCompanionForms({
  character,
  calculation,
  mutations,
  target,
}: {
  character: Character
  calculation: CharacterCalculationContext
  mutations: CompanionMutations
  target?: string
}) {
  const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
  return getWildCompanionReferences(character, catalogs)
    .filter((row) => !target || row.target === target)
    .map((row) => (
      <WildCompanionForm key={row.source} {...{ character, calculation, mutations, row }} />
    ))
}

export function ClassWildCompanionForm({
  character,
  calculation,
  target,
}: {
  character: Character
  calculation: CharacterCalculationContext
  target: string
}) {
  const mutations = useCompanionMutations()
  return <WildCompanionForms {...{ character, calculation, target, mutations }} />
}

function WildCompanionForm({
  character,
  calculation,
  mutations,
  row,
}: {
  character: Character
  calculation: CharacterCalculationContext
  mutations: CompanionMutations
  row: ReturnType<typeof getWildCompanionReferences>[number]
}) {
  const [opening, setOpening] = useState<CompanionEditSession>()
  const trigger = useRef<HTMLButtonElement>(null)
  const catalogs = (opening?.calculation ?? calculation).lookups.primary.classChoiceFeatureCatalogs
  const items = [
    { id: 'default', label: `${row.defaultCreature.name} (bundled)`, reference: undefined },
    ...(opening ? getWildCompanionFormOptions(row, catalogs) : []).map((creature) => ({
      id: companionCreatureKey(creature),
      label: `${creature.name} · ${creature.source}`,
      reference: { name: creature.name, source: creature.source },
    })),
  ]
  const selected = row.reference ? companionCreatureKey(row.reference) : 'default'
  return (
    <>
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        onClick={() => setOpening(mutations.begin(character, calculation))}
      >
        Wild Companion · {row.reference?.name ?? row.defaultCreature.name}
        {!row.creature && ' (source unavailable)'}
      </Button>
      {opening && (
        <SelectionModal
          open
          onOpenChange={(open) => {
            if (!open) setOpening(undefined)
          }}
          returnFocusRef={trigger}
          title="Choose Wild Companion form"
          selectionHint="This form appears when feature references are included in the PDF."
          items={items}
          getItemId={(item) => item.id}
          getItemLabel={(item) => item.label}
          matchItem={(item, search) => item.label.toLowerCase().includes(search.toLowerCase())}
          renderCard={(item) => <strong>{item.label}</strong>}
          categories={[{ key: 'form', label: 'Form', max: 1, test: () => true }]}
          initialSelectedIds={[selected]}
          swapOnLimit
          closeOnConfirm={false}
          getConfirmationError={(ids) => (ids.size === 1 ? undefined : 'Select one form.')}
          onConfirm={(_, [item]) => {
            if (!item) return
            try {
              mutations.saveWildForm(opening, row.source, item.reference)
              setOpening(undefined)
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : 'Could not save the Wild Companion form.',
              )
            }
          }}
        />
      )}
    </>
  )
}
