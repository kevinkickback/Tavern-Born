import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { getHomebrewFeatSpellDeclarations } from '@/lib/5etools/homebrewFeatSpells'
import { asArray, asObject } from '@/lib/5etools/parsers/shared'
import { SPELL_SCHOOL_LABEL_FALLBACKS } from '@/lib/5etools/rulesetMetadata'
import {
  addAuthoredFeatSpellAlternative,
  convertFeatSpellSection,
  type FeatSpellDraft,
  moveAuthoredFeatSpellAlternative,
  readAuthoredFeatSpellDraft,
  readAuthoredFeatSpellDrafts,
  writeAuthoredFeatSpellDraft,
} from '@/lib/homebrew/featSpellAuthoring'
import { writeFeatSpellSchedule } from '@/lib/homebrew/featSpellScheduleAuthoring'
import type { Feat5e, GameData } from '@/types/5etools'
import { ChoiceField, FieldGroup, TextField, Toggle } from './EditorFields'
import { HomebrewSpellPicker } from './HomebrewSpellPicker'
import { ScheduledFeatSpellEditor } from './ScheduledFeatSpellEditor'

const initial: FeatSpellDraft = {
  kind: 'fixed',
  reference: '',
  prepared: false,
  abilities: ['int', 'wis', 'cha'],
  schools: ['D', 'E'],
}
export function FeatSpellEditor({
  row,
  patch,
  catalog,
  edition,
}: {
  row: Record<string, unknown>
  patch: (patch: Record<string, unknown>) => void
  catalog?: GameData
  edition: '2014' | '2024'
}) {
  const [selectedBlock, setSelectedBlock] = useState(0)
  const [packageName, setPackageName] = useState<string>()
  const authoredBlocks = readAuthoredFeatSpellDrafts(row)
  const rawBlocks = asArray(row.additionalSpells)
  const selected = Math.min(selectedBlock, Math.max(0, rawBlocks.length - 1))
  const authored = readAuthoredFeatSpellDraft(row, selected)
  const [pending, setPending] = useState<FeatSpellDraft>()
  const [section, setSection] = useState('')
  const [spellIssue, setSpellIssue] = useState<string>()
  const pendingSchedule =
    pending?.kind === 'scheduled' &&
    JSON.stringify(rawBlocks[selected]) ===
      JSON.stringify(
        writeFeatSpellSchedule(
          pending.rows ?? [],
          pending.abilities,
          pending.name,
          !!pending.scheduleLinked,
        ),
      )
  const draft = pendingSchedule ? pending : (authored?.draft ?? pending)
  const imported = !!row.additionalSpells && !authored
  const update = (next: FeatSpellDraft) => {
    setPending(next)
    if ((next.reference || (next.kind === 'scheduled' && next.rows?.length)) && !imported) {
      const candidate = writeAuthoredFeatSpellDraft(row, next, selected)
      if (
        next.kind === 'scheduled' &&
        !getHomebrewFeatSpellDeclarations({
          ...row,
          ...candidate,
          installedHomebrew: true,
        } as Feat5e).length
      ) {
        setPending(pending)
        setSpellIssue(
          'That change was not applied. Use distinct spells and independent usage limits. Proficiency-bonus limits apply to one spell per row.',
        )
        return
      }
      setSpellIssue(undefined)
      patch(candidate)
    }
  }
  return (
    <FieldGroup label="Spell grants">
      <p className="text-sm text-muted-foreground">
        Configure fixed, ability-linked or scheduled spells. Scheduled grants can unlock at
        different character levels with their own casting rules. Additional training choices,
        Expertise or class-option grants cannot be combined with spell packages.
      </p>
      {spellIssue && (
        <div role="status" className="space-y-2 text-sm text-destructive">
          <p>{spellIssue}</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setSpellIssue(undefined)
              setPending(undefined)
            }}
          >
            Dismiss schedule message
          </Button>
        </div>
      )}
      {rawBlocks.length > 1 && (
        <ChoiceField
          label="Spell package to edit"
          value={String(selected)}
          options={rawBlocks.map(
            (block, index) =>
              [String(index), String(asObject(block).name ?? `Option ${index + 1}`)] as const,
          )}
          onChange={(value) => {
            setSpellIssue(undefined)
            setSelectedBlock(Number(value))
            setPackageName(undefined)
            setPending(undefined)
          }}
        />
      )}
      {authored && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={authoredBlocks.length !== rawBlocks.length || authoredBlocks.length >= 6}
            onClick={() => {
              const next = addAuthoredFeatSpellAlternative(row)
              if (next) {
                patch(next)
                setSelectedBlock(authoredBlocks.length)
                setPending(undefined)
                setPackageName(undefined)
              }
            }}
          >
            Add spell alternative
          </Button>
          {authoredBlocks.length > 1 && (
            <>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={selected === 0}
                onClick={() => {
                  const next = moveAuthoredFeatSpellAlternative(row, selected, selected - 1)
                  if (next) {
                    patch(next)
                    setSelectedBlock(selected - 1)
                  }
                }}
              >
                Move package up
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={selected === authoredBlocks.length - 1}
                onClick={() => {
                  const next = moveAuthoredFeatSpellAlternative(row, selected, selected + 1)
                  if (next) {
                    patch(next)
                    setSelectedBlock(selected + 1)
                  }
                }}
              >
                Move package down
              </Button>
            </>
          )}
        </div>
      )}
      {authored?.draft.name && (
        <div className="space-y-2">
          <TextField
            label="Spell package name"
            value={packageName ?? authored.draft.name}
            maxLength={80}
            onChange={setPackageName}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              !packageName?.trim() ||
              rawBlocks.some(
                (block, index) =>
                  index !== selected &&
                  String(asObject(block).name ?? '')
                    .trim()
                    .toLowerCase() === packageName.trim().toLowerCase(),
              )
            }
            onClick={() => {
              update({ ...authored.draft, name: packageName?.trim() })
              setPackageName(undefined)
            }}
          >
            Rename spell package
          </Button>
        </div>
      )}
      {imported && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            The imported spell schedule and rules text are preserved. Edit JSON, or explicitly
            replace one rules section with a supported spell grant. Other sections stay intact.
          </p>
          <ChoiceField
            label="Rules section to replace"
            value={section}
            options={[
              ['', 'Choose a section'],
              ...asArray(row.entries).map(
                (entry, index) =>
                  [
                    String(index),
                    typeof entry === 'string'
                      ? entry.slice(0, 80)
                      : String(asObject(entry).name ?? `Section ${index + 1}`),
                  ] as const,
              ),
            ]}
            onChange={setSection}
          />
        </div>
      )}
      {!draft ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setPending(initial)}>
          {imported ? 'Prepare replacement spell grant' : 'Add spell grant'}
        </Button>
      ) : (
        <div className="space-y-3">
          <div className="grid gap-3 @md:grid-cols-2">
            <ChoiceField
              label="Spell grant type"
              value={draft.kind}
              options={[
                ['fixed', 'Fixed spell'],
                ['linked', 'Fixed spell and school choice'],
                ['scheduled', 'Scheduled spell grants'],
              ]}
              disabled={authoredBlocks.length > 1}
              onChange={(kind) =>
                update({
                  ...draft,
                  kind: kind as FeatSpellDraft['kind'],
                  abilities: ['int', 'wis', 'cha'],
                  ...(kind === 'scheduled' && {
                    rows: draft.reference
                      ? [
                          {
                            level: 0,
                            source: draft.prepared ? ('prepared' as const) : ('known' as const),
                            usage: 'daily:1e',
                            reference: draft.reference,
                          },
                        ]
                      : [
                          {
                            level: 0,
                            source: 'known' as const,
                            usage: 'daily:1e',
                            filter: 'level=1',
                            count: 1,
                          },
                        ],
                  }),
                })
              }
            />
            {draft.kind !== 'scheduled' && (
              <ChoiceField
                label="Spell access"
                value={draft.prepared ? 'prepared' : 'learned'}
                options={[
                  ['learned', 'Learned'],
                  ['prepared', 'Always prepared'],
                ]}
                onChange={(value) => update({ ...draft, prepared: value === 'prepared' })}
              />
            )}
          </div>
          {draft.kind === 'scheduled' && (
            <ChoiceField
              label="Scheduled casting ability"
              value={draft.scheduleLinked ? 'linked' : 'chosen'}
              options={[
                ['chosen', 'Choose a casting ability'],
                ['linked', 'Use a +1 ability increase'],
              ]}
              onChange={(value) =>
                update({
                  ...draft,
                  scheduleLinked: value === 'linked' ? true : undefined,
                  abilities: ['int', 'wis', 'cha'],
                })
              }
            />
          )}
          {draft.kind === 'fixed' || (draft.kind === 'scheduled' && !draft.scheduleLinked) ? (
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Eligible casting abilities</legend>
              <div className="flex flex-wrap gap-4">
                {[
                  ['int', 'Intelligence'],
                  ['wis', 'Wisdom'],
                  ['cha', 'Charisma'],
                ].map(([key, label]) => (
                  <Toggle
                    key={key}
                    label={`Casting: ${label}`}
                    checked={draft.abilities.includes(key)}
                    disabled={draft.abilities.length === 1 && draft.abilities.includes(key)}
                    onChange={(checked) =>
                      update({
                        ...draft,
                        abilities: checked
                          ? [...draft.abilities, key]
                          : draft.abilities.filter((value) => value !== key),
                      })
                    }
                  />
                ))}
              </div>
            </fieldset>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                Adds a +1 choice of Intelligence, Wisdom or Charisma. The increased ability casts
                these spells.
              </p>
              {draft.kind === 'linked' && (
                <fieldset>
                  <legend className="mb-2 text-sm font-medium">Eligible spell schools</legend>
                  <div className="grid gap-1 @md:grid-cols-2">
                    {Object.entries(SPELL_SCHOOL_LABEL_FALLBACKS).map(([key, label]) => (
                      <Toggle
                        key={key}
                        label={label}
                        checked={draft.schools.includes(key)}
                        disabled={draft.schools.length === 1 && draft.schools.includes(key)}
                        onChange={(checked) =>
                          update({
                            ...draft,
                            schools: checked
                              ? [...draft.schools, key]
                              : draft.schools.filter((value) => value !== key),
                          })
                        }
                      />
                    ))}
                  </div>
                </fieldset>
              )}
            </>
          )}
          {draft.kind === 'scheduled' && (
            <ScheduledFeatSpellEditor
              rows={draft.rows ?? []}
              onChange={(rows) => update({ ...draft, rows })}
              catalog={catalog}
              edition={edition}
              source={String(row.source ?? '')}
            />
          )}
          {draft.kind !== 'scheduled' && draft.reference && (
            <p className="text-sm">Fixed spell: {draft.reference.replace('|', ' · ')}</p>
          )}
          {draft.kind !== 'scheduled' && (
            <HomebrewSpellPicker
              catalog={catalog}
              edition={edition}
              source={String(row.source ?? '')}
              minLevel={1}
              onChoose={(spell) => update({ ...draft, reference: `${spell.name}|${spell.source}` })}
            />
          )}
          {imported ? (
            <Button
              type="button"
              size="sm"
              disabled={
                !(draft.kind === 'scheduled' ? draft.rows?.length : draft.reference) ||
                !section ||
                !getHomebrewFeatSpellDeclarations({
                  ...row,
                  ...convertFeatSpellSection(row, Number(section), draft, selected),
                  installedHomebrew: true,
                } as Feat5e).length
              }
              onClick={() => {
                const next = convertFeatSpellSection(row, Number(section), draft, selected)
                if (next) patch(next)
              }}
            >
              Replace selected rules section
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                if (authored) patch(writeAuthoredFeatSpellDraft(row, undefined, selected))
                setPending(undefined)
                setPackageName(undefined)
              }}
            >
              Remove spell grant
            </Button>
          )}
        </div>
      )}
    </FieldGroup>
  )
}
