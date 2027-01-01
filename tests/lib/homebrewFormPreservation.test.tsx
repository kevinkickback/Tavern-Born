// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test } from 'vitest'
import type { EditorFamily } from '@/lib/homebrew/editorDraft'
import { EditorFields, RulesText } from '@/pages/homebrew/EditorFields'

afterEach(cleanup)

type Row = Record<string, unknown>
function Form({
  family,
  initial,
  changed,
}: {
  family: EditorFamily
  initial: Row
  changed: (row: Row) => void
}) {
  const [row, setRow] = useState(initial)
  return (
    <EditorFields
      family={family}
      row={row}
      lockedName={false}
      edition="2014"
      draftFeats={[]}
      patch={(patch) => {
        const next = { ...row, ...patch }
        changed(next)
        setRow(next)
      }}
    />
  )
}

test('rules text follows JSON replacement while retaining blank lines from its own edits', () => {
  let patch: Row = {}
  const changed = (next: Row) => {
    patch = next
  }
  const view = render(<RulesText row={{ entries: ['Original'] }} patch={changed} edition="2014" />)
  const input = () => screen.getByRole('textbox', { name: 'Rules text' })
  fireEvent.change(input(), { target: { value: 'Form text\n\n' } })
  view.rerender(<RulesText row={patch} patch={changed} edition="2014" />)
  expect(input()).toHaveProperty('value', 'Form text\n\n')
  view.rerender(
    <RulesText row={{ entries: ['JSON replacement'] }} patch={changed} edition="2014" />,
  )
  expect(input()).toHaveProperty('value', 'JSON replacement')
  fireEvent.change(input(), { target: { value: 'JSON replacement plus' } })
  expect(patch.entries).toEqual(['JSON replacement plus'])
  view.rerender(
    <RulesText
      row={{ entries: [{ type: 'entries', entries: ['Structured'] }] }}
      patch={changed}
      edition="2014"
    />,
  )
  expect(screen.queryByRole('textbox', { name: 'Rules text' })).toBeNull()
  view.rerender(<RulesText row={{ entries: ['Plain again'] }} patch={changed} edition="2014" />)
  expect(input()).toHaveProperty('value', 'Plain again')
})

test('feat scalar edits and clearing retain other prerequisite clauses and ability alternatives', () => {
  let latest: Row = {}
  const alternative = { spellcastingFeature: true }
  render(
    <Form
      family="feat"
      initial={{
        name: 'Careful Focus',
        source: 'ReviewHB',
        entries: ['Rules'],
        prerequisite: [{ level: 4, ability: [{ str: 13 }, { dex: 13 }] }, alternative],
      }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  change('Minimum character level', '5')
  expect(latest.prerequisite).toEqual([
    { level: 5, ability: [{ str: 13 }, { dex: 13 }] },
    alternative,
  ])
  fireEvent.click(screen.getByRole('checkbox', { name: 'Requires spellcasting' }))
  expect(latest.prerequisite).toEqual([
    { level: 5, ability: [{ str: 13 }, { dex: 13 }], spellcasting: true },
    alternative,
  ])
  fireEvent.click(screen.getByRole('checkbox', { name: 'Requires spellcasting' }))
  change('Minimum Strength', '14')
  expect(latest.prerequisite).toEqual([
    { level: 5, ability: [{ str: 14 }, { dex: 13 }] },
    alternative,
  ])
  change('Minimum Strength', '')
  expect(latest.prerequisite).toEqual([{ level: 5, ability: [{ dex: 13 }] }, alternative])
  change('Minimum character level', '')
  change('Minimum Dexterity', '')
  expect(latest.prerequisite).toEqual([alternative])
})

test('origin fixed grant edits and removal preserve choice and numeric declarations', () => {
  let latest: Row = {}
  const choose = { from: ['arcana', 'perception'], count: 1 }
  render(
    <Form
      family="race"
      initial={{
        name: 'Careful Kin',
        source: 'ReviewHB',
        entries: ['Rules'],
        size: ['M'],
        speed: 30,
        skillProficiencies: [{ athletics: true, choose }],
        toolProficiencies: [{ any: 1, "artisan's tools": 2, "navigator's tools": true }],
        languageProficiencies: [{ anyStandard: 1, elvish: true }],
      }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Remove Athletics from skill proficiency' }))
  expect(latest.skillProficiencies).toEqual([{ choose }])
  fireEvent.change(screen.getByLabelText('Tool proficiencies'), {
    target: { value: "smith's tools\nany\nartisan's tools" },
  })
  expect(latest.toolProficiencies).toEqual([
    { "smith's tools": true, any: 1, "artisan's tools": 2 },
  ])
  fireEvent.change(screen.getByLabelText('Tool proficiencies'), { target: { value: '' } })
  expect(latest.toolProficiencies).toEqual([{ any: 1, "artisan's tools": 2 }])
  fireEvent.change(screen.getByLabelText('Languages'), { target: { value: 'AnyStandard' } })
  expect(latest.languageProficiencies).toEqual([{ anyStandard: 1 }])
})
