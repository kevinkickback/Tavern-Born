import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { NotificationCenter } from '@/components/layout/NotificationCenter'
import { Tabs } from '@/components/ui/tabs'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SourcesPage } from '@/pages/rules/SourcesPage'
import { SourcesPanel as Panel } from '@/pages/rules/SourcesPanel'
import { useCharacterStore } from '@/store/characterStore'
import { useNotificationStore } from '@/store/notificationStore'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { selectBonusSpellFixture } from '../fixtures/bonusSpellSelection'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeNonracialSourceCharacter } from '../fixtures/nonracialSourceCharacter'
import { makeRacialSourceCharacter } from '../fixtures/racialSourceCharacter'

function SourcesPanel() {
  return (
    <Tabs value="sources">
      <Panel view="sources" navigation={null} />
    </Tabs>
  )
}

vi.mock('@/hooks/ui/useAnchoredHintPosition', () => ({
  useAnchoredHintPosition: () => null,
}))

const dataSourceFixture = vi.hoisted(() => ({
  type: 'local' as 'local' | 'bundled' | 'remote',
  hasReprints: true,
  sessionSrd: false,
  catalogDraftDirty: false,
  hasPlaytest: false,
}))

vi.mock('@/store/gameDataStore', () => {
  const getState = () => ({
    dataSourceConfig: { type: dataSourceFixture.type },
    sessionBundledSource: dataSourceFixture.sessionSrd ? { type: 'bundled' } : null,
    catalogDraftDirty: dataSourceFixture.catalogDraftDirty,
    gameData: {
      sources: [
        ...(dataSourceFixture.hasPlaytest
          ? [
              {
                name: 'Unearthed Arcana 2024: The Artificer',
                abbreviation: 'XUA2024ARTIFICER',
                group: 'playtest',
                minimumRuleset: '2024',
                hasCharacterOptions: true,
              },
            ]
          : []),
        { name: "Player's Handbook", abbreviation: 'PHB', group: 'core' },
        {
          name: "Dungeon Master's Guide",
          abbreviation: 'DMG',
          group: 'core',
          hasCharacterOptions: !dataSourceFixture.sessionSrd,
        },
        { name: "Dungeon Master's Guide (2024)", abbreviation: 'XDMG', group: 'core' },
        {
          name: 'Monster Manual',
          abbreviation: 'MM',
          group: 'core',
          hasCharacterOptions: false,
        },
        { name: "Xanathar's Guide to Everything", abbreviation: 'XGE', group: 'supplement' },
        { name: "Tasha's Cauldron of Everything", abbreviation: 'TCE', group: 'supplement' },
        { name: 'Example homebrew pack', abbreviation: 'MYBREW', group: 'homebrew' },
        { name: "Sword Coast Adventurer's Guide", abbreviation: 'SCAG', group: 'setting' },
        {
          name: 'Eberron: Forge of the Artificer',
          abbreviation: 'EFA',
          group: 'setting',
          minimumRuleset: '2024',
        },
        {
          name: 'World of Warcraft',
          abbreviation: 'WOW',
          group: 'setting',
          minimumRuleset: '2024',
        },
      ],
      races: dataSourceFixture.hasReprints
        ? [
            { name: 'Legacy Race', source: 'PHB', reprintedAs: ['Updated Race|XGE'] },
            { name: 'Updated Race', source: 'XGE' },
          ]
        : [],
      classes: [],
      backgrounds: [],
      spells: [],
      feats: [],
      items: [],
      itemsBase: [],
      classFeatures: [],
      optionalfeatures: [],
    },
  })
  return {
    useGameDataStore: Object.assign(
      (selector: (state: unknown) => unknown) => selector(getState()),
      {
        getState,
        setState: (state: { catalogDraftDirty: boolean }) => {
          dataSourceFixture.catalogDraftDirty = state.catalogDraftDirty
        },
        subscribe: () => () => undefined,
      },
    ),
  }
})

