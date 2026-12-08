import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type ComponentProps, useState } from 'react'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { CharacterCreatorProvider } from '@/components/character/CharacterCreatorProvider'
import { AppSidebar } from '@/components/layout/AppSidebar'
import { CharacterLibrarySidebarContext } from '@/components/layout/characterLibrarySidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { MAX_CHARACTER_SIZE } from '@/lib/calculations/gameRules'
import { MAX_LIBRARY_BACKUP_SIZE } from '@/lib/character/characterTransfer'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { CURRENT_CHARACTER_SCHEMA_VERSION } from '@/lib/schema/characterSchemaVersion'
import {
  dismissConfirmation,
  isConfirmationDismissed,
  restoreDismissedConfirmations,
} from '@/lib/storage/hints'
import { HomePage as LibraryPage } from '@/pages/HomePage'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { useNotificationStore } from '@/store/notificationStore'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}))

interface MockCharacterCardProps {
  character: { id: string; name: string }
  onLoad: (id: string) => void
  onDelete: (id: string) => void
  onDuplicate: (character: { id: string; name: string }) => void
  onExport: (character: { id: string; name: string }) => void
  selectionMode?: boolean
  onToggleSelect?: (id: string) => void
  usesAdditionalContent?: boolean
}

vi.mock('@/components/character/CharacterCard', () => ({
  CharacterCard: ({
    character,
    onLoad,
    onDelete,
    onDuplicate,
    onExport,
    selectionMode,
    onToggleSelect,
    usesAdditionalContent,
  }: MockCharacterCardProps) => (
    <div data-testid={`card-${character.id}`}>
      <span>{character.name}</span>
      <button type="button" onClick={() => onLoad(character.id)}>
        load-{character.id}
      </button>
      <button type="button" onClick={() => onDelete(character.id)}>
        delete-{character.id}
      </button>
      <button type="button" onClick={() => onDuplicate(character)}>
        duplicate-{character.id}
      </button>
      <button type="button" onClick={() => onExport(character)}>
        export-{character.id}
      </button>
      {selectionMode && (
        <button type="button" onClick={() => onToggleSelect?.(character.id)}>
          select-{character.id}
        </button>
      )}
      {usesAdditionalContent && <span>Additional content</span>}
    </div>
  ),
}))

vi.mock('@/components/character/wizard/CharacterCreationWizard', () => ({
  CharacterCreationWizard: ({ open }: { open: boolean }) =>
    open ? <div>Character Wizard Open</div> : null,
}))

function HomePage(props: ComponentProps<typeof LibraryPage>) {
  return (
    <CharacterCreatorProvider>
      <LibraryPage {...props} />
    </CharacterCreatorProvider>
  )
}

function resetCharacterStore() {
  useCharacterStore.setState({
    characters: [],
    activeCharacterId: null,
    activeCharacter: null,
    isActiveCharacterDirty: false,
    unsupportedCharacters: [],
  })
}

const libraryActions = {
  discardActiveCharacterDraft: useCharacterStore.getState().discardActiveCharacterDraft,
  saveActiveCharacter: useCharacterStore.getState().saveActiveCharacter,
  deleteCharacters: useCharacterStore.getState().deleteCharacters,
  duplicateCharacter: useCharacterStore.getState().duplicateCharacter,
  importCharacters: useCharacterStore.getState().importCharacters,
  dismissUnsupportedCharacters: useCharacterStore.getState().dismissUnsupportedCharacters,
}

function importReportRows() {
  const report = screen.getByRole('region', { name: 'Import details' })
  return within(report)
    .getAllByRole('listitem')
    .map((row) => row.textContent)
}

function mockDynamicFileInput() {
  const originalCreateElement = document.createElement.bind(document)
  const realInput = originalCreateElement('input') as HTMLInputElement
  realInput.click = vi.fn()

  vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
    if (tagName === 'input') {
      return realInput
    }
    return originalCreateElement(tagName)
  }) as typeof document.createElement)

  return realInput
}

function GameDataDestination() {
  const { search } = useLocation()
  return (
    <>
      <p>Settings destination {search}</p>
      <Link to="/">Return to Home</Link>
    </>
  )
}

function HomeWithSidebar() {
  const [sidebar, setSidebar] = useState<HTMLDivElement | null>(null)
  return (
    <MemoryRouter>
      <TooltipProvider>
        <AppSidebar libraryControlsRef={setSidebar} />
        <CharacterLibrarySidebarContext.Provider value={sidebar}>
          <HomePage />
        </CharacterLibrarySidebarContext.Provider>
      </TooltipProvider>
    </MemoryRouter>
  )
}

