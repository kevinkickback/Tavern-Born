import { useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createIdbStorage } from '@/lib/storage/idb-storage'
import { APP_PREFERENCES_STORAGE_KEY } from '@/lib/storage/profileStorageKeys'
import {
  ACCENT_THEMES,
  type AccentTheme,
  APPEARANCE_THEMES,
  type AppearanceTheme,
  getStoredAccentTheme,
  getStoredAppearanceTheme,
} from '@/lib/themeManager'

export const UI_SCALE_OPTIONS = [80, 90, 100, 110, 120, 150, 175, 200] as const
export type UiScale = (typeof UI_SCALE_OPTIONS)[number]
const DEFAULT_UI_SCALE: UiScale = 100
type CharacterViewMode = 'gallery' | 'list'
type PortraitPreviewMode = 'card' | 'pdf'

export function applyUiScale(scale: UiScale) {
  document.documentElement.style.fontSize = `${scale}%`
}

export const MIN_HOME_CARD_SIZE = 360
export const MAX_HOME_CARD_SIZE = 560
export const DEFAULT_HOME_CARD_SIZE = MIN_HOME_CARD_SIZE

function clampHomeCardSize(size: number): number {
  return Math.min(MAX_HOME_CARD_SIZE, Math.max(MIN_HOME_CARD_SIZE, size))
}

function normalizeAccentTheme(value: string): AccentTheme {
  return (ACCENT_THEMES as readonly string[]).includes(value) ? (value as AccentTheme) : 'blue'
}

function normalizeAppearanceTheme(value: string): AppearanceTheme {
  return (APPEARANCE_THEMES as readonly string[]).includes(value)
    ? (value as AppearanceTheme)
    : 'dark'
}

interface AppPreferencesState {
  homeCardSize: number
  themeAccent: AccentTheme
  themeAppearance: AppearanceTheme
  autoRefreshGameData: boolean
  autoRefreshPlaytestData: boolean
  autoUpdate: boolean
  uiScale: UiScale
  secondarySidebarOpen: boolean
  compendiumFiltersOpen: boolean
  characterViewMode: CharacterViewMode
  favoriteCharacterIds: string[]
  portraitPreviewMode: PortraitPreviewMode
  setHomeCardSize: (size: number) => void
  setThemeAccent: (accent: AccentTheme) => void
  setThemeAppearance: (appearance: AppearanceTheme) => void
  setAutoRefreshGameData: (enabled: boolean) => void
  setAutoRefreshPlaytestData: (enabled: boolean) => void
  setAutoUpdate: (enabled: boolean) => void
  setUiScale: (scale: UiScale) => void
  toggleSecondarySidebar: () => void
  setCompendiumFiltersOpen: (open: boolean) => void
  setCharacterViewMode: (mode: CharacterViewMode) => void
  toggleCharacterFavorite: (id: string) => void
  removeCharacterFavorites: (ids: readonly string[]) => void
  setPortraitPreviewMode: (mode: PortraitPreviewMode) => void
}

export const useAppPreferencesStore = create<AppPreferencesState>()(
  persist(
    (set) => ({
      homeCardSize: DEFAULT_HOME_CARD_SIZE,
      themeAccent: getStoredAccentTheme(),
      themeAppearance: getStoredAppearanceTheme(),
      autoRefreshGameData: true,
      autoRefreshPlaytestData: true,
      autoUpdate: true,
      uiScale: DEFAULT_UI_SCALE,
      secondarySidebarOpen: true,
      compendiumFiltersOpen: true,
      characterViewMode: 'gallery',
      favoriteCharacterIds: [],
      portraitPreviewMode: 'card',

      setHomeCardSize: (size) => set({ homeCardSize: clampHomeCardSize(size) }),
      toggleSecondarySidebar: () =>
        set((state) => ({ secondarySidebarOpen: !state.secondarySidebarOpen })),
      setCompendiumFiltersOpen: (open) => set({ compendiumFiltersOpen: open }),
      setCharacterViewMode: (mode) => set({ characterViewMode: mode }),
      toggleCharacterFavorite: (id) =>
        set(({ favoriteCharacterIds }) => ({
          favoriteCharacterIds: favoriteCharacterIds.includes(id)
            ? favoriteCharacterIds.filter((favoriteId) => favoriteId !== id)
            : [...favoriteCharacterIds, id],
        })),
      removeCharacterFavorites: (ids) =>
        set(({ favoriteCharacterIds }) => ({
          favoriteCharacterIds: favoriteCharacterIds.filter((id) => !ids.includes(id)),
        })),
      setPortraitPreviewMode: (mode) => set({ portraitPreviewMode: mode }),

      setUiScale: (scale) => set({ uiScale: scale }),

      setThemeAccent: (accent) => set({ themeAccent: accent }),

      setThemeAppearance: (appearance) => set({ themeAppearance: appearance }),

      setAutoRefreshGameData: (enabled) => set({ autoRefreshGameData: enabled }),
      setAutoRefreshPlaytestData: (enabled) => set({ autoRefreshPlaytestData: enabled }),

      setAutoUpdate: (enabled) => set({ autoUpdate: enabled }),
    }),
    {
      name: APP_PREFERENCES_STORAGE_KEY,
      storage: createIdbStorage({ allowUnreadable: true }),
      partialize: (state) => ({
        homeCardSize: state.homeCardSize,
        themeAccent: state.themeAccent,
        themeAppearance: state.themeAppearance,
        autoRefreshGameData: state.autoRefreshGameData,
        autoRefreshPlaytestData: state.autoRefreshPlaytestData,
        autoUpdate: state.autoUpdate,
        uiScale: state.uiScale,
        secondarySidebarOpen: state.secondarySidebarOpen,
        compendiumFiltersOpen: state.compendiumFiltersOpen,
        characterViewMode: state.characterViewMode,
        favoriteCharacterIds: state.favoriteCharacterIds,
        portraitPreviewMode: state.portraitPreviewMode,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) {
          return
        }

        state.homeCardSize = clampHomeCardSize(state.homeCardSize)
        state.themeAccent = normalizeAccentTheme(state.themeAccent)
        state.themeAppearance = normalizeAppearanceTheme(state.themeAppearance)
        state.autoRefreshGameData = state.autoRefreshGameData !== false
        state.autoRefreshPlaytestData = state.autoRefreshPlaytestData !== false
        state.autoUpdate = state.autoUpdate !== false
        state.secondarySidebarOpen = state.secondarySidebarOpen !== false
        state.compendiumFiltersOpen = state.compendiumFiltersOpen !== false
        state.characterViewMode = state.characterViewMode === 'list' ? 'list' : 'gallery'
        state.favoriteCharacterIds = Array.isArray(state.favoriteCharacterIds)
          ? state.favoriteCharacterIds.filter((id) => typeof id === 'string' && id !== '')
          : []
        state.portraitPreviewMode = state.portraitPreviewMode === 'pdf' ? 'pdf' : 'card'
        const validScales: number[] = [...UI_SCALE_OPTIONS]
        state.uiScale = validScales.includes(state.uiScale) ? state.uiScale : DEFAULT_UI_SCALE
      },
    },
  ),
)

export function useAppPreferencesHydrated() {
  return useSyncExternalStore(
    useAppPreferencesStore.persist.onFinishHydration,
    useAppPreferencesStore.persist.hasHydrated,
  )
}
