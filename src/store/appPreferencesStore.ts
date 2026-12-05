import { useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createIdbStorage } from '@/lib/storage/idb-storage'
import {
  ACCENT_THEMES,
  type AccentTheme,
  APPEARANCE_THEMES,
  type AppearanceTheme,
  getStoredAccentTheme,
  getStoredAppearanceTheme,
} from '@/lib/themeManager'

export const UI_SCALE_OPTIONS = [80, 90, 100, 110, 120] as const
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
  autoUpdate: boolean
  uiScale: UiScale
  secondarySidebarOpen: boolean
  compendiumFiltersOpen: boolean
  characterViewMode: CharacterViewMode
  portraitPreviewMode: PortraitPreviewMode
  setHomeCardSize: (size: number) => void
  setThemeAccent: (accent: AccentTheme) => void
  setThemeAppearance: (appearance: AppearanceTheme) => void
  setAutoRefreshGameData: (enabled: boolean) => void
  setAutoUpdate: (enabled: boolean) => void
  setUiScale: (scale: UiScale) => void
  toggleSecondarySidebar: () => void
  setCompendiumFiltersOpen: (open: boolean) => void
  setCharacterViewMode: (mode: CharacterViewMode) => void
  setPortraitPreviewMode: (mode: PortraitPreviewMode) => void
}

export const useAppPreferencesStore = create<AppPreferencesState>()(
  persist(
    (set) => ({
      homeCardSize: DEFAULT_HOME_CARD_SIZE,
      themeAccent: getStoredAccentTheme(),
      themeAppearance: getStoredAppearanceTheme(),
      autoRefreshGameData: true,
      autoUpdate: true,
      uiScale: DEFAULT_UI_SCALE,
      secondarySidebarOpen: true,
      compendiumFiltersOpen: true,
      characterViewMode: 'gallery',
      portraitPreviewMode: 'card',

      setHomeCardSize: (size) => set({ homeCardSize: clampHomeCardSize(size) }),
      toggleSecondarySidebar: () =>
        set((state) => ({ secondarySidebarOpen: !state.secondarySidebarOpen })),
      setCompendiumFiltersOpen: (open) => set({ compendiumFiltersOpen: open }),
      setCharacterViewMode: (mode) => set({ characterViewMode: mode }),
      setPortraitPreviewMode: (mode) => set({ portraitPreviewMode: mode }),

      setUiScale: (scale) => set({ uiScale: scale }),

      setThemeAccent: (accent) => set({ themeAccent: accent }),

      setThemeAppearance: (appearance) => set({ themeAppearance: appearance }),

      setAutoRefreshGameData: (enabled) => set({ autoRefreshGameData: enabled }),

      setAutoUpdate: (enabled) => set({ autoUpdate: enabled }),
    }),
    {
      name: 'app-preferences-storage',
      storage: createIdbStorage({ allowUnreadable: true }),
      partialize: (state) => ({
        homeCardSize: state.homeCardSize,
        themeAccent: state.themeAccent,
        themeAppearance: state.themeAppearance,
        autoRefreshGameData: state.autoRefreshGameData,
        autoUpdate: state.autoUpdate,
        uiScale: state.uiScale,
        secondarySidebarOpen: state.secondarySidebarOpen,
        compendiumFiltersOpen: state.compendiumFiltersOpen,
        characterViewMode: state.characterViewMode,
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
        state.autoUpdate = state.autoUpdate !== false
        state.secondarySidebarOpen = state.secondarySidebarOpen !== false
        state.compendiumFiltersOpen = state.compendiumFiltersOpen !== false
        state.characterViewMode = state.characterViewMode === 'list' ? 'list' : 'gallery'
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
