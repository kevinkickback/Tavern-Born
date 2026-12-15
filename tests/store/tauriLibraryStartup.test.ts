import { IDBFactory } from 'fake-indexeddb'
import { createStore, del, get, set } from 'idb-keyval'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  CHARACTER_LIBRARY_KEY,
  CHARACTER_LIBRARY_REVISION_KEY,
} from '@/lib/storage/characterLibrarySnapshot'
import {
  APP_PREFERENCES_STORAGE_KEY,
  BUNDLED_INTRO_KEY,
  PENDING_LOCAL_PREFERENCES_KEY,
  SHEET_EXPORT_PREFERENCES_KEY,
  THEME_ACCENT_KEY,
  THEME_APPEARANCE_KEY,
} from '@/lib/storage/profileStorageKeys'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

const { invoke, mountTauriTitleBar, openLibrary } = vi.hoisted(() => ({
  invoke: vi.fn(),
  mountTauriTitleBar: vi.fn(),
  openLibrary: vi.fn(),
}))

vi.unmock('@/lib/storage/idb-storage')
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@/components/layout/TauriTitleBar', () => ({ mountTauriTitleBar }))
vi.mock('@/components/layout/tauriExternalLinks', () => ({ openTauriExternalLink: vi.fn() }))
vi.mock('@/lib/5etools/tauriCatalog', () => ({ installTauriCatalog: () => undefined }))
vi.mock('@/hooks/tauriWindowClose', () => ({ installTauriWindowClose: () => undefined }))
vi.mock('@/lib/tauriTitleBar', () => ({ invokeTitleBarWindow: () => Promise.resolve() }))

function transfer(playerState?: object) {
  return Uint8Array.from(
    new TextEncoder().encode(
      JSON.stringify({
        kind: 'tavern-born-library-handoff',
        version: playerState ? 3 : 1,
        id: crypto.randomUUID(),
        characters: [makeCharacterFixture()],
        unsupportedCharacters: [],
        ...(playerState && { playerState }),
      }),
    ),
  ).buffer
}

beforeEach(() => {
  vi.resetModules()
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0)')
  vi.doMock('@/main', () => {
    openLibrary()
    return {}
  })
  vi.stubGlobal('indexedDB', new IDBFactory())
  localStorage.clear()
  mountTauriTitleBar.mockClear()
  openLibrary.mockClear()
  invoke.mockReset().mockImplementation((command: string) => {
    if (command === 'read_profile_handoff') return Promise.resolve(new ArrayBuffer(0))
    if (command === 'read_posix_activation') return Promise.resolve({ seal: null, required: false })
    if (command === 'inspect_electron_profile') return Promise.resolve('absent')
    return Promise.reject(new Error(`Unexpected Tauri command: ${command}`))
  })
  document.body.innerHTML = `
    <div id="tb-pre-loader">
      <h1 id="tb-pre-loader-title">Tavern Born</h1>
      <h2 id="tb-pre-loader-notice" hidden></h2>
      <div class="startup-status"></div>
      <div class="startup-progress-slot"><div id="tb-pre-loader-bar"></div></div>
    </div>
  `
})

const pdfSettings = '{"default":{"pages":{"notes":true},"content":{}}}'
const localPreferences = {
  [THEME_ACCENT_KEY]: 'rose',
  [THEME_APPEARANCE_KEY]: 'light',
  [SHEET_EXPORT_PREFERENCES_KEY]: pdfSettings,
  [BUNDLED_INTRO_KEY]: '1',
}

test('reports the stage of a malformed transfer without sending its private contents to Rust', async () => {
  const bytes = Uint8Array.from(new TextEncoder().encode('A private malformed profile')).buffer
  invoke.mockImplementation((command: string) => {
    if (command === 'read_profile_handoff') return Promise.resolve(bytes)
    if (command === 'profile_handoff_mode') return Promise.resolve('stage')
    return Promise.resolve()
  })

  await import('@/tauri-main')
  await vi.dynamicImportSettled()

  expect(invoke).toHaveBeenCalledWith('abort_profile_handoff', { step: 'stage-decode' })
  expect(openLibrary).not.toHaveBeenCalled()
  expect(await indexedDB.databases()).toEqual([])
})

