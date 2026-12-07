import { mkdir, readFile, writeFile } from 'node:fs/promises'
import {
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  PDFWidgetAnnotation,
  TextAlignment,
} from '@cantoo/pdf-lib'
import { BEYOND_SPELL_COLUMNS, BEYOND_SPELL_ROW_COUNT } from '../src/lib/pdf/beyondSpellFields.ts'
import { appendPdfForm } from '../src/lib/pdf/pdfAssembly.ts'
import { omitPdfPages } from '../src/lib/pdf/pdfPageSelection.ts'

const sourcePath = 'scripts/pdf-sources/DnD_Beyond_Character_Sheet.pdf'
const modules = ['dnd-beyond', 'dnd-beyond-features', 'dnd-beyond-profile', 'dnd-beyond-spells']
const [argument, suppliedPath] = process.argv.slice(2)
if ((argument || suppliedPath) && (argument !== '--source' || !suppliedPath)) {
  throw new Error('Usage: node scripts/prepare-beyond-pdf.mjs [--source path-to-export.pdf]')
}

async function cleanCharacterExport(input) {
  const output = await PDFDocument.create()
  for (const [index, page] of input.getPages().entries()) {
    const fields = new Map()
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const dict = input.context.lookup(ref, PDFDict)
      if (dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText() !== 'Widget') continue
      const name = dict.lookupMaybe(PDFName.of('T'), PDFString, PDFHexString)?.decodeText().trim()
      const type = dict.lookupMaybe(PDFName.of('FT'), PDFName)?.decodeText()
      if (!name || (type !== 'Tx' && type !== 'Btn')) continue
      fields.set(name, {
        type,
        flags: dict.lookupMaybe(PDFName.of('Ff'), PDFNumber)?.asNumber() ?? 0,
        rect: PDFWidgetAnnotation.fromDict(dict).getRectangle(),
      })
    }
    // Copy artwork only. The sample's values, appearances, scripts, and metadata stay behind.
    page.node.delete(PDFName.of('Annots'))
    const [copy] = await output.copyPages(input, [index])
    output.addPage(copy)
    const form = output.getForm()
    function add(name, source, rect = source.rect) {
      const position = { ...rect, borderWidth: 0, backgroundColor: undefined }
      if (source.type === 'Btn') {
        if (name === 'CHARACTER IMAGE') {
          const field = form.createButton(name)
          field.addToPage('', copy, position)
          const [widget] = field.acroField.getWidgets()
          widget.getAppearanceCharacteristics()?.dict.delete(PDFName.of('BG'))
          field.defaultUpdateAppearances(form.getDefaultFont())
        } else form.createCheckBox(name).addToPage(copy, position)
        return
      }
      const field = form.createTextField(name)
      if (source.flags & 4096) field.enableMultiline()
      if (
        /^(?:[A-Za-z]+Prof|spellPrepared\d+|[A-Z]{2,3}(?:mod)?|Init|AC|Passive\d+|MaxHP|CurrentHP|TempHP|ProfBonus|spellCastingAbility0|spellSaveDC0|spellAtkBonus0)$/i.test(
          name,
        )
      )
        field.setAlignment(TextAlignment.Center)
      field.addToPage(copy, position)
    }
    if (index !== 3) {
      for (const [name, field] of fields) add(name, field)
      continue
    }
    for (const name of [
      'spellCastingClass0',
      'spellCastingAbility0',
      'spellSaveDC0',
      'spellAtkBonus0',
    ]) {
      add(name, fields.get(name))
    }
    // The sample positions its headings around this character's spell list.
    // A uniform grid allows the exporter to choose where each level begins.
    for (const column of BEYOND_SPELL_COLUMNS) {
      const source = fields.get(`spell${column}0`)
      for (let row = 0; row < BEYOND_SPELL_ROW_COUNT; row++) {
        add(`spell${column}${row}`, source, { ...source.rect, y: 630 - row * 12.2 })
      }
    }
  }
  return output
}

const input = await PDFDocument.load(await readFile(suppliedPath ?? sourcePath))
if (input.getPageCount() !== modules.length) throw new Error('Expected four D&D Beyond pages.')
const clean = suppliedPath ? await cleanCharacterExport(input) : input
const cleanBytes = suppliedPath ? await clean.save() : await readFile(sourcePath)
if (suppliedPath) await writeFile(sourcePath, cleanBytes)

await mkdir('public/pdf', { recursive: true })
for (const [index, name] of modules.entries()) {
  const doc = await PDFDocument.load(cleanBytes)
  const selected = await omitPdfPages(
    doc,
    doc.getPageIndices().filter((page) => page !== index),
  )
  const output = await PDFDocument.create()
  await appendPdfForm(output, selected)
  await writeFile(`public/pdf/${name}.pdf`, await output.save({ updateFieldAppearances: false }))
}