describe('home page integration workflows', () => {
  const protectCatalog = useGameDataStore.getState().protectCatalog

  beforeEach(() => {
    vi.clearAllMocks()
    resetCharacterStore()
    useGameDataStore.setState({
      gameData: null,
      dataSourceConfig: null,
      sessionBundledSource: null,
      protectCatalog,
    })
    useAppPreferencesStore.setState({ characterViewMode: 'gallery', favoriteCharacterIds: [] })
  })

  afterEach(() => {
    cleanup()
    restoreDismissedConfirmations()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    useCharacterStore.setState(libraryActions)
  })

  test.each([
    false,
    true,
  ])('opens with limited access and explains fallback when active (%s)', async (fallback) => {
    const user = userEvent.setup()
    const release = vi.fn()
    const protect = vi.fn(() => release)
    const character = makeCharacterFixture({
      name: 'Affected Library',
      race: 'External',
      raceSource: 'TEST',
    })
    useCharacterStore.setState({ characters: [character], isActiveCharacterDirty: false })
    useGameDataStore.setState({
      protectCatalog: protect,
      gameData: makeGameDataFixture(),
      dataSourceConfig: null,
      sessionBundledSource: fallback
        ? { type: 'bundled', path: 'srd/core', packId: 'srd', packVersion: '1', isValid: true }
        : null,
    })
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: `load-${character.id}` }))
    expect(screen.getByRole('dialog', { name: 'Additional content unavailable' })).toBeTruthy()
    expect(protect).toHaveBeenCalledOnce()
    expect(release).not.toHaveBeenCalled()
    expect(screen.getByText('External (TEST)')).toBeTruthy()
    expect(Boolean(screen.queryByText(/Tavern Born is using built-in rules/))).toBe(fallback)
    expect(screen.getByRole('link', { name: 'Game Data settings' }).getAttribute('href')).toBe(
      fallback ? '/settings?section=data#game-data-update' : '/settings?section=data',
    )
    expect(useCharacterStore.getState().activeCharacter).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Open with limited access' }))
    expect(release).toHaveBeenCalledOnce()
    expect(useCharacterStore.getState().activeCharacter).toBe(character)
    expect(useCharacterStore.getState().characters[0]).toBe(character)
  })

  test('dismisses the missing rules dialog or visits Game Data and rechecks on reopen', async () => {
    const user = userEvent.setup()
    const active = makeCharacterFixture({ id: 'active', name: 'Current' })
    const affected = makeCharacterFixture({
      id: 'affected',
      name: 'Affected',
      race: 'External',
      raceSource: 'TEST',
    })
    const base = {
      classes: [makeClassFixture({ name: 'Fighter', source: 'PHB' })],
      backgrounds: [{ name: 'Soldier', source: 'PHB' }],
    }
    const other = makeGameDataFixture({ ...base, races: [{ name: 'External', source: 'OTHER' }] })
    const exact = makeGameDataFixture({ ...base, races: [{ name: 'External', source: 'TEST' }] })
    useGameDataStore.setState({
      gameData: other,
      dataSourceConfig: { type: 'remote', path: 'https://example.test/data', isValid: true },
      error: null,
    })
    useCharacterStore.setState({
      characters: [active, affected],
      activeCharacter: active,
      activeCharacterId: active.id,
      isActiveCharacterDirty: true,
    })
    const refresh = vi.spyOn(useGameDataStore.getState(), 'loadCatalog')
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/settings" element={<GameDataDestination />} />
        </Routes>
      </MemoryRouter>,
    )
    const requestSwitch = async () => {
      await user.click(screen.getByRole('button', { name: 'load-affected' }))
      await user.click(screen.getByRole('button', { name: 'Discard & switch' }))
    }
    const dialog = () => screen.getByRole('dialog', { name: 'Additional content unavailable' })
    await requestSwitch()
    expect(within(dialog()).getByText('External (TEST)')).toBeTruthy()
    expect(within(dialog()).queryByRole('button', { name: 'Cancel' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(within(dialog()).getByRole('heading')))
    await user.keyboard('{Enter}')
    expect(dialog()).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter).toBe(active)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'load-affected' })),
    )
    expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(true)
    expect(useCharacterStore.getState().activeCharacter).toBe(active)

    await requestSwitch()
    await waitFor(() => expect(document.activeElement).toBe(within(dialog()).getByRole('heading')))
    await user.tab()
    await user.tab()
    await user.tab()
    expect(document.activeElement).toBe(within(dialog()).getByRole('button', { name: 'Close' }))
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('dialog')).toBeNull()

    await requestSwitch()
    await user.click(within(dialog()).getByRole('link', { name: 'Game Data settings' }))
    expect(screen.getByText('Settings destination ?section=data')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(refresh).not.toHaveBeenCalled()
    expect(useCharacterStore.getState().activeCharacter).toBe(active)
    expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(true)

    await user.click(screen.getByRole('link', { name: 'Return to Home' }))
    await act(() => useGameDataStore.setState({ gameData: exact }))
    await requestSwitch()
    await waitFor(() => expect(useCharacterStore.getState().activeCharacterId).toBe(affected.id))
    expect(useCharacterStore.getState().activeCharacter).toBe(affected)
  })

  test('keeps a failed deletion open for retry and announces completion after it commits', async () => {
    const user = userEvent.setup()
    const first = makeCharacterFixture({ id: 'first', name: 'First' })
    useCharacterStore.setState({ characters: [first] })
    useAppPreferencesStore.getState().toggleCharacterFavorite(first.id)
    let rejectDelete: (error: Error) => void = () => undefined
    const deletion = vi
      .spyOn(useCharacterStore.getState(), 'deleteCharacters')
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectDelete = reject
          }),
      )
    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'delete-first' }))
    const successesBefore = vi.mocked(toast.success).mock.calls.length
    const optOut = screen.getByRole('checkbox', { name: 'Don’t warn me again' })
    await user.click(optOut)
    await user.click(screen.getByRole('button', { name: 'Delete character' }))
    expect(screen.getByRole('button', { name: 'Deleting…' }).hasAttribute('disabled')).toBe(true)
    expect(useCharacterStore.getState().characters).toEqual([first])
    expect(vi.mocked(toast.success).mock.calls.length).toBe(successesBefore)
    expect(isConfirmationDismissed('delete-character')).toBe(false)
    await act(() => {
      rejectDelete(new Error('Storage unavailable'))
    })
    expect(toast.error).toHaveBeenCalledWith('Storage unavailable', expect.any(Object))
    expect(screen.getByText('Delete character?')).toBeTruthy()
    expect(useCharacterStore.getState().characters).toEqual([first])
    expect(useAppPreferencesStore.getState().favoriteCharacterIds).toEqual([first.id])
    expect(isConfirmationDismissed('delete-character')).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Delete character' }))
    await waitFor(() => expect(screen.queryByText('Delete character?')).toBeNull())
    expect(deletion).toHaveBeenCalledTimes(2)
    expect(toast.success).toHaveBeenCalledWith('Character deleted', expect.any(Object))
    expect(useCharacterStore.getState().characters).toEqual([])
    expect(useAppPreferencesStore.getState().favoriteCharacterIds).toEqual([])
    expect(isConfirmationDismissed('delete-character')).toBe(true)
  })

  test('retains bulk selection after failure and deletes the entire selection in one operation', async () => {
    const user = userEvent.setup()
    const first = makeCharacterFixture({ id: 'first', name: 'First' })
    const second = makeCharacterFixture({ id: 'second', name: 'Second' })
    useCharacterStore.setState({ characters: [first, second] })
    dismissConfirmation('delete-character')
    const deletion = vi
      .spyOn(useCharacterStore.getState(), 'deleteCharacters')
      .mockRejectedValueOnce(new Error('Storage unavailable'))
    render(<HomeWithSidebar />)
    await user.click(screen.getByRole('button', { name: 'Select multiple' }))
    await user.click(screen.getByRole('button', { name: 'select-first' }))
    await user.click(screen.getByRole('button', { name: 'select-second' }))
    await user.click(screen.getByRole('button', { name: /^Delete$/ }))
    await user.click(screen.getByRole('button', { name: 'Delete selected' }))
    expect(screen.getByText('2 selected')).toBeTruthy()
    expect(screen.getByText('Delete selected characters?')).toBeTruthy()
    expect(useCharacterStore.getState().characters).toEqual([first, second])
    await user.click(screen.getByRole('button', { name: 'Delete selected' }))
    await waitFor(() => expect(screen.queryByText('Delete selected characters?')).toBeNull())
    expect(deletion.mock.calls).toEqual([[['first', 'second']], [['first', 'second']]])
    expect(useCharacterStore.getState().characters).toEqual([])
  })

  test('blocks competing library commands while duplication is pending and exposes storage failures', async () => {
    vi.stubGlobal('electronAPI', { platform: 'win32' })
    const user = userEvent.setup()
    const first = makeCharacterFixture({ id: 'first', name: 'First' })
    useCharacterStore.setState({ characters: [first] })
    let rejectDuplicate: (error: Error) => void = () => undefined
    const duplication = vi
      .spyOn(useCharacterStore.getState(), 'duplicateCharacter')
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectDuplicate = reject
          }),
      )
    render(<HomePage />)
    await user.dblClick(screen.getByRole('button', { name: 'duplicate-first' }))
    expect(duplication).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status').textContent).toBe('Saving changes…')
    await user.keyboard('{Control>}n{/Control}')
    expect(screen.queryByText('Character Wizard Open')).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Opening Character Creator…' })).toBeNull()
    expect(useCharacterStore.getState().characters).toEqual([first])
    await act(() => {
      rejectDuplicate(new Error('Storage unavailable'))
    })
    expect(toast.error).toHaveBeenCalledWith('Storage unavailable', expect.any(Object))
    expect(screen.queryByRole('status')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'duplicate-first' }))
    await waitFor(() => expect(useCharacterStore.getState().characters).toHaveLength(2))
    expect(toast.success).toHaveBeenCalledWith('Character duplicated', expect.any(Object))
    await user.keyboard('{Control>}n{/Control}')
    expect(await screen.findByText('Character Wizard Open')).toBeTruthy()
  })

  test('shows empty-state actions when there are no characters', async () => {
    const user = userEvent.setup()
    render(<HomePage />)

    expect(screen.getByText('No Characters Yet')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Create character' }))
    expect(await screen.findByText('Character Wizard Open')).toBeTruthy()
  })

  test('marks external saved choices only while the exact rules are missing', () => {
    const character = makeCharacterFixture({
      feats: [
        {
          id: 'external-feat',
          name: 'External Feat',
          source: 'XGE',
          description: 'User-provided content.',
        },
      ],
    })
    useCharacterStore.setState({ characters: [character] })
    useGameDataStore.setState({
      dataSourceConfig: {
        type: 'bundled',
        path: 'resources/srd',
        isValid: true,
        packId: 'tavern-born-srd',
        packVersion: 'test',
      },
      gameData: makeGameDataFixture({
        races: [{ name: 'Human', source: 'PHB' }],
        classes: [makeClassFixture({ name: 'Fighter', source: 'PHB' })],
        backgrounds: [{ name: 'Soldier', source: 'PHB' }],
      }),
    })

    const { rerender } = render(<HomePage />)
    expect(screen.getByText('Additional content')).toBeTruthy()

    useGameDataStore.setState({
      dataSourceConfig: { type: 'local', path: 'C:/game-data', isValid: true },
    })
    rerender(<HomePage />)
    expect(screen.getByText('Additional content')).toBeTruthy()
  })

  test('waits until startup is complete to open the character compatibility dialog', () => {
    useCharacterStore.setState({
      unsupportedCharacters: [{ ...makeCharacterFixture({ name: 'Old Hero' }), schemaVersion: 0 }],
    })
    const { rerender } = render(<HomePage showCompatibilityDialog={false} />)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    rerender(<HomePage showCompatibilityDialog />)
    expect(screen.getByRole('alertdialog', { name: 'Character compatibility issue' })).toBeTruthy()
  })

  test('uses generic recovery copy when only invalid or newer saves were removed', () => {
    useCharacterStore.setState({
      unsupportedCharacters: [
        { id: 'invalid', name: 'Invalid Hero', schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION },
        {
          ...makeCharacterFixture(),
          schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION + 1,
          version: '6.0.0',
        },
        { id: 'unknown', name: 'Unknown Format', version: '7.0.0' },
      ],
    })
    render(<HomePage />)
    const dialog = within(
      screen.getByRole('alertdialog', { name: 'Character compatibility issue' }),
    )
    expect(dialog.queryByText(/Support for characters created before v1\.0\.0/)).toBeNull()
    expect(dialog.getByRole('button', { name: 'Download backup' })).toBeTruthy()
  })

  test('shows the upgrade note for legacy saves that used the version field', () => {
    useCharacterStore.setState({
      unsupportedCharacters: [{ id: 'old', name: 'Old Hero', version: '6.0.0' }],
    })
    render(<HomePage />)
    expect(screen.getByText('Support for characters created before v1.0.0 has ended.')).toBeTruthy()
  })

  test('retains incompatible originals after download failure and exports one oversized backup on retry', async () => {
    const user = userEvent.setup()
    const originals = [
      { ...makeCharacterFixture({ name: 'Old/Hero' }), schemaVersion: 0 },
      { ...makeCharacterFixture({ name: 'Second Hero' }), schemaVersion: 0 },
    ]
    useCharacterStore.setState({ unsupportedCharacters: originals })
    const originalCreateElement = document.createElement.bind(document)
    const downloadLinks: HTMLAnchorElement[] = []
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const element = originalCreateElement(tagName)
      if (tagName === 'a') {
        const link = element as HTMLAnchorElement
        link.click = vi.fn()
        downloadLinks.push(link)
      }
      return element
    }) as typeof document.createElement)
    const createObjectURL = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementationOnce(() => {
        throw new Error('Download unavailable')
      })
      .mockReturnValue('blob:legacy-character')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)

    render(<HomePage />)

    const unsupportedDialog = screen.getByRole('alertdialog')
    expect(unsupportedDialog).toBeTruthy()
    expect(screen.getByText('Character compatibility issue')).toBeTruthy()
    expect(unsupportedDialog.textContent).toContain(
      'Tavern Born removed 2 characters from your list because the save data is incompatible or invalid.',
    )
    await user.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBeTruthy()

    const downloadButton = screen.getByRole('button', { name: 'Download backup' })
    await user.click(downloadButton)
    expect(toast.error).toHaveBeenCalledWith(
      'Could not export the character backup.',
      expect.objectContaining({ description: 'Download unavailable' }),
    )
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.warning).not.toHaveBeenCalled()
    expect(downloadLinks).toHaveLength(0)
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual(originals)
    expect(screen.getByRole('alertdialog')).toBe(unsupportedDialog)

    const size = vi
      .spyOn(Blob.prototype, 'size', 'get')
      .mockReturnValue(MAX_LIBRARY_BACKUP_SIZE + 1)
    await user.click(downloadButton)
    size.mockRestore()
    expect(createObjectURL).toHaveBeenCalledTimes(2)
    expect(downloadLinks.map((link) => link.download)).toEqual([expect.stringMatching(/\.tbclib$/)])
    expect(downloadLinks[0].click).toHaveBeenCalledTimes(1)
    expect(toast.warning).toHaveBeenCalledWith(
      'Character backup exported',
      expect.objectContaining({ description: expect.stringMatching(/250 MB import limit.*\.tbc/) }),
    )
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual(originals)

    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([])
  })

  test('quarantine acknowledgment keeps export and retry available after storage failure', async () => {
    const user = userEvent.setup()
    const unsupported = { ...makeCharacterFixture({ id: 'backup' }), schemaVersion: 0 }
    await useCharacterStore.setState({ unsupportedCharacters: [unsupported] })
    let rejectWrite: (error: Error) => void = () => undefined
    const dismissed = vi
      .spyOn(useCharacterStore.getState(), 'dismissUnsupportedCharacters')
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectWrite = reject
          }),
      )
    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    const pendingButton = screen.getByRole('button', { name: 'Continuing…' })
    expect((pendingButton as HTMLButtonElement).disabled).toBe(true)
    await user.click(pendingButton)
    expect(dismissed).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([unsupported])
    await act(async () => rejectWrite(new Error('Storage unavailable')))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Storage unavailable', expect.any(Object)),
    )
    expect(
      (screen.getByRole('button', { name: 'Download backup' }) as HTMLButtonElement).disabled,
    ).toBe(false)
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(
      false,
    )
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([])
    expect(dismissed).toHaveBeenCalledTimes(2)
  })

  test('supports multi-select deletion workflow', async () => {
    const user = userEvent.setup()
    const c1 = makeCharacterFixture({ id: 'c1', name: 'Alpha' })
    const c2 = makeCharacterFixture({ id: 'c2', name: 'Bravo' })

    useCharacterStore.setState({
      characters: [c1, c2],
      activeCharacterId: null,
      activeCharacter: null,
    })

    render(<HomeWithSidebar />)

    await user.click(screen.getByRole('button', { name: 'Select multiple' }))

    await user.click(screen.getByRole('button', { name: 'select-c1' }))

    await user.click(screen.getByRole('button', { name: /^Delete$/ }))

    expect(screen.getByText('Delete selected characters?')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Delete selected' }))

    expect(useCharacterStore.getState().characters.map((c) => c.id)).toEqual(['c2'])
  })

  test('filters characters from the workspace toolbar', async () => {
    const user = userEvent.setup()
    useCharacterStore.setState({
      characters: [
        makeCharacterFixture({ id: 'c1', name: 'Alpha' }),
        makeCharacterFixture({ id: 'c2', name: 'Bravo' }),
      ],
      activeCharacterId: null,
      activeCharacter: null,
    })

    render(<HomePage />)
    await user.type(screen.getByRole('searchbox', { name: 'Search characters' }), 'brav')

    expect(screen.queryByTestId('card-c1')).toBeNull()
    expect(screen.getByTestId('card-c2')).toBeTruthy()
  })

  test('Pending Choices and readiness badges reflect saved filters and current catalog content', async () => {
    const user = userEvent.setup()
    const base = makeCharacterFixture({
      id: 'ready',
      name: 'Ready',
      race: 'Library Fixture Ancestry',
      allowedSources: ['PHB', 'TEST'],
      variantRules: { abilityScoreMethod: 'custom' },
    })
    const background = {
      name: 'Library Fixture Background',
      source: 'TEST',
      startingEquipment: [{ a: [{ value: 100 }], b: [{ value: 200 }] }],
    }
    const ready = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, ['a'], new Map()),
    )
    const missing = {
      ...ready,
      id: 'missing',
      name: 'Missing Rules',
      raceSource: 'OTHER',
      allowedSources: ['PHB', 'TEST', 'OTHER'],
    }
    const incomplete = { ...base, id: 'incomplete', name: 'Incomplete', background: '' }
    useCharacterStore.setState({ characters: [ready, missing, incomplete] })
    const race = { name: 'Library Fixture Ancestry', source: 'PHB', ability: [{ str: 2, dex: 1 }] }
    const data = makeGameDataFixture({
      races: [race],
      backgrounds: [background],
      classes: [
        makeClassFixture({ name: 'Fighter', classFeatures: [], casterProgression: undefined }),
      ],
    })
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    render(<HomeWithSidebar />)

    await user.click(await screen.findByRole('button', { name: 'Pending Choices 2' }))
    expect(screen.queryByTestId('card-ready')).toBeNull()
    expect(screen.getByTestId('card-missing')).toBeTruthy()
    expect(screen.getByTestId('card-incomplete')).toBeTruthy()

    const restored = {
      ...data,
      races: [...data.races, { ...race, source: 'OTHER' }],
    }
    act(() => {
      useGameDataStore.setState({
        gameData: { ...restored, lookups: buildGameDataLookups(restored) },
      })
    })
    expect(
      screen.getByRole('heading', { name: 'Checking which characters need attention…' }),
    ).toBeTruthy()
    expect(
      (await screen.findByRole('button', { name: 'Pending Choices 1' })).getAttribute(
        'aria-pressed',
      ),
    ).toBe('true')
    expect(screen.queryByTestId('card-missing')).toBeNull()
    expect(screen.getByTestId('card-incomplete')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'All 3' }))
    act(() => {
      useCharacterStore.setState({
        activeCharacterId: ready.id,
        activeCharacter: { ...ready, allowedSources: ['PHB'] },
        isActiveCharacterDirty: true,
      })
    })
    await user.click(screen.getByRole('button', { name: 'List view' }))
    expect(screen.queryByLabelText('Character ready')).toBeNull()
    expect(screen.getByRole('button', { name: 'Pending Choices 1' })).toBeTruthy()
  })

  test('switches to the dense list view and remembers the choice', async () => {
    const user = userEvent.setup()
    useCharacterStore.setState({
      characters: [
        makeCharacterFixture({
          id: 'c1',
          name: 'Alpha',
          race: 'Dragonborn',
          subrace: 'Dragonborn (Draconblood; Brass)',
          subraceSource: 'EGW',
          classProgression: [{ name: 'Fighter', source: 'PHB', levels: 1 }],
        }),
      ],
      activeCharacterId: null,
      activeCharacter: null,
    })

    const { unmount } = render(<HomeWithSidebar />)
    const views = within(screen.getByRole('region', { name: 'View' }))
    await user.click(views.getByRole('button', { name: 'List view' }))

    expect(useAppPreferencesStore.getState().characterViewMode).toBe('list')
    expect(screen.getByRole('button', { name: 'Favorite Alpha' })).toBeTruthy()
    expect(screen.getByText('Dragonborn (Draconblood: Brass) · Fighter')).toBeTruthy()
    expect(useCharacterStore.getState().characters[0].subrace).toBe(
      'Dragonborn (Draconblood; Brass)',
    )
    unmount()
    render(<HomeWithSidebar />)
    expect(screen.getByRole('button', { name: 'List view' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
  })

  test('puts Import and Export in the toolbar and keeps Create character in the collection', () => {
    useCharacterStore.setState({
      characters: [makeCharacterFixture({ id: 'c1', name: 'Alpha' })],
      activeCharacterId: null,
      activeCharacter: null,
    })

    render(<HomePage />)
    const toolbar = document.querySelector('[data-slot="workspace-toolbar"]')

    expect(toolbar).toBeTruthy()
    expect(
      within(toolbar as HTMLElement).queryByRole('button', { name: 'Create character' }),
    ).toBeNull()
    expect(within(toolbar as HTMLElement).getByRole('button', { name: 'Import' })).toBeTruthy()
    expect(
      within(toolbar as HTMLElement).getByRole('button', { name: 'Export library' }),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create character' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy()
  })

  test('supports single-character deletion through AlertDialog', async () => {
    const user = userEvent.setup()
    const c1 = makeCharacterFixture({ id: 'c1', name: 'Alpha' })
    const c2 = makeCharacterFixture({ id: 'c2', name: 'Bravo' })

    useCharacterStore.setState({
      characters: [c1, c2],
      activeCharacterId: null,
      activeCharacter: null,
    })

    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'delete-c1' }))
    expect(screen.getByText('Delete character?')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Delete character' }))

    expect(useCharacterStore.getState().characters.map((c) => c.id)).toEqual(['c2'])
  })

  test('immediately creates an independent exact copy', async () => {
    const user = userEvent.setup()
    const source = makeCharacterFixture({
      id: 'source',
      name: 'Source Hero',
      hitPoints: { current: 4, temporary: 2 },
      hitPointsInitialized: true,
      conditions: ['test condition'],
    })
    useCharacterStore.setState({
      characters: [source],
      activeCharacterId: null,
      activeCharacter: null,
    })

    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'duplicate-source' }))

    const copy = useCharacterStore
      .getState()
      .characters.find((character) => character.id !== source.id)
    expect(screen.queryByRole('heading', { name: 'Duplicate character' })).toBeNull()
    expect(copy?.name).toBe('Source Hero (Copy)')
    expect(copy?.hitPoints).toMatchObject({ current: 4, temporary: 2 })
    expect(copy?.conditions).toEqual(source.conditions)
    expect(source.hitPoints.current).toBe(4)
  })

  test('keeps the active draft when a character switch is canceled', async () => {
    const user = userEvent.setup()
    const c1 = makeCharacterFixture({ id: 'c1', name: 'Alpha' })
    const c2 = makeCharacterFixture({ id: 'c2', name: 'Bravo' })

    useCharacterStore.setState({
      characters: [c1, c2],
      activeCharacterId: c1.id,
      activeCharacter: {
        ...c1,
        name: 'Alpha Draft Edit',
        lastModified: new Date(Date.now() + 1000).toISOString(),
      },
    })

    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'load-c2' }))

    const confirmation = screen.getByRole('alertdialog', { name: 'Save changes before switching?' })
    await user.click(within(confirmation).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(useCharacterStore.getState().activeCharacterId).toBe('c1')
    expect(useCharacterStore.getState().activeCharacter?.name).toBe('Alpha Draft Edit')
    expect(useCharacterStore.getState().characters[0].name).toBe('Alpha')
  })

  test('the Creator shortcut respects a dirty draft and returns focus when canceled', async () => {
    vi.stubGlobal('electronAPI', { platform: 'win32' })
    const user = userEvent.setup()
    const saved = makeCharacterFixture({ id: 'current', name: 'Current' })
    const draft = { ...saved, name: 'Current draft' }
    const persist = vi
      .fn()
      .mockRejectedValueOnce(new Error('Write failed'))
      .mockImplementationOnce(() =>
        useCharacterStore.setState({ characters: [draft], isActiveCharacterDirty: false }),
      )
    useCharacterStore.setState({
      characters: [saved],
      activeCharacter: draft,
      activeCharacterId: saved.id,
      isActiveCharacterDirty: true,
      saveActiveCharacter: persist,
    })
    render(<HomePage />)
    const create = screen.getByRole('button', { name: 'Create character' })
    const alert = () =>
      within(
        screen.getByRole('alertdialog', {
          name: 'Save changes before creating a character?',
        }),
      )
    const search = screen.getByRole('searchbox', { name: 'Search characters' })
    await user.click(search)
    await user.keyboard('{Control>}n{/Control}')
    await user.click(alert().getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(document.activeElement).toBe(search))
    expect(persist).not.toHaveBeenCalled()
    expect(useCharacterStore.getState().activeCharacter).toBe(draft)
    expect(screen.queryByText('Character Wizard Open')).toBeNull()
    await user.click(create)
    await user.click(alert().getByRole('button', { name: 'Save & continue' }))
    await waitFor(() => expect(persist).toHaveBeenCalledOnce())
    expect(screen.queryByText('Character Wizard Open')).toBeNull()
    expect(useCharacterStore.getState().characters[0]).toBe(saved)
    await user.click(alert().getByRole('button', { name: 'Save & continue' }))
    expect(await screen.findByText('Character Wizard Open')).toBeTruthy()
    expect(useCharacterStore.getState().characters[0]).toBe(draft)
  })

  test('Discard & continue restores the saved character and opens the creator without saving', async () => {
    const user = userEvent.setup()
    const saved = makeCharacterFixture({ id: 'current', name: 'Current' })
    const draft = { ...saved, name: 'Current draft' }
    const persist = vi.fn()
    let release = () => {}
    const pendingDiscard = new Promise<void>((resolve) => {
      release = resolve
    })
    useCharacterStore.setState({
      characters: [saved],
      activeCharacter: draft,
      activeCharacterId: saved.id,
      isActiveCharacterDirty: true,
      saveActiveCharacter: persist,
      discardActiveCharacterDraft: async (session) => {
        await pendingDiscard
        return libraryActions.discardActiveCharacterDraft(session)
      },
    })
    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Create character' }))
    const dialog = screen.getByRole('alertdialog', {
      name: 'Save changes before creating a character?',
    })
    await user.click(within(dialog).getByRole('button', { name: 'Discard & continue' }))

    expect(dialog.getAttribute('aria-busy')).toBe('true')
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Discarding…' }).disabled,
    ).toBe(true)
    expect(screen.queryByText('Character Wizard Open')).toBeNull()
    release()

    expect(await screen.findByText('Character Wizard Open')).toBeTruthy()
    expect(persist).not.toHaveBeenCalled()
    expect(useCharacterStore.getState().activeCharacter).toBe(saved)
    expect(useCharacterStore.getState().characters).toEqual([saved])
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
  })

  test('finishes saving and checking the target before resuming a queued catalog restore', async ({
    onTestFinished,
  }) => {
    const user = userEvent.setup()
    const active = makeCharacterFixture({ id: 'active', name: 'Current' })
    const target = makeCharacterFixture({
      id: 'target',
      name: 'Target',
      race: 'External',
      raceSource: 'TEST',
    })
    const draft = { ...active, name: 'Current draft' }
    let acknowledgeSave!: () => void
    const firstSave = new Promise<void>((resolve) => {
      acknowledgeSave = resolve
    })
    const saveActiveCharacter = vi
      .fn()
      .mockImplementationOnce(() => firstSave)
      .mockImplementationOnce(() => {
        const { activeCharacter } = useCharacterStore.getState()
        useCharacterStore.setState({
          characters: [activeCharacter!, target],
          isActiveCharacterDirty: false,
        })
        return Promise.resolve()
      })
    useCharacterStore.setState({
      characters: [active, target],
      activeCharacter: draft,
      activeCharacterId: active.id,
      isActiveCharacterDirty: true,
      saveActiveCharacter,
    })
    const gameData = makeGameDataFixture({ races: [{ name: 'External', source: 'OTHER' }] })
    const config = { type: 'remote' as const, path: 'https://example.test', isValid: true }
    const previousLoadCatalog = useGameDataStore.getState().loadCatalog
    const loadCatalog = vi.fn<typeof previousLoadCatalog>(() => {
      useGameDataStore.setState({ isCatalogActivating: true })
      return Promise.resolve({ kind: 'applied', changed: true })
    })
    useGameDataStore.setState({
      gameData,
      loadCatalog,
      catalogDraftDirty: true,
      pendingCatalog: {
        candidate: { config, identity: config, data: gameData, keys: [], warnings: [] },
        reason: 'reload',
        removals: [],
        incompleteRemovalPreview: false,
        restoreWhenIdle: true,
      },
    })
    onTestFinished(() => {
      useGameDataStore.setState({
        loadCatalog: previousLoadCatalog,
        isCatalogActivating: false,
        catalogDraftDirty: false,
        pendingCatalog: null,
      })
    })
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('button', { name: 'load-target' }))
    const confirmation = screen.getByRole('alertdialog', { name: 'Save changes before switching?' })
    const save = () => within(confirmation).getByRole('button', { name: 'Save & switch' })
    await user.click(save())
    expect(
      within(confirmation).getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled,
    ).toBe(true)
    expect(useCharacterStore.getState().activeCharacter).toBe(draft)

    const laterEdit = { ...draft, name: 'Current later edit' }
    await act(async () => {
      useCharacterStore.setState({ activeCharacter: laterEdit, characters: [draft, target] })
      acknowledgeSave()
      await firstSave
    })
    expect(useCharacterStore.getState().activeCharacter).toBe(laterEdit)
    expect(screen.queryByRole('dialog', { name: 'Additional content unavailable' })).toBeNull()
    await user.click(save())

    const missing = await screen.findByRole('dialog', { name: 'Additional content unavailable' })
    expect(within(missing).getByText('External (TEST)')).toBeTruthy()
    expect(useCharacterStore.getState().characters[0]).toBe(laterEdit)
    expect(useCharacterStore.getState().activeCharacterId).toBe(active.id)
    expect(loadCatalog).not.toHaveBeenCalled()
    await user.click(within(missing).getByRole('button', { name: 'Open with limited access' }))
    expect(useCharacterStore.getState().activeCharacterId).toBe(target.id)
    await waitFor(() => expect(loadCatalog).toHaveBeenCalledOnce())
  })

  test('imports a valid character file', async () => {
    const user = userEvent.setup()
    useCharacterStore.setState({
      characters: [makeCharacterFixture({ id: 'existing-1', name: 'Existing' })],
      activeCharacterId: null,
      activeCharacter: null,
    })

    const fileInput = mockDynamicFileInput()

    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Import' }))
    expect(fileInput.type).toBe('file')
    expect(fileInput.accept).toBe('.tbc,.json,.tbclib')
    expect(fileInput.multiple).toBe(true)
    expect(fileInput.click).toHaveBeenCalled()

    const file = new File([JSON.stringify(makeCharacterFixture())], 'hero.json', {
      type: 'application/json',
    })

    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      get: () => [file],
    })

    const validate = vi.spyOn(characterPersistenceSchema, 'safeParse')
    try {
      await fileInput.onchange?.({ target: fileInput } as unknown as Event)

      expect(useCharacterStore.getState().characters).toHaveLength(2)
      expect(validate).toHaveBeenCalledTimes(1)
    } finally {
      validate.mockRestore()
    }
  })

  test('confirms a character export only after desktop save, with cancel and failure paths', async () => {
    const user = userEvent.setup()
    const character = makeCharacterFixture({ id: 'exported', name: 'War\u0000forged' })
    useCharacterStore.setState({ characters: [character] })
    let completeSave!: (saved: boolean) => void
    const pendingSave = new Promise<boolean>((resolve) => {
      completeSave = resolve
    })
    const saveCharacterFile = vi
      .fn()
      .mockReturnValueOnce(pendingSave)
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('Disk unavailable'))
    vi.stubGlobal('electronAPI', { saveCharacterFile })

    render(<HomePage />)
    const exportButton = screen.getByRole('button', { name: 'export-exported' })
    await user.click(exportButton)
    await user.click(exportButton)
    expect(saveCharacterFile).toHaveBeenCalledExactlyOnceWith(
      'War_forged.tbc',
      JSON.stringify(character, null, 2),
    )
    expect(toast.success).not.toHaveBeenCalled()
    await act(async () => completeSave(true))
    expect(toast.success).toHaveBeenCalledWith(
      'Character exported successfully',
      expect.any(Object),
    )
    await user.click(exportButton)
    expect(toast.success).toHaveBeenCalledTimes(1)
    await user.click(exportButton)
    expect(toast.error).toHaveBeenCalledWith(
      'Could not export the character.',
      expect.objectContaining({ description: 'Disk unavailable' }),
    )
  })

  test('downloads the saved library or selected characters in the browser without a completion toast', async () => {
    const user = userEvent.setup()
    const first = makeCharacterFixture({ id: 'first', name: 'Alpha' })
    const second = makeCharacterFixture({ id: 'second', name: 'Bravo' })
    useCharacterStore.setState({ characters: [first, second] })
    const originalCreateElement = document.createElement.bind(document)
    const downloads: HTMLAnchorElement[] = []
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const element = originalCreateElement(tagName)
      if (tagName === 'a') {
        const link = element as HTMLAnchorElement
        link.click = vi.fn()
        downloads.push(link)
      }
      return element
    }) as typeof document.createElement)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:library-backup')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)

    render(<HomeWithSidebar />)
    await user.click(screen.getByRole('button', { name: 'Export library' }))
    await user.click(screen.getByRole('button', { name: 'Select multiple' }))
    await user.click(screen.getByRole('button', { name: 'select-first' }))
    await user.click(screen.getByRole('button', { name: 'Export selected' }))

    expect(downloads).toHaveLength(2)
    expect(downloads.every((link) => link.download.endsWith('.tbclib'))).toBe(true)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2)
    expect(toast.success).not.toHaveBeenCalled()
  })

  test('confirms full and selected library exports only after desktop save', async () => {
    const user = userEvent.setup()
    const first = makeCharacterFixture({ id: 'first', name: 'Alpha' })
    const second = makeCharacterFixture({ id: 'second', name: 'Bravo' })
    useCharacterStore.setState({ characters: [first, second] })
    let completeSave!: (saved: boolean) => void
    const pendingSave = new Promise<boolean>((resolve) => {
      completeSave = resolve
    })
    const saveCharacterFile = vi
      .fn<(filename: string, text: string) => Promise<boolean>>()
      .mockReturnValueOnce(pendingSave)
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('Disk unavailable'))
      .mockResolvedValueOnce(true)
    vi.stubGlobal('electronAPI', { saveCharacterFile })

    render(<HomeWithSidebar />)
    const exportLibrary = screen.getByRole('button', { name: 'Export library' })
    await user.click(exportLibrary)
    await user.click(exportLibrary)
    expect(saveCharacterFile).toHaveBeenCalledTimes(1)
    const [[filename, text]] = saveCharacterFile.mock.calls
    expect(filename).toMatch(/^tavern-born-library-\d{4}-\d{2}-\d{2}\.tbclib$/)
    expect(JSON.parse(text)).toMatchObject({ version: 1, characters: [first, second] })
    expect(toast.success).not.toHaveBeenCalled()
    await act(async () => completeSave(true))
    expect(toast.success).toHaveBeenCalledWith('2 characters exported', expect.any(Object))

    await user.click(screen.getByRole('button', { name: 'Select multiple' }))
    await user.click(screen.getByRole('button', { name: 'select-first' }))
    const exportSelected = screen.getByRole('button', { name: 'Export selected' })
    await user.click(exportSelected)
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
    await user.click(exportSelected)
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('Disk unavailable', expect.any(Object))
    await user.click(exportSelected)
    expect(JSON.parse(saveCharacterFile.mock.calls[3][1])).toMatchObject({
      characters: [first],
    })
    expect(toast.success).toHaveBeenCalledWith('1 character exported', expect.any(Object))
  })

  test('imports valid files despite failures and reports name and ID conflicts before checking saved content', async () => {
    const user = userEvent.setup()
    const existing = makeCharacterFixture({ id: 'same-id', name: 'Alpha' })
    useCharacterStore.setState({ characters: [existing] })
    useGameDataStore.setState({ gameData: makeGameDataFixture() })
    const fileInput = mockDynamicFileInput()

    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'Import' }))
    const files = [
      new File(
        [
          JSON.stringify(
            makeCharacterFixture({
              id: 'same-id',
              name: 'Alpha',
              race: 'External',
              raceSource: 'TEST',
            }),
          ),
        ],
        'alpha.tbc',
      ),
      new File(
        [JSON.stringify(makeCharacterFixture({ id: 'second', name: 'Bravo' }))],
        'bravo.json',
      ),
      new File(['{broken'], 'broken.tbc'),
    ]
    Object.defineProperty(fileInput, 'files', { configurable: true, get: () => files })
    await fileInput.onchange?.({ target: fileInput } as unknown as Event)

    const imported = useCharacterStore.getState().characters
    expect(imported).toHaveLength(3)
    expect(imported.map((character) => character.name)).toEqual([
      'Alpha',
      'Alpha (Imported)',
      'Bravo',
    ])
    expect(imported[1]?.id).not.toBe('same-id')
    expect(await screen.findByText(/2 imported · 1 failed/)).toBeTruthy()
    expect(screen.getByText(/assigned a new ID/)).toBeTruthy()
    expect(screen.queryByText(/needs additional game content/)).toBeNull()
    expect(screen.queryByText(/Valid characters were added/)).toBeNull()
    expect(screen.queryByText(/Some characters reference game content/)).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Additional content unavailable' })).toBeNull()
    expect(importReportRows()).toContainEqual(
      expect.stringMatching(/broken\.tbc: Could not parse JSON/),
    )
  })

  test('imports a valid save without warning when game content cannot be checked', async () => {
    const user = userEvent.setup()
    const fileInput = mockDynamicFileInput()
    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'Import' }))
    const file = new File([JSON.stringify(makeCharacterFixture())], 'hero.tbc')
    Object.defineProperty(fileInput, 'files', { configurable: true, get: () => [file] })
    await fileInput.onchange?.({ target: fileInput } as unknown as Event)

    expect(screen.queryByText(/Game content is not loaded/)).toBeNull()
    expect(toast.success).toHaveBeenCalledWith(
      'Character imported successfully',
      expect.any(Object),
    )
  })

  test('shows the assigned name and ID for a single import with collisions', async () => {
    const user = userEvent.setup()
    useCharacterStore.setState({
      characters: [makeCharacterFixture({ id: 'existing-id', name: 'Hero' })],
    })
    useGameDataStore.setState({ gameData: makeGameDataFixture() })
    const fileInput = mockDynamicFileInput()
    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'Import' }))
    const file = new File(
      [JSON.stringify(makeCharacterFixture({ id: 'existing-id', name: 'Hero' }))],
      'hero.tbc',
    )
    Object.defineProperty(fileInput, 'files', { configurable: true, get: () => [file] })
    await fileInput.onchange?.({ target: fileInput } as unknown as Event)

    expect(await screen.findByText(/1 imported · 0 failed/)).toBeTruthy()
    expect(importReportRows()).toContainEqual(
      expect.stringMatching(/Hero \(Imported\).*renamed to avoid a name collision/),
    )
    expect(screen.getByText(/assigned a new ID/)).toBeTruthy()
    expect(toast.success).not.toHaveBeenCalledWith(
      'Character imported successfully',
      expect.any(Object),
    )
  })

  test('does not show a content warning when no backup entry was imported', async () => {
    const user = userEvent.setup()
    const invalid = { ...makeCharacterFixture(), name: '' }
    const backup = new File(
      [JSON.stringify({ kind: 'tavern-born-library', version: 1, characters: [invalid] })],
      'invalid.tbclib',
    )
    const fileInput = mockDynamicFileInput()
    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'Import' }))
    Object.defineProperty(fileInput, 'files', { configurable: true, get: () => [backup] })
    await fileInput.onchange?.({ target: fileInput } as unknown as Event)

    expect(await screen.findByText(/0 imported · 1 failed/)).toBeTruthy()
    expect(screen.queryByText(/Game content is not loaded/)).toBeNull()
  })

  test('reports a failed batch write without claiming an import succeeded', async () => {
    const user = userEvent.setup()
    const valid = makeCharacterFixture({ name: 'Valid' })
    const backup = new File(
      [JSON.stringify({ kind: 'tavern-born-library', version: 1, characters: [valid] })],
      'party.tbclib',
    )
    vi.spyOn(useCharacterStore.getState(), 'importCharacters').mockImplementationOnce(
      async (candidates) => {
        for await (const candidate of candidates) expect(candidate).toEqual(valid)
        throw new DOMException('Storage full', 'QuotaExceededError')
      },
    )
    const fileInput = mockDynamicFileInput()
    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'Import' }))
    Object.defineProperty(fileInput, 'files', { configurable: true, get: () => [backup] })
    await fileInput.onchange?.({ target: fileInput } as unknown as Event)

    expect(await screen.findByText(/0 imported · 1 failed/)).toBeTruthy()
    expect(importReportRows()).toContain('party.tbclib · Valid: Storage full')
    expect(screen.queryByText(/Game content is not loaded/)).toBeNull()
    expect(useCharacterStore.getState().characters).toHaveLength(0)
    expect(useNotificationStore.getState().entries[0]).toMatchObject({
      kind: 'character-import',
      result: {
        importedCount: 0,
        failedCount: 1,
        report: {
          failures: [
            { label: 'party.tbclib · Valid', reason: 'Could not read or save this entry.' },
          ],
        },
      },
    })
  })

  test('imports valid backup entries while showing individual validation failures', async () => {
    const user = userEvent.setup()
    const valid = makeCharacterFixture({ id: 'valid', name: 'Valid' })
    const invalid = { ...valid, id: 'invalid', name: 'Invalid', proficiencies: { weapons: [{}] } }
    const backup = new File(
      [
        JSON.stringify({
          kind: 'tavern-born-library',
          version: 1,
          exportedAt: '2026-09-28T10:00:00.000Z',
          characters: [valid, invalid],
        }),
      ],
      'party.tbclib',
    )
    const fileInput = mockDynamicFileInput()
    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'Import' }))
    Object.defineProperty(fileInput, 'files', { configurable: true, get: () => [backup] })
    await fileInput.onchange?.({ target: fileInput } as unknown as Event)

    expect(fileInput.multiple).toBe(true)
    expect(useCharacterStore.getState().characters.map((character) => character.name)).toEqual([
      'Valid',
    ])
    expect(await screen.findByText(/1 imported · 1 failed/)).toBeTruthy()
    expect(importReportRows()).toContainEqual(
      expect.stringMatching(/party\.tbclib · Invalid: Invalid character structure/),
    )
    expect(screen.queryByText(/Game content is not loaded/)).toBeNull()
  })

  test('rejects an oversized character before reading its contents', async () => {
    const user = userEvent.setup()
    useCharacterStore.setState({
      characters: [makeCharacterFixture({ id: 'existing-1', name: 'Existing' })],
      activeCharacterId: null,
      activeCharacter: null,
    })
    const fileInput = mockDynamicFileInput()
    const text = vi.fn(async () => '{}')
    const oversizedFile = { size: MAX_CHARACTER_SIZE + 1, text } as unknown as File

    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: 'Import' }))
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      get: () => [oversizedFile],
    })

    await fileInput.onchange?.({ target: fileInput } as unknown as Event)

    expect(text).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      'Character file exceeds the 10MB safety limit.',
      expect.any(Object),
    )
  })

  test('rejects a current-version character with corrupted nested data and reports why', async () => {
    const user = userEvent.setup()
    useCharacterStore.setState({
      characters: [makeCharacterFixture({ id: 'existing-1', name: 'Existing' })],
      activeCharacterId: null,
      activeCharacter: null,
    })

    const fileInput = mockDynamicFileInput()

    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Import' }))
    expect(fileInput.click).toHaveBeenCalled()

    const corruptedCharacter = makeCharacterFixture({ id: 'bad', name: 'Corrupted' })
    corruptedCharacter.schemaVersion = CURRENT_CHARACTER_SCHEMA_VERSION
    corruptedCharacter.proficiencies.weapons = [
      // @ts-expect-error Deliberately invalid import payload.
      { name: 'Not a valid proficiency' },
    ]
    const invalidFile = new File([JSON.stringify(corruptedCharacter)], 'bad.json', {
      type: 'application/json',
    })

    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      get: () => [invalidFile],
    })

    await fileInput.onchange?.({ target: fileInput } as unknown as Event)

    expect(useCharacterStore.getState().characters).toHaveLength(1)
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(
        /Invalid character: Invalid character structure: proficiencies\.weapons\.0/,
      ),
      expect.any(Object),
    )
  })
})
