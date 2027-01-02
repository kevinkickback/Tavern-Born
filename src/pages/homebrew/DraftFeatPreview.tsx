import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { featCategoryToFull } from '@/lib/5etools/classData'
import { getFixedHomebrewFeatProficiencies } from '@/lib/5etools/homebrewChoiceRules'
import { asObject } from '@/lib/5etools/parsers/shared'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { ABILITY_ABBREV_ORDER, ABILITY_ABBREV_TO_TITLE } from '@/lib/calculations/abilityNames'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { cn } from '@/lib/utils'
import { first, str } from './EditorFields'

type Row = Record<string, unknown>

function scoresText(row: Row, format: (name: string, amount: number) => string) {
  return ABILITY_ABBREV_ORDER.flatMap((key) => {
    const amount = row[key]
    return typeof amount === 'number' ? [format(ABILITY_ABBREV_TO_TITLE[key], amount)] : []
  })
}

function prerequisiteText(value: unknown) {
  if (!Array.isArray(value)) return ''
  return value
    .map((entry) => {
      const row = asObject(entry)
      const scores = Array.isArray(row.ability)
        ? row.ability.map((group) =>
            scoresText(asObject(group), (name, amount) => `${name} ${amount}+`).join(' and '),
          )
        : []
      const proficiencies = Array.isArray(row.proficiency)
        ? row.proficiency
            .map((value) =>
              Object.entries(asObject(value))
                .flatMap(([kind, value]) =>
                  kind === 'armor' && typeof value === 'string'
                    ? [value === 'shield' ? 'shields' : `${value} armor`]
                    : kind === 'weapon' && typeof value === 'string'
                      ? [`${value} weapons`]
                      : [],
                )
                .join(' and '),
            )
            .filter(Boolean)
        : []
      const terms = [
        typeof row.level === 'number' && `Level ${row.level}+`,
        scores.length > 1 ? `(${scores.join(' or ')})` : scores[0],
        row.spellcasting && 'Spellcasting ability',
        row.spellcasting2020 && 'Spellcasting or Pact Magic feature',
        row.spellcastingFeature && 'Spellcasting feature',
        proficiencies.length > 0 &&
          `Proficiency with ${proficiencies.length > 1 ? `(${proficiencies.join(' or ')})` : proficiencies[0]}`,
        typeof row.other === 'string' && row.other,
      ].filter(Boolean)
      const text = terms.join(' and ')
      return value.length > 1 && terms.length > 1 ? `(${text})` : text
    })
    .filter(Boolean)
    .join(' or ')
}

export function DraftFeatPreview({ row }: { row: Row }) {
  const lookup = useRawRecursiveLookup()
  const ability = first(row.ability)
  const choice = asObject(ability.choose)
  const from = choice.from
  const bonuses = Array.isArray(from)
    ? from.length > 0 &&
      `+${choice.amount ?? 1} to one of ${ABILITY_ABBREV_ORDER.filter((key) => from.includes(key))
        .map((key) => ABILITY_ABBREV_TO_TITLE[key])
        .join(', ')}`
    : scoresText(ability, (name, amount) => `+${amount} ${name}`).join(', ')
  const training = getFixedHomebrewFeatProficiencies({
    ...row,
    name: str(row.name),
    source: str(row.source),
  }).flatMap(({ domain, name }) =>
    domain === 'armor'
      ? [name === 'shield' ? 'Shields' : `${formatProficiencyLabel(name)} armor`]
      : domain === 'weapons'
        ? [
            ['simple', 'martial'].includes(name)
              ? `${formatProficiencyLabel(name)} weapons`
              : formatProficiencyLabel(name),
          ]
        : [],
  )
  const prerequisites = prerequisiteText(row.prerequisite)
  const source = str(row.source)
  return (
    <article className={cn(rulesPreviewCardClass, 'border-border')}>
      <GenericRulesPreviewContent
        title={str(row.name) || 'Untitled feat'}
        subtitle={[
          row.category ? featCategoryToFull(str(row.category)) : 'Feat',
          source &&
            `${source}${formatSourcePage(row.page) ? ` ${formatSourcePage(row.page)}` : ''}`,
        ]
          .filter(Boolean)
          .join(' • ')}
        scrollable={false}
      >
        {prerequisites && (
          <p>
            <strong>Prerequisites</strong> {prerequisites}
          </p>
        )}
        {bonuses && (
          <p>
            <strong>Ability score increase</strong> {bonuses} (maximum {String(ability.max ?? 20)})
          </p>
        )}
        {!!training.length && (
          <p>
            <strong>Training</strong> {training.join(', ')}
          </p>
        )}
        {row.repeatable === true && <p>Repeatable</p>}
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
