import { CopiedRitualFields } from '@/components/modals/RitualBookEditor'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import {
  type getOptionalFeatureFollowUp,
  getOptionalFeatureRitualCopyPool,
} from '@/lib/character/optionalFeatureChoices'
import type { OptionalFeatureFollowUpSelection } from '@/types/feat'

function FollowUpPick({
  label,
  placeholder,
  pool,
  value,
  selected,
  onChange,
}: {
  label: string
  placeholder: string
  pool: readonly { reference: string; name: string; source: string }[]
  value?: string
  selected: readonly string[]
  onChange: (value: string) => void
}) {
  const current =
    value &&
    pool.find(({ reference }) => getSpellReferenceKey(reference) === getSpellReferenceKey(value))
  return (
    <Select value={current ? current.reference : ''} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {pool.map(({ name, reference, source }) => (
          <SelectItem
            key={reference}
            value={reference}
            disabled={selected.some(
              (other) => other && getSpellNameKey(other) === getSpellNameKey(name),
            )}
          >
            {name} ({source})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function OptionalFeatureFollowUpFields({
  label,
  followUp,
  value,
  onChange,
}: {
  label: string
  followUp: NonNullable<ReturnType<typeof getOptionalFeatureFollowUp>>
  value?: OptionalFeatureFollowUpSelection
  onChange: (value: OptionalFeatureFollowUpSelection) => void
}) {
  const { parent } = followUp
  const choices = value?.choices ?? []
  const change = (patch: Partial<Omit<OptionalFeatureFollowUpSelection, 'parent'>>) =>
    onChange({ ...value, parent, choices, ...patch })
  if (followUp.kind === 'invocation-spells') {
    let start = 0
    const transcription = followUp.usage === 'ritual' && followUp.transcription
    return (
      <div className="space-y-2">
        {followUp.groups.flatMap((group) => {
          const first = start
          start += group.count
          return Array.from({ length: group.count }, (_, index) => first + index).map((slot) => (
            <FollowUpPick
              key={`${group.label} ${slot + 1}`}
              label={`${label} ${group.label} ${slot - first + 1}`}
              placeholder={`Choose ${group.label.toLowerCase()}`}
              pool={group.pool}
              value={choices[slot]}
              selected={choices.filter((_, index) => index !== slot)}
              onChange={(reference) => {
                const next = [...choices]
                next[slot] = reference
                const retained = value?.copiedRituals?.filter(
                  (copy) => getSpellNameKey(copy) !== getSpellNameKey(reference),
                )
                change({ choices: next, copiedRituals: retained?.length ? retained : undefined })
              }}
            />
          ))
        })}
        {transcription && (
          <CopiedRitualFields
            pool={getOptionalFeatureRitualCopyPool(followUp, choices)}
            copies={value?.copiedRituals ?? []}
            hoursPerRank={transcription.hoursPerLevel}
            goldPerRank={transcription.goldPerLevel}
            onChange={(copies) => change({ copiedRituals: copies.length ? copies : undefined })}
          />
        )}
      </div>
    )
  }
  const { pool, rule } = followUp
  return (
    <div className="space-y-2">
      <FollowUpPick
        label={`${label} maneuver`}
        placeholder="Choose a maneuver"
        pool={pool}
        value={choices[0]}
        selected={[]}
        onChange={(choice) => change({ choices: [choice] })}
      />
      <Select
        value={value?.ability}
        onValueChange={(ability) => {
          const current = rule.abilities.find((entry) => entry === ability)
          if (current) change({ ability: current })
        }}
      >
        <SelectTrigger aria-label={`${label} maneuver save DC ability`}>
          <SelectValue placeholder="Choose the maneuver save DC ability" />
        </SelectTrigger>
        <SelectContent>
          {rule.abilities.map((ability) => (
            <SelectItem value={ability} key={ability}>
              {ability === 'str' ? 'Strength' : 'Dexterity'}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
