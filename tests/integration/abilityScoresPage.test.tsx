import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { replaceFeatSelectionsCommand } from '@/lib/character/commands/featCommands'
import { setCollapseState } from '@/lib/storage/collapseState'
import { isConfirmationDismissed, restoreDismissedConfirmations } from '@/lib/storage/hints'
import { BuildAbilityScoresPage } from '@/pages/build/ability-scores/AbilityScoresPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Background5e, GameData, Race5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture } from '../fixtures/gameDataFixtures'

Element.prototype.hasPointerCapture = () => false
Element.prototype.setPointerCapture = () => undefined
Element.prototype.releasePointerCapture = () => undefined
Element.prototype.scrollIntoView = () => undefined

const ability = [
  {
    choose: {
      weighted: { from: ['str', 'dex', 'con'], weights: [2, 1] },
    },
  },
]
const testRace: Race5e = { name: 'Test Race', source: 'TEST' }
const testBackground: Background5e = {
  name: 'Test Background',
  source: 'XPHB',
  edition: 'one',
  ability,
  feats: [{ anyFromCategory: { category: ['O'], count: 1 } }],
}

describe('BuildAbilityScoresPage', () => {
  const renderPage = (initialEntry = '/build/ability-scores') =>
    render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <BuildAbilityScoresPage />
      </MemoryRouter>,
    )

  beforeEach(() => {
    restoreDismissedConfirmations()
    setCollapseState('sources:build-ability-scores', true)
    const character = makeCharacterFixture({
      originSystem: '2024',
      race: testRace.name,
      raceSource: testRace.source,
      background: testBackground.name,
      backgroundSource: testBackground.source,
      backgroundAsiChoices: [],
      allowedSources: ['XPHB'],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    useGameDataStore.setState({
      gameData: {
        races: [testRace],
        classes: [],
        backgrounds: [testBackground],
        organizations: [],
        spells: [],
        feats: [],
        items: [],
        itemsBase: [],
        itemProperties: [],
        itemTypes: [],
        classFeatures: [],
        actions: [],
        conditions: [],
        deities: [],
        skills: [],
        senses: [],
        languages: [],
        optionalfeatures: [],
        variantrules: [],
        trapHazards: [],
        rewards: [],
        cultsBoons: [],
        sources: [{ abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core' }],
      } as GameData,
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  test('adds, edits and removes improvements in the exact class slot from Ability Scores', async () => {
    const user = userEvent.setup()
    const initial = makeCharacterFixture({
      allowedSources: ['PHB'],
      classProgression: [
        { name: 'Fighter', source: 'PHB', levels: 8 },
        { name: 'Rogue', source: 'PHB', levels: 4 },
      ],
      asiChoices: [
        {
          id: 'old-improvement',
          className: 'Fighter',
          classSource: 'PHB',
          level: 8,
          abilityChanges: { wisdom: 2 },
        },
      ],
    })
    const character = applyCharacterCommandResult(
      initial,
      replaceFeatSelectionsCommand(initial, initial.provenance, [
        { name: 'Alert', source: 'PHB', className: 'Fighter', classSource: 'PHB', classLevel: 4 },
      ]),
    )
    const gameData = useGameDataStore.getState().gameData!
    const catalog = {
      ...gameData,
      classes: [
        makeClassFixture({
          name: 'Fighter',
          classFeatures: [
            'Ability Score Improvement|Fighter|PHB|4',
            'Ability Score Improvement|Fighter|PHB|6',
            'Ability Score Improvement|Fighter|PHB|8',
          ],
          classFeatureRefs: undefined,
        }),
        makeClassFixture({
          name: 'Rogue',
          classFeatures: ['Ability Score Improvement|Rogue|PHB|4'],
          classFeatureRefs: undefined,
        }),
      ],
    }
    useGameDataStore.setState({ gameData: { ...catalog, lookups: buildGameDataLookups(catalog) } })
    useCharacterStore.setState({
      characters: [character],
      activeCharacter: character,
      activeCharacterId: character.id,
    })
    renderPage()

    const section = within(screen.getByRole('region', { name: 'Ability Score Improvements' }))
    const add = section.getByRole('button', { name: 'Add improvement' })
    await user.click(add)
    const slots = within(screen.getByRole('dialog', { name: 'Choose an ASI slot' }))
    expect(slots.getByRole('button', { name: /Fighter · Level 6/ })).toBeTruthy()
    expect(slots.queryByRole('button', { name: /Fighter · Level (4|8)/ })).toBeNull()
    await user.click(slots.getByRole('button', { name: /Rogue · Level 4/ }))
    const picker = () =>
      within(screen.getByRole('dialog', { name: /Ability Score Improvement.*Rogue · Level 4/ }))
    await user.click(picker().getByRole('button', { name: /^STR\b/ }))
    await user.click(picker().getByRole('button', { name: 'Assign' }))
    expect(section.getByText('STR +2')).toBeTruthy()
    expect(section.getByText('1 ASI slot available')).toBeTruthy()

    const edit = section.getByRole('button', { name: 'Reassign Rogue · Level 4 bonuses' })
    const warning = () => within(screen.getByRole('alertdialog'))
    await user.click(section.getByRole('button', { name: 'Remove Rogue · Level 4 improvement' }))
    await user.click(warning().getByRole('checkbox', { name: 'Don’t warn me again' }))
    act(() => {
      const currentCatalog = useGameDataStore.getState().gameData!
      useGameDataStore.setState({ gameData: { ...currentCatalog } })
    })
    await user.click(warning().getByRole('button', { name: 'Remove improvement' }))
    expect(section.getByText('STR +2')).toBeTruthy()
    expect(isConfirmationDismissed('change-class-improvement')).toBe(false)

    await user.click(edit)
    expect(warning().getByText(/Rogue · Level 4/)).toBeTruthy()
    await user.click(warning().getByRole('button', { name: 'Cancel' }))
    expect(section.getByText('STR +2')).toBeTruthy()
    await user.click(edit)
    await user.click(warning().getByRole('checkbox', { name: 'Don’t warn me again' }))
    await user.click(warning().getByRole('button', { name: 'Continue' }))
    await user.click(picker().getByRole('button', { name: /^DEX\b/ }))
    await user.click(picker().getByRole('button', { name: 'Reassign' }))
    expect(section.queryByText('STR +2')).toBeNull()
    expect(section.getByText('DEX +2')).toBeTruthy()

    await user.click(section.getByRole('button', { name: 'Remove Rogue · Level 4 improvement' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(section.queryByText('DEX +2')).toBeNull()
    expect(section.getByText('2 ASI slots available')).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter?.asiChoices).toEqual(initial.asiChoices)
    expect(useCharacterStore.getState().activeCharacter?.feats).toEqual(character.feats)
  })

  test('hides the improvement section when its only earned slot was spent on a feat', () => {
    const initial = makeCharacterFixture({
      allowedSources: ['PHB'],
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 4 }],
    })
    const character = applyCharacterCommandResult(
      initial,
      replaceFeatSelectionsCommand(initial, initial.provenance, [
        { name: 'Alert', source: 'PHB', className: 'Fighter', classSource: 'PHB', classLevel: 4 },
      ]),
    )
    const catalog = {
      ...useGameDataStore.getState().gameData!,
      classes: [
        makeClassFixture({
          name: 'Fighter',
          source: 'PHB',
          classFeatures: ['Ability Score Improvement|Fighter|PHB|4'],
          classFeatureRefs: undefined,
        }),
      ],
    }
    useGameDataStore.setState({ gameData: { ...catalog, lookups: buildGameDataLookups(catalog) } })
    useCharacterStore.setState({
      activeCharacter: initial,
      activeCharacterId: initial.id,
      characters: [initial],
    })
    renderPage()

    const section = within(screen.getByRole('region', { name: 'Ability Score Improvements' }))
    expect(section.getByRole('button', { name: 'Add improvement' })).toBeTruthy()

    act(() => {
      useCharacterStore.setState({ activeCharacter: character, characters: [character] })
    })
    expect(screen.queryByRole('region', { name: 'Ability Score Improvements' })).toBeNull()
  })

  test('commits the displayed Standard Array when an older character has no method', async () => {
    const user = userEvent.setup()
    const character = useCharacterStore.getState().activeCharacter!
    const legacy = {
      ...character,
      variantRules: { ...character.variantRules, abilityScoreMethod: undefined },
    }
    useCharacterStore.setState({ characters: [legacy], activeCharacter: legacy })

    renderPage('/build/ability-scores?attention=rules:ability-score-method')
    const methods = screen.getByRole('tablist', { name: 'Ability score method' })
    for (const tab of within(methods).getAllByRole('tab')) {
      expect(document.getElementById(tab.getAttribute('aria-controls') ?? '')).not.toBeNull()
    }
    const standardArray = within(methods).getByRole('tab', { name: 'Standard Array' })
    expect(standardArray.getAttribute('aria-selected')).toBe('true')
    standardArray.focus()
    await user.keyboard('{Enter}')

    const updated = useCharacterStore.getState().activeCharacter
    expect(updated?.variantRules?.abilityScoreMethod).toBe('standard-array')
    expect(updated?.abilityScores).toEqual(legacy.abilityScores)
    expect(updated?.history).toBeUndefined()
    await user.keyboard('{Enter}')
    await act(async () => useCharacterStore.getState().saveActiveCharacter())
    const saved = useCharacterStore.getState().characters[0]
    expect(saved.history?.entries).toMatchObject([
      {
        kind: 'base-ability-assignment',
        before: { method: null, scores: legacy.abilityScores },
        after: { method: 'standard-array', scores: legacy.abilityScores },
      },
    ])
  })

  test('edits revised background bonuses in the canonical ability-score section', async () => {
    const user = userEvent.setup()
    renderPage()

    const bonuses = within(
      screen.getByRole('region', { name: 'Background ability score improvements' }),
    )
    expect(bonuses.getByRole('heading', { name: 'Ability Score Improvements' })).toBeTruthy()
    const row = within(bonuses.getByRole('listitem'))
    expect(row.getByText('Choose abilities')).toBeTruthy()
    await user.click(row.getByRole('combobox', { name: 'Background ability bonus +2' }))
    await user.click(screen.getByRole('option', { name: 'STR' }))

    expect(useCharacterStore.getState().activeCharacter?.backgroundAsiChoices).toEqual([
      'strength',
      '',
    ])
    expect(bonuses.queryByRole('button', { name: 'Clear bonuses' })).toBeNull()
    await user.click(row.getByRole('combobox', { name: 'Background ability bonus +2' }))
    await user.click(screen.getByRole('option', { name: 'DEX' }))
    expect(useCharacterStore.getState().activeCharacter?.backgroundAsiChoices).toEqual([
      'dexterity',
      '',
    ])
  })

  test('shows the unresolved parsed background bonus pattern in Sources', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: /Sources/ }))

    const sources = within(screen.getByRole('region', { name: /Sources/ }))
    expect(
      sources.getByText(
        /Choose 2 abilities from STR, DEX, CON \(\+2 and \+1, one bonus per ability\)/,
      ),
    ).toBeTruthy()
    await user.click(screen.getByLabelText('Background ability bonus +2'))
    await user.click(screen.getByRole('option', { name: 'STR' }))
    expect(screen.getByTestId('background-ability-choices')).toBeTruthy()
    expect(await screen.findByText('Choose 1 more ability from DEX, CON (+1)')).toBeTruthy()
    expect(screen.getByText(/\(background\)/i)).toBeTruthy()
  })

  test('uses background-specific empty guidance for revised characters', async () => {
    const character = makeCharacterFixture({
      originSystem: '2024',
      race: testRace.name,
      raceSource: testRace.source,
      background: '',
      backgroundSource: undefined,
      backgroundAsiChoices: [],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: 'Sources' }))

    expect(
      screen.getByText('No ability bonus sources recorded. Select a background to get started.'),
    ).toBeTruthy()
  })

  test('temporarily highlights the revised background bonus destination', () => {
    vi.useFakeTimers()
    const view = renderPage('/build/ability-scores?focus=background-bonuses')

    try {
      const destination = screen.getByTestId('background-ability-choices')
      act(() => vi.advanceTimersByTime(48))
      expect(destination.className).toContain('animate-route-focus')

      act(() => vi.advanceTimersByTime(1_199))

      expect(destination.className).toContain('animate-route-focus')

      act(() => vi.advanceTimersByTime(1))

      expect(destination.className).not.toContain('animate-route-focus')
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  test('highlights the legacy race bonus destination from its configuration link', () => {
    vi.useFakeTimers()
    const legacyRace: Race5e = {
      name: 'Legacy Choice Race',
      source: 'TEST',
      ability: [{ choose: { count: 1, amount: 2, from: ['str', 'dex'] } }],
    }
    const character = makeCharacterFixture({
      originSystem: '2014',
      race: legacyRace.name,
      raceSource: legacyRace.source,
      background: '',
      backgroundSource: undefined,
      raceAsiChoices: [],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    useGameDataStore.setState({
      gameData: {
        ...useGameDataStore.getState().gameData!,
        races: [legacyRace],
        backgrounds: [],
      },
    })

    const view = renderPage('/build/ability-scores?focus=race-bonuses')

    try {
      act(() => vi.advanceTimersByTime(48))
      expect(screen.getByTestId('race-ability-choices').className).toContain('animate-route-focus')
      expect(screen.getByRole('combobox', { name: /Racial ability bonus \+2/ })).toBeTruthy()
      expect(screen.queryByText(/Choose 1 ability from/)).toBeNull()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })
})
