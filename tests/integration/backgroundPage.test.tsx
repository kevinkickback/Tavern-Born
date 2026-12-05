import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseBackgrounds } from '@/lib/5etools/parsers/basic'
import { prepareToolProficiencySources } from '@/lib/5etools/toolProficiencySource'
import { ensureOriginLanguageBaseline } from '@/lib/calculations/languageOrigin'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  resolveFeatChoiceCommand,
} from '@/lib/character/commands/featCommands'
import { emptyProvenance } from '@/lib/character/createCharacter'
import { addReadinessFocus, provenanceChoiceReadinessId } from '@/lib/navigation/readinessFocus'
import { addGrant, makeSourceTag } from '@/lib/provenance'
import { createIdbStorage } from '@/lib/storage/idb-storage'
import { BuildBackgroundPage } from '@/pages/build/background/BackgroundPage'
import { BuildChoicesPage } from '@/pages/build/choices/BuildChoicesPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Background5e, Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

vi.mock('@/components/modals/FeatOptionsModal', () => ({
  FeatOptionsModal: () => <div data-testid="feat-options-modal">Feat options</div>,
}))
vi.unmock('@/lib/storage/idb-storage')

const library = createIdbStorage<{ characters: Character[] }>()

Element.prototype.scrollIntoView = () => undefined
Element.prototype.hasPointerCapture = () => false
Element.prototype.setPointerCapture = () => undefined
Element.prototype.releasePointerCapture = () => undefined

