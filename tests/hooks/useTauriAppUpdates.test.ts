import { beforeEach, expect, test, vi } from 'vitest'

const { invoke, save, draftSaved } = vi.hoisted(() => ({
  invoke: vi.fn(),
  save: vi.fn(),
  draftSaved: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke,
  Channel: class Channel {
    constructor(readonly onmessage: (value: unknown) => void) {}
  },
}))

vi.mock('@/hooks/saveDraftForExit', async (load) => ({
  ...(await load<typeof import('@/hooks/saveDraftForExit')>()),
  saveDraftForExit: save,
  isSavedDraftForExit: draftSaved,
}))

import {
  cancelTauriAppUpdateDownload,
  checkTauriAppUpdate,
  downloadTauriAppUpdate,
  installTauriAppUpdate,
  openTauriReleaseDownloads,
  useTauriAppUpdates,
} from '@/hooks/useTauriAppUpdates'

import { useCharacterStore, withStableCharacterLibrary } from '@/store/characterStore'

beforeEach(() => {
  vi.resetAllMocks()
  useTauriAppUpdates.setState({ result: null, busy: null, error: null, progress: null })
})

test('exposes the existing release download path when the native package has no update feed', async () => {
  invoke
    .mockResolvedValueOnce({ status: 'manual', version: '1.3.0' })
    .mockResolvedValueOnce(undefined)
  await checkTauriAppUpdate()
  expect(useTauriAppUpdates.getState().result).toEqual({ status: 'manual', version: '1.3.0' })
  await downloadTauriAppUpdate()
  await openTauriReleaseDownloads()
  expect(invoke.mock.calls).toEqual([['check_app_update'], ['open_app_releases']])
})

test('keeps a verified update ready when a draft cannot be saved and installs only after a successful retry', async () => {
  invoke.mockResolvedValueOnce({ status: 'available', version: '1.2.0' })
  invoke.mockResolvedValueOnce({ status: 'ready', version: '1.2.0' })
  invoke.mockRejectedValueOnce('The installer could not be launched.')
  const session = Symbol('editable character')
  save.mockResolvedValue(session)
  draftSaved.mockReturnValueOnce(false).mockReturnValueOnce(true)

  await checkTauriAppUpdate()
  await downloadTauriAppUpdate()
  await installTauriAppUpdate()
  expect(draftSaved).toHaveBeenCalledWith(session)
  expect(invoke).not.toHaveBeenCalledWith('install_app_update', expect.anything())
  expect(useTauriAppUpdates.getState()).toMatchObject({
    result: { status: 'ready', version: '1.2.0' },
    busy: null,
    error: 'Review your active character before restarting.',
  })

  await installTauriAppUpdate()
  expect(invoke).toHaveBeenLastCalledWith('install_app_update', { version: '1.2.0' })
  expect(useTauriAppUpdates.getState()).toMatchObject({
    result: { status: 'ready', version: '1.2.0' },
    busy: null,
    error: 'The installer could not be launched.',
  })
})

test('waits for the library and checks for a newer draft before invoking restart', async () => {
  useTauriAppUpdates.setState({ result: { status: 'ready', version: '1.2.0' } })
  const session = Symbol('active draft')
  save.mockResolvedValue(session)
  draftSaved.mockReturnValue(false)
  let settle!: () => void
  const queued = new Promise<void>((resolve) => {
    settle = resolve
  })
  const previousInert = document.body.inert
  const library = withStableCharacterLibrary(() => queued)
  const installing = installTauriAppUpdate()
  try {
    await vi.waitFor(() => expect(document.body.inert).toBe(true))
    expect(draftSaved).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
    await expect(useCharacterStore.getState().duplicateCharacter('late')).rejects.toThrow('closing')
  } finally {
    settle()
    await library
    await installing
  }
  expect(draftSaved).toHaveBeenCalledWith(session)
  expect(invoke).not.toHaveBeenCalled()
  expect(document.body.inert).toBe(previousInert)
  expect(useTauriAppUpdates.getState().error).toBe(
    'Review your active character before restarting.',
  )
})

test('cancels an active download and leaves the same offer available to retry', async () => {
  useTauriAppUpdates.setState({ result: { status: 'available', version: '1.2.0' } })
  let stopDownload: () => void = () => undefined
  const download = new Promise((_, reject) => {
    stopDownload = () => reject('Download cancelled.')
  })
  invoke.mockReturnValueOnce(download).mockImplementationOnce(() => {
    stopDownload()
  })

  const pending = downloadTauriAppUpdate()
  expect(useTauriAppUpdates.getState().busy).toBe('downloading')
  await cancelTauriAppUpdateDownload()
  await pending
  expect(invoke).toHaveBeenLastCalledWith('cancel_app_update')
  expect(useTauriAppUpdates.getState()).toMatchObject({
    result: { status: 'available', version: '1.2.0' },
    busy: null,
    error: null,
  })
})
