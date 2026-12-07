import type {
  CharacterSheetEdition,
  CharacterSheetTemplate,
  CharacterSheetTemplateId,
  SpellSheetStyle,
} from './types'

export const CHARACTER_SHEET_TEMPLATES = [
  {
    id: '2014-official',
    edition: '2014',
    variant: 'official',
    editionLabel: '5e (2014)',
    name: 'Official 2014',
    assetPath: 'pdf/official-2014.pdf',
    routePath: '/character-sheet/2014/official',
    mappingId: '2014-official',
    cleanupProfile: 'standard',
    portraitFieldName: 'CHARACTER IMAGE',
    organizationImageFieldName: 'Faction Symbol Image',
    optionalPages: [
      {
        id: 'spells',
        label: 'Spellcasting pages',
      },
      { id: 'companion', label: 'Companion pages' },
      { id: 'notes', label: 'Notes page' },
    ],
    attribution: {
      credit: 'Official Dungeons & Dragons 5th Edition character sheet by Wizards of the Coast.',
      notice: 'Optional notes page by MorePurpleMoreBetter (Joost Wijnen).',
    },
  },
  {
    id: '2014-custom',
    edition: '2014',
    variant: 'custom',
    editionLabel: '5e (2014)',
    name: 'MorePurpleMoreBetter (2014)',
    assetPath: 'pdf/more-purple-more-better.pdf',
    routePath: '/character-sheet/2014/custom',
    mappingId: '2014-custom',
    cleanupProfile: 'mpmb-2014',
    portraitFieldName: 'Portrait',
    organizationImageFieldName: 'Symbol',
    optionalPages: [
      { id: 'spells', label: 'Spellcasting pages' },
      {
        id: 'companion',
        label: 'Companion page',
      },
      {
        id: 'notes',
        label: 'Notes page',
      },
    ],
    attribution: {
      credit: 'D&D 5th Edition Character Record Sheet by',
      creatorName: 'MorePurpleMoreBetter (Joost Wijnen)',
      creatorUrl: 'https://www.flapkan.com/',
      notice:
        'Optional spellcasting pages use the official 2014 Wizards of the Coast character sheet.',
    },
  },
  {
    id: '2024-official',
    edition: '2024',
    variant: 'official',
    editionLabel: '5.5e (2024)',
    name: 'Official 2024',
    assetPath: 'pdf/official-2024.pdf',
    routePath: '/character-sheet/2024/official',
    mappingId: '2024-official',
    cleanupProfile: 'standard',
    optionalPages: [
      { id: 'companion', label: 'Companion pages' },
      { id: 'notes', label: 'Notes page' },
    ],
    attribution: {
      credit: 'Official 2024 Dungeons & Dragons character sheet by Wizards of the Coast.',
      notice: 'The source document credits its illustrations to Richard Whitters.',
    },
  },
  {
    id: '2024-custom',
    edition: '2024',
    variant: 'custom',
    editionLabel: '5.5e (2024)',
    name: 'Lost Loot (2024)',
    assetPath: 'pdf/lost-loot.pdf',
    routePath: '/character-sheet/2024/custom',
    mappingId: '2024-custom',
    cleanupProfile: 'standard',
    optionalPages: [
      { id: 'companion', label: 'Companion pages' },
      { id: 'notes', label: 'Notes page' },
    ],
    attribution: {
      credit: 'Free D&D 5E24 character-sheet replica created by',
      creatorName: 'Lost Loot (u/Beaoudix)',
      creatorUrl: 'https://www.reddit.com/r/DnD/comments/1e5apxk/dd_5e24_new_character_sheets/',
    },
  },
  {
    id: 'dnd-beyond',
    edition: undefined,
    variant: 'official',
    editionLabel: '2014 & 2024',
    name: 'D&D Beyond',
    assetPath: 'pdf/dnd-beyond.pdf',
    routePath: '/character-sheet/dnd-beyond',
    mappingId: 'dnd-beyond',
    cleanupProfile: 'standard',
    portraitFieldName: 'CHARACTER IMAGE',
    optionalPages: [
      { id: 'features', label: 'Features and equipment' },
      { id: 'profile', label: 'Character details' },
      { id: 'spells', label: 'Spellcasting pages' },
      { id: 'companion', label: 'Companion pages' },
      { id: 'notes', label: 'Notes page' },
    ],
    attribution: {
      credit: 'D&D Beyond character sheet by Wizards of the Coast.',
    },
  },
] as const satisfies readonly CharacterSheetTemplate[]

const TEMPLATE_BY_ID = Object.fromEntries(
  CHARACTER_SHEET_TEMPLATES.map((template) => [template.id, template as CharacterSheetTemplate]),
) as Record<CharacterSheetTemplateId, CharacterSheetTemplate>

export function getCharacterSheetTemplate(
  templateId: CharacterSheetTemplateId,
): CharacterSheetTemplate {
  return TEMPLATE_BY_ID[templateId]
}

export function getDefaultCharacterSheetTemplateId(
  edition: CharacterSheetEdition = '2024',
): CharacterSheetTemplateId {
  return `${edition}-custom`
}

export function resolveSpellSheetStyle(
  id: CharacterSheetTemplateId,
  selected?: SpellSheetStyle,
): SpellSheetStyle {
  if (selected && (selected !== 'built-in' || id.startsWith('2024'))) return selected
  if (id === 'dnd-beyond') return 'dnd-beyond'
  return id.startsWith('2024') ? 'built-in' : 'official-2014'
}

export function getCharacterSheetAttributionAnchor(templateId: CharacterSheetTemplateId): string {
  return `character-sheet-pdf-${templateId}`
}
