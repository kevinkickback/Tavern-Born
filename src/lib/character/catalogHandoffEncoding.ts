export const MAX_ENCODED_CATALOG_BYTES = 12 * 1024 * 1024
export const MAX_DECODED_CATALOG_BYTES = 48 * 1024 * 1024
const GZIP_INPUT_CHUNK_BYTES = 4 * 1024

export async function decodeCatalogHandoff(encoded: string): Promise<unknown> {
  if (
    !encoded ||
    encoded.length > MAX_ENCODED_CATALOG_BYTES ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
  ) {
    throw new Error('The catalog backup has an invalid encoded size or format.')
  }
  const binary = atob(encoded)
  const compressed = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    compressed[index] = binary.charCodeAt(index)
  }
  let offset = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const end = Math.min(offset + GZIP_INPUT_CHUNK_BYTES, compressed.length)
      controller.enqueue(compressed.subarray(offset, end))
      offset = end
      if (offset === compressed.length) controller.close()
    },
  })
  const reader = stream.pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const chunks: string[] = []
  let decodedSize = 0
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      decodedSize += chunk.value.byteLength
      if (decodedSize > MAX_DECODED_CATALOG_BYTES) {
        throw new Error('The catalog backup exceeds the decoded size limit.')
      }
      chunks.push(decoder.decode(chunk.value, { stream: true }))
    }
    chunks.push(decoder.decode())
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  return JSON.parse(chunks.join(''), (_key, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('The catalog backup contains an invalid number.')
    }
    return value
  })
}
