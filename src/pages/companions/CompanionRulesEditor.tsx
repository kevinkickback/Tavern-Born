import { CaretRight, Plus, Sparkle, Sword, Trash } from '@phosphor-icons/react'
import { useId } from 'react'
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
import { Textarea } from '@/components/ui/textarea'
import {
  type CompanionRuleSection,
  companionRuleInsertOptions,
  editablePresetRules,
} from '@/lib/character/companionRules'
import type { CompanionPresetId } from '@/lib/schema/companionPresetIds'
import {
  COMPANION_RULE_DESCRIPTION_MAX_LENGTH,
  COMPANION_RULE_NAME_MAX_LENGTH,
  type CompanionPresetRuleEdit,
  MAX_COMPANION_RULES_PER_SECTION,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { CompanionRuleEntry, OriginSystem } from '@/types/character'

type CopiedRuleSource = { creatureName: string; sourceLabel: string }

export type CompanionRuleDraft = CompanionRuleEntry & { key: string; copiedFrom?: CopiedRuleSource }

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
  changes?: CompanionPresetRuleEdit[]
  drafts: CompanionRuleDraft[]
  onChangeDrafts: (next: CompanionRuleDraft[]) => void
}

type RuleRow = {
  key: string
  entry: CompanionRuleEntry
  original?: CompanionRuleEntry
  copiedFrom?: CopiedRuleSource
}

function groupTitle(section: CompanionRuleSection) {
  return section === 'actions' ? 'Actions' : 'Traits'
}

function ruleLabel(section: CompanionRuleSection) {
  return section === 'actions' ? 'Action' : 'Trait'
}

function isEditedPresetRule(row: RuleRow) {
  return (
    row.original &&
    (row.entry.name !== row.original.name || row.entry.description !== row.original.description)
  )
}

