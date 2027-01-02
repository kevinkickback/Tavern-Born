import { useId, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { getFeatToolChoiceRule } from '@/lib/5etools/featProficiencyRules'
import { asObject } from '@/lib/5etools/parsers/shared'
import { ABILITY_ABBREV_ORDER, ABILITY_ABBREV_TO_TITLE } from '@/lib/calculations/abilityNames'
import { getGenericToolKind } from '@/lib/character/toolProficiencyChoices'
import {
  isFormRecord,
  readFormArray,
  readSingleRecord,
  readStringList,
} from '@/lib/homebrew/formProjection'
import {
  ChoiceField,
  FieldGroup,
  GrantListField,
  JsonFieldNotice,
  LinesField,
  num,
  str,
  TextField,
  Toggle,
} from './EditorFields'

type Row = Record<string, unknown>
type Props = { row: Row; patch: (patch: Row) => void }
const recordRows = (value: unknown): Row[] | undefined => {
  const values = readFormArray(value)
  return values?.every(isFormRecord) ? values : undefined
}
const editableReferences = (value: unknown) => {
  const values = typeof value === 'string' ? [value] : readFormArray(value)
  return values?.every(
    (entry) =>
      typeof entry === 'string' ||
      (isFormRecord(entry) &&
        typeof entry.name === 'string' &&
        (entry.source === undefined || typeof entry.source === 'string') &&
        Object.keys(entry).every((key) => key === 'name' || key === 'source')),
  )
}
const references = (value: unknown) =>
  Array.isArray(value)
    ? value.flatMap((value) =>
        typeof value === 'string'
          ? [value]
          : typeof asObject(value).name === 'string'
            ? [[asObject(value).name, asObject(value).source].filter(Boolean).join('|')]
            : [],
      )
    : []

function useDeclarationKeys(length: number) {
  const prefix = useId()
  const sequence = useRef(0)
  const keys = useRef<string[]>([])
  while (keys.current.length < length) keys.current.push(`${prefix}-${sequence.current++}`)
  keys.current.length = length
  return {
    keys: keys.current,
    remove: (index: number) => {
      keys.current.splice(index, 1)
    },
  }
}

function AbilityPrerequisiteFields({
  value,
  onChange,
  prefix = '',
}: {
  value: unknown
  onChange: (value: Row[] | undefined) => void
  prefix?: string
}) {
  const parsed = recordRows(value)
  const alternatives = parsed?.length ? parsed : [{}]
  const identity = useDeclarationKeys(alternatives.length)
  if (!parsed) return <JsonFieldNotice label="Ability prerequisites" />
  return (
    <div className="space-y-3">
      {alternatives.map((scores, index) => (
        <div key={identity.keys[index]} className="space-y-2">
          {alternatives.length > 1 && (
            <div className="flex items-center justify-between gap-2">
              <span>Ability alternative {index + 1}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  identity.remove(index)
                  onChange(alternatives.filter((_, at) => at !== index))
                }}
              >
                Remove ability alternative {index + 1}
              </Button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 @min-[36rem]:grid-cols-3">
            {ABILITY_ABBREV_ORDER.map((ability) => (
              <TextField
                key={ability}
                label={`${prefix}Minimum ${ABILITY_ABBREV_TO_TITLE[ability]}${index ? ` (ability alternative ${index + 1})` : ''}`}
                value={num(scores[ability])}
                numeric
                min={1}
                max={30}
                disabled={scores[ability] !== undefined && typeof scores[ability] !== 'number'}
                onChange={(value) => {
                  const next = { ...scores }
                  if (value) next[ability] = Number(value)
                  else delete next[ability]
                  if (!Object.keys(next).length) identity.remove(index)
                  const updated = alternatives.flatMap((row, at) =>
                    at !== index ? [row] : Object.keys(next).length ? [next] : [],
                  )
                  onChange(updated.length ? updated : undefined)
                }}
              />
            ))}
          </div>
        </div>
      ))}
      {parsed.length > 0 && alternatives.length < 6 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange([...alternatives, {}])}
        >
          Add ability alternative
        </Button>
      )}
    </div>
  )
}

