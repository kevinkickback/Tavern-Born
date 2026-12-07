import { readFileSync } from 'node:fs'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { buildClassLookup, buildGameDataLookups, buildSpellLookup } from '@/lib/5etools/lookups'
import { parseBackgrounds, parseFeats } from '@/lib/5etools/parsers/basic'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  replaceBonusFeatSelectionsCommand,
  replaceFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import { addGrant, makeSourceTag } from '@/lib/provenance'
import { restoreDismissedConfirmations } from '@/lib/storage/hints'
import { FeatsPage } from '@/pages/feats/FeatsPage'
import { useFeatsPageController } from '@/pages/feats/hooks/useFeatsPageController'
import { emptyProvenance, useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Class5e, ClassFeature, Feat5e, GameData, Race5e, Spell5e } from '@/types/5etools'
import type { FeatOptionSelections } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { makeNativeRacialCharacter } from '../fixtures/nativeRacialCharacter'

const skilledSources = JSON.parse(
  readFileSync('tests/fixtures/skilledFeatSources.json', 'utf8'),
) as Feat5e[]
const configurableFeat = skilledSources.find((feat) => feat.source === 'PHB')!
const configurableFeat2024 = skilledSources.find((feat) => feat.source === 'XPHB')!

const readBundled = (name: string) =>
  JSON.parse(readFileSync(`resources/srd/data/${name}.json`, 'utf8'))
const magicInitiate = parseFeats(readBundled('feats')).find(
  ({ name, source }) => name === 'Magic Initiate' && source === 'XPHB',
)!
const acolyte = (parseBackgrounds(readBundled('backgrounds')) as GameData['backgrounds']).find(
  ({ name, source }) => name === 'Acolyte' && source === 'XPHB',
)!
const initiateSpells = parseSpells(
  readBundled('spells/spells-xphb').spell.filter(({ name }: { name: string }) =>
    ['Guidance', 'Light', 'Bless'].includes(name),
  ),
  { sourceLookup: readBundled('generated/gendata-spell-source-lookup') },
) as Spell5e[]
const skilledChoices = { skills: ['Arcana', 'History', 'Survival'] }
const clericChoices = {
  spellcastingClass: 'Cleric Spells',
  spellcastingAbility: 'wis' as const,
  spells: ['Guidance|XPHB', 'Light|XPHB', 'Bless|XPHB'],
}

let rawFeatLookup: Record<string, Feat5e> = {}
let boonData: { classes: Class5e[]; classFeatures: ClassFeature[]; feats: Feat5e[] } | undefined

vi.mock('@/hooks/data/useFilteredGameData', () => ({
  useFilteredGameData: () => ({
    feats: [configurableFeat, configurableFeat2024, magicInitiate, ...(boonData?.feats ?? [])],
    spells: initiateSpells,
    classes: boonData?.classes ?? [],
    classFeatures: boonData?.classFeatures ?? [],
    items: [],
    itemsBase: [],
  }),
}))

vi.mock('@/hooks/data/useGameData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/data/useGameData')>()),
  useClassLookup: () => buildClassLookup(boonData?.classes ?? []),
  useFeatLookup: () => rawFeatLookup,
  useSpellLookup: () => buildSpellLookup(initiateSpells),
}))

vi.mock('@/hooks/ui/useAnchoredHintPosition', () => ({
  useAnchoredHintPosition: ({ enabled }: { enabled: boolean }) =>
    enabled ? { reference: document.body, gap: 12, placement: 'bottom' } : null,
}))

vi.mock('@/components/modals/FeatSelectionModal', () => ({
  FeatSelectionModal: ({
    open,
    maxSelections,
    onConfirm,
  }: {
    open: boolean
    maxSelections: number
    onConfirm: (feats: Feat5e[]) => void
  }) =>
    open ? (
      <div role="dialog" aria-label="Select bonus feat" data-max-selections={maxSelections}>
        <button type="button" onClick={() => onConfirm([configurableFeat])}>
          Select Skilled
        </button>
      </div>
    ) : null,
}))

vi.mock('@/components/modals/FeatOptionsModal', () => ({
  FeatOptionsModal: ({
    feat,
    fixedSpellcastingClass,
    onFinish,
  }: {
    feat: Feat5e
    fixedSpellcastingClass?: string
    onFinish: (selections: FeatOptionSelections) => void
  }) => (
    <div role="dialog" aria-label={`Configure ${feat.name}`}>
      {fixedSpellcastingClass && <span>{fixedSpellcastingClass}</span>}
      <button
        type="button"
        onClick={() =>
          onFinish(
            !fixedSpellcastingClass
              ? skilledChoices
              : feat.source === 'XPHB'
                ? clericChoices
                : { spellcastingClass: fixedSpellcastingClass },
          )
        }
      >
        Finish Setup
      </button>
    </div>
  ),
}))

