import { Plus, Trash } from '@phosphor-icons/react'
import { useId, useRef, useState } from 'react'
import { TraitTooltip } from '@/components/character/TraitTooltip'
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
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import {
  type CompanionRuleSection,
  companionRuleInsertOptions,
  editablePresetRules,
} from '@/lib/character/companionRules'
import {
  COMPANION_RULE_DESCRIPTION_MAX_LENGTH,
  COMPANION_RULE_NAME_MAX_LENGTH,
  type CompanionPresetRuleEdit,
  MAX_COMPANION_RULES_PER_SECTION,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { CompanionRuleEntry, OriginSystem } from '@/types/character'
import { CompanionEditorSection } from './CompanionEditorSection'

export type CompanionRuleDraft = CompanionRuleEntry & { key: string }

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

type EditorRow = {
  key: string
  entry: CompanionRuleEntry
  original?: CompanionRuleEntry
}

export function CompanionRulesEditor({
  section,
  edition,
  creature,
  changes,
  drafts,
  onChangeDrafts,
  onChangePreset,
}: {
  section: CompanionRuleSection
  edition: OriginSystem
  creature?: Creature5e
  changes?: CompanionPresetRuleEdit[]
  drafts: CompanionRuleDraft[]
  onChangeDrafts: (next: CompanionRuleDraft[]) => void
  onChangePreset: (original: CompanionRuleEntry, replacement: CompanionRuleEntry | null) => void
}) {
  const id = useId()
  const lookup = useRecursiveLookup()
  const addButton = useRef<HTMLButtonElement>(null)
  const [selectedExample, setSelectedExample] = useState('')
  const options = companionRuleInsertOptions(edition, section)
  const example = options.find(({ key }) => key === selectedExample)
  const atLimit = drafts.length >= MAX_COMPANION_RULES_PER_SECTION
  const label = section === 'actions' ? 'Action' : 'Trait'
  const title = section === 'actions' ? 'Actions' : 'Traits'
  const rows: EditorRow[] = [
    ...editablePresetRules(creature, section, changes).map((row) => ({
      ...row,
      key: `preset-${row.original.name}`,
    })),
    ...drafts.map((entry) => ({ key: entry.key, entry })),
  ]

  function focusRule(key: string | undefined) {
    requestAnimationFrame(() => {
      if (key) document.getElementById(`${id}-${key}-name`)?.focus()
      else addButton.current?.focus()
    })
  }

  function addRule(entry?: CompanionRuleEntry) {
    const draft = createCompanionRuleDraft(entry)
    onChangeDrafts([...drafts, draft])
    focusRule(draft.key)
  }

  function changeRule(row: EditorRow, entry: CompanionRuleEntry | null) {
    if (row.original) onChangePreset(row.original, entry)
    else if (entry) {
      onChangeDrafts(
        drafts.map((draft) => (draft.key === row.key ? { ...draft, ...entry } : draft)),
      )
    } else {
      onChangeDrafts(drafts.filter((draft) => draft.key !== row.key))
    }
  }

  return (
    <CompanionEditorSection title={title}>
      <div className="companion-rule-toolbar">
        <Button
          type="button"
          ref={addButton}
          variant="outline"
          disabled={atLimit}
          onClick={() => addRule()}
        >
          <Plus aria-hidden />
          Add {label.toLowerCase()}
        </Button>
        <Select value={example?.key ?? ''} onValueChange={setSelectedExample} disabled={atLimit}>
          <SelectTrigger aria-label={`${label} preset`} className="companion-rule-preset">
            <SelectValue placeholder="Choose a preset" />
          </SelectTrigger>
          <SelectContent>
            {options.map(({ key, label: optionLabel }) => (
              <SelectItem key={key} value={key}>
                {optionLabel}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="secondary"
          disabled={!example || atLimit}
          onClick={() => {
            if (!example) return
            addRule(example.entry)
            setSelectedExample('')
          }}
        >
          Insert preset
        </Button>
      </div>
      {rows.length === 0 && <p className="text-sm text-muted-foreground">No {section} yet.</p>}
      {rows.map((row, index) => {
        const { key, original, entry } = row
        const inputId = `${id}-${key}`
        return (
          <fieldset key={key} className="companion-rule-entry">
            <legend>
              {original
                ? `Preset ${label.toLowerCase()}: ${original.name}`
                : `Custom ${label.toLowerCase()} ${index + 1}`}
            </legend>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1 space-y-2">
                <Label htmlFor={`${inputId}-name`}>{label} name</Label>
                <Input
                  id={`${inputId}-name`}
                  required
                  maxLength={COMPANION_RULE_NAME_MAX_LENGTH}
                  value={entry.name}
                  onChange={(event) => changeRule(row, { ...entry, name: event.target.value })}
                />
              </div>
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label={
                  entry.name ? `Remove ${entry.name}` : `Remove ${label.toLowerCase()} ${index + 1}`
                }
                onClick={() => {
                  changeRule(row, null)
                  focusRule((rows[index + 1] ?? rows[index - 1])?.key)
                }}
              >
                <Trash aria-hidden />
              </Button>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${inputId}-description`}>Description</Label>
              <Textarea
                id={`${inputId}-description`}
                required
                rows={3}
                maxLength={COMPANION_RULE_DESCRIPTION_MAX_LENGTH}
                value={entry.description}
                onChange={(event) => changeRule(row, { ...entry, description: event.target.value })}
              />
            </div>
            {entry.name.trim() && entry.description.trim() && (
              <TraitTooltip
                name={entry.name}
                previewKey={inputId}
                entries={[entry.description]}
                recursiveLookup={lookup}
                dismissWithTrigger
                className="px-2 py-1 text-xs"
              />
            )}
          </fieldset>
        )
      })}
    </CompanionEditorSection>
  )
}
