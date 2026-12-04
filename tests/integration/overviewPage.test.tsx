import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { RulesPreviewManager } from '@/components/editor/RulesPreviewManager'
import { TooltipProvider } from '@/components/ui/tooltip'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseClasses, parseClassFeatures } from '@/lib/5etools/parsers'
import type { CharacterReadinessIssue } from '@/lib/readiness/types'
import { BuildBackgroundPage } from '@/pages/build/background/BackgroundPage'
import { OverviewAttention } from '@/pages/build/overview/OverviewAttention'
import { BuildOverviewPage as OverviewPage } from '@/pages/build/overview/OverviewPage'
// The browser suite exercises the cold lazy import. DOM tests need the mounted detail controls.
import '@/pages/build/overview/OverviewSections'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Class5e, ClassFeature, Race5e } from '@/types/5etools'
import fighterRules from '../../resources/srd/data/class/class-fighter.json'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeSpellFixture,
} from '../fixtures/gameDataFixtures'

function BuildOverviewPage() {
  return (
    <RulesPreviewManager>
      <OverviewPage />
    </RulesPreviewManager>
  )
}

describe('BuildOverviewPage', () => {
  beforeEach(() => {
    const race = { name: 'Test Race', source: 'TEST', speed: 35 } as Race5e
    const testClass = {
      name: 'Test Class',
      source: 'TEST',
      hd: { faces: 8 },
      normalizedRules: {
        resources: [
          {
            id: 'test-focus',
            label: 'Test Focus',
            maxPerLevel: [2],
            restType: 'long',
            usageText: 'Spend a use to focus.',
          },
        ],
        asiLevels: [],
        ritualCasting: false,
        choices: [],
        choiceDiagnostics: [],
      },
    } as Class5e
    const background = { name: 'Test Background', source: 'TEST' }
    const gameData = makeGameDataFixture({
      races: [race],
      classes: [testClass],
      backgrounds: [background],
      sources: [{ abbreviation: 'TEST', name: 'Test Source', group: 'Test' }],
    })
    gameData.lookups = buildGameDataLookups(gameData)
    useGameDataStore.setState({ gameData })

    const character = makeCharacterFixture({
      name: 'Test Character',
      race: race.name,
      raceSource: race.source,
      classProgression: [{ name: testClass.name, source: testClass.source, levels: 1 }],
      background: background.name,
      backgroundSource: background.source,
      movement: {
        speeds: { walk: 35 },
        source: { kind: 'race', name: race.name, source: race.source },
      },
      allowedSources: ['TEST'],
      variantRules: { abilityScoreMethod: 'standard-array' },
      abilityScores: {
        strength: 15,
        dexterity: 14,
        constitution: 13,
        intelligence: 12,
        wisdom: 10,
        charisma: 8,
      },
      manualActions: [
        {
          id: 'manual:test-action',
          name: 'Test Manual Action',
          kind: 'action',
          description: 'Test action description.',
          source: { kind: 'manual', name: 'Test Manual Action' },
          active: true,
          attackBonus: 4,
        },
      ],
      provenance: {
        ...makeCharacterFixture().provenance!,
        choices: [
          {
            id: 'test-language-choice',
            domain: 'languages',
            sourceTag: {
              sourceType: 'background',
              sourceName: background.name,
              sourceRef: background.source,
              grantType: 'choice',
              label: 'Test language choice',
            },
            chooseCount: 1,
            optionPool: ['Test Language'],
            selected: [],
            status: 'pending',
          },
        ],
      },
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
  })

  afterEach(() => {
    cleanup()
    useGameDataStore.setState({ gameData: null })
    vi.clearAllMocks()
  })

  test('formats derived overview labels without rewriting the saved proficiencies', async () => {
    const current = useCharacterStore.getState().activeCharacter!
    const character = {
      ...current,
      proficiencies: {
        ...current.proficiencies,
        languages: ['deep speech', 'Draconic (SRD)', 'iSpeak (NPC)'],
      },
    }
    useCharacterStore.setState({ activeCharacter: character })
    render(
      <MemoryRouter>
        <BuildOverviewPage />
      </MemoryRouter>,
    )

    const user = userEvent.setup()
    await user.click(await screen.findByRole('tab', { name: 'Skills' }))
    expect(screen.getByText('Deep Speech, Draconic (SRD), iSpeak (NPC)')).toBeTruthy()
    expect(screen.getByText(/Strength \+2/)).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: 'Resources' }))
    const resources = within(screen.getByRole('tabpanel', { name: 'Resources' }))
    expect(resources.getByTestId('overview-movement-walk').textContent).toBe('Walk 35 ft.')
    expect(useCharacterStore.getState().activeCharacter).toBe(character)
  })

  test('shares the Background equipment picker and updates readiness from Overview', async () => {
    const user = userEvent.setup()
    const current = useGameDataStore.getState().gameData!
    const gameData = {
      ...current,
      backgrounds: current.backgrounds.map((background) => ({
        ...background,
        startingEquipment: [{ a: [{ value: 100 }], b: [{ value: 200 }] }],
      })),
    }
    gameData.lookups = buildGameDataLookups(gameData)
    useGameDataStore.setState({ gameData })
    const saved = useCharacterStore.getState().activeCharacter!
    const before = { ...saved, background: ` ${saved.background} `, backgroundSource: ' TEST ' }
    useCharacterStore.setState({ activeCharacter: before, characters: [before] })

    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={['/build/overview']}>
          <Routes>
            <Route path="/build/overview" element={<BuildOverviewPage />} />
            <Route path="/build/background" element={<BuildBackgroundPage />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>,
    )

    const trigger = await screen.findByRole('button', { name: 'Choose equipment here' })
    expect(screen.getByRole('link', { name: 'Open Background' }).getAttribute('href')).toBe(
      '/build/background?attention=starting-equipment%3Abackground',
    )
    await user.click(trigger)
    const dialog = () =>
      within(screen.getByRole('dialog', { name: 'Background starting equipment' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(useCharacterStore.getState().activeCharacter).toBe(before)
    await user.click(trigger)
    expect(dialog().queryByRole('button', { name: 'Apply current package' })).toBeNull()
    const firstPackage = dialog().getByRole('tab', { name: 'Package A' })
    expect(firstPackage.getAttribute('aria-selected')).toBe('false')
    expect(dialog().getByText('1 gp', { exact: true })).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter).toBe(before)
    await user.click(firstPackage)
    expect(dialog().getByText('Equipment choice resolved.')).toBeTruthy()
    await user.click(dialog().getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('button', { name: 'Choose equipment here' })).toBeNull()
    expect(useCharacterStore.getState().activeCharacter?.backgroundEquipmentChoices).toEqual(['a'])
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Needs attention' }))
  })

  test('links to Background from the full setup list when fixed equipment rules are missing', async () => {
    const user = userEvent.setup()
    const current = useGameDataStore.getState().gameData!
    const gameData = {
      ...current,
      backgrounds: current.backgrounds.map((background) => ({
        ...background,
        startingEquipment: [{ _: [{ item: 'Unavailable Item|TEST' }] }],
      })),
    }
    gameData.lookups = buildGameDataLookups(gameData)
    useGameDataStore.setState({ gameData })
    render(
      <MemoryRouter>
        <BuildOverviewPage />
      </MemoryRouter>,
    )
    await user.click(await screen.findByRole('button', { name: /View all .* actions/ }))
    const setup = within(screen.getByRole('dialog', { name: 'Character setup' }))
    expect(setup.getByText(/Restore the exact item rules for unavailable item/i)).toBeTruthy()
    expect(setup.queryByRole('button', { name: 'Choose equipment here' })).toBeNull()
    expect(setup.getByRole('link', { name: /^Finish Background starting equipment/ })).toBeTruthy()
  })

  test('confirms a fixed package application while the Overview dialog stays open', async () => {
    const user = userEvent.setup()
    const current = useGameDataStore.getState().gameData!
    const gameData = {
      ...current,
      backgrounds: current.backgrounds.map((background) => ({
        ...background,
        startingEquipment: [{ _: [{ value: 100 }] }],
      })),
    }
    gameData.lookups = buildGameDataLookups(gameData)
    useGameDataStore.setState({ gameData })
    render(
      <TooltipProvider>
        <MemoryRouter>
          <BuildOverviewPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    await user.click(await screen.findByRole('button', { name: 'Choose equipment here' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Background starting equipment' }))
    await user.click(dialog.getByRole('button', { name: 'Apply current package' }))
    expect(dialog.getByText('Equipment choice resolved.')).toBeTruthy()
    expect(dialog.queryByText(/rules are unavailable/)).toBeNull()
  })

  test('shows one additional-content note on Overview until the exact rules return', async () => {
    const exact = useGameDataStore.getState().gameData!
    const other = { ...exact, races: exact.races.map((race) => ({ ...race, source: 'OTHER' })) }
    other.lookups = buildGameDataLookups(other)
    const character = useCharacterStore.getState().activeCharacter!
    const filteredCharacter = { ...character, allowedSources: ['OTHER'] }
    useCharacterStore.setState({ activeCharacter: filteredCharacter })
    useGameDataStore.setState({ gameData: other })
    render(
      <MemoryRouter>
        <BuildOverviewPage />
      </MemoryRouter>,
    )

    const note = () => screen.getByRole('complementary', { name: 'Unavailable saved content' })
    const initialNote = await screen.findByRole('complementary', {
      name: 'Unavailable saved content',
    })
    expect(within(initialNote).getByText('Additional content')).toBeTruthy()
    expect(note().textContent).toContain('Your choices are still saved')
    expect(
      screen.getAllByRole('complementary', { name: 'Unavailable saved content' }),
    ).toHaveLength(1)
    expect(screen.getByRole('heading', { name: filteredCharacter.name })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Setup items' })).toBeTruthy()
    await act(() => useGameDataStore.setState({ gameData: exact }))
    expect(screen.queryByRole('complementary', { name: 'Unavailable saved content' })).toBeNull()
    expect(useCharacterStore.getState().activeCharacter).toBe(filteredCharacter)
  })

  test('keeps equipment details source-qualified across catalog removal and restoration', async () => {
    const user = userEvent.setup()
    const base = useGameDataStore.getState().gameData!
    const first = {
      name: 'Review Relic',
      source: 'TEST',
      type: 'WO',
      entries: ['Exact review rules.'],
    }
    const other = { ...first, source: 'OTHER', entries: ['Other printing rules.'] }
    const publish = (includeExact: boolean) => {
      const data = { ...base, items: includeExact ? [first, other] : [other] }
      data.lookups = buildGameDataLookups(data)
      useGameDataStore.setState({ gameData: data })
    }
    publish(true)
    const current = useCharacterStore.getState().activeCharacter!
    const character = {
      ...current,
      equipment: [
        {
          id: 'exact-relic',
          name: first.name,
          source: first.source,
          type: 'WO',
          quantity: 1,
          equipped: true,
          description: 'Saved review fallback.',
        },
        {
          id: 'missing-relic',
          name: first.name,
          source: 'MISSING',
          type: 'WO',
          quantity: 1,
          equipped: false,
          description: 'Unavailable saved rules.',
        },
      ],
    }
    useCharacterStore.setState({ characters: [character], activeCharacter: character })
    const unchanged = JSON.stringify(character)
    render(
      <MemoryRouter initialEntries={['/build/overview']}>
        <BuildOverviewPage />
      </MemoryRouter>,
    )
    await user.click(await screen.findByRole('tab', { name: 'Equipment' }))
    await user.click(screen.getByRole('button', { name: /^Review Relic ×1, MISSING/ }))
    expect(screen.getByText('Unavailable saved rules.')).toBeTruthy()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: /^Review Relic ×1, TEST/ }))
    expect(screen.getByText('Exact review rules.')).toBeTruthy()
    expect(screen.queryByText('Other printing rules.')).toBeNull()
    await user.keyboard('{Escape}')
    await act(() => publish(false))
    await user.click(screen.getByRole('button', { name: /^Review Relic ×1, TEST/ }))
    expect(screen.queryByText('Exact review rules.')).toBeNull()
    expect(screen.getByText('Saved review fallback.')).toBeTruthy()
    expect(screen.queryByText('Other printing rules.')).toBeNull()
    await user.keyboard('{Escape}')
    await act(() => publish(true))
    await user.click(screen.getByRole('button', { name: /^Review Relic ×1, TEST/ }))
    expect(screen.getByText('Exact review rules.')).toBeTruthy()
    expect(JSON.stringify(useCharacterStore.getState().activeCharacter)).toBe(unchanged)
  })

  test('shows character details alongside readiness and preserves issue links', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/build/overview']}>
        <Routes>
          <Route path="/build/overview" element={<BuildOverviewPage />} />
          <Route path="/build/choices" element={<ProficiencyDestination />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Needs attention' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Test Character' })).toBeTruthy()
    const issues = within(screen.getByRole('list', { name: 'Setup items' }))
    const blocked = issues.getByRole('link', { name: /Finish Test language choice/i })
    expect(within(blocked).queryByText('Needs attention')).toBeNull()
    expect(issues.queryByText('Suggestion', { exact: true })).toBeNull()
    expect(blocked.querySelectorAll('svg')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: /View all .* actions/ }))
    const fullList = within(screen.getByRole('dialog', { name: 'Character setup' }))
    const suggestion = fullList.getByRole('link', { name: /Add a portrait/i })
    expect(within(suggestion).getByText('Suggestion')).toBeTruthy()
    expect(suggestion.querySelectorAll('svg')).toHaveLength(1)
    await user.keyboard('{Escape}')

    expect(screen.getByRole('tab', { name: 'Skills' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByRole('tabpanel', { name: 'Attacks & actions' })).toBeNull()
    await user.click(screen.getByRole('tab', { name: 'Attacks & actions' }))
    const action = screen.getByRole('button', { name: 'Test Manual Action' })
    expect(screen.queryByText('+4 to hit')).toBeNull()
    await user.hover(action)
    const preview = within(
      await screen.findByRole('dialog', { name: 'Test Manual Action preview' }),
    )
    expect(preview.getByText('+4 to hit')).toBeTruthy()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('tab', { name: 'Sources' }))
    expect(screen.getByText('Test Source').closest('li')?.textContent).toContain('TEST')
    expect(screen.queryByText('Rules & reminders')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Configure sources' })).toBeNull()

    await user.click(blocked)
    expect(screen.getByText('Proficiency destination')).toBeTruthy()
    const attention = new URLSearchParams(
      screen.getByTestId('destination-search').textContent ?? '',
    ).get('attention')
    expect(attention && JSON.parse(attention)).toEqual([
      'provenance',
      JSON.stringify(['background', 'test background', 'test']),
      'test-language-choice',
    ])
  })

  test('keeps required work in the preview when a suggestion precedes a blocker', async () => {
    const user = userEvent.setup()
    const character = useCharacterStore.getState().activeCharacter!
    const blockingIssues: CharacterReadinessIssue[] = [
      'Choose a class',
      'Finish point buy',
      'Choose a skill',
      'Restore unavailable equipment',
    ].map((title, index) => ({
      id: `blocking-${index}`,
      severity: 'blocking',
      section: 'equipment',
      title,
      explanation: 'This choice is required.',
      navigationTarget: '/equipment',
    }))
    const recommendation: CharacterReadinessIssue = {
      id: 'prepare-spells',
      severity: 'recommendation',
      section: 'spells',
      title: 'Prepare spells',
      explanation: 'This choice is optional.',
      navigationTarget: '/spells',
    }
    render(
      <MemoryRouter>
        <OverviewAttention
          character={character}
          background={undefined}
          readiness={{
            status: 'incomplete',
            issues: [...blockingIssues.slice(0, 3), recommendation, blockingIssues[3]],
            blockingIssues,
            recommendations: [recommendation],
          }}
        />
      </MemoryRouter>,
    )
    const preview = within(screen.getByRole('list', { name: 'Setup items' }))
    expect(preview.getAllByRole('link')).toHaveLength(3)
    expect(preview.getByRole('link', { name: /Choose a skill/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Prepare spells/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'View all 5 actions' }))
    const complete = within(screen.getByRole('dialog', { name: 'Character setup' }))
    expect(complete.getByRole('link', { name: /Restore unavailable equipment/ })).toBeTruthy()
    expect(complete.getByRole('link', { name: /Prepare spells/ })).toBeTruthy()
  })

  function renderCharacterSnapshot() {
    const gameData = useGameDataStore.getState().gameData!
    const wizardData = makeBundledClassCastingLayer('class/class-wizard.json')
    const enrichedData = {
      ...gameData,
      classes: [...gameData.classes, ...wizardData.classes],
      classCastingSources: wizardData.classCastingSources,
      organizations: [
        {
          name: 'The Harpers',
          source: 'TEST',
          description: 'A secret network of allies.',
          imagePath: 'assets/images/harpers.png',
        },
      ],
      feats: [{ name: 'Alert', source: 'TEST', entries: ['Always ready for danger.'] }],
      classFeatures: [
        ...wizardData.classFeatures,
        {
          name: 'Second Wind',
          source: 'TEST',
          entries: ['Full feature details remain visible without truncation.'],
        },
      ],
      spells: [makeSpellFixture({ source: 'TEST', entries: ['Three glowing darts.'] })],
      items: [
        { name: 'Magic Wand', source: 'TEST', type: 'WD', weight: 1, entries: ['A carved wand.'] },
        { name: 'Choice Relic', source: 'TEST', type: 'W', entries: ['A chosen relic.'] },
        {
          name: 'Longsword',
          source: 'TEST',
          type: 'M',
          dmg1: '1d8',
          entries: ['Catalog sword rules.'],
        },
      ],
    }
    enrichedData.lookups = buildGameDataLookups(enrichedData)
    useGameDataStore.setState({ gameData: enrichedData })

    const current = useCharacterStore.getState().activeCharacter!
    const character = {
      ...current,
      classProgression: [...current.classProgression, { name: 'Wizard', source: 'PHB', levels: 1 }],
      allowedSources: [...(current.allowedSources ?? []), 'PHB'],
      portrait: 'assets/images/characters/placeholder_char_card.jpg',
      hitPoints: { current: 7, temporary: 3 },
      details: {
        personality: 'Secret backstory should stay off the overview.',
        organizationSelectionKey: 'The Harpers|TEST',
      },
      proficiencies: {
        ...current.proficiencies,
        skills: ['perception', 'investigation'],
        expertise: ['investigation'],
        weapons: ['{@item Longsword|test|longswords}'],
        languages: ['Common'],
        tools: ["thieves' tools", 'disguise kit'],
      },
      features: [
        {
          id: 'feature-1',
          name: 'Second Wind',
          source: 'TEST',
          description: '',
        },
      ],
      feats: [{ id: 'feat-1', name: 'Alert', source: 'TEST', description: '' }],
      equipment: [
        {
          id: 'test-sword',
          name: 'Longsword',
          source: 'TEST',
          type: 'M',
          dmg1: '1d8',
          quantity: 1,
          equipped: false,
          description: 'Player-written sword description.',
        },
        {
          id: 'item-1',
          name: 'Magic Wand',
          source: 'TEST',
          type: 'WD',
          rarity: 'none',
          quantity: 1,
          equipped: true,
        },
      ],
      conditions: ['Poisoned'],
      classChoiceSelections: [
        {
          choiceId: 'choice-1',
          label: 'Fighting Style',
          kind: 'class-feature' as const,
          className: 'Test Class',
          classSource: 'TEST',
          classLevel: 1,
          selected: [],
        },
        {
          choiceId: 'choice-2',
          label: 'Relic choice',
          kind: 'item' as const,
          className: 'Test Class',
          classSource: 'TEST',
          classLevel: 1,
          selected: [
            { entityType: 'item' as const, name: 'Choice Relic', source: 'TEST', slotLevel: 1 },
          ],
        },
      ],
      spells: {
        ...current.spells,
        spellSlots: { 1: { max: 2, used: 1 } },
        spellProfiles: current.spells.spellProfiles.map((profile) =>
          profile.type === 'special'
            ? { ...profile, spellsKnown: ['Magic Missile|TEST'] }
            : profile,
        ),
      },
    }
    useCharacterStore.setState({ characters: [character], activeCharacter: character })

    render(
      <MemoryRouter initialEntries={['/build/overview']}>
        <BuildOverviewPage />
      </MemoryRouter>,
    )

    return character
  }

  test('shows the character snapshot and exposes stats and traits for review', async () => {
    const user = userEvent.setup()
    renderCharacterSnapshot()
    const portrait = screen.getByRole('img', {
      name: 'Test Character portrait',
    }) as HTMLImageElement
    expect(portrait.className).toContain('object-cover')
    expect(portrait.style.transform).toBe('')
    expect(portrait.style.objectPosition).toBe('')
    expect(screen.queryByText('Current HP')).toBeNull()
    expect(screen.queryByText('Temp HP')).toBeNull()
    const summary = within(screen.getByRole('region', { name: 'Character overview' }))
    expect(summary.queryByText('Passive checks')).toBeNull()
    expect(summary.getByText('Passive Perception').nextElementSibling?.textContent).toBe('12')
    const skills = within(await screen.findByRole('tabpanel', { name: 'Skills' }))
    expect(skills.queryByRole('region', { name: 'Passive checks' })).toBeNull()
    const tools = within(skills.getByRole('region', { name: 'Tools' }))
    expect(tools.getByText("Thieves' Tools, Disguise Kit")).toBeTruthy()
    await user.click(skills.getByRole('button', { name: 'longswords' }))
    expect(
      within(screen.getByRole('dialog', { name: 'Longsword preview' })).getByText(
        'Catalog sword rules.',
      ),
    ).toBeTruthy()
    await user.keyboard('{Escape}')
    const armorCard = screen.getByText('Armor Class', { exact: true }).parentElement!
    const hpCard = screen.getByText('Max HP', { exact: true }).parentElement!
    expect(armorCard.nextElementSibling).toBe(hpCard)
    expect(within(armorCard).queryByRole('button')).toBeNull()
    expect(within(hpCard).queryByRole('button')).toBeNull()
    const manualAdjustments = within(
      await screen.findByRole('complementary', { name: 'Manual Adjustments' }),
    )
    expect(manualAdjustments.queryByRole('tablist')).toBeNull()
    const stats = manualAdjustments
    const armorButton = stats.getByRole('button', { name: 'Manage Armor Class' })
    const hpButton = stats.getByRole('button', { name: 'Manage Hit Points' })
    const movementButton = stats.getByRole('button', { name: 'Manage Movement' })
    await user.click(armorButton)
    expect(screen.getByRole('dialog', { name: 'Manage Armor Class' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(armorButton)
    await user.click(hpButton)
    const hp = within(screen.getByRole('dialog', { name: 'Manage Hit Points' }))
    expect((hp.getByLabelText('Current HP') as HTMLInputElement).value).toBe('7')
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(hpButton)
    await user.click(movementButton)
    expect(screen.getByRole('dialog', { name: 'Manage Movement' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(movementButton)
    expect(screen.getByText('◆ Expertise · ● Proficient')).toBeTruthy()
    expect(screen.getByText('Common')).toBeTruthy()
    expect(screen.queryByText(/Secret backstory/)).toBeNull()
    expect(screen.getAllByRole('tablist', { name: 'Character detail sections' })).toHaveLength(1)
    expect(screen.queryByRole('tabpanel', { name: 'Traits' })).toBeNull()
    await user.click(screen.getByRole('tab', { name: 'Traits' }))
    const featureSection = screen.getByRole('tabpanel', { name: 'Traits' })
    expect(screen.queryByText('Full feature details remain visible without truncation.')).toBeNull()
    await user.click(within(featureSection).getByRole('button', { name: 'Second Wind' }))
    expect(screen.getByText('Full feature details remain visible without truncation.')).toBeTruthy()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Fighting Style' }))
    expect(screen.getByText('No option selected.')).toBeTruthy()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Relic choice' }))
    expect(screen.getByText('A chosen relic.')).toBeTruthy()
    await user.keyboard('{Escape}')
  })

  test('shows source rules and contextual facts for feats, spells, attacks and inventory', async () => {
    const user = userEvent.setup()
    renderCharacterSnapshot()
    await user.click(await screen.findByRole('tab', { name: 'Feats' }))
    expect(screen.getByRole('heading', { name: 'Optional Features' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Alert' }))
    expect(screen.getByText('Always ready for danger.')).toBeTruthy()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('tab', { name: 'Spells' }))
    const spellPanel = within(screen.getByRole('tabpanel', { name: 'Spells' }))
    expect(spellPanel.getByText('Wizard', { exact: true }).classList.contains('text-accent')).toBe(
      true,
    )
    expect(spellPanel.getByRole('heading', { name: 'Spell slots' })).toBeTruthy()
    expect(spellPanel.getByText('Level 1: 2', { exact: true })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Magic Missile' }))
    expect(screen.getByText('Three glowing darts.')).toBeTruthy()
    await user.keyboard('{Escape}')
    const attacksHeading = screen.getByRole('tab', { name: 'Attacks & actions' })
    await user.click(attacksHeading)
    const attacks = within(screen.getByRole('tabpanel', { name: 'Attacks & actions' }))
    expect(attacks.queryByText('Magic Missile')).toBeNull()
    await user.click(attacks.getByRole('button', { name: 'Longsword' }))
    const weapon = within(screen.getByRole('dialog', { name: 'Longsword preview' }))
    expect(weapon.getByText('Catalog sword rules.')).toBeTruthy()
    expect(weapon.queryByText(/to hit|Player-written sword description|Not equipped/)).toBeNull()
    await user.keyboard('{Escape}')
    expect(attacks.queryByText('Test action description.')).toBeNull()
    await user.click(attacks.getByRole('button', { name: 'Test Manual Action' }))
    expect(screen.getByText('Test action description.')).toBeTruthy()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('tab', { name: 'Equipment' }))
    expect(screen.getByRole('heading', { name: 'Inventory' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Currency' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Magic Wand ×1' }))
    expect(screen.getByText('A carved wand.')).toBeTruthy()
    expect(screen.getByText('1 lb each')).toBeTruthy()
    expect(
      within(screen.getByRole('dialog', { name: 'Magic Wand ×1 preview' })).queryByText('None'),
    ).toBeNull()
    await user.keyboard('{Escape}')
  })

  test('shows resources and preserves overview previews when their source is unavailable', async () => {
    const user = userEvent.setup()
    const character = renderCharacterSnapshot()
    await user.click(await screen.findByRole('tab', { name: 'Resources' }))
    const resources = within(screen.getByRole('tabpanel', { name: 'Resources' }))
    const passives = within(resources.getByRole('region', { name: 'Passive checks' }))
    expect(passives.getAllByRole('term').map((term) => term.textContent)).toEqual([
      'Perception',
      'Investigation',
      'Insight',
    ])
    expect(passives.getAllByRole('definition').map((definition) => definition.textContent)).toEqual(
      ['12', '15', '10'],
    )
    expect(screen.queryByRole('heading', { name: 'Spell slots' })).toBeNull()
    expect(screen.getByText('Poisoned')).toBeTruthy()
    const hitDice = resources.getByRole('heading', { name: 'Hit dice' })
    const conditions = resources.getByRole('heading', { name: 'Conditions' })
    expect(hitDice.closest('section')?.nextElementSibling).toBe(conditions.closest('section'))
    expect(screen.queryByText('Organization')).toBeNull()
    expect(screen.queryByText('Spend a use to focus.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Test Focus' }))
    const resource = within(screen.getByRole('dialog', { name: 'Test Focus preview' }))
    expect(resource.queryByText(/2\/2 available/)).toBeNull()
    expect(resource.getByText('Spend a use to focus.')).toBeTruthy()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('tab', { name: 'Sources' }))
    expect(screen.getByRole('heading', { name: 'Content' })).toBeTruthy()

    const restrictedCharacter = { ...character, allowedSources: ['OTHER'] }
    await act(() => {
      useCharacterStore.setState({
        activeCharacter: restrictedCharacter,
        characters: [restrictedCharacter],
      })
    })
    for (const [tab, name, description] of [
      ['Feats', 'Alert', 'Always ready for danger.'],
      ['Spells', 'Magic Missile', 'Three glowing darts.'],
      ['Equipment', 'Magic Wand ×1', 'A carved wand.'],
    ]) {
      await user.click(screen.getByRole('tab', { name: tab }))
      await user.click(screen.getByRole('button', { name }))
      const preview = within(await screen.findByRole('dialog', { name: `${name} preview` }))
      expect(preview.getByText(/Source unavailable/)).toBeTruthy()
      expect(preview.getByText(description)).toBeTruthy()
      await user.keyboard('{Escape}')
    }
  })

  test('uses earned rules for table and prose class resources, with a fallback if rules are missing', async () => {
    const user = userEvent.setup()
    const data = useGameDataStore.getState().gameData!
    const gameData = {
      ...data,
      classes: parseClasses(fighterRules) as Class5e[],
      classFeatures: parseClassFeatures(fighterRules) as ClassFeature[],
    }
    gameData.lookups = buildGameDataLookups(gameData)
    useGameDataStore.setState({ gameData })
    const current = useCharacterStore.getState().activeCharacter!
    const character = {
      ...current,
      originSystem: '2024' as const,
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 2 }],
      classResources: { 'fighter-second-wind': 0 },
      allowedSources: ['PHB', 'XPHB', 'TEST'],
    }
    useCharacterStore.setState({ activeCharacter: character, characters: [character] })

    render(
      <MemoryRouter>
        <BuildOverviewPage />
      </MemoryRouter>,
    )

    await user.click(await screen.findByRole('tab', { name: 'Resources' }))
    await user.click(screen.getByRole('button', { name: 'Second Wind' }))
    const preview = within(screen.getByRole('dialog', { name: 'Second Wind preview' }))
    expect(preview.getByText(/Second Wind column of the Fighter Features table/)).toBeTruthy()
    expect(preview.queryByText(/0\/2 available/)).toBeNull()
    await user.keyboard('{Escape}')

    const actionSurge = screen.getByRole('button', { name: 'Action Surge' })
    await user.click(actionSurge)
    const surgePreview = within(screen.getByRole('dialog', { name: 'Action Surge preview' }))
    expect(surgePreview.getByText(/You can push yourself beyond your normal limits/)).toBeTruthy()
    expect(surgePreview.getByText('Magic')).toBeTruthy()
    await user.keyboard('{Escape}')

    const missingDocument = {
      ...fighterRules,
      classFeature: fighterRules.classFeature.filter(
        (feature) => feature.name !== 'Action Surge' || feature.source !== 'XPHB',
      ),
    }
    const missingRule = {
      ...gameData,
      classes: parseClasses(missingDocument) as Class5e[],
      classFeatures: parseClassFeatures(missingDocument) as ClassFeature[],
    }
    missingRule.lookups = buildGameDataLookups(missingRule)
    await act(() => useGameDataStore.setState({ gameData: missingRule }))
    await user.click(screen.getByRole('button', { name: 'Action Surge' }))
    const fallback = within(screen.getByRole('dialog', { name: 'Action Surge preview' }))
    expect(fallback.queryByText('Magic')).toBeNull()
    expect(fallback.getByText('Restores all uses on a short or long rest')).toBeTruthy()
  })

  test.each([
    ['2014', 'PHB'],
    ['2024', 'XPHB'],
  ] as const)('retains loaded subclass-choice details when their source is disabled and re-enabled for %s', async (originSystem, classSource) => {
    const feature = {
      name: 'Scholar Option',
      source: 'SUPP',
      level: 3,
      className: 'Wizard',
      classSource,
      subclassShortName: 'Scholar',
      subclassSource: 'SUPP',
      entries: ['Retained subclass option details.'],
    }
    const classData = makeClassFixture({
      source: classSource,
      subclasses: [
        {
          name: 'Scholar',
          shortName: 'Scholar',
          source: 'SUPP',
          className: 'Wizard',
          classSource,
          subclassFeatures: [feature],
        },
      ],
    })
    const data = makeGameDataFixture({
      classes: [classData],
      sources: [
        { name: 'Player Handbook', abbreviation: classSource, group: 'core' },
        { name: 'Supplement', abbreviation: 'SUPP', group: 'supplement' },
      ],
    })
    data.lookups = buildGameDataLookups(data)
    useGameDataStore.setState({ gameData: data })
    const character = makeCharacterFixture({
      originSystem,
      allowedSources: [classSource, 'SUPP'],
      classProgression: [
        {
          name: 'Wizard',
          source: classSource,
          levels: 3,
          subclass: 'Scholar',
          subclassSource: 'SUPP',
        },
      ],
      classChoiceSelections: [
        {
          choiceId: 'scholar-option',
          label: 'Scholar Choice',
          kind: 'subclass-feature',
          className: 'Wizard',
          classSource,
          classLevel: 3,
          subclassName: 'Scholar',
          subclassSource: 'SUPP',
          selected: [
            {
              entityType: 'subclassFeature',
              name: 'Scholar Option',
              source: 'SUPP',
              ref: `Scholar Option|Wizard|${classSource}|Scholar|SUPP|3|SUPP`,
              slotLevel: 3,
            },
            {
              entityType: 'subclassFeature',
              name: 'Unloaded Option',
              source: 'SUPP',
              ref: `Unloaded Option|Wizard|${classSource}|Scholar|SUPP|3|SUPP`,
              slotLevel: 3,
            },
          ],
        },
      ],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
    render(
      <MemoryRouter initialEntries={['/build/overview']}>
        <BuildOverviewPage />
      </MemoryRouter>,
    )
    const summary = within(screen.getByRole('region', { name: 'Character overview' }))
    expect(summary.getByText('Wizard (Scholar)').parentElement?.textContent).toBe(
      'Level 3 · Human · Wizard (Scholar)',
    )
    fireEvent.keyDown(await screen.findByRole('tab', { name: 'Traits' }), { key: 'Enter' })
    const inspect = (restricted: boolean) => {
      fireEvent.click(screen.getByRole('button', { name: 'Scholar Choice' }))
      const preview = within(screen.getByRole('dialog', { name: 'Scholar Choice preview' }))
      expect(preview.getByText('Scholar Option (SUPP)')).toBeTruthy()
      expect(preview.getByText('Unloaded Option (SUPP)')).toBeTruthy()
      expect(preview.getByText('Retained subclass option details.')).toBeTruthy()
      expect(preview.getAllByText('Unresolved source')).toHaveLength(1)
      expect(!!preview.queryByText('Source unavailable')).toBe(restricted)
      fireEvent.keyDown(document.body, { key: 'Escape' })
    }
    inspect(false)
    await act(() => {
      const restricted = { ...character, allowedSources: [] }
      useCharacterStore.setState({ characters: [restricted], activeCharacter: restricted })
    })
    inspect(true)
    expect(useCharacterStore.getState().activeCharacter?.classChoiceSelections).toEqual(
      character.classChoiceSelections,
    )
    await act(() => {
      useCharacterStore.setState({ characters: [character], activeCharacter: character })
    })
    inspect(false)
    expect(useGameDataStore.getState().gameData).toBe(data)
  })
})

function ProficiencyDestination() {
  const location = useLocation()
  return (
    <div>
      Proficiency destination
      <span data-testid="destination-search">{location.search}</span>
    </div>
  )
}
