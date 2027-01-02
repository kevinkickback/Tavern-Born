// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test } from 'vitest'
import type { EditorFamily } from '@/lib/homebrew/editorDraft'
import {
  FeatGrantFields,
  OptionProgressionFields,
  PrerequisiteFields,
} from '@/pages/homebrew/CharacterOptionFields'
import { ClassEditorFields } from '@/pages/homebrew/ClassEditorFields'
import { CreatureEditorFields } from '@/pages/homebrew/CreatureEditorFields'
import { EditorFields, RulesText } from '@/pages/homebrew/EditorFields'
import { MagicVariantFields } from '@/pages/homebrew/MagicVariantFields'
import { OptionalFeatureEditor } from '@/pages/homebrew/OptionalFeatureEditor'
import { SubclassEditorFields } from '@/pages/homebrew/SubclassEditorFields'

afterEach(cleanup)

test('subclass spell controls retain every block and resume removal after JSON repair', () => {
  let latest: Row = {}
  const blocks = [{ prepared: { 3: ['Light|XPHB'] } }, { known: { 5: ['Shield|XPHB'] } }]
  const fields = (additionalSpells: unknown) => (
    <SubclassEditorFields
      row={{ name: 'Careful domain', source: 'ReviewHB', additionalSpells, subclassFeatures: [] }}
      document={{ subclassFeature: [] }}
      edition="2024"
      locked={false}
      patch={(next) => {
        latest = next
      }}
      writeFeature={() => false}
    />
  )
  const view = render(fields(blocks))
  expect(screen.getByText(/Subclass spell declarations is kept in JSON/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Remove Light/ })).toBeNull()
  expect(latest).toEqual({})
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed domain' } })
  expect({ additionalSpells: blocks, ...latest }.additionalSpells).toBe(blocks)
  view.rerender(fields([blocks[0]]))
  fireEvent.click(screen.getByRole('button', { name: 'Remove Light (XPHB)' }))
  expect(latest.additionalSpells).toBeUndefined()
  latest = {}
  view.rerender(fields(blocks))
  expect(screen.queryByRole('button', { name: /^Remove Light/ })).toBeNull()
  expect(latest).toEqual({})
})

test('variant requirements retain filter rows and printing metadata instead of removing a projection', () => {
  const requires = [
    { name: 'Shield', source: 'XPHB' },
    { armor: true },
    { name: 'Sword', source: 'XPHB', custom: true },
  ]
  let latest: Row = {}
  const fields = (value: unknown) => (
    <MagicVariantFields
      row={{ name: 'Careful recipe', source: 'ReviewHB', requires: value }}
      edition="2024"
      locked={false}
      draftItems={[]}
      patch={(next) => {
        latest = next
      }}
    />
  )
  const view = render(fields(requires))
  expect(screen.getByText(/Base equipment requirements is kept in JSON/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Remove Shield/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('Variant name'), { target: { value: 'Renamed recipe' } })
  expect({ requires, ...latest }.requires).toBe(requires)
  view.rerender(fields([requires[0]]))
  fireEvent.click(screen.getByRole('button', { name: 'Remove Shield (XPHB)' }))
  expect(latest.requires).toEqual([])
})

test('structured defenses retain opaque siblings instead of exposing destructive removal', () => {
  const resist = ['fire', { resist: ['cold'], note: 'while wet' }]
  let latest: Row = {}
  render(
    <Form
      family="race"
      initial={{ name: 'Careful kin', entries: [], resist }}
      changed={(next) => {
        latest = next
      }}
    />,
  )
  expect(screen.getByText(/damage resistance is kept in JSON/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Remove.*fire/i })).toBeNull()
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed kin' } })
  expect(latest.resist).toBe(resist)
})

test('feat bonus alternatives survive unrelated edits and controls follow reversible JSON repair', () => {
  const ability = [{ str: 1 }, { dex: 1 }]
  const rich = { name: 'Alternatives', source: 'ReviewHB', ability, entries: ['Rules'] }
  let latest: Record<string, unknown> = {}
  const fields = (row: Record<string, unknown>) => (
    <EditorFields
      family="feat"
      row={row}
      lockedName={false}
      edition="2014"
      draftFeats={[]}
      patch={(next) => {
        latest = next
      }}
    />
  )
  const view = render(fields(rich))
  expect(screen.getByText(/Ability score increases is kept in JSON/)).toBeTruthy()
  expect(screen.queryByLabelText('Maximum score (optional)')).toBeNull()
  expect(latest).toEqual({})
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed alternatives' } })
  expect({ ...rich, ...latest }.ability).toBe(ability)
  view.rerender(fields({ ...rich, ability: [{ str: 1 }] }))
  fireEvent.change(screen.getByLabelText('Maximum score (optional)'), { target: { value: '22' } })
  expect(latest.ability).toEqual([{ str: 1, max: 22 }])
  latest = {}
  view.rerender(fields(rich))
  expect(screen.queryByLabelText('Maximum score (optional)')).toBeNull()
  expect(latest).toEqual({})
})

