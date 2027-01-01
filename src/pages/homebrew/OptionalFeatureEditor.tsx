import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { Button } from '@/components/ui/button'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { asObject } from '@/lib/5etools/parsers/shared'
import type { GameData } from '@/types/5etools'
import { ChoiceField, FieldGroup, first, RulesText, str, TextField } from './EditorFields'
import { HomebrewSpellPicker } from './HomebrewSpellPicker'

type Row = Record<string, unknown>
const types = [
  ['MV:B', 'Battle Master maneuver'],
  ['EI', 'Eldritch Invocation'],
] as const
const typeOf = (row: Row) =>
  Array.isArray(row.featureType) && row.featureType[0] === 'EI' ? 'EI' : 'MV:B'
const minimum = (row: Row) => {
  const level = first(row.prerequisite).level
  return typeof level === 'number' ? level : Number(asObject(level).level ?? 1)
}
const clause = (reference: string) =>
  `You can cast {@spell ${reference}} at will without expending a spell slot.`

export function OptionalFeatureEditor({
  row,
  patch,
  edition,
  catalog,
  locked,
}: {
  row: Row
  patch: (patch: Row) => void
  edition: '2014' | '2024'
  catalog?: GameData
  locked: boolean
}) {
  const type = typeOf(row)
  const schedule = asObject(first(row.additionalSpells).innate)._
  const reference = Array.isArray(schedule) && schedule.length === 1 ? str(schedule[0]) : ''
  const entries = Array.isArray(row.entries) ? row.entries : []
  const written = reference && entries.includes(clause(reference))
  const prose = written ? entries.filter((entry) => entry !== clause(reference)) : entries
  const setSpell = (next: string) =>
    patch({
      additionalSpells: next ? [{ innate: { _: [next] } }] : undefined,
      entries: next ? [...prose, clause(next)] : prose,
    })

  return (
    <div className="space-y-4">
      <TextField
        label="Name"
        value={str(row.name)}
        maxLength={128}
        disabled={locked}
        onChange={(name) => patch({ name })}
      />
      <FieldGroup label="Class option">
        <ChoiceField
          label="Option type"
          value={type}
          options={types}
          disabled={locked}
          onChange={(next) =>
            patch({
              featureType: [next],
              additionalSpells: undefined,
              entries: prose,
              consumes: undefined,
            })
          }
        />
        <TextField
          label="Minimum class level"
          value={minimum(row) || ''}
          numeric
          min={1}
          max={20}
          disabled={locked}
          onChange={(level) =>
            patch({ prerequisite: level ? [{ level: Number(level) }] : undefined })
          }
        />
      </FieldGroup>
      {type === 'EI' && (!locked || row.additionalSpells !== undefined) && (
        <FieldGroup label="At-will spell">
          {written && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{reference.replace('|', ' · ')}</span>
              {!locked && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setSpell('')}>
                  Remove spell
                </Button>
              )}
            </div>
          )}
          {!locked && (row.additionalSpells === undefined || written) && (
            <HomebrewSpellPicker
              catalog={catalog}
              edition={edition}
              source={str(row.source)}
              minLevel={1}
              onChoose={({ name, source }) => setSpell(`${name}|${source}`)}
            />
          )}
          {row.additionalSpells !== undefined && !written && (
            <p className="text-muted-foreground">
              This imported spell grant keeps its original schedule and rules text.
            </p>
          )}
        </FieldGroup>
      )}
      {(row.additionalSpells === undefined || written) && (
        <FieldGroup label="Description">
          <RulesText
            row={{ ...row, entries: prose }}
            edition={edition}
            patch={(change) => {
              const next = Array.isArray(change.entries) ? change.entries : []
              patch({ entries: written ? [...next, clause(reference)] : next })
            }}
          />
        </FieldGroup>
      )}
    </div>
  )
}

export function DraftOptionalFeaturePreview({ row }: { row: Row }) {
  const lookup = useRawRecursiveLookup()
  return (
    <article className={rulesPreviewCardClass}>
      <GenericRulesPreviewContent
        title={str(row.name) || 'Untitled class option'}
        subtitle={`${typeOf(row) === 'EI' ? 'Eldritch Invocation' : 'Battle Master maneuver'} · Level ${minimum(row)}`}
        scrollable={false}
      >
        <GameContent
          entry={row.entries}
          recursiveLookup={lookup}
          className={rulesPreviewProseClass}
        />
      </GenericRulesPreviewContent>
    </article>
  )
}
