import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { Button } from '@/components/ui/button'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { asObject } from '@/lib/5etools/parsers/shared'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { readFormArray, readInvocationSpell, readStringList } from '@/lib/homebrew/formProjection'
import type { GameData } from '@/types/5etools'
import { PrerequisiteFields } from './CharacterOptionFields'
import {
  ChoiceField,
  FieldGroup,
  first,
  JsonFieldNotice,
  RulesText,
  str,
  TextField,
} from './EditorFields'
import { HomebrewSpellPicker } from './HomebrewSpellPicker'

type Row = Record<string, unknown>
const types = [
  ['MV:B', 'Battle Master maneuver'],
  ['EI', 'Eldritch Invocation'],
  ['FS:F', 'Fighter Fighting Style'],
  ['MM', 'Metamagic'],
  ['PB', 'Pact Boon'],
  ['AI', 'Artificer Infusion'],
] as const
const typeOf = (row: Row) =>
  Array.isArray(row.featureType) && typeof row.featureType[0] === 'string'
    ? row.featureType[0]
    : 'MV:B'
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
  const featureTypes = readStringList(row.featureType)
  const typeEditable = featureTypes !== undefined && featureTypes.length <= 1
  const invocation = readInvocationSpell(row.additionalSpells)
  const reference = invocation?.reference ?? ''
  const entryProjection = readFormArray(row.entries)
  const entries = entryProjection ?? []
  const written = !!reference && entries.filter((entry) => entry === clause(reference)).length === 1
  const spellEditable =
    invocation !== undefined && entryProjection !== undefined && (!reference || written)
  const prose = written ? entries.filter((entry) => entry !== clause(reference)) : entries
  const setSpell = (next: string) => {
    if (!spellEditable) return
    patch({
      additionalSpells: next ? [{ innate: { _: [next] } }] : undefined,
      entries: next ? [...prose, clause(next)] : prose,
    })
  }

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
          options={[
            ...types,
            ...(!types.some(([key]) => key === type) ? [[type, type] as const] : []),
          ]}
          disabled={locked || !typeEditable}
          onChange={(next) =>
            patch({
              featureType: [next],
              additionalSpells: undefined,
              entries: written ? prose : row.entries,
              consumes: undefined,
            })
          }
        />
        {featureTypes === undefined && <JsonFieldNotice label="Option types" />}
        <TextField
          label="Option type codes (comma separated)"
          value={featureTypes?.join(', ') ?? ''}
          disabled={locked || featureTypes === undefined}
          onChange={(value) =>
            patch({
              featureType: value
                .split(',')
                .map((value) => value.trim())
                .filter(Boolean),
            })
          }
        />
      </FieldGroup>
      {!locked && <PrerequisiteFields row={row} patch={patch} levelLabel="Minimum class level" />}
      {type === 'EI' && (!locked || row.additionalSpells !== undefined) && (
        <FieldGroup label="At-will spell">
          {spellEditable && written && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{reference.replace('|', ' · ')}</span>
              {!locked && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setSpell('')}>
                  Remove spell
                </Button>
              )}
            </div>
          )}
          {!locked && spellEditable && (
            <HomebrewSpellPicker
              catalog={catalog}
              edition={edition}
              source={str(row.source)}
              minLevel={1}
              onChoose={({ name, source }) => setSpell(`${name}|${source}`)}
            />
          )}
          {!spellEditable && (
            <p className="text-muted-foreground">
              This imported spell grant keeps its original schedule and rules text.
            </p>
          )}
        </FieldGroup>
      )}
      {(row.additionalSpells === undefined || spellEditable) && (
        <FieldGroup label="Description">
          <RulesText
            row={{ ...row, entries: prose }}
            edition={edition}
            patch={(change) => {
              if (!spellEditable) return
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
        subtitle={[
          `${types.find(([key]) => key === typeOf(row))?.[1] ?? typeOf(row)} · Level ${minimum(row)}`,
          formatSourcePage(row.page),
        ]
          .filter(Boolean)
          .join(' • ')}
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
