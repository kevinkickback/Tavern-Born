import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { GameData } from '@/types/5etools'

function fingerprintBytes(
  data: GameData,
  compareFields: (a: string, b: string) => number = (a, b) => a.localeCompare(b),
) {
  // Exclude runtime lookups and Compendium-only homebrew excerpts. Sort top-level keys before
  // serializing to guard against insertion-order differences across parser versions.
  const {
    lookups: _lookups,
    homebrewReferences: _references,
    homebrewMechanicalLookups: _mechanicalLookups,
    homebrewActivation,
    ...fingerprintData
  } = data as GameData & {
    lookups?: unknown
  }
  const meaningfulHomebrew = homebrewActivation && Object.keys(homebrewActivation.owners).length > 0
  if (meaningfulHomebrew) Object.assign(fingerprintData, { homebrewActivation })
  else
    fingerprintData.sources = fingerprintData.sources.filter(
      (source) => !source.homebrewInternal && source.homebrewSourceIds === undefined,
    )
  const sorted = Object.fromEntries(
    Object.entries(fingerprintData).sort(([a], [b]) => compareFields(a, b)),
  )
  return utf8ToBytes(JSON.stringify(sorted))
}

/** Synchronous form retained for parsers and callers already running in a worker. */
export function computeGameDataFingerprint(
  data: GameData,
  compareFields?: (a: string, b: string) => number,
): string {
  return bytesToHex(sha256(fingerprintBytes(data, compareFields)))
}

/** Use native asynchronous SHA-256 without changing the established serialized cache identity. */
export async function computeGameDataFingerprintAsync(data: GameData): Promise<string> {
  const bytes = fingerprintBytes(data)
  const subtle = globalThis.crypto?.subtle
  return bytesToHex(subtle ? new Uint8Array(await subtle.digest('SHA-256', bytes)) : sha256(bytes))
}
