import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import type { getArcaneWarriorReplacementOptions } from '@/lib/character/arcanaFeatCasting'
import type { ArcaneWarriorReplacementRequest } from '@/lib/character/commands/arcaneWarriorReplacement'
import { getFeatOptionOwnerKey } from '@/lib/character/commands/featCommandIdentity'

const keep = 'keep'
const choiceKey = (ownerKey: string, reference: string) => JSON.stringify([ownerKey, reference])

function spellLabel(reference: string) {
  const { name, source } = parseSpellReference(reference)
  return `${name} (${source})`
}

export function ArcaneWarriorReplacementFields({
  options,
  value,
  onChange,
}: {
  options: ReturnType<typeof getArcaneWarriorReplacementOptions>
  value?: ArcaneWarriorReplacementRequest
  onChange: (next?: ArcaneWarriorReplacementRequest) => void
}) {
  const outgoing = options.flatMap((owner) => {
    const ownerKey = getFeatOptionOwnerKey(owner.target)
    return ownerKey
      ? owner.cantrips.map((from) => ({
          ownerKey,
          from,
          incoming: owner.incoming,
          label: owner.label,
        }))
      : []
  })
  const selected = outgoing.find(
    (row) => row.ownerKey === value?.ownerKey && row.from === value.from,
  )
  const replacementKey = value ? choiceKey(value.ownerKey, value.from) : keep
  return (
    <div className="space-y-2">
      <Select
        value={replacementKey}
        onValueChange={(key) => {
          const next = outgoing.find(({ ownerKey, from }) => choiceKey(ownerKey, from) === key)
          onChange(next && { ownerKey: next.ownerKey, from: next.from, to: '' })
        }}
      >
        <SelectTrigger aria-label="Arcane Warrior cantrip to replace">
          <SelectValue placeholder="Choose a current cantrip" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={keep}>Keep current cantrips</SelectItem>
          {outgoing.map(({ ownerKey, from, label }) => (
            <SelectItem key={choiceKey(ownerKey, from)} value={choiceKey(ownerKey, from)}>
              {spellLabel(from)}
              {options.length > 1 ? ` · ${label}` : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {selected && value && (
        <Select value={value.to} onValueChange={(to) => onChange({ ...value, to })}>
          <SelectTrigger aria-label="New Arcane Warrior cantrip">
            <SelectValue placeholder="Choose a Wizard cantrip" />
          </SelectTrigger>
          <SelectContent>
            {selected.incoming.map((reference) => (
              <SelectItem key={reference} value={reference}>
                {spellLabel(reference)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}
