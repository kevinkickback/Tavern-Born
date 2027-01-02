import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  homebrewCreatureChallenges,
  homebrewCreatureSizes,
} from '@/lib/5etools/homebrewCreatureSchema'
import { asObject } from '@/lib/5etools/parsers/shared'
import { ABILITY_ABBREV_ORDER, ABILITY_ABBREV_TO_TITLE } from '@/lib/calculations/abilityNames'
import { RACE_SIZE_LABELS } from '@/lib/calculations/raceUtils'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { isFormRecord, readStringList } from '@/lib/homebrew/formProjection'
import { COMPANION_MOVEMENT_MODES } from '@/lib/schema/customCompanionSchema'
import {
  ChoiceField,
  FieldGroup,
  JsonFieldNotice,
  LinesField,
  num,
  RulesText,
  str,
  TextField,
  Toggle,
} from './EditorFields'

type Row = Record<string, unknown>
type Patch = (patch: Row) => void
const grid = 'grid gap-3 @min-[24rem]:grid-cols-2 @min-[36rem]:grid-cols-3'
const integer = (value: string) => (value === '' ? undefined : Number(value))
const lists = {
  senses: 'Senses',
  languages: 'Languages',
  vulnerable: 'Damage vulnerabilities',
  resist: 'Damage resistances',
  immune: 'Damage immunities',
  conditionImmune: 'Condition immunities',
} as const

function BonusFields({
  label,
  value,
  keys,
  patch,
}: {
  label: string
  value: unknown
  keys: readonly string[]
  patch: (value: unknown) => void
}) {
  if (value !== undefined && !isFormRecord(value))
    return (
      <FieldGroup label={label}>
        <JsonFieldNotice label={label} />
      </FieldGroup>
    )
  const bonuses = asObject(value)
  return (
    <FieldGroup label={label} defaultOpen={value !== undefined}>
      <Toggle
        label={`Add ${label.toLowerCase()}`}
        checked={value !== undefined}
        onChange={(enabled) => patch(enabled ? {} : undefined)}
      />
      {value !== undefined && (
        <>
          <p className="text-sm text-muted-foreground">
            Enter fixed bonuses, including their sign. Leave other fields empty.
          </p>
          <div className={grid}>
            {keys.map((key) => (
              <TextField
                key={key}
                label={`${ABILITY_ABBREV_TO_TITLE[key] ?? key} ${label === 'Saving throws' ? 'save' : 'skill'} bonus`}
                value={str(bonuses[key])}
                disabled={bonuses[key] !== undefined && typeof bonuses[key] !== 'string'}
                placeholder="+4"
                onChange={(next) => {
                  const updated = { ...bonuses }
                  if (next === '') delete updated[key]
                  else updated[key] = next
                  patch(updated)
                }}
              />
            ))}
          </div>
          {keys.some((key) => bonuses[key] !== undefined && typeof bonuses[key] !== 'string') && (
            <JsonFieldNotice label={`${label} bonuses with structured values`} />
          )}
        </>
      )}
    </FieldGroup>
  )
}