describe('Rules Additional Content panel layout', () => {
  beforeEach(() => {
    dataSourceFixture.type = 'local'
    dataSourceFixture.hasReprints = true
    dataSourceFixture.sessionSrd = false
    dataSourceFixture.hasPlaytest = false
    const character = makeCharacterFixture({ allowedSources: ['PHB', 'XGE'] })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
  })

  afterEach(() => {
    cleanup()
    useNotificationStore.getState().clear()
    vi.clearAllMocks()
  })

  test('session SRD does not remove saved remote source selections', () => {
    dataSourceFixture.type = 'remote'
    dataSourceFixture.sessionSrd = true
    const character = makeCharacterFixture({ allowedSources: ['PHB', 'DMG'] })
    useCharacterStore.setState({ activeCharacter: character, activeCharacterId: character.id })
    render(
      <MemoryRouter>
        <SourcesPanel />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: 'None' })).toBeNull()
    expect(useCharacterStore.getState().activeCharacter?.allowedSources).toEqual(['PHB', 'DMG'])
  })

  test('switching from the UA preset clears enablement and approvals while retaining homebrew and saved spell choices', async () => {
    dataSourceFixture.hasPlaytest = true
    const initial = makeCharacterFixture({ originSystem: '2024', allowedSources: ['MYBREW'] })
    const bonus = selectBonusSpellFixture(initial, 'Arcane Burst|XUA2024ARTIFICER', 'cantrip')
    const character = { ...initial, ...bonus.characterPatch, provenance: bonus.provenanceUpdate }
    useCharacterStore.setState({
      characters: [character],
      activeCharacter: character,
      activeCharacterId: character.id,
    })
    render(<SourcesPanel />)
    const user = userEvent.setup()
    const expanded = screen.getByRole('button', { name: /^Expanded$/ })
    const expandedUa = screen.getByRole('button', { name: 'Expanded + Unearthed Arcana' })
    const artificer = within(screen.getByRole('region', { name: 'Unearthed Arcana' })).getByRole(
      'button',
      { name: /The Artificer/ },
    )
    await user.click(expanded)
    expect(useCharacterStore.getState().activeCharacter?.allowedSources).toEqual([
      'MYBREW',
      'XGE',
      'TCE',
      'EFA',
      'WOW',
    ])
    await user.click(expandedUa)
    expect(useCharacterStore.getState().activeCharacter).toMatchObject({
      allowedSources: ['MYBREW', 'XGE', 'TCE', 'EFA', 'WOW', 'XUA2024ARTIFICER'],
      playtestSourceApprovals: ['XUA2024ARTIFICER'],
    })
    expect(expandedUa.getAttribute('aria-pressed')).toBe('true')
    expect(artificer.getAttribute('aria-pressed')).toBe('true')
    await user.click(expanded)
    expect(expanded.getAttribute('aria-pressed')).toBe('true')
    expect(expandedUa.getAttribute('aria-pressed')).toBe('false')
    expect(artificer.getAttribute('aria-pressed')).toBe('false')
    expect(useCharacterStore.getState().activeCharacter).toMatchObject({
      allowedSources: ['MYBREW', 'XGE', 'TCE', 'EFA', 'WOW'],
      playtestSourceApprovals: [],
      spells: character.spells,
      provenance: character.provenance,
    })
  })

  test('search and filters affect only the visible books while presets use the full catalog', async () => {
    const character = makeCharacterFixture({ originSystem: '2024', allowedSources: ['XGE'] })
    useCharacterStore.setState({ activeCharacter: character, activeCharacterId: character.id })
    const user = userEvent.setup()
    render(<SourcesPanel />)
    const search = screen.getByRole('textbox', { name: 'Search sources' })
    const category = screen.getByRole('combobox', { name: 'Sourcebook category' })
    const selection = screen.getByRole('combobox', { name: 'Sourcebook selection filter' })
    const selectedBooks = () => useCharacterStore.getState().activeCharacter?.allowedSources

    category.focus()
    await user.keyboard('{Enter}')
    const setting = await screen.findByRole('option', { name: 'Setting Books' })
    setting.focus()
    await user.keyboard('{Enter}')
    await user.type(search, ' wow ')
    expect(screen.getByRole('button', { name: /World of Warcraft/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Forge of the Artificer/ })).toBeNull()
    selection.focus()
    await user.keyboard('{Enter}')
    const selectedOnly = await screen.findByRole('option', { name: 'Selected only' })
    selectedOnly.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('status').textContent).toBe('No books match these filters.')
    expect(selectedBooks()).toEqual(['XGE'])

    await user.click(screen.getByRole('button', { name: 'Expanded' }))
    expect(selectedBooks()).toEqual(['XGE', 'TCE', 'EFA', 'WOW'])
    expect(
      screen.getByRole('button', { name: /World of Warcraft/ }).getAttribute('aria-pressed'),
    ).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Standard' }))
    expect(selectedBooks()).toEqual(['XGE', 'TCE'])
    expect(screen.queryByRole('button', { name: /World of Warcraft/ })).toBeNull()
  })

  test('clearing official sources removes unavailable UA while preserving other unavailable packs', async () => {
    const initial = makeCharacterFixture({
      allowedSources: ['XGE', 'AbsentPack', 'UAARTIFICER'],
      playtestSourceApprovals: ['UAARTIFICER'],
    })
    const known = selectBonusSpellFixture(initial, 'Arcane Burst|UAARTIFICER', 'cantrip')
    const withKnown = { ...initial, ...known.characterPatch, provenance: known.provenanceUpdate }
    const external = selectBonusSpellFixture(withKnown, 'Mage Spark|PASTPLAYTEST', 'cantrip')
    const character = {
      ...withKnown,
      ...external.characterPatch,
      provenance: external.provenanceUpdate,
    }
    useCharacterStore.setState({ activeCharacter: character, activeCharacterId: character.id })
    render(<SourcesPanel />)

    const user = userEvent.setup()
    const none = screen.getByRole('button', { name: 'None' })
    await user.click(none)
    await user.click(none)

    expect(useCharacterStore.getState().activeCharacter).toMatchObject({
      allowedSources: ['ABSENTPACK'],
      playtestSourceApprovals: [],
      spells: character.spells,
      provenance: character.provenance,
    })
  })

  test.each([
    'toggle',
    'None',
  ])('%s commits racial source pruning with the source setting', async (action) => {
    const character = makeRacialSourceCharacter()
    expect(characterPersistenceSchema.safeParse(character).success).toBe(true)
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
      isActiveCharacterDirty: false,
    })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <SourcesPanel />
          <NotificationCenter />
        </MemoryRouter>
      </TooltipProvider>,
    )
    const user = userEvent.setup()
    await user.click(
      screen.getByRole('button', {
        name: action === 'toggle' ? /Xanathar's Guide to Everything XGE/ : action,
      }),
    )

    const saved = useCharacterStore.getState().activeCharacter!
    expect(saved.allowedSources).not.toContain('XGE')
    expect(
      saved.spells.spellProfiles.find((profile) => profile.type === 'racial')?.choices?.[0]
        ?.selected,
    ).toEqual([])
    expect(saved.provenance.spells['toll the dead']).toEqual([
      expect.objectContaining({ sourceType: 'manual', grantSource: 'XPHB' }),
    ])
    expect(characterPersistenceSchema.safeParse(saved).success).toBe(true)
    expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Notifications, new activity' }))
    await user.click(screen.getByRole('button', { name: 'Details: 1 spell removed' }))
    const removed = within(screen.getByRole('list', { name: 'Removed spell selections' }))
    expect(removed.getAllByRole('listitem')).toHaveLength(1)
    expect(removed.getByRole('listitem').textContent).toContain('Toll the Dead')
    expect(removed.getByRole('listitem').textContent).toContain('XGE')
    expect(removed.queryByText('XPHB')).toBeNull()
  })

  test('a preset retaining XGE keeps its racial choice and independent printing intact', async () => {
    const character = makeRacialSourceCharacter()
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    render(<SourcesPanel />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Standard' }))

    const saved = useCharacterStore.getState().activeCharacter!
    expect(saved.allowedSources).toContain('XGE')
    expect(saved.spells).toEqual(character.spells)
    expect(saved.provenance).toEqual(character.provenance)
    expect(useNotificationStore.getState().entries).toEqual([])
  })

  test.each([
    'toggle',
    'None',
  ])('%s suspends class-source access and keeps independent printing and intent', async (action) => {
    const character = makeNonracialSourceCharacter()
    expect(characterPersistenceSchema.safeParse(character).success).toBe(true)
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
      isActiveCharacterDirty: false,
    })
    render(<SourcesPanel />)
    const user = userEvent.setup()
    await user.click(
      screen.getByRole('button', {
        name: action === 'toggle' ? /Xanathar's Guide to Everything XGE/ : action,
      }),
    )
    const pruned = useCharacterStore.getState().activeCharacter!
    expect(pruned.allowedSources).not.toContain('XGE')
    expect(
      pruned.spells.spellProfiles.find((profile) => profile.type === 'class')!.cantrips,
    ).toEqual(['Toll the Dead|XGE'])
    expect(
      pruned.spells.spellProfiles.find((profile) => profile.type === 'special')!.cantrips,
    ).toEqual(['Toll the Dead|XPHB'])
    expect(pruned.provenance.spells['toll the dead']).toEqual([
      expect.objectContaining({ sourceType: 'class', grantSource: 'XGE' }),
      expect.objectContaining({ sourceType: 'manual', grantSource: 'XPHB' }),
    ])
    expect(characterPersistenceSchema.safeParse(pruned).success).toBe(true)
    expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(true)
    await user.click(screen.getByRole('button', { name: /Xanathar's Guide to Everything XGE/ }))
    await user.click(screen.getByRole('button', { name: 'Standard' }))
    const restored = useCharacterStore.getState().activeCharacter!
    expect(restored.allowedSources).toContain('XGE')
    expect(restored.spells).toEqual(pruned.spells)
    expect(restored.provenance).toEqual(pruned.provenance)
  })

  test('2014 source removal preserves the saved numeric choice for exact restoration', async () => {
    const character = makeNonracialSourceCharacter('2014')
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    render(<SourcesPanel />)
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /Xanathar's Guide to Everything XGE/ }))
    const pruned = useCharacterStore.getState().activeCharacter!
    expect(pruned.allowedSources).not.toContain('XGE')
    expect(
      pruned.spells.spellProfiles.find((profile) => profile.type === 'class')!.cantrips,
    ).toEqual(['Toll the Dead|XGE'])
    expect(
      pruned.spells.spellProfiles.find((profile) => profile.type === 'special')!.cantrips,
    ).toEqual([])
    expect(pruned.provenance.spells['toll the dead']).toEqual([
      expect.objectContaining({ sourceType: 'class', grantSource: 'XGE' }),
    ])
    expect(characterPersistenceSchema.safeParse(pruned).success).toBe(true)
  })

  test('keeps the warning constrained above the source groups', () => {
    const { container } = render(<SourcesPanel />)

    const warning = screen.getByText('Source configuration notes').closest('aside')
    const sourceGroup = screen.getByRole('heading', { name: 'Supplements' })
    const allowedSourcesHeader = screen.getByText('Additional Content').closest('header')
    const selectedCount = container.querySelector('[data-allowed-sources-count]')
    const preferNewerToggle = screen.getByLabelText('Prefer Newer Printings')
    expect(warning).toBeTruthy()
    expect(container.querySelector('[data-slot="workspace-body"]')).toBeNull()
    expect(container.querySelector('[data-slot="workspace-toolbar"]')).toBeNull()
    expect(selectedCount?.textContent).toBe('2')
    expect(allowedSourcesHeader?.contains(selectedCount)).toBe(true)
    expect(allowedSourcesHeader?.contains(screen.getByRole('button', { name: 'Standard' }))).toBe(
      true,
    )
    expect(allowedSourcesHeader?.contains(screen.getByRole('button', { name: 'Expanded' }))).toBe(
      true,
    )
    expect(allowedSourcesHeader?.contains(screen.getByRole('button', { name: 'None' }))).toBe(true)
    expect(warning?.contains(preferNewerToggle)).toBe(true)
    expect(warning?.className).toContain('rounded-md')
    expect(warning?.parentElement?.className).toContain(
      'max-w-[var(--workspace-collection-max-width)]',
    )
    expect(
      (warning?.compareDocumentPosition(sourceGroup) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  test('renders as its own page in the Rules workspace', () => {
    const { container } = render(
      <MemoryRouter>
        <SourcesPage />
      </MemoryRouter>,
    )

    expect(container.querySelector('[data-slot="workspace-body"]')).toBeTruthy()
    expect(screen.getByText('Additional Content')).toBeTruthy()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Official Sources',
      'Homebrew',
    ])
    expect(screen.queryByRole('tablist', { name: 'Rules category' })).toBeNull()
  })

  test('does not render provenance-only sources', () => {
    render(<SourcesPanel />)

    expect(screen.queryByRole('button', { name: /Monster Manual MM/ })).toBeNull()
  })

  test('offers Unearthed Arcana with Included SRD and links to Game Data for published books', async () => {
    dataSourceFixture.type = 'bundled'
    dataSourceFixture.hasPlaytest = true
    const character = makeCharacterFixture({ originSystem: '2024', allowedSources: ['XGE'] })
    useCharacterStore.setState({
      characters: [character],
      activeCharacter: character,
      activeCharacterId: character.id,
    })

    render(
      <MemoryRouter
        initialEntries={['/sources?view=playtest&attention=source:playtest:XUA2024ARTIFICER']}
      >
        <SourcesPage />
      </MemoryRouter>,
    )

    expect(screen.getByText('Using the included SRD')).toBeTruthy()
    expect(screen.getByText(/To add published sourcebooks/)).toBeTruthy()
    const arcana = within(screen.getByRole('region', { name: 'Unearthed Arcana' }))
    expect(arcana.getByRole('heading', { name: 'Unearthed Arcana' }).textContent).toContain('1')
    expect(arcana.getByRole('status').textContent).toContain(
      'This character needs Unearthed Arcana',
    )
    const artificer = arcana.getByRole('button', { name: /The Artificer/ })
    expect(artificer.getAttribute('aria-pressed')).toBe('false')
    await userEvent.setup().click(artificer)
    expect(artificer.getAttribute('aria-pressed')).toBe('true')
    expect(useCharacterStore.getState().activeCharacter?.playtestSourceApprovals).toEqual([
      'XUA2024ARTIFICER',
    ])
    expect(screen.getByText(/add compatible 5etools data/)).toBeTruthy()
    expect(document.querySelector('[data-allowed-sources-count]')).toBeNull()
    expect(screen.getByRole('link', { name: 'Settings → Game Data' }).getAttribute('href')).toBe(
      '/settings?section=data',
    )
    expect(screen.queryByRole('button', { name: 'Standard' })).toBeNull()
    const none = screen.getByRole('button', { name: 'None' })
    const ua = screen.getByRole('button', { name: 'Expanded + Unearthed Arcana' })
    expect(ua.getAttribute('aria-pressed')).toBe('true')
    await userEvent.setup().click(none)
    expect(none.getAttribute('aria-pressed')).toBe('true')
    expect(artificer.getAttribute('aria-pressed')).toBe('false')
    expect(useCharacterStore.getState().activeCharacter?.allowedSources).toEqual(['XGE'])
  })

  test('hides provenance-only sources without changing the saved selection', () => {
    const character = makeCharacterFixture({ allowedSources: ['PHB', 'MM'] })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    render(<SourcesPanel />)

    expect(screen.queryByText('Monster Manual', { exact: true })).toBeNull()
    expect(useCharacterStore.getState().activeCharacter?.allowedSources).toEqual(['PHB', 'MM'])
  })

  test('updates the source note when newer printings are preferred', async () => {
    const user = userEvent.setup()
    render(<SourcesPanel />)

    expect(screen.getByText(/Prefer Newer Printings can remove those duplicates/)).toBeTruthy()

    await user.click(screen.getByLabelText('Prefer Newer Printings'))

    expect(screen.getByText(/Older printings are hidden where a newer version exists/)).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter?.variantRules?.preferNewerPrintings).toBe(
      true,
    )
  })

  test('disables newer-printing preference when no alternate printing is available', () => {
    dataSourceFixture.hasReprints = false
    render(<SourcesPanel />)

    expect(
      screen.getByText('No alternate printings are available from the selected content.'),
    ).toBeTruthy()
    expect(screen.getByLabelText('Prefer Newer Printings').hasAttribute('disabled')).toBe(true)
  })

  test('allows a saved unavailable newer-printing preference to be switched off', async () => {
    const user = userEvent.setup()
    dataSourceFixture.hasReprints = false
    const character = makeCharacterFixture({
      allowedSources: ['PHB', 'XGE'],
      variantRules: { preferNewerPrintings: true },
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    render(<SourcesPanel />)

    const toggle = screen.getByLabelText('Prefer Newer Printings')
    expect(toggle.hasAttribute('disabled')).toBe(false)
    expect(screen.getByText(/saved but currently inactive/)).toBeTruthy()

    await user.click(toggle)

    expect(useCharacterStore.getState().activeCharacter?.variantRules?.preferNewerPrintings).toBe(
      false,
    )
  })

  test('disables revised core and revised-only sources for a 2014 character', () => {
    render(<SourcesPanel />)

    expect(
      screen.getByRole('button', { name: /Dungeon Master's Guide DMG/ }).hasAttribute('disabled'),
    ).toBe(false)
    expect(
      screen
        .getByRole('button', { name: /Dungeon Master's Guide \(2024\).*XDMG/ })
        .hasAttribute('disabled'),
    ).toBe(true)
    expect(
      screen
        .getByRole('button', { name: /Eberron: Forge of the Artificer.*EFA/ })
        .hasAttribute('disabled'),
    ).toBe(true)
  })

  test('disables legacy core counterparts for a 2024 character', () => {
    const character = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['DMG', 'XDMG'],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    render(<SourcesPanel />)

    expect(
      screen.getByRole('button', { name: /Dungeon Master's Guide DMG/ }).hasAttribute('disabled'),
    ).toBe(true)
    expect(
      screen
        .getByRole('button', { name: /Dungeon Master's Guide \(2024\).*XDMG/ })
        .hasAttribute('disabled'),
    ).toBe(false)
    expect(screen.getByLabelText('Prefer Newer Printings').hasAttribute('disabled')).toBe(true)
  })
})
