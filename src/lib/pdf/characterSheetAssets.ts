import { getOptionalCharacterSheetPages } from './characterSheetPages'
import { getCharacterSheetTemplate, resolveSpellSheetStyle } from './characterSheetTemplates'
import type { CharacterSheetViewModel } from './characterSheetViewModel'
import type { CharacterSheetPageOptions, CharacterSheetTemplateId, SpellSheetStyle } from './types'

export const PDF_PAGE_ASSETS = {
  spells: 'pdf/official-2014-spells.pdf',
  beyondSpells: 'pdf/dnd-beyond-spells.pdf',
  features: 'pdf/dnd-beyond-features.pdf',
  profile: 'pdf/dnd-beyond-profile.pdf',
  notes: 'pdf/more-purple-more-better-notes.pdf',
  wotcCompanion: 'pdf/companion.pdf',
  mpmbCompanion: 'pdf/more-purple-more-better-companion.pdf',
} as const

export type CharacterSheetSupplementBytes = Partial<
  Record<'features' | 'profile' | 'spells' | 'companion' | 'notes', Uint8Array | ArrayBuffer>
>

/** The same plan drives loading and composition; omitted modules are never requested. */
export function getCharacterSheetAssetPlan(
  vm: CharacterSheetViewModel,
  id: CharacterSheetTemplateId,
  choices: CharacterSheetPageOptions = {},
  spellSheetStyle?: SpellSheetStyle,
) {
  const template = getCharacterSheetTemplate(id)
  const included = new Set(
    getOptionalCharacterSheetPages(vm, id, choices, spellSheetStyle)
      .filter((page) => page.included)
      .map((page) => page.id),
  )
  return [
    { id: 'main' as const, path: template.assetPath },
    ...(included.has('features')
      ? [{ id: 'features' as const, path: PDF_PAGE_ASSETS.features }]
      : []),
    ...(included.has('profile') ? [{ id: 'profile' as const, path: PDF_PAGE_ASSETS.profile }] : []),
    ...(included.has('companion')
      ? [
          {
            id: 'companion' as const,
            path:
              template.id === '2014-custom'
                ? PDF_PAGE_ASSETS.mpmbCompanion
                : PDF_PAGE_ASSETS.wotcCompanion,
          },
        ]
      : []),
    ...(included.has('spells')
      ? [
          {
            id: 'spells' as const,
            path:
              resolveSpellSheetStyle(id, spellSheetStyle) === 'dnd-beyond'
                ? PDF_PAGE_ASSETS.beyondSpells
                : PDF_PAGE_ASSETS.spells,
          },
        ]
      : []),
    ...(included.has('notes') ? [{ id: 'notes' as const, path: PDF_PAGE_ASSETS.notes }] : []),
  ]
}

/** Cache immutable source bytes, including concurrent requests; failed loads remain retryable. */
export function createPdfAssetLoader(fetchBytes: (path: string) => Promise<Uint8Array>) {
  const cache = new Map<string, Promise<Uint8Array>>()
  return (path: string) => {
    let promise = cache.get(path)
    if (!promise) {
      promise = fetchBytes(path).catch((error) => {
        cache.delete(path)
        throw error
      })
      cache.set(path, promise)
    }
    return promise.then((bytes) => bytes.slice())
  }
}
