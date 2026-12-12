export const GAME_DATA_SETTINGS_KEY = 'game-data-storage'
export const GAME_DATA_CACHE_KEY = 'tb:game-data-cache'
export const GAME_DATA_CACHE_GENERATION_KEY = 'tb:game-data-cache-generation'
export const GAME_DATA_REFRESH_CHECK_KEY = 'tb:game-data-refresh-check'
export const LEGACY_LOCAL_CATALOG_PATH_KEY = 'tb:legacy-local-catalog-path'

export const LEGACY_CATALOG_STORAGE_KEYS = [
  GAME_DATA_SETTINGS_KEY,
  GAME_DATA_CACHE_KEY,
  GAME_DATA_CACHE_GENERATION_KEY,
  GAME_DATA_REFRESH_CHECK_KEY,
] as const

export const CATALOG_HANDOFF_KEYS = [
  ...LEGACY_CATALOG_STORAGE_KEYS,
  LEGACY_LOCAL_CATALOG_PATH_KEY,
] as const
