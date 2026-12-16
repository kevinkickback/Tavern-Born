import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { GeneralPanel } from '@/components/settings/GeneralPanel'
import { useAppUpdatePreference } from '@/hooks/useAppUpdatePreference'
import { isConfirmationDismissed, isHintDismissed, setHintDismissed } from '@/lib/storage/hints'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'

vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '1.2.0' }))

function installElectronApi(checkForUpdate: ReturnType<typeof vi.fn>) {
  const unsubscribe = vi.fn()
  const setAutoCheck = vi.fn(async (_enabled: boolean) => undefined)
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: {
      getAppVersion: vi.fn(async () => '0.4.0'),
      checkForUpdate,
      setAutoCheck,
      onUpdateAvailable: vi.fn(() => unsubscribe),
      onUpdateNotAvailable: vi.fn(() => unsubscribe),
      onUpdateError: vi.fn(() => unsubscribe),
    },
  })
  return { setAutoCheck, unsubscribe }
}

function AppUpdateSettings() {
  useAppUpdatePreference()
  return <GeneralPanel />
}

describe('general update settings', () => {
  beforeEach(() => {
    useAppPreferencesStore.setState({ autoUpdate: true })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  test.each([
    false,
    true,
    undefined,
  ])('waits for the stored automatic update preference %s before configuring the updater', async (autoUpdate) => {
    const user = userEvent.setup()
    const checkForUpdate = vi.fn(async () => ({
      success: true,
      data: { status: 'not-available' },
      error: null,
    }))
    const { setAutoCheck } = installElectronApi(checkForUpdate)
    const storage = useAppPreferencesStore.persist.getOptions().storage!
    let resolveStored!: (value: Awaited<ReturnType<typeof storage.getItem>>) => void
    const stored = new Promise<Awaited<ReturnType<typeof storage.getItem>>>((resolve) => {
      resolveStored = resolve
    })
    vi.spyOn(storage, 'getItem').mockReturnValue(stored)
    const hydration = useAppPreferencesStore.persist.rehydrate()

    render(<AppUpdateSettings />)
    const toggle = screen.getByRole('switch')
    expect(toggle.hasAttribute('disabled')).toBe(true)
    expect(setAutoCheck).not.toHaveBeenCalled()

    await act(async () => {
      resolveStored(autoUpdate === undefined ? null : { state: { autoUpdate }, version: 0 })
      await hydration
    })
    const enabled = autoUpdate ?? true
    expect(setAutoCheck.mock.calls).toEqual([[enabled]])
    expect(toggle.getAttribute('aria-checked')).toBe(String(enabled))
    expect(toggle.hasAttribute('disabled')).toBe(false)

    await user.click(toggle)
    await user.click(toggle)
    expect(setAutoCheck.mock.calls).toEqual([[enabled], [!enabled], [enabled]])

    if (!enabled) {
      await user.click(screen.getByRole('button', { name: 'Check Now' }))
      expect(checkForUpdate).toHaveBeenCalledTimes(1)
      expect(await screen.findByRole('button', { name: 'Up to Date' })).toBeTruthy()
    }
  })

  test('describes automatic checks without promising automatic installation', () => {
    installElectronApi(
      vi.fn(async () => ({ success: true, data: { status: 'not-available' }, error: null })),
    )

    render(<GeneralPanel />)

    expect(screen.getByText('Automatically check for updates')).toBeTruthy()
    expect(
      screen.getByText(
        'Check for new releases when Tavern Born starts and notify you when one is available.',
      ),
    ).toBeTruthy()
    expect(screen.queryByText(/install updates automatically/i)).toBeNull()
  })

  test('finishes a manual check and displays a returned updater error', async () => {
    const checkForUpdate = vi.fn(async () => ({
      success: true,
      data: { status: 'error', error: 'Signature validation failed' },
      error: null,
    }))
    const { unsubscribe } = installElectronApi(checkForUpdate)

    render(<GeneralPanel />)
    await userEvent.click(screen.getByRole('button', { name: 'Check Now' }))

    expect(await screen.findByText('Error: Signature validation failed')).toBeTruthy()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Check Now' }).hasAttribute('disabled')).toBe(
        false,
      ),
    )
    expect(unsubscribe).toHaveBeenCalledTimes(3)
  })

  test('finishes a manual check when the IPC request rejects', async () => {
    installElectronApi(vi.fn(async () => Promise.reject(new Error('IPC unavailable'))))

    render(<GeneralPanel />)
    await userEvent.click(screen.getByRole('button', { name: 'Check Now' }))

    expect(await screen.findByText('Error: IPC unavailable')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Check Now' }).hasAttribute('disabled')).toBe(false)
  })

  test('restores tips and previously saved confirmation opt-outs separately', async () => {
    installElectronApi(
      vi.fn(async () => ({ success: true, data: { status: 'not-available' }, error: null })),
    )

    const tip = 'class-level-up-banner'
    const confirmationKey = 'tb:hint-dismissed:quick-actions-remove-level'
    localStorage.setItem(confirmationKey, 'true')
    setHintDismissed(tip, true)

    try {
      render(<GeneralPanel />)

      await userEvent.click(screen.getByRole('button', { name: 'Show tips again' }))
      expect(isHintDismissed(tip)).toBe(false)
      expect(isConfirmationDismissed('quick-actions-remove-level')).toBe(true)

      setHintDismissed(tip, true)
      await userEvent.click(screen.getByRole('button', { name: 'Restore warnings' }))
      expect(isConfirmationDismissed('quick-actions-remove-level')).toBe(false)
      expect(isHintDismissed(tip)).toBe(true)
    } finally {
      localStorage.removeItem(confirmationKey)
      setHintDismissed(tip, false)
    }
  })

  test('uses one update button for Tauri manual downloads', async () => {
    vi.stubGlobal('electronAPI', undefined)
    vi.stubEnv('TAURI_DESKTOP', 'true')
    vi.resetModules()
    const { GeneralPanel: NativeGeneralPanel } = await import('@/components/settings/GeneralPanel')
    const commands: string[] = []
    let finishCheck!: (value: { status: 'current' }) => void
    const checking = new Promise<{ status: 'current' }>((resolve) => {
      finishCheck = resolve
    })
    const results = [checking, { status: 'manual', version: '1.3.0' }]
    mockIPC((command) => {
      commands.push(command)
      if (command === 'check_app_update') return results.shift()
    })

    try {
      render(<NativeGeneralPanel />)

      const check = await screen.findByRole('button', { name: 'Check Now' })
      expect(screen.queryByRole('button', { name: 'Open releases' })).toBeNull()
      await userEvent.click(check)
      expect(screen.getByRole('button', { name: 'Checking…' })).toBe(check)
      expect(check.hasAttribute('disabled')).toBe(true)
      expect(check.querySelector('svg.animate-spin')).toBeTruthy()

      await act(async () => finishCheck({ status: 'current' }))
      expect(await screen.findByRole('button', { name: 'Up to Date' })).toBe(check)
      expect(check.classList.contains('border-success')).toBe(true)
      expect(screen.getByRole('status').textContent).toBe('No newer release is available.')
      expect(screen.getByRole('switch', { name: 'Automatically check for updates' })).toBeTruthy()

      await userEvent.click(check)
      expect(await screen.findByRole('button', { name: 'Open releases' })).toBe(check)
      expect(screen.getByRole('status').textContent).toBe('v1.3.0 is available.')
      expect(
        screen.queryByRole('button', { name: /^(Check Now|Download update|Install update)$/ }),
      ).toBeNull()

      await userEvent.click(check)
      expect(commands).toEqual(['check_app_update', 'check_app_update', 'open_app_releases'])
    } finally {
      clearMocks()
    }
  })

  test('uses the same button to download and prepare a signed Tauri update', async () => {
    vi.stubGlobal('electronAPI', undefined)
    vi.stubEnv('TAURI_DESKTOP', 'true')
    vi.resetModules()
    const { GeneralPanel: NativeGeneralPanel } = await import('@/components/settings/GeneralPanel')
    const commands: string[] = []
    let downloadAttempts = 0
    mockIPC((command) => {
      commands.push(command)
      if (command === 'check_app_update') return { status: 'available', version: '1.3.0' }
      if (command === 'download_app_update') {
        if (downloadAttempts++ === 0) throw new Error('The update could not be downloaded.')
        return { status: 'ready', version: '1.3.0' }
      }
    })

    try {
      render(<NativeGeneralPanel />)

      const action = await screen.findByRole('button', { name: 'Check Now' })
      await userEvent.click(action)
      expect(await screen.findByRole('button', { name: 'Download update' })).toBe(action)
      expect(screen.queryByRole('button', { name: 'Open releases' })).toBeNull()
      await userEvent.click(action)
      expect((await screen.findByRole('alert')).textContent).toBe(
        'The update could not be downloaded.',
      )
      expect(screen.getByRole('button', { name: 'Check Now' })).toBe(action)
      await userEvent.click(action)
      expect(await screen.findByRole('button', { name: 'Download update' })).toBe(action)
      await userEvent.click(action)
      expect(await screen.findByRole('button', { name: 'Install update' })).toBe(action)
      await userEvent.click(action)
      expect(
        await screen.findByRole('alertdialog', { name: 'Restart to install the update?' }),
      ).toBeTruthy()
      await userEvent.click(screen.getByRole('button', { name: 'Later' }))
      expect(commands).toEqual([
        'check_app_update',
        'download_app_update',
        'check_app_update',
        'download_app_update',
      ])
    } finally {
      clearMocks()
    }
  })

  test('shows bundled Tauri changelog history through the installed version without Electron', async () => {
    vi.stubGlobal('electronAPI', undefined)
    vi.stubEnv('TAURI_DESKTOP', 'true')
    vi.resetModules()
    const { GeneralPanel: NativeGeneralPanel } = await import('@/components/settings/GeneralPanel')
    render(<NativeGeneralPanel />)

    await userEvent.click(await screen.findByRole('button', { name: 'Changelog (v1.2.0)' }))
    const upgradeInstructions = await screen.findByRole('link', {
      name: 'See the upgrade instructions for your installation',
    })
    expect(upgradeInstructions.getAttribute('href')).toBe(
      'https://github.com/kevinkickback/Tavern-Born/blob/main/docs/upgrading.md',
    )
    expect(upgradeInstructions.getAttribute('target')).toBe('_blank')
    fireEvent.keyDown(await screen.findByRole('combobox', { name: 'Release version' }), {
      key: 'ArrowDown',
    })
    await userEvent.click(screen.getByRole('option', { name: 'v1.1.0' }))
    expect(await screen.findByRole('heading', { name: 'Changelog — v1.1.0' })).toBeTruthy()
  })
})