function ProficiencyRequirementFields({
  value,
  onChange,
  prefix = '',
}: {
  value: unknown
  onChange: (value: unknown) => void
  prefix?: string
}) {
  const parsed = recordRows(value)
  const alternatives = parsed ?? []
  const identity = useDeclarationKeys(alternatives.length)
  if (!parsed) return <JsonFieldNotice label="Proficiency prerequisites" />
  const update = (change: Row) =>
    onChange(
      Array.isArray(change.proficiency) && !change.proficiency.length
        ? undefined
        : change.proficiency,
    )
  return (
    <fieldset className="space-y-3">
      <legend>Proficiency alternatives (any one alternative is sufficient)</legend>
      {alternatives.map((requirement, alternative) => (
        <div key={identity.keys[alternative]} className="grid gap-2 @md:grid-cols-2">
          {(['weapon', 'armor'] as const).map((kind) => (
            <ChoiceField
              key={kind}
              label={`${prefix}${kind === 'armor' ? 'Armor' : 'Weapon'} proficiency alternative ${alternative + 1}`}
              value={str(requirement[kind])}
              disabled={requirement[kind] !== undefined && typeof requirement[kind] !== 'string'}
              options={
                kind === 'weapon'
                  ? [
                      ['', 'None'],
                      ['simple', 'Simple weapons'],
                      ['martial', 'Martial weapons'],
                    ]
                  : [
                      ['', 'None'],
                      ['light', 'Light armor'],
                      ['medium', 'Medium armor'],
                      ['heavy', 'Heavy armor'],
                      ['shield', 'Shields'],
                    ]
              }
              onChange={(value) => {
                const changed = Object.fromEntries(
                  Object.entries({ ...requirement, [kind]: value || undefined }).filter(
                    ([, value]) => value !== undefined,
                  ),
                )
                if (!Object.keys(changed).length) identity.remove(alternative)
                const next = alternatives.flatMap((item, i) =>
                  i !== alternative ? [item] : Object.keys(changed).length ? [changed] : [],
                )
                update({
                  proficiency: next.length ? next : undefined,
                })
              }}
            />
          ))}
          <p className="text-xs text-muted-foreground">
            When both fields are set, both proficiencies are required.
          </p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              identity.remove(alternative)
              update({ proficiency: alternatives.filter((_, i) => i !== alternative) })
            }}
          >
            Remove proficiency alternative {alternative + 1}
          </Button>
        </div>
      ))}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={alternatives.length >= 16}
        onClick={() =>
          update({
            proficiency: [...alternatives, { armor: 'shield' }],
          })
        }
      >
        Add proficiency alternative
      </Button>
    </fieldset>
  )
}

