import { z } from 'zod'
import { MAX_ENCODED_CATALOG_BYTES } from './catalogHandoffEncoding'
import { playerStateHandoff, playerStateWithLocalPreferences } from './playerStateHandoff'

export const LIBRARY_HANDOFF_KIND = 'tavern-born-library-handoff'
export const LIBRARY_HANDOFF_VERSION = 1
export const PROFILE_HANDOFF_VERSION = 2
export const LOCAL_PREFERENCES_HANDOFF_VERSION = 3
export const CATALOG_HANDOFF_VERSION = 4
export const MAX_PACKAGED_LIBRARY_BYTES = 64 * 1024 * 1024
export const MAX_PACKAGED_PROFILE_BYTES = 112 * 1024 * 1024
export const MAX_PACKAGED_CATALOG_PROFILE_BYTES =
  MAX_PACKAGED_PROFILE_BYTES + MAX_ENCODED_CATALOG_BYTES
export const MAX_PACKAGED_BACKUP_BYTES = MAX_PACKAGED_CATALOG_PROFILE_BYTES + 1024
export const MAX_RESTAGE_REQUEST_BYTES = 2 * MAX_PACKAGED_CATALOG_PROFILE_BYTES + 1024

const libraryFields = {
  id: z.uuid(),
  characters: z.array(z.unknown()),
  unsupportedCharacters: z.array(z.unknown()),
}

export const libraryHandoff = z.discriminatedUnion('version', [
  z.strictObject({
    kind: z.literal(LIBRARY_HANDOFF_KIND),
    version: z.literal(LIBRARY_HANDOFF_VERSION),
    ...libraryFields,
  }),
  z.strictObject({
    kind: z.literal(LIBRARY_HANDOFF_KIND),
    version: z.literal(PROFILE_HANDOFF_VERSION),
    ...libraryFields,
    playerState: playerStateHandoff,
  }),
  z.strictObject({
    kind: z.literal(LIBRARY_HANDOFF_KIND),
    version: z.literal(LOCAL_PREFERENCES_HANDOFF_VERSION),
    ...libraryFields,
    playerState: playerStateWithLocalPreferences,
  }),
  z.strictObject({
    kind: z.literal(LIBRARY_HANDOFF_KIND),
    version: z.literal(CATALOG_HANDOFF_VERSION),
    ...libraryFields,
    playerState: z.union([playerStateWithLocalPreferences, playerStateHandoff]).optional(),
    catalog: z.string().min(1).max(MAX_ENCODED_CATALOG_BYTES),
  }),
])

export const stagedLibraryReceipt = z.strictObject({
  id: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.uuid(),
})
