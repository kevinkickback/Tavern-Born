import { z } from 'zod'
import { MAX_PORTRAIT_SIZE } from '@/lib/calculations/gameRules'
import { MAX_PORTRAIT_LIBRARY_SIZE, MAX_SAVED_PORTRAITS } from '@/lib/portraitLibrary'
import { localStorageHandoff } from '@/lib/storage/desktopLocalStorageHandoff'
import {
  APP_PREFERENCES_STORAGE_KEY,
  PENDING_LOCAL_PREFERENCES_KEY,
  PORTRAIT_LIBRARY_STORAGE_KEY,
  THEME_ACCENT_KEY,
  THEME_APPEARANCE_KEY,
} from '@/lib/storage/profileStorageKeys'
import { ACCENT_THEMES, APPEARANCE_THEMES } from '@/lib/themeManager'

const preferences = z.strictObject({
  version: z.literal(0),
  state: z
    .strictObject({
      homeCardSize: z.number(),
      themeAccent: z.enum(ACCENT_THEMES),
      themeAppearance: z.enum(APPEARANCE_THEMES),
      autoRefreshGameData: z.boolean(),
      autoUpdate: z.boolean(),
      uiScale: z.number(),
      secondarySidebarOpen: z.boolean(),
      compendiumFiltersOpen: z.boolean(),
      characterViewMode: z.enum(['gallery', 'list']),
      favoriteCharacterIds: z.array(z.string()),
      portraitPreviewMode: z.enum(['card', 'pdf']),
    })
    .partial(),
})

const portrait = z.strictObject({
  id: z.string().min(1),
  src: z
    .string()
    .max(MAX_PORTRAIT_SIZE)
    .regex(/^data:image\/[\w.+-]+;base64,[a-zA-Z0-9+/]+={0,2}$/),
})

const portraits = z
  .array(portrait)
  .max(MAX_SAVED_PORTRAITS)
  .refine(
    (entries) =>
      entries.reduce((bytes, entry) => bytes + entry.src.length, 0) <= MAX_PORTRAIT_LIBRARY_SIZE &&
      new Set(entries.map(({ id }) => id)).size === entries.length,
    'Invalid saved portrait library',
  )

export const playerStateHandoff = z.strictObject({
  [APP_PREFERENCES_STORAGE_KEY]: preferences.optional(),
  [PORTRAIT_LIBRARY_STORAGE_KEY]: portraits.optional(),
})

const sourcePlayerState = playerStateHandoff.extend({
  [PENDING_LOCAL_PREFERENCES_KEY]: localStorageHandoff.optional(),
})

export type PlayerStateHandoff = z.infer<typeof sourcePlayerState>

export function readSourcePlayerState(input: unknown): PlayerStateHandoff {
  const captured = sourcePlayerState.parse(input)
  const preferences = captured[APP_PREFERENCES_STORAGE_KEY]?.state
  const local = captured[PENDING_LOCAL_PREFERENCES_KEY]
  if (preferences?.themeAccent === undefined && preferences?.themeAppearance === undefined) {
    return captured
  }
  captured[PENDING_LOCAL_PREFERENCES_KEY] = localStorageHandoff.parse({
    ...local,
    ...(preferences.themeAccent !== undefined && { [THEME_ACCENT_KEY]: preferences.themeAccent }),
    ...(preferences.themeAppearance !== undefined && {
      [THEME_APPEARANCE_KEY]: preferences.themeAppearance,
    }),
  })
  return captured
}

export const playerStateWithLocalPreferences = playerStateHandoff
  .extend({ [PENDING_LOCAL_PREFERENCES_KEY]: localStorageHandoff })
  .refine((state) => {
    const preferences = state[APP_PREFERENCES_STORAGE_KEY]?.state
    const local = state[PENDING_LOCAL_PREFERENCES_KEY]
    return (
      (preferences?.themeAccent === undefined ||
        preferences.themeAccent === local[THEME_ACCENT_KEY]) &&
      (preferences?.themeAppearance === undefined ||
        preferences.themeAppearance === local[THEME_APPEARANCE_KEY])
    )
  }, 'Transferred theme values disagree')
