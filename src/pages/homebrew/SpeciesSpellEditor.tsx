import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { parseRaceSpellBlocks } from '@/lib/5etools/raceSpells'
import { ABILITY_ABBREV_ORDER, ABILITY_ABBREV_TO_TITLE } from '@/lib/calculations/abilityNames'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { GameData, RaceAdditionalSpells } from '@/types/5etools'
import { ChoiceField, FieldGroup } from './EditorFields'
import { HomebrewSpellPicker } from './HomebrewSpellPicker'

type Grant = { reference: string; level: number; cantrip: boolean; daily: boolean }
const abilities = ABILITY_ABBREV_ORDER.map(
  (ability) => [ability, ABILITY_ABBREV_TO_TITLE[ability]] as const,
)

export function readSpeciesSpellGrants(value: unknown) {
  if (value === undefined) return { grants: [] as Grant[], ability: undefined }
  if (!Array.isArray(value) || value.length !== 1) return undefined
  try {
    const [suite] = parseRaceSpellBlocks(value as RaceAdditionalSpells[], true)
    if (
      !suite ||
      suite.name ||
      suite.abilityOptions?.length ||
      suite.choices.length ||
      suite.expanded?.length ||
      suite.grants.some(
        (grant) =>
          grant.source !== 'innate' ||
          grant.castLevel !== undefined ||
          (!!grant.usage && !['direct', 'will', 'daily:1e'].includes(grant.usage)),
      )
    )
      return undefined
    return {
      ability: suite.ability,
      grants: suite.grants.map(({ spellName, level, isCantrip, dailyUses }) => ({
        reference: spellName,
        level,
        cantrip: isCantrip,
        daily: dailyUses === 1,
      })),
    }
  } catch {
    return undefined
  }
}

export function SpeciesSpellEditor({
  value,
  onChange,
  source,
  edition,
  catalog,
}: {
  value: unknown
  onChange: (value: RaceAdditionalSpells[] | undefined) => void
  source: string
  edition: '2014' | '2024'
  catalog?: GameData
}) {
  const [level, setLevel] = useState('1')
  const [usage, setUsage] = useState('will')
  const [issue, setIssue] = useState('')
  const suite = readSpeciesSpellGrants(value)
  const [newAbility, setNewAbility] = useState('cha')
  const ability = suite?.ability ?? newAbility

  function save(grants: Grant[], castingAbility: string) {
    const innate: NonNullable<RaceAdditionalSpells['innate']> = {}
    for (const grant of grants) {
      const key = String(grant.level)
      const schedule = innate[key] ?? {}
      if (Array.isArray(schedule)) continue
      const token = `${grant.reference}${grant.cantrip ? '#c' : ''}`
      if (grant.daily) {
        const daily = schedule.daily ?? {}
        daily['1e'] = [...(daily['1e'] ?? []), token]
        schedule.daily = daily
      } else schedule.will = [...(schedule.will ?? []), token]
      innate[key] = schedule
    }
    onChange(grants.length ? [{ ability: castingAbility, innate }] : undefined)
  }

  return (
    <FieldGroup label="Innate spells">
      {!suite ? (
        <p className="text-muted-foreground">This imported spell schedule is preserved in JSON.</p>
      ) : (
        <>
          <div className="grid gap-3">
            <ChoiceField
              label="Spellcasting ability"
              value={ability}
              options={abilities}
              onChange={(next) => {
                setNewAbility(next)
                save(suite.grants, next)
              }}
            />
            <ChoiceField
              label="Character level"
              value={level}
              options={Array.from({ length: 20 }, (_, index) => String(index + 1))}
              onChange={setLevel}
            />
            <ChoiceField
              label="Uses"
              value={usage}
              options={[
                ['will', 'At will'],
                ['daily', 'Once per long rest'],
              ]}
              onChange={setUsage}
            />
          </div>
          <ul className="space-y-1">
            {suite.grants.map((grant) => (
              <li
                key={grant.reference}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  {grant.reference.replace('|', ' · ')} · Level {Math.max(1, grant.level)} ·{' '}
                  {grant.daily ? 'Once per long rest' : 'At will'}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${grant.reference}`}
                  onClick={() =>
                    save(
                      suite.grants.filter((item) => item !== grant),
                      ability,
                    )
                  }
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <HomebrewSpellPicker
            catalog={catalog}
            edition={edition}
            source={source}
            minLevel={usage === 'daily' ? 1 : 0}
            onChoose={(spell) => {
              const reference = `${spell.name}|${spell.source}`
              if (
                suite.grants.length >= 24 ||
                suite.grants.some(
                  (grant) =>
                    getSpellReferenceKey(grant.reference) === getSpellReferenceKey(reference),
                )
              ) {
                setIssue('Add up to 24 unique spell printings.')
                return
              }
              setIssue('')
              save(
                [
                  ...suite.grants,
                  {
                    reference,
                    level: Number(level),
                    cantrip: spell.level === 0,
                    daily: usage === 'daily',
                  },
                ],
                ability,
              )
            }}
          />
          {issue && (
            <p role="alert" className="text-sm text-destructive">
              {issue}
            </p>
          )}
        </>
      )}
    </FieldGroup>
  )
}
