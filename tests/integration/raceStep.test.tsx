import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { RacialAbilityBonusPanel } from '@/components/character/AbilityBonusPanels'
import { INITIAL_CHARACTER_DATA } from '@/components/character/wizard/constants'
import { RaceStep } from '@/components/character/wizard/steps/3-RaceStep'
import { validateStep } from '@/components/character/wizard/validation'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { buildRecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import { createCharacterEditingDraft } from '@/store/characterEditingContext'
import type { Race5e } from '@/types/5etools'

Element.prototype.hasPointerCapture = () => false
Element.prototype.setPointerCapture = () => undefined
Element.prototype.releasePointerCapture = () => undefined
Element.prototype.scrollIntoView = () => undefined

describe('RaceStep', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  test('offers fixed homebrew ability distributions without needing ability dropdowns', async () => {
    const race: Race5e = {
      name: 'Observatory Kin',
      source: 'OBS',
      homebrewAbilityDistributions: true,
      ability: [{ con: 2 }, { int: 2 }, { wis: 2 }],
    }
    const onChange = vi.fn()
    const { getByRole, queryByRole } = render(
      <RaceStep
        data={{
          ...INITIAL_CHARACTER_DATA,
          originSystem: '2014',
          race: race.name,
          raceSource: race.source,
        }}
        onChange={onChange}
        races={[race]}
        recursiveLookup={buildRecursiveLookup({})}
      />,
    )
    expect((getByRole('radio', { name: 'CON +2' }) as HTMLInputElement).checked).toBe(true)
    expect(queryByRole('combobox', { name: /racial ability bonus/i })).toBeNull()
    await userEvent.setup().click(getByRole('radio', { name: 'WIS +2' }))
    expect(onChange).toHaveBeenLastCalledWith({ raceAsiBlockIndex: 2, raceAsiChoices: [] })
  })

  test('lets a fully assigned weighted ability pool be edited without allowing duplicates', async () => {
    const from = ['strength', 'dexterity'] as const
    const onChange = vi.fn()
    const panel = (selections: string[][]) => (
      <RacialAbilityBonusPanel
        data={{
          fixed: [],
          choices: [2, 1].map((amount) => ({ source: 'race', count: 1, amount, from: [...from] })),
        }}
        selections={selections}
        onChoicesChange={onChange}
      />
    )
    const { getByRole, rerender } = render(panel([['strength'], ['dexterity']]))
    const user = userEvent.setup()
    await user.click(getByRole('combobox', { name: 'Racial ability bonus +1, group 2, choice 1' }))
    await user.click(getByRole('option', { name: 'Clear selection' }))
    expect(onChange).toHaveBeenLastCalledWith([['strength'], ['']])
    rerender(panel([['strength'], ['']]))
    await user.click(getByRole('combobox', { name: 'Racial ability bonus +2, group 1, choice 1' }))
    await user.click(getByRole('option', { name: 'DEX' }))
    expect(onChange).toHaveBeenLastCalledWith([['dexterity'], ['']])
    rerender(panel([['dexterity'], ['']]))
    await user.click(getByRole('combobox', { name: 'Racial ability bonus +1, group 2, choice 1' }))
    expect(getByRole('option', { name: 'DEX' }).getAttribute('aria-disabled')).toBe('true')
    await user.click(getByRole('option', { name: 'STR' }))
    expect(onChange).toHaveBeenLastCalledWith([['dexterity'], ['strength']])
  })

  test.each([
    false,
    true,
  ])('offers racial weapon choice only when there is a concrete option (%s)', (available) => {
    const race: Race5e = {
      name: 'Test Lineage',
      source: 'VGM',
      ability: [{ con: 1 }],
      weaponProficiencies: [{ choose: { fromFilter: 'type=martial weapon', count: 1 } }],
    }
    const data = { ...INITIAL_CHARACTER_DATA, race: race.name, raceSource: race.source }
    const character = buildInitialCharacter(
      { initial: { name: 'Test character', originSystem: '2014' }, race },
      new Map(),
      () => (available ? ['longsword'] : []),
    )
    expect(character.provenance.choices.some((choice) => choice.domain === 'weapons')).toBe(true)
    const { queryByRole } = render(
      <RaceStep
        data={data}
        onChange={vi.fn()}
        races={[race]}
        recursiveLookup={buildRecursiveLookup({})}
        raceDraft={{
          store: createCharacterEditingDraft(character),
          error: undefined,
        }}
        choiceCatalog={{
          backgrounds: [],
          classes: [],
          feats: [],
          items: [],
          itemsBase: available
            ? [{ name: 'Longsword', source: 'PHB', weaponCategory: 'martial', type: 'M' }]
            : [],
          languages: [],
          optionalfeatures: [],
          races: [race],
          spells: [],
        }}
      />,
    )
    expect(Boolean(queryByRole('combobox', { name: /^Weapons ·/ }))).toBe(available)
  })

  test('shortens complete lineage labels while selection values and opening stay unchanged', async () => {
    const child = { name: 'Dragonborn (Draconblood; Brass)', source: 'EGW' } as Race5e
    const parent = {
      name: 'Dragonborn',
      source: 'TEST',
      subraces: [
        { name: 'Dragonborn (Zinc)', source: 'PHB' },
        child,
        { name: child.name, source: 'DMG' },
        { name: 'Forest', source: 'PHB' },
      ],
    } as Race5e
    const onChange = vi.fn()
    const { getByRole, getAllByRole } = render(
      <RaceStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{
          ...INITIAL_CHARACTER_DATA,
          race: parent.name,
          raceSource: parent.source,
          subrace: child.name,
          subraceSource: child.source,
        }}
        onChange={onChange}
        races={[parent]}
      />,
    )
    expect(getByRole('heading', { name: /Dragonborn\s*\(Draconblood: Brass\)/ })).toBeTruthy()
    const user = userEvent.setup()
    const lineage = getByRole('combobox', { name: 'Subrace' })
    expect(lineage.textContent).toBe('Draconblood: Brass · EGW')
    await user.click(lineage)
    expect(
      getAllByRole('option', { name: /^(Forest|Draconblood: Brass|Zinc)/ }).map(
        (button) => button.textContent,
      ),
    ).toEqual(['Draconblood: Brass · DMG', 'Draconblood: Brass · EGW', 'Forest', 'Zinc'])
    expect(onChange).not.toHaveBeenCalled()
    await user.click(getByRole('option', { name: 'Draconblood: Brass · DMG' }))
    expect(onChange).toHaveBeenCalledWith({
      subrace: child.name,
      subraceSource: 'DMG',
      raceSize: undefined,
      raceAsiChoices: [],
    })
  })

  test('allows leaving 2014 Dragonborn ancestry open and validates an explicit source-backed choice', async () => {
    const races = parseRaces(
      JSON.parse(readFileSync('resources/srd/data/races.json', 'utf-8')),
    ) as Race5e[]
    const dragonborn = races.find(({ name, source }) => name === 'Dragonborn' && source === 'PHB')!
    const data = {
      ...INITIAL_CHARACTER_DATA,
      abilityScoreMethod: 'custom' as const,
      race: dragonborn.name,
      raceSource: dragonborn.source,
    }
    const onChange = vi.fn()
    const step = (draft: typeof data, parent = dragonborn) => (
      <RaceStep
        recursiveLookup={buildRecursiveLookup({})}
        data={draft}
        onChange={onChange}
        races={[parent]}
      />
    )
    const { getByRole, queryByRole, rerender } = render(step(data))
    expect(getByRole('heading', { name: 'Draconic Ancestry' })).toBeTruthy()
    expect(queryByRole('button', { name: 'Default' })).toBeNull()
    const firstAncestry = { subrace: 'Dragonborn (Black)', subraceSource: 'PHB' }
    expect(onChange).not.toHaveBeenCalled()
    const pools = { races: [dragonborn], classes: [], backgrounds: [] }
    expect(validateStep('race', data, pools)).toMatchObject({ valid: true })
    expect(validateStep('review', data, pools)).toMatchObject({ valid: true })
    expect(validateStep('race', { ...data, ...firstAncestry }, pools).valid).toBe(true)

    const user = userEvent.setup()
    await user.click(getByRole('combobox', { name: 'Draconic Ancestry' }))
    await user.click(getByRole('option', { name: 'Green' }))
    const chosen = { subrace: 'Dragonborn (Green)', subraceSource: 'PHB' }
    expect(onChange).toHaveBeenLastCalledWith({
      ...chosen,
      raceSize: undefined,
      raceAsiChoices: [],
    })
    expect(validateStep('race', { ...data, ...chosen }, pools).valid).toBe(true)
    expect(validateStep('review', { ...data, ...chosen, subraceSource: 'XPHB' }, pools).valid).toBe(
      false,
    )
    const chosenDraft = { ...data, ...chosen }
    const filtered = {
      ...dragonborn,
      subraces: dragonborn.subraces?.filter((ancestry) => ancestry.name !== chosen.subrace),
    }
    onChange.mockClear()
    rerender(step(chosenDraft, filtered))
    expect(onChange).not.toHaveBeenCalled()
    expect(validateStep('race', chosenDraft, { ...pools, races: [filtered] }).valid).toBe(false)
    rerender(step(chosenDraft))
    expect(getByRole('heading', { name: /Dragonborn\s*\(Green\)/ })).toBeTruthy()
    expect(validateStep('race', chosenDraft, pools).valid).toBe(true)
  })

  test('renders repeated trait names without duplicate React keys', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const trait = { type: 'entries', name: 'Keen Senses', entries: ['A benefit.'] }
    const { getAllByText, rerender } = render(
      <RaceStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{ ...INITIAL_CHARACTER_DATA, race: 'Elf', raceSource: 'PHB' }}
        onChange={vi.fn()}
        races={[{ name: 'Elf', source: 'PHB', entries: [trait, trait] } as Race5e]}
      />,
    )
    expect(getAllByText('Keen Senses')).toHaveLength(2)
    rerender(
      <RaceStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{ ...INITIAL_CHARACTER_DATA, race: 'Elf', raceSource: 'PHB' }}
        onChange={vi.fn()}
        races={[{ name: 'Elf', source: 'PHB', entries: [trait] } as Race5e]}
      />,
    )
    expect(getAllByText('Keen Senses')).toHaveLength(1)
    expect(consoleError).not.toHaveBeenCalled()
  })

  test('leaves multiple subraces unselected while showing parent rules without lore', () => {
    const onChange = vi.fn()
    const races: Race5e[] = [
      {
        name: 'Human',
        source: 'PHB',
        entries: ['Short generic race text.'],
        speed: 30,
        fluffEntries: [
          'Humans are diverse and ambitious, thriving in nearly every land and culture.',
        ],
        subraces: [
          { name: 'Default', source: 'PHB' } as Race5e,
          { name: 'Variant', source: 'PHB' } as Race5e,
        ],
      } as Race5e,
    ]

    render(
      <RaceStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{
          ...INITIAL_CHARACTER_DATA,
          race: 'Human',
          raceSource: 'PHB',
        }}
        onChange={onChange}
        races={races}
      />,
    )

    expect(onChange).not.toHaveBeenCalled()

    expect(document.body.textContent).toContain('30 ft.')
    expect(document.body.textContent).not.toContain('diverse and ambitious')
  })

  test('sorts the displayed races across sources and defaults to the first displayed race', async () => {
    const onChange = vi.fn()
    const races: Race5e[] = [
      { name: 'Elf', source: 'TCE' } as Race5e,
      { name: 'Dwarf', source: 'TCE' } as Race5e,
      { name: 'Elf', source: 'PHB' } as Race5e,
    ]

    const { getAllByRole, getByPlaceholderText } = render(
      <RaceStep
        recursiveLookup={buildRecursiveLookup({})}
        data={INITIAL_CHARACTER_DATA}
        onChange={onChange}
        races={races}
      />,
    )

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({
        race: 'Dwarf',
        raceSource: 'TCE',
        subrace: '',
        subraceSource: '',
        raceSize: undefined,
        raceAsiChoices: [],
        raceAsiBlockIndex: 0,
      })
    })
    const labels = () =>
      getAllByRole('button', { name: /^(Dwarf|Elf) (PHB|TCE)$/ }).map(
        (button) => button.textContent,
      )
    expect(labels()).toEqual(['DwarfTCE', 'ElfPHB', 'ElfTCE'])
    fireEvent.change(getByPlaceholderText('Search races...'), { target: { value: 'elf' } })
    expect(labels()).toEqual(['ElfPHB', 'ElfTCE'])
    expect(races.map(({ name, source }) => [name, source])).toEqual([
      ['Elf', 'TCE'],
      ['Dwarf', 'TCE'],
      ['Elf', 'PHB'],
    ])
  })

  test('keeps parent race traits visible when the default subrace is selected', () => {
    const races: Race5e[] = [
      {
        name: 'Human',
        source: 'PHB',
        entries: [
          {
            type: 'entries',
            name: 'Versatile',
            entries: ['Humans are broadly capable.'],
          },
        ],
        subraces: [{ name: 'Default', source: 'PHB' } as Race5e],
      } as Race5e,
    ]

    const { getByText } = render(
      <RaceStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{
          ...INITIAL_CHARACTER_DATA,
          race: 'Human',
          raceSource: 'PHB',
          subrace: 'Default',
          subraceSource: 'PHB',
        }}
        onChange={vi.fn()}
        races={races}
      />,
    )

    expect(getByText('Versatile')).toBeTruthy()
  })

  test('lists both flexible bonuses and ordinary child grants alongside the current choice', () => {
    const child = { name: 'Child', source: 'TEST', ability: [{ con: 1 }] } as Race5e
    const parent = { name: 'Parent', source: 'TEST', lineage: true, subraces: [child] } as Race5e
    const { container, getByRole } = render(
      <RaceStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{
          ...INITIAL_CHARACTER_DATA,
          originSystem: '2014',
          race: parent.name,
          raceSource: parent.source,
          subrace: child.name,
          subraceSource: child.source,
          raceAsiBlockIndex: 1,
        }}
        onChange={vi.fn()}
        races={[parent]}
      />,
    )
    expect(
      container.querySelector('[data-slot="ability-bonus-alternatives"]')?.textContent,
    ).toMatch(/CON \+1 · 1 ability .* or CON \+1 · 3 abilities/)
    expect(
      getByRole('region', { name: 'Race Options' }).contains(
        getByRole('combobox', { name: 'Racial ability bonus +1, group 1, choice 1' }),
      ),
    ).toBe(true)
  })

  test('renders the filtered race collection supplied by the wizard controller', () => {
    const races: Race5e[] = [
      {
        name: 'Aasimar',
        source: 'XPHB',
      } as Race5e,
    ]

    const { getAllByText, queryByText } = render(
      <RaceStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{
          ...INITIAL_CHARACTER_DATA,
          race: 'Aasimar',
          raceSource: 'XPHB',
        }}
        onChange={vi.fn()}
        races={races}
      />,
    )

    expect(getAllByText('Aasimar').length).toBeGreaterThan(0)
    expect(getAllByText('XPHB').length).toBeGreaterThan(0)
    expect(queryByText('MPMM')).toBeNull()
  })
})
