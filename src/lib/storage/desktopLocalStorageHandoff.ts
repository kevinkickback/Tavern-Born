import { z } from 'zod'
import { toAbilityName } from '@/lib/calculations/abilityNames'
import { ACCENT_THEMES, APPEARANCE_THEMES } from '@/lib/themeManager'

import {
  BUNDLED_INTRO_KEY,
  LOCAL_STORAGE_HANDOFF_KEYS,
  SHEET_EXPORT_PREFERENCES_KEY,
  THEME_ACCENT_KEY,
  THEME_APPEARANCE_KEY,
} from './profileStorageKeys'

const savedPdfOptions = z.record(
  z.string(),
  z.strictObject({
    pages: z
      .strictObject({
        spells: z.boolean(),
        companion: z.boolean(),
        companionReferences: z.boolean(),
        notes: z.boolean(),
      })
      .partial(),
    content: z.record(z.string(), z.array(z.string())),
    text: z
      .strictObject({
        descriptions: z.enum(['full', 'names']),
        overflow: z.enum(['notes', 'ellipsis']),
        images: z.enum(['color', 'grayscale', 'none']),
        spellLayout: z.enum(['standard', 'combined']),
        spellSheetStyle: z.enum(['built-in', 'official-2014', 'dnd-beyond']),
        combinedSpellcastingAbility: z.string().refine((name) => toAbilityName(name) !== null),
      })
      .partial()
      .optional(),
  }),
)

const pdfPreferences = z.string().refine((text) => {
  if (new TextEncoder().encode(text).byteLength > 5 * 1024 * 1024) return false
  try {
    return savedPdfOptions.safeParse(JSON.parse(text)).success
  } catch {
    return false
  }
}, 'Invalid PDF export preferences')

export const localStorageHandoff = z
  .strictObject({
    [SHEET_EXPORT_PREFERENCES_KEY]: pdfPreferences.optional(),
    [THEME_ACCENT_KEY]: z.enum(ACCENT_THEMES).optional(),
    [THEME_APPEARANCE_KEY]: z.enum(APPEARANCE_THEMES).optional(),
    [BUNDLED_INTRO_KEY]: z.literal('1').optional(),
  })
  .refine(
    (state) => Object.values(state).some((value) => value !== undefined),
    'Empty local preferences',
  )

export type LocalStorageHandoff = z.infer<typeof localStorageHandoff>

export function checkLocalPreferences(
  storage: Pick<Storage, 'getItem'>,
  expected: LocalStorageHandoff,
  replay?: LocalStorageHandoff,
  requireSaved = false,
) {
  for (const key of LOCAL_STORAGE_HANDOFF_KEYS) {
    const value = expected[key]
    if (value === undefined) continue
    const saved = storage.getItem(key)
    if ((requireSaved || saved !== null) && (saved !== value || replay?.[key] !== value)) {
      throw new Error('Tauri already has local preferences for this transfer.')
    }
  }
}

export function restoreLocalPreferences(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  expected: LocalStorageHandoff,
) {
  checkLocalPreferences(storage, expected, expected)
  for (const key of LOCAL_STORAGE_HANDOFF_KEYS) {
    const value = expected[key]
    if (value !== undefined && storage.getItem(key) !== value) {
      storage.setItem(key, value)
      if (storage.getItem(key) !== value) {
        throw new Error('Tauri could not save the transferred preferences.')
      }
    }
  }
}
