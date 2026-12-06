import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { getOptionalFeatureFollowUp } from '@/lib/character/optionalFeatureChoices'
import type { OptionalFeatureFollowUpSelection } from '@/types/feat'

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
  const { parent, pool, rule } = followUp
  const choices = value?.choices ?? []
  const change = (patch: Partial<Omit<OptionalFeatureFollowUpSelection, 'parent'>>) =>
    onChange({ parent, choices, ability: value?.ability, ...patch })
  return (
    <div className="space-y-2">
      <Select
        value={pool.some(({ reference }) => reference === choices[0]) ? choices[0] : ''}
        onValueChange={(choice) => change({ choices: [choice] })}
      >
        <SelectTrigger aria-label={`${label} maneuver`}>
          <SelectValue placeholder="Choose a maneuver" />
        </SelectTrigger>
        <SelectContent>
          {pool.map(({ name, reference, source }) => (
            <SelectItem key={reference} value={reference}>
              {name} ({source})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
