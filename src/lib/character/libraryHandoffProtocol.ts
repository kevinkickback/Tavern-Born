import { z } from 'zod'

export const LIBRARY_HANDOFF_KIND = 'tavern-born-library-handoff'
export const LIBRARY_HANDOFF_VERSION = 1

export const libraryHandoff = z.strictObject({
  kind: z.literal(LIBRARY_HANDOFF_KIND),
  version: z.literal(LIBRARY_HANDOFF_VERSION),
  id: z.uuid(),
  characters: z.array(z.unknown()),
  unsupportedCharacters: z.array(z.unknown()),
})
