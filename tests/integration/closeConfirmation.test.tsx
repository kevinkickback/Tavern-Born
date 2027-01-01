import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type PropsWithChildren, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import App from '@/App'
import { commitTauriExit } from '@/hooks/saveDraftForExit'
import {
  installTauriWindowClose,
  onTauriClosePrompt,
  resolveTauriClose,
} from '@/hooks/tauriWindowClose'
import { runCharacterEdit } from '@/lib/pendingCharacterEdits'
import { characterLibraryStorage } from '@/lib/storage/idb-storage'
import { useCharacterStore, withStableCharacterLibrary } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { useNotificationStore } from '@/store/notificationStore'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

const tauri = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: unknown) => Promise<unknown>>(async () => undefined),
  workspaceError: undefined as Error | undefined,
  workspaceListeners: new Set<() => void>(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    constructor(readonly onmessage: (id: string) => void) {}
  },
  invoke: tauri.invoke,
}))

// Keep the real application subscription and dialog, without initializing unrelated data or pages.
vi.mock('@/hooks/data/useDataInit', () => ({ useDataInit: () => {} }))
vi.mock('@/components/layout/AppLayout', async () => {
  const { useSyncExternalStore } = await import('react')
  const subscribe = (listener: () => void) => {
    tauri.workspaceListeners.add(listener)
    return () => tauri.workspaceListeners.delete(listener)
  }
  const getSnapshot = () => tauri.workspaceError
  return {
    AppLayout: ({
      children,
      onOpenAppUpdate,
    }: PropsWithChildren<{ onOpenAppUpdate?: () => void }>) => {
      const error = useSyncExternalStore(subscribe, getSnapshot)
      if (error) throw error
      return (
        <>
          {children}
          {onOpenAppUpdate && (
            <button type="button" onClick={onOpenAppUpdate}>
              App update available
            </button>
          )}
        </>
      )
    },
  }
})
vi.mock('@/components/editor/RulesPreviewManager', () => ({
  RulesPreviewManager: ({ children }: PropsWithChildren) => <>{children}</>,
}))
vi.mock('@/components/layout/AppLoadingOverlay', async () => {
  const { useEffect } = await import('react')
  return {
    AppLoadingOverlay: ({ onStartupComplete }: { onStartupComplete?: () => void }) => {
      useEffect(() => onStartupComplete?.(), [onStartupComplete])
      return null
    },
  }
})
vi.mock('@/components/settings/DataSourceStartupModal', () => ({
  DataSourceStartupModal: () => null,
}))
vi.mock('@/components/updates/ChangelogModal', () => ({
  ChangelogModal: ({
    open,
    version,
    onDownload,
    onOpenDownloadPage,
  }: {
    open: boolean
    version: string
    onDownload?: () => void
    onOpenDownloadPage?: () => Promise<void>
  }) =>
    open ? (
      onOpenDownloadPage ? (
        <button type="button" onClick={onOpenDownloadPage}>
          Open download page
        </button>
      ) : (
        <button type="button" onClick={onDownload}>
          Download {version}
        </button>
      )
    ) : null,
}))
vi.mock('@/pages/HomePage', () => ({ RoutedHomePage: () => <div>Home page</div> }))