describe('BackgroundPage', () => {
  const background: Background5e = {
    name: 'Fixture Background',
    source: 'TEST',
    edition: 'one',
    ability: [
      { choose: { weighted: { from: ['str', 'dex', 'con'], weights: [2, 1] } } },
      { choose: { weighted: { from: ['str', 'dex', 'con'], weights: [1, 1, 1] } } },
    ],
    feats: [{ 'Configurable Fixture Feat|TEST': true }],
    skillProficiencies: [{ arcana: true }],
    toolProficiencies: [{ tools: true }],
    fluffEntries: ['A 2024 background description from the source data.'],
  }
  const feat: Feat5e = {
    name: 'Configurable Fixture Feat',
    source: 'TEST',
    ability: [{ choose: { from: ['str', 'dex'], count: 1, amount: 1 } }],
  }

  beforeEach(() => {
    const character = makeCharacterFixture({
      originSystem: '2024',
      background: '',
      backgroundSource: undefined,
      allowedSources: ['TEST'],
      provenance: ensureOriginLanguageBaseline(emptyProvenance(), '2024'),
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    const baseGameData = makeGameDataFixture({
      backgrounds: [background],
      feats: [feat],
      languages: [{ name: 'Elvish', source: 'TEST', type: 'standard' }],
    })
    useGameDataStore.setState({
      gameData: { ...baseGameData, lookups: buildGameDataLookups(baseGameData) },
    })
  })

  afterEach(async () => {
    cleanup()
    vi.clearAllMocks()
    await library.removeItem('character-storage')
  })

  test('collects both replacement packages before applying a refreshed background', async () => {
    const blank = useCharacterStore.getState().activeCharacter!
    const before = {
      ...background,
      startingEquipment: [
        { a: [{ value: 100 }], b: [{ value: 200 }] },
        { a: [{ value: 300 }], b: [{ value: 400 }] },
        { a: [{ value: 500 }], b: [{ value: 600 }] },
      ],
    }
    const actor = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        blank,
        applyBackgroundSelectionCommand(
          blank,
          blank.provenance,
          before,
          ['b', 'b', 'b'],
          new Map(),
        ),
      ),
    )
    useCharacterStore.setState({ activeCharacter: actor, characters: [actor] })
    const next = {
      ...before,
      startingEquipment: before.startingEquipment.slice(0, 2).map(({ a }) => ({ a })),
    }
    const data = makeGameDataFixture({ backgrounds: [next], feats: [feat] })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildBackgroundPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const user = userEvent.setup()
    const choose = async (index: number, grants: string, whileOpen?: () => void) => {
      await user.click(
        screen.getByRole('combobox', { name: `Background starting equipment choice ${index}` }),
      )
      whileOpen?.()
      await user.click(screen.getByRole('option', { name: grants }))
    }
    await choose(1, '1 gp', () =>
      act(() => useCharacterStore.getState().updateCharacter(actor.id, { name: 'Renamed Draft' })),
    )
    expect(screen.getByRole('button', { name: /Change 1 gp/ })).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter?.backgroundEquipmentChoices).toEqual([
      'b',
      'b',
      'b',
    ])
    act(() => useCharacterStore.getState().updateCharacter(actor.id, { name: 'Renamed Stage' }))
    expect(screen.getByRole('button', { name: /Change 1 gp/ })).toBeTruthy()

    act(() => {
      const { gameData } = useGameDataStore.getState()
      useGameDataStore.setState({ gameData: { ...gameData! } })
    })
    expect(screen.queryByRole('button', { name: /Change 1 gp/ })).toBeNull()
    await choose(1, '1 gp')
    await choose(2, '3 gp')
    expect(useCharacterStore.getState().activeCharacter?.backgroundEquipmentChoices).toEqual([
      'a',
      'a',
    ])
    expect(useCharacterStore.getState().activeCharacter?.name).toBe('Renamed Stage')
    expect(useCharacterStore.getState().activeCharacter?.currency?.gp).toBe(actor.currency!.gp - 8)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('region', { name: 'Background Options' }),
      ),
    )
    await act(async () => useCharacterStore.getState().saveActiveCharacter())
    const stored = await library.getItem('character-storage')
    const events =
      characterPersistenceSchema.parse(stored?.state.characters[0]).history?.entries ?? []
    const packages = events.filter((entry) => entry.kind === 'starting-package')
    expect(packages.map(({ block, before, after }) => [block, before, after])).toEqual([
      [0, 'b', 'a'],
      [1, 'b', 'a'],
      [2, 'b', null],
    ])
    expect(packages[2].owner).toEqual({
      role: 'background',
      name: before.name,
      source: before.source,
    })
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'equipment-currency',
        operationId: packages[2].operationId,
        denomination: 'gp',
        before: actor.currency!.gp,
        after: actor.currency!.gp - 8,
      }),
    )
  })

  test('a selectable package becomes a tag and editing keeps the current grants until replacement', async () => {
    const revised = {
      ...background,
      startingEquipment: [
        {
          a: [{ special: 'bronze discus' }, { value: 500 }],
          b: [{ special: 'leather ball' }, { value: 1000 }],
        },
        { a: [{ special: 'lucky charm' }], b: [{ special: 'past trophy' }] },
      ],
    }
    const replacement = { ...revised, name: 'Replacement Background' }
    const data = makeGameDataFixture({ backgrounds: [revised, replacement], feats: [feat] })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildBackgroundPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Fixture Background' }))
    const options = within(screen.getByRole('region', { name: 'Background Options' }))
    const details = screen.getByRole('region', { name: 'Starting Equipment' })
    expect(within(details).getByText('bronze discus, 5 gp')).toBeTruthy()
    expect(within(details).getByText('leather ball, 10 gp')).toBeTruthy()
    const offers = details.textContent
    const choosePackage = () =>
      options.getByRole('combobox', { name: 'Background starting equipment choice 1' })
    await user.click(
      options.getByRole('combobox', { name: 'Background starting equipment choice 2' }),
    )
    await user.click(screen.getByRole('option', { name: 'past trophy' }))
    expect(options.getByRole('button', { name: /Change past trophy/ })).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter?.backgroundEquipmentChoices).toEqual([
      '',
      'b',
    ])
    expect(options.queryByText('5 gp')).toBeNull()
    await user.click(choosePackage())
    expect(screen.queryByRole('option', { name: /Package [AB]/ })).toBeNull()
    await user.click(screen.getByRole('option', { name: 'leather ball, 10 gp' }))
    const tag = options.getByRole('button', { name: /Change leather ball, 10 gp/ })
    expect(
      options.queryByRole('combobox', { name: /Background starting equipment choice/ }),
    ).toBeNull()
    expect(tag.textContent).toContain('10 gp')
    expect(details.textContent).toBe(offers)
    await waitFor(() => expect(document.activeElement).toBe(tag))
    const applied = useCharacterStore.getState().activeCharacter
    await user.keyboard('{Enter}')
    expect(useCharacterStore.getState().activeCharacter).toBe(applied)
    expect(document.activeElement).toBe(choosePackage())
    expect(choosePackage().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('listbox')).toBeNull()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('option', { name: 'bronze discus, 5 gp' })).toBeTruthy()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(document.activeElement).toBe(
        options.getByRole('button', { name: /Change leather ball/ }),
      ),
    )
    await user.keyboard('{Enter}')
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('option', { name: 'bronze discus, 5 gp' }))
    expect(options.getByRole('button', { name: /Change bronze discus, 5 gp/ })).toBeTruthy()
    expect(options.getByRole('button', { name: /Change past trophy/ })).toBeTruthy()
    expect(details.textContent).toBe(offers)
    expect(useCharacterStore.getState().activeCharacter?.currency?.gp).toBe(
      applied!.currency!.gp - 5,
    )

    await user.click(screen.getByRole('button', { name: replacement.name }))
    await act(async () => useCharacterStore.getState().saveActiveCharacter())
    const stored = await library.getItem('character-storage')
    const events = characterPersistenceSchema.parse(stored?.state.characters[0]).history?.entries
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'starting-package',
        owner: { role: 'background', name: revised.name, source: revised.source },
        block: 1,
        before: null,
        after: 'b',
      }),
    )
    expect(
      events?.filter(
        (entry) => entry.kind === 'starting-package' && entry.owner.name === replacement.name,
      ),
    ).toEqual([])
  })

  test('fixed equipment stays in Details and a confirmed classic item becomes a tag', async () => {
    const blank = makeCharacterFixture({
      originSystem: '2014',
      background: '',
      backgroundSource: undefined,
      allowedSources: ['PHB'],
    })
    useCharacterStore.setState({
      activeCharacter: blank,
      activeCharacterId: blank.id,
      characters: [blank],
    })
    const backgrounds = parseBackgrounds([
      {
        name: 'Fixed Gear',
        source: 'PHB',
        startingEquipment: [{ _: ['robe|phb', 'candle|phb', { value: 200 }] }],
      },
      {
        name: 'Acolyte',
        source: 'PHB',
        entries: [
          {
            type: 'list',
            items: [
              {
                type: 'item',
                name: 'Equipment:',
                entry:
                  'A {@item holy symbol|phb} (a gift to you when you entered the priesthood), and a {@item robe|phb}.',
              },
            ],
          },
        ],
        startingEquipment: [
          { _: ['holy symbol|phb', 'robe|phb', { value: 500 }] },
          { a: [{ special: 'Prayer book' }], b: [{ special: 'Prayer wheel' }] },
        ],
      },
    ]) as Background5e[]
    const data = makeGameDataFixture({
      backgrounds,
      items: [
        { name: 'Robe', source: 'PHB', type: 'G' },
        { name: 'Candle', source: 'PHB', type: 'G' },
        {
          name: 'Holy Symbol',
          source: 'PHB',
          type: 'SCF',
          items: ['amulet|phb', 'emblem|phb', 'reliquary|phb'],
        },
        { name: 'Amulet', source: 'PHB', type: 'SCF' },
        { name: 'Emblem', source: 'PHB', type: 'SCF' },
        { name: 'Reliquary', source: 'PHB', type: 'SCF' },
      ],
    })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildBackgroundPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Fixed Gear' }))
    expect(screen.queryByRole('region', { name: 'Background Options' })).toBeNull()
    expect(screen.getByText('Robe')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Acolyte' }))
    const options = within(screen.getByRole('region', { name: 'Background Options' }))
    expect(options.queryByText('Robe')).toBeNull()
    const equipmentDetails = screen.getByRole('region', { name: 'Starting Equipment' })
    const offers = equipmentDetails.textContent
    expect(within(equipmentDetails).getByText('Prayer book')).toBeTruthy()
    expect(within(equipmentDetails).getByText('Prayer wheel')).toBeTruthy()
    const chooser = /Choose holy symbol, starting equipment choice 1/i
    await user.click(options.getByRole('combobox', { name: chooser }))
    expect(screen.getAllByRole('option').map((entry) => entry.textContent)).toEqual([
      'Amulet',
      'Emblem',
      'Reliquary',
    ])
    await user.click(screen.getByRole('option', { name: 'Emblem' }))
    const tag = await options.findByRole('button', { name: 'Change Emblem for holy symbol' })
    expect(options.queryByRole('combobox', { name: chooser })).toBeNull()
    expect(
      options.getByRole('combobox', { name: 'Background starting equipment choice 2' }),
    ).toBeTruthy()
    const withEmblem = useCharacterStore.getState().activeCharacter!
    expect(withEmblem.backgroundEquipmentChoices).toEqual(['', ''])
    expect(withEmblem.equipment.map(({ name }) => name)).toContain('Prayer book')
    expect(
      characterPersistenceSchema.parse(JSON.parse(JSON.stringify(withEmblem)))
        .backgroundEquipmentChoices,
    ).toEqual(['', ''])
    expect(
      characterPersistenceSchema.safeParse({
        ...withEmblem,
        backgroundEquipmentChoices: ['', 'b'],
      }).success,
    ).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(tag))
    await user.keyboard('{Enter}')
    const reopenedChooser = options.getByRole('combobox', { name: chooser })
    expect(reopenedChooser.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(reopenedChooser)
    expect(screen.queryByRole('listbox')).toBeNull()
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(
      options.getByRole('button', { name: 'Change Emblem for holy symbol' }),
    )
    await user.keyboard('{Enter}')
    const activeChooser = options.getByRole('combobox', { name: chooser })
    await user.tab()
    expect(document.activeElement).not.toBe(activeChooser)
    expect(useCharacterStore.getState().activeCharacter).toBe(withEmblem)
    await user.click(activeChooser)
    await user.click(screen.getByRole('option', { name: 'Reliquary' }))
    expect(
      await options.findByRole('button', { name: 'Change Reliquary for holy symbol' }),
    ).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter?.equipment.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['Robe', 'Reliquary']),
    )
    expect(
      useCharacterStore.getState().activeCharacter?.equipment.some(({ name }) => name === 'Emblem'),
    ).toBe(false)
    await user.click(
      options.getByRole('combobox', { name: 'Background starting equipment choice 2' }),
    )
    await user.click(screen.getByRole('option', { name: 'Prayer wheel' }))
    expect(options.getByRole('button', { name: /Change Prayer wheel/i })).toBeTruthy()
    expect(equipmentDetails.textContent).toBe(offers)

    await act(async () => useCharacterStore.getState().saveActiveCharacter())
    const stored = await library.getItem('character-storage')
    const events =
      characterPersistenceSchema.parse(stored?.state.characters[0]).history?.entries ?? []
    const oldGear = events.find(
      (entry) => entry.kind === 'equipment-item' && entry.item.name === 'Candle',
    )
    const removedGear = events.find(
      (entry) =>
        entry.kind === 'equipment-item' && entry.item.name === 'Candle' && entry.after === null,
    )
    expect(oldGear).toMatchObject({
      owner: { role: 'background', name: 'Fixed Gear', source: 'PHB' },
      before: null,
      after: { quantity: 1 },
    })
    expect(removedGear).toMatchObject({
      owner: { role: 'background', name: 'Acolyte', source: 'PHB' },
      before: { quantity: 1 },
    })
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'equipment-currency',
        operationId: removedGear?.operationId,
        denomination: 'gp',
        before: (blank.currency?.gp ?? 0) + 2,
        after: (blank.currency?.gp ?? 0) + 5,
      }),
    )
  })

  test('shows a fixed feat as a rule and keeps its configuration off the Background page', async () => {
    const blank = useCharacterStore.getState().activeCharacter!
    const actor = {
      ...blank,
      proficiencies: { ...blank.proficiencies, tools: ['lute'] },
      provenance: addGrant(
        blank.provenance,
        'tools',
        'lute',
        makeSourceTag('manual', 'User Choice', 'fixed'),
      ),
    }
    useCharacterStore.setState({ activeCharacter: actor, characters: [actor] })
    const instruments = [
      { name: 'Flute', type: 'INS', source: 'TEST', rarity: 'none' },
      { name: 'Lute', type: 'INS', source: 'TEST', rarity: 'none' },
    ]
    const data = makeGameDataFixture({
      backgrounds: [{ ...background, toolProficiencies: [{ anyMusicalInstrument: true }] }],
      feats: [feat],
      items: prepareToolProficiencySources(instruments, instruments),
    })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    const user = userEvent.setup()
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildBackgroundPage />
        </MemoryRouter>
      </TooltipProvider>,
    )

    await user.click(screen.getByRole('button', { name: /Fixture Background$/ }))

    const options = within(screen.getByRole('region', { name: 'Background Options' }))
    const rulesSummary = screen.getByText(/Choose 3 abilities from STR, DEX, CON/)
    const abilityOffers = rulesSummary.textContent
    expect(options.queryByText(rulesSummary.textContent!)).toBeNull()
    expect(options.getByRole('heading', { name: 'Ability Score Improvement' })).toBeTruthy()
    expect(options.queryByRole('combobox', { name: /Language Proficiency/ })).toBeNull()
    const distribution = options.getByRole('group', { name: 'Background bonus distribution' })
    await user.click(options.getByRole('combobox', { name: 'Background ability bonus +2' }))
    await user.click(screen.getByRole('option', { name: 'STR' }))
    expect(options.queryByText('Complete')).toBeNull()
    await user.click(options.getByRole('combobox', { name: 'Background ability bonus +1' }))
    await user.click(screen.getByRole('option', { name: 'DEX' }))
    expect(options.getByText('Complete')).toBeTruthy()
    expect(screen.getByText(/Choose 3 abilities from STR, DEX, CON/).textContent).toBe(
      abilityOffers,
    )
    expect(screen.queryByText('STR +2 · DEX +1')).toBeNull()

    await user.click(within(distribution).getByRole('button', { name: '+1 / +1 / +1' }))
    expect(useCharacterStore.getState().activeCharacter?.backgroundAsiChoices).toEqual([
      'strength',
      'dexterity',
      'constitution',
    ])
    expect(screen.getByText(/Choose 3 abilities from STR, DEX, CON/).textContent).toBe(
      abilityOffers,
    )
    expect(options.queryByRole('combobox', { name: /Background ability bonus/ })).toBeNull()
    expect(screen.queryByTestId('feat-options-modal')).toBeNull()
    expect(screen.queryByText('Current Bonuses')).toBeNull()
    expect(screen.queryByText('Provided by background')).toBeNull()
    expect(options.queryByRole('button', { name: 'Configure feat' })).toBeNull()
    expect(options.queryByRole('link', { name: 'Configure feat' })).toBeNull()
    expect(screen.getByText('Configurable Fixture Feat')).toBeTruthy()
    expect(screen.getByText('A 2024 background description from the source data.')).toBeTruthy()
    const tools = within(screen.getByRole('region', { name: 'Tool Proficiency' }))
    expect(tools.getByText('Choose 1 musical instrument').getAttribute('data-slot')).toBe('badge')
    expect(tools.queryByText('Lute')).toBeNull()
    expect(tools.queryByText('Flute')).toBeNull()
    const toolPicker = options.getByRole('combobox', {
      name: /Tool Proficiency.*Fixture Background/,
    })
    expect(toolPicker.textContent).toBe('Choose tool')
    await user.click(toolPicker)
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Flute'])
    await user.click(screen.getByRole('option', { name: 'Flute' }))
    expect(options.getByRole('button', { name: /Remove Flute/ })).toBeTruthy()
    expect(tools.getByText('Choose 1 musical instrument')).toBeTruthy()
    expect(tools.queryByText('Flute')).toBeNull()
  })

  test('filters the sorted 2014 catalog without changing the selected background or its language choices', async () => {
    const before = makeCharacterFixture({
      originSystem: '2014',
      background: '',
      backgroundSource: undefined,
      allowedSources: ['TEST', 'OTHER', 'BOOK'],
    })
    useCharacterStore.setState({
      activeCharacter: before,
      activeCharacterId: before.id,
      characters: [before],
    })
    const data = makeGameDataFixture({
      backgrounds: parseBackgrounds([
        { name: 'West Scholar', source: 'OTHER' },
        {
          name: 'Ancient Scholar',
          source: 'TEST',
          languageProficiencies: [{ anyStandard: 2 }],
        },
      ]) as Background5e[],
      languages: [
        { name: 'Dwarvish', source: 'TEST', type: 'standard' },
        { name: 'Elvish', source: 'TEST', type: 'standard' },
      ],
      sources: [
        { abbreviation: 'BOOK', name: 'Items Only', group: 'official' },
        { abbreviation: 'TEST', name: 'First Book', group: 'official' },
        { abbreviation: 'OTHER', name: 'Second Book', group: 'official' },
      ],
    })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildBackgroundPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const user = userEvent.setup()
    const rows = screen.getAllByRole('button', { name: /Scholar$/ })
    expect(within(rows[0]).getByText('Ancient Scholar')).toBeTruthy()
    const source = screen.getByRole('combobox', { name: 'Background source' })
    await user.click(source)
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'All sources',
      'First Book (TEST)',
      'Second Book (OTHER)',
    ])
    await user.click(screen.getByRole('option', { name: 'All sources' }))
    await user.click(rows[0])
    const options = within(screen.getByRole('region', { name: 'Background Options' }))
    const languages = within(screen.getByRole('region', { name: 'Languages' }))
    expect(languages.getByText('2 Standard')).toBeTruthy()
    expect(languages.queryByText('Dwarvish')).toBeNull()
    expect(languages.queryByText('Elvish')).toBeNull()
    const languagePicker = options.getByRole('combobox', {
      name: /Language Proficiency.*Ancient Scholar/,
    })
    expect(languagePicker.textContent).toBe('Choose language')
    await user.click(languagePicker)
    await user.click(screen.getByRole('option', { name: 'Elvish' }))
    expect(languages.getByText('2 Standard')).toBeTruthy()
    expect(languages.queryByText('Elvish')).toBeNull()
    const withLanguage = useCharacterStore.getState().activeCharacter
    expect(withLanguage?.proficiencies.languages).toContain('Elvish')
    await user.click(source)
    await user.click(screen.getByRole('option', { name: 'Second Book (OTHER)' }))
    expect(screen.queryByRole('button', { name: 'Ancient Scholar' })).toBeNull()
    expect(options.getByRole('button', { name: /Remove Elvish/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Ancient Scholar' })).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter).toBe(withLanguage)
  })

  test('shows all Investigator offers unchanged while Options filters owned skills and tracks picks', async () => {
    const blank = makeCharacterFixture({
      originSystem: '2014',
      background: '',
      backgroundSource: undefined,
      allowedSources: ['VRGR'],
    })
    const character = {
      ...blank,
      proficiencies: { ...blank.proficiencies, skills: ['insight'] },
      provenance: addGrant(
        blank.provenance,
        'skills',
        'insight',
        makeSourceTag('manual', 'User Choice', 'fixed'),
      ),
    }
    useCharacterStore.setState({
      activeCharacter: character,
      activeCharacterId: character.id,
      characters: [character],
    })
    const data = makeGameDataFixture({
      backgrounds: parseBackgrounds([
        {
          name: 'Investigator',
          source: 'VRGR',
          skillProficiencies: [
            { choose: { from: ['insight', 'investigation', 'perception'], count: 2 } },
          ],
          toolProficiencies: [{ 'disguise kit': true, "thieves' tools": true }],
        },
      ]) as Background5e[],
    })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildBackgroundPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Investigator' }))
    const skillRules = screen.getByRole('region', { name: 'Skill Proficiencies' })
    const offers = skillRules.textContent
    const details = within(skillRules)
    const options = within(screen.getByRole('region', { name: 'Background Options' }))
    expect(details.getByText('Choose 2')).toBeTruthy()
    expect(details.getByText('Insight')).toBeTruthy()
    expect(details.getByText('Investigation')).toBeTruthy()
    expect(details.getByText('Perception')).toBeTruthy()

    const skillPicker = options.getByRole('combobox', { name: /Skill Proficiency.*Investigator/ })
    expect(skillPicker.textContent).toBe('Choose skills')
    await user.click(skillPicker)
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Investigation',
      'Perception',
    ])
    await user.click(screen.getByRole('option', { name: 'Investigation' }))
    expect(skillRules.textContent).toBe(offers)

    await user.click(options.getByRole('combobox', { name: /Skill Proficiency.*Investigator/ }))
    await user.click(screen.getByRole('option', { name: 'Perception' }))
    expect(options.getByRole('button', { name: /Remove Perception/ })).toBeTruthy()
    expect(skillRules.textContent).toBe(offers)
    await user.click(options.getByRole('button', { name: /Remove Investigation/ }))
    expect(options.queryByRole('button', { name: /Remove Investigation/ })).toBeNull()
    expect(skillRules.textContent).toBe(offers)
  })

  test('reports a missing fixed feat instead of configuring a different source', async () => {
    const character = useCharacterStore.getState().activeCharacter!
    useCharacterStore.setState({
      activeCharacter: { ...character, allowedSources: ['TEST', 'OTHER'] },
    })
    const data = makeGameDataFixture({
      backgrounds: [background],
      feats: [{ ...feat, source: 'OTHER' }],
    })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildBackgroundPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: /Fixture Background$/ }))
    expect(screen.getByText('Feat data unavailable (TEST).')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Configure feat' })).toBeNull()
    expect(
      useCharacterStore.getState().activeCharacter?.provenance?.feats[
        'configurable fixture feat'
      ]?.[0].sourceRef,
    ).toBe('TEST')
  })

  test('Build preserves a retained origin feat on unchanged confirmation and clears only on explicit removal', async () => {
    const blank = useCharacterStore.getState().activeCharacter!
    const choiceBackground = {
      ...background,
      feats: [{ anyFromCategory: { category: ['O'], count: 1 } }],
    }
    const actor = applyCharacterCommandResult(
      blank,
      applyBackgroundSelectionCommand(blank, blank.provenance, choiceBackground, [], new Map()),
    )
    const choice = actor.provenance.choices.find(({ domain }) => domain === 'feats')!
    const chosen = applyCharacterCommandResult(
      actor,
      resolveFeatChoiceCommand(actor, actor.provenance, choice.id, feat),
    )
    const saved = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        chosen,
        commitFeatOptionsCommand(
          chosen,
          chosen.provenance,
          {
            ...feat,
            provenanceChoiceId: choice.id,
          },
          { abilityScore: 'str' },
        ),
      ),
    )
    useCharacterStore.setState({ activeCharacter: saved, characters: [saved] })
    const data = makeGameDataFixture({ backgrounds: [choiceBackground], feats: [] })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildChoicesPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Feat Selection.*required$/ }))
    const action = await screen.findByRole('button', { name: /^Change Feat Selection/ })
    expect(action.closest('li')?.textContent).toContain('Source unavailable')
    await user.click(action)
    await user.click(await screen.findByRole('button', { name: 'Change feat' }))
    const picker = within(await screen.findByRole('dialog', { name: 'Select Feats' }))
    await user.click(picker.getByRole('button', { name: 'Confirm' }))
    expect(useCharacterStore.getState().activeCharacter).toEqual(saved)
    await user.click(
      await screen.findByRole('button', {
        name: /Remove Configurable Fixture Feat from Origin Feat/,
      }),
    )
    expect(useCharacterStore.getState().activeCharacter).toEqual(saved)
    await user.click(screen.getByRole('button', { name: /^Done$/ }))
    const after = useCharacterStore.getState().activeCharacter!
    const hasChoiceAbilityBonus = (actor: typeof after) =>
      actor.provenance.abilityBonuses.some(
        ({ sourceTag }) => sourceTag.grantVariant === `choice:${choice.id}`,
      )
    expect(after.provenance.choices.find(({ id }) => id === choice.id)?.selected).toEqual([])
    expect(hasChoiceAbilityBonus(saved)).toBe(true)
    expect(hasChoiceAbilityBonus(after)).toBe(false)
  })

  test('an origin feat readiness link scrolls to its option, including when its feat rules disappear', async () => {
    const blank = useCharacterStore.getState().activeCharacter!
    const choiceBackground = {
      ...background,
      feats: [{ anyFromCategory: { category: ['O'], count: 1 } }],
    }
    const actor = applyCharacterCommandResult(
      blank,
      applyBackgroundSelectionCommand(blank, blank.provenance, choiceBackground, [], new Map()),
    )
    const choice = actor.provenance.choices.find(({ domain }) => domain === 'feats')!
    useCharacterStore.setState({ activeCharacter: actor, characters: [actor] })
    const install = (feats: Feat5e[]) => {
      const data = makeGameDataFixture({ backgrounds: [choiceBackground], feats })
      useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    }
    install([{ ...feat, category: 'O' }])
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    const viewportHeight = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(480)
    try {
      render(
        <TooltipProvider>
          <MemoryRouter
            initialEntries={[
              addReadinessFocus('/build/background', provenanceChoiceReadinessId(choice.id)),
            ]}
          >
            <BuildBackgroundPage />
          </MemoryRouter>
        </TooltipProvider>,
      )
      const pick = screen.getByRole('button', { name: 'Choose feat' })
      await waitFor(() => expect(scroll.mock.contexts).toContain(pick.closest('section')))

      act(() => install([]))
      const warning = screen.getByText('Restore the required sources to see eligible feats.')
      expect(screen.queryByRole('button', { name: 'Choose feat' })).toBeNull()
      await waitFor(() => expect(scroll.mock.contexts).toContain(warning.closest('section')))
      expect(useCharacterStore.getState().activeCharacter).toBe(actor)

      act(() => install([{ ...feat, category: 'O' }]))
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Choose feat' }))
      const picker = within(screen.getByRole('dialog', { name: 'Select Feats' }))
      await user.click(await picker.findByRole('button', { name: /Configurable Fixture Feat/ }))
      await user.click(picker.getByRole('button', { name: 'Confirm' }))
      const tag = await screen.findByRole('button', {
        name: 'Remove Configurable Fixture Feat from Origin Feat',
      })
      expect(screen.queryByTestId('feat-options-modal')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Choose feat' })).toBeNull()
      await user.click(tag)
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Choose feat' }))
      expect(
        useCharacterStore
          .getState()
          .activeCharacter?.provenance.choices.find(({ id }) => id === choice.id)?.selected,
      ).toEqual([])
    } finally {
      scroll.mockRestore()
      viewportHeight.mockRestore()
    }
  })

  test('explains an unqualified fixed grant even when its unique feat printing is loaded', async () => {
    const data = makeGameDataFixture({
      backgrounds: [{ ...background, feats: [{ 'Configurable Fixture Feat': true }] }],
      feats: [feat],
    })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildBackgroundPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: /Fixture Background$/ }))
    expect(
      screen.getByText(
        'The granted feat does not identify its source. Reload its granting content before configuring it.',
      ),
    ).toBeTruthy()
    expect(screen.queryByText(/Feat data unavailable/)).toBeNull()
    expect(screen.queryByRole('link', { name: 'Configure feat' })).toBeNull()
    expect(
      useCharacterStore.getState().activeCharacter?.provenance?.feats[
        'configurable fixture feat'
      ]?.[0],
    ).toMatchObject({ sourceRef: 'TEST', grantSource: '' })
  })

  test('shows the exact fixed feat rules when its source is filtered out', async () => {
    const data = makeGameDataFixture({
      backgrounds: [{ ...background, feats: [{ 'Configurable Fixture Feat|OTHER': true }] }],
      feats: [{ ...feat, source: 'OTHER' }],
    })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildBackgroundPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: /Fixture Background$/ }))
    expect(screen.getByText('Configurable Fixture Feat')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Configure feat' })).toBeNull()
    expect(screen.queryByText(/Feat data unavailable/)).toBeNull()
  })
})
