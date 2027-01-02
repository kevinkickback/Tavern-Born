import { Button } from '@/components/ui/button'
import { asObject } from '@/lib/5etools/parsers/shared'
import { isFormRecord, readStringList } from '@/lib/homebrew/formProjection'
import { readFlatClassToolChoice, readFlatClassTools } from '@/lib/provenance/classTools'
import { normalizeKey, stripItemTag } from '@/lib/provenance/normalization'
import { ChoiceField, JsonFieldNotice, LinesField, str, TextField } from './EditorFields'

type Row = Record<string, unknown>
const categories = [
  ['any', 'Any tool'],
  ['anyArtisansTool', 'Artisan’s tools'],
  ['anyMusicalInstrument', 'Musical instruments'],
  ['anyGamingSet', 'Gaming sets'],
] as const
const labels = Object.fromEntries(categories)
const poolLabels: Record<string, string> = {
  any: 'tool',
  anyArtisansTool: "artisan's tools",
  anyMusicalInstrument: 'musical instrument',
  anyGamingSet: 'gaming set',
}

export function ClassToolFields({
  value,
  onChange,
}: {
  value: Row
  onChange: (value: Row) => void
}) {
  const representable =
    readStringList(value.tools) !== undefined &&
    (value.toolProficiencies === undefined ||
      (Array.isArray(value.toolProficiencies) &&
        value.toolProficiencies.every(
          (block) =>
            isFormRecord(block) &&
            Object.entries(block).every(([key, rule]) => {
              if (rule === true) return true
              if (categories.some(([category]) => category === key))
                return typeof rule === 'number' || rule === ''
              return (
                key === 'choose' &&
                isFormRecord(rule) &&
                Object.keys(rule).every((name) => name === 'from' || name === 'count') &&
                readStringList(rule.from) !== undefined &&
                (rule.count === undefined || typeof rule.count === 'number' || rule.count === '')
              )
            }),
        )))
  if (!representable) return <JsonFieldNotice label="Tool proficiencies" />
  const descriptions = Array.isArray(value.tools) ? value.tools.map(str) : []
  const readable = (name: string, names = descriptions) =>
    names.find((label) => normalizeKey(label) === normalizeKey(name)) ?? name
  const blocks = Array.isArray(value.toolProficiencies) ? value.toolProficiencies.map(asObject) : []
  const block = blocks[0] ?? {}
  const structured = Array.isArray(value.toolProficiencies)
  const flat = readFlatClassTools(descriptions)
  const fixed = structured
    ? Object.entries(block)
        .filter(([, flag]) => flag === true)
        .map(([name]) => readable(name))
    : Array.isArray(value.tools)
      ? value.tools.map(str)
      : []
  const choices = Object.entries(block).filter(([, flag]) => flag !== true)
  const save = (next: Row, fixedLabels = descriptions) => {
    const tools = Object.entries(next).map(([name, rule]) =>
      rule === true
        ? readable(name, fixedLabels)
        : name === 'choose'
          ? `Choose ${String(asObject(rule).count ?? 1)} from: ${(Array.isArray(asObject(rule).from) ? (asObject(rule).from as string[]) : []).join(', ')}`
          : `Choose ${String(rule)} ${labels[name] ?? name}`,
    )
    onChange({
      ...value,
      tools: tools.length ? tools : undefined,
      toolProficiencies: tools.length ? [next] : undefined,
    })
  }
  if (
    !structured &&
    (descriptions.some((name) => readFlatClassToolChoice(name)) || flat.unsupported.length)
  )
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          Imported tool declarations are preserved in JSON. Supported declarations can be converted
          below; independent lists and other declarations remain editable in JSON.
        </p>
        {flat.unsupported.length === 0 &&
          flat.choices.filter((choice) => choice.choose).length <= 1 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const next: Row = Object.fromEntries(
                  flat.fixed.map((name) => [normalizeKey(name), true]),
                )
                for (const choice of flat.choices)
                  for (const [key, rule] of Object.entries(choice))
                    next[key] = key === 'choose' ? rule : Number(next[key] ?? 0) + Number(rule)
                save(next)
              }}
            >
              Edit tool choices
            </Button>
          )}
      </div>
    )
  const alternatives =
    blocks.length > 1 &&
    blocks.every((block) => {
      const entries = Object.entries(block)
      return entries.length === 1 && entries[0][1] === 1 && poolLabels[entries[0][0]]
    })
  return (
    <>
      {blocks.length <= 1 && (
        <LinesField
          label="Fixed tool proficiencies"
          values={fixed}
          hint="One fixed tool per line. Editing structured controls also updates the tool description."
          onChange={(tools) => {
            if (!structured) onChange({ ...value, tools })
            else
              save(
                {
                  ...Object.fromEntries(choices),
                  ...Object.fromEntries(
                    tools.map((name) => [normalizeKey(stripItemTag(name)), true]),
                  ),
                },
                tools,
              )
          }}
        />
      )}
      {blocks.length > 1 ? (
        <>
          <p className="text-sm text-muted-foreground">
            Imported alternative tool packages are preserved in JSON.
          </p>
          {alternatives && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                save({
                  choose: {
                    from: [...new Set(blocks.map((block) => poolLabels[Object.keys(block)[0]]))],
                    count: 1,
                  },
                })
              }
            >
              Edit as one tool choice
            </Button>
          )}
        </>
      ) : (
        <>
          {choices.map(([key, rule], index) => {
            const choose = asObject(rule)
            return (
              <fieldset key={key} className="space-y-3 rounded-md border p-3">
                <legend className="px-1 text-sm">Tool choice {index + 1}</legend>
                <div className="grid gap-3 @min-[24rem]:grid-cols-2">
                  <ChoiceField
                    label={`Tool choice ${index + 1} category`}
                    value={key}
                    options={[...categories, ['choose', 'Choose from a list'] as const].filter(
                      ([category]) => category === key || block[category] === undefined,
                    )}
                    onChange={(category) => {
                      if (category !== key && block[category] !== undefined) return
                      const next = { ...block }
                      delete next[key]
                      next[category] =
                        category === 'choose'
                          ? { from: [], count: 1 }
                          : typeof rule === 'number'
                            ? rule
                            : 1
                      save(next)
                    }}
                  />
                  <TextField
                    label={`Tool choice ${index + 1} count`}
                    numeric
                    min={1}
                    max={32}
                    value={String(key === 'choose' ? (choose.count ?? 1) : rule)}
                    onChange={(input) =>
                      save({
                        ...block,
                        [key]:
                          key === 'choose'
                            ? { ...choose, count: input === '' ? '' : Number(input) }
                            : input === ''
                              ? ''
                              : Number(input),
                      })
                    }
                  />
                </div>
                {key === 'choose' && (
                  <LinesField
                    label={`Tool choice ${index + 1} eligible tools`}
                    values={Array.isArray(choose.from) ? choose.from.map(str) : []}
                    hint="One tool name per line. For a single pick, standard categories such as musical instrument can also be listed."
                    onChange={(from) => save({ ...block, choose: { ...choose, from } })}
                  />
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const next = { ...block }
                    delete next[key]
                    save(next)
                  }}
                >
                  Remove tool choice {index + 1}
                </Button>
              </fieldset>
            )
          })}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={choices.length >= 5}
            onClick={() => {
              const key = [...categories.map(([key]) => key), 'choose'].find(
                (key) => block[key] === undefined,
              )
              if (key)
                save({
                  ...Object.fromEntries(
                    fixed.map((name) => [normalizeKey(stripItemTag(name)), true]),
                  ),
                  ...block,
                  [key]: key === 'choose' ? { from: [], count: 1 } : 1,
                })
            }}
          >
            Add tool choice
          </Button>
        </>
      )}
    </>
  )
}
