import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ipcRenderer } from 'electron'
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
import '../../electron/preload'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

const bridge = vi.hoisted(() => ({
  expose: vi.fn<(name: string, api: Window['electronAPI']) => void>(),
  invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(async () => undefined),
  send: vi.fn(),
}))

const tauri = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: unknown) => Promise<unknown>>(async () => undefined),
  workspaceError: undefined as Error | undefined,
}))

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    constructor(readonly onmessage: (id: string) => void) {}
  },
  invoke: tauri.invoke,
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    contextBridge: { exposeInMainWorld: bridge.expose },
    ipcRenderer: Object.assign(new EventEmitter(), { invoke: bridge.invoke, send: bridge.send }),
  }
})

// Keep the real application subscription and dialog, without initializing unrelated data or pages.
vi.mock('@/hooks/data/useDataInit', () => ({ useDataInit: () => {} }))
vi.mock('@/components/layout/AppLayout', () => ({
  AppLayout: ({
    children,
    onOpenAppUpdate,
  }: PropsWithChildren<{ onOpenAppUpdate?: () => void }>) => {
    if (tauri.workspaceError) throw tauri.workspaceError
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
}))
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

const api = bridge.expose.mock.calls.find(([name]) => name === 'electronAPI')?.[1]
if (!api) throw new Error('Preload did not expose electronAPI')

function requestClose() {
  act(() => {
    ipcRenderer.emit('app:confirmClose', { sender: { send: vi.fn() } }, 'unexpected payload')
  })
}

describe('close-confirmation preload and application lifecycle', () => {
  beforeEach(() => {
    ipcRenderer.removeAllListeners()
    vi.clearAllMocks()
    bridge.invoke.mockImplementation(async (channel) =>
      channel === 'update:download' ? { success: true } : undefined,
    )
    vi.stubGlobal('electronAPI', api)
    window.location.hash = '/'
  })

  afterEach(() => {
    cleanup()
    useGameDataStore.setState({ cacheStatus: 'unknown', isStartupRecovering: false, error: null })
    useNotificationStore.getState().clear()
    ipcRenderer.removeAllListeners()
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

  test('update subscriptions forward only the payload and clean up individually', () => {
    const callback = vi.fn()
    const unsubscribeFirst = api.onUpdateAvailable(callback)
    const unsubscribeSecond = api.onUpdateAvailable(callback)
    const update = { version: '2.0.0', changelog: null, useReleaseDownloadPage: true }
    const nativeEvent = { sender: { send: vi.fn() } }

    unsubscribeFirst()
    ipcRenderer.emit('update-available', nativeEvent, update, 'unexpected extra argument')
    unsubscribeSecond()
    ipcRenderer.emit('update-available', nativeEvent, update)

    expect(callback.mock.calls).toEqual([[update]])
  })

  test('keeps an open app update and its download version independent of later checks', async () => {
    const user = userEvent.setup()
    render(<App />)
    const announce = (version: string) => {
      ipcRenderer.emit(
        'update-available',
        {},
        { version, changelog: null, useReleaseDownloadPage: false },
      )
    }

    act(() => {
      announce('0.7.0')
    })
    await user.click(screen.getByRole('button', { name: 'App update available' }))
    const install = await screen.findByRole('button', { name: 'Download 0.7.0' })
    act(() => {
      ipcRenderer.emit('update-not-available', {})
    })
    expect(screen.queryByRole('button', { name: 'App update available' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Download 0.7.0' })).toBe(install)

    await user.click(install)
    act(() => {
      announce('0.8.0')
    })
    expect(await screen.findByRole('heading', { name: 'Downloading v0.7.0...' })).toBeTruthy()
    expect(screen.getByText('Update v0.8.0 available')).toBeTruthy()
  })

  test('opens the download page through the preload bridge for a release-page update', async () => {
    const user = userEvent.setup()
    bridge.invoke.mockImplementation(async (channel) =>
      channel === 'update:open-download-page' ? { success: true } : undefined,
    )
    render(<App />)
    act(() => {
      ipcRenderer.emit(
        'update-available',
        {},
        {
          version: '0.7.1',
          changelog: null,
          useReleaseDownloadPage: true,
        },
      )
    })
    await user.click(screen.getByRole('button', { name: 'App update available' }))
    await user.click(await screen.findByRole('button', { name: 'Open download page' }))
    expect(bridge.invoke).toHaveBeenCalledWith('update:open-download-page')
    expect(bridge.invoke).not.toHaveBeenCalledWith('update:download')
    expect(screen.queryByRole('button', { name: 'Download 0.7.1' })).toBeNull()
  })

  test('reopens a completed download directly after dismissing it', async () => {
    const user = userEvent.setup()
    render(<App />)
    act(() => {
      ipcRenderer.emit(
        'update-available',
        {},
        {
          version: '0.7.0',
          changelog: null,
          useReleaseDownloadPage: false,
        },
      )
    })
    const action = screen.getByRole('button', { name: 'App update available' })
    const open = () => user.click(action)
    await open()
    await user.click(await screen.findByRole('button', { name: 'Download 0.7.0' }))
    expect(await screen.findByRole('heading', { name: 'Downloading v0.7.0...' })).toBeTruthy()
    act(() => ipcRenderer.emit('update-downloaded', {}, { version: '0.7.0' }))

    const dismissals = [
      () => user.click(screen.getByRole('button', { name: 'Later' })),
      () => user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' })),
      () => user.keyboard('{Escape}'),
    ]
    for (const dismiss of dismissals) {
      await dismiss()
      expect(screen.queryByRole('dialog')).toBeNull()
      await waitFor(() => expect(document.activeElement).toBe(action))
      await open()
      expect(screen.getByRole('dialog', { name: 'Update Ready' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Restart' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Download 0.7.0' })).toBeNull()
    }
    expect(bridge.invoke.mock.calls.filter(([channel]) => channel === 'update:download')).toEqual([
      ['update:download'],
    ])
    expect(bridge.invoke).not.toHaveBeenCalledWith('update:install')
  })

  test('opens directly to Restart after reloading a renderer with a completed download', async () => {
    const user = userEvent.setup()
    bridge.invoke.mockImplementation(async (channel) =>
      channel === 'update:status' ? { status: 'downloaded', version: '0.7.0' } : undefined,
    )
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'App update available' }))
    expect(await screen.findByRole('dialog', { name: 'Update Ready' })).toBeTruthy()
    expect(bridge.invoke).not.toHaveBeenCalledWith('update:download')
  })

  test('delivers no event or payload and removes the exact wrapper', () => {
    const callback = vi.fn()
    const unsubscribe = api.onConfirmClose(callback)

    ipcRenderer.emit('app:confirmClose', { sender: { send: vi.fn() } }, 'unexpected payload')

    expect(callback.mock.calls).toEqual([[]])
    expect(ipcRenderer.listeners('app:confirmClose')).not.toContain(callback)
    unsubscribe()
    expect(ipcRenderer.listenerCount('app:confirmClose')).toBe(0)
    ipcRenderer.emit('app:confirmClose', { sender: {} })
    expect(callback).toHaveBeenCalledTimes(1)
  })

  test('cleanup preserves other subscriptions, even for the same callback', () => {
    const callback = vi.fn()
    const otherCallback = vi.fn()
    const first = api.onConfirmClose(callback)
    const second = api.onConfirmClose(callback)
    const other = api.onConfirmClose(otherCallback)

    first()
    first()
    ipcRenderer.emit('app:confirmClose', { sender: {} })

    expect(callback.mock.calls).toEqual([[]])
    expect(otherCallback.mock.calls).toEqual([[]])
    expect(ipcRenderer.listenerCount('app:confirmClose')).toBe(2)
    second()
    other()
    expect(ipcRenderer.listenerCount('app:confirmClose')).toBe(0)
  })

  test('Strict Mode mount, unmount and remount clean up only the dialog subscription', async () => {
    const otherCallback = vi.fn()
    const unsubscribeOther = api.onConfirmClose(otherCallback)
    const view = render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
    await screen.findByText('Home page')
    expect(ipcRenderer.listenerCount('app:confirmClose')).toBe(2)

    requestClose()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    view.unmount()
    expect(ipcRenderer.listenerCount('app:confirmClose')).toBe(1)

    render(<App />)
    await screen.findByText('Home page')
    expect(ipcRenderer.listenerCount('app:confirmClose')).toBe(2)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    requestClose()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(otherCallback.mock.calls).toEqual([[], []])
    cleanup()
    unsubscribeOther()
    expect(ipcRenderer.listenerCount('app:confirmClose')).toBe(0)
  })

  test('Cancel keeps the app open and a later close request opens confirmation again', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home page')

    requestClose()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(bridge.send).not.toHaveBeenCalled()

    requestClose()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(bridge.send).not.toHaveBeenCalled()
  })

  test('Discard & close sends only the existing force-close command', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home page')

    requestClose()
    await user.click(screen.getByRole('button', { name: 'Discard & close' }))

    expect(bridge.send.mock.calls).toEqual([['app:forceClose']])
  })

  test('Save & close waits for a successful save with no newer edits', async ({
    onTestFinished,
  }) => {
    const user = userEvent.setup()
    const { saveActiveCharacter, hasUnsavedChanges } = useCharacterStore.getState()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => {
      useCharacterStore.setState({ saveActiveCharacter, hasUnsavedChanges })
      log.mockRestore()
    })
    let dirty = true
    let acknowledgeSave!: () => void
    const firstAcknowledgement = new Promise<void>((resolve) => {
      acknowledgeSave = resolve
    })
    const save = vi
      .fn<typeof saveActiveCharacter>()
      .mockRejectedValueOnce(new Error('Storage unavailable'))
      .mockReturnValueOnce(firstAcknowledgement)
      .mockImplementationOnce(() => {
        dirty = false
        return Promise.resolve()
      })
    useCharacterStore.setState({ saveActiveCharacter: save, hasUnsavedChanges: () => dirty })
    render(<App />)
    await screen.findByText('Home page')
    bridge.send.mockClear()
    requestClose()
    const dialog = screen.getByRole('alertdialog', { name: 'Save changes before closing?' })
    const saveButton = () => within(dialog).getByRole('button', { name: 'Save & close' })

    await user.click(saveButton())
    await screen.findByText('Could not save character')
    expect(bridge.send).not.toHaveBeenCalled()

    await user.click(saveButton())
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Saving…' }).disabled,
    ).toBe(true)
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Discard & close' }).disabled,
    ).toBe(true)
    await user.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBe(dialog)
    requestClose()
    expect(screen.getByRole('alertdialog')).toBe(dialog)
    expect(bridge.send).not.toHaveBeenCalled()

    await act(async () => acknowledgeSave())
    await screen.findByText('Your draft changed while saving. Select Save & close again.')
    expect(bridge.send).not.toHaveBeenCalled()

    await user.click(saveButton())
    expect(save).toHaveBeenCalledTimes(3)
    expect(bridge.send.mock.calls).toEqual([['app:forceClose']])
  })

  test('the application still mounts without an Electron bridge', async () => {
    vi.stubGlobal('electronAPI', undefined)
    const view = render(<App />)
    await screen.findByText('Home page')

    expect(ipcRenderer.listenerCount('app:confirmClose')).toBe(0)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    view.unmount()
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
      const view = render(<App />)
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
      tauri.workspaceError = new Error('Workspace render failed')
      view.rerender(<App />)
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
