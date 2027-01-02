import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { getClassCastingTemplates } from '@/lib/homebrew/classCastingTemplates'
import type { GameData } from '@/types/5etools'
import type { HomebrewClassCasting } from '@/types/classCasting'
import { ChoiceField, FieldGroup, LinesField, TextField } from './EditorFields'

const levels = Array.from({ length: 20 }, (_, index) => String(index + 1))
const ranks = Array.from({ length: 9 }, (_, index) => index + 1)
const zeros = () => levels.map(() => 0)
const abilities = [
  ['int', 'Intelligence'],
  ['wis', 'Wisdom'],
  ['cha', 'Charisma'],
  ['str', 'Strength'],
  ['dex', 'Dexterity'],
  ['con', 'Constitution'],
] as const
const progressions = [
  ['full', 'Full caster'],
  ['1/2', 'Half caster, round down'],
  ['1/3', 'One-third caster'],
  ['artificer', 'Half caster, round up'],
  ['pact', 'Pact Magic'],
] as const
const modes = [
  ['known', 'Spells known'],
  ['daily', 'Prepare from class list'],
  ['spellbook', 'Spellbook'],
] as const
const keyFor = ({ name, source }: { name: string; source: string }) => `${name}|${source}`
const labelFor = ({ name, source }: { name: string; source: string }) => `${name} (${source})`

const blank = (): HomebrewClassCasting => ({
  ability: 'int',
  mode: 'known',
  progression: 'full',
  level: 1,
  slots: levels.map(() => ranks.map(() => 0)),
  cantrips: zeros(),
  spells: zeros(),
})