test('finishes a partly applied preference transfer before loading the main app', async () => {
  const { importDesktopLibraryHandoff, restorePendingDesktopLocalPreferences } = await import(
    '@/lib/storage/desktopLibraryHandoff'
  )
  const bytes = transfer({
    [APP_PREFERENCES_STORAGE_KEY]: {
      state: { themeAccent: 'rose', themeAppearance: 'light' },
      version: 0,
    },
    [PENDING_LOCAL_PREFERENCES_KEY]: localPreferences,
  })
  const transferId = await importDesktopLibraryHandoff(bytes)
  localStorage.setItem(THEME_ACCENT_KEY, 'rose')
  await expect(importDesktopLibraryHandoff(bytes)).resolves.toBe(transferId)
  openLibrary.mockImplementationOnce(() => {
    for (const [key, value] of Object.entries(localPreferences)) {
      expect(localStorage.getItem(key)).toBe(value)
    }
  })

  await import('@/tauri-main')

  await vi.waitFor(() => expect(openLibrary).toHaveBeenCalledOnce())
  expect(invoke.mock.calls).toEqual([['read_profile_handoff']])
  expect(
    await get(PENDING_LOCAL_PREFERENCES_KEY, createStore('keyval-store', 'keyval')),
  ).toBeUndefined()
  localStorage.removeItem(SHEET_EXPORT_PREFERENCES_KEY)
  await expect(importDesktopLibraryHandoff(bytes)).resolves.toBe(transferId)
  await restorePendingDesktopLocalPreferences()
  expect(localStorage.getItem(SHEET_EXPORT_PREFERENCES_KEY)).toBeNull()
})

test('refuses a malformed PDF context before accepting the library transfer', async () => {
  const { importDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  const bytes = transfer({
    [PENDING_LOCAL_PREFERENCES_KEY]: {
      [SHEET_EXPORT_PREFERENCES_KEY]: '{"default":null}',
    },
  })
  await expect(importDesktopLibraryHandoff(bytes)).rejects.toThrow('Invalid PDF export preferences')
  expect(await indexedDB.databases()).toEqual([])
})

test('pauses before the main app when pending preferences conflict with local edits', async () => {
  const { importDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  await importDesktopLibraryHandoff(transfer({ [PENDING_LOCAL_PREFERENCES_KEY]: localPreferences }))
  localStorage.setItem(THEME_ACCENT_KEY, 'green')

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alert"] #tb-pre-loader-notice')?.textContent).toBe(
      'Tauri preferences need attention',
    )
  })
  expect(localStorage.getItem(THEME_ACCENT_KEY)).toBe('green')
  expect(localStorage.getItem(SHEET_EXPORT_PREFERENCES_KEY)).toBeNull()
  expect(
    await get(PENDING_LOCAL_PREFERENCES_KEY, createStore('keyval-store', 'keyval')),
  ).toMatchObject({ values: localPreferences })
  expect(openLibrary).not.toHaveBeenCalled()
})

test('does not open the app if a required preference journal is missing', async () => {
  const { importDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  await importDesktopLibraryHandoff(transfer({ [PENDING_LOCAL_PREFERENCES_KEY]: localPreferences }))
  await del(PENDING_LOCAL_PREFERENCES_KEY, createStore('keyval-store', 'keyval'))

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.getElementById('tb-pre-loader-notice')?.textContent).toBe(
      'Tauri preferences need attention',
    )
  })
  expect(openLibrary).not.toHaveBeenCalled()
  expect(localStorage.length).toBe(0)
})

test('does not apply pending preferences to a library that changed before first launch', async () => {
  const { importDesktopLibraryHandoff, restorePendingDesktopLocalPreferences } = await import(
    '@/lib/storage/desktopLibraryHandoff'
  )
  await importDesktopLibraryHandoff(transfer({ [PENDING_LOCAL_PREFERENCES_KEY]: localPreferences }))
  await set(
    CHARACTER_LIBRARY_REVISION_KEY,
    crypto.randomUUID(),
    createStore('keyval-store', 'keyval'),
  )
  await expect(restorePendingDesktopLocalPreferences()).rejects.toThrow('missing or have changed')
  expect(localStorage.length).toBe(0)
})

