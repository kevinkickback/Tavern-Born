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
import { emptyProvenance } from '@/lib/character/createCharacter'
import { addReadinessFocus, provenanceChoiceReadinessId } from '@/lib/navigation/readinessFocus'
import { addGrant, makeSourceTag } from '@/lib/provenance'
import { BuildBackgroundPage } from '@/pages/build/background/BackgroundPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Background5e, Feat5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

vi.mock('@/components/modals/FeatOptionsModal', () => ({
  FeatOptionsModal: () => <div data-testid="feat-options-modal">Feat options</div>,
}))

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

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  test('collects both replacement packages before applying a refreshed background', async () => {
    const blank = useCharacterStore.getState().activeCharacter!
    const before = {
      ...background,
      startingEquipment: [
        { a: [{ value: 100 }], b: [{ value: 200 }] },
        { a: [{ value: 300 }], b: [{ value: 400 }] },
      ],
    }
    const actor = applyCharacterCommandResult(
      blank,
      applyBackgroundSelectionCommand(blank, blank.provenance, before, ['b', 'b'], new Map()),
    )
    useCharacterStore.setState({ activeCharacter: actor, characters: [actor] })
    const next = {
      ...before,
      startingEquipment: before.startingEquipment.map(({ a }) => ({ a })),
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
    const choose = async (index: number, grants: string) => {
      await user.click(
        screen.getByRole('combobox', { name: `Background starting equipment choice ${index}` }),
      )
      await user.click(screen.getByRole('option', { name: grants }))
    }
    await choose(1, '1 gp')
    expect(screen.getByRole('button', { name: /Change 1 gp/ })).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter?.backgroundEquipmentChoices).toEqual([
      'b',
      'b',
    ])
    await choose(2, '3 gp')
    expect(useCharacterStore.getState().activeCharacter?.backgroundEquipmentChoices).toEqual([
      'a',
      'a',
    ])
    expect(useCharacterStore.getState().activeCharacter?.currency?.gp).toBe(actor.currency!.gp - 2)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('region', { name: 'Background Options' }),
      ),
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
    const data = makeGameDataFixture({ backgrounds: [revised], feats: [feat] })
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
    expect(screen.getByText('5 gp')).toBeTruthy()
    await user.click(choosePackage())
    expect(screen.queryByRole('option', { name: /Package [AB]/ })).toBeNull()
    await user.click(screen.getByRole('option', { name: 'leather ball, 10 gp' }))
    const tag = options.getByRole('button', { name: /Change leather ball, 10 gp/ })
    expect(
      options.queryByRole('combobox', { name: /Background starting equipment choice/ }),
    ).toBeNull()
    expect(tag.textContent).toContain('10 gp')
    expect(screen.getByText('10 gp')).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(tag))
    const applied = useCharacterStore.getState().activeCharacter
    await user.keyboard('{Enter}')
    expect(useCharacterStore.getState().activeCharacter).toBe(applied)
    expect(screen.getByRole('option', { name: 'bronze discus, 5 gp' })).toBeTruthy()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(document.activeElement).toBe(
        options.getByRole('button', { name: /Change leather ball/ }),
      ),
    )
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('option', { name: 'bronze discus, 5 gp' }))
    expect(options.getByRole('button', { name: /Change bronze discus, 5 gp/ })).toBeTruthy()
    expect(options.getByRole('button', { name: /Change past trophy/ })).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter?.currency?.gp).toBe(
      applied!.currency!.gp - 5,
    )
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
      { name: 'Fixed Gear', source: 'PHB', startingEquipment: [{ _: ['robe|phb'] }] },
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
          { _: ['holy symbol|phb', 'robe|phb'] },
          { a: [{ special: 'Prayer book' }], b: [{ special: 'Prayer wheel' }] },
        ],
      },
    ]) as Background5e[]
    const data = makeGameDataFixture({
      backgrounds,
      items: [
        { name: 'Robe', source: 'PHB', type: 'G' },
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
    const options = within(screen.getByRole('region', { name: 'Background Options' }))
    await user.click(screen.getByRole('button', { name: 'Fixed Gear' }))
    expect(options.getByText('This background has no options to configure.')).toBeTruthy()
    expect(screen.getByText('Robe')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Acolyte' }))
    expect(options.queryByText('Robe')).toBeNull()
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
  })

  test('selects a 2024 background without forcing fixed-feat configuration', async () => {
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
    await waitFor(() => expect(screen.getByText('Not configured')).toBeTruthy())
    const rulesSummary = screen.getByText(/Choose 3 abilities from STR, DEX, CON/)
    expect(options.queryByText(rulesSummary.textContent!)).toBeNull()
    expect(options.getByRole('heading', { name: 'Ability Score Improvement' })).toBeTruthy()
    expect(options.queryByRole('combobox', { name: /Languages/ })).toBeNull()
    const distribution = options.getByRole('group', { name: 'Background bonus distribution' })
    await user.click(options.getByRole('combobox', { name: 'Background ability bonus +2' }))
    await user.click(screen.getByRole('option', { name: 'STR' }))
    expect(options.queryByText('Complete')).toBeNull()
    await user.click(options.getByRole('combobox', { name: 'Background ability bonus +1' }))
    await user.click(screen.getByRole('option', { name: 'DEX' }))
    expect(options.getByText('Complete')).toBeTruthy()
    expect(screen.getByText('STR +2 · DEX +1')).toBeTruthy()

    await user.click(within(distribution).getByRole('button', { name: '+1 / +1 / +1' }))
    expect(useCharacterStore.getState().activeCharacter?.backgroundAsiChoices).toEqual([
      'strength',
      'dexterity',
      'constitution',
    ])
    expect(screen.getByText('STR +1 · DEX +1 · CON +1')).toBeTruthy()
    expect(options.queryByRole('combobox', { name: /Background ability bonus/ })).toBeNull()
    expect(screen.queryByTestId('feat-options-modal')).toBeNull()
    expect(screen.queryByText('Current Bonuses')).toBeNull()
    expect(screen.queryByText('Provided by background')).toBeNull()
    const configureLink = options.getByRole('link', { name: 'Configure feat' })
    expect(configureLink.getAttribute('href')).toBe(
      '/feats?view=character&feat=Configurable+Fixture+Feat&source=TEST&focus=feat',
    )
    expect(options.getByRole('heading', { name: 'Origin Feat' })).toBeTruthy()
    expect(screen.getByText('A 2024 background description from the source data.')).toBeTruthy()
    const tools = within(screen.getByRole('region', { name: 'Tool Proficiency' }))
    expect(tools.getByText('Choose 1 musical instrument')).toBeTruthy()
    expect(tools.getByText('Lute · Already proficient')).toBeTruthy()
    await user.click(options.getByRole('combobox', { name: /Tools.*Fixture Background/ }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Flute'])
    await user.click(screen.getByRole('option', { name: 'Flute' }))
    expect(tools.getByText('Flute · Selected')).toBeTruthy()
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
    await user.click(options.getByRole('combobox', { name: /Languages.*Ancient Scholar/ }))
    await user.click(screen.getByRole('option', { name: 'Elvish' }))
    expect(languages.getByText('1 Standard')).toBeTruthy()
    expect(languages.getByText('Elvish')).toBeTruthy()
    const withLanguage = useCharacterStore.getState().activeCharacter
    expect(withLanguage?.proficiencies.languages).toContain('Elvish')
    await user.click(source)
    await user.click(screen.getByRole('option', { name: 'Second Book (OTHER)' }))
    expect(screen.queryByRole('button', { name: 'Ancient Scholar' })).toBeNull()
    expect(options.getByRole('button', { name: /Remove Elvish/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Ancient Scholar' })).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter).toBe(withLanguage)
  })

  test('shows the full Investigator pool and updates the exact Background picks without offering an owned skill', async () => {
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
    const details = within(screen.getByRole('region', { name: 'Skill Proficiencies' }))
    const options = within(screen.getByRole('region', { name: 'Background Options' }))
    expect(details.getByText('Choose 2')).toBeTruthy()
    expect(details.getByText('Insight · Already proficient')).toBeTruthy()
    expect(details.getByText('Investigation')).toBeTruthy()
    expect(details.getByText('Perception')).toBeTruthy()

    await user.click(options.getByRole('combobox', { name: /Skills.*Investigator/ }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Investigation',
      'Perception',
    ])
    await user.click(screen.getByRole('option', { name: 'Investigation' }))
    expect(details.getByText('Investigation · Selected')).toBeTruthy()

    await user.click(options.getByRole('combobox', { name: /Skills.*Investigator/ }))
    await user.click(screen.getByRole('option', { name: 'Perception' }))
    expect(details.getByText('Perception · Selected')).toBeTruthy()
    await user.click(options.getByRole('button', { name: /Remove Investigation/ }))
    expect(details.getByText('Investigation')).toBeTruthy()
    expect(details.queryByText('Investigation · Selected')).toBeNull()
    expect(details.getByText('Perception · Selected')).toBeTruthy()
    expect(details.getByText('Insight · Already proficient')).toBeTruthy()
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
    } finally {
      scroll.mockRestore()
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

  test('retains exact fixed feat configuration when its source is filtered out', async () => {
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
    expect(screen.getByRole('link', { name: 'Configure feat' }).getAttribute('href')).toBe(
      '/feats?view=character&feat=Configurable+Fixture+Feat&source=OTHER&focus=feat',
    )
    expect(screen.queryByText(/Feat data unavailable/)).toBeNull()
  })
})
