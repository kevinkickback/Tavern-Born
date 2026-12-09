import { CaretRight, Plus, Sparkle, Sword, Trash } from '@phosphor-icons/react'
import { type AriaAttributes, useId } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useCompanionRuleLookup, useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { scaleClassicCompanionEntries } from '@/lib/calculations/classicCompanion'
import {
  type CompanionRuleSection,
  companionRuleInsertOptions,
  editablePresetRules,
} from '@/lib/character/companionRules'
import { type CompanionOwnerRules, resolveCompanionOwnerRule } from '@/lib/character/companionStats'
import { resolveRecursiveEntity } from '@/lib/renderer/recursiveTooltip'
import type { CompanionPresetId } from '@/lib/schema/companionPresetIds'
import {
  COMPANION_RULE_DESCRIPTION_MAX_LENGTH,
  COMPANION_RULE_NAME_MAX_LENGTH,
  type EarnedCompanionRuleEdit,
  MAX_COMPANION_RULES_PER_SECTION,
} from '@/lib/schema/customCompanionSchema'
import { toast } from '@/store/notificationToast'
import type { Creature5e } from '@/types/5etools'
import type { CompanionRuleEntry, OriginSystem } from '@/types/character'

type CopiedRuleSource = { key: string; creatureName: string }

export type CompanionRuleDraft = CompanionRuleEntry & {
  key: string
  isNew?: boolean
  copiedFrom?: CopiedRuleSource
}

export function createCompanionRuleDraft(
  entry: CompanionRuleEntry = { name: '', description: '' },
): CompanionRuleDraft {
  return { ...entry, key: crypto.randomUUID() }
}

export function serializeCompanionRules(
  drafts: CompanionRuleDraft[],
  initial?: CompanionRuleEntry[],
) {
  return drafts.length || initial?.length === 0
    ? drafts.map(({ name, description }) => ({ name, description }))
    : undefined
}

type RuleGroup = {
  section: CompanionRuleSection
  changes?: EarnedCompanionRuleEdit[]
  drafts: CompanionRuleDraft[]
  onChangeDrafts: (next: CompanionRuleDraft[]) => void
}

type RuleRow = {
  key: string
  entry: CompanionRuleEntry
  original?: CompanionRuleEntry
  isNew?: boolean
  copiedFrom?: CopiedRuleSource
}

const ruleLabels: Record<CompanionRuleSection, [string, string]> = {
  actions: ['Action', 'Actions'],
  traits: ['Trait', 'Traits'],
  bonusActions: ['Bonus action', 'Bonus actions'],
  reactions: ['Reaction', 'Reactions'],
  legendaryActions: ['Legendary action', 'Legendary actions'],
  mythicActions: ['Mythic action', 'Mythic actions'],
}

function ruleLabel(section: CompanionRuleSection) {
  return ruleLabels[section][0]
}

function groupTitle(section: CompanionRuleSection) {
  return ruleLabels[section][1]
}

function starterDescription(section: CompanionRuleSection) {
  return `Describe what this ${ruleLabel(section).toLowerCase()} does.`
}

function sameRule(left: CompanionRuleEntry, right: CompanionRuleEntry) {
  return left.name === right.name && left.description === right.description
}

function isEditedPresetRule(row: RuleRow) {
  return row.original && !sameRule(row.entry, row.original)
}

const ruleTagExamples = [
  ['Attack type', '{@atk mw}'],
  ['Attack bonus', '{@hit 5}'],
  ['Hit label', '{@h}'],
  ['Damage', '{@damage 1d6 + 2}'],
  ['Dice', '{@dice 1d4}'],
  ['Save DC', '{@dc 13}'],
  ['Recharge', '{@recharge 5}'],
] as const

const referenceExamples = [
  ['Condition', 'condition', 'conditions', 'prone', 'PHB', 'XPHB'],
  ['Spell', 'spell', 'spells', 'Guidance', 'PHB', 'XPHB'],
  ['Skill', 'skill', 'skills', 'Perception', 'PHB', 'XPHB'],
  ['Item', 'item', 'items', 'Potion of Healing', 'DMG', 'XDMG'],
  ['Creature', 'creature', 'creatures', 'Wolf', 'MM', 'XMM'],
] as const