test('rejects an exact incoming frame if its pending character library was damaged', async () => {
  const { importDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  const bytes = transfer({ [PENDING_LOCAL_PREFERENCES_KEY]: localPreferences })
  await importDesktopLibraryHandoff(bytes)
  const store = createStore('keyval-store', 'keyval')
  await set(
    CHARACTER_LIBRARY_KEY,
    { state: { characters: [null], unsupportedCharacters: [] }, version: 0 },
    store,
  )
  await expect(importDesktopLibraryHandoff(bytes)).rejects.toThrow('already has')
  expect(localStorage.length).toBe(0)
  expect(await get(PENDING_LOCAL_PREFERENCES_KEY, store)).toMatchObject({
    values: localPreferences,
  })
})

test('does not apply a stale journal after the receipt recorded completion', async () => {
  const { importDesktopLibraryHandoff, restorePendingDesktopLocalPreferences } = await import(
    '@/lib/storage/desktopLibraryHandoff'
  )
  await importDesktopLibraryHandoff(transfer({ [PENDING_LOCAL_PREFERENCES_KEY]: localPreferences }))
  const store = createStore('keyval-store', 'keyval')
  const journal = await get(PENDING_LOCAL_PREFERENCES_KEY, store)
  await restorePendingDesktopLocalPreferences()
  localStorage.clear()
  await set(PENDING_LOCAL_PREFERENCES_KEY, journal, store)

  await expect(restorePendingDesktopLocalPreferences()).rejects.toThrow('pending transfer')
  expect(localStorage.length).toBe(0)
})

test('keeps preferences pending during staging and detects competing local settings on cold verify', async () => {
  const { stageDesktopLibraryHandoff, verifyDesktopLibraryHandoff } = await import(
    '@/lib/storage/desktopLibraryHandoff'
  )
  const bytes = transfer({ [PENDING_LOCAL_PREFERENCES_KEY]: localPreferences })
  const staged = await stageDesktopLibraryHandoff(bytes)
  const request = Uint8Array.from(
    new TextEncoder().encode(
      JSON.stringify({
        revision: staged.revision,
        payload: JSON.parse(new TextDecoder().decode(bytes)),
      }),
    ),
  ).buffer
  await expect(verifyDesktopLibraryHandoff(request)).resolves.toEqual(staged)
  expect(localStorage.length).toBe(0)
  localStorage.setItem(THEME_ACCENT_KEY, 'rose')
  await expect(verifyDesktopLibraryHandoff(request)).resolves.toEqual(staged)
  localStorage.setItem(SHEET_EXPORT_PREFERENCES_KEY, '{}')
  await expect(verifyDesktopLibraryHandoff(request)).rejects.toThrow(
    'already has local preferences',
  )
  expect(localStorage.getItem(SHEET_EXPORT_PREFERENCES_KEY)).toBe('{}')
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

test.each([
  'Windows NT 10.0',
  'X11; Linux x86_64',
])('offers recovery for a staged %s library when sealing is optional and Electron absent', async (platform) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(`Mozilla/5.0 (${platform})`)
  const { stageDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  await stageDesktopLibraryHandoff(transfer())

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alertdialog"] button')?.textContent).toBe(
      'Open Tauri library',
    )
  })
  expect(document.getElementById('tb-pre-loader-notice')?.textContent).toBe(
    'Tauri library staged for transfer',
  )
  expect(invoke).toHaveBeenCalledWith('inspect_electron_profile')
  expect(openLibrary).not.toHaveBeenCalled()
})

test.each([
  'Macintosh',
  'X11; Linux x86_64',
])('keeps the %s library provisional until the installer completes the update', async (platform) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(`Mozilla/5.0 (${platform})`)
  const { stageDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  const { characterLibraryStorage } = await import('@/lib/storage/idb-storage')
  await stageDesktopLibraryHandoff(transfer())
  const before = await characterLibraryStorage.read()
  invoke.mockImplementation((command: string) => {
    if (command === 'read_profile_handoff') return Promise.resolve(new ArrayBuffer(0))
    if (command === 'read_posix_activation') return Promise.resolve({ seal: null, required: true })
    if (command === 'inspect_electron_profile') return Promise.resolve('absent')
    return Promise.reject(new Error(`Unexpected startup command: ${command}`))
  })

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alert"] #tb-pre-loader-notice')?.textContent).toBe(
      'Tavern Born update needs to finish',
    )
  })
  expect(document.querySelector('.startup-action')).toBeNull()
  expect(openLibrary).not.toHaveBeenCalled()
  expect(await characterLibraryStorage.read()).toEqual(before)
})

test('finishes the exact Mac activation on cold start after the installer loses its acknowledgement', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)')
  const {
    inspectDesktopLibraryDestination,
    probeStagedDesktopLibrary,
    stageDesktopLibraryHandoff,
  } = await import('@/lib/storage/desktopLibraryHandoff')
  const bytes = transfer()
  const encoder = new TextEncoder()
  const payload = JSON.parse(new TextDecoder().decode(bytes))
  await stageDesktopLibraryHandoff(bytes)
  const staged = await probeStagedDesktopLibrary(Uint8Array.from(encoder.encode('{}')).buffer)
  if (!staged) throw new Error('Missing staged Mac transfer')
  const frame = Uint8Array.from(
    encoder.encode(
      JSON.stringify({ revision: staged.revision, payload, expectedDigest: staged.digest }),
    ),
  ).buffer
  invoke.mockImplementation((command: string) => {
    if (command === 'read_profile_handoff') return Promise.resolve(new ArrayBuffer(0))
    if (command === 'read_posix_activation')
      return Promise.resolve({ seal: { ...staged, frameSha256: 'a'.repeat(64) }, required: true })
    if (command === 'read_posix_activation_frame') return Promise.resolve(frame)
    return Promise.reject(new Error(`Unexpected Tauri command: ${command}`))
  })

  await import('@/tauri-main')

  await vi.waitFor(() => expect(openLibrary).toHaveBeenCalledOnce())
  expect(await inspectDesktopLibraryDestination()).toBe('transferred')
  expect(invoke).not.toHaveBeenCalledWith('inspect_electron_profile')
})

