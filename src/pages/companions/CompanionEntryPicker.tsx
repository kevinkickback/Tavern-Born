import { Plus, X } from '@phosphor-icons/react'
import { useState } from 'react'
import { AutocompleteInput } from '@/components/ui/autocomplete-input'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { withStableContentKeys } from '@/lib/renderer/stableContentKeys'
import {
  COMPANION_STAT_ENTRY_MAX_LENGTH,
  MAX_COMPANION_STAT_ENTRIES,
} from '@/lib/schema/customCompanionSchema'
import { CompanionSectionHeading } from './CompanionSectionHeading'

export function CompanionEntryPicker({
  id,
  label,
  entryLabel = label.toLowerCase(),
  withRange = false,
  choices,
  entries,
  onChange,
  onReset,
}: {
  id: string
  label: string
  entryLabel?: string
  withRange?: boolean
  choices: readonly string[]
  entries: readonly string[]
  onChange: (entries: string[]) => void
  onReset?: () => void
}) {
  const [input, setInput] = useState('')
  const [range, setRange] = useState('')
  const name = input.trim()
  const canonical = choices.find((choice) => choice.toLowerCase() === name.toLowerCase())
  const showRange = withRange && !!name
  const hasRange = showRange && range !== ''
  const feet = Number(range)
  const entryName = canonical ?? name
  const entry = hasRange ? `${entryName} ${feet} ft.` : entryName
  const included = (value: string) =>
    entries.some((current) => current.toLowerCase() === value.toLowerCase())
  const canAdd =
    !!name &&
    entry.length <= COMPANION_STAT_ENTRY_MAX_LENGTH &&
    entries.length < MAX_COMPANION_STAT_ENTRIES &&
    !included(entry) &&
    (!withRange || !canonical || hasRange) &&
    (!hasRange || (/^\d+$/u.test(range) && Number.isSafeInteger(feet) && feet > 0))

  function addEntry() {
    if (!canAdd) return false
    onChange([...entries, entry])
    setInput('')
    setRange('')
    return true
  }

  return (
    <section className="min-w-0 space-y-3" aria-labelledby={`${id}-label`}>
      <div className="companion-section-toolbar">
        <CompanionSectionHeading>
          <Label id={`${id}-label`} htmlFor={id}>
            {label}
          </Label>
        </CompanionSectionHeading>
        {onReset && (
          <button
            type="button"
            className="text-xs text-primary"
            aria-label={`Reset ${label}`}
            onClick={onReset}
          >
            Reset
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-32 flex-1">
          <AutocompleteInput
            id={id}
            placeholder="Choose or type"
            suggestionsLabel={`${label} suggestions`}
            options={choices
              .filter((choice) => withRange || !included(choice))
              .map((value) => ({ value }))}
            maxLength={COMPANION_STAT_ENTRY_MAX_LENGTH}
            value={input}
            onValueChange={setInput}
            onConfirm={addEntry}
          />
        </div>
        {showRange && (
          <div className="w-20 space-y-1">
            <Label htmlFor={`${id}-range`}>Range (ft.)</Label>
            <Input
              id={`${id}-range`}
              inputMode="numeric"
              maxLength={16}
              value={range}
              onChange={(event) => setRange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                addEntry()
              }}
            />
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          className="self-end"
          aria-label={`Add ${entryLabel}`}
          disabled={!canAdd}
          onClick={addEntry}
        >
          <Plus aria-hidden /> Add
        </Button>
      </div>
      {!!entries.length && (
        <ul className="companion-stat-entries">
          {withStableContentKeys([...entries], id).map(({ key }, index) => (
            <li key={key}>
              <span>{entries[index]}</span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`Remove ${entryLabel} ${entries[index]}`}
                onClick={() => onChange(entries.filter((_, offset) => offset !== index))}
              >
                <X aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
