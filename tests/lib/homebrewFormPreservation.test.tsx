// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test } from 'vitest'
import type { EditorFamily } from '@/lib/homebrew/editorDraft'
import { ClassEditorFields } from '@/pages/homebrew/ClassEditorFields'
import { EditorFields, RulesText } from '@/pages/homebrew/EditorFields'

afterEach(cleanup)

test('partial class feature projections remain JSON-only until their references are repaired', () => {
  const feature = {
    name: 'Watch',
    className: 'Harbor',
    classSource: 'PHB',
    source: 'PHB',
    level: 1,
    entries: ['Watch carefully.'],
  }
  const known = 'Watch|Harbor||1'
  const row = { name: 'Harbor', source: 'PHB', classFeatures: [known, 'Missing|Harbor||2'] }
  const patch = () => {
    throw new Error('Disabled feature controls must not write a partial projection.')
  }
  const props = {
    row,
    document: { class: [row], classFeature: [feature] },
    edition: '2014' as const,
    locked: false,
    patch,
  }
  const view = render(<ClassEditorFields {...props} />)
  expect(screen.getByRole('status').textContent).toContain('Review these class features in JSON')
  expect(screen.getByRole('textbox', { name: /^Name$/ }).matches(':disabled')).toBe(true)
  for (const name of ['Add feature', 'Edit feature', 'Remove feature'])
    expect(screen.getByRole('button', { name: new RegExp(`^${name}$`) }).matches(':disabled')).toBe(
      true,
    )
  expect(
    screen
      .getByRole('checkbox', { name: 'Grants a subclass feature at this level' })
      .matches(':disabled'),
  ).toBe(true)
  expect(screen.getByRole('textbox', { name: 'Feature rules text' }).matches(':disabled')).toBe(
    true,
  )
  const repaired = { ...row, classFeatures: [known] }
  view.rerender(
    <ClassEditorFields
      {...props}
      row={repaired}
      document={{ class: [repaired], classFeature: [feature] }}
    />,
  )
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByRole('textbox', { name: /^Name$/ }).matches(':disabled')).toBe(false)
  expect(screen.getByRole('button', { name: /^Edit feature$/ }).matches(':disabled')).toBe(false)
  expect(screen.getByRole('textbox', { name: 'Feature rules text' }).matches(':disabled')).toBe(
    false,
  )
})

