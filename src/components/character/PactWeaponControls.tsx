import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DAMAGE_TYPE_LABELS } from '@/lib/5etools/constants'
import { formatSpellReference, parseSpellReference } from '@/lib/calculations/spellIdentity'
import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import {
  getCurrentPactWeaponOwners,
  getPactWeaponOptions,
  setPactWeaponSelection,
} from '@/lib/character/pactWeapons'
import { renderEntriesToText } from '@/lib/entryText'
import { useCharacterStore } from '@/store/characterStore'
import { toast } from '@/store/notificationToast'
import type { Character, PactWeaponSelection } from '@/types/character'

type PactOwner = ReturnType<typeof getCurrentPactWeaponOwners>[number]

function PactWeaponControl({
  character,
  catalogs,
  owner,
}: {
  character: Character
  catalogs: ClassChoiceFeatureCatalogs
  owner: PactOwner
}) {
  const saved = character.pactWeapons?.find((row) => row.owner === owner.id)
  const [edit, setEdit] = useState<{
    expected?: PactWeaponSelection
    kind: PactWeaponSelection['kind']
    weapon: string
    damageType?: string
    usePactAbility?: true
  }>()
  const options = edit && getPactWeaponOptions(character, owner, catalogs)
  const selectWeapon = (kind: PactWeaponSelection['kind'], value: string) =>
    setEdit((draft) => draft && { ...draft, kind, weapon: value })
  const save = (next: PactWeaponSelection | undefined, expected = edit?.expected) => {
    const state = useCharacterStore.getState()
    const latest = state.activeCharacter
    if (!latest || latest.id !== character.id) return
    try {
      state.updateActiveCharacter(
        setPactWeaponSelection(latest, catalogs, owner.id, expected, next),
      )
      setEdit(undefined)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The pact weapon could not be saved.', {
        history: { title: 'The pact weapon could not be saved.' },
      })
    }
  }
  const confirm = () => {
    if (!edit || !options || !edit.weapon) return
    const adjustment = { usePactAbility: edit.usePactAbility, damageType: edit.damageType }
    if (edit.kind === 'conjured') {
      save({ ...adjustment, owner: owner.id, kind: 'conjured', weapon: edit.weapon })
      return
    }
    const bond = options.bonds.find(({ equipment }) => equipment.id === edit.weapon)
    if (!bond) return
    save({
      ...adjustment,
      owner: owner.id,
      kind: 'bonded',
      equipmentId: bond.equipment.id,
      weapon: formatSpellReference(bond.printing.name, bond.printing.source),
    })
  }
  return (
    <section
      aria-label={owner.label}
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded border p-2"
    >
      <div>
        <p className="text-sm font-semibold">{owner.label}</p>
        {saved && (
          <p className="text-xs text-muted-foreground">
            {parseSpellReference(saved.weapon).name}
            {saved.kind === 'bonded' && saved.dismissed ? ' · Dismissed' : ''}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {owner.rule.canDismissBondedWeapon && saved?.kind === 'bonded' && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              save(
                {
                  ...saved,
                  dismissed: saved.dismissed ? undefined : true,
                },
                saved,
              )
            }
          >
            {saved.dismissed ? 'Recall weapon' : 'Dismiss weapon'}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            setEdit({
              expected: saved,
              kind: saved?.kind ?? 'conjured',
              weapon: saved?.kind === 'bonded' ? saved.equipmentId : (saved?.weapon ?? ''),
              usePactAbility: saved?.usePactAbility,
              damageType: saved?.damageType,
            })
          }
        >
          {saved ? 'Edit pact weapon' : 'Choose pact weapon'}
        </Button>
      </div>
      <Dialog open={!!edit} onOpenChange={(open) => !open && setEdit(undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Choose pact weapon</DialogTitle>
            <DialogDescription>
              {renderEntriesToText(owner.rule.entries.slice(0, 1))}
            </DialogDescription>
          </DialogHeader>
          {edit && options && (
            <div className="grid gap-3">
              <label className="grid gap-1 text-sm">
                Weapon source
                <select
                  value={edit.kind}
                  onChange={(event) => {
                    const kind = event.target.value === 'bonded' ? 'bonded' : 'conjured'
                    selectWeapon(kind, '')
                  }}
                >
                  <option value="conjured">Conjure a weapon</option>
                  <option value="bonded">Bond an inventory weapon</option>
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                Weapon
                <select
                  value={edit.weapon}
                  onChange={(event) => selectWeapon(edit.kind, event.target.value)}
                >
                  <option value="">Choose a weapon</option>
                  {edit.kind === 'conjured'
                    ? options.forms.map((weapon) => {
                        const key = formatSpellReference(weapon.name, weapon.source)
                        return (
                          <option key={key} value={key}>
                            {weapon.name} ({weapon.source})
                          </option>
                        )
                      })
                    : options.bonds.map(({ equipment, printing }, index) => (
                        <option key={equipment.id} value={equipment.id}>
                          {printing.name} ({printing.source}, inventory item {index + 1})
                        </option>
                      ))}
                </select>
              </label>
              {edit.kind === 'bonded' && !options.bonds.length && (
                <p className="text-sm text-muted-foreground">
                  Add an eligible magic weapon as a single inventory item.
                </p>
              )}
              {owner.rule.ability && (
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!!edit.usePactAbility}
                    onChange={(event) =>
                      setEdit({ ...edit, usePactAbility: event.target.checked ? true : undefined })
                    }
                  />
                  Use {owner.rule.ability} for attacks and damage
                </label>
              )}
              {owner.rule.damageTypes.length > 0 && (
                <label className="grid gap-1 text-sm">
                  Damage type
                  <select
                    value={edit.damageType ?? ''}
                    onChange={(event) =>
                      setEdit({ ...edit, damageType: event.target.value || undefined })
                    }
                  >
                    <option value="">Normal weapon damage</option>
                    {owner.rule.damageTypes.map((type) => (
                      <option key={type} value={type}>
                        {DAMAGE_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="flex justify-between gap-2">
                {saved && (
                  <Button variant="outline" onClick={() => save(undefined)}>
                    Release weapon
                  </Button>
                )}
                <Button className="ml-auto" disabled={!edit.weapon} onClick={confirm}>
                  Save pact weapon
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}

export function PactWeaponControls({
  character,
  catalogs,
}: {
  character: Character
  catalogs?: ClassChoiceFeatureCatalogs
}) {
  if (!catalogs) return null
  return getCurrentPactWeaponOwners(character, catalogs).map((owner) => (
    <PactWeaponControl key={owner.id} character={character} catalogs={catalogs} owner={owner} />
  ))
}
