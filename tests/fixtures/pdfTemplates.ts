import { readFileSync } from 'node:fs'
import { getCharacterSheetAssetPlan } from '@/lib/pdf/characterSheetAssets'
import type { generateFilledCharacterSheetPdf } from '@/lib/pdf/characterSheetPdf'
import { getCharacterSheetTemplate } from '@/lib/pdf/characterSheetTemplates'
import {
  type CharacterSheetLookupSet,
  type CharacterSheetViewModel,
  createCharacterSheetViewModel,
} from '@/lib/pdf/characterSheetViewModel'
import type { CharacterSheetTemplateId } from '@/lib/pdf/types'
import type { Character } from '@/types/character'

/** Test inputs explicitly represent the current catalog and the retained text catalog together. */
export function createCurrentCharacterSheetViewModel(
  character: Character,
  currentLookups: CharacterSheetLookupSet,
) {
  return createCharacterSheetViewModel(character, currentLookups, currentLookups)
}

/** Full source forms exercise the low-level adapter's original external field contracts. */
export function sourceTemplateBytes(id: CharacterSheetTemplateId) {
  const template = getCharacterSheetTemplate(id)
  return readFileSync(
    template.edition === '2014'
      ? `scripts/pdf-sources/${template.id === '2014-official' ? '2014_Official_Character_Sheet.pdf' : '2014_MPMB_Character_Sheet.pdf'}`
      : `public/${template.assetPath}`,
  )
}

/** Exercise production assembly with the actual packaged modules. */
export async function generateTestCharacterSheet(
  vm: CharacterSheetViewModel,
  id: CharacterSheetTemplateId,
  options: Parameters<typeof generateFilledCharacterSheetPdf>[3] = {},
) {
  const { generateFilledCharacterSheetPdf } = await import('@/lib/pdf/characterSheetPdf')
  const plan = getCharacterSheetAssetPlan(
    vm,
    id,
    options.pages,
    options.text?.spellSheetStyle,
    options.content,
  )
  const supplements = Object.fromEntries(
    plan.slice(1).map((part) => [part.id, new Uint8Array(readFileSync(`public/${part.path}`))]),
  )
  return generateFilledCharacterSheetPdf(
    vm,
    new Uint8Array(readFileSync(`public/${plan[0].path}`)),
    id,
    {
      loadNotes: async () =>
        new Uint8Array(readFileSync('public/pdf/more-purple-more-better-notes.pdf')),
      ...options,
      supplements,
    },
  )
}
