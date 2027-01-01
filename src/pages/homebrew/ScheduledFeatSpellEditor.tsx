import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { parseAdditionalSpellFilter } from '@/lib/5etools/additionalSpells'
import { SPELL_SCHOOL_LABEL_FALLBACKS } from '@/lib/5etools/rulesetMetadata'
import type { FeatSpellScheduleRow } from '@/lib/homebrew/featSpellScheduleAuthoring'
import type { GameData } from '@/types/5etools'
import { ChoiceField, TextField, Toggle } from './EditorFields'
import { HomebrewSpellPicker } from './HomebrewSpellPicker'

export function ScheduledFeatSpellEditor({
  rows,
  onChange,
  catalog,
  edition,
  source,
}: {
  rows: FeatSpellScheduleRow[]
  onChange: (rows: FeatSpellScheduleRow[]) => void
  catalog?: GameData
  edition: '2014' | '2024'
  source: string
}) {
  const rowKeys = useRef<string[]>([])
  while (rowKeys.current.length < rows.length) rowKeys.current.push(crypto.randomUUID())
  const update = (index: number, patch: Partial<FeatSpellScheduleRow>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Spells unlock at their character level. Limited spells can have individual uses or share a
        pool.
      </p>
      {rows.map((row, index) => {
        const [frequency, limit] = row.usage.split(':')
        const shared = !!limit && !limit.endsWith('e')
        const proficiency = limit === 'pb' || limit === 'pbe'
        const filter = row.filter
          ? parseAdditionalSpellFilter(row.filter, {
              allowSchool: true,
              allowRitual: true,
              allowSpellAttack: true,
            })
          : undefined
        const changeFilter = (patch: Partial<NonNullable<typeof filter>>) => {
          const next = { level: 1, classes: [], ...filter, ...patch }
          update(index, {
            filter: [
              `level=${next.level}`,
              next.classes.length ? `class=${next.classes.join(';')}` : '',
              next.schools?.length ? `school=${next.schools.join(';')}` : '',
              next.ritual ? 'components & miscellaneous=ritual' : '',
              next.spellAttack ? 'spell attack=m;r;o' : '',
            ]
              .filter(Boolean)
              .join('|'),
          })
        }
        return (
          <fieldset key={rowKeys.current[index]} className="space-y-3 border-t border-border pt-3">
            <legend className="px-1 text-sm font-medium">Scheduled grant {index + 1}</legend>
            <div className="grid gap-3 @md:grid-cols-2">
              <ChoiceField
                label={`Gain level ${index + 1}`}
                value={String(row.level)}
                options={Array.from(
                  { length: 21 },
                  (_, i) =>
                    [String(i), i ? `Character level ${i}` : 'When the feat is gained'] as const,
                )}
                onChange={(value) => update(index, { level: Number(value) })}
              />
              <ChoiceField
                label={`Spell access ${index + 1}`}
                value={row.source}
                options={[
                  ['known', 'Learned'],
                  ['prepared', 'Always prepared'],
                  ['innate', 'Cast only'],
                ]}
                onChange={(value) =>
                  update(index, {
                    source: value as FeatSpellScheduleRow['source'],
                    usage: value === 'innate' && row.usage === 'direct' ? 'will' : row.usage,
                  })
                }
              />
              <ChoiceField
                label={`Frequency ${index + 1}`}
                value={frequency}
                options={[
                  ...(row.source !== 'innate'
                    ? [['direct', 'Spell slots / normal cantrips'] as const]
                    : []),
                  ['will', 'At will'],
                  ['ritual', 'Ritual only'],
                  ['daily', 'Per long rest'],
                  ['rest', 'Per short or long rest'],
                ]}
                onChange={(value) =>
                  update(index, {
                    usage:
                      value === 'daily' || value === 'rest'
                        ? `${value}:${value === 'rest' && proficiency ? '1' : limit?.replace(/e$/, '') || '1'}${shared ? '' : 'e'}`
                        : value,
                  })
                }
              />
              {(frequency === 'daily' || frequency === 'rest') && (
                <div className="space-y-2">
                  <Toggle
                    label={`Share uses with matching grants ${index + 1}`}
                    checked={shared}
                    onChange={(checked) =>
                      update(index, {
                        usage: `${frequency}:${limit.replace(/e$/, '')}${checked ? '' : 'e'}`,
                      })
                    }
                  />
                  {shared && (
                    <p className="text-sm text-muted-foreground">
                      One pool for grants with this access, gain level, frequency and limit.
                      Matching grants:{' '}
                      {rows
                        .flatMap((other, i) =>
                          other.source === row.source &&
                          other.level === row.level &&
                          other.usage === row.usage
                            ? [i + 1]
                            : [],
                        )
                        .join(', ')}
                      . Each casting spends 1 shared use, including chosen spells.
                    </p>
                  )}
                  {frequency === 'daily' && (
                    <Toggle
                      label={`Uses equal proficiency bonus ${index + 1}`}
                      checked={proficiency}
                      onChange={(checked) =>
                        update(index, {
                          usage: `daily:${checked ? 'pb' : '1'}${shared ? '' : 'e'}`,
                        })
                      }
                    />
                  )}
                  {!proficiency && (
                    <TextField
                      label={`Uses per ${shared ? 'pool' : 'spell'} ${index + 1}`}
                      value={Number.parseInt(limit, 10) || 1}
                      numeric
                      min={1}
                      max={Number.MAX_SAFE_INTEGER}
                      onChange={(value) => {
                        const uses = Number(value)
                        if (Number.isSafeInteger(uses) && uses > 0)
                          update(index, { usage: `${frequency}:${uses}${shared ? '' : 'e'}` })
                      }}
                    />
                  )}
                </div>
              )}
            </div>
            {row.reference ? (
              <>
                <p className="text-sm">Fixed spell: {row.reference.replace('|', ' · ')}</p>
                {!row.reference.endsWith('#c') && (
                  <ChoiceField
                    label={`Casting level ${index + 1}`}
                    value={row.reference.split('#')[1] ?? ''}
                    options={[
                      ['', 'Spell’s normal level'],
                      ...Array.from(
                        { length: 9 },
                        (_, i) => [String(i + 1), `Level ${i + 1}`] as const,
                      ),
                    ]}
                    onChange={(value) =>
                      update(index, {
                        reference: `${row.reference?.split('#')[0]}${value ? `#${value}` : ''}`,
                      })
                    }
                  />
                )}
                <HomebrewSpellPicker
                  catalog={catalog}
                  edition={edition}
                  source={source}
                  onChoose={(spell) =>
                    update(index, {
                      reference: `${spell.name}|${spell.source}${spell.level === 0 ? '#c' : ''}`,
                    })
                  }
                />
              </>
            ) : (
              <>
                <div className="grid gap-3 @md:grid-cols-2">
                  <ChoiceField
                    label={`Choice count ${index + 1}`}
                    value={String(row.count ?? 1)}
                    options={Array.from(
                      { length: 6 },
                      (_, i) => [String(i + 1), String(i + 1)] as const,
                    )}
                    onChange={(value) => update(index, { count: Number(value) })}
                  />
                  {filter && (
                    <ChoiceField
                      label={`Choice spell level ${index + 1}`}
                      value={String(filter.level)}
                      options={Array.from(
                        { length: 10 },
                        (_, i) => [String(i), i ? `Level ${i}` : 'Cantrip'] as const,
                      )}
                      onChange={(value) => changeFilter({ level: Number(value) })}
                    />
                  )}
                </div>
                {filter && (
                  <>
                    <TextField
                      label={`Class spell lists ${index + 1}`}
                      value={filter.classes.join(';')}
                      placeholder="Any class; separate names with semicolons"
                      onChange={(value) =>
                        changeFilter({
                          classes: value
                            .split(';')
                            .map((name) => name.replace(/[|={}]/g, '').trim())
                            .filter(Boolean),
                        })
                      }
                    />
                    <fieldset>
                      <legend className="mb-2 text-sm font-medium">
                        Spell schools {index + 1} (none selected means any)
                      </legend>
                      <div className="grid gap-1 @md:grid-cols-2">
                        {Object.entries(SPELL_SCHOOL_LABEL_FALLBACKS).map(([key, label]) => (
                          <Toggle
                            key={key}
                            label={`${label} ${index + 1}`}
                            checked={filter.schools?.includes(key) ?? false}
                            onChange={(checked) =>
                              changeFilter({
                                schools: checked
                                  ? [...(filter.schools ?? []), key]
                                  : filter.schools?.filter((school) => school !== key),
                              })
                            }
                          />
                        ))}
                      </div>
                    </fieldset>
                  </>
                )}
                {row.pool && (
                  <p className="text-sm">
                    Choose from: {row.pool.join(', ')}. Edit the exact pool in JSON.
                  </p>
                )}
              </>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={rows.length === 1}
              onClick={() => {
                rowKeys.current.splice(index, 1)
                onChange(rows.filter((_, i) => i !== index))
              }}
            >
              Remove scheduled grant {index + 1}
            </Button>
          </fieldset>
        )
      })}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={rows.filter((row) => !row.reference).length >= 8}
        onClick={() =>
          onChange([
            ...rows,
            { level: 0, source: 'known', usage: 'daily:1e', filter: 'level=1', count: 1 },
          ])
        }
      >
        Add spell choice
      </Button>
      {rows.filter((row) => !!row.reference).length < 24 && (
        <HomebrewSpellPicker
          catalog={catalog}
          edition={edition}
          source={source}
          onChoose={(spell) =>
            onChange([
              ...rows,
              {
                level: 0,
                source: 'known',
                usage: 'daily:1e',
                reference: `${spell.name}|${spell.source}${spell.level === 0 ? '#c' : ''}`,
              },
            ])
          }
        />
      )}
    </div>
  )
}
