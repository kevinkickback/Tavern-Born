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

export function CompanionEntryPicker({
  id,
  kind,
  choices,
  entries,
  onChange,
}: {
  id: string
  kind: 'Sense' | 'Language'
  choices: readonly string[]
  entries: readonly string[]
  onChange: (entries: string[]) => void
}) {
  const [input, setInput] = useState('')
  const [range, setRange] = useState('')
  const label = kind.toLowerCase()
  const name = input.trim()
  const canonical = choices.find((choice) => choice.toLowerCase() === name.toLowerCase())
  const needsRange = kind === 'Sense' && canonical !== undefined
  const entry = needsRange ? `${canonical} ${Number(range)} ft.` : (canonical ?? name)
  const included = (value: string) =>
    entries.some((current) => current.toLowerCase() === value.toLowerCase())
  const canAdd =
    !!name &&
    entry.length <= COMPANION_STAT_ENTRY_MAX_LENGTH &&
    entries.length < MAX_COMPANION_STAT_ENTRIES &&
    !included(entry) &&
    (!needsRange ||
      (/^\d+$/u.test(range) && Number.isSafeInteger(Number(range)) && Number(range) > 0))

  function addEntry() {
    if (!canAdd) return
    onChange([...entries, entry])
    setInput('')
    setRange('')
  }

  return (
    <section className="min-w-0 space-y-2" aria-label={kind === 'Sense' ? 'Senses' : 'Languages'}>
      <div className="flex flex-wrap gap-2">
        <div className="min-w-40 flex-1 space-y-1">
          <Label htmlFor={id}>{kind}</Label>
          <AutocompleteInput
            id={id}
            placeholder={`Choose or type a ${label}`}
            suggestionsLabel={`${kind} suggestions`}
            options={choices
              .filter((choice) => kind === 'Sense' || !included(choice))
              .map((value) => ({ value }))}
            maxLength={COMPANION_STAT_ENTRY_MAX_LENGTH}
            value={input}
            onValueChange={setInput}
            onKeyDown={(event) => {
              if (
                event.key !== 'Enter' ||
                event.nativeEvent.isComposing ||
                event.currentTarget.hasAttribute('aria-activedescendant')
              )
                return
              event.preventDefault()
              addEntry()
            }}
          />
        </div>
        {needsRange && (
          <div className="w-24 space-y-1">
            <Label htmlFor={`${id}-range`}>Range (ft.)</Label>
            <Input
              id={`${id}-range`}
              inputMode="numeric"
              maxLength={16}
              value={range}
              onChange={(event) => setRange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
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
          disabled={!canAdd}
          onClick={addEntry}
        >
          <Plus aria-hidden /> Add {label}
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
                aria-label={`Remove ${label} ${entries[index]}`}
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
