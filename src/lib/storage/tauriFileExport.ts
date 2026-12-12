import { invoke } from '@tauri-apps/api/core'

const CHUNK_SIZE = 1024 * 1024

function encodeChunk(bytes: Uint8Array) {
  const parts: string[] = []
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 16384)))
  }
  return btoa(parts.join(''))
}

export async function saveTauriExport(filename: string, contents: string | Uint8Array) {
  const file = new Blob([typeof contents === 'string' ? contents : new Uint8Array(contents)])
  const safeFilename = new TextDecoder().decode(new TextEncoder().encode(filename))
  const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?: *\.|$)/i.test(safeFilename)
  let id: string | null = null
  try {
    id = await invoke<string | null>('begin_export', {
      filename: reserved ? `_${safeFilename}` : safeFilename,
      size: file.size,
    })
    if (!id) return false
    for (let offset = 0; offset < file.size; offset += CHUNK_SIZE) {
      const bytes = new Uint8Array(await file.slice(offset, offset + CHUNK_SIZE).arrayBuffer())
      await invoke('write_export_chunk', {
        id,
        chunk: encodeChunk(bytes),
        remaining: file.size - offset,
      })
    }
    return true
  } catch (error) {
    if (id) await invoke('cancel_export', { id }).catch(() => undefined)
    throw new Error(typeof error === 'string' ? error : 'Could not save the export.')
  }
}
