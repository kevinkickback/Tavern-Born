import {
  ArrowBendUpLeft,
  ArrowCounterClockwise,
  CaretDown,
  CaretRight,
  CrownSimple,
  Eye,
  Funnel,
  type Icon,
  Lightning,
  Plus,
  Sparkle,
  StarFour,
  Sword,
  Trash,
} from '@phosphor-icons/react'
import {
  type AriaAttributes,
  createElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { GameContent } from '@/components/editor/GameContent'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { scaleClassicCompanionEntries } from '@/lib/calculations/classicCompanion'
import {
  type CompanionRuleSection,
  companionRuleTemplates,
  editablePresetRules,
  splitCompanionRuleName,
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
import { CompanionSectionHeading } from './CompanionSectionHeading'

type CopiedRuleSource = { key: string; creatureName?: string }

const templateReplacementNotice = 'Replaces this rule’s name and description.'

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

const ruleTypes: Record<CompanionRuleSection, { label: string; title: string; icon: Icon }> = {
  actions: { label: 'Action', title: 'Actions', icon: Sword },
  traits: { label: 'Trait', title: 'Traits', icon: Sparkle },
  bonusActions: { label: 'Bonus action', title: 'Bonus actions', icon: Lightning },
  reactions: { label: 'Reaction', title: 'Reactions', icon: ArrowBendUpLeft },
  legendaryActions: { label: 'Legendary action', title: 'Legendary actions', icon: CrownSimple },
  mythicActions: { label: 'Mythic action', title: 'Mythic actions', icon: StarFour },
}

function ruleLabel(section: CompanionRuleSection) {
  return ruleTypes[section].label
}

function groupTitle(section: CompanionRuleSection) {
  return ruleTypes[section].title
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
  const detailsRef = useRef<HTMLDetailsElement>(null)
  useLayoutEffect(() => {
    const details = detailsRef.current
    if (!details) return

    // Measure the expanded layout before paint. Leave the native disclosure
    // uncontrolled so later renders and resizes respect the user's choice.
    details.open = true
    for (let parent = details.parentElement; parent; parent = parent.parentElement) {
      const { overflowY } = getComputedStyle(parent)
      if (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        parent.scrollHeight > parent.clientHeight
      ) {
        details.open = false
        break
      }
      if (parent.getAttribute('role') === 'dialog') break
    }
  }, [])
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
    <details ref={detailsRef} className="companion-rule-tag-help">
      <summary>Tag help</summary>
      <div>
        <p>Click an example to insert it at the cursor and edit its value as needed.</p>
        <p>
          References use <code>name|source|display text</code>. Use <code>name||display text</code>{' '}
          to keep the default source. Previews use the referenced printing when it is loaded.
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
  section,
  owner,
  classic,
}: {
  entry?: CompanionRuleEntry
  section: CompanionRuleSection
  owner?: CompanionOwnerRules
  classic?: boolean
}) {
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
      <CompanionSectionHeading as="h5">
        <Eye aria-hidden /> Preview {ruleLabel(section)}
      </CompanionSectionHeading>
      {entry?.description.trim() ? (
        <GameContent entry={owner ? resolveCompanionOwnerRule(raw, owner) : raw} />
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
  const [typeFilter, setTypeFilter] = useState<CompanionRuleSection | 'all'>('all')
  const addButton = useRef<HTMLButtonElement>(null)
  const addedFromMenu = useRef(false)
  const ruleList = useRef<HTMLDivElement>(null)
  const ruleKey = (section: CompanionRuleSection, { name, sourceKey }: CompanionRuleEntry) =>
    `${section}-${presetId}-${encodeURIComponent(name)}-${sourceKey ?? ''}`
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
  const selectedGroup = sections.find(({ rows }) => rows.some(({ key }) => key === selectedKey))
  // A save can reveal an invalid draft from a category hidden by the filter.
  const filterAvailable = sections.some(({ section }) => section === typeFilter)
  const visibleFilter =
    filterAvailable && (!selectedGroup || selectedGroup.section === typeFilter) ? typeFilter : 'all'
  const visibleGroups = sections.filter(
    ({ section }) => visibleFilter === 'all' || section === visibleFilter,
  )
  const activeGroup = selectedGroup ?? visibleGroups.find(({ rows }) => rows.length > 0)
  const activeRow = activeGroup?.rows.find(({ key }) => key === selectedKey) ?? activeGroup?.rows[0]
  const active = activeRow?.key
  useEffect(() => {
    if (visibleFilter !== typeFilter) setTypeFilter(visibleFilter)
  }, [typeFilter, visibleFilter])
  // biome-ignore lint/correctness/useExhaustiveDependencies: Filtering can move the selected row even when its key is unchanged.
  useLayoutEffect(() => {
    if (!active) return
    const list = ruleList.current
    const row = document.getElementById(`${id}-${active}-row`)
    if (!list || !row) return
    const viewport = list.getBoundingClientRect()
    const bounds = row.getBoundingClientRect()
    if (bounds.top < viewport.top) list.scrollTop += bounds.top - viewport.top
    else if (bounds.bottom > viewport.bottom) list.scrollTop += bounds.bottom - viewport.bottom
  }, [active, id, visibleFilter])

  function filterByType(value: string) {
    if (value === 'all') {
      setTypeFilter('all')
      return
    }
    const group = sections.find(({ section }) => section === value)
    if (!group) return
    setTypeFilter(group.section)
    if (group.section !== activeGroup?.section) onSelect(group.rows[0]?.key)
  }

  function selectRow(key: string, focus: 'name' | 'row', selectName = false) {
    onSelect(key)
    requestAnimationFrame(() => {
      const target = document.getElementById(`${id}-${key}-${focus}`)
      target?.focus()
      if (selectName && target instanceof HTMLInputElement) target.select()
    })
  }

  function originLabel(row: RuleRow) {
    if (row.original)
      return `${isEditedPresetRule(row) ? 'Edited from ' : ''}${creature?.name} ${presetId ? 'preset' : 'source'}`
    if (row.copiedFrom?.creatureName) return `Copied from ${row.copiedFrom.creatureName}`
    return row.copiedFrom ? 'From template' : 'Custom'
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
    if (typeFilter !== 'all' && typeFilter !== group.section) setTypeFilter('all')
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

  function applyRuleTemplate(
    group: RuleGroup,
    row: RuleRow,
    option: ReturnType<typeof companionRuleTemplates>[number],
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

  function removeRule(group: (typeof sections)[number], row: RuleRow) {
    const { rows } = group
    const index = rows.indexOf(row)
    const neighbor =
      rows[index + 1] ??
      rows[index - 1] ??
      visibleGroups.find(({ section, rows }) => section !== group.section && rows.length)?.rows[0]
    changeRule(group, row, null)
    if (neighbor) selectRow(neighbor.key, 'row')
    else {
      onSelect(undefined)
      requestAnimationFrame(() => addButton.current?.focus())
    }
  }

  return (
    <div className="companion-inspector-layout companion-rule-layout">
      <h3 data-active-step-heading tabIndex={-1} className="sr-only">
        Actions &amp; Traits
      </h3>
      <nav className="companion-inspector-rail" aria-label="Companion rules">
        <div className="flex shrink-0 items-center gap-2 border-b border-border p-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={addButton} type="button" size="sm" className="shrink-0 gap-1.5 px-2">
                <Plus aria-hidden /> Add rule <CaretDown aria-hidden className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              onCloseAutoFocus={(event) => {
                if (!addedFromMenu.current) return
                event.preventDefault()
                addedFromMenu.current = false
              }}
            >
              {sections.map((group) => (
                <DropdownMenuItem
                  key={group.section}
                  disabled={group.drafts.length >= MAX_COMPANION_RULES_PER_SECTION}
                  onSelect={() => {
                    addedFromMenu.current = true
                    addRule(group)
                  }}
                >
                  {ruleLabel(group.section)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Select value={visibleFilter} onValueChange={filterByType}>
            <SelectTrigger
              aria-label="Filter rules"
              size="sm"
              className="min-w-0 flex-1 gap-1.5 px-2"
            >
              <span className="flex min-w-0 items-center gap-1.5 [&_[data-slot=select-value]]:truncate">
                <Funnel aria-hidden className="size-3.5" />
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {sections.map(({ section }) => (
                <SelectItem key={section} value={section}>
                  {groupTitle(section)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div ref={ruleList} className="companion-rule-list">
          {visibleGroups.map((group) => (
            <section
              key={group.section}
              aria-labelledby={`${id}-${group.section}-heading`}
              className="companion-rule-group"
            >
              <CompanionSectionHeading id={`${id}-${group.section}-heading`}>
                {createElement(ruleTypes[group.section].icon, { 'aria-hidden': true })}
                {groupTitle(group.section)}
              </CompanionSectionHeading>
              {!group.rows.length && (
                <p className="px-2 py-1 text-center text-xs text-muted-foreground">No entries</p>
              )}
              <ul>
                {group.rows.map((row) => (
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
                        {splitCompanionRuleName(row.entry.name).label.trim() ||
                          `Untitled ${ruleLabel(group.section).toLowerCase()}`}
                        <small>{originLabel(row)}</small>
                      </span>
                      <CaretRight aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
              {group.changes?.some(({ replacement }) => replacement === null) && (
                <details className="companion-rule-tag-help px-2">
                  <summary>Removed rules</summary>
                  {editablePresetRules(creature, group.section)
                    .filter(({ original }) =>
                      group.changes?.some(
                        ({ originalName, sourceKey, replacement }) =>
                          originalName === original.name &&
                          sourceKey === original.sourceKey &&
                          replacement === null,
                      ),
                    )
                    .map(({ original }) => (
                      <Button
                        key={ruleKey(group.section, original)}
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="w-full whitespace-normal"
                        onClick={() => {
                          onChangePreset(group.section, original, original)
                          selectRow(ruleKey(group.section, original), 'name')
                        }}
                      >
                        Restore {splitCompanionRuleName(original.name).label}
                      </Button>
                    ))}
                </details>
              )}
            </section>
          ))}
        </div>
      </nav>
      <section aria-label="Rule editor" className="companion-rule-panel">
        <div className="companion-inspector-body flex-1">
          {!activeRow && (
            <p className="text-sm text-muted-foreground">Add or select a rule to edit it.</p>
          )}
          {sections.flatMap((group) =>
            group.rows.map((row) => {
              const { label, icon: RuleIcon } = ruleTypes[group.section]
              const field = `${id}-${row.key}`
              const original = row.original
              const { label: name, suffix: nameSuffix } = splitCompanionRuleName(row.entry.name)
              const description = row.entry.description.trim()
              const options =
                active === row.key && (row.isNew || original)
                  ? companionRuleTemplates(edition, group.section, creature)
                  : []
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
                    {original
                      ? `Preset ${label.toLowerCase()}: ${splitCompanionRuleName(original.name).label}`
                      : `Custom ${label.toLowerCase()}`}
                  </legend>
                  {active === row.key && (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                      <div className="flex min-w-0 flex-1 basis-32 items-center gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                          <RuleIcon aria-hidden className="size-5" weight="duotone" />
                        </span>
                        <div className="min-w-0">
                          <h4 className="font-semibold">{label}</h4>
                          <p className="break-words text-xs text-muted-foreground">
                            {originLabel(row)}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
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
                            <ArrowCounterClockwise aria-hidden />
                            {presetId ? 'Restore preset' : 'Restore source'}
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          aria-label={`Remove ${name.trim() || label.toLowerCase()}`}
                          onClick={() => removeRule(group, row)}
                        >
                          <Trash aria-hidden /> Remove
                        </Button>
                      </div>
                    </div>
                  )}
                  <div className={options.length ? 'companion-rule-entry-fields' : undefined}>
                    <div className="companion-stat-control">
                      <Label htmlFor={`${field}-name`}>{label} name</Label>
                      <Input
                        id={`${field}-name`}
                        ref={(input) => {
                          input?.setCustomValidity(
                            name && !name.trim() ? `Enter a ${label.toLowerCase()} name.` : '',
                          )
                        }}
                        required
                        {...fieldError(`${field}-name`)}
                        maxLength={Math.max(0, COMPANION_RULE_NAME_MAX_LENGTH - nameSuffix.length)}
                        value={name}
                        onChange={(event) => {
                          const next = splitCompanionRuleName(event.target.value).label
                          if (next !== name)
                            changeRule(group, row, { ...row.entry, name: next + nameSuffix })
                        }}
                      />
                    </div>
                    {options.length > 0 && (
                      <div className="companion-stat-control companion-rule-template">
                        <p id={`${field}-template-note`} className="sr-only">
                          {templateReplacementNotice}
                        </p>
                        <Label htmlFor={`${field}-template`}>{label} template</Label>
                        <Select
                          value={selectedOption?.key ?? ''}
                          onValueChange={(key) => {
                            const example = options.find((item) => item.key === key)
                            if (example) applyRuleTemplate(group, row, example)
                          }}
                        >
                          <SelectTrigger
                            id={`${field}-template`}
                            aria-describedby={`${field}-template-note`}
                            className="w-full"
                          >
                            <SelectValue placeholder="Choose a template" />
                          </SelectTrigger>
                          <SelectContent className="companion-rule-template-menu">
                            <p
                              aria-hidden="true"
                              className="sticky top-0 z-10 border-b bg-popover px-2 py-1.5 text-xs text-muted-foreground"
                            >
                              {templateReplacementNotice}
                            </p>
                            {options.map(({ key, label: title }) => (
                              <SelectItem
                                value={key}
                                key={key}
                                className="scroll-mt-10 wrap-anywhere"
                              >
                                {title}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                  <div className="companion-rule-description">
                    <Label htmlFor={`${field}-description`}>Description editor</Label>
                    <Textarea
                      id={`${field}-description`}
                      className="rounded-none border-0 px-3 shadow-none focus-visible:ring-inset dark:bg-transparent"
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
                      rows={5}
                      maxLength={COMPANION_RULE_DESCRIPTION_MAX_LENGTH}
                      value={row.entry.description}
                      onChange={(event) =>
                        changeRule(group, row, { ...row.entry, description: event.target.value })
                      }
                    />
                    {active === row.key && (
                      <RuleTagHelp
                        originSystem={originSystem}
                        onInsert={(syntax) => insertTag(group, row, `${field}-description`, syntax)}
                      />
                    )}
                  </div>
                </fieldset>
              )
            }),
          )}
        </div>
        {activeGroup && activeRow && (
          <CompanionRulePreview
            entry={activeRow.entry}
            section={activeGroup.section}
            owner={owner}
            classic={classic && !!activeRow.original}
          />
        )}
      </section>
    </div>
  )
}
