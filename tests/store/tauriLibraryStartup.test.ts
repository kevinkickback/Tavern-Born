import { IDBFactory } from 'fake-indexeddb'
import { createStore, del, set } from 'idb-keyval'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CHARACTER_LIBRARY_KEY } from '@/lib/storage/characterLibrarySnapshot'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

const { invoke, openLibrary } = vi.hoisted(() => ({
  invoke: vi.fn(),
  openLibrary: vi.fn(),
}))

vi.unmock('@/lib/storage/idb-storage')
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@/lib/5etools/tauriCatalog', () => ({ installTauriCatalog: () => undefined }))
vi.mock('@/hooks/tauriWindowClose', () => ({ installTauriWindowClose: () => undefined }))

function transfer() {
  return Uint8Array.from(
    new TextEncoder().encode(
      JSON.stringify({
        kind: 'tavern-born-library-handoff',
        version: 1,
        id: crypto.randomUUID(),
        characters: [makeCharacterFixture()],
        unsupportedCharacters: [],
      }),
    ),
  ).buffer
}

beforeEach(() => {
  vi.resetModules()
  vi.doMock('@/main', () => {
    openLibrary()
    return {}
  })
  vi.stubGlobal('indexedDB', new IDBFactory())
  openLibrary.mockClear()
  invoke.mockReset().mockImplementation((command: string) => {
    if (command === 'read_profile_handoff') return Promise.resolve(new ArrayBuffer(0))
    if (command === 'inspect_electron_profile') return Promise.resolve('absent')
    return Promise.reject(new Error(`Unexpected Tauri command: ${command}`))
  })
  document.body.innerHTML = `
    <div id="tb-pre-loader">
      <div id="tb-pre-loader-title"></div>
      <div class="startup-status"></div>
      <div id="tb-pre-loader-bar"></div>
    </div>
  `
})

afterEach(() => {
  vi.doUnmock('@/main')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

test('opens a completed transfer before Electron discovery, even after a normal save', async () => {
  const { importDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  const { characterLibraryStorage } = await import('@/lib/storage/idb-storage')
  await importDesktopLibraryHandoff(transfer())
  const { snapshot, revision } = await characterLibraryStorage.read()
  if (!snapshot) throw new Error('Missing imported character library')
  const savedRevision = await characterLibraryStorage.write(revision, snapshot)
  expect(savedRevision).not.toBe(revision)

  await import('@/tauri-main')

  await vi.waitFor(() => expect(openLibrary).toHaveBeenCalledOnce())
  expect(invoke.mock.calls).toEqual([['read_profile_handoff']])
  expect(await characterLibraryStorage.read()).toEqual({ snapshot, revision: savedRevision })
})

test('keeps a staged library behind the recovery prompt even when Electron is absent', async () => {
  const { stageDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  await stageDesktopLibraryHandoff(transfer())

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alertdialog"] button')?.textContent).toBe(
      'Open Tauri library',
    )
  })
  expect(document.getElementById('tb-pre-loader-title')?.textContent).toBe(
    'Tauri library staged for transfer',
  )
  expect(invoke).toHaveBeenCalledWith('inspect_electron_profile')
  expect(openLibrary).not.toHaveBeenCalled()
})

test('pauses startup if a completed receipt has lost its library', async () => {
  const { importDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  await importDesktopLibraryHandoff(transfer())
  await del(CHARACTER_LIBRARY_KEY, createStore('keyval-store', 'keyval'))

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alert"] #tb-pre-loader-title')?.textContent).toBe(
      'Tauri library needs attention',
    )
  })
  expect(openLibrary).not.toHaveBeenCalled()
})

test.each([
  ['an unreadable character', () => [null]],
  ['duplicate character IDs', () => [makeCharacterFixture(), makeCharacterFixture()]],
])('pauses startup when a completed transfer contains %s', async (_description, damagedRows) => {
  const { importDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  await importDesktopLibraryHandoff(transfer())
  const snapshot = {
    state: { characters: damagedRows(), unsupportedCharacters: [] },
    version: 0,
  }
  await set(CHARACTER_LIBRARY_KEY, snapshot, createStore('keyval-store', 'keyval'))

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alert"] #tb-pre-loader-title')?.textContent).toBe(
      'Tauri library needs attention',
    )
  })
  expect(openLibrary).not.toHaveBeenCalled()
})

test('does not mistake a malformed receipt key on its own for a fresh library', async () => {
  await set('character-library-handoff-receipt', undefined, createStore('keyval-store', 'keyval'))

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alert"] #tb-pre-loader-title')?.textContent).toBe(
      'Tauri library needs attention',
    )
  })
  expect(openLibrary).not.toHaveBeenCalled()
})

test('offers recovery when the saved transfer status is unreadable', async () => {
  vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    throw new DOMException('Storage is unavailable', 'SecurityError')
  })

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alertdialog"] #tb-pre-loader-title')?.textContent).toBe(
      'Tauri library could not be checked',
    )
  })
  expect(openLibrary).not.toHaveBeenCalled()
})

test('checks a fresh profile without creating a database before opening the app', async () => {
  await import('@/tauri-main')

  await vi.waitFor(() => expect(openLibrary).toHaveBeenCalledOnce())
  expect(invoke.mock.calls).toEqual([['read_profile_handoff'], ['inspect_electron_profile']])
  expect(await indexedDB.databases()).toEqual([])
})
