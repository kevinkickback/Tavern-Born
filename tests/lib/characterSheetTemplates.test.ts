import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument } from '@cantoo/pdf-lib'
import { describe, expect, test } from 'vitest'
import { CHARACTER_SHEET_TEMPLATES } from '@/lib/pdf/characterSheetPdf'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  createCurrentCharacterSheetViewModel,
  generateTestCharacterSheet,
} from '../fixtures/pdfTemplates'

describe('character sheet template registry', () => {
  test('ships the five registered templates and their flat PDF modules', () => {
    expect(CHARACTER_SHEET_TEMPLATES.map((template) => template.id)).toEqual([
      '2014-official',
      '2014-custom',
      '2024-official',
      '2024-custom',
      'dnd-beyond',
    ])
    expect(
      readdirSync(join(process.cwd(), 'public', 'pdf'))
        .filter((name) => name.endsWith('.pdf'))
        .sort(),
    ).toEqual([
      'companion.pdf',
      'dnd-beyond-features.pdf',
      'dnd-beyond-profile.pdf',
      'dnd-beyond-spells.pdf',
      'dnd-beyond.pdf',
      'lost-loot.pdf',
      'more-purple-more-better-companion.pdf',
      'more-purple-more-better-notes.pdf',
      'more-purple-more-better.pdf',
      'official-2014-spells.pdf',
      'official-2014.pdf',
      'official-2024.pdf',
    ])
  })

  test.each([
    ['2014-official', 'CharacterName'],
    ['2024-official', 'Text_1'],
    ['dnd-beyond', 'CharacterName'],
  ] as const)(
    'fills and reopens the %s form',
    async (templateId, nameField) => {
      const character = makeCharacterFixture({ name: 'Official Form Test' })
      const viewModel = createCurrentCharacterSheetViewModel(character, {})
      const template = CHARACTER_SHEET_TEMPLATES.find((candidate) => candidate.id === templateId)
      if (!template) throw new Error(`Missing test template: ${templateId}`)
      const outputBytes = await generateTestCharacterSheet(viewModel, templateId)
      const output = await PDFDocument.load(outputBytes)

      expect(output.getForm().getTextField(nameField).getText()).toBe('Official Form Test')
    },
    90_000,
  )
})
