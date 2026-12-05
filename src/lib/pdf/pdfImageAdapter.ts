import { PDFButton, type PDFDocument, type PDFField } from '@cantoo/pdf-lib'
import { MAX_PORTRAIT_SIZE } from '@/lib/calculations/gameRules'
import { findAttachedWidgetLocation, hideFieldWidgets } from '@/lib/pdf/pdfFieldInternals'
import type { SheetImageMode } from '@/lib/pdf/types'
import { getPdfPortraitFraming, PDF_PORTRAIT_ASPECT_RATIO } from '@/lib/portraitConstants'
import type { PortraitTransform } from '@/types/character'

async function loadImage(
  source: string,
  resolve: (source: string) => string,
): Promise<Blob | null> {
  if (source.startsWith('data:')) {
    const header = /^data:(image\/[\w.+-]+)(?:;[^,]*)?;base64,/.exec(source)
    if (!header) return null
    const encodedLength = source.length - header[0].length
    const padding = source.endsWith('==') ? 2 : source.endsWith('=') ? 1 : 0
    if (Math.floor((encodedLength * 3) / 4) - padding > MAX_PORTRAIT_SIZE) return null
    const binary = atob(source.slice(header[0].length))
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    return new Blob([bytes], { type: header[1] })
  }
  if (!/^(?:\/|\.\.?\/|assets\/)/.test(source)) return null
  const response = await fetch(resolve(source))
  return response.ok ? response.blob() : null
}

async function convertImageToPng(
  blob: Blob,
  grayscale: boolean,
  frame?: { width: number; height: number; transform: PortraitTransform },
): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(blob)
  try {
    const frameWidth = frame && Math.min(frame.width, frame.height * PDF_PORTRAIT_ASPECT_RATIO)
    const canvas = new OffscreenCanvas(
      frameWidth ? Math.max(1, Math.round(frameWidth * 4)) : bitmap.width,
      frameWidth
        ? Math.max(1, Math.round((frameWidth * 4) / PDF_PORTRAIT_ASPECT_RATIO))
        : bitmap.height,
    )
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Unable to prepare image conversion')
    if (grayscale) context.filter = 'grayscale(1)'
    if (frame) {
      const { scale, x, y, rotation } = getPdfPortraitFraming(frame.transform)
      const fit = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height)
      context.translate(canvas.width * (0.5 + x), canvas.height * (0.5 + y))
      context.rotate((rotation * Math.PI) / 180)
      context.scale(scale * fit, scale * fit)
      context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
    } else context.drawImage(bitmap, 0, 0)
    return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
  } finally {
    bitmap.close()
  }
}

export async function applySheetImage(
  pdfDoc: PDFDocument,
  field: PDFField | undefined,
  source: string | undefined,
  resolve: (source: string) => string,
  mode: SheetImageMode = 'color',
  hidePlaceholder = false,
  transform?: PortraitTransform,
): Promise<void> {
  if (!(field instanceof PDFButton)) return
  let hide = hidePlaceholder || mode === 'none'

  if (source && mode !== 'none') {
    try {
      const widgets = field.acroField.getWidgets()
      const location = findAttachedWidgetLocation(pdfDoc, widgets)
      const widget = location?.widget ?? widgets[0]
      const pages = pdfDoc.getPages()
      // Some templates retain the widget's page reference without listing it as an annotation.
      const pageRef = widgets[0]?.P()?.tag
      const page = location
        ? pages[location.pageIndex]
        : (pages.find((candidate) => candidate.ref.tag === pageRef) ?? pages[0])
      const blob = widget && page && (await loadImage(source, resolve))
      if (blob) {
        const { x, y, width, height } = widget.getRectangle()
        const grayscale = mode === 'grayscale'
        const bytes = grayscale || transform ? null : new Uint8Array(await blob.arrayBuffer())
        const image =
          bytes?.[0] === 0xff && bytes[1] === 0xd8
            ? await pdfDoc.embedJpg(bytes)
            : await pdfDoc.embedPng(
                bytes?.[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
                  ? bytes
                  : await convertImageToPng(
                      blob,
                      grayscale,
                      transform && { width, height, transform },
                    ),
              )
        const size = image.scaleToFit(width, height)
        page.drawImage(image, {
          ...size,
          x: x + (width - size.width) / 2,
          y: y + (height - size.height) / 2,
        })
        hide = true
      }
    } catch {
      // Image embedding is best-effort so an invalid optional image cannot block export.
    }
  }
  if (hide) hideFieldWidgets(field)
}
