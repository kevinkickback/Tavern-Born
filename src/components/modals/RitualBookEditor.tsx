import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  getSpellNameKey,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { getRitualBookSpellPool } from '@/lib/character/coreFeatCasting'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { SpellSelectionModal } from './SpellSelectionModal'

interface RitualBookEditorProps {
  character: Character
  feat: Feat5e
  spellcastingClass: string
  spells: Spell5e[]
  startingSpells: string[]
  copies: string[]
  previousListCopies?: string[]
  changedList: boolean
  onChange: (copies: string[]) => void
}

export function RitualBookEditor({
  character,
  feat,
  spellcastingClass,
  spells,
  startingSpells,
  copies,
  previousListCopies,
  changedList,
  onChange,
}: RitualBookEditorProps) {
  const pool = useMemo(() => {
    const starting = new Set(startingSpells.map(getSpellNameKey))
    const previous = new Set(
      previousListCopies?.map((reference) => getSpellReferenceKey(reference)),
    )
    return getRitualBookSpellPool(character, feat, spellcastingClass, spells).filter(
      ({ name, source }) =>
        !starting.has(getSpellNameKey(name)) && !previous.has(getSpellReferenceKey(name, source)),
    )
  }, [character, feat, spellcastingClass, spells, startingSpells, previousListCopies])
  return (
    <CopiedRitualFields
      pool={pool}
      copies={copies}
      changedList={changedList}
      hoursPerRank={2}
      goldPerRank={50}
      onChange={onChange}
    />
  )
}

export function CopiedRitualFields({
  pool,
  copies,
  changedList,
  hoursPerRank,
  goldPerRank,
  onChange,
}: {
  pool: Spell5e[]
  copies: string[]
  changedList?: boolean
  hoursPerRank: number
  goldPerRank: number
  onChange: (copies: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const eligible = new Set(pool.map(({ name, source }) => getSpellReferenceKey(name, source)))
  const inactive = copies.filter((reference) => !eligible.has(getSpellReferenceKey(reference)))
  return (
    <section aria-label="Ritual book" className="mt-5 space-y-3 border-t pt-4">
      <p className="text-sm font-medium">Copied rituals</p>
      {changedList ? (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            These copies belong to your previous spell list. Remove them to finish changing lists.
          </p>
          <Button size="sm" variant="outline" onClick={() => onChange([])}>
            Remove previous ritual copies
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Copy from a written spell. Each spell rank takes {hoursPerRank}{' '}
            {hoursPerRank === 1 ? 'hour' : 'hours'} and costs {goldPerRank} GP.
          </p>
          {copies.length > 0 && (
            <ul className="space-y-1">
              {copies.map((reference) => {
                const spell = parseSpellReference(reference)
                const current = eligible.has(getSpellReferenceKey(reference))
                return (
                  <li key={reference} className="flex items-center justify-between gap-2 text-sm">
                    <span>
                      {spell.name} ({spell.source?.toUpperCase()}){!current && ' · Unavailable'}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove copied ritual: ${spell.name}`}
                      onClick={() => onChange(copies.filter((item) => item !== reference))}
                    >
                      Remove
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
          <Button size="sm" variant="outline" disabled={!pool.length} onClick={() => setOpen(true)}>
            Choose copied rituals
          </Button>
          {open && (
            <SpellSelectionModal
              open
              onOpenChange={setOpen}
              title="Copy rituals into your book"
              spells={pool}
              allowedSpellReferences={eligible}
              allowClassListBypass={false}
              initialSelectedNames={copies.filter((reference) =>
                eligible.has(getSpellReferenceKey(reference)),
              )}
              onConfirm={(selected) => onChange([...selected, ...inactive])}
            />
          )}
        </>
      )}
    </section>
  )
}