test('opens an activated Mac library after later saves without reading the verification payload again', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)')
  const { probeStagedDesktopLibrary, stageDesktopLibraryHandoff, promoteDesktopLibraryHandoff } =
    await import('@/lib/storage/desktopLibraryHandoff')
  const { characterLibraryStorage } = await import('@/lib/storage/idb-storage')
  const bytes = transfer()
  await stageDesktopLibraryHandoff(bytes)
  const staged = await probeStagedDesktopLibrary(
    Uint8Array.from(new TextEncoder().encode('{}')).buffer,
  )
  if (!staged) throw new Error('Missing staged Mac transfer')
  await promoteDesktopLibraryHandoff(
    Uint8Array.from(
      new TextEncoder().encode(
        JSON.stringify({
          revision: staged.revision,
          payload: JSON.parse(new TextDecoder().decode(bytes)),
          expectedDigest: staged.digest,
        }),
      ),
    ).buffer,
  )
  const { snapshot, revision } = await characterLibraryStorage.read()
  if (!snapshot) throw new Error('Missing activated character library')
  const edited = await characterLibraryStorage.write(revision, snapshot)
  expect(edited).not.toBe(staged.revision)
  invoke.mockImplementation((command: string) => {
    if (command === 'read_profile_handoff') return Promise.resolve(new ArrayBuffer(0))
    if (command === 'read_posix_activation')
      return Promise.resolve({ seal: { ...staged, frameSha256: 'a'.repeat(64) }, required: true })
    return Promise.reject(new Error(`Unexpected Tauri command: ${command}`))
  })

  await import('@/tauri-main')

  await vi.waitFor(() => expect(openLibrary).toHaveBeenCalledOnce())
  expect(invoke.mock.calls).toEqual([['read_profile_handoff'], ['read_posix_activation']])
  expect(await characterLibraryStorage.read()).toEqual({ snapshot, revision: edited })
})

test('pauses startup if a completed receipt has lost its library', async () => {
  const { importDesktopLibraryHandoff } = await import('@/lib/storage/desktopLibraryHandoff')
  await importDesktopLibraryHandoff(transfer())
  await del(CHARACTER_LIBRARY_KEY, createStore('keyval-store', 'keyval'))

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alert"] #tb-pre-loader-notice')?.textContent).toBe(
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
    expect(document.querySelector('[role="alert"] #tb-pre-loader-notice')?.textContent).toBe(
      'Tauri library needs attention',
    )
  })
  expect(openLibrary).not.toHaveBeenCalled()
})

test('does not mistake a malformed receipt key on its own for a fresh library', async () => {
  await set('character-library-handoff-receipt', undefined, createStore('keyval-store', 'keyval'))

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alert"] #tb-pre-loader-notice')?.textContent).toBe(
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
    expect(document.querySelector('[role="alertdialog"] #tb-pre-loader-notice')?.textContent).toBe(
      'Tauri library could not be checked',
    )
  })
  expect(openLibrary).not.toHaveBeenCalled()
})

test('keeps the app name above transfer instructions when an old installation is found', async () => {
  invoke.mockImplementation((command: string) => {
    if (command === 'read_profile_handoff') return Promise.resolve(new ArrayBuffer(0))
    if (command === 'inspect_electron_profile') return Promise.resolve('found')
    return Promise.reject(new Error(`Unexpected Tauri command: ${command}`))
  })

  await import('@/tauri-main')

  await vi.waitFor(() => {
    expect(document.querySelector('[role="alertdialog"] h2')?.textContent).toBe(
      'Transfer your characters and settings',
    )
  })
  expect(document.querySelector('h1')?.textContent).toBe('Tavern Born')
  expect(document.querySelector('.startup-status')?.textContent).toContain(
    'Run the update installer',
  )
  expect(document.querySelector('button')?.textContent).toBe('Open new app to import a backup')
  expect(document.querySelector('.startup-progress-slot')).toBeNull()
  expect(openLibrary).not.toHaveBeenCalled()
})

test('checks a fresh profile without creating a database before opening the app', async () => {
  await import('@/tauri-main')

  await vi.waitFor(() => expect(mountTauriTitleBar).toHaveBeenCalledOnce())
  expect(openLibrary).toHaveBeenCalledOnce()
  expect(openLibrary.mock.invocationCallOrder[0]).toBeLessThan(
    mountTauriTitleBar.mock.invocationCallOrder[0],
  )
  expect(invoke.mock.calls).toEqual([['read_profile_handoff'], ['inspect_electron_profile']])
  expect(await indexedDB.databases()).toEqual([])
})
