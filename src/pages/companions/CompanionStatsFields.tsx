import type { ReactNode } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { WorkspacePaneHeader } from '@/components/workspace/WorkspacePaneHeader'
import { ABILITY_CATALOG_FALLBACK, SKILL_CATALOG_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { formatModifier } from '@/lib/calculations/abilityScores'
import { getAbilityModifier } from '@/lib/calculations/gameRules'
import type { CompanionStatDraft } from '@/lib/character/manualCompanionStats'
import { COMPANION_LIST_FIELDS, COMPANION_MOVEMENT_MODES } from '@/lib/schema/customCompanionSchema'
import type { CharacterCustomCompanion } from '@/types/character'
import { CompanionSizeField } from './CustomCompanionForms'

function StatsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="companion-stat-section">
      <WorkspacePaneHeader title={title} />
      <div className="companion-stat-section-body">{children}</div>
    </section>
  )
}

function titleCase(value: string) {
  return value.replace(/(^| )\p{L}/gu, (letter) => letter.toUpperCase())
}

export function CompanionStatsFields({
  id,
  size,
  onSizeChange,
  draft,
  defaults,
  onChange,
}: {
  id: string
  size: CharacterCustomCompanion['size']
  onSizeChange: (size: CharacterCustomCompanion['size']) => void
  draft: CompanionStatDraft
  defaults: CompanionStatDraft
  onChange: (draft: CompanionStatDraft) => void
}) {
  type Field = keyof CompanionStatDraft
  function defaultValue(field: Field) {
    return field === 'currentHp' ? draft.maxHp || defaults.maxHp : defaults[field]
  }
  function value(field: Field) {
    return draft[field] ?? defaultValue(field) ?? ''
  }
  function change(field: Field, next: string) {
    onChange({ ...draft, [field]: next === (defaultValue(field) ?? '') ? undefined : next })
  }
  function input(
    field: Field,
    label: string,
    bounds?: { min: number; max: number },
    placeholder?: string,
  ) {
    const inputId = `${id}-${field}`
    return (
      <div key={field} className="min-w-0 space-y-2">
        <Label htmlFor={inputId}>{label}</Label>
        <Input
          id={inputId}
          type={bounds ? 'number' : 'text'}
          min={bounds?.min}
          max={bounds?.max}
          maxLength={
            bounds
              ? undefined
              : field === 'challenge'
                ? 32
                : field in COMPANION_LIST_FIELDS
                  ? 640
                  : 60
          }
          value={value(field)}
          placeholder={placeholder}
          onChange={(event) => change(field, event.target.value)}
        />
      </div>
    )
  }
  const nonnegative = { min: 0, max: Number.MAX_SAFE_INTEGER }
  const modifier = { min: -99, max: 99 }
  const listFields = Object.keys(COMPANION_LIST_FIELDS) as (keyof typeof COMPANION_LIST_FIELDS)[]

  return (
    <div className="companion-stat-sections">
      <div className="companion-stat-pair">
        <StatsSection title="Creature">
          <div className="companion-stat-inputs">
            {input('creatureType', 'Creature type')}
            <CompanionSizeField id={`${id}-size`} value={size} onChange={onSizeChange} />
            {input('challenge', 'Challenge rating')}
            <div className="space-y-2">
              <Label htmlFor={`${id}-ruleset`}>Ruleset</Label>
              <Select value={value('ruleset')} onValueChange={(next) => change('ruleset', next)}>
                <SelectTrigger id={`${id}-ruleset`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2014">2014</SelectItem>
                  <SelectItem value="2024">2024</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </StatsSection>
        <StatsSection title="Combat">
          <div className="companion-stat-inputs">
            {input('armorClass', 'Armor Class', nonnegative)}
            {input('hitDice', 'Hit Dice')}
            {input('maxHp', 'Max HP', nonnegative)}
            {input('currentHp', 'Current HP', nonnegative)}
            {input('temporaryHp', 'Temporary HP', nonnegative)}
          </div>
        </StatsSection>
      </div>
      <StatsSection title="Movement">
        <div className="companion-stat-movement">
          {COMPANION_MOVEMENT_MODES.map((mode) =>
            input(`movement.${mode}`, `${titleCase(mode)} (ft.)`, nonnegative),
          )}
        </div>
      </StatsSection>
      <StatsSection title="Ability scores and saves">
        <div className="companion-stat-abilities">
          {ABILITY_CATALOG_FALLBACK.map(({ abbreviation, title }) => {
            const score = value(`abilities.${abbreviation}`)
            const bonus = score ? formatModifier(getAbilityModifier(Number(score))) : '—'
            return (
              <section aria-label={title} key={abbreviation} className="companion-stat-ability">
                <h4 className="flex items-center justify-between gap-2 text-sm font-semibold">
                  {title} <span className="text-primary">{bonus}</span>
                </h4>
                <div className="grid grid-cols-2 gap-2">
                  {input(`abilities.${abbreviation}`, 'Score', { min: 1, max: 99 })}
                  {input(`saves.${abbreviation}`, 'Save', modifier, bonus)}
                </div>
              </section>
            )
          })}
        </div>
      </StatsSection>
      <StatsSection title="Skill proficiencies">
        <p className="text-sm text-muted-foreground">Enter a modifier for each proficient skill.</p>
        <div className="companion-stat-skills">
          {SKILL_CATALOG_FALLBACK.map(({ name }) =>
            input(`skills.${name}`, titleCase(name), modifier),
          )}
        </div>
      </StatsSection>
      <StatsSection title="Senses, languages, and defenses">
        <p className="text-sm text-muted-foreground">Separate entries with commas.</p>
        <div className="companion-stat-inputs">
          {listFields.map((field) => input(field, COMPANION_LIST_FIELDS[field]))}
        </div>
      </StatsSection>
    </div>
  )
}
