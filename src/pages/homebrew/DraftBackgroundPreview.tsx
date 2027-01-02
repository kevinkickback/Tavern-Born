import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { homebrewBackgroundFields } from '@/lib/5etools/homebrewOrigins'
import { asObject } from '@/lib/5etools/parsers/shared'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { exactStartingItemUid } from '@/lib/5etools/startingEquipmentIdentity'
import { formatBackgroundAbilityPatterns } from '@/lib/calculations/abilityScoreDisplay'
import { getBackgroundAbilityData } from '@/lib/calculations/abilityScores'
import { formatCopperValue } from '@/lib/calculations/currency'
import { cn } from '@/lib/utils'
import { draftProficiencyDescription } from './draftOriginPreview'
import { first, str } from './EditorFields'

function displayEquipment(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.flatMap((block) =>
    Object.entries(asObject(block)).flatMap(([option, entries]) => {
      if (!Array.isArray(entries)) return []
      const labels = entries.flatMap((entry) => {
        const item = asObject(entry)
        const uid = typeof entry === 'string' ? entry : str(item.item)
        const ref = exactStartingItemUid(uid)
        const name = str(item.displayName) || ref?.name || str(item.special)
        if (name) {
          const quantity = typeof item.quantity === 'number' ? `${item.quantity} × ` : ''
          const contents =
            typeof item.containsValue === 'number'
              ? ` (contains ${formatCopperValue(item.containsValue)})`
              : ''
          return [quantity + name + contents]
        }
        return typeof item.value === 'number' ? [formatCopperValue(item.value)] : []
      })
      return labels.length
        ? [option === '_' ? labels.join(', ') : `${option}: ${labels.join(', ')}`]
        : []
    }),
  )
}

export function DraftBackgroundPreview({
  row,
  edition,
}: {
  row: Record<string, unknown>
  edition: '2014' | '2024'
}) {
  const lookup = useRawRecursiveLookup()
  const feat = first(row.feats)
  const [featName, featSource] = (Object.keys(feat)[0] ?? '').split('|')
  const parsedAbility = homebrewBackgroundFields.ability.safeParse(row.ability)
  const abilities = formatBackgroundAbilityPatterns(
    getBackgroundAbilityData({ ability: parsedAbility.data }),
  )
  const grants = [
    ['Ability score increases', abilities.join(' or ')],
    [
      'Origin feat',
      feat.anyFromCategory
        ? 'Player chooses an Origin feat'
        : featName && `${featName} (${featSource})`,
    ],
    [
      'Skill proficiencies',
      draftProficiencyDescription(
        'skills',
        homebrewBackgroundFields.skillProficiencies.safeParse(row.skillProficiencies).data,
      ),
    ],
    [
      'Tool proficiencies',
      draftProficiencyDescription(
        'tools',
        homebrewBackgroundFields.toolProficiencies.safeParse(row.toolProficiencies).data,
      ),
    ],
    [
      'Languages',
      draftProficiencyDescription(
        'languages',
        homebrewBackgroundFields.languageProficiencies.safeParse(row.languageProficiencies).data,
      ),
    ],
    ['Starting equipment', displayEquipment(row.startingEquipment).join(' · ')],
  ].filter(([, value]) => value)
  return (
    <article className={cn(rulesPreviewCardClass, 'border-border')}>
      <GenericRulesPreviewContent
        title={str(row.name) || 'Untitled background'}
        subtitle={[`${edition} Background`, str(row.source), formatSourcePage(row.page)]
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
        {Array.isArray(row.entries) && row.entries.length > 0 ? (
          <GameContent
            entry={row.entries}
            className={rulesPreviewProseClass}
            recursiveLookup={lookup}
          />
        ) : (
          <p className="text-xs italic text-muted-foreground">No description available.</p>
        )}
      </GenericRulesPreviewContent>
    </article>
  )
}
