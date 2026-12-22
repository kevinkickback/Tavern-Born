export const PLAYTEST_RELEASES = [
  'XUA2024Artificer',
  'XUA2025EberronUpdates',
  'XUA2025HorrorSubclasses',
] as const

export const MAX_PLAYTEST_DOCUMENT_BYTES = 2 * 1024 * 1024

export interface PlaytestSnapshot {
  folder: string
  fingerprint?: string
  documents: Record<(typeof PLAYTEST_RELEASES)[number], string>
}