function RuleTagHelp({
  originSystem,
  onInsert,
}: {
  originSystem: OriginSystem
  onInsert: (syntax: string) => void
}) {
  const lookup = useRecursiveLookup()
  const references = referenceExamples.map(([label, tag, collection, name, legacy, current]) => {
    const sources = originSystem === '2024' ? [current, legacy] : [legacy, current]
    const source = sources.find((id) =>
      resolveRecursiveEntity<unknown>(lookup[collection], name, id),
    )
    return [label, `{@${tag} ${name}|${source ?? sources[0]}}`] as const
  })
  const examples = [
    ...ruleTagExamples,
    ...references,
    ['Bold', '{@b Important}'],
    ['Italic', '{@i Optional}'],
  ] as const

  return (
    <details className="companion-rule-tag-help">
      <summary>Tag help</summary>
      <div>
        <p>Click an example to insert it at the cursor and edit its value as needed.</p>
        <p>
          References use <code>name|source|display text</code>. Use <code>name||display text</code>{' '}
          to keep the default source. Spell previews use the referenced printing when it is loaded.
        </p>
        <ul>
          {examples.map(([label, syntax]) => (
            <li key={label}>
              <Button type="button" variant="outline" size="sm" onClick={() => onInsert(syntax)}>
                {label} <code>{syntax}</code>
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </details>
  )
}

function CompanionRulePreview({
  entry,
  owner,
  classic,
}: {
  entry?: CompanionRuleEntry
  owner?: CompanionOwnerRules
  classic?: boolean
}) {
  const recursiveLookup = useCompanionRuleLookup()
  const paragraphs = entry?.description.split(/\n\s*\n/u) ?? []
  const raw = entry && {
    type: 'item',
    name: entry.name,
    entries:
      classic && owner ? scaleClassicCompanionEntries(paragraphs, owner.proficiency) : paragraphs,
  }
  return (
    <section
      className="companion-rule-preview companion-preview-focus"
      aria-label="Rule preview"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: The scrollable rule preview needs keyboard access.
      tabIndex={0}
    >
      <h5 className="companion-inspector-overline">Preview</h5>
      {entry?.description.trim() ? (
        <GameContent
          entry={owner ? resolveCompanionOwnerRule(raw, owner) : raw}
          recursiveLookup={recursiveLookup}
        />
      ) : (
        <p className="text-muted-foreground">The preview appears when you enter a description.</p>
      )}
    </section>
  )
}

export function CompanionRulesEditor({
  edition,
  originSystem,
  creature,
  presetId,
  groups,
  selectedKey,
  onSelect,
  fieldError,
  onFieldChange,
  onChangePreset,
  owner,
  classic,
}: {
  edition: OriginSystem
  originSystem: OriginSystem
  creature?: Creature5e
  presetId?: CompanionPresetId
  owner?: CompanionOwnerRules
  classic?: boolean
  groups: RuleGroup[]
  selectedKey: string | undefined
  onSelect: (key: string | undefined) => void
  fieldError: (id: string) => AriaAttributes
  onFieldChange: (id: string) => void
  onChangePreset: (
    section: CompanionRuleSection,
    original: CompanionRuleEntry,
    replacement: CompanionRuleEntry | null,
  ) => void
}) {
  const id = useId()
  const ruleKey = (section: CompanionRuleSection, { name, sourceKey }: CompanionRuleEntry) =>
    `${section}-${presetId}-${encodeURIComponent(name)}-${sourceKey ?? ''}`
  const dividedTabs = groups.length > 2
  const sections = groups.map((group) => ({
    ...group,
    rows: [
      ...editablePresetRules(creature, group.section, group.changes).map((row) => ({
        ...row,
        key: ruleKey(group.section, row.original),
      })),
      ...group.drafts.map((entry) => ({
        key: entry.key,
        entry,
        isNew: entry.isNew,
        copiedFrom: entry.copiedFrom,
      })),
    ] as RuleRow[],
  }))
  const activeGroup =
    sections.find(
      ({ section, rows }) => section === selectedKey || rows.some(({ key }) => key === selectedKey),
    ) ?? sections[0]
  const { rows } = activeGroup
  const activeRow = rows.find(({ key }) => key === selectedKey) ?? rows[0]
  const active = activeRow?.key

  function selectRow(key: string, focus: 'name' | 'row', selectName = false) {
    onSelect(key)
    requestAnimationFrame(() => {
      document.getElementById(`${id}-${key}-row`)?.scrollIntoView({ block: 'nearest' })
      const target = document.getElementById(`${id}-${key}-${focus}`)
      target?.focus()
      if (selectName && target instanceof HTMLInputElement) target.select()
    })
  }

  function originLabel(row: RuleRow) {
    if (row.original)
      return `${isEditedPresetRule(row) ? 'Edited from ' : ''}${creature?.name} ${presetId ? 'preset' : 'source'}`
    return row.copiedFrom ? `Copied from ${row.copiedFrom.creatureName}` : 'Custom'
  }

  function addRule(group: RuleGroup) {
    if (group.drafts.length >= MAX_COMPANION_RULES_PER_SECTION) return
    const draft = {
      ...createCompanionRuleDraft({
        name: `New ${ruleLabel(group.section).toLowerCase()}`,
        description: starterDescription(group.section),
      }),
      isNew: true,
    }
    group.onChangeDrafts([...group.drafts, draft])
    selectRow(draft.key, 'name', true)
  }

  function clearChangedRuleErrors(row: RuleRow, replacement: CompanionRuleEntry) {
    if (row.entry.name !== replacement.name) onFieldChange(`${id}-${row.key}-name`)
    if (row.entry.description !== replacement.description)
      onFieldChange(`${id}-${row.key}-description`)
  }

  function changeRule(group: RuleGroup, row: RuleRow, replacement: CompanionRuleEntry | null) {
    if (replacement) clearChangedRuleErrors(row, replacement)
    if (row.original) onChangePreset(group.section, row.original, replacement)
    else if (replacement) {
      group.onChangeDrafts(
        group.drafts.map((draft) => (draft.key === row.key ? { ...draft, ...replacement } : draft)),
      )
    } else group.onChangeDrafts(group.drafts.filter(({ key }) => key !== row.key))
  }

  function insertTag(group: RuleGroup, row: RuleRow, inputId: string, syntax: string) {
    const input = document.getElementById(inputId)
    if (!(input instanceof HTMLTextAreaElement)) return
    const replaceStarter = row.isNew && input.value === starterDescription(group.section)
    const start = replaceStarter ? 0 : input.selectionStart
    const end = replaceStarter ? input.value.length : input.selectionEnd
    const replacement = input.value.slice(0, start) + syntax + input.value.slice(end)
    if (replacement.length > COMPANION_RULE_DESCRIPTION_MAX_LENGTH) {
      toast.error('The tag would exceed the description limit.')
      return
    }
    changeRule(group, row, { ...row.entry, description: replacement })
    requestAnimationFrame(() => {
      const caret = start + syntax.length
      input.focus()
      input.setSelectionRange(caret, caret)
    })
  }

  function applyRulePreset(
    group: RuleGroup,
    row: RuleRow,
    option: ReturnType<typeof companionRuleInsertOptions>[number],
  ) {
    if (row.original) {
      changeRule(group, row, option.entry)
      return
    }
    const { key, creatureName, entry } = option
    clearChangedRuleErrors(row, entry)
    group.onChangeDrafts(
      group.drafts.map((draft) =>
        draft.key === row.key ? { ...draft, ...entry, copiedFrom: { key, creatureName } } : draft,
      ),
    )
  }

  function removeRule(group: RuleGroup, row: RuleRow) {
    const index = rows.indexOf(row)
    const neighbor = rows[index + 1] ?? rows[index - 1]
    changeRule(group, row, null)
    if (neighbor) selectRow(neighbor.key, 'row')
    else {
      onSelect(group.section)
      requestAnimationFrame(() => document.getElementById(`${id}-add-${group.section}`)?.focus())
    }
  }

  return (
    <Tabs
      value={activeGroup.section}
      onValueChange={onSelect}
      className="companion-inspector-layout companion-rule-layout grid gap-0"
    >
      <h3 data-active-step-heading tabIndex={-1} className="sr-only">
        Actions &amp; Traits
      </h3>
      <nav className="companion-inspector-rail" aria-label="Companion rules">
        <TabsList
          aria-label="Rule categories"
          className={
            dividedTabs
              ? 'grid h-auto w-full shrink-0 grid-cols-2 gap-px overflow-hidden border-border bg-border p-0'
              : 'w-full shrink-0'
          }
        >
          {sections.map(({ section }) => {
            const Icon = section === 'actions' ? Sword : Sparkle
            return (
              <TabsTrigger
                key={section}
                value={section}
                className={
                  dividedTabs
                    ? 'rounded-none focus-visible:outline-offset-[-2px] focus-visible:ring-inset data-[state=active]:border-transparent data-[state=active]:shadow-none data-[state=inactive]:bg-surface-raised'
                    : undefined
                }
              >
                <Icon aria-hidden /> {groupTitle(section)}
              </TabsTrigger>
            )
          })}
        </TabsList>
        <section aria-label={groupTitle(activeGroup.section)} className="companion-rule-group">
          <ul>
            {rows.map((row) => (
              <li key={row.key}>
                <button
                  id={`${id}-${row.key}-row`}
                  type="button"
                  className="companion-inspector-nav companion-rule-nav"
                  aria-current={active === row.key ? 'true' : undefined}
                  aria-controls={`${id}-${row.key}-panel`}
                  onClick={() => selectRow(row.key, 'name')}
                >
                  <span>
                    {row.entry.name.trim() ||
                      `Untitled ${ruleLabel(activeGroup.section).toLowerCase()}`}
                    <small>{originLabel(row)}</small>
                  </span>
                  <CaretRight aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          {activeGroup.changes?.some(({ replacement }) => replacement === null) && (
            <details className="companion-rule-tag-help px-2">
              <summary>Removed rules</summary>
              {editablePresetRules(creature, activeGroup.section)
                .filter(({ original }) =>
                  activeGroup.changes?.some(
                    ({ originalName, sourceKey, replacement }) =>
                      originalName === original.name &&
                      sourceKey === original.sourceKey &&
                      replacement === null,
                  ),
                )
                .map(({ original }) => (
                  <Button
                    key={ruleKey(activeGroup.section, original)}
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="w-full whitespace-normal"
                    onClick={() => {
                      onChangePreset(activeGroup.section, original, original)
                      selectRow(ruleKey(activeGroup.section, original), 'name')
                    }}
                  >
                    Restore {original.name}
                  </Button>
                ))}
            </details>
          )}
          <button
            type="button"
            id={`${id}-add-${activeGroup.section}`}
            className="companion-inspector-nav companion-rule-nav companion-rule-add"
            disabled={activeGroup.drafts.length >= MAX_COMPANION_RULES_PER_SECTION}
            onClick={() => addRule(activeGroup)}
          >
            <span>
              <Plus aria-hidden /> Add {ruleLabel(activeGroup.section).toLowerCase()}
            </span>
            <CaretRight aria-hidden />
          </button>
        </section>
      </nav>
      {sections.map((group) => (
        <TabsContent
          key={group.section}
          value={group.section}
          forceMount
          hidden={activeGroup.section !== group.section}
          className="companion-rule-panel companion-preview-focus"
        >
          <div className="companion-inspector-body flex-1">
            {!group.rows.length && (
              <p className="text-sm text-muted-foreground">No {group.section} yet.</p>
            )}
            {group.rows.map((row) => {
              const label = ruleLabel(group.section)
              const field = `${id}-${row.key}`
              const original = row.original
              const description = row.entry.description.trim()
              const options =
                active === row.key && (row.isNew || original)
                  ? companionRuleInsertOptions(edition, group.section)
                  : []
              if (active === row.key && original) {
                const duplicate = options.findIndex(({ entry }) => sameRule(original, entry))
                if (duplicate >= 0) options.splice(duplicate, 1)
                options.unshift({
                  key: 'original',
                  label: `${original.name} · ${creature?.name ?? 'Original preset'}`,
                  creatureName: creature?.name ?? '',
                  entry: original,
                })
              }
              const selectedOption = options.find(({ key, entry }) =>
                original ? sameRule(row.entry, entry) : key === row.copiedFrom?.key,
              )
              return (
                <fieldset
                  hidden={active !== row.key}
                  key={row.key}
                  id={`${field}-panel`}
                  data-companion-panel={row.key}
                  className="companion-rule-inspector"
                >
                  <legend className="sr-only">
                    {row.original
                      ? `Preset ${label.toLowerCase()}: ${row.original.name}`
                      : `Custom ${label.toLowerCase()}`}
                  </legend>
                  {active === row.key && (
                    <div className="companion-rule-tools">
                      {original && isEditedPresetRule(row) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            changeRule(group, row, original)
                            selectRow(row.key, 'name')
                          }}
                        >
                          {presetId ? 'Restore preset' : 'Restore source'}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        aria-label={`Remove ${row.entry.name || label.toLowerCase()}`}
                        onClick={() => removeRule(group, row)}
                      >
                        <Trash aria-hidden /> Remove
                      </Button>
                    </div>
                  )}
                  <div className={options.length ? 'companion-rule-entry-fields' : undefined}>
                    <div className="companion-stat-control">
                      <Label htmlFor={`${field}-name`}>{label} name</Label>
                      <Input
                        id={`${field}-name`}
                        ref={(input) => {
                          input?.setCustomValidity(
                            row.entry.name && !row.entry.name.trim()
                              ? `Enter a ${label.toLowerCase()} name.`
                              : '',
                          )
                        }}
                        required
                        {...fieldError(`${field}-name`)}
                        maxLength={COMPANION_RULE_NAME_MAX_LENGTH}
                        value={row.entry.name}
                        onChange={(event) =>
                          changeRule(group, row, { ...row.entry, name: event.target.value })
                        }
                      />
                    </div>
                    {options.length > 0 && (
                      <div className="companion-stat-control companion-rule-preset">
                        <Label htmlFor={`${field}-preset`}>{label} preset</Label>
                        <Select
                          value={selectedOption?.key ?? ''}
                          onValueChange={(key) => {
                            const example = options.find((item) => item.key === key)
                            if (example) applyRulePreset(group, row, example)
                          }}
                        >
                          <SelectTrigger id={`${field}-preset`} className="w-full">
                            <SelectValue placeholder="Choose a preset" />
                          </SelectTrigger>
                          <SelectContent>
                            {options.map(({ key, label: title }) => (
                              <SelectItem value={key} key={key}>
                                {title}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                  <div className="companion-stat-control">
                    <Label htmlFor={`${field}-description`}>Description</Label>
                    <Textarea
                      id={`${field}-description`}
                      ref={(input) => {
                        input?.setCustomValidity(
                          row.isNew && description === starterDescription(group.section)
                            ? 'Replace the starter text with a description.'
                            : row.entry.description && !description
                              ? 'Enter a description.'
                              : '',
                        )
                      }}
                      required
                      {...fieldError(`${field}-description`)}
                      rows={4}
                      maxLength={COMPANION_RULE_DESCRIPTION_MAX_LENGTH}
                      value={row.entry.description}
                      onChange={(event) =>
                        changeRule(group, row, { ...row.entry, description: event.target.value })
                      }
                    />
                  </div>
                  {active === row.key && (
                    <RuleTagHelp
                      originSystem={originSystem}
                      onInsert={(syntax) => insertTag(group, row, `${field}-description`, syntax)}
                    />
                  )}
                </fieldset>
              )
            })}
          </div>
          {activeGroup.section === group.section && (
            <CompanionRulePreview
              entry={activeRow?.entry}
              owner={owner}
              classic={classic && !!activeRow?.original}
            />
          )}
        </TabsContent>
      ))}
    </Tabs>
  )
}
