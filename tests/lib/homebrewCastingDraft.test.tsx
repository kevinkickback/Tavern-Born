// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test } from 'vitest'
import {
  homebrewCastingSchema,
  readHomebrewCastingDraft,
} from '@/lib/5etools/homebrewClassCastingSchema'
import { ClassEditorFields, DraftClassPreview } from '@/pages/homebrew/ClassEditorFields'

afterEach(cleanup)

const classRow = (homebrewCasting: unknown) => ({
  name: 'Recovery Adept',
  source: 'RecoveryHB',
  hd: { number: 1, faces: 8 },
  proficiency: ['int', 'wis'],
  homebrewCasting,
})

test('missing casting progression arrays retain JSON recovery instead of crashing the form', () => {
  const row = classRow({})
  const view = () =>
    renderToStaticMarkup(
      <ClassEditorFields
        row={row}
        document={{ class: [row] }}
        edition="2024"
        locked={false}
        patch={() => {}}
      />,
    )
  let html = ''
  expect(() => {
    html = view()
  }).not.toThrow()
  expect(html).toContain('Review this casting progression in JSON')
  expect(html).not.toContain('Create casting progression')
  expect(html).not.toContain('Use casting template')
  expect(html).not.toContain('Add Spellcasting feature')
  expect(row.homebrewCasting).toEqual({})
})

test('object-valued casting preview children retain JSON recovery instead of crashing React', () => {
  const row = classRow({ level: {}, listBase: { name: {}, source: 'PHB' } })
  const view = () =>
    renderToStaticMarkup(<DraftClassPreview row={row} document={{ class: [row] }} />)
  let html = ''
  expect(() => {
    html = view()
  }).not.toThrow()
  expect(html).toContain('Review this casting progression in JSON')
  expect(row.homebrewCasting).toEqual({ level: {}, listBase: { name: {}, source: 'PHB' } })
})

function Form({
  initial,
  onPatch,
}: {
  initial?: unknown
  onPatch: (row: Record<string, unknown>) => void
}) {
  const [row, setRow] = useState<Record<string, unknown>>(classRow(initial))
  return (
    <ClassEditorFields
      row={row}
      document={{ class: [row] }}
      edition="2024"
      locked={false}
      patch={(next) => {
        onPatch(next)
        setRow(next)
      }}
    />
  )
}

test('actual blank and intermediate casting edits stay editable while strict admission rejects them', () => {
  let latest: Record<string, unknown> = classRow(undefined)
  render(
    <Form
      onPatch={(row) => {
        latest = row
      }}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Create casting progression' }))
  expect(screen.getByLabelText('Total cantrips')).toHaveProperty('value', '0')
  expect(readHomebrewCastingDraft(latest.homebrewCasting)).toBe(latest.homebrewCasting)
  expect(homebrewCastingSchema.safeParse(latest.homebrewCasting).success).toBe(false)
  fireEvent.change(screen.getByLabelText('Total spells learned'), { target: { value: '1' } })
  expect(screen.getByLabelText('Rank 1 slots')).toHaveProperty('value', '0')
  fireEvent.change(screen.getByLabelText('Additional spell printings'), { target: { value: 'Sh' } })
  fireEvent.change(screen.getByLabelText('Total cantrips'), { target: { value: '-1' } })
  expect(screen.getByLabelText('Total cantrips')).toHaveProperty('value', '-1')
  expect(readHomebrewCastingDraft(latest.homebrewCasting)).toBe(latest.homebrewCasting)
  expect(homebrewCastingSchema.safeParse(latest.homebrewCasting).success).toBe(false)
  expect(screen.queryByText(/Review this casting progression in JSON/)).toBeNull()
})

test('unrelated class edits retain malformed casting and unknown declarations without offering replacement', () => {
  const retained = { level: {}, extra: { untouched: ['opaque'] } }
  let latest: Record<string, unknown> = classRow(retained)
  render(
    <Form
      initial={retained}
      onPatch={(row) => {
        latest = row
      }}
    />,
  )
  fireEvent.change(screen.getByRole('textbox', { name: /^Name$/ }), {
    target: { value: 'Repaired name' },
  })
  expect(latest.homebrewCasting).toBe(retained)
  expect(screen.queryByRole('button', { name: 'Create casting progression' })).toBeNull()
})

const blank = () => ({
  ability: 'int',
  mode: 'known',
  progression: 'full',
  level: 1,
  slots: Array.from({ length: 20 }, () => Array(9).fill(0) as number[]),
  cantrips: Array(20).fill(0) as number[],
  spells: Array(20).fill(0) as number[],
})

test.each([
  { boundary: 'numeric preview child', change: { level: {} } },
  { boundary: 'nested slot row', change: { slots: [...blank().slots.slice(0, 19), null] } },
  { boundary: 'optional preparation numbers', change: { preparation: [...Array(19).fill(0), {}] } },
  { boundary: 'spell printing text', change: { spellList: [{}] } },
  { boundary: 'nested source label', change: { listBase: { name: {}, source: 'PHB' } } },
])('structural reader rejects unsafe $boundary', ({ change }) => {
  expect(readHomebrewCastingDraft({ ...blank(), ...change })).toBeUndefined()
})

test('structurally safe modes and unknown properties retain their original representation', () => {
  const original = {
    ...blank(),
    mode: 'spellbook',
    progression: 'pact',
    level: 20,
    spellList: ['Unfinished'],
    extra: { retained: true },
    listBase: { name: '', source: '', extra: 'retained' },
  }
  expect(readHomebrewCastingDraft(original)).toBe(original)
  expect(homebrewCastingSchema.safeParse(original).success).toBe(false)
  expect(readHomebrewCastingDraft({ ...original, mode: 'daily' })).toBeDefined()
})
