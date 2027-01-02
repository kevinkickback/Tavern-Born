import { type FormEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { AutocompleteInput } from '@/components/ui/autocomplete-input'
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
import {
  createHomebrewSubclassSpellParser,
  homebrewSubclassSpellBlocks,
} from '@/lib/5etools/homebrewSubclassSpells'
import { asObject } from '@/lib/5etools/parsers/shared'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { parseSpellToken } from '@/lib/5etools/spellTokens'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { readSubclassSchedule } from '@/lib/homebrew/formProjection'
import {
  directSubclassDraftFeatures,
  resolveSubclassDraftParent,
  subclassFeatureLimits,
  subclassLevels,
  subclassParents,
} from '@/lib/homebrew/subclassDraftModel'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import { cn } from '@/lib/utils'
import { toast } from '@/store/notificationToast'
import type { Class5e, GameData } from '@/types/5etools'
import { OptionProgressionFields } from './CharacterOptionFields'
import {
  ChoiceField,
  FieldGroup,
  first,
  JsonFieldNotice,
  RulesText,
  str,
  TextField,
} from './EditorFields'
import {
  focusHomebrewControl,
  HOME_BREW_FEATURE_ISSUE,
  type HomebrewFeatureIssue,
} from './HomebrewForm'

type Row = Record<string, unknown>
type SpellMode = 'prepared' | 'known' | 'expanded'
const spellModes = {
  prepared: 'Always prepared',
  known: 'Always known',
  expanded: 'Expanded spell list',
} as const
const parentKey = (name: unknown, source: unknown) =>
  JSON.stringify([str(name).trim().toLowerCase(), str(source).trim().toLowerCase()])
const spellModesList = Object.entries(spellModes) as [SpellMode, string][]

function spellSchedule(row: Row, selectionLevel = 1) {
  const block = first(row.additionalSpells)
  const occurrences = new Map<string, number>()
  return spellModesList.flatMap(([mode]) =>
    Object.entries(asObject(block[mode])).flatMap(([level, spells]) =>
      Array.isArray(spells)
        ? spells.flatMap((token) => {
            if (typeof token !== 'string') return []
            const [name, source] = parseSpellToken(token).name.split('|')
            const identity = JSON.stringify([mode, level, token])
            const occurrence = occurrences.get(identity) ?? 0
            occurrences.set(identity, occurrence + 1)
            return [
              {
                id: `${identity}|${occurrence}`,
                mode,
                level,
                token,
                name,
                source,
                displayLevel:
                  mode === 'expanded' && level.startsWith('s')
                    ? `Rank ${level.slice(1)}`
                    : `Class level ${Math.max(Number(level), selectionLevel)}`,
              },
            ]
          })
        : [],
    ),
  )
}

function changeSpellSchedule(
  row: Row,
  mode: SpellMode,
  level: string,
  token: string,
  remove = false,
) {
  const block = first(row.additionalSpells)
  const scheduled = { ...asObject(block[mode]) }
  const next: Row = { ...block }
  const previous = scheduled[level]
  const spells = Array.isArray(previous) ? previous : []
  const updated = remove ? spells.filter((spell) => spell !== token) : [...spells, token]
  if (updated.length) scheduled[level] = updated
  else delete scheduled[level]
  if (Object.keys(scheduled).length) next[mode] = scheduled
  else delete next[mode]
  return Object.keys(next).length ? [next] : undefined
}

function SubclassSpellFields({
  row,
  base,
  parent,
  edition,
  patch,
  locked,
}: {
  row: Row
  base?: GameData
  parent?: Class5e
  edition: '2014' | '2024'
  patch: (row: Row) => void
  locked: boolean
}) {
  const id = useId()
  const [mode, setMode] = useState<SpellMode>('prepared')
  const [classLevel, setClassLevel] = useState<string>()
  const [expandedTiming, setExpandedTiming] = useState<'rank' | 'class'>('rank')
  const [reference, setReference] = useState('')
  const [issue, setIssue] = useState('')
  const selectionLevel = subclassLevels(parent)[0]
  const scheduleEditable = readSubclassSchedule(row.additionalSpells) !== undefined
  const schedule = scheduleEditable ? spellSchedule(row, selectionLevel) : []
  const parser = useMemo(
    () => base && createHomebrewSubclassSpellParser(base, edition),
    [base, edition],
  )
  const spells = useMemo(() => {
    const books = new Map(base?.sources.map((book) => [book.abbreviation.toUpperCase(), book]))
    return (base?.spells ?? []).filter((spell) => {
      const book = books.get(spell.source.toUpperCase())
      return (
        !!book &&
        book.group !== 'homebrew' &&
        book.hasCharacterOptions !== false &&
        !spell.sourceIdentityConflict &&
        getSourceCompatibility(book, edition).compatible
      )
    })
  }, [base, edition])
  const query = reference.trim().toLowerCase()
  const options = spells
    .filter(
      (spell) =>
        `${spell.name}|${spell.source}`.toLowerCase().includes(query) ||
        `${spell.name} (${spell.source})`.toLowerCase().includes(query),
    )
    .slice(0, 100)
    .map(({ name, source }) => ({ value: `${name}|${source}`, label: `${name} (${source})` }))

  function addSpell() {
    if (!scheduleEditable) return
    const exact = spells.filter((spell) => `${spell.name}|${spell.source}`.toLowerCase() === query)
    const [spell] = exact
    if (exact.length !== 1) {
      setIssue('Choose an exact spell printing from the suggestions.')
      return
    }
    if (
      schedule.some(
        ({ token }) =>
          getSpellReferenceKey(parseSpellToken(token).name) ===
          getSpellReferenceKey(spell.name, spell.source),
      )
    ) {
      setIssue('This spell printing is already in the subclass schedule.')
      return
    }
    const token = `${spell.name}|${spell.source}${spell.level === 0 ? '#c' : ''}`
    const earnedLevel = classLevel === undefined ? selectionLevel : Number(classLevel)
    if (
      (mode !== 'expanded' || expandedTiming === 'class') &&
      (!selectionLevel ||
        !earnedLevel ||
        !Number.isInteger(earnedLevel) ||
        earnedLevel < selectionLevel ||
        earnedLevel > 20)
    ) {
      setIssue('Enter a class level from the subclass selection level through 20.')
      return
    }
    const level =
      mode === 'expanded' && expandedTiming === 'rank' ? `s${spell.level}` : String(earnedLevel)
    const addition = changeSpellSchedule(row, mode, level, token)
    const parsed = homebrewSubclassSpellBlocks.safeParse(addition)
    if (
      !parsed.success ||
      !parent ||
      !selectionLevel ||
      !parser?.(parsed.data, parent, selectionLevel)
    ) {
      setIssue(
        'This spell grant is unavailable for the selected class printing and level. Check the grant type, class level, and spell source.',
      )
      return
    }
    patch({ additionalSpells: addition })
    setReference('')
    setIssue('')
  }

  return (
    <FieldGroup label="Subclass spells">
      {!scheduleEditable && <JsonFieldNotice label="Subclass spell declarations" />}
      <fieldset disabled={!scheduleEditable} className="min-w-0 space-y-3">
        {schedule.length > 0 && (
          <ul className="space-y-1">
            {schedule.map((spell) => (
              <li key={spell.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {spell.name} ({spell.source}) · {spellModes[spell.mode]} · {spell.displayLevel}
                </span>
                {!locked && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${spell.name} (${spell.source})`}
                    onClick={() =>
                      scheduleEditable &&
                      patch({
                        additionalSpells: changeSpellSchedule(
                          row,
                          spell.mode,
                          spell.level,
                          spell.token,
                          true,
                        ),
                      })
                    }
                  >
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {!locked && parent?.spellcastingAbility && (
          <>
            <div className="grid gap-3">
              <ChoiceField
                label="Spell grant"
                value={mode}
                options={spellModesList}
                onChange={(value) => {
                  setMode(value as SpellMode)
                  setIssue('')
                }}
              />
              {mode === 'expanded' && (
                <ChoiceField
                  label="Expanded list availability"
                  value={expandedTiming}
                  options={[
                    ['rank', 'When this spell rank is available'],
                    ['class', 'At a class level'],
                  ]}
                  onChange={(value) => {
                    setExpandedTiming(value as 'rank' | 'class')
                    setIssue('')
                  }}
                />
              )}
              {(mode !== 'expanded' || expandedTiming === 'class') && (
                <TextField
                  label="Spell class level"
                  value={classLevel ?? selectionLevel ?? ''}
                  numeric
                  min={selectionLevel}
                  max={20}
                  onChange={setClassLevel}
                />
              )}
            </div>
            <div className="grid gap-1">
              <label htmlFor={id} className="font-medium">
                Spell printing
              </label>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <AutocompleteInput
                    id={id}
                    options={options}
                    value={reference}
                    suggestionsLabel="Spell printings"
                    onValueChange={setReference}
                    placeholder="Search by name or source"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!reference.trim()}
                  onClick={addSpell}
                >
                  Add spell
                </Button>
              </div>
            </div>
            {issue && (
              <p role="alert" className="text-sm text-destructive">
                {issue}
              </p>
            )}
          </>
        )}
        {!locked && parent && !parent.spellcastingAbility && (
          <p className="text-sm text-muted-foreground">
            Spell schedules are available for supported spellcasting parent classes.
          </p>
        )}
      </fieldset>
    </FieldGroup>
  )
}

export function SubclassEditorFields({
  row,
  document,
  base,
  edition,
  locked,
  patch,
  writeFeature,
}: {
  row: Row
  document: Row
  base?: GameData
  edition: '2014' | '2024'
  locked: boolean
  patch: (patch: Row) => void
  writeFeature: (selected: number | undefined, patch: Row | null) => boolean
}) {
  const [selection, setSelection] = useState(0)
  const featureContainer = useRef<HTMLDivElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const removedFeature = useRef(false)
  const [focusRequest, setFocusRequest] = useState<HomebrewFeatureIssue['detail']>()
  const [dialog, setDialog] = useState<{
    index?: number
    name: string
    level: string
    focus?: string
  }>()
  const [error, setError] = useState('')
  const dialogTitle = useRef<HTMLHeadingElement>(null)
  const dialogOpener = useRef<HTMLButtonElement>(null)
  const dialogForm = useRef<HTMLFormElement>(null)
  const parents = useMemo(() => subclassParents(base, edition), [base, edition])
  const key = parentKey(row.className, row.classSource)
  const parent = resolveSubclassDraftParent(parents, row)
  const levels = subclassLevels(parent)
  const features = directSubclassDraftFeatures(document, row)
  const current = features?.[selection]?.row
  useEffect(() => {
    const container = featureContainer.current
    const selectIssue = (event: Event) => {
      const request = (event as HomebrewFeatureIssue).detail
      const index = request?.index
      if (!Number.isSafeInteger(index) || index < 0 || !features?.[index]) return
      event.preventDefault()
      setSelection(index)
      setFocusRequest(request)
    }
    container?.addEventListener(HOME_BREW_FEATURE_ISSUE, selectIssue)
    return () => container?.removeEventListener(HOME_BREW_FEATURE_ISSUE, selectIssue)
  }, [features])
  useLayoutEffect(() => {
    if (removedFeature.current) {
      removedFeature.current = false
      const add = addButton.current
      const control =
        add && !add.matches(':disabled')
          ? add
          : featureContainer.current?.querySelector<HTMLInputElement>('input:not(:disabled)')
      if (control) focusHomebrewControl(control)
    }
    if (!focusRequest || focusRequest.index !== selection) return
    const container = featureContainer.current
    if (focusRequest.field === 'entries') {
      const control = container?.querySelector<HTMLTextAreaElement>(
        '[data-homebrew-feature-rules] textarea',
      )
      if (control && !control.matches(':disabled')) focusHomebrewControl(control)
      else focusRequest.fallback?.()
    } else if (!locked && current && ['name', 'level'].includes(focusRequest.field)) {
      const opener = container?.querySelector<HTMLButtonElement>('[data-edit-feature]')
      if (opener && !opener.matches(':disabled')) {
        focusHomebrewControl(opener)
        dialogOpener.current = opener
        setError('')
        setDialog({
          index: selection,
          name: str(current.name),
          level: String(current.level),
          focus: focusRequest.field,
        })
      } else focusRequest.fallback?.()
    } else focusRequest.fallback?.()
    setFocusRequest(undefined)
  }, [focusRequest, selection, current, locked])
  const identityLocked = locked || !!features?.length || !features
  const availableLevels = levels.map((level) => String(level))
  const options = parents.map(
    ({ name, source }) => [parentKey(name, source), `${name} (${source})`] as const,
  )
  const canAdd =
    !!parent &&
    !!str(row.shortName).trim() &&
    !str(row.shortName).includes('|') &&
    !!features &&
    features.length < subclassFeatureLimits

  function saveFeature(event: FormEvent) {
    event.preventDefault()
    if (!dialog) return
    const name = dialog.name.trim()
    if (!name || name.includes('|') || !availableLevels.includes(dialog.level)) {
      setError('Enter a feature name and choose a level offered by the parent class.')
      return
    }
    const change = {
      name,
      level: Number(dialog.level),
      ...(dialog.index === undefined && { entries: [] }),
    }
    if (!writeFeature(dialog.index, change)) {
      setError(
        'This subclass already has a feature with that name and level, or its feature references conflict.',
      )
      return
    }
    setSelection(dialog.index ?? features?.length ?? 0)
    setDialog(undefined)
  }

  return (
    <div ref={featureContainer} data-homebrew-subclass-features className="space-y-4">
      <div className="grid gap-3">
        <TextField
          label="Name"
          value={str(row.name)}
          maxLength={128}
          disabled={locked}
          onChange={(name) => patch({ name })}
        />
        <TextField
          label="Short name"
          value={str(row.shortName)}
          maxLength={128}
          disabled={identityLocked}
          onChange={(shortName) => patch({ shortName })}
        />
        <ChoiceField
          label="Parent class printing"
          value={str(row.className) ? key : ''}
          disabled={identityLocked}
          options={[
            ['', 'Select a class printing'],
            ...options,
            ...(str(row.className) && !parent
              ? [[key, `${str(row.className)} (${str(row.classSource)})`] as const]
              : []),
          ]}
          onChange={(next) => {
            const choice = parents.find(({ name, source }) => parentKey(name, source) === next)
            patch({
              className: choice?.name,
              classSource: choice?.source,
            })
          }}
        />
      </div>
      {!locked && (
        <>
          <OptionProgressionFields row={row} patch={patch} />
          <OptionProgressionFields row={row} patch={patch} field="featProgression" />
        </>
      )}
      <FieldGroup label="Subclass features">
        {!locked && (
          <p className="text-sm text-muted-foreground">
            Add a feature at the subclass selection level{levels.length ? ` (${levels[0]})` : ''}{' '}
            before installing.
          </p>
        )}
        {!locked && (
          <Button
            ref={addButton}
            type="button"
            size="sm"
            variant="outline"
            disabled={!canAdd}
            onClick={(event) => {
              dialogOpener.current = event.currentTarget
              setError('')
              setDialog({ name: '', level: availableLevels[0] })
            }}
          >
            Add feature
          </Button>
        )}
        {!!features?.length && (
          <ChoiceField
            label="Feature"
            value={String(selection)}
            options={features.map(
              ({ row }, index) => [String(index), `${str(row.name)} · Level ${row.level}`] as const,
            )}
            onChange={(value) => setSelection(Number(value))}
          />
        )}
        {!features && (
          <p className="text-sm text-muted-foreground">
            Linked feature declarations are preserved in the pack JSON.
          </p>
        )}
        {current && (
          <div
            key={`${selection}-${str(current.name)}-${current.level}`}
            data-homebrew-feature-rules
            className="space-y-3"
          >
            <RulesText
              row={current}
              edition={edition}
              label="Feature rules text"
              issuePath={`features.${selection}.entries`}
              patch={(patch) => {
                if (!writeFeature(selection, patch))
                  toast.error('Could not update the exact subclass feature.')
              }}
            />
            {!locked && (
              <div className="flex gap-2">
                <Button
                  data-edit-feature
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={(event) => {
                    dialogOpener.current = event.currentTarget
                    setError('')
                    setDialog({
                      index: selection,
                      name: str(current.name),
                      level: String(current.level),
                    })
                  }}
                >
                  Edit feature details
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    if (writeFeature(selection, null)) {
                      removedFeature.current = true
                      setSelection(Math.max(0, selection - 1))
                    }
                  }}
                >
                  Remove feature
                </Button>
              </div>
            )}
          </div>
        )}
      </FieldGroup>
      <SubclassSpellFields
        row={row}
        base={base}
        parent={parent}
        edition={edition}
        locked={locked}
        patch={patch}
      />
      <Dialog
        open={!!dialog}
        onOpenChange={(open) => {
          if (!open) setDialog(undefined)
        }}
      >
        <DialogContent
          initialFocusRef={dialogTitle}
          onOpenAutoFocus={(event) => {
            if (!dialog?.focus) return
            const control = dialogForm.current?.querySelector<HTMLElement>(
              dialog.focus === 'name' ? 'input' : 'button[role="combobox"]',
            )
            if (control) {
              event.preventDefault()
              control.focus()
            }
          }}
          onCloseAutoFocus={(event) => {
            const opener = dialogOpener.current
            const control =
              opener?.isConnected && !opener.matches(':disabled')
                ? opener
                : featureContainer.current?.querySelector<HTMLButtonElement>('[data-edit-feature]')
            if (control && !control.matches(':disabled')) {
              event.preventDefault()
              control.focus({ preventScroll: true })
            }
          }}
        >
          <DialogHeader>
            <DialogTitle ref={dialogTitle} tabIndex={-1} className="outline-none">
              {dialog?.index === undefined ? 'Add subclass feature' : 'Edit subclass feature'}
            </DialogTitle>
            <DialogDescription>
              Choose a feature level declared by the parent class.
            </DialogDescription>
          </DialogHeader>
          {dialog && (
            <form ref={dialogForm} className="grid gap-3" onSubmit={saveFeature}>
              <TextField
                label="Feature name"
                value={dialog.name}
                maxLength={128}
                required
                onChange={(name) => setDialog({ ...dialog, name })}
              />
              <ChoiceField
                label="Feature level"
                value={dialog.level}
                options={availableLevels}
                onChange={(level) => setDialog({ ...dialog, level })}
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
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function DraftSubclassPreview({
  row,
  document,
  parentSelectionLevel,
}: {
  row: Row
  document: Row
  parentSelectionLevel?: number
}) {
  const lookup = useRawRecursiveLookup()
  const features = directSubclassDraftFeatures(document, row)
  const spells = spellSchedule(row, parentSelectionLevel)
  return (
    <article className={cn(rulesPreviewCardClass, 'border-border')}>
      <GenericRulesPreviewContent
        title={str(row.name) || 'Untitled subclass'}
        subtitle={[
          str(row.className) && `${str(row.className)} (${str(row.classSource)})`,
          str(row.source),
          formatSourcePage(row.page),
        ]
          .filter(Boolean)
          .join(' · ')}
        scrollable={false}
      >
        {features?.map(({ row, ref }) => (
          <section key={ref} className="mb-3">
            <h3 className="font-semibold">
              {str(row.name)} · Level {String(row.level)}
            </h3>
            <GameContent
              entry={row.entries}
              className={rulesPreviewProseClass}
              recursiveLookup={lookup}
            />
          </section>
        ))}
        {!features?.length && (
          <p className="text-muted-foreground">No direct subclass features to preview.</p>
        )}
        {spells.length > 0 && (
          <section className="mt-3">
            <h3 className="font-semibold">Subclass spells</h3>
            <ul>
              {spells.map(({ id, name, source, mode, displayLevel }) => (
                <li key={id}>
                  {name} ({source}) · {spellModes[mode]} · {displayLevel}
                </li>
              ))}
            </ul>
          </section>
        )}
      </GenericRulesPreviewContent>
    </article>
  )
}
