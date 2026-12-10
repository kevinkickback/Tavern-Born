import {
  ArrowCounterClockwise,
  Binoculars,
  Crosshair,
  Footprints,
  PawPrint,
  ShieldCheck,
  Sword,
} from '@phosphor-icons/react'
import { type AriaAttributes, type ReactNode, useId, useRef, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { AutocompleteInput } from '@/components/ui/autocomplete-input'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  ABILITY_CATALOG_FALLBACK,
  DAMAGE_TYPE_LABEL_FALLBACKS,
  SKILL_CATALOG_FALLBACK,
} from '@/lib/5etools/rulesetMetadata'
import { formatModifier } from '@/lib/calculations/abilityScores'
import {
  type CompanionSaveTraining,
  changeManualCompanionSaveProficiency,
  getEarnedCompanionSave,
  getManualCompanionProficiency,
  getManualCompanionSave,
} from '@/lib/character/companionSavingThrows'
import { formatCompanionCheckBonus } from '@/lib/character/companionStats'
import {
  COMPANION_DEFENSE_FIELDS,
  type CompanionEntryField,
  type CompanionSkill,
  type CompanionStatDraft,
  companionGearLines,
  getCompanionHpDefaults,
  getCompanionSkill,
  getCompanionSkillAbility,
  hasCompanionSkillTraining,
} from '@/lib/character/manualCompanionStats'
import {
  COMPANION_LIST_FIELDS,
  COMPANION_MOVEMENT_MODES,
  COMPANION_STAT_ENTRY_MAX_LENGTH,
  MAX_COMPANION_STAT_ENTRIES,
} from '@/lib/schema/customCompanionSchema'
import { dismissConfirmation, isConfirmationDismissed } from '@/lib/storage/hints'
import type { Creature5e, Language5e } from '@/types/5etools'
import type { CharacterCustomCompanion } from '@/types/character'
import { CompanionEntryPicker } from './CompanionEntryPicker'
import { CompanionSectionHeading } from './CompanionSectionHeading'
import { CompanionSizeField } from './CustomCompanionForms'

const RESET_COMPANION_STATS = 'reset-companion-stats'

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

const creatureTypes = [
  'aberration',
  'beast',
  'celestial',
  'construct',
  'dragon',
  'elemental',
  'fey',
  'fiend',
  'giant',
  'humanoid',
  'monstrosity',
  'ooze',
  'plant',
  'undead',
].map((value) => ({ value, label: titleCase(value) }))
const commonSenses = ['Blindsight', 'Darkvision', 'Tremorsense', 'Truesight']
const commonLanguages = [
  'Common',
  'Dwarvish',
  'Elvish',
  'Giant',
  'Gnomish',
  'Goblin',
  'Halfling',
  'Orc',
]

