import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import {
  buildSpellProfileDisplayModels,
  type SpellListItem,
} from '@/lib/calculations/spellProfileDisplayModel'
import { SpellProfileManager } from '@/pages/spells/components/SpellProfileManager'
import { ALL_SPELL_FILTERS } from '@/pages/spells/spellFilters'
import type { Spell5e } from '@/types/5etools'

afterEach(cleanup)

const wizard = { id: 'class:wizard|phb', type: 'class', label: 'Wizard', className: 'Wizard' }
const cleric = { id: 'class:cleric|phb', type: 'class', label: 'Cleric', className: 'Cleric' }

function item(name: string, level: number, overrides: Partial<SpellListItem> = {}): SpellListItem {
  return {
    profileId: wizard.id,
    profileLabel: wizard.label,
    name,
    level,
    kind: level === 0 ? 'cantrip' : 'spell',
    prepared: false,
    ...overrides,
  }
}

function spell(row: SpellListItem): Spell5e {
  return { name: row.name, source: 'PHB', level: row.level, school: 'A' } as Spell5e
}

function listProps(overrides: Partial<ComponentProps<typeof SpellProfileManager>> = {}) {
  return {
    label: 'All spells',
    showProfileLabels: true,
    search: '',
    filters: ALL_SPELL_FILTERS,
    models: [],
    additionalItems: [],
    selectionSourceByProfileAndSpell: new Map(),
    getSpellByName: () => undefined,
    onTogglePrepared: vi.fn(),
    onRemoveSpell: vi.fn(),
    renderSpellName: ({ item }: { item: SpellListItem }) => <span>{item.name}</span>,
    ...overrides,
  }
}

test('merges sources by spell level, sorts names, and retains collapsed groups through filtering', () => {
  const models = buildSpellProfileDisplayModels({
    spellProfiles: [wizard, cleric],
    detailsByProfileId: new Map([
      [wizard.id, { profileId: wizard.id }],
      [cleric.id, { profileId: cleric.id }],
    ]),
    groupedItems: new Map([
      [wizard.id, [item('Magic Missile', 1), item('Light', 0), item('Misty Step', 2)]],
      [cleric.id, [item('Bless', 1, { profileId: cleric.id, profileLabel: cleric.label })]],
    ]),
  })
  const { rerender } = render(<SpellProfileManager {...listProps({ models })} />)
  const list = screen.getByRole('region', { name: 'All spells' })
  expect(
    within(list)
      .getAllByRole('region')
      .map((group) => group.getAttribute('aria-label')),
  ).toEqual(['Cantrips', 'Level 1', 'Level 2'])
  const level = screen.getByRole('region', { name: 'Level 1' })
  expect(
    within(level)
      .getAllByRole('listitem')
      .map((row) => row.firstElementChild?.firstElementChild?.textContent),
  ).toEqual(['Bless', 'Magic Missile'])
  fireEvent.click(within(level).getByRole('button', { name: /Level 1/ }))
  rerender(<SpellProfileManager {...listProps({ models, search: 'Light' })} />)
  expect(screen.queryByRole('region', { name: 'Level 1' })).toBeNull()
  rerender(<SpellProfileManager {...listProps({ models })} />)
  expect(screen.getByRole('button', { name: /Level 1/ }).getAttribute('aria-expanded')).toBe(
    'false',
  )
})

test('only manually preparable rows in the unprepared filter use their source limit', () => {
  const prepared = item('Shield', 1, { prepared: true })
  const unprepared = item('Detect Magic', 1)
  const exempt = item('Mage Armor', 1, { alwaysPrepared: true, prepared: true, isFixed: true })
  const detectMagic = {
    ...spell(unprepared),
    school: 'D',
    meta: { ritual: true },
    duration: [{ type: 'timed', duration: { type: 'minute', amount: 10 }, concentration: true }],
  } satisfies Spell5e
  const models = buildSpellProfileDisplayModels({
    spellProfiles: [
      { ...wizard, preparedSpells: ['Shield', 'Mage Armor'], alwaysPreparedSpells: ['Mage Armor'] },
    ],
    detailsByProfileId: new Map([
      [
        wizard.id,
        {
          profileId: wizard.id,
          isTruePreparedCaster: true,
          isPreparedCaster: true,
          preparedSpellLimit: 1,
        },
      ],
    ]),
    groupedItems: new Map([[wizard.id, [item('Light', 0)]]]),
    preparedCasterItemsByProfile: new Map([
      [
        wizard.id,
        [
          { item: prepared, spell: spell(prepared) },
          { item: unprepared, spell: detectMagic },
          { item: exempt, spell: spell(exempt) },
        ],
      ],
    ]),
  })
  const onTogglePrepared = vi.fn()
  const props = listProps({ models, onTogglePrepared })
  const { rerender } = render(
    <SpellProfileManager
      {...props}
      filters={{ ...ALL_SPELL_FILTERS, preparation: 'unprepared' }}
    />,
  )
  expect(screen.getByRole('button', { name: 'Prepare Detect Magic' })).toHaveProperty(
    'disabled',
    true,
  )
  expect(within(screen.getByTitle('Ritual')).getByText('R')).toBeTruthy()
  expect(within(screen.getByTitle('Concentration')).getByText('C')).toBeTruthy()
  expect(screen.getByText('Divination', { selector: '.spell-school-name' })).toBeTruthy()
  expect(screen.queryByText('Div', { exact: true })).toBeNull()
  expect(screen.queryByText('Light')).toBeNull()
  expect(screen.queryByText('Mage Armor')).toBeNull()
  rerender(
    <SpellProfileManager {...props} filters={{ ...ALL_SPELL_FILTERS, preparation: 'prepared' }} />,
  )
  const lock = screen.getByRole('img', {
    name: /^Always prepared, exempt from the preparation limit\b/,
  })
  expect(
    lock.compareDocumentPosition(screen.getByText('Mage Armor')) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  expect(screen.queryByText('Always prepared')).toBeNull()
  expect(screen.queryByText('Exempt')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Prepare Mage Armor' })).toBeNull()
  const toggle = screen.getByRole('button', { name: 'Prepare Shield' })
  expect(
    toggle.compareDocumentPosition(screen.getByText('Shield')) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(toggle)
  expect(onTogglePrepared).toHaveBeenCalledWith(wizard.id, 'Shield')
})

test('fixed grants stay locked while eligible rows keep independent removal', () => {
  const ordinary = item('Light', 0, { removable: true })
  const fixed = item('Mage Hand', 0, { removable: true, isFixed: true })
  const models = buildSpellProfileDisplayModels({
    spellProfiles: [wizard],
    detailsByProfileId: new Map([[wizard.id, { profileId: wizard.id }]]),
    groupedItems: new Map([[wizard.id, [ordinary, fixed]]]),
  })
  const onRemoveSpell = vi.fn()
  render(<SpellProfileManager {...listProps({ models, onRemoveSpell })} />)
  expect(screen.getByLabelText('Granted spell — cannot be removed')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Remove Mage Hand' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Remove Light' }))
  expect(onRemoveSpell).toHaveBeenCalledWith(ordinary)
})
