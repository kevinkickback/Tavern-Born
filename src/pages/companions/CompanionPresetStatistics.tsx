import { Footprints, Heart, Shield, Sparkle, Sword } from '@phosphor-icons/react'
import { useId } from 'react'
import { TraitTooltip } from '@/components/character/TraitTooltip'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { buildCreatureChoiceSummary } from '@/lib/5etools/creatureStatBlock'
import type { Creature5e } from '@/types/5etools'

export function CompanionPresetStatistics({ creature }: { creature?: Creature5e }) {
  const id = useId()
  const lookup = useRecursiveLookup()
  const summary = creature && buildCreatureChoiceSummary(creature)
  const stats = [
    { label: 'Armor Class', value: summary?.armorClass, Icon: Shield, accent: 'text-primary' },
    {
      label: 'Max HP',
      value: summary?.hitPoints,
      Icon: Heart,
      accent: 'text-red-800 dark:text-red-400',
    },
    {
      label: 'Movement',
      value: summary?.speed,
      Icon: Footprints,
      accent: 'text-emerald-700 dark:text-emerald-400',
    },
  ]
  const groups = [
    { label: 'Traits', entries: creature?.trait, Icon: Sparkle },
    { label: 'Actions', entries: creature?.action, Icon: Sword },
  ]

  return (
    <section aria-label="Preset statistics" className="companion-preset-panel">
      <dl className="companion-preset-stats">
        {stats.map(({ label, value, Icon, accent }) => (
          <div key={label}>
            <dt>
              <Icon aria-hidden className={`size-4 shrink-0 ${accent}`} weight="duotone" />
              {label}
            </dt>
            <dd>{value ?? '—'}</dd>
          </div>
        ))}
      </dl>
      {!creature && (
        <p className="text-xs text-muted-foreground">Choose a preset to preview its stats.</p>
      )}
      {groups.map(
        ({ entries, label, Icon }) =>
          !!entries?.length && (
            <div key={label} className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                <Icon aria-hidden className="size-4" weight="duotone" />
                {label}
              </span>
              {entries.map(({ name, entries: description }) =>
                name && description?.length ? (
                  <TraitTooltip
                    key={name}
                    name={name}
                    previewKey={`${id}-${label}-${name}`}
                    entries={description}
                    recursiveLookup={lookup}
                    dismissWithTrigger
                    className="rounded-full px-2 py-0.5 text-xs"
                  />
                ) : null,
              )}
            </div>
          ),
      )}
    </section>
  )
}
