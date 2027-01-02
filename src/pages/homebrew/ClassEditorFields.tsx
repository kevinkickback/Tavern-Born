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
import { getClassNarrativeEntries } from '@/lib/5etools/classData'
import { readHomebrewCastingDraft } from '@/lib/5etools/homebrewClassCastingSchema'
import {
  getNativePreparationIssue,
  hasNativeClassCasting,
  readNativeClassCasting,
  replaceNativeHomebrewClassCasting,
} from '@/lib/5etools/nativeClassCasting'
import { asObject } from '@/lib/5etools/parsers/shared'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { getManualClassEquipmentEntries } from '@/lib/5etools/startingEquipment'
import { canRewriteClassDraftFeatures, classDraftFeatures } from '@/lib/homebrew/classDraftModel'
import { readPrimaryAbility, readSavingThrows } from '@/lib/homebrew/formProjection'
import { withStableContentKeys } from '@/lib/renderer/stableContentKeys'
import type { GameData } from '@/types/5etools'
import { MAX_HOMEBREW_CLASS_FEATURES } from '@/types/homebrew'
import { OptionProgressionFields } from './CharacterOptionFields'
import { ClassCastingFields } from './ClassCastingFields'
import { ClassEquipmentFields } from './ClassEquipmentFields'
import { ClassFeatureOptionFields } from './ClassFeatureOptionFields'
import { ClassTrainingFields } from './ClassTrainingFields'
import {
  ChoiceField,
  FieldGroup,
  JsonFieldNotice,
  RulesText,
  str,
  TextField,
  Toggle,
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
  const nativeCasting = readNativeClassCasting(row)
  const [nativeLevel, setNativeLevel] = useState('1')
  const nativeLevelIndex = Number(nativeLevel) - 1
  const nativeIssue =
    nativeCasting.issue ??
    (nativeCasting.casting && getNativePreparationIssue(row, nativeCasting.casting, features))
  const opener = useRef<HTMLButtonElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const saveProjection = readSavingThrows(row.proficiency)
  const saves = saveProjection ?? []
  const primary = readPrimaryAbility(row.primaryAbility)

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
        <>
          <OptionProgressionFields row={row} patch={(change) => patch({ ...row, ...change })} />
          <OptionProgressionFields
            row={row}
            patch={(change) => patch({ ...row, ...change })}
            field="featProgression"
          />
        </>
      )}
      <FieldGroup label="Class introduction">
        <RulesText
          row={row}
          patch={(change) => patch({ ...row, ...change })}
          edition={edition}
          label="Class introduction"
        />
      </FieldGroup>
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
            <fieldset className="col-span-full grid gap-2 @min-[24rem]:grid-cols-2">
              <legend className="mb-2 text-sm font-medium">Saving throw proficiencies</legend>
              {abilities.map(([ability, label]) => (
                <Toggle
                  key={ability}
                  label={`${label} saving throw`}
                  checked={saves.includes(ability)}
                  disabled={locked}
                  onChange={(enabled) =>
                    patch({
                      ...row,
                      proficiency: enabled
                        ? [...saves, ability]
                        : saves.filter((saved) => saved !== ability),
                    })
                  }
                />
              ))}
            </fieldset>
          ) : (
            <JsonFieldNotice label="Saving throws" />
          )}
        </div>
      </FieldGroup>
      {!locked && (
        <>
          <ClassTrainingFields row={row} patch={patch} />
          <ClassEquipmentFields row={row} patch={patch} />
        </>
      )}
      {invalidCasting ? (
        <FieldGroup label="Spellcasting">
          <CastingDraftNotice />
        </FieldGroup>
      ) : hasNativeClassCasting(row) ? (
        <FieldGroup label="Spellcasting">
          {nativeCasting.casting && !nativeIssue ? (
            <>
              <p>
                Native {nativeCasting.casting.progression === 'pact' ? 'Pact Magic ' : ''}
                {nativeCasting.casting.mode === 'daily'
                  ? 'prepared-spell'
                  : nativeCasting.casting.mode === 'spellbook'
                    ? 'spellbook'
                    : 'spells-known'}{' '}
                progression · Level {nativeCasting.casting.level} ·{' '}
                {abilities.find(([ability]) => ability === nativeCasting.casting?.ability)?.[1]}
              </p>
              <ChoiceField
                label="View native casting at level"
                value={nativeLevel}
                options={levels.map((level) => [level, level])}
                onChange={setNativeLevel}
              />
              <dl aria-label="Native casting totals" className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="font-medium">Cantrips</dt>
                  <dd>{nativeCasting.casting.cantrips[nativeLevelIndex]}</dd>
                </div>
                <div>
                  <dt className="font-medium">
                    {nativeCasting.casting.mode === 'daily'
                      ? 'Prepared spell limit'
                      : 'Spells learned'}
                  </dt>
                  <dd>
                    {nativeCasting.casting.mode === 'daily' &&
                    nativeCasting.casting.preparationFormula
                      ? 'See preparation formula'
                      : nativeCasting.casting.spells[nativeLevelIndex]}
                  </dd>
                </div>
                {nativeCasting.casting.mode === 'spellbook' && (
                  <div>
                    <dt className="font-medium">Prepared spell limit</dt>
                    <dd>
                      {nativeCasting.casting.preparationFormula
                        ? 'See preparation formula'
                        : nativeCasting.casting.preparation?.[nativeLevelIndex]}
                    </dd>
                  </div>
                )}
                <div className="col-span-full">
                  <dt className="font-medium">Spell slots</dt>
                  <dd>
                    {nativeCasting.casting.slots[nativeLevelIndex]
                      .flatMap((count, index) => (count ? [`Rank ${index + 1}: ${count}`] : []))
                      .join(' · ') || 'None'}
                  </dd>
                </div>
              </dl>
              {!locked && (
                <>
                  <p className="text-sm text-muted-foreground">
                    Customize converts the native casting fields into an editable progression. Spell
                    choices, rules text and noncasting table columns are retained.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (!nativeCasting.casting) return
                      const converted = replaceNativeHomebrewClassCasting(
                        row,
                        nativeCasting.casting,
                        features,
                      )
                      if (converted) patch(converted.row, converted.features)
                    }}
                  >
                    Customize casting progression
                  </Button>
                </>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {nativeIssue} Review the native declarations and Spellcasting feature in JSON.
            </p>
          )}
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
            <ClassFeatureOptionFields
              key={`options:${text(feature)}`}
              row={feature}
              locked={locked}
              patch={(change) =>
                patch(
                  row,
                  features.map((entry, index) => (index === selected ? change : entry)),
                )
              }
            />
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
  const manualEquipment = getManualClassEquipmentEntries(row.startingEquipment)
  const features = classDraftFeatures(document, row)
    .map(({ row }) => row)
    .sort((left, right) => Number(left.level) - Number(right.level))
  const authoredCasting = readHomebrewCastingDraft(row.homebrewCasting)
  const invalidCasting = row.homebrewCasting !== undefined && !authoredCasting
  const casting = invalidCasting
    ? undefined
    : (authoredCasting ?? readNativeClassCasting(row).casting)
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
          {getClassNarrativeEntries(row).length > 0 && (
            <section className={rulesPreviewProseClass}>
              <GameContent entry={getClassNarrativeEntries(row)} recursiveLookup={lookup} />
            </section>
          )}
          {manualEquipment.length > 0 && (
            <section className={rulesPreviewProseClass}>
              <h3 className="font-semibold">Starting equipment · manual setup</h3>
              <GameContent entry={manualEquipment} recursiveLookup={lookup} />
            </section>
          )}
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
          {Array.isArray(row.classTableGroups) &&
            withStableContentKeys(row.classTableGroups, 'class-progression').map(
              ({ entry, key }) => {
                const group = asObject(entry)
                const rows = group.rows ?? group.rowsSpellProgression
                if (!Array.isArray(group.colLabels) || !Array.isArray(rows)) return null
                return (
                  <section key={key} className={rulesPreviewProseClass}>
                    <GameContent
                      entry={{
                        type: 'table',
                        caption: group.title,
                        colLabels: ['Level', ...group.colLabels],
                        rows: rows
                          .filter(Array.isArray)
                          .map((cells, level) => [level + 1, ...cells]),
                      }}
                      recursiveLookup={lookup}
                    />
                  </section>
                )
              },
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