export function CompanionRulesEditor({
  edition,
  creature,
  presetId,
  sourceLabel,
  groups,
  selectedKey,
  onSelect,
  onChangePreset,
}: {
  edition: OriginSystem
  creature?: Creature5e
  presetId?: CompanionPresetId
  sourceLabel?: string
  groups: RuleGroup[]
  selectedKey: string | undefined
  onSelect: (key: string | undefined) => void
  onChangePreset: (
    section: CompanionRuleSection,
    original: CompanionRuleEntry,
    replacement: CompanionRuleEntry | null,
  ) => void
}) {
  const id = useId()
  const sections = groups.map((group) => ({
    ...group,
    rows: [
      ...editablePresetRules(creature, group.section, group.changes).map((row) => ({
        ...row,
        key: `${group.section}-${presetId}-${encodeURIComponent(row.original.name)}`,
      })),
      ...group.drafts.map((entry) => ({ key: entry.key, entry, copiedFrom: entry.copiedFrom })),
    ] as RuleRow[],
  }))
  const rows = sections.flatMap((section) => section.rows)
  const active = rows.find(({ key }) => key === selectedKey)?.key ?? rows[0]?.key

  function selectRow(key: string, focus: 'name' | 'heading' | 'row') {
    onSelect(key)
    requestAnimationFrame(() => {
      document.getElementById(`${id}-${key}-row`)?.scrollIntoView({ block: 'nearest' })
      document.getElementById(`${id}-${key}-${focus}`)?.focus()
    })
  }

  function originLabel(row: RuleRow) {
    if (row.original)
      return `${isEditedPresetRule(row) ? 'Edited from ' : ''}${creature?.name} preset`
    return row.copiedFrom ? `Copied from ${row.copiedFrom.creatureName}` : 'Custom'
  }

  function addRule(group: RuleGroup, entry?: CompanionRuleEntry, copiedFrom?: CopiedRuleSource) {
    if (group.drafts.length >= MAX_COMPANION_RULES_PER_SECTION) return
    const draft = { ...createCompanionRuleDraft(entry), copiedFrom }
    group.onChangeDrafts([...group.drafts, draft])
    selectRow(draft.key, 'name')
  }

  function changeRule(group: RuleGroup, row: RuleRow, replacement: CompanionRuleEntry | null) {
    if (row.original) onChangePreset(group.section, row.original, replacement)
    else if (replacement) {
      group.onChangeDrafts(
        group.drafts.map((draft) => (draft.key === row.key ? { ...draft, ...replacement } : draft)),
      )
    } else group.onChangeDrafts(group.drafts.filter(({ key }) => key !== row.key))
  }

  function removeRule(group: RuleGroup, row: RuleRow) {
    const index = rows.indexOf(row)
    const neighbor = rows[index + 1] ?? rows[index - 1]
    changeRule(group, row, null)
    if (neighbor) selectRow(neighbor.key, 'row')
    else {
      onSelect(undefined)
      requestAnimationFrame(() => document.getElementById(`${id}-add-${group.section}`)?.focus())
    }
  }

  return (
    <div className="companion-inspector-layout companion-rule-layout">
      <h3 data-active-step-heading tabIndex={-1} className="sr-only">
        Actions &amp; Traits
      </h3>
      <nav className="companion-inspector-rail" aria-label="Companion rules">
        {sections.map((group) => {
          const label = ruleLabel(group.section)
          const GroupIcon = group.section === 'actions' ? Sword : Sparkle
          const atLimit = group.drafts.length >= MAX_COMPANION_RULES_PER_SECTION
          const options = companionRuleInsertOptions(edition, group.section)
          return (
            <section
              key={group.section}
              aria-label={groupTitle(group.section)}
              className="companion-rule-group"
            >
              <h4>
                <GroupIcon aria-hidden />
                {groupTitle(group.section)} <small>{group.rows.length}</small>
              </h4>
              <ul>
                {group.rows.map((row) => (
                  <li key={row.key}>
                    <button
                      id={`${id}-${row.key}-row`}
                      type="button"
                      className="companion-inspector-nav companion-rule-nav"
                      aria-current={active === row.key ? 'true' : undefined}
                      aria-controls={`${id}-${row.key}-panel`}
                      onClick={() => selectRow(row.key, 'heading')}
                    >
                      <span>
                        {row.entry.name.trim() || `Untitled ${label.toLowerCase()}`}
                        <small>{originLabel(row)}</small>
                      </span>
                      <CaretRight aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="companion-rule-toolbar">
                <Button
                  type="button"
                  id={`${id}-add-${group.section}`}
                  size="sm"
                  variant="ghost"
                  disabled={atLimit}
                  onClick={() => addRule(group)}
                >
                  <Plus aria-hidden /> Add {label.toLowerCase()}
                </Button>
                <Select
                  value=""
                  disabled={atLimit}
                  onValueChange={(key) => {
                    const example = options.find((item) => item.key === key)
                    if (example) {
                      const { creatureName, sourceLabel } = example
                      addRule(group, example.entry, { creatureName, sourceLabel })
                    }
                  }}
                >
                  <SelectTrigger aria-label={`${label} preset`} className="companion-rule-preset">
                    <SelectValue placeholder="Insert preset" />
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
            </section>
          )
        })}
      </nav>
      <div className="companion-inspector-body">
        {!active && (
          <p className="text-sm text-muted-foreground">Add an action or trait to get started.</p>
        )}
        {sections.flatMap((group) =>
          group.rows.map((row) => {
            const label = ruleLabel(group.section)
            const field = `${id}-${row.key}`
            const original = row.original
            const title = row.entry.name.trim() || `New ${label.toLowerCase()}`
            const origin = [
              originLabel(row),
              row.original ? sourceLabel : row.copiedFrom?.sourceLabel,
            ]
              .filter(Boolean)
              .join(' · ')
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
                  <>
                    <header className="companion-rule-heading">
                      <div>
                        <h4 id={`${field}-heading`} tabIndex={-1}>
                          {title}
                        </h4>
                        <p>{origin}</p>
                      </div>
                      <div className="companion-rule-heading-tools">
                        {original && isEditedPresetRule(row) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              changeRule(group, row, original)
                              selectRow(row.key, 'heading')
                            }}
                          >
                            Restore preset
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
                    </header>
                    {row.entry.description.trim() && (
                      <section className="companion-rule-preview" aria-label="Rule preview">
                        <h5 className="companion-inspector-overline">Preview</h5>
                        <GameContent
                          entry={{
                            type: 'item',
                            name: row.entry.name,
                            entries: [row.entry.description],
                          }}
                        />
                      </section>
                    )}
                  </>
                )}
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
                    maxLength={COMPANION_RULE_NAME_MAX_LENGTH}
                    value={row.entry.name}
                    onChange={(event) =>
                      changeRule(group, row, { ...row.entry, name: event.target.value })
                    }
                  />
                </div>
                <div className="companion-stat-control">
                  <Label htmlFor={`${field}-description`}>Description</Label>
                  <Textarea
                    id={`${field}-description`}
                    ref={(input) => {
                      input?.setCustomValidity(
                        row.entry.description && !row.entry.description.trim()
                          ? 'Enter a description.'
                          : '',
                      )
                    }}
                    required
                    rows={4}
                    maxLength={COMPANION_RULE_DESCRIPTION_MAX_LENGTH}
                    value={row.entry.description}
                    onChange={(event) =>
                      changeRule(group, row, { ...row.entry, description: event.target.value })
                    }
                  />
                </div>
              </fieldset>
            )
          }),
        )}
      </div>
    </div>
  )
}