function CreatureRules({
  row,
  field,
  label,
  edition,
  patch,
}: {
  row: Row
  field: string
  label: string
  edition: '2014' | '2024'
  patch: Patch
}) {
  const [selection, setSelection] = useState(0)
  const [revision, setRevision] = useState(0)
  const original = row[field]
  const rows = Array.isArray(original) ? original : []
  const selected = Math.min(selection, Math.max(0, rows.length - 1))
  if (
    original !== undefined &&
    (!Array.isArray(original) ||
      rows.some((value) => {
        const entry = asObject(value)
        return (
          !isFormRecord(value) ||
          (entry.type !== undefined && entry.type !== 'entries') ||
          !Object.keys(entry).length ||
          typeof entry.name !== 'string' ||
          (entry.entries !== undefined && !Array.isArray(entry.entries))
        )
      }))
  )
    return (
      <FieldGroup label={label}>
        <p className="text-muted-foreground">
          This structured section is preserved. Edit it in JSON.
        </p>
      </FieldGroup>
    )
  const entry = asObject(rows[selected])
  const replace = (next: unknown[]) => patch({ [field]: next.length ? next : undefined })
  const update = (next: Row) =>
    replace(rows.map((current, at) => (at === selected ? { ...entry, ...next } : current)))
  return (
    <FieldGroup label={label} defaultOpen={rows.length > 0}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={rows.length >= 32}
        onClick={() => {
          replace([...rows, { name: '', entries: [] }])
          setSelection(rows.length)
        }}
      >
        Add {label.toLowerCase()}
      </Button>
      {rows.length > 0 && (
        <>
          <ChoiceField
            label={`${label} selection`}
            value={String(selected)}
            options={rows.map((value, index) => [
              String(index),
              str(asObject(value).name) || `${label} ${index + 1}`,
            ])}
            onChange={(value) => setSelection(Number(value))}
          />
          <div className="space-y-3" key={`${selected}-${revision}`}>
            <TextField
              label={`${label} name`}
              value={str(entry.name)}
              onChange={(name) => update({ name })}
            />
            <RulesText row={entry} patch={update} edition={edition} label={`${label} rules text`} />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove ${str(entry.name) || `${label} ${selected + 1}`}`}
            onClick={() => {
              replace(rows.filter((_, at) => at !== selected))
              setSelection(Math.max(0, selected - 1))
              setRevision(revision + 1)
            }}
          >
            Remove
          </Button>
        </>
      )}
    </FieldGroup>
  )
}

/** Edits native fields in place; unrelated source declarations are never reconstructed. */
export function CreatureEditorFields({
  row,
  edition,
  locked,
  patch,
}: {
  row: Row
  edition: '2014' | '2024'
  locked: boolean
  patch: Patch
}) {
  const sizeList = readStringList(row.size)
  const sizes = sizeList ?? []
  const armor = Array.isArray(row.ac) && row.ac.length === 1 ? row.ac[0] : undefined
  const armorObject = asObject(armor)
  const simpleArmor =
    row.ac === undefined ||
    (Array.isArray(row.ac) &&
      row.ac.length === 1 &&
      (armor == null ||
        typeof armor === 'number' ||
        ('ac' in armorObject && (armorObject.ac == null || typeof armorObject.ac === 'number'))))
  const hp = asObject(row.hp)
  const speed = asObject(row.speed)
  const hpEditable = row.hp === undefined || isFormRecord(row.hp)
  const speedEditable = row.speed === undefined || isFormRecord(row.speed)
  const armorSources = readStringList(armorObject.from)
  const typeEditable = row.type === undefined || typeof row.type === 'string'
  const challengeEditable = row.cr === undefined || typeof row.cr === 'string'
  const alignment = row.alignment
  return (
    <div className="@container space-y-4">
      <TextField
        label="Name"
        value={str(row.name)}
        disabled={locked}
        required
        onChange={(name) => patch({ name })}
      />
      <div className={grid}>
        <TextField
          label="Creature type"
          value={str(row.type)}
          disabled={!typeEditable}
          onChange={(type) => patch({ type })}
        />
        <ChoiceField
          label="Challenge rating"
          value={str(row.cr)}
          disabled={!challengeEditable}
          options={homebrewCreatureChallenges}
          onChange={(cr) => patch({ cr })}
        />
      </div>
      {!typeEditable && <JsonFieldNotice label="Creature type" />}
      {!challengeEditable && <JsonFieldNotice label="Challenge rating" />}
      <FieldGroup label="Size and alignment">
        {!sizeList && <JsonFieldNotice label="Creature sizes" />}
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {homebrewCreatureSizes.map((size) => (
            <Toggle
              key={size}
              label={RACE_SIZE_LABELS[size]}
              checked={sizes.includes(size)}
              disabled={!sizeList}
              onChange={(enabled) =>
                patch({
                  size: enabled ? [...sizes, size] : sizes.filter((value) => value !== size),
                })
              }
            />
          ))}
        </div>
        {alignment === undefined ||
        (Array.isArray(alignment) && alignment.every((value) => typeof value === 'string')) ? (
          <fieldset className="space-y-2">
            <legend className="font-medium">Alignment</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {Object.entries({
                L: 'Lawful',
                N: 'Neutral',
                C: 'Chaotic',
                G: 'Good',
                E: 'Evil',
                U: 'Unaligned',
                A: 'Any alignment',
              }).map(([code, label]) => (
                <Toggle
                  key={code}
                  label={label}
                  checked={Array.isArray(alignment) && alignment.includes(code)}
                  onChange={(enabled) => {
                    const current = Array.isArray(alignment) ? alignment : []
                    const next = enabled
                      ? [...current, code]
                      : current.filter((value) => value !== code)
                    patch({ alignment: next.length ? next : undefined })
                  }}
                />
              ))}
            </div>
          </fieldset>
        ) : (
          <p className="text-muted-foreground">
            Structured alignment is preserved. Edit it in JSON.
          </p>
        )}
      </FieldGroup>
      <FieldGroup label="Armor and hit points">
        <div className={grid}>
          {simpleArmor ? (
            <TextField
              label="Armor class"
              numeric
              min={0}
              value={num(typeof armor === 'number' ? armor : armorObject.ac)}
              onChange={(value) =>
                patch({
                  ac: [
                    !Object.keys(armorObject).length
                      ? integer(value)
                      : { ...armorObject, ac: integer(value) },
                  ],
                })
              }
            />
          ) : (
            <p className="text-muted-foreground">
              Structured armor class is preserved. Edit it in JSON.
            </p>
          )}
          <TextField
            label="Hit point average"
            numeric
            min={0}
            value={num(hp.average)}
            disabled={!hpEditable || (hp.average !== undefined && typeof hp.average !== 'number')}
            onChange={(value) => patch({ hp: { ...hp, average: integer(value) } })}
          />
          <TextField
            label="Hit point formula"
            value={str(hp.formula)}
            disabled={!hpEditable || (hp.formula !== undefined && typeof hp.formula !== 'string')}
            onChange={(formula) => patch({ hp: { ...hp, formula } })}
          />
        </div>
        {!hpEditable && <JsonFieldNotice label="Hit points" />}
        {hpEditable && hp.average !== undefined && typeof hp.average !== 'number' && (
          <JsonFieldNotice label="Hit point average" />
        )}
        {hpEditable && hp.formula !== undefined && typeof hp.formula !== 'string' && (
          <JsonFieldNotice label="Hit point formula" />
        )}
        {'ac' in armorObject && (
          <LinesField
            label="Armor sources"
            values={armorSources ?? []}
            disabled={!armorSources}
            hint="One armor description per line."
            onChange={(from) =>
              patch({ ac: [{ ...armorObject, from: from.length ? from : undefined }] })
            }
          />
        )}
        {'ac' in armorObject && !armorSources && <JsonFieldNotice label="Armor sources" />}
      </FieldGroup>
      <FieldGroup label="Ability scores">
        <div className={grid}>
          {ABILITY_ABBREV_ORDER.map((key) =>
            typeof row[key] === 'number' || row[key] === undefined ? (
              <TextField
                key={key}
                label={ABILITY_ABBREV_TO_TITLE[key]}
                numeric
                min={1}
                max={99}
                value={num(row[key])}
                onChange={(value) => patch({ [key]: integer(value) })}
              />
            ) : (
              <p key={key} className="text-muted-foreground">
                {ABILITY_ABBREV_TO_TITLE[key]} is structured. Edit it in JSON.
              </p>
            ),
          )}
        </div>
      </FieldGroup>
      <FieldGroup label="Movement">
        <div className={grid}>
          {COMPANION_MOVEMENT_MODES.map((key) =>
            typeof speed[key] === 'number' || speed[key] === undefined ? (
              <TextField
                key={key}
                label={`${key} speed`}
                numeric
                min={0}
                value={num(speed[key])}
                disabled={!speedEditable}
                onChange={(value) => {
                  const next = { ...speed }
                  if (value === '') delete next[key]
                  else next[key] = Number(value)
                  patch({ speed: next })
                }}
              />
            ) : (
              <p key={key} className="text-muted-foreground">
                Conditional {key} movement is preserved. Edit it in JSON.
              </p>
            ),
          )}
        </div>
        {!speedEditable && <JsonFieldNotice label="Movement" />}
      </FieldGroup>
      <BonusFields
        label="Saving throws"
        value={row.save}
        keys={ABILITY_ABBREV_ORDER}
        patch={(save) => patch({ save })}
      />
      <BonusFields
        label="Skills"
        value={row.skill}
        keys={ALL_SKILLS}
        patch={(skill) => patch({ skill })}
      />
      <FieldGroup label="Senses, languages and defenses" defaultOpen={false}>
        <TextField
          label="Passive Perception"
          numeric
          min={0}
          value={num(row.passive)}
          onChange={(value) => patch({ passive: integer(value) })}
        />
        {Object.entries(lists).map(([field, label]) =>
          row[field] === undefined ||
          (Array.isArray(row[field]) && row[field].every((value) => typeof value === 'string')) ? (
            <LinesField
              key={field}
              label={label}
              values={(row[field] ?? []) as string[]}
              hint="One value per line."
              onChange={(values) => patch({ [field]: values.length ? values : undefined })}
            />
          ) : (
            <p key={field} className="text-muted-foreground">
              Structured {label.toLowerCase()} are preserved. Edit them in JSON.
            </p>
          ),
        )}
      </FieldGroup>
      {(['trait', 'action', 'bonus', 'reaction'] as const).map((field) => (
        <CreatureRules
          key={field}
          row={row}
          field={field}
          label={
            { trait: 'Trait', action: 'Action', bonus: 'Bonus action', reaction: 'Reaction' }[field]
          }
          edition={edition}
          patch={patch}
        />
      ))}
    </div>
  )
}
