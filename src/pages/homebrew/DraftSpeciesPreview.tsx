import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { homebrewSpeciesFields } from '@/lib/5etools/homebrewOrigins'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { formatAbilityBonus, formatAbilityChoice } from '@/lib/calculations/abilityScoreDisplay'
import {
  getRaceAbilityData,
  getRaceAbilityDistributionIndices,
} from '@/lib/calculations/abilityScores'
import {
  getDamageTraitDisplay,
  getDarkvisionDisplay,
  getRaceSizeOptions,
  getSpeedDisplay,
  RACE_SIZE_LABELS,
} from '@/lib/calculations/raceUtils'
import { cn } from '@/lib/utils'
import type { Race5e } from '@/types/5etools'
import { draftProficiencyDescription } from './draftOriginPreview'
import { str } from './EditorFields'
import { readSpeciesSpellGrants } from './SpeciesSpellEditor'

export function DraftSpeciesPreview({
  row,
  edition,
}: {
  row: Record<string, unknown>
  edition: '2014' | '2024'
}) {
  const lookup = useRawRecursiveLookup()
  const name = str(row.name) || 'Untitled species'
  const source = str(row.source)
  const speed = homebrewSpeciesFields.speed.safeParse(row.speed).data
  const darkvision = homebrewSpeciesFields.darkvision.safeParse(row.darkvision).data
  const size = homebrewSpeciesFields.size.safeParse(row.size).data
  const ability = homebrewSpeciesFields.ability.safeParse(row.ability).data
  const species: Race5e = { name, source, speed, darkvision, size }
  const baseAbility = { ability, homebrewAbilityDistributions: true as const }
  const adjustments = ability
    ? getRaceAbilityDistributionIndices(baseAbility).map((index) => {
        const { fixed, choices } = getRaceAbilityData(baseAbility, undefined, index)
        return [
          ...fixed.map(({ ability, value }) => formatAbilityBonus(ability, value)),
          ...choices.map(({ from, count, amount }) => formatAbilityChoice(count, from, amount)),
        ].join(', ')
      })
    : []
  const grants = [
    [
      'Size',
      size === undefined && row.raceName
        ? 'Inherited from parent'
        : getRaceSizeOptions(species)
            .map((option) => RACE_SIZE_LABELS[option])
            .join(' or '),
    ],
    ['Speed', speed === undefined ? '' : getSpeedDisplay(species)],
    ['Darkvision', darkvision === undefined ? '' : getDarkvisionDisplay(species)],
    ['Ability adjustments', adjustments.filter(Boolean).join(' or ')],
    [
      'Damage resistances',
      row.resist
        ? getDamageTraitDisplay(homebrewSpeciesFields.resist.safeParse(row.resist).data)
        : '',
    ],
    [
      'Damage immunities',
      row.immune
        ? getDamageTraitDisplay(homebrewSpeciesFields.immune.safeParse(row.immune).data)
        : '',
    ],
    [
      'Condition immunities',
      row.conditionImmune
        ? getDamageTraitDisplay(
            homebrewSpeciesFields.conditionImmune.safeParse(row.conditionImmune).data,
          )
        : '',
    ],
    [
      'Skill proficiencies',
      draftProficiencyDescription(
        'skills',
        homebrewSpeciesFields.skillProficiencies.safeParse(row.skillProficiencies).data,
      ),
    ],
    [
      'Tool proficiencies',
      draftProficiencyDescription(
        'tools',
        homebrewSpeciesFields.toolProficiencies.safeParse(row.toolProficiencies).data,
      ),
    ],
    [
      'Languages',
      draftProficiencyDescription(
        'languages',
        homebrewSpeciesFields.languageProficiencies.safeParse(row.languageProficiencies).data,
      ),
    ],
    [
      'Armor training',
      draftProficiencyDescription(
        'armor',
        homebrewSpeciesFields.armorProficiencies.safeParse(row.armorProficiencies).data,
      ),
    ],
    [
      'Weapon training',
      draftProficiencyDescription(
        'weapons',
        homebrewSpeciesFields.weaponProficiencies.safeParse(row.weaponProficiencies).data,
      ),
    ],
  ].filter(([, value]) => value)
  return (
    <article className={cn(rulesPreviewCardClass, 'border-border')}>
      <GenericRulesPreviewContent
        title={name}
        subtitle={[
          str(row.raceName)
            ? `${edition} Subspecies of ${str(row.raceName)}`
            : `${edition} Species`,
          source,
          formatSourcePage(row.page),
        ]
          .filter(Boolean)
          .join(' • ')}
        scrollable={false}
      >
        {!!grants.length && (
          <dl className="mb-3 grid gap-1">
            {grants.map(([label, value]) => (
              <div key={label}>
                <dt className="inline font-semibold">{label}</dt>{' '}
                <dd className="inline">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {readSpeciesSpellGrants(row.additionalSpells)?.grants.map((grant) => (
          <p key={grant.reference}>
            <GameContent entry={`{@spell ${grant.reference}}`} recursiveLookup={lookup} />
            {' · Level '}
            {Math.max(1, grant.level)}
            {' · '}
            {grant.daily ? 'Once per long rest' : 'At will'}
          </p>
        ))}
        {Array.isArray(row.entries) && row.entries.length > 0 ? (
          <GameContent
            entry={row.entries}
            className={rulesPreviewProseClass}
            recursiveLookup={lookup}
          />
        ) : (
          <p className="text-xs italic text-muted-foreground">No traits added yet.</p>
        )}
      </GenericRulesPreviewContent>
    </article>
  )
}
