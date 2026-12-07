import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { formatCastingTime } from '@/lib/calculations/spellUtils'
import { changeQuickRitualUse } from '@/lib/character/characterRuntimeHistory'
import type { QuickRitual } from '@/lib/character/quickRitual'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character } from '@/types/character'

export function QuickRitualControl({
  character,
  ritual,
}: {
  character: Character
  ritual: QuickRitual
}) {
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState('')
  const editSession = useCharacterStore((state) => state.editSession)
  const sourceData = useGameDataStore((state) => state.gameData)
  const selected = ritual.spells.find(
    ({ name, source }) => getSpellReferenceKey(name, source) === choice,
  )

  const apply = (reference?: string) => {
    const current = useCharacterStore.getState()
    if (
      current.activeCharacter !== character ||
      current.activeCharacterId !== character.id ||
      current.editSession !== editSession ||
      useGameDataStore.getState().gameData !== sourceData
    )
      return
    const result = changeQuickRitualUse(character, ritual, reference)
    if (!result.events.length) return
    current.updateCharacter(character.id, result.patch, result.events)
    setOpen(false)
    setChoice('')
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Quick Ritual
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Quick Ritual</DialogTitle>
            <DialogDescription>{ritual.description}</DialogDescription>
          </DialogHeader>
          {ritual.used ? (
            <p className="text-sm">Your Quick Ritual use has been spent.</p>
          ) : ritual.spells.length ? (
            <Select value={selected ? choice : ''} onValueChange={setChoice}>
              <SelectTrigger aria-label="Prepared ritual">
                <SelectValue placeholder="Choose a prepared ritual" />
              </SelectTrigger>
              <SelectContent>
                {ritual.spells.map((spell) => {
                  const key = getSpellReferenceKey(spell.name, spell.source)
                  return (
                    <SelectItem key={key} value={key}>
                      {spell.name} ({spell.source}) · {formatCastingTime(spell.time)}
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-sm">There are no prepared ritual spells to cast.</p>
          )}
          <DialogFooter>
            {ritual.used ? (
              <Button onClick={() => apply()}>Restore after Long Rest</Button>
            ) : (
              <Button disabled={!selected} onClick={() => apply(choice)}>
                Use Quick Ritual
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