describe('FeatsPage bonus feat configuration', () => {
  test.each([
    'fixed',
    'class',
    'choice',
  ] as const)('editing a %s copy loads only that owner’s saved setup', (owner) => {
    const feat = { id: 'chosen', name: 'Skilled', source: 'PHB', description: '' }
    const character = makeCharacterFixture({
      feats: [{ ...feat, options: { skills: ['Arcana'] } }],
      fixedFeatOptions: { 'skilled|phb|': { skills: ['Stealth'] } },
      classFeatChoices: [
        {
          id: 'class',
          className: 'Fighter',
          classSource: 'PHB',
          progressionName: 'Training',
          categories: [],
          feats: [{ ...feat, options: { skills: ['History'] } }],
        },
      ],
      provenance: {
        ...emptyProvenance(),
        choices: [
          {
            id: 'choice',
            domain: 'feats',
            sourceTag: makeSourceTag('race', 'Human', 'placeholder', 'PHB'),
            chooseCount: 1,
            optionPool: [],
            selected: ['Skilled'],
            status: 'resolved',
            selectedRefs: [{ name: 'Skilled', source: 'PHB', options: { skills: ['Nature'] } }],
          },
        ],
      },
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacter: character,
      activeCharacterId: character.id,
    })
    const { result } = renderHook(() => useFeatsPageController(), {
      wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter>,
    })
    act(() =>
      result.current.handleEditSetup(
        'Skilled',
        'PHB',
        undefined,
        owner === 'choice' ? 'choice' : undefined,
        owner === 'class' ? 'class' : undefined,
        owner === 'fixed',
      ),
    )
    expect(result.current.featEditCandidate?.priorOptions).toEqual({
      skills: [owner === 'fixed' ? 'Stealth' : owner === 'class' ? 'History' : 'Nature'],
    })
    act(() => result.current.setFeatEditCandidate(null))
    act(() =>
      result.current.handleEditSetup(
        'Skilled',
        'PHB',
        owner === 'fixed' ? 'unconfigured' : undefined,
        owner === 'choice' ? 'missing-choice' : undefined,
        owner === 'class' ? 'missing-class' : undefined,
        owner === 'fixed',
      ),
    )
    expect(result.current.featEditCandidate).toBeNull()
  })

  const renderPage = (initialEntry = '/feats') =>
    render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <FeatsPage />
      </MemoryRouter>,
    )

  beforeEach(() => {
    restoreDismissedConfirmations()
    rawFeatLookup = {}
    const character = makeCharacterFixture({ specialFeats: [] })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
  })

  test('displays contextual fixed-grant owners while retaining canonical row keys and character state', () => {
    const child = { name: 'High', source: 'PHB', feats: [{ 'skilled|phb': true }] } as Race5e
    const parent = { name: 'Elf', source: 'PHB', subraces: [child] } as Race5e
    const character = characterPersistenceSchema.parse(makeNativeRacialCharacter(parent, child))
    useCharacterStore.setState({
      activeCharacter: character,
      activeCharacterId: character.id,
      isActiveCharacterDirty: false,
    })
    const before = JSON.stringify(character)
    const { result, unmount } = renderHook(() => useFeatsPageController(), {
      wrapper: MemoryRouter,
    })
    expect(result.current.racialFixedFeats[0]).toMatchObject({
      sourceLabel: 'subrace: High',
      sourceDisplayLabel: 'subrace: Elf (High)',
    })
    unmount()
    renderPage('/feats?view=character')
    expect(screen.getAllByText(/subrace: Elf \(High\)/).length).toBeGreaterThan(0)
    expect(useCharacterStore.getState().activeCharacter).toBe(character)
    expect(JSON.stringify(character)).toBe(before)
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
  })

  afterEach(() => {
    cleanup()
    useGameDataStore.setState({ gameData: null })
    vi.clearAllMocks()
  })

  test('automatically configures a newly selected bonus feat', () => {
    useGameDataStore.setState({ gameData: makeGameDataFixture({ feats: [configurableFeat] }) })
    renderPage()

    expect(screen.queryByRole('tab', { name: /Needs Setup/ })).toBeNull()
    const addBonusFeat = screen.getByRole('button', { name: 'Add bonus feats' })
    expect(addBonusFeat.className).toContain('bg-primary')
    fireEvent.click(addBonusFeat)
    expect(
      screen.getByRole('dialog', { name: 'Select bonus feat' }).getAttribute('data-max-selections'),
    ).toBe('Infinity')
    fireEvent.click(screen.getByRole('button', { name: 'Select Skilled' }))

    expect(screen.queryByRole('dialog', { name: 'Select bonus feat' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Configure Skilled' })).toBeTruthy()

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Finish Setup' }))
    })

    expect(useCharacterStore.getState().activeCharacter?.specialFeats?.[0].options).toEqual(
      skilledChoices,
    )
    expect(screen.getByRole('button', { name: 'Edit feat options' }).className).toContain(
      'border-accent/40',
    )
  })

  test('an open bonus picker cannot discard a bonus feat saved after it opened', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add bonus feats' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Select bonus feat' }))
    const character = useCharacterStore.getState().activeCharacter!
    const updated = applyCharacterCommandResult(
      character,
      replaceBonusFeatSelectionsCommand(character, character.provenance, [configurableFeat2024]),
    )
    act(() => {
      useCharacterStore.setState({ activeCharacter: updated })
    })
    fireEvent.click(dialog.getByRole('button', { name: 'Select Skilled' }))
    expect(useCharacterStore.getState().activeCharacter).toBe(updated)
    expect(screen.queryByRole('dialog', { name: 'Select bonus feat' })).toBeNull()
  })

  test('uses accent Edit feat options buttons for character and bonus feats', () => {
    const configuredFeat = {
      id: 'skilled-phb',
      name: 'Skilled',
      source: 'PHB',
      description: '',
      options: skilledChoices,
    }
    const character = makeCharacterFixture({
      feats: [configuredFeat],
      specialFeats: [{ ...configuredFeat, id: 'bonus-skilled-phb' }],
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    renderPage()

    const editButtons = screen.getAllByRole('button', { name: 'Edit feat options' })
    expect(editButtons).toHaveLength(2)
    for (const button of editButtons) {
      expect(button.className).toContain('border-accent/40')
      expect(button.className).toContain('text-accent')
      expect(button.getAttribute('data-feat-edit-setup-btn')).toBe('true')
    }
    const manageBonusFeats = screen.getByRole('button', { name: 'Manage bonus feats' })
    expect(manageBonusFeats.className).toContain('bg-primary')
    expect(
      manageBonusFeats
        .closest('header')
        ?.contains(screen.getByRole('tablist', { name: 'Feat view' })),
    ).toBe(true)
    expect(
      within(screen.getByRole('status')).getByRole('button', { name: 'Dismiss hint' }),
    ).toBeTruthy()
  })

  test('resolves and configures a parameterized fixed background feat', async () => {
    const data = makeGameDataFixture({
      feats: [magicInitiate],
      backgrounds: [acolyte],
      spells: initiateSpells,
    })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    const provenance = emptyProvenance()
    provenance.feats['magic initiate'] = [
      {
        sourceType: 'background',
        sourceName: 'Acolyte',
        sourceRef: 'XPHB',
        grantSource: 'XPHB',
        grantType: 'fixed',
        grantVariant: 'cleric',
        label: 'Acolyte',
      },
    ]
    const character = makeCharacterFixture({
      provenance,
      originSystem: '2024',
      background: 'Acolyte',
      backgroundSource: 'XPHB',
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    renderPage('/feats?view=character&feat=Magic+Initiate&source=XPHB&focus=feat')

    expect(screen.getByRole('tab', { name: 'Feats' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getAllByText('You gain the following benefits.').length).toBeGreaterThan(0)
    expect(screen.getByText(/· Cleric$/)).toBeTruthy()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Select Magic Initiate' }).parentElement?.className,
      ).toContain('animate-route-focus'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Complete setup' }))
    expect(screen.getByRole('dialog', { name: 'Configure Magic Initiate' }).textContent).toContain(
      'Cleric Spells',
    )

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Finish Setup' }))
    })

    expect(
      useCharacterStore.getState().activeCharacter?.fixedFeatOptions?.[
        'magic initiate|xphb|cleric'
      ],
    ).toEqual(clericChoices)
  })

  test.each([
    'choice',
    'fixed',
  ] as const)('selects just one retained %s feat when two owners have the same name and no printing', (grantType) => {
    const character = makeCharacterFixture()
    const providers = [
      makeSourceTag('race', character.race, grantType, character.raceSource),
      makeSourceTag('background', character.background, grantType, character.backgroundSource),
    ]
    const provenance = emptyProvenance()
    if (grantType === 'choice') {
      provenance.choices = providers.map((sourceTag) => ({
        id: `${sourceTag.sourceType}-training`,
        domain: 'feats',
        sourceTag,
        chooseCount: 1,
        optionPool: [],
        selected: ['Training'],
        status: 'resolved',
      }))
    }
    const withGrants = providers.reduce(
      (ledger, sourceTag) =>
        addGrant(
          ledger,
          'feats',
          'Training',
          grantType === 'fixed' ? { ...sourceTag, grantSource: '' } : sourceTag,
        ),
      provenance,
    )
    const saved = characterPersistenceSchema.parse({ ...character, provenance: withGrants })
    useCharacterStore.setState({
      characters: [saved],
      activeCharacterId: saved.id,
      activeCharacter: saved,
    })
    renderPage()

    const tiles = screen.getAllByRole('button', { name: /^Select Training$/i })
    expect(tiles.map((tile) => tile.getAttribute('aria-pressed'))).toEqual(['true', 'false'])
    fireEvent.click(tiles[1])
    expect(tiles.map((tile) => tile.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
    expect(screen.getByText('No description available.')).toBeTruthy()
  })

  test('selects and removes regular feats by name and source', () => {
    const initial = makeCharacterFixture()
    const selected = replaceFeatSelectionsCommand(initial, initial.provenance, [
      configurableFeat,
      configurableFeat2024,
    ])
    const character = characterPersistenceSchema.parse({
      ...initial,
      ...selected.characterPatch,
      provenance: selected.provenanceUpdate,
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    renderPage()

    const selectButtons = screen.getAllByRole('button', { name: 'Select Skilled' })
    expect(selectButtons[0].getAttribute('aria-pressed')).toBe('true')
    expect(selectButtons[1].getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(selectButtons[1])
    expect(selectButtons[0].getAttribute('aria-pressed')).toBe('false')
    expect(selectButtons[1].getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByText('XPHB').length).toBeGreaterThan(0)

    const removeButtons = screen.getAllByRole('button', { name: 'Remove Skilled' })
    fireEvent.click(removeButtons[0])
    const dialog = () => within(screen.getByRole('alertdialog', { name: 'Remove Skilled?' }))
    fireEvent.click(dialog().getByRole('checkbox', { name: 'Don’t warn me again' }))
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }))
    expect(useCharacterStore.getState().activeCharacter?.feats).toHaveLength(2)
    fireEvent.click(removeButtons[0])
    const skip = dialog().getByRole('checkbox', { name: 'Don’t warn me again' })
    expect(skip.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(skip)
    fireEvent.click(dialog().getByRole('button', { name: 'Remove feat' }))
    expect(useCharacterStore.getState().activeCharacter?.feats).toEqual([
      expect.objectContaining({ name: 'Skilled', source: 'XPHB' }),
    ])
    expect(
      screen.getByRole('button', { name: 'Select Skilled' }).getAttribute('aria-pressed'),
    ).toBe('true')
    expect(screen.getByText('You can take this feat more than once.')).toBeTruthy()
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Remove Skilled' })))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.queryByText('You can take this feat more than once.')).toBeNull()
  })

  test('keeps a missing fixed source and its saved options without offering another printing', () => {
    const provenance = emptyProvenance()
    provenance.feats['magic initiate'] = [
      {
        sourceType: 'background',
        sourceName: 'Acolyte',
        sourceRef: 'XPHB',
        grantSource: 'MISSING',
        grantType: 'fixed',
        grantVariant: 'cleric',
        label: 'Acolyte',
      },
    ]
    const character = makeCharacterFixture({
      provenance,
      originSystem: '2024',
      background: 'Acolyte',
      backgroundSource: 'XPHB',
      fixedFeatOptions: { 'magic initiate|missing|cleric': { spellcastingClass: 'Cleric Spells' } },
    })
    useCharacterStore.setState({
      activeCharacter: character,
      activeCharacterId: character.id,
      characters: [character],
    })
    renderPage('/feats?view=character')
    expect(screen.getAllByText('Feat data unavailable')).toHaveLength(2)
    expect(screen.getByText('MISSING')).toBeTruthy()
    expect(screen.getByText(/· Cleric$/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Complete setup' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit feat options' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Select magic initiate' }))
    expect(screen.queryByText('Prerequisites met')).toBeNull()
    expect(screen.queryByText('Prerequisites unmet')).toBeNull()
    expect(useCharacterStore.getState().activeCharacter).toEqual(character)
  })

  test('configures the exact raw fixed feat hidden from the selection catalog', () => {
    rawFeatLookup = { 'Magic Initiate|OTHER': { ...magicInitiate, source: 'OTHER' } }
    const provenance = emptyProvenance()
    provenance.feats['magic initiate'] = [
      {
        sourceType: 'background',
        sourceName: 'Acolyte',
        sourceRef: 'XPHB',
        grantSource: 'OTHER',
        grantType: 'fixed',
        grantVariant: 'cleric',
        label: 'Acolyte',
      },
    ]
    const character = makeCharacterFixture({
      provenance,
      originSystem: '2024',
      background: 'Acolyte',
      backgroundSource: 'XPHB',
    })
    useCharacterStore.setState({
      activeCharacter: character,
      activeCharacterId: character.id,
      characters: [character],
    })
    renderPage('/feats?view=character&feat=Magic+Initiate&source=OTHER&focus=feat')
    fireEvent.click(screen.getByRole('button', { name: 'Complete setup' }))
    expect(screen.getByRole('dialog', { name: 'Configure Magic Initiate' }).textContent).toContain(
      'Cleric Spells',
    )
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Finish Setup' })))
    expect(
      useCharacterStore.getState().activeCharacter?.fixedFeatOptions?.[
        'magic initiate|other|cleric'
      ],
    ).toEqual({ spellcastingClass: 'Cleric Spells' })
    expect(
      useCharacterStore.getState().activeCharacter?.fixedFeatOptions?.[
        'magic initiate|xphb|cleric'
      ],
    ).toBeUndefined()
    expect(
      useCharacterStore.getState().activeCharacter?.provenance?.feats['magic initiate']?.[0]
        .grantSource,
    ).toBe('OTHER')
    fireEvent.click(screen.getByRole('button', { name: 'Edit feat options' }))
    expect(screen.getByRole('alertdialog').textContent).toContain('Edit feat setup?')
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Configure Magic Initiate' }).textContent).toContain(
      'Cleric Spells',
    )
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Finish Setup' })))
    expect(
      useCharacterStore.getState().activeCharacter?.fixedFeatOptions?.[
        'magic initiate|other|cleric'
      ],
    ).toEqual({ spellcastingClass: 'Cleric Spells' })
  })

  test('a retained Epic Boon reserves its slot and disappears from active Feats on source loss', () => {
    const path = 'resources/srd/data/class/class-ranger.json'
    const parsed = parseClassDocument(JSON.parse(readFileSync(path, 'utf8')), path)
    const classes = (parsed.classes as Class5e[]).filter((row) => row.source === 'XPHB')
    const feats = JSON.parse(readFileSync('resources/srd/data/feats.json', 'utf8')).feat as Feat5e[]
    const boon = feats.find((row) => row.name === 'Boon of Combat Prowess')!
    boonData = { classes, classFeatures: parsed.classFeatures as ClassFeature[], feats: [boon] }
    try {
      const owner = { className: 'Ranger', classSource: 'XPHB' }
      const base = makeCharacterFixture({
        originSystem: '2024',
        classProgression: [{ name: 'Ranger', source: 'XPHB', levels: 19 }],
        asiChoices: [4, 8, 12, 16].map((level) => ({
          ...owner,
          id: String(level),
          level,
          abilityChanges: { dexterity: 2 },
        })),
      })
      const character = characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          base,
          replaceFeatSelectionsCommand(base, base.provenance, [
            { ...boon, ...owner, classLevel: 19 },
          ]),
        ),
      )
      useCharacterStore.setState({
        characters: [character],
        activeCharacter: character,
        activeCharacterId: character.id,
      })
      const { result, rerender } = renderHook(() => useFeatsPageController(), {
        wrapper: MemoryRouter,
      })
      expect(result.current.remainingASI).toBe(0)
      expect(result.current.character?.feats.map((feat) => feat.name)).toEqual([boon.name])
      boonData = { ...boonData, classFeatures: [] }
      rerender()
      expect(result.current.remainingASI).toBe(0)
      expect(result.current.character?.feats).toEqual([])
      act(() => result.current.handleCompleteSetup(boon.name, boon.source))
      expect(result.current.featOptionsTarget).toBeNull()
      expect(useCharacterStore.getState().activeCharacter).toBe(character)
    } finally {
      boonData = undefined
    }
  })

  test('opens a source-qualified feat from a route deep link', () => {
    renderPage('/feats?view=character&feat=Skilled&source=XPHB')

    expect(screen.getByRole('tab', { name: /^Character/ }).getAttribute('aria-selected')).toBe(
      'true',
    )
    expect(screen.getByText('You can take this feat more than once.')).toBeTruthy()
  })
})