export function ClassCastingFields({
  value,
  catalog,
  edition,
  source,
  locked,
  missingFeature,
  addFeature,
  onChange,
}: {
  value?: HomebrewClassCasting
  catalog?: GameData
  edition: '2014' | '2024'
  source: string
  locked: boolean
  missingFeature: boolean
  addFeature: () => void
  onChange: (value?: HomebrewClassCasting) => void
}) {
  const [level, setLevel] = useState('1')
  const [base, setBase] = useState('')
  const castingTemplatesList = useMemo(
    () => getClassCastingTemplates(locked ? undefined : catalog, edition),
    [catalog, edition, locked],
  )
  const rowIndex = Number(level) - 1
  const set = (next: Partial<HomebrewClassCasting>) => value && onChange({ ...value, ...next })
  const update = (field: 'cantrips' | 'spells' | 'preparation', input: string) =>
    value &&
    set({
      [field]: (value[field] ?? zeros()).map((current, index) =>
        index === rowIndex ? Number(input) : current,
      ),
    })
  const template = castingTemplatesList.find((entry) => keyFor(entry) === base)
  return (
    <FieldGroup label="Spellcasting">
      {locked ? (
        <p className="text-muted-foreground">
          {value
            ? `${modes.find(([mode]) => mode === value.mode)?.[1]} from level ${value.level}. Casting rules are locked for installed classes.`
            : 'This class has no spellcasting progression.'}
        </p>
      ) : !value ? (
        <div className="grid gap-2">
          <ChoiceField
            label="Casting template"
            value={base}
            options={[
              ['', 'Choose a class progression'],
              ...castingTemplatesList.map((entry) => [keyFor(entry), labelFor(entry)] as const),
            ]}
            onChange={setBase}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!template}
              onClick={() => template && onChange(template.casting)}
            >
              Use casting template
            </Button>
            <Button type="button" variant="outline" onClick={() => onChange(blank())}>
              Create casting progression
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <ChoiceField
              label="Casting mode"
              options={modes}
              value={value.mode}
              onChange={(mode) =>
                set({
                  mode: mode as HomebrewClassCasting['mode'],
                  preparedOnLevelUp: undefined,
                  preparationFormula: undefined,
                  preparation: mode === 'spellbook' ? zeros() : undefined,
                  spells: zeros(),
                })
              }
            />
            <ChoiceField
              label="Casting ability"
              options={abilities}
              value={value.ability}
              onChange={(ability) => set({ ability: ability as HomebrewClassCasting['ability'] })}
            />
            <ChoiceField
              label="First casting level"
              options={levels}
              value={String(value.level)}
              onChange={(level) => set({ level: Number(level) })}
            />
            <ChoiceField
              label="Multiclass slot progression"
              options={progressions}
              value={value.progression}
              onChange={(progression) =>
                set({ progression: progression as HomebrewClassCasting['progression'] })
              }
            />
            {value.mode !== 'known' && (
              <ChoiceField
                label="Preparation limit"
                options={[
                  ['', 'Set by class level'],
                  ['level', 'Class level + ability modifier'],
                  ['halfDown', 'Half class level rounded down + ability modifier'],
                  ['halfUp', 'Half class level rounded up + ability modifier'],
                ]}
                value={value.preparationFormula ?? ''}
                onChange={(formula) =>
                  set({
                    preparationFormula: (formula ||
                      undefined) as HomebrewClassCasting['preparationFormula'],
                    preparation:
                      !formula && value.mode === 'spellbook'
                        ? (value.preparation ?? zeros())
                        : undefined,
                  })
                }
              />
            )}
          </div>
          {missingFeature && (
            <Button type="button" variant="outline" onClick={addFeature}>
              Add Spellcasting feature at level {value.level}
            </Button>
          )}
          <ChoiceField
            label="Edit casting at level"
            value={level}
            options={levels}
            onChange={setLevel}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label="Total cantrips"
              value={value.cantrips[rowIndex]}
              numeric
              min={0}
              max={40}
              onChange={(input) => update('cantrips', input)}
            />
            {(value.mode !== 'daily' || !value.preparationFormula) && (
              <TextField
                label={value.mode === 'daily' ? 'Prepared spell limit' : 'Total spells learned'}
                value={value.spells[rowIndex]}
                numeric
                min={0}
                max={value.mode === 'daily' ? 40 : 200}
                onChange={(input) => update('spells', input)}
              />
            )}
            {value.mode === 'spellbook' && !value.preparationFormula && (
              <TextField
                label="Prepared spell limit"
                value={value.preparation?.[rowIndex] ?? 0}
                numeric
                min={0}
                max={40}
                onChange={(input) => update('preparation', input)}
              />
            )}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {ranks.map((rank) => (
              <TextField
                key={rank}
                label={`Rank ${rank} slots`}
                value={value.slots[rowIndex][rank - 1]}
                numeric
                min={0}
                max={40}
                onChange={(input) =>
                  set({
                    slots: value.slots.map((row, index) =>
                      index !== rowIndex
                        ? row
                        : row.map((count, col) => (col === rank - 1 ? Number(input) : count)),
                    ),
                  })
                }
              />
            ))}
          </div>
          {rowIndex < 19 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const fill = (rows: number[]) =>
                  rows.map((row, index) => (index > rowIndex ? rows[rowIndex] : row))
                set({
                  cantrips: fill(value.cantrips),
                  spells: fill(value.spells),
                  preparation: value.preparation && fill(value.preparation),
                  slots: value.slots.map((row, index) =>
                    index > rowIndex ? [...value.slots[rowIndex]] : row,
                  ),
                })
              }}
            >
              Copy this row through level 20
            </Button>
          )}
          <ChoiceField
            label="Base spell list"
            value={value.listBase ? keyFor(value.listBase) : ''}
            options={[
              ['', 'Use explicitly listed spells'],
              ...castingTemplatesList.map((entry) => [keyFor(entry), labelFor(entry)] as const),
            ]}
            onChange={(key) => {
              const row = castingTemplatesList.find((entry) => keyFor(entry) === key)
              set({ listBase: row && { name: row.name, source: row.source } })
            }}
          />
          <LinesField
            key={source}
            label="Additional spell printings"
            values={value.spellList ?? []}
            hint="Enter one spell per line as Name|Source, such as Guidance|XPHB."
            onChange={(spellList) => set({ spellList: spellList.length ? spellList : undefined })}
          />
          <Button type="button" variant="ghost" onClick={() => onChange()}>
            Remove spellcasting progression
          </Button>
        </>
      )}
    </FieldGroup>
  )
}
