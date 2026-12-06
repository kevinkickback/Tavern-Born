import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import type { MagicInitiateReplacementRequest } from '@/lib/character/commands/magicInitiateReplacement'
import type { getMagicInitiateReplacementChoices } from '@/lib/character/coreFeatCasting'

function spellLabel(reference: string) {
  const { name, source } = parseSpellReference(reference)
  return `${name} (${source})`
}

export function MagicInitiateReplacementFields({
  options,
  value,
  onChange,
}: {
  options: ReturnType<typeof getMagicInitiateReplacementChoices>
  value: readonly MagicInitiateReplacementRequest[]
  onChange: (next: MagicInitiateReplacementRequest[]) => void
}) {
  return options.map(({ focusKey, list, optionsByLevel }) => {
    const selected = value.find(({ ownerKey }) => ownerKey === focusKey)
    const rank = optionsByLevel.find(
      ({ outgoing }) => !!selected && outgoing.includes(selected.from),
    )
    const update = (from?: string, to = '') =>
      onChange([
        ...value.filter(({ ownerKey }) => ownerKey !== focusKey),
        ...(from ? [{ ownerKey: focusKey, from, to }] : []),
      ])
    return (
      <div className="space-y-2" key={focusKey}>
        <p className="text-sm font-medium">Magic Initiate ({list})</p>
        <Select
          value={selected?.from ?? 'keep'}
          onValueChange={(from) => update(from === 'keep' ? undefined : from)}
        >
          <SelectTrigger aria-label={`Magic Initiate (${list}) spell to replace`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="keep">Keep current spells</SelectItem>
            {optionsByLevel.flatMap(({ outgoing }) =>
              outgoing.map((reference) => (
                <SelectItem key={reference} value={reference}>
                  {spellLabel(reference)}
                </SelectItem>
              )),
            )}
          </SelectContent>
        </Select>
        {selected && rank && (
          <Select value={selected.to} onValueChange={(to) => update(selected.from, to)}>
            <SelectTrigger aria-label={`New Magic Initiate (${list}) spell`}>
              <SelectValue
                placeholder={rank.spellLevel === 0 ? 'Choose a cantrip' : 'Choose a level 1 spell'}
              />
            </SelectTrigger>
            <SelectContent>
              {rank.incoming.map((reference) => (
                <SelectItem key={reference} value={reference}>
                  {spellLabel(reference)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
    )
  })
}
