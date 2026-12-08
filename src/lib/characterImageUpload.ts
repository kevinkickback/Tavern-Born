import { MAX_PORTRAIT_SIZE } from '@/lib/calculations/gameRules'
import { readJpegDimensions } from '@/lib/jpegDimensions'
import {
  type CompanionCoverImage,
  isCompanionCoverImage,
  MAX_COMPANION_COVER_EDGE,
} from '@/lib/schema/companionCoverIds'

// At four bytes per pixel, a 16-megapixel RGBA image needs about 61 MiB per buffer.
const MAX_IMAGE_PIXELS = 16_000_000
const PNG_HEADER_BYTES = 24
const sizeError = 'Choose an image no larger than 16 megapixels.'
const readError = 'The image file could not be read.'

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // PNG IHDR stores the dimensions before compressed pixels. https://www.w3.org/TR/png-3/
  if (
    header.byteLength >= PNG_HEADER_BYTES &&
    header.getUint32(0) === 0x89504e47 &&
    header.getUint32(4) === 0x0d0a1a0a &&
    header.getUint32(12) === 0x49484452
  ) {
    const width = header.getUint32(16)
    const height = header.getUint32(20)
    if (width && height) return { width, height }
  }
}

async function decodeCharacterImage(file: File, kind: 'portrait' | 'emblem' | 'companion') {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.')
  if (kind === 'companion' && file.type !== 'image/png' && file.type !== 'image/jpeg') {
    throw new Error('Choose a PNG or JPEG cover image.')
  }
  if (file.size > MAX_PORTRAIT_SIZE) throw new Error('Choose an image no larger than 5 MiB.')
  const prefix = `data:${file.type};base64,`
  if (kind === 'portrait' && prefix.length + 4 * Math.ceil(file.size / 3) > MAX_PORTRAIT_SIZE)
    throw new Error('Choose a portrait that fits within 5 MiB after encoding.')
  const buffer = await file.arrayBuffer().catch(() => {
    throw new Error(readError)
  })
  // Electron's Chromium supports this API; TypeScript 5.7 predates its declaration.
  const bytes = new Uint8Array(buffer) as Uint8Array & { toBase64(): string }
  const png = readPngDimensions(bytes)
  const jpeg = png ? undefined : readJpegDimensions(bytes)
  if (kind === 'companion' && !(file.type === 'image/png' ? png : jpeg)) {
    throw new Error('Choose a valid PNG or JPEG cover image.')
  }
  const dimensions = png ?? jpeg
  if (dimensions && dimensions.width * dimensions.height > MAX_IMAGE_PIXELS) {
    throw new Error(sizeError)
  }
  const source = prefix + bytes.toBase64()
  const image = new Image()
  image.src = source
  try {
    await image.decode()
  } catch {
    throw new Error('Choose an image this app can open.')
  }
  if (image.naturalWidth * image.naturalHeight > MAX_IMAGE_PIXELS) throw new Error(sizeError)
  return { source, image }
}

export async function readCharacterImage(file: File, kind: 'portrait' | 'emblem'): Promise<string> {
  return (await decodeCharacterImage(file, kind)).source
}

export async function readCompanionCover(file: File): Promise<CompanionCoverImage> {
  const { image } = await decodeCharacterImage(file, 'companion')
  const scale = Math.min(
    1,
    MAX_COMPANION_COVER_EDGE / Math.max(image.naturalWidth, image.naturalHeight),
  )
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('The cover image could not be prepared.')
  context.fillStyle = '#242424'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const cover = canvas.toDataURL('image/jpeg', 0.84)
  if (!isCompanionCoverImage(cover)) throw new Error('Choose a smaller cover image.')
  return cover
}