describe('application lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.location.hash = '/'
  })

  afterEach(() => {
    cleanup()
    tauri.workspaceError = undefined
    tauri.workspaceListeners.clear()
    useGameDataStore.setState({ cacheStatus: 'unknown', isStartupRecovering: false, error: null })
    useNotificationStore.getState().clear()
    vi.unstubAllGlobals()
  })

  test('records one built-in game data fallback after startup recovery settles', async () => {
    useGameDataStore.setState({ cacheStatus: 'session-srd', isStartupRecovering: true })
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
    await screen.findByText('Home page')
    const entries = () => useNotificationStore.getState().entries
    expect(entries()).toEqual([])

    await act(() => useGameDataStore.setState({ isStartupRecovering: false }))
    expect(entries()).toMatchObject([{ kind: 'game-data-fallback', fallback: 'session-srd' }])
    await act(() => useGameDataStore.setState({ error: 'A later check failed' }))
    expect(entries()).toHaveLength(1)

    await act(() => useGameDataStore.setState({ cacheStatus: 'fetched' }))
    await act(() => useGameDataStore.setState({ cacheStatus: 'session-srd' }))
    expect(entries()).toMatchObject([
      { kind: 'game-data-fallback', fallback: 'session-srd' },
      { kind: 'game-data-fallback', fallback: 'session-srd' },
    ])
  })

  test('waits for an admitted import before approving a clean Tauri close', async () => {
    const library = useCharacterStore.getState()
    const previousInert = document.body.inert
    let startWrite!: () => void
    let finishWrite!: () => void
    const started = new Promise<void>((resolve) => {
      startWrite = resolve
    })
    const write = new Promise<void>((resolve) => {
      finishWrite = resolve
    })
    const writeLibrary = characterLibraryStorage.write
    const persist = vi
      .spyOn(characterLibraryStorage, 'write')
      .mockImplementationOnce(async (expected, snapshot) => {
        startWrite()
        await write
        return writeLibrary(expected, snapshot)
      })
    const character = makeCharacterFixture({ name: 'Import during quit' })
    useCharacterStore.setState({ hasUnsavedChanges: () => false })
    try {
      const importing = library.importCharacters([character])
      await started
      await installTauriWindowClose()
      const [, args] = tauri.invoke.mock.calls.find(([name]) => name === 'watch_window_close') ?? []
      const { listener } = args as { listener: { onmessage: (id: string) => void } }
      tauri.invoke.mockRejectedValueOnce('The desktop stayed open.')
      listener.onmessage('close-during-import')
      expect(tauri.invoke).not.toHaveBeenCalledWith('resolve_window_close', expect.anything())
      expect(document.body.inert).toBe(true)
      await expect(library.duplicateCharacter(character.id)).rejects.toThrow('closing')

      finishWrite()
      await expect(importing).resolves.toMatchObject([{ id: character.id }])
      await waitFor(() => {
        expect(tauri.invoke).toHaveBeenCalledWith('resolve_window_close', {
          id: 'close-during-import',
          approved: true,
        })
        expect(document.body.inert).toBe(previousInert)
      })
      await expect(library.duplicateCharacter(character.id)).resolves.toMatchObject({
        name: expect.stringContaining(character.name),
      })
      await resolveTauriClose(false)
    } finally {
      finishWrite()
      persist.mockRestore()
      useCharacterStore.setState({ hasUnsavedChanges: library.hasUnsavedChanges })
      document.body.inert = previousInert
    }
  })

  test.each([
    'save',
    'discard',
  ] as const)('honors a native %s decision after an admitted edit settles', async (decision) => {
    vi.stubEnv('TAURI_DESKTOP', 'true')
    const user = userEvent.setup()
    const character = makeCharacterFixture({ id: 'pending-edit-' + decision })
    const initialPortrait = character.portrait
    const newPortrait = '/portraits/test-upload.png'
    const library = useCharacterStore.getState()
    let finishDecode!: () => void
    const decode = new Promise<void>((resolve) => {
      finishDecode = resolve
    })
    const lateEdit = vi.fn(() => Promise.resolve())
    const id = 'close-with-pending-edit-' + decision
    const approval = { id, approved: true }
    try {
      await library.importCharacters([character])
      library.setActiveCharacter(character.id)
      if (decision === 'discard') library.updateActiveCharacter({ name: 'Unsaved name' })
      runCharacterEdit(async () => {
        await decode
        library.updateActiveCharacter({ portrait: newPortrait })
      })
      tauri.invoke.mockImplementation((command, args) => {
        if (command === 'resolve_window_close' && (args as typeof approval).approved) {
          runCharacterEdit(lateEdit)
          return Promise.reject(new Error('Keep the test window open'))
        }
        return Promise.resolve()
      })
      render(<App />)
      await installTauriWindowClose()
      const args = tauri.invoke.mock.calls.find(([name]) => name === 'watch_window_close')?.[1]
      const { listener } = args as { listener: { onmessage: (request: string) => void } }
      act(() => listener.onmessage(id))
      if (decision === 'save') {
        expect(screen.queryByRole('alertdialog')).toBeNull()
        await act(() => {
          finishDecode()
          return decode
        })
      }
      const dialog = await screen.findByRole('alertdialog')
      await user.click(
        within(dialog).getByRole('button', {
          name: decision === 'save' ? 'Save & close' : 'Discard & close',
        }),
      )
      if (decision === 'discard') {
        expect(tauri.invoke).not.toHaveBeenCalledWith('resolve_window_close', approval)
        await act(() => {
          finishDecode()
          return decode
        })
      }
      await waitFor(() => {
        expect(tauri.invoke).toHaveBeenCalledWith('resolve_window_close', approval)
        expect(document.body.inert).toBeFalsy()
      })
      expect(lateEdit).not.toHaveBeenCalled()
      const current = useCharacterStore.getState()
      expect(current.activeCharacter?.portrait).toBe(newPortrait)
      expect(current.characters.find(({ id }) => id === character.id)?.portrait).toBe(
        decision === 'save' ? newPortrait : initialPortrait,
      )
    } finally {
      finishDecode()
      await decode
      await resolveTauriClose(false).catch(() => undefined)
      await library.deleteCharacter(character.id)
      vi.unstubAllEnvs()
    }
  })

  test('offers a response to a native Quit while an update waits for earlier writes', async () => {
    let settle!: () => void
    const queued = new Promise<void>((resolve) => {
      settle = resolve
    })
    const library = withStableCharacterLibrary(() => queued)
    const install = vi.fn(async () => {})
    const update = commitTauriExit(() => false, install)
    const prompt = vi.fn()
    const stop = onTauriClosePrompt(prompt)
    try {
      await installTauriWindowClose()
      const [, args] = tauri.invoke.mock.calls.find(([name]) => name === 'watch_window_close') ?? []
      const { listener } = args as { listener: { onmessage: (id: string) => void } }
      listener.onmessage('quit-during-update')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce())
      expect(tauri.invoke).not.toHaveBeenCalledWith('resolve_window_close', expect.anything())
      settle()
      await library
      await expect(update).resolves.toBe(false)
      expect(install).not.toHaveBeenCalled()
      await resolveTauriClose(false)
      expect(tauri.invoke).toHaveBeenCalledWith('resolve_window_close', {
        id: 'quit-during-update',
        approved: false,
      })
    } finally {
      settle()
      await update
      stop()
    }
  })

  test('keeps the same Tauri close request and in-flight save across a workspace render error', async () => {
    vi.stubEnv('TAURI_DESKTOP', 'true')
    vi.stubEnv('DEV', false)
    const { hasUnsavedChanges, saveActiveCharacter } = useCharacterStore.getState()
    let finishSave!: () => void
    const save = new Promise<void>((resolve) => {
      finishSave = resolve
    })
    let dirty = true
    const saveDraft = vi.fn(() => save)
    const wasInert = document.body.inert
    useCharacterStore.setState({ hasUnsavedChanges: () => dirty, saveActiveCharacter: saveDraft })
    try {
      render(<App />)
      await installTauriWindowClose()
      const [command, args] = tauri.invoke.mock.calls[0]
      expect(command).toBe('watch_window_close')
      const { listener } = args as { listener: { onmessage: (id: string) => void } }
      act(() => listener.onmessage('close-during-render-error'))
      const dialog = await screen.findByRole('alertdialog', {
        name: 'Save changes before closing?',
      })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save & close' }))
      expect(saveDraft).toHaveBeenCalledOnce()
      act(() => {
        tauri.workspaceError = new Error('Workspace render failed')
        for (const listener of tauri.workspaceListeners) listener()
      })
      expect(screen.getByText('Workspace render failed')).toBeTruthy()
      expect(screen.getByRole('alertdialog')).toBe(dialog)
      expect(
        within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled,
      ).toBe(true)
      await act(() => {
        dirty = false
        finishSave()
        return save
      })
      expect(tauri.invoke).toHaveBeenCalledWith('resolve_window_close', {
        id: 'close-during-render-error',
        approved: true,
      })
    } finally {
      tauri.workspaceError = undefined
      document.body.inert = wasInert
      useCharacterStore.setState({ hasUnsavedChanges, saveActiveCharacter })
      vi.unstubAllEnvs()
    }
  })
})
