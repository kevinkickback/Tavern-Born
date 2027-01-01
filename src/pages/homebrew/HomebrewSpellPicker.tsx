import { useId, useState } from 'react'
import { AutocompleteInput } from '@/components/ui/autocomplete-input'
import { Button } from '@/components/ui/button'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { GameData, Spell5e } from '@/types/5etools'

export function HomebrewSpellPicker({
  catalog,
  edition,
  source,
  minLevel = 0,
  onChoose,
}: {
  catalog?: GameData
  edition: '2014' | '2024'
  source: string
  minLevel?: number
  onChoose: (spell: Spell5e) => void
}) {
  const id = useId()
  const [input, setInput] = useState('')
  const books = new Map(catalog?.sources.map((book) => [book.abbreviation.toUpperCase(), book]))
  const spells = (catalog?.spells ?? []).filter((spell) => {
    const book = books.get(spell.source.toUpperCase())
    return (
      spell.level >= minLevel &&
      !spell.sourceIdentityConflict &&
      (spell.source.toUpperCase() === source.toUpperCase() ||
        (!!book &&
          book.group !== 'homebrew' &&
          book.hasCharacterOptions !== false &&
          getSourceCompatibility(book, edition).compatible))
    )
  })
  const exact = input.includes('|')
    ? spells.filter(
        (spell) => getSpellReferenceKey(spell.name, spell.source) === getSpellReferenceKey(input),
      )
    : []
  const query = input.toLowerCase().trim()
  const candidates = spells.filter(
    ({ name, source }) =>
      `${name} (${source})`.toLowerCase().includes(query) ||
      `${name}|${source}`.toLowerCase() === query,
  )
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="font-medium">
        Spell printing
      </label>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <AutocompleteInput
            id={id}
            value={input}
            onValueChange={setInput}
            suggestionsLabel="Spell printings"
            placeholder="Search by name or source"
            options={candidates.slice(0, 100).map(({ name, source }) => ({
              value: `${name}|${source}`,
              label: `${name} (${source})`,
            }))}
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={exact.length !== 1}
          onClick={() => {
            onChoose(exact[0])
            setInput('')
          }}
        >
          Add spell
        </Button>
      </div>
    </div>
  )
}
