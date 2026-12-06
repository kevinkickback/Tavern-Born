import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { BuildAbilityScoresPage } from '@/pages/build/ability-scores/AbilityScoresPage'
import { BuildOverviewPage } from '@/pages/build/overview/OverviewPage'
import { BuildRacePage } from '@/pages/build/race/RacePage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Race5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture, makeRaceFixture } from '../fixtures/gameDataFixtures'

Element.prototype.scrollIntoView = () => undefined
Element.prototype.hasPointerCapture = () => false
Element.prototype.setPointerCapture = () => undefined
Element.prototype.releasePointerCapture = () => undefined

describe('Race page summary', () => {
  beforeEach(() => {
    useCharacterStore.setState({ characters: [], activeCharacterId: null, activeCharacter: null })
    const race = makeRaceFixture({
      name: 'Choice Lineage',
      source: 'TEST',
      ability: [{ choose: { count: 1, amount: 2, from: ['str', 'dex'] } }],
      size: ['M'],
      speed: 30,
    })
    const data = makeGameDataFixture({ races: [race] })
    data.lookups = buildGameDataLookups(data)
    useGameDataStore.setState({ gameData: data })
    const character = buildInitialCharacter(
      {
        initial: makeCharacterFixture({
          originSystem: '2014',
          allowedSources: ['TEST'],
          variantRules: { abilityScoreMethod: 'custom' },
        }),
        race,
      },
      new Map(),
      () => [],
    )
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
      isActiveCharacterDirty: false,
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  test('orders the 2024 race list by name and filters exact printings by race or subrace book', async () => {
    const race = makeRaceFixture({ name: 'Zebra', source: 'XPHB' })
    const character = buildInitialCharacter(
      {
        initial: {
          name: '2024 Race catalog',
          originSystem: '2024',
          allowedSources: ['MPMM', 'PEAK', 'XDMG'],
        },
        race,
      },
      new Map(),
      () => [],
    )
    const data = makeGameDataFixture({
      races: [
        race,
        makeRaceFixture({
          name: 'Alder',
          source: 'XPHB',
          subraces: [makeRaceFixture({ name: 'Glacier', source: 'PEAK' })],
        }),
        makeRaceFixture({ name: 'Birch', source: 'MPMM' }),
        makeRaceFixture({ name: 'Alder', source: 'MPMM' }),
      ],
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook', group: 'official' },
        { abbreviation: 'MPMM', name: 'Monsters of the Multiverse', group: 'official' },
        { abbreviation: 'PEAK', name: 'High Peaks', group: 'official' },
        { abbreviation: 'XDMG', name: 'Dungeon Master’s Guide', group: 'official' },
      ],
    })
    data.lookups = buildGameDataLookups(data)
    useGameDataStore.setState({ gameData: data })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
      isActiveCharacterDirty: false,
    })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )

    const rows = () => screen.getAllByRole('button', { name: /^(Alder|Birch|Zebra)$/ })
    expect(rows().map((row) => within(row).getByText(/^(Alder|Birch|Zebra)$/).textContent)).toEqual(
      ['Alder', 'Alder', 'Birch', 'Zebra'],
    )
    expect(within(rows()[0].parentElement!).getByText('MPMM')).toBeTruthy()

    const user = userEvent.setup()
    const source = screen.getByRole('combobox', { name: 'Race source' })
    await user.click(source)
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'All sources',
      'High Peaks (PEAK)',
      'Monsters of the Multiverse (MPMM)',
      'Player’s Handbook (XPHB)',
    ])
    await user.click(screen.getByRole('option', { name: 'High Peaks (PEAK)' }))
    expect(rows()).toHaveLength(1)
    expect(within(rows()[0].parentElement!).getByText('XPHB')).toBeTruthy()
    const search = screen.getByRole('searchbox', { name: 'Search races' })
    await user.type(search, 'Birch')
    expect(screen.getByText('No races match your filters.')).toBeTruthy()
    await user.click(source)
    await user.click(screen.getByRole('option', { name: 'Monsters of the Multiverse (MPMM)' }))
    expect(rows()).toHaveLength(1)
    expect(screen.getByRole('button', { name: /^Birch$/ })).toBeTruthy()
    act(() => {
      useGameDataStore.setState({
        gameData: { ...data, races: data.races.filter((race) => race.source !== 'MPMM') },
      })
    })
    expect(source.textContent).toBe('All sources')
    act(() => {
      useGameDataStore.setState({ gameData: data })
    })
    expect(source.textContent).toBe('All sources')
    expect(screen.getByRole('heading', { name: 'Zebra' })).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter).toBe(character)
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
  })

  test.each([
    'parent',
    'child',
  ])('displays the exact saved selection when its %s printing is filtered out', async (filtered) => {
    const savedChild = {
      name: 'Saved child',
      source: 'CHILD',
      ability: [{ con: 1 }],
      entries: ['Saved child details'],
    } as Race5e
    const parent = makeRaceFixture({
      name: 'Choice Lineage',
      source: 'TEST',
      ability: [{ choose: { count: 1, amount: 2, from: ['str', 'dex'] } }],
      subraces: [savedChild, { ...savedChild, source: 'TEST', entries: ['Competing details'] }],
    })
    const character = buildInitialCharacter(
      {
        initial: {
          name: 'Filtered selection',
          originSystem: '2014',
          allowedSources: filtered === 'parent' ? ['OTHER'] : ['TEST'],
        },
        race: parent,
        subrace: savedChild,
        raceAsiChoices: [['strength']],
      },
      new Map(),
      () => [],
    )
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
      isActiveCharacterDirty: false,
    })
    const data = makeGameDataFixture({ races: [parent] })
    data.lookups = buildGameDataLookups(data)
    useGameDataStore.setState({ gameData: data })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    expect.soft(screen.queryByRole('heading', { name: 'Choice Lineage' })).not.toBeNull()
    expect.soft(screen.queryByText('Saved child details')).not.toBeNull()
    expect.soft(screen.queryByText('Competing details')).toBeNull()
    expect.soft(screen.queryByText('Select a race to view details')).toBeNull()
    expect(useCharacterStore.getState().activeCharacter).toBe(character)
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    if (filtered === 'parent') {
      expect(screen.queryByRole('combobox', { name: 'Subrace' })).toBeNull()
    } else {
      const user = userEvent.setup()
      const selector = screen.getByRole('combobox', { name: 'Subrace' })
      expect(selector.textContent).toBe('Saved child · CHILD')
      await user.click(selector)
      expect(screen.getAllByRole('option')).toHaveLength(1)
      await user.click(screen.getByRole('option', { name: 'Saved child · TEST' }))
      const changed = characterPersistenceSchema.parse(
        JSON.parse(JSON.stringify(useCharacterStore.getState().activeCharacter)),
      )
      expect(changed.subraceSource).toBe('TEST')
      expect(screen.getByText('Competing details')).toBeTruthy()
      expect(screen.queryByText('Saved child details')).toBeNull()
    }
  })

  test('child selection distinguishes complete name/source pairs with the same joined text', async () => {
    const children = [
      { name: 'A|B', source: 'C', ability: [{ con: 1 }] },
      { name: 'A', source: 'B|C', ability: [{ wis: 1 }] },
    ] as Race5e[]
    const parent = makeRaceFixture({ name: 'Parent', source: 'TEST', subraces: children })
    const character = characterPersistenceSchema.parse(
      buildInitialCharacter(
        {
          initial: {
            name: 'Literal choice',
            originSystem: '2014',
            allowedSources: ['TEST', 'C', 'B|C'],
          },
          race: parent,
          subrace: children[0],
        },
        new Map(),
        () => [],
      ),
    )
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    const data = makeGameDataFixture({ races: [parent] })
    data.lookups = buildGameDataLookups(data)
    useGameDataStore.setState({ gameData: data })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('combobox', { name: 'Subrace' }))
    await user.click(screen.getByRole('option', { name: 'A' }))
    const changed = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify(useCharacterStore.getState().activeCharacter)),
    )
    expect(changed.subrace).toBe('A')
    expect(changed.subraceSource).toBe('B|C')
    expect(changed.provenance!.abilityBonuses).toContainEqual(
      expect.objectContaining({
        ability: 'wisdom',
        value: 1,
        sourceTag: expect.objectContaining({ sourceName: 'A', sourceRef: 'B|C' }),
      }),
    )
  })

  test.each([
    'parsed-name-trim',
    'loaded-name-case',
    'loaded-source-case',
  ])('resolves the complete normalized nested child after selection and reopen: %s', async (variant) => {
    const child = {
      name: variant === 'parsed-name-trim' ? ' Child|Exact ' : 'Child|Exact',
      source: 'CASE',
      ability: [{ con: 1 }],
      entries: ['Normalized child details'],
    }
    const parent = parseRaces({
      race: [
        {
          name: 'Parent',
          source: 'TEST',
          ability: [{ choose: { from: ['str', 'dex'], amount: 2 } }],
          subraces: [
            { name: 'Other', source: 'CASE', ability: [{ wis: 1 }], entries: ['Other details'] },
            child,
          ],
        },
      ],
    })[0] as Race5e
    const character = characterPersistenceSchema.parse(
      buildInitialCharacter(
        {
          initial: {
            name: 'Normalized selection',
            originSystem: '2014',
            allowedSources: ['TEST', 'CASE', 'case'],
          },
          race: parent,
          subrace: parent.subraces![variant === 'parsed-name-trim' ? 0 : 1],
          raceAsiChoices: [['strength']],
        },
        new Map(),
        () => [],
      ),
    )
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
      isActiveCharacterDirty: false,
    })
    const loaded = {
      ...parent,
      subraces: [
        parent.subraces![0],
        {
          ...parent.subraces![1],
          ...(variant === 'loaded-name-case' ? { name: child.name.toLowerCase() } : {}),
          ...(variant === 'loaded-source-case' ? { source: child.source.toLowerCase() } : {}),
        },
      ],
    }
    const data = makeGameDataFixture({ races: [loaded] })
    data.lookups = buildGameDataLookups(data)
    useGameDataStore.setState({ gameData: data })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    if (variant === 'parsed-name-trim') {
      const user = userEvent.setup()
      await user.click(screen.getByRole('combobox', { name: 'Subrace' }))
      await user.click(screen.getByRole('option', { name: 'Child|Exact' }))
    } else {
      expect(useCharacterStore.getState().activeCharacter).toBe(character)
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    }
    const reopened = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify(useCharacterStore.getState().activeCharacter)),
    )
    expect([reopened.subrace, reopened.subraceSource]).toEqual([child.name, child.source])
    expect.soft(screen.queryByText('Normalized child details')).not.toBeNull()
    expect.soft(screen.queryByText('Other details')).toBeNull()
    const context = createCharacterCalculationContext(reopened, data.lookups!)
    expect.soft(context.raceResolution.subraceData).toBe(loaded.subraces[1])
    expect(context.abilityScores.racialBonuses.constitution).toBe(1)
    cleanup()
    render(
      <MemoryRouter>
        <BuildAbilityScoresPage />
      </MemoryRouter>,
    )
    expect.soft(screen.queryByTestId('race-ability-choices')).not.toBeNull()
  })

  test('edits ability and size picks while Race Details keeps the source offers', async () => {
    const race = { ...useGameDataStore.getState().gameData!.races[0], size: ['S', 'M'] }
    const data = makeGameDataFixture({ races: [race] })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )

    expect(screen.getByText('Choose 1 ability from STR, DEX (+2)')).toBeTruthy()
    const choices = within(screen.getByRole('region', { name: 'Race Options' }))
    expect(choices.getByRole('heading', { name: 'Ability Score Improvement' })).toBeTruthy()
    expect(choices.queryByText('Complete')).toBeNull()
    const user = userEvent.setup()
    await user.click(
      choices.getByRole('combobox', { name: 'Racial ability bonus +2, group 1, choice 1' }),
    )
    await user.click(screen.getByRole('option', { name: 'DEX' }))
    expect(useCharacterStore.getState().activeCharacter?.raceAsiChoices).toEqual([['dexterity']])
    expect(screen.getByText('Choose 1 ability from STR, DEX (+2)')).toBeTruthy()
    expect(screen.queryByText('DEX +2')).toBeNull()
    expect(choices.getByText('Complete')).toBeTruthy()
    expect(screen.getByText('Small or Medium')).toBeTruthy()
    const size = choices.getByRole('combobox', { name: 'Racial size' })
    expect(size.textContent).toBe('Medium')
    await user.click(size)
    await user.click(screen.getByRole('option', { name: 'Small' }))
    expect(useCharacterStore.getState().activeCharacter?.raceSize).toBe('S')
    expect(screen.getByText('Small or Medium')).toBeTruthy()

    const speedValue = screen.getByText('30 ft.', { exact: true })
    const speedCell = speedValue.closest('div.flex.min-h-16')
    expect(speedCell?.textContent).toContain('Speed')
    expect(screen.queryByRole('button', { name: /(?:edit|manage) movement/i })).toBeNull()
  })

  test('a saved racial skill pool cannot offer new picks without its exact race rules', () => {
    const race = parseRaces({
      race: [
        {
          name: 'Shifter',
          source: 'MPMM',
          skillProficiencies: [{ choose: { from: ['acrobatics', 'athletics'], count: 1 } }],
        },
      ],
    })[0] as Race5e
    const character = buildInitialCharacter(
      { initial: { name: 'Saved Shifter', originSystem: '2014', allowedSources: ['MPMM'] }, race },
      new Map(),
      () => [],
    )
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
      isActiveCharacterDirty: false,
    })
    useGameDataStore.setState({ gameData: makeGameDataFixture({ races: [race] }) })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const choices = within(screen.getByRole('region', { name: 'Race Options' }))
    expect(choices.getByRole('combobox', { name: /Skill Proficiency.*Shifter/ })).toBeTruthy()
    expect(choices.getByRole('heading', { name: 'Skill Proficiency' })).toBeTruthy()
    expect(choices.queryByText('Shifter (MPMM) · 0 / 1 chosen')).toBeNull()
    act(() => {
      useGameDataStore.setState({ gameData: makeGameDataFixture({ races: [] }) })
    })
    expect(screen.queryByRole('region', { name: 'Race Options' })).toBeNull()
    expect(useCharacterStore.getState().activeCharacter).toBe(character)
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
  })

  test('shows racial speeds without the character’s movement adjustments', async () => {
    const race = makeRaceFixture({
      name: 'Aarakocra',
      source: 'TEST',
      speed: { walk: 25, fly: 50 },
    })
    const character = buildInitialCharacter(
      {
        initial: makeCharacterFixture({
          originSystem: '2014',
          allowedSources: ['TEST'],
          movementAdjustments: [
            {
              id: 'swim-bonus',
              label: 'Training',
              mode: 'swim',
              amount: 50,
              sourceType: 'manual',
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          movementOverrides: { fly: 70 },
        }),
        race,
      },
      new Map(),
      () => [],
    )
    const gameData = makeGameDataFixture({ races: [race] })
    useGameDataStore.setState({ gameData })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    const { rerender } = render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    expect(screen.getByText('25 ft., fly 50 ft.', { exact: true })).toBeTruthy()
    expect(screen.queryByText(/swim 50 ft|fly 70 ft/i)).toBeNull()

    rerender(
      <TooltipProvider>
        <MemoryRouter>
          <BuildOverviewPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    await userEvent.setup().click(await screen.findByRole('tab', { name: 'Resources' }))
    expect(screen.getByTestId('overview-movement-swim').textContent).toBe('Swim 50 ft.')
    expect(screen.getByTestId('overview-movement-fly').textContent).toBe('Fly 70 ft.')
  })

  test('keeps a completed racial bonus visible and editable', () => {
    const character = buildInitialCharacter(
      {
        initial: makeCharacterFixture({
          originSystem: '2014',
          allowedSources: ['TEST'],
          variantRules: { abilityScoreMethod: 'custom' },
        }),
        race: useGameDataStore.getState().gameData!.races[0],
        raceAsiChoices: [['strength']],
      },
      new Map(),
      () => [],
    )
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )

    expect(screen.getByText('Choose 1 ability from STR, DEX (+2)')).toBeTruthy()
    const choices = within(screen.getByRole('region', { name: 'Race Options' }))
    expect(choices.getByRole('combobox', { name: /Racial ability bonus/ }).textContent).toBe('STR')
  })

  test.each([
    { race: 'Fixed Lineage', source: 'TEST', unavailableAncestry: false },
    { race: 'Dragonborn', source: 'PHB', unavailableAncestry: true },
  ])('collapses Race Options for $race with no applicable choices', ({
    race,
    source,
    unavailableAncestry,
  }) => {
    const character = makeCharacterFixture({
      originSystem: '2014',
      race,
      raceSource: source,
      allowedSources: [source],
      raceAsiChoices: [],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    useGameDataStore.setState({
      gameData: makeGameDataFixture({
        races: [
          makeRaceFixture({
            name: race,
            source,
            ability: [{ str: 2 }],
            size: ['M'],
            speed: 30,
          }),
        ],
      }),
    })

    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )

    expect(screen.getByText('STR +2')).toBeTruthy()
    if (unavailableAncestry) {
      expect(
        screen.getByText(/No draconic ancestries are available/).closest('[hidden]'),
      ).toBeNull()
    }
    expect(screen.queryByRole('region', { name: 'Race Options' })).toBeNull()
  })

  test('keeps both offered distributions and the fixed child bonus when switching modes', async () => {
    const child = makeRaceFixture({ name: 'Child', source: 'TEST', ability: [{ con: 1 }] })
    const parent = makeRaceFixture({
      name: 'Flexible Parent',
      source: 'TEST',
      lineage: true,
      ability: undefined,
      subraces: [child],
    })
    const character = buildInitialCharacter(
      {
        initial: { name: 'Summary', originSystem: '2014', allowedSources: ['TEST'] },
        race: parent,
        subrace: child,
        raceAsiBlockIndex: 0,
        raceAsiChoices: [['strength'], ['dexterity']],
      },
      new Map(),
      () => [],
    )
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    useGameDataStore.setState({ gameData: makeGameDataFixture({ races: [parent] }) })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const offers =
      'CON +1 · Choose 1 ability (+2) · Choose 1 ability (+1) or CON +1 · Choose 3 abilities (+1 each)'
    const alternatives = () => screen.getByText('or', { exact: true }).parentElement!
    const distribution = within(screen.getByRole('group', { name: 'Racial bonus distribution' }))
    expect(alternatives().textContent).toBe(offers)
    expect(
      Array.from(alternatives().querySelectorAll('strong'), (bonus) => bonus.textContent),
    ).toEqual(['+1', '+2', '+1', '+1', '+1'])
    await userEvent.setup().click(distribution.getByRole('button', { name: '+1 / +1 / +1' }))
    expect(useCharacterStore.getState().activeCharacter?.raceAsiBlockIndex).toBe(1)
    expect(alternatives().textContent).toBe(offers)
  })

  test.each([
    'absent',
    'other-printing',
    'sibling',
  ] as const)('opening the race summary with %s child metadata preserves the selection and shows loaded offers', async (missing) => {
    const child = {
      ...makeRaceFixture({ name: 'Child', source: 'TEST', ability: [{ con: 1 }] }),
      _isVersion: true,
    } as Race5e
    const parent = makeRaceFixture({
      name: 'Parent',
      source: 'TEST',
      lineage: true,
      ability: undefined,
      subraces: [child],
    })
    const character = buildInitialCharacter(
      {
        initial: {
          name: 'Missing summary',
          originSystem: '2014',
          allowedSources: ['TEST', 'OTHER'],
        },
        race: parent,
        subrace: child,
      },
      new Map(),
      () => [],
    )
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
      isActiveCharacterDirty: false,
    })
    useGameDataStore.setState({
      gameData: makeGameDataFixture({
        races: [
          {
            ...parent,
            subraces:
              missing === 'absent'
                ? []
                : missing === 'other-printing'
                  ? [{ ...child, source: 'OTHER' }]
                  : [{ ...child, name: 'Sibling' }],
          },
        ],
      }),
    })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    expect.soft(useCharacterStore.getState().activeCharacter).toEqual(character)
    expect.soft(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    expect.soft(screen.queryByRole('combobox', { name: /Racial ability bonus/ })).toBeNull()
    expect(screen.queryByText('CON +1')).toBeNull()
    expect(screen.getByText('Saved subrace source TEST')).toBeTruthy()
    if (missing === 'absent') {
      expect(screen.queryByRole('combobox', { name: 'Subrace' })).toBeNull()
    } else {
      const user = userEvent.setup()
      const selector = screen.getByRole('combobox', { name: 'Subrace' })
      expect(selector.textContent).toBe(missing === 'sibling' ? 'Child' : 'Child · TEST')
      await user.click(selector)
      expect(screen.getAllByRole('option')).toHaveLength(1)
      expect(
        screen.getByRole('option', {
          name: missing === 'sibling' ? 'Sibling' : 'Child · OTHER',
        }),
      ).toBeTruthy()
      await user.keyboard('{Escape}')
      expect(useCharacterStore.getState().activeCharacter).toBe(character)
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
      const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(character)))
      expect([reopened.subrace, reopened.subraceSource]).toEqual(['Child', 'TEST'])
    }
    act(() => {
      useGameDataStore.setState({ gameData: makeGameDataFixture({ races: [parent] }) })
    })
    expect(useCharacterStore.getState().activeCharacter).toBe(character)
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    expect(screen.getByRole('combobox', { name: 'Subrace' }).textContent).toBe('Child')
    expect(screen.getByText('CON +1')).toBeTruthy()
  })

  test('does not offer race bonus editing when revised bonuses come from the background', () => {
    const character = makeCharacterFixture({
      originSystem: '2024',
      race: 'Revised Lineage',
      raceSource: 'TEST',
      allowedSources: ['TEST'],
      raceAsiChoices: [],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    useGameDataStore.setState({
      gameData: makeGameDataFixture({
        races: [
          makeRaceFixture({
            name: 'Revised Lineage',
            source: 'TEST',
            edition: 'one',
            ability: undefined,
            size: ['M'],
            speed: 30,
          }),
        ],
      }),
    })

    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildRacePage />
        </MemoryRouter>
      </TooltipProvider>,
    )

    expect(screen.getByText('Provided by background')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Race Options' })).toBeNull()
  })
})
