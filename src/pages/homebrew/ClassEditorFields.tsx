import { type FormEvent, useRef, useState } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { readHomebrewCastingDraft } from '@/lib/5etools/homebrewClassCastingSchema'
import { asObject } from '@/lib/5etools/parsers/shared'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { canRewriteClassDraftFeatures, classDraftFeatures } from '@/lib/homebrew/classDraftModel'
import {
  isFormRecord,
  readClassEquipment,
  readFormArray,
  readPrimaryAbility,
  readSavingThrows,
} from '@/lib/homebrew/formProjection'
import type { GameData } from '@/types/5etools'
import { MAX_HOMEBREW_CLASS_FEATURES } from '@/types/homebrew'
import { OptionProgressionFields } from './CharacterOptionFields'
import { ClassCastingFields } from './ClassCastingFields'
import {
  ChoiceField,
  FieldGroup,
  JsonFieldNotice,
  LinesField,
  RulesText,
  str,
  TextField,
} from './EditorFields'

type Row = Record<string, unknown>
const abilities = [
  ['str', 'Strength'],
  ['dex', 'Dexterity'],
  ['con', 'Constitution'],
  ['int', 'Intelligence'],
  ['wis', 'Wisdom'],
  ['cha', 'Charisma'],
] as const
const dieOptions = ['6', '8', '10', '12'].map((faces) => [faces, `d${faces}`] as const)
const levels = Array.from({ length: 20 }, (_, index) => String(index + 1))
const text = (row: Row) => `${str(row.name)} · Level ${String(row.level)}`

function CastingDraftNotice() {
  return (
    <p role="status" className="text-muted-foreground">
      Review this casting progression in JSON. Your draft is kept unchanged.
    </p>
  )
}

