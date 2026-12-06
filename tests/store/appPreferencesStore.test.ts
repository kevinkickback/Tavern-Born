import { beforeEach, describe, expect, test, vi } from 'vitest'

const { setThemePreferencesMock } = vi.hoisted(() => ({
  setThemePreferencesMock: vi.fn(),
}))

vi.mock('@/lib/themeManager', () => ({
  ACCENT_THEMES: ['rose', 'radiant', 'green', 'blue', 'violet', 'chroma'],
  APPEARANCE_THEMES: ['light', 'dark'],
  getStoredAccentTheme: () => 'blue',
  getStoredAppearanceTheme: () => 'light',
  setThemePreferences: setThemePreferencesMock,
  setAccentTheme: vi.fn(),
  setAppearanceTheme: vi.fn(),
}))

import {
  DEFAULT_HOME_CARD_SIZE,
  MAX_HOME_CARD_SIZE,
  MIN_HOME_CARD_SIZE,
  useAppPreferencesStore,
} from '@/store/appPreferencesStore'
import { useCharacterStore } from '@/store/characterStore'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

describe('appPreferencesStore', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppPreferencesStore.setState({
      homeCardSize: DEFAULT_HOME_CARD_SIZE,
      themeAccent: 'blue',
      themeAppearance: 'light',
      autoRefreshGameData: true,
      secondarySidebarOpen: true,
      compendiumFiltersOpen: true,
      characterViewMode: 'gallery',
      favoriteCharacterIds: [],
      portraitPreviewMode: 'card',
    })
    useCharacterStore.setState({
      characters: [],
      activeCharacterId: null,
      activeCharacter: null,
    })
  })

  test('setHomeCardSize clamps to configured bounds', () => {
    useAppPreferencesStore.getState().setHomeCardSize(MAX_HOME_CARD_SIZE + 100)
    expect(useAppPreferencesStore.getState().homeCardSize).toBe(MAX_HOME_CARD_SIZE)

    useAppPreferencesStore.getState().setHomeCardSize(MIN_HOME_CARD_SIZE - 100)
    expect(useAppPreferencesStore.getState().homeCardSize).toBe(MIN_HOME_CARD_SIZE)
  })

  test('theme setters update persisted preferences', () => {
    useAppPreferencesStore.getState().setThemeAccent('green')
    useAppPreferencesStore.getState().setThemeAppearance('dark')

    const state = useAppPreferencesStore.getState()
    expect(state.themeAccent).toBe('green')
    expect(state.themeAppearance).toBe('dark')
  })

  test('settings changes do not create character unsaved state', () => {
    const character = makeCharacterFixture({ id: 'hero-1', name: 'Hero' })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })

    useAppPreferencesStore.getState().setHomeCardSize(520)
    useAppPreferencesStore.getState().setAutoRefreshGameData(false)
    useAppPreferencesStore.getState().setPortraitPreviewMode('pdf')
    useAppPreferencesStore.getState().toggleCharacterFavorite(character.id)

    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
  })

  test('persist partialize stores only app preference fields', () => {
    const storeWithPersist = useAppPreferencesStore as unknown as {
      persist: {
        getOptions: () => {
          partialize: (
            state: ReturnType<typeof useAppPreferencesStore.getState>,
          ) => Record<string, unknown>
        }
      }
    }

    const partialize = storeWithPersist.persist.getOptions().partialize
    const partialized = partialize(useAppPreferencesStore.getState())

    expect(partialized).toEqual({
      homeCardSize: DEFAULT_HOME_CARD_SIZE,
      themeAccent: 'blue',
      themeAppearance: 'light',
      autoRefreshGameData: true,
      autoUpdate: true,
      uiScale: 100,
      secondarySidebarOpen: true,
      compendiumFiltersOpen: true,
      characterViewMode: 'gallery',
      favoriteCharacterIds: [],
      portraitPreviewMode: 'card',
    })
  })

  test('remembers the compendium filter panel state', () => {
    useAppPreferencesStore.getState().setCompendiumFiltersOpen(false)

    expect(useAppPreferencesStore.getState().compendiumFiltersOpen).toBe(false)
  })

  test('toggles the secondary sidebar without editing the active character', () => {
    const character = makeCharacterFixture()
    useCharacterStore.setState({
      characters: [character],
      activeCharacter: character,
      activeCharacterId: character.id,
    })
    useAppPreferencesStore.getState().toggleSecondarySidebar()
    expect(useAppPreferencesStore.getState().secondarySidebarOpen).toBe(false)
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    useAppPreferencesStore.getState().toggleSecondarySidebar()
    expect(useAppPreferencesStore.getState().secondarySidebarOpen).toBe(true)
  })

  test('remembers the character collection view mode', () => {
    useAppPreferencesStore.getState().setCharacterViewMode('list')

    expect(useAppPreferencesStore.getState().characterViewMode).toBe('list')
  })

  test('persist rehydrate sanitizes values and reapplies theme', () => {
    const storeWithPersist = useAppPreferencesStore as unknown as {
      persist: {
        getOptions: () => {
          onRehydrateStorage?: () =>
            | ((state?: {
                homeCardSize: number
                themeAccent: string
                themeAppearance: string
                autoRefreshGameData: boolean
              }) => void)
            | undefined
        }
      }
    }

    const onRehydrate = storeWithPersist.persist.getOptions().onRehydrateStorage?.()

    const rehydrateState: {
      homeCardSize: number
      themeAccent: string
      themeAppearance: string
      autoRefreshGameData: boolean
      secondarySidebarOpen?: boolean
    } = {
      homeCardSize: 999,
      themeAccent: 'invalid',
      themeAppearance: 'invalid',
      autoRefreshGameData: false,
    }

    onRehydrate?.(rehydrateState)

    expect(rehydrateState.homeCardSize).toBe(MAX_HOME_CARD_SIZE)
    expect(rehydrateState.themeAccent).toBe('blue')
    expect(rehydrateState.themeAppearance).toBe('dark')
    expect(rehydrateState.secondarySidebarOpen).toBe(true)
  })
})