export function PrerequisiteFields({
  row,
  patch,
  levelLabel = 'Minimum character level',
}: Props & { levelLabel?: string }) {
  const parsed = recordRows(row.prerequisite)
  const alternatives = parsed?.length ? parsed : [{}]
  const identity = useDeclarationKeys(alternatives.length)
  if (!parsed)
    return (
      <FieldGroup label="Prerequisites">
        <JsonFieldNotice label="Prerequisites" />
      </FieldGroup>
    )
  const update = (index: number, change: Row) => {
    const changed = Object.fromEntries(
      Object.entries({ ...alternatives[index], ...change }).filter(
        ([, value]) => value !== undefined,
      ),
    )
    if (!Object.keys(changed).length) identity.remove(index)
    const next = alternatives.flatMap((row, at) =>
      at !== index ? [row] : Object.keys(changed).length ? [changed] : [],
    )
    patch({ prerequisite: next.length ? next : undefined })
  }
  return (
    <FieldGroup label="Prerequisites">
      <p className="text-sm text-muted-foreground">Meet every requirement in one alternative.</p>
      {alternatives.map((condition, index) => {
        const prefix = index ? `Alternative ${index + 1}: ` : ''
        const level =
          typeof condition.level === 'number' ? condition.level : asObject(condition.level).level
        const owner = asObject(asObject(condition.level).class)
        return (
          <div key={identity.keys[index]} className="space-y-3 border-b pb-3">
            <div className="flex items-center justify-between gap-2">
              <span>Alternative {index + 1}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  identity.remove(index)
                  patch({
                    prerequisite:
                      alternatives.length > 1
                        ? alternatives.filter((_, at) => at !== index)
                        : undefined,
                  })
                }}
              >
                Remove alternative {index + 1}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <TextField
                label={index === 0 ? levelLabel : `${levelLabel} for alternative ${index + 1}`}
                value={num(level)}
                numeric
                min={1}
                max={20}
                disabled={
                  condition.level !== undefined &&
                  typeof condition.level !== 'number' &&
                  (!isFormRecord(condition.level) ||
                    (condition.level.level !== undefined &&
                      typeof condition.level.level !== 'number'))
                }
                onChange={(value) =>
                  update(index, {
                    level: value
                      ? isFormRecord(condition.level)
                        ? { ...asObject(condition.level), level: Number(value) }
                        : Number(value)
                      : undefined,
                  })
                }
              />
              <TextField
                label={`${prefix}Class for minimum level (name|source)`}
                value={references([owner]).join('')}
                disabled={
                  condition.level !== undefined &&
                  typeof condition.level !== 'number' &&
                  (!isFormRecord(condition.level) ||
                    (condition.level.class !== undefined &&
                      (!isFormRecord(condition.level.class) ||
                        !editableReferences([condition.level.class]))))
                }
                onChange={(value) => {
                  const [name, source] = value.split('|')
                  update(index, {
                    level: name
                      ? {
                          ...asObject(condition.level),
                          level: Number(level) || 1,
                          class: { name, ...(source && { source }) },
                        }
                      : isFormRecord(condition.level)
                        ? { ...condition.level, class: undefined }
                        : Number(level) || undefined,
                  })
                }}
              />
            </div>
            <ChoiceField
              label={`${prefix}Spellcasting requirement`}
              disabled={['spellcasting', 'spellcasting2020', 'spellcastingFeature'].some(
                (key) => condition[key] !== undefined && typeof condition[key] !== 'boolean',
              )}
              value={
                condition.spellcasting2020
                  ? 'spellcasting2020'
                  : condition.spellcastingFeature
                    ? 'spellcastingFeature'
                    : condition.spellcasting
                      ? 'spellcasting'
                      : ''
              }
              options={[
                ['', 'None'],
                ['spellcasting', 'Can cast spells'],
                ['spellcasting2020', 'Spellcasting or Pact Magic'],
                ['spellcastingFeature', 'Spellcasting feature'],
              ]}
              onChange={(key) =>
                update(index, {
                  spellcasting: undefined,
                  spellcasting2020: undefined,
                  spellcastingFeature: undefined,
                  ...(key && { [key]: true }),
                })
              }
            />
            <AbilityPrerequisiteFields
              value={condition.ability}
              prefix={prefix}
              onChange={(ability) => update(index, { ability })}
            />
            <FieldGroup
              label="Additional requirements"
              defaultOpen={[
                'feat',
                'feature',
                'spell',
                'race',
                'class',
                'background',
                'pact',
                'patron',
                'proficiency',
              ].some((key) => condition[key] !== undefined)}
            >
              {(['feat', 'feature', 'spell', 'race', 'class', 'background'] as const).map((key) =>
                editableReferences(condition[key]) ? (
                  <LinesField
                    hint=""
                    key={key}
                    label={`${prefix}${key[0].toUpperCase() + key.slice(1)} requirements (one per line)`}
                    values={references(
                      typeof condition[key] === 'string' ? [condition[key]] : condition[key],
                    )}
                    onChange={(values) =>
                      update(index, {
                        [key]: values.length
                          ? ['race', 'class', 'background'].includes(key)
                            ? values.map((value) => {
                                const [name, source] = value.split('|')
                                return { name, ...(source && { source }) }
                              })
                            : values
                          : undefined,
                      })
                    }
                  />
                ) : (
                  <JsonFieldNotice key={key} label={`${key} prerequisites`} />
                ),
              )}
              <ProficiencyRequirementFields
                value={condition.proficiency}
                prefix={prefix}
                onChange={(proficiency) => update(index, { proficiency })}
              />
              <TextField
                label={`${prefix}Required pact`}
                value={str(condition.pact)}
                disabled={condition.pact !== undefined && typeof condition.pact !== 'string'}
                onChange={(value) => update(index, { pact: value || undefined })}
              />
              <TextField
                label={`${prefix}Required patron`}
                value={str(condition.patron)}
                disabled={condition.patron !== undefined && typeof condition.patron !== 'string'}
                onChange={(value) => update(index, { patron: value || undefined })}
              />
            </FieldGroup>
          </div>
        )
      })}
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() =>
          patch({
            prerequisite: [...parsed, { level: 1 }],
          })
        }
      >
        Add prerequisite alternative
      </Button>
    </FieldGroup>
  )
}

