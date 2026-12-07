import {
  PDFDict,
  type PDFDocument,
  PDFName,
  type PDFPage,
  rgb,
  StandardFonts,
  TextAlignment,
} from '@cantoo/pdf-lib'
import type { SpellSlotsResult } from '@/lib/calculations/spellSlots'
import type { CharacterSheetTemplateId } from './types'

// Clear bands immediately above the spell lists in the shipped forms, in PDF points.
// Both 2014 templates use the same official spell module.
const official2014 = { x: 32, y: 674, width: 548, fontSize: 8.5 }
const TRACKER_LAYOUT = {
  '2014-official': official2014,
  '2014-custom': official2014,
  '2024-official': { x: 17, y: 639, width: 376, fontSize: 8 },
  '2024-custom': { x: 46, y: 1809, width: 1060, fontSize: 22.5 },
  'dnd-beyond': { x: 29, y: 674, width: 548, fontSize: 8 },
} satisfies Record<
  CharacterSheetTemplateId,
  { x: number; y: number; width: number; fontSize: number }
>

/** Add the separate Pact pool to the existing spell page without taking any spell rows. */
export async function addCombinedPactSlotTracker(
  doc: PDFDocument,
  page: PDFPage,
  templateId: CharacterSheetTemplateId,
  pactSlots: SpellSlotsResult,
) {
  const slots = Object.entries(pactSlots).flatMap(([level, slot]) =>
    slot && slot.max > 0 ? [{ level, total: String(slot.max), expended: String(slot.used) }] : [],
  )
  if (!slots.length) return

  const layout = TRACKER_LAYOUT[templateId]
  const [font, bold] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
  ])
  const title = 'Pact Magic slots (expended/total)'
  const gap = 1
  const slotRows = slots.map(({ level, total, expended }) => {
    const label = `L${level} `
    const suffix = ` / ${total}`
    const inputWidth = Math.max(font.widthOfTextAtSize(total, 1) + 0.45, 1.25)
    const width =
      font.widthOfTextAtSize(label, 1) + inputWidth + font.widthOfTextAtSize(suffix, 1) + gap
    return { level, label, suffix, expended, inputWidth, width }
  })
  const titleWidth = bold.widthOfTextAtSize(title, 1) + gap
  const totalWidth = titleWidth + slotRows.reduce((width, slot) => width + slot.width, 0)
  const size = Math.min(layout.fontSize, layout.width / totalWidth)
  const form = doc.getForm()
  // A viewer regenerates edited appearances using the AcroForm resources.
  const resourceKey = PDFName.of('DR')
  const fontKey = PDFName.of('Font')
  const resources = form.acroForm.dict.lookupMaybe(resourceKey, PDFDict) ?? doc.context.obj({})
  const fonts = resources.lookupMaybe(fontKey, PDFDict) ?? doc.context.obj({})
  fonts.set(PDFName.of(font.name), font.ref)
  resources.set(fontKey, fonts)
  form.acroForm.dict.set(resourceKey, resources)

  page.drawText(title, { x: layout.x, y: layout.y, size, font: bold })
  let x = layout.x + titleWidth * size
  for (const slot of slotRows) {
    page.drawText(slot.label, { x, y: layout.y, size, font })
    x += font.widthOfTextAtSize(slot.label, size)
    const field = form.createTextField(`Pact Magic Level ${slot.level} Expended`)
    field.setAlignment(TextAlignment.Center)
    field.addToPage(page, {
      x,
      y: layout.y - size * 0.28,
      width: slot.inputWidth * size,
      height: size * 1.2,
      borderWidth: size * 0.05,
      borderColor: rgb(0.58, 0.58, 0.58),
      font,
    })
    field.setFontSize(size)
    field.setText(slot.expended)
    field.updateAppearances(font)
    x += slot.inputWidth * size
    page.drawText(slot.suffix, { x, y: layout.y, size, font })
    x += font.widthOfTextAtSize(slot.suffix, size) + gap * size
  }
}
