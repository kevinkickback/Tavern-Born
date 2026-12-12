import { z } from 'zod'
import { MAX_PORTRAIT_SIZE } from '@/lib/calculations/gameRules'
import { MAX_PORTRAIT_LIBRARY_SIZE, MAX_SAVED_PORTRAITS } from '@/lib/portraitLibrary'
import {
  APP_PREFERENCES_STORAGE_KEY,
  PORTRAIT_LIBRARY_STORAGE_KEY,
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

export type PlayerStateHandoff = z.infer<typeof playerStateHandoff>