export function OptionProgressionFields({
  row,
  patch,
  feat = false,
  field = 'optionalfeatureProgression',
}: Props & { feat?: boolean; field?: 'optionalfeatureProgression' | 'featProgression' }) {
  const categories = field === 'featProgression'
  const parsed = recordRows(row[field])
  const declarations = parsed ?? []
  const identity = useDeclarationKeys(declarations.length)
  if (!parsed)
    return (
      <FieldGroup
        label={
          categories ? 'Feat progression' : feat ? 'Class option grant' : 'Class option progression'
        }
      >
        <JsonFieldNotice label={categories ? 'Feat progressions' : 'Class option progressions'} />
      </FieldGroup>
    )
  const change = (index: number, value: Row) =>
    patch({
      [field]: declarations.map((row, at) => (at === index ? { ...row, ...value } : row)),
    })
  return (
    <FieldGroup
      label={
        categories ? 'Feat progression' : feat ? 'Class option grant' : 'Class option progression'
      }
    >
      {declarations.map((declaration, index) => {
        const schedule = Array.isArray(declaration.progression)
          ? Object.fromEntries(
              declaration.progression.map((count, level) => [String(level + 1), count]),
            )
          : asObject(declaration.progression)
        const scheduleEditable =
          (declaration.progression === undefined ||
            Array.isArray(declaration.progression) ||
            isFormRecord(declaration.progression)) &&
          Object.entries(schedule).every(
            ([level, count]) =>
              typeof count === 'number' &&
              (feat ? level === '*' : /^(?:[1-9]|1\d|20)$/.test(level)),
          )
        const codes = readStringList(declaration[categories ? 'category' : 'featureType'])
        return (
          <div key={identity.keys[index]} className="space-y-3 border-b pb-3">
            <TextField
              label="Choice name"
              value={str(declaration.name)}
              onChange={(name) => change(index, { name })}
            />
            <TextField
              label={
                categories
                  ? 'Feat category codes (comma separated)'
                  : feat
                    ? 'Option type code'
                    : 'Option type codes (comma separated)'
              }
              value={codes?.join(', ') ?? ''}
              disabled={codes === undefined}
              onChange={(value) =>
                change(index, {
                  [categories ? 'category' : 'featureType']: value
                    .split(',')
                    .map((value) => value.trim())
                    .filter(Boolean),
                })
              }
            />
            {!scheduleEditable ? (
              <JsonFieldNotice label="Option progression counts" />
            ) : feat ? (
              <TextField
                label="Number of options"
                value={num(schedule['*'])}
                numeric
                min={1}
                max={32}
                onChange={(count) => change(index, { progression: { '*': Number(count) } })}
              />
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Enter the total choices available at each class level. The count carries forward.
                </p>
                {Object.entries(schedule).map(([level, count]) => (
                  <div key={level} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                    <TextField
                      label="Class level"
                      value={level}
                      numeric
                      min={1}
                      max={20}
                      onChange={(next) => {
                        if (!next || next in schedule) return
                        const copy = { ...schedule }
                        delete copy[level]
                        change(index, { progression: { ...copy, [next]: count } })
                      }}
                    />
                    <TextField
                      label={`Total options at level ${level}`}
                      value={num(count)}
                      numeric
                      min={0}
                      max={32}
                      onChange={(value) =>
                        change(index, { progression: { ...schedule, [level]: Number(value) } })
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const next = { ...schedule }
                        delete next[level]
                        change(index, { progression: next })
                      }}
                    >
                      Remove level {level}
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={Object.keys(schedule).length >= 20}
                  onClick={() => {
                    const next = Array.from({ length: 20 }, (_, index) => String(index + 1)).find(
                      (level) => !(level in schedule),
                    )
                    if (next) change(index, { progression: { ...schedule, [next]: 0 } })
                  }}
                >
                  Add progression level
                </Button>
              </>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                identity.remove(index)
                const next = declarations.filter((_, at) => at !== index)
                patch({ [field]: next.length ? next : undefined })
              }}
            >
              Remove progression {index + 1}
            </Button>
          </div>
        )
      })}
      {(!feat || !declarations.length) && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            patch({
              [field]: [
                ...declarations,
                {
                  name: categories ? 'Feats' : 'Class options',
                  [categories ? 'category' : 'featureType']: categories ? ['G'] : [],
                  progression: feat ? { '*': 1 } : { '1': 1 },
                },
              ],
            })
          }
        >
          Add {categories ? 'feat progression' : feat ? 'class option grant' : 'option progression'}
        </Button>
      )}
    </FieldGroup>
  )
}

