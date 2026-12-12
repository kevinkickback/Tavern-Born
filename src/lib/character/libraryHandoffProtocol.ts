import { z } from 'zod'

export const LIBRARY_HANDOFF_KIND = 'tavern-born-library-handoff'
export const LIBRARY_HANDOFF_VERSION = 1
export const MAX_PACKAGED_LIBRARY_BYTES = 64 * 1024 * 1024
export const MAX_PACKAGED_BACKUP_BYTES = MAX_PACKAGED_LIBRARY_BYTES + 1024
export const MAX_RESTAGE_REQUEST_BYTES = 2 * MAX_PACKAGED_LIBRARY_BYTES + 1024

export const libraryHandoff = z.strictObject({
  kind: z.literal(LIBRARY_HANDOFF_KIND),
  version: z.literal(LIBRARY_HANDOFF_VERSION),
  id: z.uuid(),
  characters: z.array(z.unknown()),
  unsupportedCharacters: z.array(z.unknown()),
})

export const stagedLibraryReceipt = z.strictObject({
  id: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.uuid(),
})
