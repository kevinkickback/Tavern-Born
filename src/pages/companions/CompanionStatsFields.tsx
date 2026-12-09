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
import { ABILITY_CATALOG_FALLBACK, SKILL_CATALOG_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { formatModifier } from '@/lib/calculations/abilityScores'
import { getAbilityModifier } from '@/lib/calculations/gameRules'
import type { CompanionStatDraft } from '@/lib/character/manualCompanionStats'
import { COMPANION_LIST_FIELDS, COMPANION_MOVEMENT_MODES } from '@/lib/schema/customCompanionSchema'
import type { CharacterCustomCompanion } from '@/types/character'
import { CompanionSizeField } from './CustomCompanionForms'

const statSections = [
  ['core', 'Core stats'],
  ['movement', 'Movement'],
  ['skills', 'Skills & senses'],
  ['defenses', 'Defenses & notes'],
] as const

export type CompanionStatSection = (typeof statSections)[number][0]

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
  section,
  onSectionChange,
  notes,
}: {
  id: string
  size: CharacterCustomCompanion['size']
  onSizeChange: (size: CharacterCustomCompanion['size']) => void
  draft: CompanionStatDraft
  defaults: CompanionStatDraft
  onChange: (draft: CompanionStatDraft) => void
  section: CompanionStatSection
  onSectionChange: (section: CompanionStatSection) => void
  notes: ReactNode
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
    accessibleLabel?: string,
  ) {
    const inputId = `${id}-${field}`
    return (
      <div key={field} className="companion-stat-control">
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
          aria-label={accessibleLabel}
          onChange={(event) => change(field, event.target.value)}
        />
      </div>
    )
  }
  const nonnegative = { min: 0, max: Number.MAX_SAFE_INTEGER }
  const modifier = { min: -99, max: 99 }
  const defenses = ['vulnerable', 'resist', 'immune', 'conditionImmune'] as const

  return (
    <div className="companion-inspector-layout companion-stat-layout">
      <h3 data-active-step-heading tabIndex={-1} className="sr-only">
        Stats
      </h3>
      <nav aria-label="Stat sections" className="companion-inspector-rail companion-stat-index">
        <h4 className="companion-inspector-overline">Stat sections</h4>
        {statSections.map(([key, title]) => (
          <button
            key={key}
            type="button"
            className="companion-inspector-nav"
            aria-current={section === key ? 'true' : undefined}
            aria-controls={`${id}-panel-${key}`}
            onClick={() => {
              onSectionChange(key)
              document.getElementById(`${id}-stats-content`)?.scrollTo(0, 0)
            }}
          >
            {title}
          </button>
        ))}
      </nav>
      <div id={`${id}-stats-content`} className="companion-inspector-body">
        <div id={`${id}-panel-core`} hidden={section !== 'core'} data-companion-panel="core">
          <section className="companion-stat-block" aria-label="Combat">
            <h4>Combat</h4>
            <div className="companion-stat-combat">
              {input('armorClass', 'Armor Class', nonnegative)}
              {input('maxHp', 'Max HP', nonnegative)}
              {input('currentHp', 'Current HP', nonnegative)}
              {input('temporaryHp', 'Temporary HP', nonnegative)}
              {input('hitDice', 'Hit Dice')}
            </div>
          </section>
          <section className="companion-stat-block" aria-label="Ability scores and saves">
            <h4>
              Ability scores &amp; saves
              <small>Blank saves use the ability modifier.</small>
            </h4>
            <div className="companion-stat-sheet">
              <div className="companion-stat-axis" aria-hidden="true">
                <span />
                <span>Score</span>
                <span>Modifier</span>
                <span>Save</span>
              </div>
              {ABILITY_CATALOG_FALLBACK.map(({ abbreviation, title }) => {
                const score = value(`abilities.${abbreviation}`)
                const bonus = score ? formatModifier(getAbilityModifier(Number(score))) : '—'
                return (
                  <section key={abbreviation} aria-label={title} className="companion-stat-ability">
                    <h5 title={title}>{abbreviation.toUpperCase()}</h5>
                    {input(
                      `abilities.${abbreviation}`,
                      'Score',
                      { min: 1, max: 99 },
                      undefined,
                      `${title} score`,
                    )}
                    <output aria-label={`${title} modifier`}>{bonus}</output>
                    {input(`saves.${abbreviation}`, 'Save', modifier, bonus, `${title} save`)}
                  </section>
                )
              })}
            </div>
          </section>
          <section className="companion-stat-block" aria-label="Creature">
            <h4>Creature</h4>
            <div className="companion-stat-creature">
              {input('creatureType', 'Creature type')}
              <CompanionSizeField id={`${id}-size`} value={size} onChange={onSizeChange} />
              {input('challenge', 'Challenge rating')}
              <div className="companion-stat-control">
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
          </section>
        </div>
        <div
          id={`${id}-panel-movement`}
          hidden={section !== 'movement'}
          data-companion-panel="movement"
        >
          <section className="companion-stat-block" aria-label="Movement">
            <h4>Movement</h4>
            <div className="companion-stat-combat">
              {COMPANION_MOVEMENT_MODES.map((mode) =>
                input(`movement.${mode}`, `${titleCase(mode)} (ft.)`, nonnegative),
              )}
            </div>
          </section>
        </div>
        <div id={`${id}-panel-skills`} hidden={section !== 'skills'} data-companion-panel="skills">
          <section className="companion-stat-block" aria-label="Senses and languages">
            <h4>
              Senses &amp; languages <small>Separate entries with commas.</small>
            </h4>
            <div className="companion-stat-pair">
              {input('senses', COMPANION_LIST_FIELDS.senses)}
              {input('languages', COMPANION_LIST_FIELDS.languages)}
            </div>
          </section>
          <section className="companion-stat-block" aria-label="Skills">
            <h4>
              Skill proficiencies <small>Enter a modifier for each proficient skill.</small>
            </h4>
            <div className="companion-stat-skills">
              {SKILL_CATALOG_FALLBACK.map(({ name }) =>
                input(`skills.${name}`, titleCase(name), modifier),
              )}
            </div>
          </section>
        </div>
        <div
          id={`${id}-panel-defenses`}
          hidden={section !== 'defenses'}
          data-companion-panel="defenses"
        >
          <section className="companion-stat-block" aria-label="Defenses">
            <h4>
              Defenses <small>Separate entries with commas.</small>
            </h4>
            <div className="companion-stat-pair">
              {defenses.map((field) => input(field, COMPANION_LIST_FIELDS[field]))}
            </div>
          </section>
          <section className="companion-stat-block" aria-label="Companion notes">
            {notes}
          </section>
        </div>
      </div>
    </div>
  )
}