test('optional feature minimum edits preserve class qualifiers and prerequisite alternatives', () => {
  const qualifier = { name: 'Warlock', source: 'XPHB', visible: true }
  const tail = { spellcasting: true }
  let latest: Row = {}
  function Option() {
    const [row, setRow] = useState<Row>({
      name: 'Careful invocation',
      featureType: ['EI'],
      prerequisite: [{ level: { level: 2, class: qualifier }, other: 'retained' }, tail],
    })
    return (
      <OptionalFeatureEditor
        row={row}
        edition="2024"
        locked={false}
        patch={(next) => {
          latest = { ...row, ...next }
          setRow(latest)
        }}
      />
    )
  }
  render(<Option />)
  fireEvent.change(screen.getByLabelText('Minimum class level'), { target: { value: '4' } })
  expect(latest.prerequisite).toEqual([
    { level: { level: 4, class: qualifier }, other: 'retained' },
    tail,
  ])
  fireEvent.change(screen.getByLabelText('Minimum class level'), { target: { value: '' } })
  expect(latest.prerequisite).toEqual([{ other: 'retained' }, tail])
})

test('invocation controls do not remove unrepresented schedules or duplicated generated prose', () => {
  const reference = 'Light|XPHB'
  const clause = `You can cast {@spell ${reference}} at will without expending a spell slot.`
  let writes = 0
  const fields = (additionalSpells: unknown, entries: unknown[]) => (
    <OptionalFeatureEditor
      row={{ name: 'Opaque invocation', featureType: ['EI'], additionalSpells, entries }}
      edition="2024"
      locked={false}
      patch={() => {
        writes++
      }}
    />
  )
  const view = render(
    fields([{ innate: { _: [reference] } }, { known: { 1: ['Shield|XPHB'] } }], [clause]),
  )
  expect(screen.queryByRole('button', { name: 'Remove spell' })).toBeNull()
  expect(screen.getByText(/keeps its original schedule/)).toBeTruthy()
  view.rerender(fields([{ innate: { _: [reference] } }], [clause, clause]))
  expect(screen.queryByRole('button', { name: 'Remove spell' })).toBeNull()
  expect(writes).toBe(0)
  view.rerender(fields([{ innate: { _: [reference] } }], [clause]))
  expect(screen.getByRole('button', { name: 'Remove spell' })).toBeTruthy()
  expect(writes).toBe(0)
})