export function ClassEditorFields({
  row,
  document,
  edition,
  catalog,
  locked,
  patch,
}: {
  row: Row
  document: Row
  edition: '2014' | '2024'
  catalog?: GameData
  locked: boolean
  patch: (row: Row, features?: Row[]) => void
}) {
  const features = classDraftFeatures(document, row).map(
    ({ row, gainSubclassFeature }): Row & { gainSubclassFeature: boolean } => ({
      ...row,
      gainSubclassFeature,
    }),
  )
  const [selected, setSelected] = useState(0)
  const structural = canRewriteClassDraftFeatures(document, row)
  const [form, setForm] = useState<{ index: number; name: string; level: string }>()
  const [error, setError] = useState('')
  const dialogTitle = useRef<HTMLHeadingElement>(null)
  const [nameInput, setNameInput] = useState<string>()
  const feature = features[selected]
  const casting = readHomebrewCastingDraft(row.homebrewCasting)
  const invalidCasting = row.homebrewCasting !== undefined && !casting
  const opener = useRef<HTMLButtonElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const saveProjection = readSavingThrows(row.proficiency)
  const saves = saveProjection ?? []
  const primary = readPrimaryAbility(row.primaryAbility)
  const proficiencies = asObject(row.startingProficiencies)
  const startingEditable =
    row.startingProficiencies === undefined || isFormRecord(row.startingProficiencies)
  const kit = readClassEquipment(row.startingEquipment)
  const gear = kit?.items ?? []
  const updateKit = (items: string[], copper: unknown) => {
    const contents = typeof copper === 'number' ? [...items, { value: copper }] : items
    patch({
      ...row,
      startingEquipment: contents.length ? { defaultData: [{ _: contents }] } : undefined,
    })
  }

  function saveFeature(event: FormEvent) {
    event.preventDefault()
    if (!form || !structural) return
    const name = form.name.trim()
    const level = Number(form.level)
    if (!name || name.includes('|') || !levels.includes(form.level)) {
      setError('Enter a feature name without a vertical bar and choose a level from 1 to 20.')
      return
    }
    if (
      features.some(
        (entry, index) =>
          index !== form.index &&
          entry.level === level &&
          str(entry.name).toLowerCase() === name.toLowerCase(),
      )
    ) {
      setError('A feature with that name already exists at this level.')
      return
    }
    const next = [...features]
    next[form.index] = { ...(next[form.index] ?? { gainSubclassFeature: false }), name, level }
    patch(row, next)
    setSelected(form.index)
    setForm(undefined)
  }

  return (
    <div className="space-y-4">
      <TextField
        label="Name"
        value={nameInput ?? str(row.name)}
        maxLength={128}
        disabled={locked || !structural}
        onChange={(name) => {
          setNameInput(name)
          if (name.trim() && !name.includes('|')) patch({ ...row, name: name.trim() })
        }}
        onBlur={() => setNameInput(undefined)}
      />
      {!locked && (
        <OptionProgressionFields row={row} patch={(change) => patch({ ...row, ...change })} />
      )}
      <FieldGroup label="Class basics">
        <div className="grid gap-3 @min-[24rem]:grid-cols-2">
          <ChoiceField
            label="Hit die"
            value={String(asObject(row.hd).faces ?? 8)}
            options={dieOptions}
            disabled={locked}
            onChange={(faces) => patch({ ...row, hd: { number: 1, faces: Number(faces) } })}
          />
          {primary ? (
            <ChoiceField
              label="Primary ability"
              value={primary.ability}
              options={[['', 'None'], ...abilities]}
              disabled={locked}
              onChange={(ability) =>
                patch({ ...row, primaryAbility: ability ? [{ [ability]: true }] : undefined })
              }
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              Primary ability groups are kept in JSON. Edit them there.
            </p>
          )}
          {saveProjection ? (
            [0, 1].map((index) => (
              <ChoiceField
                key={index}
                label={index === 0 ? 'First saving throw' : 'Second saving throw'}
                value={str(saves[index])}
                options={[['', 'Choose an ability'], ...abilities]}
                disabled={locked}
                onChange={(ability) => {
                  const proficiency = [str(saves[0]), str(saves[1])]
                  proficiency[index] = ability
                  patch({ ...row, proficiency })
                }}
              />
            ))
          ) : (
            <JsonFieldNotice label="Saving throws" />
          )}
        </div>
      </FieldGroup>
      {!locked && (
        <>
          <FieldGroup label="Starting proficiencies">
            {!startingEditable ? (
              <JsonFieldNotice label="Starting proficiencies" />
            ) : (
              (
                [
                  [
                    'armor',
                    [
                      ['light', 'Light armor'],
                      ['medium', 'Medium armor'],
                      ['heavy', 'Heavy armor'],
                      ['shield', 'Shields'],
                    ],
                  ],
                  [
                    'weapons',
                    [
                      ['simple', 'Simple weapons'],
                      ['martial', 'Martial weapons'],
                    ],
                  ],
                ] as const
              ).map(([group, options]) => {
                const current = readFormArray(proficiencies[group])
                if (!current)
                  return <JsonFieldNotice key={group} label={`Starting ${group} proficiencies`} />
                return (
                  <div key={group} className="flex flex-wrap gap-3">
                    {options.map(([value, label]) => (
                      <label key={value} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={current.includes(value)}
                          onChange={(event) => {
                            const next = event.target.checked
                              ? [...current, value]
                              : current.filter((item) => item !== value)
                            patch({
                              ...row,
                              startingProficiencies: { ...proficiencies, [group]: next },
                            })
                          }}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                )
              })
            )}
          </FieldGroup>
          <FieldGroup label="Starting equipment">
            {kit ? (
              <>
                <LinesField
                  label="Starting items"
                  values={gear}
                  hint="Enter one item per line with its exact source, such as Rope|PHB. You can also use items from this bundle's source."
                  onChange={(items) => updateKit(items, kit.money)}
                />
                <TextField
                  label="Starting money (cp)"
                  value={kit.money ?? ''}
                  numeric
                  min={0}
                  max={1000000}
                  onChange={(value) => updateKit(gear, value === '' ? undefined : Number(value))}
                />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                Structured starting equipment is kept in JSON. Edit it there.
              </p>
            )}
          </FieldGroup>
        </>
      )}
      {invalidCasting ? (
        <FieldGroup label="Spellcasting">
          <CastingDraftNotice />
        </FieldGroup>
      ) : (
        <ClassCastingFields
          value={casting}
          catalog={catalog}
          edition={edition}
          source={str(row.source)}
          locked={locked}
          missingFeature={
            structural &&
            !!casting &&
            features.length < MAX_HOMEBREW_CLASS_FEATURES &&
            !features.some(
              (feature) =>
                str(feature.name).toLowerCase() === 'spellcasting' &&
                feature.level === casting.level,
            )
          }
          addFeature={() => {
            if (!structural || !casting || features.length >= MAX_HOMEBREW_CLASS_FEATURES) return
            patch(row, [
              ...features,
              {
                name: 'Spellcasting',
                level: casting.level,
                entries: [
                  'You can cast spells using the progression and spell list described for this class.',
                ],
              },
            ])
            setSelected(features.length)
          }}
          onChange={(homebrewCasting) => patch({ ...row, homebrewCasting })}
        />
      )}
      <FieldGroup label="Class features">
        {!structural && (
          <p role="status" className="text-muted-foreground">
            Review these class features in JSON. Their references cannot be safely edited in the
            form. Your references are kept unchanged.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {!locked && (
            <Button
              ref={addButton}
              size="sm"
              variant="outline"
              disabled={
                !structural ||
                !str(row.name).trim() ||
                str(row.name).includes('|') ||
                features.length >= MAX_HOMEBREW_CLASS_FEATURES
              }
              onClick={(event) => {
                opener.current = event.currentTarget
                setError('')
                setForm({ index: features.length, name: '', level: '1' })
              }}
            >
              Add feature
            </Button>
          )}
          {!locked && feature && (
            <>
              <Button
                ref={editButton}
                disabled={!structural}
                size="sm"
                variant="outline"
                onClick={(event) => {
                  opener.current = event.currentTarget
                  setError('')
                  setForm({
                    index: selected,
                    name: str(feature.name),
                    level: String(feature.level),
                  })
                }}
              >
                Edit feature
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!structural}
                onClick={() => {
                  patch(
                    row,
                    features.filter((_, index) => index !== selected),
                  )
                  setSelected(Math.max(0, selected - 1))
                  addButton.current?.focus()
                }}
              >
                Remove feature
              </Button>
            </>
          )}
        </div>
        {feature && (
          <>
            {!locked && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!structural}
                  checked={feature.gainSubclassFeature}
                  onChange={(event) =>
                    patch(
                      row,
                      features.map((entry, index) =>
                        index === selected
                          ? { ...entry, gainSubclassFeature: event.target.checked }
                          : entry,
                      ),
                    )
                  }
                />
                Grants a subclass feature at this level
              </label>
            )}
            <ChoiceField
              label="Feature"
              value={String(selected)}
              options={features.map((entry, index) => [String(index), text(entry)] as const)}
              onChange={(value) => setSelected(Number(value))}
            />
            <fieldset disabled={!structural}>
              <RulesText
                key={text(feature)}
                label="Feature rules text"
                row={feature}
                edition={edition}
                patch={(change) =>
                  patch(
                    row,
                    features.map((entry, index) =>
                      index === selected ? { ...entry, ...change } : entry,
                    ),
                  )
                }
              />
            </fieldset>
          </>
        )}
      </FieldGroup>
      <Dialog
        open={!!form}
        onOpenChange={(open) => {
          if (!open) setForm(undefined)
        }}
      >
        {form && (
          <DialogContent
            initialFocusRef={dialogTitle}
            onCloseAutoFocus={(event) => {
              const previous = opener.current
              const control =
                previous?.isConnected && !previous.matches(':disabled')
                  ? previous
                  : editButton.current
              if (control && !control.matches(':disabled')) {
                event.preventDefault()
                control.focus()
              }
            }}
          >
            <DialogHeader>
              <DialogTitle ref={dialogTitle} tabIndex={-1} className="outline-none">
                {form.index === features.length ? 'Add class feature' : 'Edit class feature'}
              </DialogTitle>
              <DialogDescription>Choose when this class earns the feature.</DialogDescription>
            </DialogHeader>
            <form onSubmit={saveFeature} className="space-y-4">
              <TextField
                label="Feature name"
                value={form.name}
                onChange={(name) => setForm({ ...form, name })}
                maxLength={128}
                required
              />
              <ChoiceField
                label="Feature level"
                value={form.level}
                onChange={(level) => setForm({ ...form, level })}
                options={levels}
              />
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <DialogFooter>
                <Button type="submit">Save feature</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}

export function DraftClassPreview({ row, document }: { row: Row; document: Row }) {
  const lookup = useRawRecursiveLookup()
  const features = classDraftFeatures(document, row)
    .map(({ row }) => row)
    .sort((left, right) => Number(left.level) - Number(right.level))
  const casting = readHomebrewCastingDraft(row.homebrewCasting)
  const invalidCasting = row.homebrewCasting !== undefined && !casting
  return (
    <div className={rulesPreviewCardClass}>
      <GenericRulesPreviewContent
        title={str(row.name) || 'Untitled class'}
        subtitle={[`d${String(asObject(row.hd).faces ?? 8)} Hit Die`, formatSourcePage(row.page)]
          .filter(Boolean)
          .join(' • ')}
        scrollable={false}
      >
        <div className="space-y-3">
          {invalidCasting && <CastingDraftNotice />}
          {casting && (
            <section className={rulesPreviewProseClass}>
              <h3 className="font-semibold">Casting progression</h3>
              <p>
                Starts at level {casting.level} ·{' '}
                {abilities.find(([ability]) => ability === casting.ability)?.[1]} ·{' '}
                {casting.mode === 'daily'
                  ? 'Prepared spells'
                  : casting.mode === 'spellbook'
                    ? 'Spellbook'
                    : 'Spells known'}
              </p>
              {casting.listBase && (
                <p>
                  Base spell list {casting.listBase.name} ({casting.listBase.source})
                </p>
              )}
            </section>
          )}
          {features.map((entry) => (
            <section key={text(entry)} className={rulesPreviewProseClass}>
              <h3 className="font-semibold">{text(entry)}</h3>
              <GameContent entry={entry.entries} recursiveLookup={lookup} />
            </section>
          ))}
        </div>
      </GenericRulesPreviewContent>
    </div>
  )
}
