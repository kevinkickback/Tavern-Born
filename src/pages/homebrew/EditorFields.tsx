import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { AutocompleteInput } from '@/components/ui/autocomplete-input'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { featCategoryToFull } from '@/lib/5etools/classData'
import { DAMAGE_TYPE_LABELS, SP_SCHOOL_ABV_TO_FULL } from '@/lib/5etools/constants'
import { getEntityLookupKey } from '@/lib/5etools/entityIdentity'
import { homebrewBackgroundFields, homebrewSpeciesConditions } from '@/lib/5etools/homebrewOrigins'
import {
  getPlayableHomebrewFeatRows,
  homebrewArmorTypes,
  homebrewWeaponProperty,
  homebrewWeaponTypes,
  MAX_HOMEBREW_WEAPON_PROPERTIES,
} from '@/lib/5etools/homebrewPack'
import { asObject } from '@/lib/5etools/parsers/shared'
import { associatePrimaryItemTypes } from '@/lib/5etools/primaryItemTypes'
import { ABILITY_ABBREV_ORDER, ABILITY_ABBREV_TO_TITLE } from '@/lib/calculations/abilityNames'
import { RACE_SIZE_LABELS } from '@/lib/calculations/raceUtils'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import type { EditorFamily } from '@/lib/homebrew/editorDraft'
import { readAuthoredFeatSpellDrafts } from '@/lib/homebrew/featSpellAuthoring'
import {
  isFormRecord,
  readBackgroundAbilityPool,
  readBackgroundFeat,
  readFeatBonus,
  readFirstRecord,
  readFlatEquipment,
  readFormArray,
  readSingleRecord,
  readSpeciesAbility,
  readStringList,
} from '@/lib/homebrew/formProjection'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getRuleTagExamples } from '@/lib/renderer/ruleTagExamples'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import { cn } from '@/lib/utils'
import type { GameData } from '@/types/5etools'
import { homebrewItemRechargeLabels, MAX_HOMEBREW_SPELL_CLASSES } from '@/types/homebrew'
import { useHomebrewFieldIssues } from './HomebrewForm'

type Row = Record<string, unknown>
type RowPatch = (patch: Row) => void
export const str = (value: unknown) => (typeof value === 'string' ? value : '')
export const num = (value: unknown) => (typeof value === 'number' ? value : '')
export const first = (value: unknown) => asObject(Array.isArray(value) ? value[0] : undefined)

export const spellDefaults = {
  name: '',
  level: 1,
  school: 'A',
  time: [{ number: 1, unit: 'action' }],
  range: { type: 'point', distance: { type: 'self' } },
  duration: [{ type: 'instant' }],
  entries: [],
}
export const itemDefaults = { name: '', wondrous: true, rarity: 'none' }
const classSourceKey = (source: string) => source.trim().toUpperCase()
const classPrintingKey = (name: string, source: string) =>
  getEntityLookupKey(name.trim().toLowerCase(), source.trim().toLowerCase())
const gearTypes = [
  'G',
  'G|PHB',
  'G|XPHB',
  'RG|DMG',
  'RG|XDMG',
  'RD|DMG',
  'RD|XDMG',
  'WD|DMG',
  'WD|XDMG',
  'P',
  'P|PHB',
  'P|XPHB',
  'SC|DMG',
  'SC|XPHB',
  'A',
  'A|PHB',
  'A|XPHB',
]
const equipmentTypes: readonly string[] = [...homebrewWeaponTypes, ...homebrewArmorTypes]
const editableItemTypes = [...gearTypes, ...equipmentTypes]
const rarities = [
  'none',
  'common',
  'uncommon',
  'rare',
  'very rare',
  'legendary',
  'artifact',
  'unknown',
  'unknown (magic)',
  'varies',
]
const timeUnits = ['action', 'bonus', 'reaction', 'round', 'minute', 'hour']
const durationUnits = ['turn', 'round', 'minute', 'hour', 'day', 'week']
const distanceUnits = ['feet', 'yards', 'miles']
const pointTypes = ['self', 'touch', 'sight', 'unlimited', 'plane', ...distanceUnits]
const areaTypes = [
  'line',
  'cone',
  'emanation',
  'radius',
  'sphere',
  'hemisphere',
  'cube',
  'cylinder',
]

