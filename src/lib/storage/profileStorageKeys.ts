export const APP_PREFERENCES_STORAGE_KEY = 'app-preferences-storage'
export const PORTRAIT_LIBRARY_STORAGE_KEY = 'tavern-born-saved-portraits-v1'
export const PLAYER_STATE_KEYS = [
  APP_PREFERENCES_STORAGE_KEY,
  PORTRAIT_LIBRARY_STORAGE_KEY,
] as const
export const PENDING_LOCAL_PREFERENCES_KEY = 'desktop-migration-local-preferences-v1'
export const TRANSFERRED_PLAYER_STATE_KEYS = [
  ...PLAYER_STATE_KEYS,
  PENDING_LOCAL_PREFERENCES_KEY,
] as const

export const SHEET_EXPORT_PREFERENCES_KEY = 'tb:sheet-export-preferences:v1'
export const THEME_ACCENT_KEY = 'tb.theme.accent'
export const THEME_APPEARANCE_KEY = 'tb.theme.appearance'
export const BUNDLED_INTRO_KEY = 'tb:bundled-srd-intro:v1'
export const LOCAL_STORAGE_HANDOFF_KEYS = [
  SHEET_EXPORT_PREFERENCES_KEY,
  THEME_ACCENT_KEY,
  THEME_APPEARANCE_KEY,
  BUNDLED_INTRO_KEY,
] as const