type Row = Record<string, unknown>
function Form({
  family,
  initial,
  changed,
  edition = '2014',
}: {
  family: EditorFamily
  initial: Row
  changed: (row: Row) => void
  edition?: '2014' | '2024'
}) {
  const [row, setRow] = useState(initial)
  const patch = (patch: Row) => {
    const next = { ...row, ...patch }
    changed(next)
    setRow(next)
  }
  if (family === 'class')
    return (
      <ClassEditorFields
        row={row}
        document={{ class: [row] }}
        edition={edition}
        locked={false}
        patch={patch}
      />
    )
  return (
    <EditorFields
      family={family}
      row={row}
      lockedName={false}
      edition={edition}
      draftFeats={[]}
      patch={patch}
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

test('species adjustment edits and clearing preserve alternative rows and their choices', () => {
  let latest: Row = {}
  const choice = { from: ['int', 'wis'], count: 1, amount: 1 }
  render(
    <Form
      family="race"
      initial={{
        name: 'Careful Kin',
        source: 'ReviewHB',
        size: ['M'],
        speed: 30,
        ability: [{ str: 2 }, { dex: 2, choose: choice }],
      }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  fireEvent.change(screen.getByLabelText('Strength adjustment'), { target: { value: '1' } })
  expect(latest.ability).toEqual([{ str: 1 }, { dex: 2, choose: choice }])
  fireEvent.change(screen.getByLabelText('Strength adjustment'), { target: { value: '' } })
  expect(latest.ability).toEqual([{ dex: 2, choose: choice }])
  fireEvent.change(screen.getByLabelText('Dexterity adjustment'), { target: { value: '1' } })
  expect(latest.ability).toEqual([{ dex: 1, choose: choice }])
})

test('background pool edits preserve a single distribution and can undo an eligible ability edit', () => {
  let latest: Row = {}
  const original = [{ choose: { weighted: { from: ['str', 'dex', 'con'], weights: [2, 1] } } }]
  render(
    <Form
      family="background"
      edition="2024"
      initial={{ name: 'Careful Origin', source: 'ReviewHB', ability: original }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  fireEvent.click(screen.getByRole('checkbox', { name: /^Wisdom$/ }))
  expect(latest.ability).toEqual([
    { choose: { weighted: { from: ['str', 'dex', 'con', 'wis'], weights: [2, 1] } } },
  ])
  fireEvent.click(screen.getByRole('checkbox', { name: /^Wisdom$/ }))
  expect(latest.ability).toEqual(original)
})

test('rich background pools and equipment remain in JSON through an unrelated form edit', () => {
  let latest: Row = {}
  const ability = [
    { choose: { weighted: { from: ['str', 'dex', 'con'], weights: [2, 1] } } },
    { choose: { weighted: { from: ['int', 'wis', 'cha'], weights: [1, 1, 1] } } },
  ]
  const startingEquipment = [
    {
      a: [{ item: 'Rope|PHB', quantity: 2 }],
      b: [{ special: 'Letter', quantity: 2 }, { value: 10 }],
    },
  ]
  render(
    <Form
      family="background"
      edition="2024"
      initial={{ name: 'Careful Origin', source: 'ReviewHB', ability, startingEquipment }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  expect(screen.queryByRole('checkbox', { name: /^Strength$/ })).toBeNull()
  expect(screen.queryByLabelText('Starting money (cp)')).toBeNull()
  expect(screen.getByText(/Ability score alternatives are kept in JSON/)).toBeTruthy()
  expect(screen.getByText(/Structured starting equipment is kept in JSON/)).toBeTruthy()
  expect(latest).toEqual({})
  fireEvent.change(screen.getByRole('textbox', { name: /^Name$/ }), {
    target: { value: 'Revised origin' },
  })
  expect(latest.ability).toBe(ability)
  expect(latest.startingEquipment).toBe(startingEquipment)
})

test('class primary and equipment guards follow JSON replacement without passive writes', () => {
  let latest: Row = {}
  const primaryAbility = [{ str: true, dex: true }, { int: true }]
  const startingEquipment = {
    defaultData: [{ _: [{ special: 'Letter', quantity: 2 }, { value: 10 }] }],
  }
  const rich = { name: 'Careful Adept', source: 'ReviewHB', primaryAbility, startingEquipment }
  const fields = (row: Row) => (
    <ClassEditorFields
      row={row}
      document={{ class: [row] }}
      edition="2014"
      locked={false}
      patch={(next) => {
        latest = next
      }}
    />
  )
  const view = render(fields(rich))
  expect(screen.queryByRole('combobox', { name: 'Primary ability' })).toBeNull()
  expect(screen.queryByLabelText('Starting items')).toBeNull()
  expect(screen.getByText(/Primary ability groups are kept in JSON/)).toBeTruthy()
  expect(screen.getByText(/Structured starting equipment is kept in JSON/)).toBeTruthy()
  expect(latest).toEqual({})
  view.rerender(
    fields({
      ...rich,
      primaryAbility: [{ str: true }],
      startingEquipment: { defaultData: [{ _: ['Unfinished', { value: -1 }] }] },
    }),
  )
  expect(screen.getByRole('combobox', { name: 'Primary ability' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Starting money (cp)'), { target: { value: '20' } })
  expect(latest.startingEquipment).toEqual({ defaultData: [{ _: ['Unfinished', { value: 20 }] }] })
  latest = {}
  view.rerender(fields(rich))
  expect(screen.queryByRole('combobox', { name: 'Primary ability' })).toBeNull()
  expect(screen.queryByLabelText('Starting items')).toBeNull()
  expect(latest).toEqual({})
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
