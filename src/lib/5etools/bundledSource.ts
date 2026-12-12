import type { BundledDataSourceConfig } from '@/types/5etools'
import type { BundledSrdManifestSummary } from './bundledManifest'

export type { BundledDataSourceConfig } from '@/types/5etools'

let nativeReader: (() => Promise<BundledSrdManifestSummary>) | undefined

export function registerBundledManifestReader(reader: () => Promise<BundledSrdManifestSummary>) {
  nativeReader = reader
}

export function getBundledManifestReader() {
  return nativeReader ?? window.electronAPI?.getBundledManifest
}

export async function resolveDefaultBundledSource(): Promise<BundledDataSourceConfig | null> {
  const getBundledManifest = getBundledManifestReader()
  if (!getBundledManifest) return null

  try {
    const manifest = await getBundledManifest()
    return {
      type: 'bundled',
      path: 'srd/core',
      packId: manifest.packId,
      packVersion: manifest.packVersion,
      isValid: true,
    }
  } catch {
    return null
  }
}
