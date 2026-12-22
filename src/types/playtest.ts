export const PLAYTEST_RELEASES = [
  'XUA2024Artificer',
  'XUA2025EberronUpdates',
  'XUA2025HorrorSubclasses',
] as const

export const MAX_PLAYTEST_DOCUMENT_BYTES = 2 * 1024 * 1024

export type PlaytestLocation =
  | { folder: string; remote?: never }
  | { folder?: never; remote: { url: string; revision?: string } }

export type PlaytestSnapshot = PlaytestLocation & {
  fingerprint?: string
  updatedAt?: string
  documents: Record<(typeof PLAYTEST_RELEASES)[number], string>
}
