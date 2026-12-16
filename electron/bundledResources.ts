import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, normalize } from 'node:path'
import {
  type BundledSrdManifestSummary,
  parseBundledSrdManifest,
} from '@/lib/5etools/bundledManifest'
import { isPathWithinRoot } from './security'

const MAX_BUNDLED_JSON_BYTES = 50 * 1024 * 1024
const APPROVED_DISTRIBUTION_STATUS = 'approved-for-distribution'
const INCLUDED_SRD_PACK_ID = 'tavern-born-srd-core'

export function resolveBundledPackRoot({
  isPackaged,
  resourcesPath,
  repositoryRoot,
}: {
  isPackaged: boolean
  resourcesPath: string
  repositoryRoot: string
}): string {
  if (isPackaged) return join(resourcesPath, 'srd/core')
  return join(repositoryRoot, 'resources/srd')
}

export function assertBundledManifestAllowed(
  manifest: BundledSrdManifestSummary,
  { isPackaged }: { isPackaged: boolean },
): void {
  if (manifest.packId !== INCLUDED_SRD_PACK_ID) {
    throw new Error('Bundled SRD manifest has an unexpected pack identity')
  }
  if (isPackaged && manifest.distributionStatus !== APPROVED_DISTRIBUTION_STATUS) {
    throw new Error('Bundled SRD manifest is not approved for distribution')
  }
}

export function validateBundledResourcePath(relativePath: unknown): string[] {
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    throw new Error('Bundled resource path must be a non-empty string')
  }
  if (isAbsolute(relativePath) || relativePath.includes('\\')) {
    throw new Error('Bundled resource path must be relative and use forward slashes')
  }
  const segments = relativePath.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error('Bundled resource path contains an invalid segment')
  }
  if (extname(relativePath).toLowerCase() !== '.json') {
    throw new Error('Only bundled JSON files may be read')
  }
  return segments
}

export async function readBundledJsonFromRoot(
  rootPath: string,
  relativePath: unknown,
): Promise<unknown> {
  return JSON.parse(await readBundledJsonText(rootPath, relativePath))
}

export async function readBundledJsonText(
  rootPath: string,
  relativePath: unknown,
): Promise<string> {
  const segments = validateBundledResourcePath(relativePath)
  const canonicalRoot = normalize(await realpath(rootPath))
  const canonicalTarget = normalize(await realpath(join(canonicalRoot, ...segments)))
  if (!isPathWithinRoot(canonicalRoot, canonicalTarget)) {
    throw new Error('Access denied: path is outside the bundled data directory.')
  }

  const fileStats = await stat(canonicalTarget)
  if (!fileStats.isFile()) throw new Error('Bundled resource does not reference a file')
  if (fileStats.size > MAX_BUNDLED_JSON_BYTES) {
    throw new Error('Bundled JSON file exceeds the 50 MB safety limit')
  }
  return readFile(canonicalTarget, 'utf-8')
}

export async function readBundledManifestFromRoot(
  rootPath: string,
): Promise<BundledSrdManifestSummary> {
  return parseBundledSrdManifest(await readBundledJsonFromRoot(rootPath, 'manifest.json'))
}
