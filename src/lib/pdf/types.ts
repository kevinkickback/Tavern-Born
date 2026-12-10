import type { AbilityName } from '@/types/character'

export type CharacterSheetEdition = '2014' | '2024'
type CharacterSheetVariant = 'official' | 'custom'

export type CharacterSheetTemplateId =
  | `${CharacterSheetEdition}-${CharacterSheetVariant}`
  | 'dnd-beyond'

export type SpellSheetStyle = 'built-in' | 'official-2014' | 'dnd-beyond'

type CharacterSheetMappingId = CharacterSheetTemplateId
export type CharacterSheetCleanupProfile = 'standard' | 'mpmb-2014'

type OptionalCharacterSheetPageId = 'spells' | 'companion' | 'companionReferences' | 'notes'
export type CharacterSheetPageOptions = Partial<Record<OptionalCharacterSheetPageId, boolean>>

export type SheetContentChoices = Partial<Record<string, string[]>>
export type SheetImageMode = 'color' | 'grayscale' | 'none'
export interface SheetPresentationOptions {
  descriptions?: 'full' | 'names'
  overflow?: 'notes' | 'ellipsis'
  images?: SheetImageMode
  spellLayout?: 'standard' | 'combined'
  spellSheetStyle?: SpellSheetStyle
  combinedSpellcastingAbility?: AbilityName
}
export const DEFAULT_SHEET_PRESENTATION_OPTIONS = {
  descriptions: 'full',
  overflow: 'ellipsis',
  images: 'color',
  spellLayout: 'standard',
} as const satisfies Required<
  Omit<SheetPresentationOptions, 'combinedSpellcastingAbility' | 'spellSheetStyle'>
>
export interface SheetOverflowSection {
  id: string
  title: string
  text: string
  groupId?: string
}
export interface SheetExportReport {
  notesPageCount: number
  preserved: SheetOverflowSection[]
  omitted: SheetOverflowSection[]
  /** Exact active note text actually retained by a completed selected export. */
  representedProficiencyCheckNotes?: Array<{ effectId: string; text: string }>
}

interface CharacterSheetAttribution {
  credit: string
  creatorName?: string
  creatorUrl?: string
  notice?: string
}

export interface CharacterSheetTemplate {
  id: CharacterSheetTemplateId
  edition?: CharacterSheetEdition
  variant: CharacterSheetVariant
  designEdition: CharacterSheetEdition
  name: string
  assetPath: string
  routePath: string
  mappingId: CharacterSheetMappingId
  cleanupProfile: CharacterSheetCleanupProfile
  portraitFieldName?: string
  organizationImageFieldName?: string
  optionalPages?: readonly {
    id: OptionalCharacterSheetPageId
    label: string
  }[]
  attribution: CharacterSheetAttribution
}

export interface CharacterSheetFieldMap {
  textFields: Record<string, string>
  checkboxFields: Record<string, boolean>
}