export function FeatGrantFields({ row, patch }: Props) {
  return (
    <>
      <FieldGroup label="Proficiency grants">
        {(['armor', 'weapons'] as const).map((domain) => {
          const field = domain === 'armor' ? 'armorProficiencies' : 'weaponProficiencies'
          const available =
            domain === 'armor' ? ['light', 'medium', 'heavy', 'shield'] : ['simple', 'martial']
          const block = readSingleRecord(row[field])
          if (
            !block ||
            Object.entries(block).some(
              ([name, value]) =>
                value !== true ||
                (domain === 'armor' ? !available.includes(name) : /[|#{}]/u.test(name)),
            )
          )
            return (
              <JsonFieldNotice
                key={domain}
                label={`${domain === 'armor' ? 'Armor' : 'Weapon'} training`}
              />
            )
          const values = Object.entries(block)
            .filter(([, value]) => value === true)
            .map(([name]) => name)
          return (
            <div key={domain} className="space-y-3">
              <Toggle
                label={`Grant ${domain === 'armor' ? 'armor training' : 'weapon training'}`}
                checked={row[field] !== undefined}
                onChange={(checked) => patch({ [field]: checked ? [{}] : undefined })}
              />
              {row[field] !== undefined && (
                <GrantListField
                  label={`Add ${domain === 'armor' ? 'armor training' : 'weapon category'}`}
                  available={available}
                  values={
                    domain === 'armor'
                      ? values
                      : values.filter((name) => available.includes(name.toLowerCase()))
                  }
                  onChange={(names) =>
                    patch({
                      [field]: [
                        Object.fromEntries(
                          [
                            ...names,
                            ...(domain === 'weapons'
                              ? values.filter((name) => !available.includes(name.toLowerCase()))
                              : []),
                          ].map((name) => [name, true]),
                        ),
                      ],
                    })
                  }
                />
              )}
              {row[field] !== undefined && domain === 'weapons' && (
                <LinesField
                  label="Fixed weapon names"
                  values={values.filter((name) => !available.includes(name.toLowerCase()))}
                  hint="One available weapon name per line. Exact printing grants remain in JSON."
                  onChange={(names) =>
                    patch({
                      [field]: [
                        Object.fromEntries(
                          [
                            ...values.filter((name) => available.includes(name.toLowerCase())),
                            ...names,
                          ].map((name) => [name, true]),
                        ),
                      ],
                    })
                  }
                />
              )}
            </div>
          )
        })}

        {(['skills', 'tools', 'languages'] as const).map((domain) => {
          const field = {
            skills: 'skillProficiencies',
            tools: 'toolProficiencies',
            languages: 'languageProficiencies',
          }[domain]
          const projection = readSingleRecord(row[field])
          const block = projection ?? {}
          const choose = asObject(block.choose)
          const choiceEditable =
            (block.choose === undefined ||
              (isFormRecord(block.choose) &&
                readStringList(choose.from) !== undefined &&
                (choose.count === undefined || typeof choose.count === 'number'))) &&
            Object.entries(block).every(
              ([key, value]) =>
                (key !== 'any' && !(domain === 'tools' && getGenericToolKind(key))) ||
                typeof value === 'number',
            )
          const toolRule =
            domain === 'tools'
              ? getFeatToolChoiceRule({
                  name: str(row.name),
                  source: str(row.source),
                  installedHomebrew: true,
                  toolProficiencies: row.toolProficiencies,
                })
              : undefined
          const toolKeys = {
            tool: 'any',
            "artisan's tools": 'anyArtisansTool',
            'musical instrument': 'anyMusicalInstrument',
            'gaming set': 'anyGamingSet',
          }
          const setToolChoice = (key: string, count: number) => {
            const fixed = Object.fromEntries(
              Object.entries(block).filter(([key]) => !getGenericToolKind(key)),
            )
            const next = { ...fixed, ...(key && count > 0 && { [key]: count }) }
            patch({ [field]: Object.keys(next).length ? [next] : undefined })
          }
          const update = (next: Row) => {
            const cleaned = Object.fromEntries(
              Object.entries({ ...block, ...next }).filter(([, value]) => value !== undefined),
            )
            patch({ [field]: Object.keys(cleaned).length ? [cleaned] : undefined })
          }
          return (
            <div key={domain} className="space-y-3">
              <Toggle
                label={`Grant ${domain}`}
                checked={row[field] !== undefined}
                onChange={(checked) => patch({ [field]: checked ? [{}] : undefined })}
              />
              {row[field] !== undefined && !projection && (
                <JsonFieldNotice label={`${domain} grants`} />
              )}
              {row[field] !== undefined && projection && (
                <>
                  <LinesField
                    hint=""
                    label={`Fixed ${domain} (one per line)`}
                    values={Object.entries(block).flatMap(([key, value]) =>
                      value === true && (domain !== 'tools' || !getGenericToolKind(key))
                        ? [key]
                        : [],
                    )}
                    onChange={(names) => {
                      const retained = Object.fromEntries(
                        Object.entries(block).filter(
                          ([key, value]) =>
                            value !== true || (domain === 'tools' && getGenericToolKind(key)),
                        ),
                      )
                      patch({
                        [field]: [
                          {
                            ...retained,
                            ...Object.fromEntries(names.map((name) => [name.toLowerCase(), true])),
                          },
                        ],
                      })
                    }}
                  />
                  {!choiceEditable && <JsonFieldNotice label={`${domain} choices`} />}
                  {domain === 'tools' && (
                    <ChoiceField
                      label="Tool choice group"
                      disabled={!choiceEditable}
                      value={toolRule ? toolKeys[toolRule.kind] : ''}
                      options={[
                        ['', 'No tool choices'],
                        ['any', 'Any tools'],
                        ['anyArtisansTool', 'Artisan’s tools'],
                        ['anyMusicalInstrument', 'Musical instruments'],
                        ['anyGamingSet', 'Gaming sets'],
                      ]}
                      onChange={(key) => setToolChoice(key, toolRule?.count ?? 1)}
                    />
                  )}
                  <TextField
                    label={`Number of ${domain} to choose`}
                    disabled={!choiceEditable}
                    value={num(toolRule?.count ?? block.any ?? choose.count)}
                    numeric
                    min={0}
                    max={6}
                    onChange={(value) =>
                      domain === 'tools'
                        ? setToolChoice(toolRule ? toolKeys[toolRule.kind] : 'any', Number(value))
                        : update({
                            any:
                              choose.from && Number(value) > 0
                                ? undefined
                                : Number(value) || undefined,
                            choose:
                              choose.from && Number(value) > 0
                                ? { ...choose, count: Number(value) }
                                : undefined,
                          })
                    }
                  />
                  {domain === 'skills' && (block.any || block.choose) ? (
                    <LinesField
                      hint=""
                      label="Eligible skills (empty allows any skill)"
                      disabled={!choiceEditable}
                      values={references(choose.from)}
                      onChange={(from) =>
                        update({
                          any: from.length ? undefined : (block.any ?? choose.count ?? 1),
                          choose: from.length
                            ? {
                                ...choose,
                                from: from.map((name) => name.toLowerCase()),
                                count: block.any ?? choose.count ?? 1,
                              }
                            : undefined,
                        })
                      }
                    />
                  ) : null}
                </>
              )}
            </div>
          )
        })}
        <Toggle
          label="Grant Expertise in one proficient skill"
          checked={row.expertise !== undefined}
          onChange={(checked) =>
            patch({ expertise: checked ? [{ anyProficientSkill: 1 }] : undefined })
          }
        />
      </FieldGroup>
      <OptionProgressionFields row={row} patch={patch} feat />
    </>
  )
}
