import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AppLayout } from '@/components/layout/AppLayout'
import { AppStatusBar } from '@/components/layout/AppStatusBar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SettingsPage } from '@/pages/SettingsPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { useNotificationStore } from '@/store/notificationStore'
import { toast } from '@/store/notificationToast'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

describe('application status bar', () => {
  beforeEach(() => {
    useCharacterStore.setState({
      characters: [],
      activeCharacterId: null,
      activeCharacter: null,
    })
    useGameDataStore.setState({
      cacheStatus: 'cached',
      gameData: makeGameDataFixture(),
      sessionBundledSource: null,
      pendingCatalog: null,
      dataSourceConfig: { type: 'local', path: 'C:\\game-data', isValid: true },
      isLoading: false,
      isBackgroundRefreshing: false,
      loadProgress: null,
      error: null,
    })
  })

  afterEach(() => {
    cleanup()
    useNotificationStore.getState().clear()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  test('keeps a retained description in details while the history row shows a title and date', async () => {
    useNotificationStore.getState().recordToast({
      severity: 'warning',
      title: 'Character backup exported',
      description: 'The backup exceeds the import limit.',
    })
    render(<AppStatusBar />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Notifications, new activity' }))
    const history = screen.getByRole('dialog', { name: 'Notifications' })
    expect(history.querySelector('time')?.dateTime).toBeTruthy()
    expect(history.textContent).not.toContain('The backup exceeds the import limit.')

    await user.click(screen.getByRole('button', { name: 'Details: Character backup exported' }))
    expect(screen.getByRole('region', { name: 'Notification details' }).textContent).toContain(
      'The backup exceeds the import limit.',
    )
  })

  test('acknowledges new history on open and keeps the accessible bell name in sync with the dot', async () => {
    const user = userEvent.setup()
    const { recordToast } = useNotificationStore.getState()
    const available = { key: 'update-v2', title: 'Update available', severity: 'info' as const }
    render(<AppStatusBar />)
    const bell = screen.getByRole('button', { name: 'Notifications' })
    const dot = () => bell.querySelector('[data-notification-dot]')
    expect(dot()).toBeNull()
    await act(() => {
      toast.info('Transient progress completed', { history: false })
    })
    expect(dot()).toBeNull()

    await act(() => recordToast(available))
    expect(screen.getByRole('button', { name: 'Notifications, new activity' })).toBe(bell)
    expect(dot()?.getAttribute('aria-hidden')).toBe('true')

    bell.focus()
    await user.keyboard('{Enter}')
    const history = screen.getByRole('dialog', { name: 'Notifications' })
    expect(history.textContent).toContain('Update available')
    expect(screen.getByRole('button', { name: 'Notifications' })).toBe(bell)
    expect(dot()).toBeNull()

    await act(() => recordToast({ severity: 'success', title: 'Character saved' }))
    expect(history.textContent).toContain('Character saved')
    expect(dot()).toBeNull()
    await user.keyboard('{Escape}')
    expect(dot()).toBeNull()

    await act(() => recordToast(available))
    expect(dot()).toBeNull()
    await act(() => recordToast({ ...available, title: 'Update ready' }))
    expect(screen.getByRole('button', { name: 'Notifications, new activity' })).toBe(bell)
    expect(dot()).not.toBeNull()
  })

  test('keeps keyboard focus after the last group member is removed and a new notice arrives', async () => {
    const user = userEvent.setup()
    const { recordToast } = useNotificationStore.getState()
    const group = { key: 'class-level-up:hero', title: 'Class level gains' }
    recordToast({ severity: 'success', title: 'Fighter is now level 2.', group })
    recordToast({ severity: 'success', title: 'Fighter is now level 3.', group })
    render(<AppStatusBar />)

    await user.click(screen.getByRole('button', { name: 'Notifications, new activity' }))
    await user.click(
      screen.getByRole('button', { name: 'View grouped notifications: Class level gains' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Delete notification: Fighter is now level 3.' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Delete notification: Fighter is now level 2.' }),
    )
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Notifications' }))
    await user.tab()
    const close = screen.getByRole('button', { name: 'Close notifications' })
    expect(document.activeElement).toBe(close)

    await act(() => recordToast({ severity: 'info', title: 'Game data updated' }))
    expect(
      screen.getByRole('button', { name: 'Delete notification: Game data updated' }),
    ).toBeTruthy()
    expect(document.activeElement).toBe(close)
  })

  test('returns focus to the remaining notice when a group no longer needs an info button', async () => {
    const user = userEvent.setup()
    const { recordToast } = useNotificationStore.getState()
    const group = { key: 'class-level-up:hero', title: 'Class level gains' }
    recordToast({ severity: 'success', title: 'Fighter is now level 2.', group })
    recordToast({ severity: 'success', title: 'Fighter is now level 3.', group })
    render(<AppStatusBar />)

    await user.click(screen.getByRole('button', { name: 'Notifications, new activity' }))
    await user.click(
      screen.getByRole('button', { name: 'View grouped notifications: Class level gains' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Delete notification: Fighter is now level 3.' }),
    )
    await user.click(screen.getByRole('button', { name: 'Back to notifications' }))

    expect(
      screen.queryByRole('button', { name: /^View grouped notifications|^Details/ }),
    ).toBeNull()
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Delete notification: Fighter is now level 2.' }),
    )
  })

  test('keeps focus in the center when incoming notices evict a focused action', async () => {
    const user = userEvent.setup()
    const { recordToast } = useNotificationStore.getState()
    const group = { key: 'class-level-up:hero', title: 'Class level gains' }
    recordToast({ severity: 'success', title: 'Fighter is now level 2.', group })
    recordToast({ severity: 'success', title: 'Fighter is now level 3.', group })
    for (let index = 1; index <= 28; index++) {
      recordToast({ severity: 'info', title: `Catalog notice ${index}` })
    }
    render(<AppStatusBar />)

    await user.click(screen.getByRole('button', { name: 'Notifications, new activity' }))
    screen.getByRole('button', { name: 'View grouped notifications: Class level gains' }).focus()
    await act(() => recordToast({ severity: 'info', title: 'Game data updated' }))
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Delete notification: Fighter is now level 3.' }),
    )
    await act(() => recordToast({ severity: 'info', title: 'Update available' }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Notifications' }))
  })

  test.each(['local', 'remote'] as const)('labels %s content in the same status slot', (type) => {
    useGameDataStore.setState({
      dataSourceConfig: { type, path: 'example', isValid: true },
    })

    render(<AppStatusBar />)

    const status = screen.getByTestId('game-data-status')
    expect(status.textContent).toBe('Additional Content Loaded')
    expect(status.querySelector('svg')?.classList.contains('text-accent')).toBe(true)
    expect(status.classList.contains('text-accent')).toBe(false)
  })

  test('uses the catalog slot for update checks and restores it after success or failure', async () => {
    render(<AppStatusBar />)
    const status = screen.getByTestId('game-data-status')

    await act(() => useGameDataStore.setState({ isBackgroundRefreshing: true }))
    expect(status.textContent).toBe('Checking for game data updates')
    expect(status.querySelector('svg')?.classList.contains('animate-spin')).toBe(true)
    expect(screen.queryByText('Additional Content Loaded')).toBeNull()

    await act(() =>
      useGameDataStore.setState({ isBackgroundRefreshing: false, cacheStatus: 'fetched' }),
    )
    expect(status.textContent).toBe('Additional Content Loaded')

    await act(() => useGameDataStore.setState({ isBackgroundRefreshing: true }))
    await act(() =>
      useGameDataStore.setState({
        isBackgroundRefreshing: false,
        cacheStatus: 'remote-cache',
        error: 'Source is offline',
      }),
    )
    expect(status.textContent).toBe('Additional Content Loaded')
    expect(status.getAttribute('title')).toBe('Source is offline')
    expect(status.querySelector('svg')?.classList.contains('text-accent')).toBe(false)
    expect(status.querySelector('svg')?.classList.contains('animate-spin')).toBe(false)
  })

  test.each([false, true])('labels the bundled catalog when the fallback is %s', (fallback) => {
    const bundled = {
      type: 'bundled' as const,
      path: 'srd/core',
      packId: 'tavern-born-srd-core',
      packVersion: '1.0.0',
      isValid: true,
    }
    useGameDataStore.setState(
      fallback
        ? { cacheStatus: 'session-srd', sessionBundledSource: bundled }
        : { cacheStatus: 'fetched', dataSourceConfig: bundled },
    )

    render(<AppStatusBar />)

    const status = screen.getByTestId('game-data-status')
    const label = 'SRD Content Only'
    expect(status.textContent).toBe(label)
    expect(screen.getByText(label).classList.contains('text-muted-foreground')).toBe(true)
    expect(status.getAttribute('title')).toBe(
      fallback
        ? 'Additional content is unavailable. Open Game Data for details.'
        : 'tavern-born-srd-core 1.0.0',
    )
  })

  test('shows loading progress and the current resource', () => {
    useGameDataStore.setState({
      isLoading: true,
      loadProgress: { current: 3, total: 12, resource: 'spells.json' },
    })

    render(<AppStatusBar />)

    const status = screen.getByTestId('game-data-status')
    expect(status.textContent).toContain('Loading game data 3/12')
    expect(status.getAttribute('title')).toBe('spells.json')
  })

  test.each([
    ['update', 'Game data update available', 'Game data update'],
    ['review', 'Review game data', 'Review game data'],
    ['reload', 'Restore additional content', 'Restore additional content'],
    ['recovery', 'Review game data', 'Review game data'],
  ] as const)('opens the %s review independently of app updates', async (reason, linkName, title) => {
    const user = userEvent.setup()
    const openAppUpdate = vi.fn()
    vi.stubGlobal('electronAPI', { getAppVersion: () => Promise.resolve('0.6.0') })
    const data = makeGameDataFixture()
    const config = { type: 'remote' as const, path: 'https://example.test', isValid: true }
    render(
      <MemoryRouter>
        <AppStatusBar onOpenAppUpdate={openAppUpdate} />
        <Routes>
          <Route path="/" element={<p>Home</p>} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link', { name: 'Game data update available' })).toBeNull()
    await act(() =>
      useGameDataStore.setState({
        gameData: data,
        dataSourceConfig: config,
        pendingCatalog: {
          candidate: { config, data, identity: config, keys: [], warnings: [] },
          reason,
          removals: [],
          incompleteRemovalPreview: reason !== 'update',
        },
      }),
    )
    const dataUpdate = screen.getByRole('link', { name: linkName })
    if (reason !== 'update')
      expect(screen.queryByRole('link', { name: 'Game data update available' })).toBeNull()
    const appUpdate = screen.getByRole('button', { name: 'App update available' })
    expect(dataUpdate.parentElement?.contains(screen.getByText('Additional Content Loaded'))).toBe(
      true,
    )
    expect(appUpdate.parentElement?.contains(await screen.findByText('v0.6.0'))).toBe(true)

    await user.click(appUpdate)
    expect(openAppUpdate).toHaveBeenCalledTimes(1)
    await user.click(dataUpdate)
    const heading = await screen.findByRole('heading', { name: title })
    expect(Boolean(screen.queryByText(/rebuilt rules match what you last used/))).toBe(
      reason === 'reload',
    )
    expect(Boolean(screen.queryByText(/couldn’t confirm a match/))).toBe(reason === 'recovery')
    expect(Boolean(screen.queryByText(/This preview may miss some removals/))).toBe(
      reason !== 'update',
    )
    expect(
      screen.getByRole('button', {
        name:
          reason === 'reload'
            ? 'Restore additional content'
            : reason === 'recovery'
              ? 'Use additional content'
              : 'Apply game data update',
      }),
    ).toBeTruthy()
    expect(heading.closest('section')).toBe(document.activeElement)
    expect(openAppUpdate).toHaveBeenCalledTimes(1)

    await act(() => useGameDataStore.setState({ pendingCatalog: null }))
    expect(screen.queryByRole('link', { name: linkName })).toBeNull()
    expect(screen.getByRole('button', { name: 'App update available' })).toBe(appUpdate)
  })

  test('shows the built-in rules fallback outside the footer before a preview is ready', async () => {
    const user = userEvent.setup()
    const bundled = {
      type: 'bundled' as const,
      path: 'srd/core',
      packId: 'tavern-born-srd-core',
      packVersion: '1.0.0',
      isValid: true,
    }
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={['/compendium']}>
          <AppLayout>
            <Routes>
              <Route path="/" element={<p>Characters</p>} />
              <Route path="/compendium" element={<p>Compendium</p>} />
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </AppLayout>
        </MemoryRouter>
      </TooltipProvider>,
    )
    expect(screen.queryByRole('link', { name: 'Open Game Data' })).toBeNull()
    await act(() =>
      useGameDataStore.setState({
        sessionBundledSource: bundled,
        cacheStatus: 'session-srd',
        isBackgroundRefreshing: true,
      }),
    )
    expect(
      screen.getByText('Some character options may be unavailable.', { exact: false }),
    ).toBeTruthy()
    await user.click(screen.getByRole('link', { name: 'Open Game Data' }))
    const section = screen.getByRole('region', { name: 'Using built-in rules' })
    expect(section.textContent).toContain('couldn’t use its saved copy')
    expect(section).toBe(document.activeElement)
    expect(screen.queryByRole('link', { name: 'Open Game Data' })).toBeNull()
    await act(() => useGameDataStore.setState({ sessionBundledSource: null }))
    expect(screen.queryByRole('region', { name: 'Using built-in rules' })).toBeNull()
  })

  test.each([
    '/',
    '/settings?section=appearance',
  ])('keeps the built-in rules banner off %s', (path) => {
    useGameDataStore.setState({
      sessionBundledSource: {
        type: 'bundled',
        path: 'srd/core',
        packId: 'srd',
        packVersion: '1',
        isValid: true,
      },
      cacheStatus: 'session-srd',
    })
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={[path]}>
          <AppLayout>
            <h2>Workspace content</h2>
          </AppLayout>
        </MemoryRouter>
      </TooltipProvider>,
    )
    expect(screen.getByRole('heading', { name: 'Workspace content' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Open Game Data' })).toBeNull()
    expect(screen.getByTestId('game-data-status').textContent).toBe('SRD Content Only')
  })

  test('a verified rebuild waiting for an edit to finish has no manual restore button', async () => {
    const user = userEvent.setup()
    const data = makeGameDataFixture()
    const config = { type: 'remote' as const, path: 'https://example.test', isValid: true }
    useGameDataStore.setState({
      pendingCatalog: {
        candidate: { config, identity: config, data, keys: [], warnings: [] },
        reason: 'reload',
        removals: [],
        incompleteRemovalPreview: false,
        restoreWhenIdle: true,
      },
    })
    render(
      <MemoryRouter>
        <AppStatusBar />
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('link', { name: 'Additional content ready' }))
    expect(
      screen.getByText('Restores automatically when you finish character editing.'),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Restore additional content' })).toBeNull()
  })

  test('keeps character and game data status alongside the Notifications button', () => {
    const character = makeCharacterFixture({ name: 'Aelar' })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    render(<AppStatusBar />)

    expect(screen.getByRole('status', { name: 'Character save status' }).textContent).toBe(
      'Character saved',
    )
    expect(screen.getByRole('status', { name: 'Game data status' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy()
  })
})
