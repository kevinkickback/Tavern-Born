import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  getClassFeatureOptionBlocks,
  replaceClassFeatureOptionBlock,
} from '@/lib/5etools/classFeatureOptions'
import { asObject } from '@/lib/5etools/parsers/shared'
import { ChoiceField, FieldGroup, LinesField, TextField } from './EditorFields'

type Row = Record<string, unknown>

export function ClassFeatureOptionFields({
  row,
  patch,
  locked,
}: {
  row: Row
  patch: (row: Row) => void
  locked: boolean
}) {
  const blocks = getClassFeatureOptionBlocks(row.entries)
  const [selected, setSelected] = useState(0)
  const index = Math.min(selected, Math.max(0, blocks.length - 1))
  const current = blocks[index]
  const block = current?.block
  const refs = Array.isArray(block?.entries) ? block.entries : []
  const editable =
    block &&
    Object.keys(block).every((key) => ['type', 'count', 'entries', 'style'].includes(key)) &&
    typeof block.count === 'number' &&
    (block.style === undefined || block.style === 'list-hang-notitle') &&
    Array.isArray(block.entries) &&
    refs.every((entry) => {
      const value = asObject(entry)
      return (
        value.type === 'refOptionalfeature' &&
        typeof value.optionalfeature === 'string' &&
        Object.keys(value).every((key) => ['type', 'optionalfeature'].includes(key))
      )
    })
  const save = (replacement: Row | undefined) => {
    if (current)
      patch({
        ...row,
        entries: replaceClassFeatureOptionBlock(row.entries, current.path, replacement),
      })
  }
  return (
    <FieldGroup label="Feature choices">
      {blocks.length > 0 && (
        <ChoiceField
          label="Option block"
          value={String(index)}
          options={blocks.map((_, i) => [String(i), `Choice ${i + 1}`] as const)}
          onChange={(value) => setSelected(Number(value))}
        />
      )}
      {block && !editable && (
        <p className="text-sm text-muted-foreground">
          This option block is preserved in JSON. Use the JSON editor to change it.
        </p>
      )}
      {editable && (
        <>
          <TextField
            label="Number of class options to choose"
            numeric
            min={1}
            max={32}
            disabled={locked}
            value={String(block.count)}
            onChange={(value) => save({ ...block, count: Number(value) })}
          />
          <LinesField
            label="Class option references"
            hint="One Name|Source per line. A name without a source refers to the 2014 Player’s Handbook (PHB). Create custom options under Class Options."
            values={refs.map((entry) => String(asObject(entry).optionalfeature))}
            disabled={locked}
            onChange={(values) =>
              save({
                ...block,
                entries: values.map((optionalfeature) => ({
                  type: 'refOptionalfeature',
                  optionalfeature,
                })),
              })
            }
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={() => save(undefined)}
          >
            Remove option block
          </Button>
        </>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={locked || !Array.isArray(row.entries) || row.entries.length >= 32}
        onClick={() => {
          patch({
            ...row,
            entries: [
              ...(Array.isArray(row.entries) ? row.entries : []),
              {
                type: 'options',
                count: 1,
                entries: [],
              },
            ],
          })
          setSelected(blocks.length)
        }}
      >
        Add option block
      </Button>
    </FieldGroup>
  )
}