test('class saving throw overflow and opaque proficiency groups remain intact while mixed arrays retain raw members', () => {
  const proficiency = ['str', 'dex', 'con', 'int', 'wis', 'cha', 'str']
  const opaque = { choose: ['light', 'medium'] }
  const raw = { custom: true }
  let latest: Row = {}
  render(
    <Form
      family="class"
      initial={{
        name: 'Careful class',
        proficiency,
        startingProficiencies: { armor: opaque, weapons: [raw, 'simple'] },
        classFeatures: [],
      }}
      changed={(next) => {
        latest = next
      }}
    />,
  )
  expect(screen.queryByLabelText('First saving throw')).toBeNull()
  expect(screen.getByText(/Saving throws is kept in JSON/)).toBeTruthy()
  expect(screen.getByText(/Starting armor proficiencies is kept in JSON/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed class' } })
  expect(latest.proficiency).toBe(proficiency)
  expect((latest.startingProficiencies as Row).armor).toBe(opaque)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Martial weapons' }))
  expect((latest.startingProficiencies as Row).weapons).toEqual([raw, 'simple', 'martial'])
})

test('opaque trait and prerequisite containers cannot be rewritten by partial form controls', () => {
  let writes = 0
  const changed = () => {
    writes++
  }
  const view = render(
    <Form
      family="race"
      initial={{ name: 'Opaque kin', entries: { custom: true } }}
      changed={changed}
    />,
  )
  expect(screen.getByText(/Traits is kept in JSON/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Add trait' })).toBeNull()
  view.unmount()
  render(
    <Form
      family="feat"
      initial={{ name: 'Opaque prerequisite', prerequisite: ['unresolved'] }}
      changed={changed}
    />,
  )
  expect(screen.getByText(/Prerequisites is kept in JSON/)).toBeTruthy()
  expect(screen.queryByLabelText('Minimum character level')).toBeNull()
  expect(writes).toBe(0)
})

test('background feat alternatives stay JSON-only without blocking unrelated changes', () => {
  const feats = [{ 'Alert|XPHB': true }, { 'Lucky|XPHB': true }]
  let latest: Row = {}
  render(
    <Form
      family="background"
      edition="2024"
      initial={{ name: 'Careful origin', feats }}
      changed={(next) => {
        latest = next
      }}
    />,
  )
  expect(screen.getByText(/Origin feat is kept in JSON/)).toBeTruthy()
  expect(screen.queryByLabelText('Origin feat')).toBeNull()
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed origin' } })
  expect(latest.feats).toBe(feats)
})

test('spell nested and collection containers remain JSON-only until representable', () => {
  let latest: Row = {}
  const row = {
    name: 'Careful spell',
    time: ['opaque'],
    duration: [{ type: 'timed', duration: 'opaque' }],
    classes: { fromClassList: { custom: true } },
    subschools: ['evocation', { custom: true }],
  }
  const fields = (value: Row) => (
    <EditorFields
      family="spell"
      row={value}
      lockedName={false}
      edition="2024"
      draftFeats={[]}
      patch={(next) => {
        latest = next
      }}
    />
  )
  const view = render(fields(row))
  for (const label of ['Casting time', 'Duration', 'Class printings', 'Subschools'])
    expect(
      screen.getByText(`${label} is kept in JSON. Edit it there to preserve its full structure.`),
    ).toBeTruthy()
  expect(latest).toEqual({})
  view.rerender(
    fields({
      ...row,
      time: [{ number: 1, unit: 'action' }],
      duration: [{ type: 'timed', duration: { type: 'minute', amount: 1 } }],
      classes: undefined,
      subschools: [],
    }),
  )
  expect(screen.queryByText(/Casting time is kept in JSON/)).toBeNull()
  expect(screen.queryByText(/Duration is kept in JSON/)).toBeNull()
  expect(latest).toEqual({})
})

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
  if (family === 'monster')
    return <CreatureEditorFields row={row} edition={edition} locked={false} patch={patch} />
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
    <>
      <EditorFields
        family={family}
        row={row}
        lockedName={false}
        edition={edition}
        draftFeats={[]}
        patch={patch}
      />
      {family === 'feat' && (
        <>
          <PrerequisiteFields row={row} patch={patch} />
          <FeatGrantFields row={row} patch={patch} />
        </>
      )}
    </>
  )
}

test('opaque creature containers and rule forms stay in JSON while scalar neighbors remain editable', () => {
  const initial = {
    name: 'Careful beast',
    source: 'ReviewHB',
    type: { type: 'beast', tags: ['retained'] },
    cr: { cr: '1/2' },
    size: ['M', { retained: true }],
    hp: ['opaque hit points'],
    speed: 30,
    ac: [{ ac: 12, from: ['hide', { retained: true }] }],
    save: ['opaque saves'],
    action: [{ type: 'list', name: 'Unrepresented rules', entries: ['Retain this form.'] }],
  }
  let latest: Row = initial
  render(
    <Form
      family="monster"
      initial={initial}
      changed={(next) => {
        latest = next
      }}
    />,
  )
  for (const label of [
    'Creature type',
    'Challenge rating',
    'Hit point average',
    'Hit point formula',
    'walk speed',
    'Armor sources',
  ])
    expect((screen.getByLabelText(label) as HTMLInputElement).disabled, label).toBe(true)
  expect((screen.getByRole('checkbox', { name: 'Medium' }) as HTMLInputElement).disabled).toBe(true)
  expect(screen.queryByRole('checkbox', { name: 'Add saving throws' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add action' })).toBeNull()
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed beast' } })
  fireEvent.change(screen.getByLabelText('Armor class'), { target: { value: '14' } })
  expect(latest).toEqual({ ...initial, name: 'Renamed beast', ac: [{ ...initial.ac[0], ac: 14 }] })
})

test('creature numeric clear and refill preserves nested metadata and conditional movement', () => {
  const initial = {
    name: 'Careful beast',
    source: 'ReviewHB',
    ac: [{ ac: 12, from: ['hide'], retained: { value: true } }],
    hp: { average: 15, formula: '2d8 + 6', retained: { value: true } },
    speed: { walk: 30, fly: { number: 20, condition: 'while transformed' } },
    save: { str: '+1', retained: { value: true } },
  }
  let latest: Row = initial
  render(
    <Form
      family="monster"
      initial={initial}
      changed={(next) => {
        latest = next
      }}
    />,
  )
  for (const [label, value] of [
    ['Armor class', '14'],
    ['Hit point average', '20'],
    ['walk speed', '35'],
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: '' } })
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe('')
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  fireEvent.change(screen.getByLabelText('Strength save bonus'), { target: { value: '+2' } })
  expect(latest).toEqual({
    ...initial,
    ac: [{ ...initial.ac[0], ac: 14 }],
    hp: { ...initial.hp, average: 20 },
    speed: { ...initial.speed, walk: 35 },
    save: { ...initial.save, str: '+2' },
  })
})

test('multiple and structured feat grant blocks remain in JSON while another grant field is edited', () => {
  const skills = [{ arcana: true }, { history: true, retained: { text: 'unchanged' } }]
  const armor = [{ light: true }, { heavy: true }]
  const weapons = [{ choose: { from: ['simple', 'martial'], count: 1 } }]
  let latest: Row = {}
  render(
    <Form
      family="feat"
      initial={{
        name: 'Careful Training',
        skillProficiencies: skills,
        armorProficiencies: armor,
        weaponProficiencies: weapons,
        languageProficiencies: [{ common: true }],
      }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  expect(screen.getByText(/skills grants is kept in JSON/)).toBeTruthy()
  expect(screen.getByText(/Armor training is kept in JSON/)).toBeTruthy()
  expect(screen.getByText(/Weapon training is kept in JSON/)).toBeTruthy()
  expect(screen.queryByLabelText('Fixed skills (one per line)')).toBeNull()
  fireEvent.change(screen.getByLabelText('Fixed languages (one per line)'), {
    target: { value: 'Common\nElvish' },
  })
  expect(latest.skillProficiencies).toBe(skills)
  expect(latest.armorProficiencies).toBe(armor)
  expect(latest.weaponProficiencies).toBe(weapons)
  expect(latest.languageProficiencies).toEqual([{ common: true, elvish: true }])
})

test.each([
  { shape: 'opaque alternatives', requirements: { or: { retained: ['str', 'dex'] } } },
  { shape: 'scalar requirements', requirements: 'retained raw requirements' },
  { shape: 'array requirements', requirements: [{ str: 13 }] },
])('native class edits retain opaque equipment, training and $shape', ({ requirements }) => {
  const startingEquipment = { defaultData: { retained: true }, note: 'keep raw' }
  const skills = [{ choose: { from: ['arcana', { retained: true }], count: 1 } }]
  const armorProficiencies = [{ light: true, heavy: true }]
  const gained = [{ retained: true }]
  const initial = {
    name: 'Careful Native',
    source: 'ReviewHB',
    startingEquipment,
    startingProficiencies: { armor: ['light'], armorProficiencies, skills },
    multiclassing: { requirements, proficienciesGained: gained },
  }
  let latest: Row = initial
  render(
    <Form
      family="class"
      initial={initial}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  expect(screen.getByText(/Starting equipment is kept in JSON/)).toBeTruthy()
  expect(screen.getByText(/Skill proficiency choices is kept in JSON/)).toBeTruthy()
  expect(screen.getByText(/Multiclass proficiencies is kept in JSON/)).toBeTruthy()
  const editable = typeof requirements === 'object' && !Array.isArray(requirements)
  if (editable) {
    expect(screen.getByText(/Alternative ability minimums is kept in JSON/)).toBeTruthy()
  } else {
    expect(screen.getByText(/Multiclass requirements is kept in JSON/)).toBeTruthy()
    for (const ability of ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA']) {
      expect(screen.getByLabelText(`${ability} minimum`)).toHaveProperty('disabled', true)
      expect(screen.getByLabelText(`${ability} alternative`)).toHaveProperty('disabled', true)
    }
    fireEvent.change(screen.getByLabelText('STR alternative'), { target: { value: '13' } })
    expect(latest.multiclassing).toBe(initial.multiclassing)
  }
  fireEvent.click(screen.getByRole('checkbox', { name: 'Medium armor' }))
  fireEvent.change(screen.getByLabelText('STR minimum'), { target: { value: '13' } })
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed Native' } })
  expect(latest.startingEquipment).toBe(startingEquipment)
  expect(latest.startingProficiencies).toEqual({
    ...initial.startingProficiencies,
    armor: ['light', 'medium'],
  })
  expect(latest.multiclassing).toEqual({
    requirements: editable ? { ...requirements, str: 13 } : requirements,
    proficienciesGained: gained,
  })
  if (!editable) expect((latest.multiclassing as Row).requirements).toBe(requirements)
})

test('editable multiclass alternatives clear and refill without losing mandatory or unrelated requirements', () => {
  const retained = { custom: 'keep raw' }
  let latest: Row = {}
  render(
    <Form
      family="class"
      initial={{
        name: 'Editable Requirements',
        source: 'ReviewHB',
        multiclassing: { requirements: { str: 13, retained } },
      }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  const alternative = screen.getByLabelText('DEX alternative')
  expect(alternative).toHaveProperty('disabled', false)
  fireEvent.change(alternative, { target: { value: '13' } })
  expect(latest.multiclassing).toEqual({
    requirements: { str: 13, retained, or: [{ dex: 13 }] },
  })
  fireEvent.change(alternative, { target: { value: '' } })
  expect(latest.multiclassing).toEqual({ requirements: { str: 13, retained } })
  fireEvent.change(alternative, { target: { value: '15' } })
  fireEvent.change(screen.getByLabelText('STR minimum'), { target: { value: '14' } })
  expect(latest.multiclassing).toEqual({
    requirements: { str: 14, retained, or: [{ dex: 15 }] },
  })
})

test('native equipment numeric clear and refill retain package metadata until explicit removal', () => {
  const generic = { equipmentType: 'weaponSimple', quantity: 2, retained: { label: 'choice' } }
  const money = { value: 40, retained: { label: 'wallet' } }
  const startingEquipment = {
    defaultData: [{ _: [generic, money] }],
    default: ['Original rule.'],
    retained: { label: 'package' },
  }
  let latest: Row = {}
  render(
    <Form
      family="class"
      initial={{ name: 'Careful Kit', source: 'ReviewHB', startingEquipment }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  for (const [label, value] of [
    ['Entry 1 quantity', '3'],
    ['Entry 2 money (cp)', '75'],
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: '' } })
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe('')
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  expect(latest.startingEquipment).toEqual({
    ...startingEquipment,
    defaultData: [
      {
        _: [
          { ...generic, quantity: 3 },
          { ...money, value: 75 },
        ],
      },
    ],
  })
  fireEvent.click(screen.getByRole('button', { name: 'Remove starting equipment' }))
  expect(latest.startingEquipment).toBeUndefined()
})

test('native tool counts and repeated ability alternatives remain independently editable through empty drafts', () => {
  const retained = { owner: 'unchanged' }
  const fixedTool = "{@item Smith's Tools|PHB|our tools}"
  let latest: Row = {}
  render(
    <Form
      family="class"
      initial={{
        name: 'Choice Keeper',
        source: 'ReviewHB',
        startingProficiencies: {
          tools: [fixedTool],
          toolProficiencies: [
            { "smith's tools": true, choose: { from: ['Flute', 'Lute'], count: 2 } },
          ],
        },
        multiclassing: { retained, requirements: { or: [{ str: 13 }, { str: 15 }] } },
      }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  fireEvent.change(screen.getByLabelText('Tool choice 1 count'), { target: { value: '' } })
  expect((screen.getByLabelText('Tool choice 1 count') as HTMLInputElement).value).toBe('')
  fireEvent.change(screen.getByLabelText('Tool choice 1 count'), { target: { value: '1' } })
  expect(latest.startingProficiencies).toMatchObject({
    tools: expect.arrayContaining([fixedTool]),
    toolProficiencies: [
      {
        choose: {
          from: ['Flute', 'Lute'],
          count: 1,
        },
      },
    ],
  })
  fireEvent.change(screen.getByLabelText('Alternative 1 STR minimum'), { target: { value: '' } })
  expect((screen.getByLabelText('Alternative 1 STR minimum') as HTMLInputElement).value).toBe('')
  fireEvent.change(screen.getByLabelText('Alternative 1 STR minimum'), { target: { value: '14' } })
  expect(latest.multiclassing).toEqual({
    retained,
    requirements: { or: [{ str: 14 }, { str: 15 }] },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Remove alternative 2' }))
  expect(latest.multiclassing).toEqual({ retained, requirements: { or: [{ str: 14 }] } })
})

test('class saving throw controls retain unrelated opaque training while allowing an explicit empty set', () => {
  const tools = { retained: ['unknown'] }
  let latest: Row = {}
  render(
    <Form
      family="class"
      initial={{
        name: 'Trained Keeper',
        source: 'ReviewHB',
        proficiency: ['str', 'dex', 'con'],
        startingProficiencies: { tools },
      }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  fireEvent.click(screen.getByRole('checkbox', { name: 'Wisdom saving throw' }))
  expect(latest.proficiency).toEqual(['str', 'dex', 'con', 'wis'])
  for (const ability of ['Strength', 'Dexterity', 'Constitution', 'Wisdom'])
    fireEvent.click(screen.getByRole('checkbox', { name: `${ability} saving throw` }))
  expect(latest.proficiency).toEqual([])
  expect(latest.startingProficiencies).toEqual({ tools })
})

test('unrepresented feat choices survive a fixed grant edit and cannot be rewritten as a count', () => {
  const choose = { from: { retainedFilter: true }, count: 2, note: 'keep this declaration' }
  let latest: Row = {}
  render(
    <Form
      family="feat"
      initial={{ name: 'Careful Pool', skillProficiencies: [{ arcana: true, choose }] }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  expect(screen.getByText(/skills choices is kept in JSON/)).toBeTruthy()
  expect((screen.getByLabelText('Number of skills to choose') as HTMLInputElement).disabled).toBe(
    true,
  )
  fireEvent.change(screen.getByLabelText('Fixed skills (one per line)'), {
    target: { value: 'Arcana\nHistory' },
  })
  expect(latest.skillProficiencies).toEqual([{ choose, arcana: true, history: true }])
})

test('progression name edits preserve opaque counts and malformed collections become JSON-only', () => {
  const progression = { 1: 1, 4: { retained: true } }
  const declaration = { name: 'Careful Choices', featureType: ['HB:TEST'], progression }
  let latest: Row = {}
  const fields = (value: unknown) => (
    <OptionProgressionFields
      row={{ optionalfeatureProgression: value }}
      patch={(row) => {
        latest = row
      }}
    />
  )
  const view = render(fields([declaration]))
  expect(screen.getByText(/Option progression counts is kept in JSON/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Choice name'), { target: { value: 'Renamed Choices' } })
  expect(latest.optionalfeatureProgression).toEqual([{ ...declaration, name: 'Renamed Choices' }])
  expect((latest.optionalfeatureProgression as Row[])[0].progression).toBe(progression)
  latest = {}
  view.rerender(fields(['retained raw declaration', declaration]))
  expect(screen.getByText(/Class option progressions is kept in JSON/)).toBeTruthy()
  expect(screen.queryByLabelText('Choice name')).toBeNull()
  expect(latest).toEqual({})
})

test('rich prerequisite references survive an independent scalar edit without a lossy list control', () => {
  const requiredClass = { name: 'Wizard', source: 'PHB', level: 3, retained: true }
  let latest: Row = {}
  render(
    <Form
      family="feat"
      initial={{
        name: 'Careful Requirement',
        prerequisite: [{ level: 2, class: [requiredClass] }],
      }}
      changed={(row) => {
        latest = row
      }}
    />,
  )
  expect(screen.getByText(/class prerequisites is kept in JSON/)).toBeTruthy()
  expect(screen.queryByLabelText('Class requirements (one per line)')).toBeNull()
  fireEvent.change(screen.getByLabelText('Minimum character level'), { target: { value: '4' } })
  expect(latest.prerequisite).toEqual([{ level: 4, class: [requiredClass] }])
})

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
  const requirement = screen.getByRole('combobox', {
    name: 'Spellcasting requirement',
  })
  fireEvent.keyDown(requirement, { key: 'Enter' })
  fireEvent.click(screen.getByRole('option', { name: 'Can cast spells' }))
  expect(latest.prerequisite).toEqual([
    { level: 5, ability: [{ str: 13 }, { dex: 13 }], spellcasting: true },
    alternative,
  ])
  fireEvent.keyDown(requirement, { key: 'Enter' })
  fireEvent.click(screen.getByRole('option', { name: 'None' }))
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
