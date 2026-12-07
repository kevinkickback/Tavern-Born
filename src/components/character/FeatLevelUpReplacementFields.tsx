import { OptionalFeatureFollowUpFields } from '@/components/character/OptionalFeatureFollowUpFields'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getSpellReferenceKey, parseSpellReference } from '@/lib/calculations/spellIdentity'
import type {
  FeatLevelUpReplacementRequest,
  getFeatLevelUpReplacementChoices,
} from '@/lib/character/commands/featLevelUpReplacement'

function referenceLabel(reference: string) {
  const { name, source } = parseSpellReference(reference)
  return `${name} (${source})`
}

export function FeatLevelUpReplacementFields({
  options,
  value,
  onChange,
}: {
  options: ReturnType<typeof getFeatLevelUpReplacementChoices>
  value: readonly FeatLevelUpReplacementRequest[]
  onChange: (next: FeatLevelUpReplacementRequest[]) => void
}) {
  return options.map(({ focusKey, label, noun, groups }) => {
    const selected = value.find(({ ownerKey }) => ownerKey === focusKey)
    const group = groups.find(({ outgoing }) => !!selected && outgoing.includes(selected.from))
    const followUp = selected?.to && group?.followUps?.get(getSpellReferenceKey(selected.to))
    const update = (from?: string, to = '') =>
      onChange([
        ...value.filter(({ ownerKey }) => ownerKey !== focusKey),
        ...(from ? [{ ownerKey: focusKey, from, to }] : []),
      ])
    return (
      <div className="space-y-2" key={focusKey}>
        <p className="text-sm font-medium">{label}</p>
        <Select
          value={selected?.from ?? 'keep'}
          onValueChange={(from) => update(from === 'keep' ? undefined : from)}
        >
          <SelectTrigger aria-label={`${label} ${noun} to replace`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="keep">
              Keep current {noun === 'spell' ? 'spells' : 'options'}
            </SelectItem>
            {groups.flatMap(({ outgoing }) =>
              outgoing.map((reference) => (
                <SelectItem key={reference} value={reference}>
                  {referenceLabel(reference)}
                </SelectItem>
              )),
            )}
          </SelectContent>
        </Select>
        {selected && group && (
          <Select value={selected.to} onValueChange={(to) => update(selected.from, to)}>
            <SelectTrigger aria-label={`New ${label} ${noun}`}>
              <SelectValue placeholder={group.placeholder} />
            </SelectTrigger>
            <SelectContent>
              {group.incoming.map((reference) => (
                <SelectItem key={reference} value={reference}>
                  {referenceLabel(reference)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {selected && followUp && (
          <OptionalFeatureFollowUpFields
            label={label}
            followUp={followUp}
            value={selected.followUp}
            onChange={(next) =>
              onChange(
                value.map((row) => (row.ownerKey === focusKey ? { ...row, followUp: next } : row)),
              )
            }
          />
        )}
      </div>
    )
  })
}
