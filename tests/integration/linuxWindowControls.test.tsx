import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LinuxWindowControls } from '@/components/layout/LinuxWindowControls'

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen }))

function nativeWindow() {
  const unlisten = vi.fn()
  let resized: (() => void) | undefined
  let maximized = false
  listen.mockImplementation((_event: string, callback: () => void) => {
    resized = callback
    return Promise.resolve(unlisten)
  })
  invoke.mockImplementation((command: string) =>
    Promise.resolve(command === 'plugin:window|is_maximized' ? maximized : undefined),
  )
  return {
    unlisten,
    maximizeFromWindowManager: () => {
      maximized = true
      resized?.()
    },
  }
}

beforeEach(() => {
  invoke.mockReset()
  listen.mockReset()
})
afterEach(cleanup)

test('the custom controls request native actions and reflect a window-manager maximize', async () => {
  const { maximizeFromWindowManager, unlisten } = nativeWindow()
  const user = userEvent.setup()
  const view = render(<LinuxWindowControls />)
  const maximize = await screen.findByRole('button', { name: 'Maximize window' })
  expect(invoke).toHaveBeenCalledWith('plugin:window|set_decorations', {
    label: 'main',
    value: false,
  })

  await user.click(screen.getByRole('button', { name: 'Minimize window' }))
  await user.click(maximize)
  expect(invoke).toHaveBeenCalledWith('plugin:window|minimize', { label: 'main' })
  expect(listen).toHaveBeenCalledWith('tauri://resize', expect.any(Function), {
    target: { kind: 'Window', label: 'main' },
  })

  await act(async () => maximizeFromWindowManager())
  await user.click(screen.getByRole('button', { name: 'Restore window' }))
  await user.click(screen.getByRole('button', { name: 'Close window' }))
  expect(
    invoke.mock.calls.filter(([command]) => command === 'plugin:window|toggle_maximize'),
  ).toHaveLength(2)
  expect(invoke).toHaveBeenCalledWith('plugin:window|close', { label: 'main' })

  view.unmount()
  expect(unlisten).toHaveBeenCalledOnce()
})

test('custom controls stay hidden if Tauri rejects the decoration command', async () => {
  nativeWindow()
  invoke.mockRejectedValueOnce(new Error('Unsupported'))
  render(<LinuxWindowControls />)
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('plugin:window|set_decorations', {
      label: 'main',
      value: false,
    }),
  )
  expect(screen.queryByRole('group', { name: 'Window controls' })).toBeNull()
})
