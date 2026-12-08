/** Reads the first JPEG frame size without decoding the image. */
export function readJpegDimensions(
  bytes: Uint8Array,
  { requireScan = false } = {},
): { width: number; height: number } | undefined {
  const length = bytes.length
  const header = new DataView(bytes.buffer, bytes.byteOffset, length)
  if (length < 4 || header.getUint16(0) !== 0xffd8) return undefined
  let offset = bytes.indexOf(0xff, 2)
  let dimensions: { width: number; height: number } | undefined
  while (offset >= 0 && offset + 1 < length) {
    while (bytes[offset + 1] === 0xff) offset += 1
    const marker = bytes[offset + 1]
    offset += 2
    if (marker === 0xda && requireScan && dimensions && offset + 3 <= length) {
      const segmentLength = header.getUint16(offset)
      const components = bytes[offset + 2]
      const scan = offset + segmentLength
      if (
        components > 0 &&
        segmentLength === 6 + 2 * components &&
        scan < length &&
        !(bytes[scan] === 0xff && bytes[scan + 1] === 0xd9)
      ) {
        return dimensions
      }
      break
    }
    if (marker >= 0xd8 && marker <= 0xda) break
    if (marker > 1 && (marker < 0xd0 || marker > 0xd7)) {
      if (offset + 2 > length) break
      // Chromium tolerates zero-length padding segments before the frame marker.
      const segmentLength = Math.max(2, header.getUint16(offset))
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (segmentLength < 7 || offset + 7 > length) break
        const width = header.getUint16(offset + 5)
        const height = header.getUint16(offset + 3)
        if (!width || !height) break
        if (!requireScan) return { width, height }
        const components = bytes[offset + 7]
        if (
          !components ||
          segmentLength !== 8 + 3 * components ||
          offset + segmentLength > length
        ) {
          break
        }
        if (dimensions) break
        dimensions = { width, height }
      }
      offset += segmentLength
    }
    offset = bytes.indexOf(0xff, offset)
  }
}
