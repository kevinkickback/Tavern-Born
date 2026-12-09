import {
  Binoculars,
  Crosshair,
  Footprints,
  PawPrint,
  ShieldCheck,
  Sword,
} from '@phosphor-icons/react'
import type { AriaAttributes, ReactNode } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ABILITY_CATALOG_FALLBACK, SKILL_CATALOG_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { formatModifier } from '@/lib/calculations/abilityScores'
import {
  type CompanionSaveTraining,
  changeManualCompanionSaveProficiency,
  getEarnedCompanionSave,
  getManualCompanionProficiency,
  getManualCompanionSave,
} from '@/lib/character/companionSavingThrows'
import type { CompanionStatDraft } from '@/lib/character/manualCompanionStats'
import { COMPANION_LIST_FIELDS, COMPANION_MOVEMENT_MODES } from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { CharacterCustomCompanion } from '@/types/character'
import { CompanionSizeField } from './CustomCompanionForms'

const statSections = [
  ['core', 'Core stats', Crosshair],
  ['movement', 'Movement', Footprints],
  ['skills', 'Skills & senses', Binoculars],
  ['defenses', 'Defenses & notes', ShieldCheck],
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
  fieldError,
  onFieldChange,
  source,
  frozenSource,
  saveTraining,
  onSaveTrainingChange,
  section,
  onSectionChange,
  notes,
  earned,
  onReset,
  scaling,
}: {
  id: string
  size: CharacterCustomCompanion['size']
  onSizeChange: (size: CharacterCustomCompanion['size']) => void
  draft: CompanionStatDraft
  defaults: CompanionStatDraft
  onChange: (draft: CompanionStatDraft) => void
  fieldError: (id: string) => AriaAttributes
  onFieldChange: (id: string) => void
  source?: Creature5e
  frozenSource?: boolean
  saveTraining: CompanionSaveTraining
  onSaveTrainingChange: (training: CompanionSaveTraining) => void
  section: CompanionStatSection
  onSectionChange: (section: CompanionStatSection) => void
  notes: ReactNode
  earned?: { proficiency: number; bondProficiency: number }
  onReset?: () => void
  scaling?: ReactNode
}) {
  type Field = keyof CompanionStatDraft
  function defaultValue(field: Field) {
    return defaults[field]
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
        <div className="flex flex-wrap items-center justify-between gap-x-1">
          <Label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
            {label}
          </Label>
          {earned &&
            draft[field] !== undefined &&
            field !== 'currentHp' &&
            field !== 'temporaryHp' && (
              <button
                type="button"
                className="text-xs text-primary"
                aria-label={`Reset ${accessibleLabel ?? label}`}
                onClick={() => {
                  onChange({ ...draft, [field]: undefined })
                  onFieldChange(inputId)
                  requestAnimationFrame(() => document.getElementById(inputId)?.focus())
                }}
              >
                Reset
              </button>
            )}
        </div>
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
          {...fieldError(inputId)}
          onChange={(event) => change(field, event.target.value)}
        />
      </div>
    )
  }
  const nonnegative = { min: 0, max: Number.MAX_SAFE_INTEGER }
  const modifier = { min: -99, max: 99 }
  const defenses = ['vulnerable', 'resist', 'immune', 'conditionImmune'] as const
  const frozenBonus = frozenSource ? source?.pb : undefined
  const { bonus, hasRating } = getManualCompanionProficiency(value('challenge'), frozenBonus)
  const proficiencyBonus = earned?.proficiency ?? bonus
  const readSave = earned || frozenSource ? getEarnedCompanionSave : getManualCompanionSave

  return (
    <div className="companion-inspector-layout companion-stat-layout">
      <h3 data-active-step-heading tabIndex={-1} className="sr-only">
        Stats
      </h3>
      <nav aria-label="Stat sections" className="companion-inspector-rail companion-stat-index">
        <h4 className="companion-inspector-overline">Stat sections</h4>
        {statSections.map(([key, title, Icon]) => (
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
            <Icon aria-hidden />
            {title}
          </button>
        ))}
        {onReset && (
          <button type="button" className="companion-inspector-nav" onClick={onReset}>
            Reset stats to source
          </button>
        )}
      </nav>
      <div id={`${id}-stats-content`} className="companion-inspector-body">
        <div id={`${id}-panel-core`} hidden={section !== 'core'} data-companion-panel="core">
          <section className="companion-stat-block" aria-label="Combat">
            <h4>
              <Sword aria-hidden /> Combat
            </h4>
            <div className="companion-stat-combat">
              {input('armorClass', 'Armor Class', nonnegative)}
              {input('maxHp', 'Max HP', nonnegative)}
              {input('currentHp', 'Current HP', nonnegative)}
              {input('temporaryHp', 'Temporary HP', nonnegative)}
              {input('hitDice', 'Hit Dice')}
            </div>
            {value('currentHp') &&
              value('maxHp') &&
              Number(value('currentHp')) > Number(value('maxHp')) && (
                <p role="status" className="text-sm text-muted-foreground">
                  Current HP exceeds the maximum. Review the value before printing.
                </p>
              )}
          </section>
          {scaling}
          <section className="companion-stat-block" aria-label="Ability scores and saves">
            <h4>
              <ShieldCheck aria-hidden /> Ability scores &amp; saves
              <small>
                Proficient saves add {formatModifier(proficiencyBonus)}
                {earned
                  ? ' from the owner'
                  : frozenBonus !== undefined
                    ? ' from the snapshot'
                    : hasRating
                      ? ' from CR'
                      : ' by default'}
                .
              </small>
            </h4>
            <div className="companion-stat-sheet">
              <div className="companion-stat-axis" aria-hidden="true">
                <span />
                <span>Score</span>
                <span>Modifier</span>
                <span>Save</span>
                <span>Proficient</span>
              </div>
              {ABILITY_CATALOG_FALLBACK.map(({ abbreviation, title }) => {
                const score = value(`abilities.${abbreviation}`)
                const save = readSave(
                  abbreviation,
                  score ? Number(score) : undefined,
                  proficiencyBonus,
                  saveTraining,
                  source,
                )
                const saveId = `${id}-save-${abbreviation}`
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
                    <output aria-label={`${title} modifier`}>
                      <span className="companion-stat-compact-label" aria-hidden>
                        Modifier
                      </span>
                      {save.modifier === undefined ? '—' : formatModifier(save.modifier)}
                    </output>
                    <output
                      aria-label={`${title} save`}
                      className="companion-stat-save"
                      title={
                        save.adjustment
                          ? `Includes a saved ${formatModifier(save.adjustment)} adjustment`
                          : undefined
                      }
                    >
                      <span className="companion-stat-compact-label" aria-hidden>
                        Save
                      </span>
                      {save.total === undefined
                        ? '—'
                        : formatModifier(save.total + (earned?.bondProficiency ?? 0))}
                    </output>
                    <div className="companion-stat-training">
                      <Checkbox
                        id={saveId}
                        aria-label={`Proficient in ${title} saving throws`}
                        checked={save.proficient}
                        onCheckedChange={(checked) =>
                          onSaveTrainingChange(
                            changeManualCompanionSaveProficiency(
                              saveTraining,
                              source,
                              abbreviation,
                              checked === true,
                            ),
                          )
                        }
                      />
                      <Label htmlFor={saveId}>Proficient</Label>
                    </div>
                  </section>
                )
              })}
            </div>
          </section>
          <section className="companion-stat-block" aria-label="Creature">
            <h4>
              <PawPrint aria-hidden /> Creature
            </h4>
            <div className="companion-stat-creature">
              {input('creatureType', 'Creature type')}
              <CompanionSizeField id={`${id}-size`} value={size} onChange={onSizeChange} />
              {input('challenge', 'Challenge rating')}
              {input('gear', 'Gear')}
            </div>
            <div className="mt-3 space-y-2">
              <Label htmlFor={`${id}-spellcasting-notes`}>Spellcasting notes for the sheet</Label>
              <Textarea
                id={`${id}-spellcasting-notes`}
                maxLength={2000}
                value={value('spellcastingText')}
                onChange={(event) => change('spellcastingText', event.target.value)}
              />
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