const damageTypes = Object.values(DAMAGE_TYPE_LABEL_FALLBACKS).sort()
const conditions = [
  'Blinded',
  'Charmed',
  'Deafened',
  'Exhaustion',
  'Frightened',
  'Grappled',
  'Incapacitated',
  'Invisible',
  'Paralyzed',
  'Petrified',
  'Poisoned',
  'Prone',
  'Restrained',
  'Stunned',
  'Unconscious',
]
const defenseEntryLabels = {
  vulnerable: 'damage vulnerability',
  resist: 'damage resistance',
  immune: 'damage immunity',
  conditionImmune: 'condition immunity',
} as const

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
  languageCatalog,
  startingCurrentHp,
  startingTemporaryHp,
  skillBondProficiency = 0,
  saveTraining,
  onSaveTrainingChange,
  section,
  onSectionChange,
  notes,
  earned,
  onReset,
  resetIncludesRules,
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
  languageCatalog?: readonly Language5e[]
  startingCurrentHp?: number
  startingTemporaryHp?: number
  skillBondProficiency?: number
  saveTraining: CompanionSaveTraining
  onSaveTrainingChange: (training: CompanionSaveTraining) => void
  section: CompanionStatSection
  onSectionChange: (section: CompanionStatSection) => void
  notes: ReactNode
  earned?: { proficiency: number; bondProficiency: number }
  onReset?: () => void
  resetIncludesRules: boolean
}) {
  const [confirmReset, setConfirmReset] = useState(false)
  const [skipConfirmation, setSkipConfirmation] = useState(false)
  const skipId = useId()
  const rail = useRef<HTMLElement>(null)
  const resetButton = useRef<HTMLButtonElement>(null)
  const resetLabel = resetIncludesRules
    ? 'Reset stats and rules to source'
    : 'Reset stats to source'
  const focusCurrentSection = () =>
    rail.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus()
  type Field = Exclude<keyof CompanionStatDraft, CompanionEntryField | 'skillTraining'>
  const hpDefaults = getCompanionHpDefaults(
    draft.maxHp ?? defaults.maxHp ?? '',
    startingTemporaryHp,
  )
  function defaultValue(field: Field) {
    if (field === 'currentHp' && startingCurrentHp !== undefined) return String(startingCurrentHp)
    return field === 'currentHp' || field === 'temporaryHp' ? hpDefaults[field] : defaults[field]
  }
  function value(field: Field) {
    return draft[field] ?? defaultValue(field) ?? ''
  }
  function change(field: Field, next: string) {
    const value =
      field === 'currentHp' || field === 'temporaryHp'
        ? next || undefined
        : next === (defaultValue(field) ?? '')
          ? undefined
          : next
    onChange({ ...draft, [field]: value })
  }
  function resetField(field: Field | CompanionEntryField, inputId: string) {
    onChange({ ...draft, [field]: undefined })
    onFieldChange(inputId)
    requestAnimationFrame(() => document.getElementById(inputId)?.focus())
  }
  function changeEntries(field: CompanionEntryField, next: string[]) {
    const original = defaults[field] ?? []
    const matches =
      next.length === original.length && next.every((entry, index) => entry === original[index])
    onChange({ ...draft, [field]: matches ? undefined : next })
  }
  function changeSkill(skill: CompanionSkill, trained: boolean) {
    const next = { ...draft.skillTraining }
    if (trained === hasCompanionSkillTraining(source, skill)) delete next[skill]
    else next[skill] = trained
    onChange({
      ...draft,
      [`skills.${skill}`]: undefined,
      skillTraining: Object.keys(next).length ? next : undefined,
    })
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
                onClick={() => resetField(field, inputId)}
              >
                Reset
              </button>
            )}
        </div>
        {field === 'creatureType' ? (
          <AutocompleteInput
            id={inputId}
            options={creatureTypes}
            suggestionsLabel="Creature types"
            maxLength={60}
            value={value(field)}
            {...fieldError(inputId)}
            onValueChange={(next) => {
              change(field, next)
              onFieldChange(inputId)
            }}
          />
        ) : (
          <Input
            id={inputId}
            type={bounds ? 'number' : 'text'}
            min={bounds?.min}
            max={bounds?.max}
            maxLength={bounds ? undefined : field === 'challenge' ? 32 : 60}
            value={value(field)}
            placeholder={placeholder}
            aria-label={accessibleLabel}
            {...fieldError(inputId)}
            onChange={(event) => change(field, event.target.value)}
          />
        )}
      </div>
    )
  }
  const nonnegative = { min: 0, max: Number.MAX_SAFE_INTEGER }
  const frozenBonus = frozenSource ? source?.pb : undefined
  const { bonus, hasRating } = getManualCompanionProficiency(value('challenge'), frozenBonus)
  const proficiencyBonus = earned?.proficiency ?? bonus
  const sourceRating = getManualCompanionProficiency(source?.cr, frozenBonus)
  const sourceSkillProficiency =
    earned || (!sourceRating.hasRating && typeof frozenBonus !== 'number')
      ? proficiencyBonus
      : sourceRating.bonus
  const readSave = earned || frozenSource ? getEarnedCompanionSave : getManualCompanionSave
  const languages = [
    ...new Map(
      [...commonLanguages, ...(languageCatalog?.map(({ name }) => name) ?? [])].map(
        (name) => [name.toLowerCase(), name] as const,
      ),
    ).values(),
  ].sort((left, right) => left.localeCompare(right))
  const gearId = `${id}-gear`

  return (
    <div className="companion-inspector-layout companion-stat-layout">
      <nav
        ref={rail}
        aria-label="Stat sections"
        className="companion-inspector-rail companion-stat-index"
      >
        <CompanionSectionHeading as="h3" step>
          Stats
        </CompanionSectionHeading>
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
          <div className="companion-stat-reset">
            <button
              ref={resetButton}
              type="button"
              className="companion-inspector-nav w-full"
              onClick={() => {
                if (isConfirmationDismissed(RESET_COMPANION_STATS)) {
                  focusCurrentSection()
                  onReset()
                } else {
                  setSkipConfirmation(false)
                  setConfirmReset(true)
                }
              }}
            >
              <ArrowCounterClockwise aria-hidden />
              {resetLabel}
            </button>
          </div>
        )}
      </nav>
      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (resetButton.current) resetButton.current.focus()
            else focusCurrentSection()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{resetLabel}?</AlertDialogTitle>
            <AlertDialogDescription>
              {resetIncludesRules
                ? 'This restores the source stats and rules and clears your changes to them.'
                : 'This restores the source stats and clears your changes to them.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex items-center gap-2">
            <Checkbox
              id={skipId}
              checked={skipConfirmation}
              onCheckedChange={(checked) => setSkipConfirmation(checked === true)}
            />
            <Label htmlFor={skipId}>Do not ask again</Label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
            <AlertDialogAction
              type="button"
              onClick={() => {
                if (skipConfirmation) dismissConfirmation(RESET_COMPANION_STATS)
                onReset?.()
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Reset
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div id={`${id}-stats-content`} className="companion-inspector-body">
        <div
          id={`${id}-panel-core`}
          hidden={section !== 'core'}
          data-companion-panel="core"
          className="companion-stat-core"
        >
          <section className="companion-stat-block" aria-label="Combat">
            <CompanionSectionHeading>
              <Sword aria-hidden /> Combat
            </CompanionSectionHeading>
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
          <section className="companion-stat-block" aria-label="Ability scores and saves">
            <CompanionSectionHeading>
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
            </CompanionSectionHeading>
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
          <section
            className="companion-stat-block companion-stat-creature-section"
            aria-label="Creature"
          >
            <CompanionSectionHeading>
              <PawPrint aria-hidden /> Creature
            </CompanionSectionHeading>
            <div className="companion-stat-creature">
              {input('creatureType', 'Creature type')}
              <CompanionSizeField id={`${id}-size`} value={size} onChange={onSizeChange} />
              {input('challenge', 'Challenge rating')}
            </div>
            <div className="companion-stat-gear">
              <div className="flex flex-wrap items-center justify-between gap-x-1">
                <Label htmlFor={gearId}>Gear</Label>
                {earned && draft.gear !== undefined && (
                  <button
                    type="button"
                    className="text-xs text-primary"
                    aria-label="Reset Gear"
                    onClick={() => resetField('gear', gearId)}
                  >
                    Reset
                  </button>
                )}
              </div>
              <Textarea
                id={gearId}
                rows={3}
                placeholder="One item per line"
                value={value('gear')}
                {...fieldError(gearId)}
                ref={(field) => {
                  if (!field) return
                  const lines = companionGearLines(field.value)
                  field.setCustomValidity(
                    draft.gear !== undefined &&
                      (lines.length > MAX_COMPANION_STAT_ENTRIES ||
                        lines.some((line) => line.length > COMPANION_STAT_ENTRY_MAX_LENGTH))
                      ? `Enter up to ${MAX_COMPANION_STAT_ENTRIES} items with at most ${COMPANION_STAT_ENTRY_MAX_LENGTH} characters each.`
                      : '',
                  )
                }}
                onChange={(event) => change('gear', event.target.value)}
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
            <CompanionSectionHeading>Movement</CompanionSectionHeading>
            <div className="companion-stat-combat">
              {COMPANION_MOVEMENT_MODES.map((mode) =>
                input(`movement.${mode}`, `${titleCase(mode)} (ft.)`, nonnegative),
              )}
            </div>
          </section>
        </div>
        <div id={`${id}-panel-skills`} hidden={section !== 'skills'} data-companion-panel="skills">
          <section className="companion-stat-block" aria-label="Senses and languages">
            <div className="companion-stat-choices">
              <CompanionEntryPicker
                id={`${id}-senses`}
                label="Sense"
                withRange
                choices={commonSenses}
                entries={draft.senses ?? defaults.senses ?? []}
                onChange={(next) => changeEntries('senses', next)}
              />
              <CompanionEntryPicker
                id={`${id}-languages`}
                label="Language"
                choices={languages}
                entries={draft.languages ?? defaults.languages ?? []}
                onChange={(next) => changeEntries('languages', next)}
              />
            </div>
          </section>
          <section className="companion-stat-block" aria-label="Skills">
            <CompanionSectionHeading>
              Skill proficiencies{' '}
              <small>Training adds {formatModifier(proficiencyBonus)} proficiency.</small>
            </CompanionSectionHeading>
            <div className="companion-stat-skills">
              {SKILL_CATALOG_FALLBACK.map(({ name }) => {
                const ability = getCompanionSkillAbility(name)
                const score = ability && value(`abilities.${ability}`)
                const legacy = draft[`skills.${name}`]
                const skill = getCompanionSkill(
                  source,
                  name,
                  score ? Number(score) : undefined,
                  proficiencyBonus,
                  draft.skillTraining?.[name],
                  legacy === undefined ? undefined : legacy === '' ? null : Number(legacy),
                  sourceSkillProficiency,
                )
                const label = titleCase(name)
                const skillId = `${id}-skill-${name.replace(/ /gu, '-')}`
                return (
                  <div className="companion-stat-skill" key={name}>
                    <Checkbox
                      id={skillId}
                      aria-label={`Proficient in ${label}`}
                      checked={skill.trained}
                      onCheckedChange={(checked) => changeSkill(name, checked === true)}
                    />
                    <Label htmlFor={skillId}>{label}</Label>
                    <output aria-label={`${label} bonus`}>
                      {formatCompanionCheckBonus(
                        skill.total,
                        legacy && draft.skillTraining?.[name] === undefined
                          ? 0
                          : (earned?.bondProficiency ?? skillBondProficiency),
                      ) || '—'}
                    </output>
                  </div>
                )
              })}
            </div>
          </section>
        </div>
        <div
          id={`${id}-panel-defenses`}
          hidden={section !== 'defenses'}
          data-companion-panel="defenses"
        >
          <section className="companion-stat-block" aria-label="Defenses">
            <div className="companion-stat-choices">
              {COMPANION_DEFENSE_FIELDS.map((field) => (
                <CompanionEntryPicker
                  key={field}
                  id={`${id}-${field}`}
                  label={COMPANION_LIST_FIELDS[field]}
                  entryLabel={defenseEntryLabels[field]}
                  choices={field === 'conditionImmune' ? conditions : damageTypes}
                  entries={draft[field] ?? defaults[field] ?? []}
                  onChange={(next) => changeEntries(field, next)}
                  onReset={
                    earned && draft[field] !== undefined
                      ? () => resetField(field, `${id}-${field}`)
                      : undefined
                  }
                />
              ))}
            </div>
          </section>
          {notes && (
            <section className="companion-stat-block" aria-label="Companion notes">
              {notes}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