export function TextField({
  label,
  value,
  onChange,
  onBlur,
  disabled,
  numeric = false,
  maxLength,
  min,
  required,
  placeholder,
  max,
}: {
  label: string
  value: string | number
  onChange: (value: string) => void
  onBlur?: () => void
  disabled?: boolean
  numeric?: boolean
  maxLength?: number
  min?: number
  required?: boolean
  placeholder?: string
  max?: number
}) {
  const id = useId()
  const errors = useHomebrewFieldIssues(label)
  return (
    <div className="grid min-w-0 gap-1 font-medium">
      <label htmlFor={id}>{label}</label>
      <Input
        id={id}
        type={numeric ? 'number' : 'text'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        disabled={disabled}
        maxLength={maxLength}
        min={min}
        max={max}
        placeholder={placeholder}
        required={required}
        className={cn(numeric && 'max-w-44')}
        aria-invalid={errors.length > 0 || undefined}
        aria-describedby={errors.length ? `${id}-error` : undefined}
      />
      {!!errors.length && (
        <span id={`${id}-error`} className="text-xs font-normal text-destructive">
          {errors.join(' ')}
        </span>
      )}
    </div>
  )
}

export function ChoiceField({
  label,
  value,
  onChange,
  options,
  disabled,
  inline = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: readonly (string | readonly [string, string])[]
  disabled?: boolean
  inline?: boolean
}) {
  const labelId = useId()
  const errors = useHomebrewFieldIssues(label)
  return (
    <div className={cn('min-w-0 font-medium', inline ? 'flex items-center gap-2' : 'grid gap-1')}>
      <label htmlFor={labelId} className={inline ? 'sr-only @min-[24rem]:not-sr-only' : undefined}>
        {label}
      </label>
      <Select
        value={`:${value}`}
        onValueChange={(next) => onChange(next.slice(1))}
        disabled={disabled}
      >
        <SelectTrigger
          id={labelId}
          size={inline ? 'sm' : 'default'}
          className={cn('w-full min-w-0 max-w-sm font-normal', inline && 'flex-1')}
          aria-invalid={errors.length > 0 || undefined}
          aria-describedby={errors.length ? `${labelId}-error` : undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => {
            const [key, title] = typeof option === 'string' ? [option, option] : option
            return (
              <SelectItem key={key} value={`:${key}`}>
                {title}
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>
      {!!errors.length && (
        <p id={`${labelId}-error`} className="text-xs font-normal text-destructive">
          {errors.join(' ')}
        </p>
      )}
    </div>
  )
}

export function Toggle({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <label className="flex min-h-7 items-center gap-2">
      <input
        type="checkbox"
        className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  )
}

export function FieldGroup({
  label,
  children,
  defaultOpen = label !== 'Organization',
}: {
  label: string
  children: ReactNode
  defaultOpen?: boolean
}) {
  const errors = useHomebrewFieldIssues(label)
  return (
    <details open={defaultOpen} className="group/fields border-t border-border pt-3">
      <summary className="mb-3 cursor-pointer text-sm font-semibold marker:text-primary">
        {label}
      </summary>
      <fieldset className="min-w-0 space-y-4 pb-2">
        <legend className="sr-only">{label}</legend>
        {children}
        {!!errors.length && <p className="text-xs text-destructive">{errors.join(' ')}</p>}
      </fieldset>
    </details>
  )
}

export function JsonFieldNotice({ label }: { label: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      {label} is kept in JSON. Edit it there to preserve its full structure.
    </p>
  )
}

export function RulesText({
  row,
  patch,
  edition,
  label = 'Rules text',
  issuePath,
}: {
  row: Row
  patch: RowPatch
  edition: '2014' | '2024'
  label?: string
  issuePath?: string
}) {
  const id = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState<{ value: string; entries: string | undefined }>()
  const lookup = useRawRecursiveLookup()
  const errors = useHomebrewFieldIssues(label, issuePath)
  const managedSpells = readAuthoredFeatSpellDrafts(row)
  const originalEntries = row.entries
  const entries =
    managedSpells.length > 0 && Array.isArray(originalEntries)
      ? originalEntries.filter((_, index) => !managedSpells.some((draft) => draft.index === index))
      : originalEntries
  if (
    entries !== undefined &&
    (!Array.isArray(entries) || entries.some((entry) => typeof entry !== 'string'))
  ) {
    return (
      <p className="text-muted-foreground">
        Structured rules text is preserved. View it in Preview or JSON.
      </p>
    )
  }
  const value =
    text && text.entries === JSON.stringify(entries)
      ? text.value
      : Array.isArray(entries)
        ? entries.join('\n')
        : ''
  const change = (next: string) => {
    const paragraphs = next.split('\n').filter((entry) => entry.trim())
    const proseEntries = paragraphs.length || managedSpells.length ? paragraphs : undefined
    const entries =
      managedSpells.length > 0 && Array.isArray(originalEntries)
        ? [...paragraphs, ...managedSpells.map((draft) => originalEntries[draft.index])]
        : proseEntries
    setText({ value: next, entries: JSON.stringify(proseEntries) })
    patch({ entries })
  }
  const insert = (tag: string) => {
    const input = inputRef.current
    if (!input) return
    const { selectionStart, selectionEnd } = input
    change(value.slice(0, selectionStart) + tag + value.slice(selectionEnd))
    requestAnimationFrame(() => {
      if (inputRef.current !== input) return
      input.focus()
      input.setSelectionRange(selectionStart + tag.length, selectionStart + tag.length)
    })
  }
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <Textarea
        ref={inputRef}
        id={id}
        rows={5}
        value={value}
        onChange={(event) => change(event.target.value)}
        aria-invalid={errors.length > 0 || undefined}
        aria-describedby={errors.length ? `${id}-error` : undefined}
      />
      {!!errors.length && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {errors.join(' ')}
        </p>
      )}
      <details className="rounded-md border border-border px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium">Tag help</summary>
        <p className="mt-2 text-muted-foreground">
          Choose an example to insert it at the cursor. Edit its text or values to suit your rules.
        </p>
        <p className="mt-2 text-muted-foreground">
          References use <code>name|source|display text</code>. The display text is optional. Use{' '}
          <code>name||display text</code> to use the default source. The preview opens the matching
          printing when it is available.
        </p>
        <p className="mt-2 text-muted-foreground">
          The same reference syntax works with <code>action</code>, <code>feat</code>,{' '}
          <code>class</code>, <code>race</code>, <code>background</code>, and <code>language</code>.
        </p>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {getRuleTagExamples(edition, lookup).map(([label, syntax]) => (
            <li key={label}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-auto min-h-8 whitespace-normal text-left"
                onClick={() => insert(syntax)}
              >
                {label} <code className="break-all text-xs text-muted-foreground">{syntax}</code>
              </Button>
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}

function SpellFields({
  row,
  patch,
  catalog,
  edition,
  identity,
}: {
  row: Row
  patch: RowPatch
  catalog?: GameData
  edition: '2014' | '2024'
  identity: ReactNode
}) {
  const timing = first(row.time)
  const range = asObject(row.range)
  const distance = asObject(range.distance)
  const duration = first(row.duration)
  const interval = asObject(duration.duration)
  const components = asObject(row.components)
  const material = asObject(components.m)
  const classes = asObject(row.classes)
  const [classChannel, setClassChannel] = useState<'fromClassList' | 'fromClassListVariant'>(
    'fromClassList',
  )
  const [definingSource, setDefiningSource] = useState('')
  const selected = Array.isArray(classes[classChannel]) ? classes[classChannel] : []
  const timingEditable = readSingleRecord(row.time) !== undefined
  const durationEditable =
    readSingleRecord(row.duration) !== undefined &&
    (duration.duration === undefined || isFormRecord(duration.duration))
  const classesEditable =
    (row.classes === undefined || isFormRecord(row.classes)) &&
    readFormArray(classes[classChannel]) !== undefined
  const subschools = readStringList(row.subschools)
  const classSearchId = useId()
  const [classSearch, setClassSearch] = useState('')
  const [classSource, setClassSource] = useState('')
  const sourceBooks = new Map(
    catalog?.sources.map((book) => [classSourceKey(book.abbreviation), book]),
  )
  const classLabel = (name: string, source: string) => `${name} (${source})`
  const knownPrintings = new Map<string, { name: string; source: string } | null>()
  for (const { name, source, isSidekick, sourceIdentityConflict } of catalog?.classes ?? []) {
    const key = classPrintingKey(name, source)
    const eligible =
      !knownPrintings.has(key) &&
      !isSidekick &&
      !sourceIdentityConflict &&
      getSourceCompatibility(sourceBooks.get(classSourceKey(source)) ?? source, edition).compatible
    knownPrintings.set(key, eligible ? { name, source } : null)
  }
  const classOptions = [...knownPrintings.values()].filter((printing) => printing !== null)
  const sourceOptions = [
    ...new Set(classOptions.map(({ source }) => classSourceKey(source))),
  ].sort()
  const selectedKeys = new Set(
    selected
      .filter(
        (entry) =>
          str(asObject(entry).definedInSource).trim().toUpperCase() ===
          definingSource.trim().toUpperCase(),
      )
      .map((entry) => {
        const { name, source } = asObject(entry)
        return classPrintingKey(str(name), str(source))
      }),
  )
  const remainingClasses = classOptions.filter(
    ({ name, source }) =>
      (!classSource || classSource === classSourceKey(source)) &&
      !selectedKeys.has(classPrintingKey(name, source)),
  )
  const classMatch = remainingClasses.find(
    ({ name, source }) => classLabel(name, source) === classSearch.trim(),
  )
  const classRoom = MAX_HOMEBREW_SPELL_CLASSES - selected.length
  function addClasses(printings: { name: string; source: string }[]) {
    if (!classesEditable) return false
    if (!printings.length || printings.length > classRoom) return false
    patch({
      classes: {
        ...classes,
        [classChannel]: [
          ...selected,
          ...printings.map((printing) => ({
            ...printing,
            ...(definingSource.trim() && { definedInSource: definingSource.trim() }),
          })),
        ],
      },
    })
    setClassSearch('')
    return true
  }
  const patchRange = (type: string, distanceType: string) =>
    patch({
      range:
        type === 'special'
          ? { type }
          : {
              type,
              distance: {
                type: distanceType,
                ...(distanceUnits.includes(distanceType) && { amount: num(distance.amount) || 30 }),
              },
            },
    })
  const patchDuration = (value: Row) => patch({ duration: [value] })
  const patchMaterial = (value: Row) => patch({ components: { ...components, m: value } })
  return (
    <>
      <FieldGroup label="Basics">
        {identity}
        <div className="grid gap-3 @min-[24rem]:grid-cols-2">
          <ChoiceField
            label="Spell level"
            value={String(num(row.level))}
            options={Array.from(
              { length: 10 },
              (_, i) => [String(i), i === 0 ? 'Cantrip' : String(i)] as const,
            )}
            onChange={(value) => patch({ level: Number(value) })}
          />
          <ChoiceField
            label="School"
            value={str(row.school)}
            options={Object.entries(SP_SCHOOL_ABV_TO_FULL)}
            onChange={(school) => patch({ school })}
          />
        </div>
      </FieldGroup>
      {subschools ? (
        <LinesField
          label="Subschools"
          values={subschools}
          hint="Optional descriptive labels, one per line. These do not grant ritual casting."
          onChange={(values) => patch({ subschools: values.length ? values : undefined })}
        />
      ) : (
        <JsonFieldNotice label="Subschools" />
      )}
      <FieldGroup label="Casting time">
        {timingEditable ? (
          <>
            <div className="grid gap-3 @min-[24rem]:grid-cols-2">
              <TextField
                label="Casting time amount"
                value={num(timing.number)}
                numeric
                min={1}
                onChange={(value) =>
                  patch({ time: [{ ...timing, number: value ? Number(value) : undefined }] })
                }
              />
              <ChoiceField
                label="Casting time unit"
                value={str(timing.unit)}
                options={timeUnits}
                onChange={(unit) => patch({ time: [{ ...timing, unit }] })}
              />
            </div>
            <TextField
              label="Casting condition"
              value={str(timing.condition)}
              onChange={(condition) =>
                patch({ time: [{ ...timing, condition: condition || undefined }] })
              }
            />
          </>
        ) : (
          <JsonFieldNotice label="Casting time" />
        )}
        <Toggle
          label="Ritual"
          checked={asObject(row.meta).ritual === true}
          onChange={(ritual) => patch({ meta: { ...asObject(row.meta), ritual } })}
        />
      </FieldGroup>
      <FieldGroup label="Range and duration">
        <div className="grid gap-3 @min-[24rem]:grid-cols-2">
          <ChoiceField
            label="Range type"
            value={str(range.type)}
            options={['point', ...areaTypes, 'special']}
            onChange={(type) => patchRange(type, areaTypes.includes(type) ? 'feet' : 'self')}
          />
          {range.type !== 'special' && (
            <ChoiceField
              label="Distance unit"
              value={str(distance.type)}
              options={range.type === 'point' ? pointTypes : distanceUnits}
              onChange={(type) => patchRange(str(range.type), type)}
            />
          )}
          {distanceUnits.includes(str(distance.type)) && (
            <TextField
              label="Distance"
              value={num(distance.amount)}
              numeric
              min={1}
              onChange={(value) =>
                patch({
                  range: {
                    ...range,
                    distance: { ...distance, amount: value ? Number(value) : undefined },
                  },
                })
              }
            />
          )}
          {durationEditable && (
            <ChoiceField
              label="Duration type"
              value={str(duration.type)}
              options={['instant', 'timed', 'permanent', 'special']}
              onChange={(type) =>
                patchDuration(
                  type === 'timed' ? { type, duration: { type: 'minute', amount: 1 } } : { type },
                )
              }
            />
          )}
          {durationEditable && duration.type === 'timed' && (
            <>
              <TextField
                label="Duration amount"
                value={num(interval.amount)}
                numeric
                min={1}
                onChange={(value) =>
                  patchDuration({
                    ...duration,
                    duration: { ...interval, amount: value ? Number(value) : undefined },
                  })
                }
              />
              <ChoiceField
                label="Duration unit"
                value={str(interval.type)}
                options={durationUnits}
                onChange={(type) => patchDuration({ ...duration, duration: { ...interval, type } })}
              />
              <Toggle
                label="Concentration"
                checked={duration.concentration === true}
                onChange={(concentration) => patchDuration({ ...duration, concentration })}
              />
              <Toggle
                label="Up to this duration"
                checked={interval.upTo === true}
                onChange={(upTo) => patchDuration({ ...duration, duration: { ...interval, upTo } })}
              />
            </>
          )}
        </div>
        {!durationEditable && <JsonFieldNotice label="Duration" />}
      </FieldGroup>
      <FieldGroup label="Components">
        <div className="flex flex-wrap gap-x-4">
          <Toggle
            label="Verbal"
            checked={components.v === true}
            onChange={(v) => patch({ components: { ...components, v } })}
          />
          <Toggle
            label="Somatic"
            checked={components.s === true}
            onChange={(s) => patch({ components: { ...components, s } })}
          />
          <Toggle
            label="Material"
            checked={Boolean(components.m)}
            onChange={(enabled) =>
              patch({ components: { ...components, m: enabled || undefined } })
            }
          />
        </div>
        {Boolean(components.m) && (
          <>
            <TextField
              label="Material description"
              value={str(material.text) || str(components.m)}
              onChange={(text) => patchMaterial({ ...material, text })}
            />
            <div className="grid gap-3 @min-[24rem]:grid-cols-2">
              <TextField
                label="Material cost (cp)"
                value={num(material.cost)}
                numeric
                min={1}
                onChange={(value) =>
                  patchMaterial({
                    text: str(material.text) || str(components.m),
                    ...material,
                    cost: value ? Number(value) : undefined,
                  })
                }
              />
              <ChoiceField
                label="Consumption"
                value={
                  material.consume === 'optional'
                    ? 'optional'
                    : material.consume === true
                      ? 'yes'
                      : 'no'
                }
                options={[
                  ['no', 'Not consumed'],
                  ['yes', 'Consumed'],
                  ['optional', 'Optional'],
                ]}
                onChange={(value) =>
                  patchMaterial({
                    text: str(material.text) || str(components.m),
                    ...material,
                    consume: value === 'optional' ? 'optional' : value === 'yes',
                  })
                }
              />
            </div>
          </>
        )}
      </FieldGroup>
      <FieldGroup label="Availability">
        <p className="text-muted-foreground">
          No class list is required. A spell without one is available through explicit grants and
          other eligible choices.
        </p>
        <div className="grid gap-3 @min-[24rem]:grid-cols-2">
          <ChoiceField
            label="List type"
            value={classChannel}
            options={[
              ['fromClassList', 'Class list'],
              ['fromClassListVariant', 'Variant class list'],
            ]}
            onChange={(value) => setClassChannel(value as typeof classChannel)}
          />
          <ChoiceField
            label="Required source"
            value={definingSource}
            options={[
              ['', 'No additional source'],
              ...[
                ...(catalog?.sources ?? []),
                ...((catalog?.sources ?? []).some(
                  (source) => source.abbreviation.toUpperCase() === str(row.source).toUpperCase(),
                ) || !str(row.source)
                  ? []
                  : [{ abbreviation: str(row.source), name: str(row.source) }]),
              ]
                .filter(
                  (source) =>
                    !('homebrewSourceIds' in source && source.homebrewSourceIds) &&
                    getSourceCompatibility(source, edition).compatible,
                )
                .map((source) => [source.abbreviation, source.name] as const),
            ]}
            onChange={setDefiningSource}
          />
        </div>
        {definingSource.toUpperCase() === 'TCE' && (
          <p className="text-muted-foreground">
            Classic class spell-list extensions also require adoption of that class’s optional
            expanded spell list.
          </p>
        )}
        {!classesEditable && <JsonFieldNotice label="Class printings" />}
        <fieldset disabled={!classesEditable} className="min-w-0 space-y-3">
          {!!selected.length && (
            <ul className="divide-y divide-border">
              {selected.map((value, index) => {
                const entry = asObject(value)
                const label = `${str(entry.name)} (${str(entry.source)})${entry.definedInSource ? ` · requires ${str(entry.definedInSource)}` : ''}`
                return (
                  <li key={label} className="flex min-h-8 items-center justify-between gap-2">
                    <span>{label}</span>
                    <button
                      type="button"
                      className="text-sm text-muted-foreground underline"
                      aria-label={`Remove ${label}`}
                      onClick={() =>
                        patch({
                          classes: {
                            ...classes,
                            [classChannel]:
                              selected.length === 1
                                ? undefined
                                : selected.filter((_, i) => i !== index),
                          },
                        })
                      }
                    >
                      Remove
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <div className="grid gap-3">
            <div className="grid min-w-0 gap-1">
              <label htmlFor={classSearchId} className="font-medium">
                Search class printings
              </label>
              <AutocompleteInput
                id={classSearchId}
                value={classSearch}
                onValueChange={setClassSearch}
                onConfirm={() => addClasses(classMatch ? [classMatch] : [])}
                suggestionsLabel="Class printings"
                placeholder="Class name or source"
                options={remainingClasses.map(({ name, source }) => ({
                  value: classLabel(name, source),
                }))}
                disabled={classRoom <= 0}
              />
            </div>
            <ChoiceField
              label="Class source"
              value={classSource}
              options={[
                ['', 'All sources'],
                ...sourceOptions.map(
                  (source) => [source, sourceBooks.get(source)?.name ?? source] as const,
                ),
              ]}
              onChange={(source) => {
                setClassSource(source)
                setClassSearch('')
              }}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!classMatch || classRoom <= 0}
              onClick={() => addClasses(classMatch ? [classMatch] : [])}
            >
              Add class
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!remainingClasses.length || remainingClasses.length > classRoom}
              onClick={() => addClasses(remainingClasses)}
            >
              {classSource ? 'Add all from this source' : 'Add all compatible printings'}
            </Button>
          </div>
          {remainingClasses.length > classRoom && (
            <p className="text-muted-foreground">
              A spell can list up to {MAX_HOMEBREW_SPELL_CLASSES} class printings. Use the source
              filter or add individual printings.
            </p>
          )}
        </fieldset>
      </FieldGroup>
      <SpellAssociationFields row={row} patch={patch} />
    </>
  )
}

function SpellAssociationFields({ row, patch }: { row: Row; patch: RowPatch }) {
  const [family, setFamily] = useState('feats')
  const [selection, setSelection] = useState(0)
  const values = Array.isArray(row[family]) ? row[family] : []
  const update = (index: number, fields: Row) =>
    patch({
      [family]: values.map((value, position) =>
        position === index ? { ...asObject(value), ...fields } : value,
      ),
    })
  return (
    <FieldGroup label="Related content">
      <p className="text-muted-foreground">
        These references describe where a spell is mentioned. Spell grants belong on the granting
        content.
      </p>
      <ChoiceField
        label="Reference type"
        value={family}
        options={[
          ['feats', 'Feats'],
          ['races', 'Species'],
          ['backgrounds', 'Backgrounds'],
          ['optionalfeatures', 'Class options'],
        ]}
        onChange={(value) => {
          setFamily(value)
          setSelection(0)
        }}
      />
      {!!values.length && (
        <ChoiceField
          label="Reference"
          value={String(Math.min(selection, values.length - 1))}
          options={values.map(
            (value, index) =>
              [
                String(index),
                `${index + 1}. ${str(asObject(value).name) || 'Unnamed reference'}`,
              ] as const,
          )}
          onChange={(value) => setSelection(Number(value))}
        />
      )}
      {values
        .slice(
          Math.min(selection, Math.max(0, values.length - 1)),
          Math.min(selection, Math.max(0, values.length - 1)) + 1,
        )
        .map((value) => {
          const index = Math.min(selection, values.length - 1)
          const reference = asObject(value)
          return (
            <div key={family} className="grid gap-3 border-t border-border pt-3">
              <div className="grid gap-3 @min-[24rem]:grid-cols-2">
                <TextField
                  label={`Reference ${index + 1} name`}
                  value={str(reference.name)}
                  onChange={(name) => update(index, { name })}
                />
                <TextField
                  label={`Reference ${index + 1} source`}
                  value={str(reference.source)}
                  onChange={(source) => update(index, { source })}
                />
                {family === 'races' && (
                  <>
                    <TextField
                      label="Base species name"
                      value={str(reference.baseName)}
                      onChange={(value) => update(index, { baseName: value || undefined })}
                    />
                    <TextField
                      label="Base species source"
                      value={str(reference.baseSource)}
                      onChange={(value) => update(index, { baseSource: value || undefined })}
                    />
                  </>
                )}
                {family === 'optionalfeatures' && (
                  <TextField
                    label="Feature types (comma separated)"
                    value={
                      Array.isArray(reference.featureType) ? reference.featureType.join(', ') : ''
                    }
                    onChange={(value) =>
                      update(index, {
                        featureType: value.trim()
                          ? value.split(',').map((part) => part.trim())
                          : undefined,
                      })
                    }
                  />
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Remove reference ${index + 1}`}
                onClick={() =>
                  patch({
                    [family]:
                      values.length === 1
                        ? undefined
                        : values.filter((_, position) => position !== index),
                  })
                }
              >
                Remove reference
              </Button>
            </div>
          )
        })}
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          patch({ [family]: [...values, { name: '', source: '' }] })
          setSelection(values.length)
        }}
      >
        Add reference
      </Button>
    </FieldGroup>
  )
}

const cashField = (value: string) => (value ? Number(value) : undefined)
const itemChargeInput = (value: unknown) => String(value ?? '').replace(/^\{@dice (.*)\}$/, '$1')
const itemChargeValue = (value: string) =>
  !value.trim() ? undefined : /^\d+$/.test(value) ? Number(value) : `{@dice ${value}}`

function itemKind(type: string) {
  const abbreviation = type.split('|')[0]
  if (abbreviation === 'M' || abbreviation === 'R') return 'weapon'
  if (abbreviation === 'S') return 'shield'
  if (['LA', 'MA', 'HA'].includes(abbreviation)) return 'armor'
  return 'gear'
}

function itemProperties(row: Row): string[] {
  return Array.isArray(row.property)
    ? row.property.filter((value): value is string => typeof value === 'string')
    : []
}

function hasWeaponProperty(properties: string[], abbreviation: string) {
  return properties.some((reference) => reference.split('|')[0] === abbreviation)
}

function itemTypePatch(row: Row, type: string): Row {
  const previous = itemKind(str(row.type))
  const next = itemKind(type)
  const keepWeapon = next === 'weapon' && previous === 'weapon'
  const keepArmor = next === 'armor' || next === 'shield'
  return {
    type: type === 'wondrous' ? undefined : type,
    wondrous: type === 'wondrous' ? true : undefined,
    ...(!keepWeapon && {
      weapon: undefined,
      weaponCategory: undefined,
      dmg1: undefined,
      dmg2: undefined,
      dmgType: undefined,
      property: undefined,
      bonusWeapon: undefined,
      bonusWeaponAttack: undefined,
      bonusWeaponDamage: undefined,
    }),
    ...((!keepWeapon ||
      (type.split('|')[0] === 'M' && !hasWeaponProperty(itemProperties(row), 'T'))) && {
      range: undefined,
    }),
    ...(previous !== next && { ac: undefined }),
    ...(!keepArmor && { armor: undefined, bonusAc: undefined }),
  }
}

function itemBonusValue(value: unknown) {
  if (typeof value === 'string' && /^[+-]\d+$/.test(value)) return Number(value)
  return num(value)
}

function EquipmentItemFields({
  row,
  patch,
  catalog,
}: {
  row: Row
  patch: RowPatch
  catalog?: GameData
}) {
  const type = str(row.type)
  const kind = itemKind(type)
  const properties = itemProperties(row)
  const propertiesEditable = readStringList(row.property) !== undefined
  const ranged = type.split('|')[0] === 'R'
  function updateProperties(next: string[]) {
    if (!propertiesEditable) return
    patch({
      property: next.length ? next : undefined,
      ...(!hasWeaponProperty(next, 'V') && { dmg2: undefined }),
      ...(!ranged && !hasWeaponProperty(next, 'T') && { range: undefined }),
    })
  }

  const bonusField = (label: string, key: string, disabled = false) => (
    <TextField
      label={label}
      value={itemBonusValue(row[key])}
      numeric
      min={-10}
      max={10}
      disabled={disabled}
      onChange={(value) => patch({ [key]: cashField(value) })}
    />
  )

  if (kind === 'armor' || kind === 'shield')
    return (
      <FieldGroup label={kind === 'shield' ? 'Shield stats' : 'Armor stats'}>
        <div className="grid gap-3">
          <TextField
            label={kind === 'shield' ? 'Shield AC' : 'Base AC'}
            value={num(row.ac)}
            numeric
            min={kind === 'shield' ? 1 : 10}
            max={kind === 'shield' ? 5 : 30}
            onChange={(value) => patch({ ac: cashField(value) })}
          />
          {bonusField('Additional AC bonus', 'bonusAc')}
        </div>
      </FieldGroup>
    )
  if (kind !== 'weapon') return null

  const propertyOptions = new Map<string, string | null>()
  for (const value of catalog?.itemProperties ?? []) {
    const property = asObject(value)
    if (
      typeof property.abbreviation !== 'string' ||
      (property.source !== undefined && typeof property.source !== 'string')
    )
      continue
    const abbreviation = property.abbreviation.trim().toUpperCase()
    const source = str(property.source).trim().toUpperCase() || 'PHB'
    const reference = `${abbreviation}|${source}`
    if (!homebrewWeaponProperty.test(reference)) continue
    propertyOptions.set(
      reference,
      propertyOptions.has(reference) || property.sourceIdentityConflict
        ? null
        : `${str(property.name) || str(first(property.entries).name) || abbreviation} (${source})`,
    )
  }

  const combinedBonus = row.bonusWeapon !== undefined
  const splitBonus = row.bonusWeaponAttack !== undefined || row.bonusWeaponDamage !== undefined
  return (
    <FieldGroup label="Weapon stats">
      <div className="grid gap-3">
        <ChoiceField
          label="Weapon category"
          value={str(row.weaponCategory)}
          options={[
            ['', 'Select category'],
            ['simple', 'Simple'],
            ['martial', 'Martial'],
          ]}
          onChange={(weaponCategory) => patch({ weaponCategory: weaponCategory || undefined })}
        />
        <ChoiceField
          label="Damage type"
          value={str(row.dmgType)}
          options={[['', 'Select damage type'], ...Object.entries(DAMAGE_TYPE_LABELS)]}
          onChange={(dmgType) => patch({ dmgType: dmgType || undefined })}
        />
        <TextField
          label="Damage dice"
          value={str(row.dmg1)}
          placeholder="1d8"
          onChange={(dmg1) => patch({ dmg1: dmg1 || undefined })}
        />
        {hasWeaponProperty(properties, 'V') && (
          <TextField
            label="Two-handed damage dice"
            value={str(row.dmg2)}
            placeholder="1d10"
            onChange={(dmg2) => patch({ dmg2: dmg2 || undefined })}
          />
        )}
        {(ranged || hasWeaponProperty(properties, 'T')) && (
          <TextField
            label="Range (normal/long ft.)"
            value={str(row.range)}
            placeholder="20/60"
            onChange={(range) => patch({ range: range || undefined })}
          />
        )}
      </div>
      {!propertiesEditable && <JsonFieldNotice label="Weapon properties" />}
      <fieldset disabled={!propertiesEditable} className="min-w-0 space-y-2">
        <ChoiceField
          label="Add weapon property"
          value=""
          disabled={properties.length >= MAX_HOMEBREW_WEAPON_PROPERTIES}
          options={[
            ['', 'Select property'],
            ...[...propertyOptions].flatMap(([reference, label]) =>
              label && !hasWeaponProperty(properties, reference.split('|')[0])
                ? [[reference, label] as const]
                : [],
            ),
          ]}
          onChange={(reference) => {
            if (reference) updateProperties([...properties, reference])
          }}
        />
        {!!properties.length && (
          <ul className="divide-y divide-border" aria-label="Weapon properties">
            {properties.map((reference) => {
              const label =
                propertyOptions.get(reference.includes('|') ? reference : `${reference}|PHB`) ??
                reference
              return (
                <li key={reference} className="flex items-center justify-between gap-2">
                  <span>{label}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove ${label}`}
                    onClick={() =>
                      updateProperties(properties.filter((value) => value !== reference))
                    }
                  >
                    Remove
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </fieldset>
      <FieldGroup label="Fixed bonuses">
        <div className="grid gap-3">
          {bonusField('Attack and damage bonus', 'bonusWeapon', splitBonus)}
          {bonusField('Attack bonus', 'bonusWeaponAttack', combinedBonus)}
          {bonusField('Damage bonus', 'bonusWeaponDamage', combinedBonus)}
        </div>
      </FieldGroup>
    </FieldGroup>
  )
}

function itemTypeChoices(row: Row, catalog: GameData | undefined, lockedName: boolean) {
  const types = associatePrimaryItemTypes(
    editableItemTypes.map((type) => ({ type, name: str(row.name), source: str(row.source) })),
    catalog?.itemTypes ?? [],
    catalog?.itemEntries ?? [],
  )
  return types.flatMap(({ type, primaryItemTypeText: definition }) => {
    const available = definition && !definition.diagnostics?.length
    if (equipmentTypes.includes(type) && type !== row.type && (lockedName || !available)) return []
    return [[type, definition ? `${definition.name} (${type})` : type] as const]
  })
}

const featCategories = ['', 'O', 'G', 'FS', 'EB'].map(
  (code) => [code, code ? featCategoryToFull(code) : 'Uncategorized'] as const,
)

function FeatFields({ row, patch, locked }: { row: Row; patch: RowPatch; locked: boolean }) {
  if (locked) {
    return (
      <p className="text-sm text-muted-foreground">
        Installed feat mechanics are locked to preserve characters that already use this feat.
      </p>
    )
  }

  const bonus = readFeatBonus(row.ability)
  const ability = bonus ?? {}
  const choice = asObject(ability.choose)
  const from = Array.isArray(choice.from) ? choice.from : []
  const increase = ability.choose ? 'choice' : row.ability ? 'fixed' : ''

  return (
    <>
      <ChoiceField
        label="Feat category"
        value={str(row.category)}
        options={featCategories}
        onChange={(category) => patch({ category: category || undefined })}
      />
      <Toggle
        label="Repeatable feat"
        checked={row.repeatable === true}
        disabled={!!increase}
        onChange={(repeatable) => patch({ repeatable: repeatable || undefined })}
      />
      <DefenseFields row={row} patch={patch} />
      <FieldGroup label="Ability score increase">
        {bonus ? (
          <>
            <ChoiceField
              label="Increase type"
              value={increase}
              disabled={row.repeatable === true}
              options={[
                ['', 'None'],
                ['fixed', 'Fixed increases'],
                ['choice', 'Choose one ability'],
              ]}
              onChange={(type) =>
                patch({
                  ability:
                    type === 'fixed'
                      ? [{}]
                      : type === 'choice'
                        ? [{ choose: { from: [], amount: 1 } }]
                        : undefined,
                })
              }
            />
            {increase && (
              <TextField
                label="Maximum score (optional)"
                placeholder="20"
                value={num(ability.max)}
                numeric
                min={20}
                max={30}
                onChange={(value) => patch({ ability: [{ ...ability, max: cashField(value) }] })}
              />
            )}
            {increase === 'fixed' && (
              <div className="grid grid-cols-2 gap-3 @min-[36rem]:grid-cols-3">
                {ABILITY_ABBREV_ORDER.map((key) => (
                  <TextField
                    key={key}
                    label={`${ABILITY_ABBREV_TO_TITLE[key]} increase`}
                    value={num(ability[key])}
                    numeric
                    min={1}
                    max={30}
                    onChange={(value) =>
                      patch({ ability: [{ ...ability, [key]: cashField(value) }] })
                    }
                  />
                ))}
              </div>
            )}
            {increase === 'choice' && (
              <>
                <TextField
                  label="Increase amount"
                  value={num(choice.amount)}
                  placeholder="1"
                  numeric
                  min={1}
                  max={30}
                  onChange={(value) =>
                    patch({
                      ability: [{ ...ability, choose: { ...choice, amount: cashField(value) } }],
                    })
                  }
                />
                <FieldGroup label="Available abilities">
                  <div className="grid grid-cols-2 gap-2 @min-[30rem]:grid-cols-3">
                    {ABILITY_ABBREV_ORDER.map((key) => (
                      <Toggle
                        key={key}
                        label={ABILITY_ABBREV_TO_TITLE[key]}
                        checked={from.includes(key)}
                        onChange={(checked) => {
                          const available = checked
                            ? [...from, key]
                            : from.filter((value) => value !== key)
                          patch({
                            ability: [{ ...ability, choose: { ...choice, from: available } }],
                          })
                        }}
                      />
                    ))}
                  </div>
                </FieldGroup>
              </>
            )}
          </>
        ) : (
          <JsonFieldNotice label="Ability score increases" />
        )}
      </FieldGroup>
    </>
  )
}

const playerChoosesOriginFeat = ':origin'
const fixedNames = (value: unknown) =>
  Object.entries(first(value)).flatMap(([name, flag]) => (flag === true ? [name] : []))

export function LinesField({
  label,
  values,
  onChange,
  hint,
  disabled = false,
}: {
  label: string
  values: string[]
  onChange: (lines: string[]) => void
  hint: string
  disabled?: boolean
}) {
  const id = useId()
  const [text, setText] = useState(() => values.join('\n'))
  const incoming = values.join('\n')
  useEffect(() => {
    setText((current) =>
      current
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n') === incoming
        ? current
        : incoming,
    )
  }, [incoming])
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <p className="text-sm text-muted-foreground" id={`${id}-hint`}>
        {hint}
      </p>
      <Textarea
        id={id}
        aria-describedby={`${id}-hint`}
        value={text}
        rows={2}
        disabled={disabled}
        onChange={(event) => {
          const value = event.target.value
          setText(value)
          onChange(
            value
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean),
          )
        }}
      />
    </div>
  )
}

export function GrantListField({
  label,
  available,
  values,
  onChange,
}: {
  label: string
  available: readonly string[]
  values: readonly string[]
  onChange: (values: string[]) => void
}) {
  return (
    <div className="space-y-2">
      <ChoiceField
        label={label}
        value=""
        options={[
          ['', 'Select an option'],
          ...available
            .filter((value) => !values.includes(value))
            .map((value) => [value, formatProficiencyLabel(value)] as const),
        ]}
        onChange={(value) => {
          if (value) onChange([...values, value])
        }}
      />
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {values.map((value) => (
            <li key={value}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Remove ${formatProficiencyLabel(value)} from ${label.replace(/^Add /, '')}`}
                onClick={() => onChange(values.filter((candidate) => candidate !== value))}
              >
                {formatProficiencyLabel(value)} <span aria-hidden>×</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function OriginProficiencyFields({
  row,
  patch,
  edition,
  species = false,
}: {
  row: Row
  patch: RowPatch
  edition: '2014' | '2024'
  species?: boolean
}) {
  const setProficiencies = (key: string, names: string[]) => {
    if (readFirstRecord(row[key]) === undefined) return
    const retained = Object.fromEntries(
      Object.entries(first(row[key])).filter(([, value]) => value !== true),
    )
    const retainedNames = new Set(Object.keys(retained).map(normalizeOwnerIdentity))
    const value = {
      ...Object.fromEntries(
        names
          .filter((name) => !retainedNames.has(normalizeOwnerIdentity(name)))
          .map((name) => [name.toLowerCase(), true]),
      ),
      ...retained,
    }
    const layers = [
      ...(Object.keys(value).length ? [value] : []),
      ...(Array.isArray(row[key]) ? row[key].slice(1) : []),
    ]
    patch({ [key]: layers.length ? layers : undefined })
  }
  return (
    <FieldGroup label="Proficiencies">
      {readFirstRecord(row.skillProficiencies) !== undefined ? (
        <GrantListField
          label="Add skill proficiency"
          available={ALL_SKILLS}
          values={fixedNames(row.skillProficiencies)}
          onChange={(skills) => setProficiencies('skillProficiencies', skills)}
        />
      ) : (
        <JsonFieldNotice label="Skill proficiencies" />
      )}
      {readFirstRecord(row.toolProficiencies) !== undefined ? (
        <LinesField
          label="Tool proficiencies"
          values={fixedNames(row.toolProficiencies)}
          hint="Enter one tool name per line."
          onChange={(names) => setProficiencies('toolProficiencies', names)}
        />
      ) : (
        <JsonFieldNotice label="Tool proficiencies" />
      )}
      {species &&
        (['armor', 'weapons'] as const).map((domain) => {
          const field = domain === 'armor' ? 'armorProficiencies' : 'weaponProficiencies'
          const block = readSingleRecord(row[field])
          const editable =
            block &&
            Object.entries(block).every(
              ([name, value]) =>
                value === true &&
                (domain === 'armor'
                  ? ['light', 'medium', 'heavy', 'shield'].includes(name)
                  : !/[|#{}]/u.test(name)),
            )
          if (!editable) return <JsonFieldNotice key={domain} label={`${domain} training`} />
          return domain === 'armor' ? (
            <GrantListField
              key={domain}
              label="Add armor training"
              available={['light', 'medium', 'heavy', 'shield']}
              values={fixedNames(row[field])}
              onChange={(names) => setProficiencies(field, names)}
            />
          ) : (
            <LinesField
              key={domain}
              label="Weapon training"
              values={fixedNames(row[field])}
              hint="Enter simple, martial, or one available weapon name per line. Exact printing grants remain in JSON."
              onChange={(names) => setProficiencies(field, names)}
            />
          )
        })}
      {edition === '2014' ? (
        readFirstRecord(row.languageProficiencies) !== undefined ? (
          <LinesField
            label="Languages"
            values={fixedNames(row.languageProficiencies)}
            hint="Enter one language per line."
            onChange={(names) => setProficiencies('languageProficiencies', names)}
          />
        ) : (
          <JsonFieldNotice label="Languages" />
        )
      ) : (
        row.languageProficiencies !== undefined && (
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={() => patch({ languageProficiencies: undefined })}
          >
            Clear languages for 2024 rules
          </Button>
        )
      )}
    </FieldGroup>
  )
}

function originFeatChoices(catalog: GameData | undefined, draftFeats: unknown[], source: string) {
  const ownSource = normalizeOwnerIdentity(source)
  const books = new Map(
    catalog?.sources.map((book) => [normalizeOwnerIdentity(book.abbreviation), book]),
  )
  const baseFeats = (catalog?.feats ?? []).filter(
    (feat) => normalizeOwnerIdentity(feat.source) !== ownSource,
  )
  const localFeats = getPlayableHomebrewFeatRows(draftFeats).flatMap(({ row }) =>
    normalizeOwnerIdentity(row.source) === ownSource ? [row] : [],
  )
  const feats = [...baseFeats, ...localFeats]
  const counts = new Map<string, number>()
  const featKey = (name: string, source: string) =>
    normalizeOwnerIdentity(`${name.trim()}|${source.trim()}`)
  for (const { name, source } of feats) {
    const key = featKey(name, source)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return feats
    .flatMap((feat) => {
      const name = feat.name.trim()
      const printing = feat.source.trim()
      const key = normalizeOwnerIdentity(printing)
      const book = books.get(key)
      const uid = `${name}|${printing}`
      if (
        feat.category !== 'O' ||
        counts.get(featKey(name, printing)) !== 1 ||
        ('sourceIdentityConflict' in feat && feat.sourceIdentityConflict) ||
        !homebrewBackgroundFields.feats.safeParse([{ [uid]: true }]).success
      )
        return []
      if (
        key !== ownSource &&
        (book?.group === 'homebrew' ||
          book?.hasCharacterOptions === false ||
          !getSourceCompatibility(book ?? printing, '2024').compatible)
      )
        return []
      return [[uid, `${name} (${printing})`] as const]
    })
    .sort((a, b) => a[1].localeCompare(b[1]))
}

function BackgroundFields({
  row,
  patch,
  edition,
  locked,
  catalog,
  draftFeats,
}: {
  row: Row
  patch: RowPatch
  edition: '2014' | '2024'
  locked: boolean
  catalog?: GameData
  draftFeats: unknown[]
}) {
  if (locked) {
    return (
      <p className="text-sm text-muted-foreground">
        Installed background grants are locked to preserve characters that already use this
        background.
      </p>
    )
  }
  const abilities = readBackgroundAbilityPool(row.ability)
  const featProjection = readBackgroundFeat(row.feats)
  const feat = featProjection ?? {}
  const featUid = feat.anyFromCategory ? playerChoosesOriginFeat : (Object.keys(feat)[0] ?? '')
  const featOptions =
    edition === '2024' ? originFeatChoices(catalog, draftFeats, str(row.source)) : []
  const selectedFeat = featOptions.find(
    ([id]) => normalizeOwnerIdentity(id) === normalizeOwnerIdentity(featUid),
  )
  const equipment = readFlatEquipment(row.startingEquipment)
  const items = equipment?.items ?? []
  const updateEquipment = (gear: string[], value: number | undefined) => {
    const contents = value === undefined ? gear : [...gear, { value }]
    patch({ startingEquipment: contents.length ? [{ _: contents }] : undefined })
  }
  return (
    <>
      <OriginProficiencyFields row={row} patch={patch} edition={edition} />
      {edition === '2024' ? (
        <FieldGroup label="2024 origin grants">
          <FieldGroup label="Eligible ability scores">
            {abilities ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Choose at least three eligible abilities.
                </p>
                <div className="grid grid-cols-2 gap-2 @min-[30rem]:grid-cols-3">
                  {ABILITY_ABBREV_ORDER.map((ability) => (
                    <Toggle
                      key={ability}
                      label={ABILITY_ABBREV_TO_TITLE[ability]}
                      checked={abilities.includes(ability)}
                      onChange={(checked) => {
                        const distributions =
                          Array.isArray(row.ability) && row.ability.length
                            ? row.ability
                            : [
                                [2, 1],
                                [1, 1, 1],
                              ].map((weights) => ({ choose: { weighted: { from: [], weights } } }))
                        patch({
                          ability: distributions.map((entry) => {
                            const group = asObject(entry)
                            const choose = asObject(group.choose)
                            const weighted = asObject(choose.weighted)
                            const current = Array.isArray(weighted.from) ? weighted.from : []
                            const from = checked
                              ? current.includes(ability)
                                ? current
                                : [...current, ability]
                              : current.filter((key) => key !== ability)
                            return {
                              ...group,
                              choose: { ...choose, weighted: { ...weighted, from } },
                            }
                          }),
                        })
                      }}
                    />
                  ))}
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                Ability score alternatives are kept in JSON. Edit them there.
              </p>
            )}
          </FieldGroup>
          {featProjection ? (
            <ChoiceField
              label="Origin feat"
              value={selectedFeat?.[0] ?? featUid}
              options={[
                ['', 'Select an Origin feat'],
                [playerChoosesOriginFeat, 'Player chooses an Origin feat'],
                ...featOptions,
                ...(featUid && featUid !== playerChoosesOriginFeat && !selectedFeat
                  ? [[featUid, `${featUid} (Unavailable)`] as const]
                  : []),
              ]}
              onChange={(uid) => {
                if (uid === featUid) return
                patch({
                  feats:
                    uid === playerChoosesOriginFeat
                      ? [{ anyFromCategory: { category: ['O'] } }]
                      : uid
                        ? [{ [uid]: true }]
                        : undefined,
                })
              }}
            />
          ) : (
            <JsonFieldNotice label="Origin feat" />
          )}
        </FieldGroup>
      ) : (
        (row.ability !== undefined || row.feats !== undefined) && (
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={() => patch({ ability: undefined, feats: undefined })}
          >
            Clear 2024 origin grants
          </Button>
        )
      )}
      <FieldGroup label="Starting equipment">
        {equipment ? (
          <>
            <LinesField
              label="Starting items"
              values={items}
              hint="Enter one item per line with its source, such as Rope|XPHB."
              onChange={(gear) => updateEquipment(gear, equipment.money)}
            />
            <TextField
              label="Starting money (cp)"
              value={equipment.money ?? ''}
              min={0}
              max={1000000}
              numeric
              onChange={(value) => updateEquipment(items, cashField(value))}
            />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Structured starting equipment is kept in JSON. Edit it there.
          </p>
        )}
      </FieldGroup>
    </>
  )
}

const movementModes = [
  ['walk', 'Walking'],
  ['climb', 'Climbing'],
  ['swim', 'Swimming'],
  ['fly', 'Flying'],
  ['burrow', 'Burrowing'],
] as const
function DefenseFields({ row, patch }: { row: Row; patch: RowPatch }) {
  return (
    <FieldGroup label="Defenses">
      {(
        [
          ['resist', 'Add damage resistance', damageNames],
          ['immune', 'Add damage immunity', damageNames],
          ['conditionImmune', 'Add condition immunity', conditionNames],
        ] as const
      ).map(([field, label, available]) => {
        const values = readStringList(row[field])
        return values ? (
          <GrantListField
            key={field}
            label={label}
            available={available}
            values={values}
            onChange={(values) => patch({ [field]: values.length ? values : undefined })}
          />
        ) : (
          <JsonFieldNotice key={field} label={label.replace(/^Add /, '')} />
        )
      })}
    </FieldGroup>
  )
}

const damageNames = Object.values(DAMAGE_TYPE_LABELS).map((name) => name.toLowerCase())
const conditionNames = [...homebrewSpeciesConditions]

function SpeciesFields({
  row,
  patch,
  edition,
  inherit = false,
}: {
  row: Row
  patch: RowPatch
  edition: '2014' | '2024'
  inherit?: boolean
}) {
  const sizeProjection = readStringList(row.size)
  const sizes = sizeProjection ?? []
  const speed = typeof row.speed === 'number' ? { walk: row.speed } : asObject(row.speed)
  const alternatives = readSpeciesAbility(row.ability)
  const ability = alternatives?.first ?? {}
  return (
    <>
      <FieldGroup label="Size">
        {sizeProjection ? (
          <div className="grid gap-2">
            {Object.entries(RACE_SIZE_LABELS).map(([code, label]) => (
              <Toggle
                key={code}
                label={label}
                checked={sizes.includes(code)}
                onChange={(checked) => {
                  const next = checked ? [...sizes, code] : sizes.filter((size) => size !== code)
                  patch({ size: inherit && !next.length ? undefined : next })
                }}
              />
            ))}
          </div>
        ) : (
          <JsonFieldNotice label="Sizes" />
        )}
      </FieldGroup>
      <FieldGroup label="Movement and senses">
        {inherit && (
          <p className="text-sm text-muted-foreground">
            Leave speeds empty to inherit the parent’s movement. A custom movement profile needs a
            walking speed.
          </p>
        )}
        <div className="grid gap-3 @min-[24rem]:grid-cols-2">
          {movementModes.map(([mode, label]) => (
            <TextField
              key={mode}
              label={`${label} speed (ft.)`}
              value={num(speed[mode])}
              min={0}
              max={200}
              numeric
              onChange={(value) => {
                const next = {
                  ...speed,
                  [mode]: cashField(value),
                  ...(mode === 'fly' && !Number(value) && { canHover: undefined }),
                }
                patch({
                  speed:
                    inherit && !Object.values(next).some((entry) => typeof entry === 'number')
                      ? undefined
                      : next,
                })
              }}
            />
          ))}
          <TextField
            label="Darkvision (ft.)"
            value={num(row.darkvision)}
            min={1}
            max={200}
            numeric
            onChange={(value) => patch({ darkvision: cashField(value) })}
          />
        </div>
        {inherit && row.speed !== undefined && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => patch({ speed: undefined })}
          >
            Use parent movement speeds
          </Button>
        )}
        {typeof speed.fly === 'number' && speed.fly > 0 && (
          <Toggle
            label="Can hover"
            checked={speed.canHover === true}
            onChange={(canHover) => patch({ speed: { ...speed, canHover } })}
          />
        )}
      </FieldGroup>
      <DefenseFields row={row} patch={patch} />
      <OriginProficiencyFields row={row} patch={patch} edition={edition} species />
      {edition === '2014' ? (
        <FieldGroup label="Ability score adjustments">
          {alternatives ? (
            <>
              {!!alternatives.rest.length && (
                <p className="text-sm text-muted-foreground">
                  These fields edit the first ability alternative. Other alternatives are kept in
                  JSON.
                </p>
              )}
              <div className="grid gap-3 @min-[24rem]:grid-cols-2">
                {ABILITY_ABBREV_ORDER.map((key) => (
                  <TextField
                    key={key}
                    label={`${ABILITY_ABBREV_TO_TITLE[key]} adjustment`}
                    value={num(ability[key])}
                    min={-4}
                    max={4}
                    numeric
                    onChange={(value) => {
                      const next = { ...ability }
                      if (Number(value)) next[key] = Number(value)
                      else delete next[key]
                      const remaining = [
                        ...(Object.keys(next).length ? [next] : []),
                        ...alternatives.rest,
                      ]
                      patch({ ability: remaining.length ? remaining : undefined })
                    }}
                  />
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Ability score alternatives are kept in JSON. Edit them there.
            </p>
          )}
        </FieldGroup>
      ) : (
        row.ability !== undefined && (
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={() => patch({ ability: undefined })}
          >
            Clear ability adjustments for 2024 rules
          </Button>
        )
      )}
    </>
  )
}

function SpeciesTraits({
  row,
  patch,
  edition,
  locked,
}: {
  row: Row
  patch: RowPatch
  edition: '2014' | '2024'
  locked: boolean
}) {
  const [selection, setSelection] = useState(0)
  const [revision, setRevision] = useState(0)
  const entryProjection = readFormArray(row.entries)
  const entries = entryProjection ?? []
  const selected = entries[selection]
  const trait = asObject(selected)
  const editable =
    trait.type === 'entries' &&
    typeof trait.name === 'string' &&
    Object.keys(trait).every((key) => ['type', 'name', 'entries', 'data'].includes(key)) &&
    (trait.data === undefined ||
      (asObject(trait.data).isFeature === true &&
        Object.keys(asObject(trait.data)).length === 1)) &&
    (trait.entries === undefined ||
      (Array.isArray(trait.entries) && trait.entries.every((line) => typeof line === 'string')))
  const update = (change: Row) =>
    patch({
      entries: entries.map((entry, index) =>
        index === selection ? { ...asObject(entry), ...change } : entry,
      ),
    })
  if (!entryProjection)
    return (
      <FieldGroup label="Species traits">
        <JsonFieldNotice label="Traits" />
      </FieldGroup>
    )
  if (locked && entries.every((entry) => typeof entry === 'string')) {
    return <RulesText row={row} patch={patch} edition={edition} />
  }
  return (
    <FieldGroup label="Species traits">
      {!locked && (
        <Button
          size="sm"
          variant="outline"
          type="button"
          onClick={() => {
            patch({
              entries: [
                ...entries,
                { type: 'entries', name: '', entries: [], data: { isFeature: true } },
              ],
            })
            setSelection(entries.length)
          }}
        >
          Add trait
        </Button>
      )}
      {entries.length > 0 && (
        <>
          <ChoiceField
            label="Trait"
            value={String(selection)}
            options={entries.map((entry, index) => [
              String(index),
              str(asObject(entry).name) || `Trait ${index + 1}`,
            ])}
            onChange={(value) => setSelection(Number(value))}
          />
          {editable ? (
            <div className="grid gap-3" key={`${selection}-${revision}`}>
              <TextField
                label="Trait name"
                value={str(trait.name)}
                disabled={locked}
                maxLength={128}
                onChange={(name) => update({ name })}
              />
              <RulesText row={trait} patch={update} edition={edition} label="Trait rules text" />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              This entry is preserved. View it in Preview or JSON.
            </p>
          )}
          {!locked && (
            <Button
              size="sm"
              variant="ghost"
              type="button"
              onClick={() => {
                patch({ entries: entries.filter((_, index) => index !== selection) })
                setSelection(Math.max(0, selection - 1))
                setRevision(revision + 1)
              }}
            >
              Remove trait
            </Button>
          )}
        </>
      )}
    </FieldGroup>
  )
}

export function EditorFields({
  family,
  row,
  patch,
  lockedName,
  catalog,
  edition,
  draftFeats,
  draftSpecies,
}: {
  family: EditorFamily
  row: Row
  patch: RowPatch
  lockedName: boolean
  catalog?: GameData
  edition: '2014' | '2024'
  draftFeats: unknown[]
  draftSpecies?: readonly unknown[]
}) {
  const identity = (
    <TextField
      label="Name"
      value={str(row.name)}
      disabled={lockedName}
      onChange={(name) => patch({ name })}
      maxLength={128}
    />
  )
  return (
    <div className="space-y-4">
      {family !== 'spell' && <FieldGroup label="Basics">{identity}</FieldGroup>}
      {family === 'spell' ? (
        <SpellFields
          row={row}
          patch={patch}
          catalog={catalog}
          edition={edition}
          identity={identity}
        />
      ) : family === 'feat' ? (
        <FeatFields row={row} patch={patch} locked={lockedName} />
      ) : family === 'background' ? (
        <BackgroundFields
          row={row}
          patch={patch}
          edition={edition}
          locked={lockedName}
          catalog={catalog}
          draftFeats={draftFeats}
        />
      ) : family === 'race' || family === 'subrace' ? (
        lockedName ? (
          <p className="text-sm text-muted-foreground">
            Existing species grants are locked to preserve characters that already use this species.
          </p>
        ) : (
          <>
            {family === 'subrace' && (
              <ChoiceField
                label="Parent species"
                value={str(row.raceName)}
                options={[
                  ['', 'Choose a species from this bundle'],
                  ...[
                    ...new Set(
                      (draftSpecies ?? [])
                        .map((entry) => asObject(entry))
                        .filter(({ source }) => source === row.source)
                        .map(({ name }) => str(name))
                        .filter(Boolean),
                    ),
                  ],
                ]}
                onChange={(raceName) => patch({ raceName, raceSource: row.source })}
              />
            )}
            <SpeciesFields
              row={row}
              patch={patch}
              edition={edition}
              inherit={family === 'subrace'}
            />
          </>
        )
      ) : (
        <>
          <div className="grid gap-3">
            <ChoiceField
              label="Item type"
              value={str(row.type) || 'wondrous'}
              disabled={lockedName && equipmentTypes.includes(str(row.type))}
              options={[
                ['wondrous', 'Wondrous item'],
                ...itemTypeChoices(row, catalog, lockedName),
              ]}
              onChange={(type) => patch(itemTypePatch(row, type))}
            />
            <ChoiceField
              label="Rarity"
              value={str(row.rarity)}
              options={rarities}
              onChange={(rarity) => patch({ rarity })}
            />
            <TextField
              label="Weight (lb)"
              value={num(row.weight)}
              numeric
              min={0}
              onChange={(value) => patch({ weight: cashField(value) })}
            />
            <TextField
              label="Price (cp)"
              value={num(row.value)}
              numeric
              min={0}
              onChange={(value) => patch({ value: cashField(value) })}
            />
          </div>
          <ChoiceField
            label="Attunement"
            value={typeof row.reqAttune === 'string' ? 'specific' : row.reqAttune ? 'required' : ''}
            options={[
              ['', 'Not required'],
              ['required', 'Required'],
              ['specific', 'Specific requirement'],
            ]}
            onChange={(value) =>
              patch({
                reqAttune:
                  value === 'specific'
                    ? 'by a spellcaster'
                    : value === 'required'
                      ? true
                      : undefined,
              })
            }
          />
          {typeof row.reqAttune === 'string' && (
            <TextField
              label="Attunement requirement"
              value={row.reqAttune}
              onChange={(reqAttune) => patch({ reqAttune })}
            />
          )}
          {typeof row.reqAttune === 'string' && (
            <p className="text-sm text-muted-foreground">
              The requirement appears in the item details. Confirm eligibility when attuning the
              item.
            </p>
          )}
          <DefenseFields row={row} patch={patch} />
          <FieldGroup label="Magic bonuses" defaultOpen={false}>
            <div className="grid gap-3 @min-[24rem]:grid-cols-2">
              {(
                [
                  ['bonusSpellAttack', 'Spell attack bonus'],
                  ['bonusSpellSaveDc', 'Spell save DC bonus'],
                  ['bonusSavingThrow', 'Saving throw bonus'],
                  ['bonusAbilityCheck', 'Ability check bonus'],
                ] as const
              ).map(([field, label]) => (
                <TextField
                  key={field}
                  label={label}
                  value={typeof row[field] === 'string' ? (row[field] as string) : num(row[field])}
                  numeric
                  min={-10}
                  max={10}
                  onChange={(value) => patch({ [field]: value === '' ? undefined : Number(value) })}
                />
              ))}
            </div>
          </FieldGroup>
          <EquipmentItemFields row={row} patch={patch} catalog={catalog} />
          <Toggle
            label="Has charges"
            checked={
              row.charges !== undefined ||
              row.recharge !== undefined ||
              row.rechargeAmount !== undefined
            }
            onChange={(enabled) =>
              patch(
                enabled
                  ? { charges: 1 }
                  : { charges: undefined, recharge: undefined, rechargeAmount: undefined },
              )
            }
          />
          {(row.charges !== undefined ||
            row.recharge !== undefined ||
            row.rechargeAmount !== undefined) && (
            <FieldGroup label="Charges">
              <div className="grid gap-3">
                <TextField
                  label="Maximum charges"
                  value={itemChargeInput(row.charges)}
                  placeholder="5 or 1d6 + 1"
                  maxLength={40}
                  onChange={(value) => patch({ charges: itemChargeValue(value) })}
                />
                <ChoiceField
                  label="Recharge timing"
                  value={str(row.recharge)}
                  options={[
                    ['', 'No recharge timing'],
                    ...Object.entries(homebrewItemRechargeLabels),
                  ]}
                  onChange={(recharge) =>
                    patch({
                      recharge: recharge || undefined,
                      ...(!recharge && { rechargeAmount: undefined }),
                    })
                  }
                />
                {!!row.recharge && (
                  <TextField
                    label="Charges regained"
                    value={itemChargeInput(row.rechargeAmount)}
                    placeholder="1 or 1d6 + 1"
                    maxLength={40}
                    onChange={(value) => patch({ rechargeAmount: itemChargeValue(value) })}
                  />
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                Describe how charges are spent and recovered in Rules text. Those rules appear in
                the item preview and equipment details.
              </p>
            </FieldGroup>
          )}
        </>
      )}
      {family === 'race' || family === 'subrace' ? (
        <SpeciesTraits row={row} patch={patch} edition={edition} locked={lockedName} />
      ) : (
        <FieldGroup label="Rules">
          <RulesText row={row} patch={patch} edition={edition} />
        </FieldGroup>
      )}
    </div>
  )
}

export function canEditRow(family: EditorFamily, row: Row) {
  if (family === 'magicvariant') return !!str(row.source ?? asObject(row.inherits).source)
  if (!str(row.source) || '_copy' in row) return false
  if (family === 'item')
    return (
      ((row.type === undefined && row.wondrous === true) ||
        editableItemTypes.includes(str(row.type))) &&
      (row.reqAttune === undefined ||
        typeof row.reqAttune === 'boolean' ||
        typeof row.reqAttune === 'string')
    )
  return family !== 'spell' || (!!str(row.school) && typeof row.level === 'number')
}
