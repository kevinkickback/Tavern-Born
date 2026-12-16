export interface BundledSrdManifestSummary {
  schemaVersion: number
  packId: string
  packVersion: string
  distributionStatus: string
  documents: Array<{
    version: string
    landingPage: string
    downloadUrl: string
    attribution: string
  }>
  license: {
    name: string
    identifier: string
    url: string
  }
  transformationNotice: string
}

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Bundled SRD manifest has invalid ${label}`)
  }
  return value
}

function requireHttpsUrl(value: unknown, label: string): string {
  const url = requireNonEmptyString(value, label)
  try {
    if (new URL(url).protocol !== 'https:') throw new Error('not HTTPS')
  } catch {
    throw new Error(`Bundled SRD manifest has invalid ${label}`)
  }
  return url
}

export function parseBundledSrdManifest(value: unknown): BundledSrdManifestSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Bundled SRD manifest must be a JSON object')
  }
  const manifest = value as Record<string, unknown>
  if (
    manifest.schemaVersion !== 1 ||
    typeof manifest.packId !== 'string' ||
    manifest.packId.length === 0 ||
    typeof manifest.packVersion !== 'string' ||
    manifest.packVersion.length === 0 ||
    typeof manifest.distributionStatus !== 'string' ||
    manifest.distributionStatus.length === 0
  ) {
    throw new Error('Bundled SRD manifest has incomplete pack identity')
  }
  if (!Array.isArray(manifest.documents) || manifest.documents.length === 0) {
    throw new Error('Bundled SRD manifest has incomplete provenance metadata')
  }
  const documents = manifest.documents.map((document, index) => {
    if (!document || typeof document !== 'object' || Array.isArray(document)) {
      throw new Error(`Bundled SRD manifest has invalid documents[${index}]`)
    }
    const record = document as Record<string, unknown>
    return {
      version: requireNonEmptyString(record.version, `documents[${index}].version`),
      landingPage: requireHttpsUrl(record.landingPage, `documents[${index}].landingPage`),
      downloadUrl: requireHttpsUrl(record.downloadUrl, `documents[${index}].downloadUrl`),
      attribution: requireNonEmptyString(record.attribution, `documents[${index}].attribution`),
    }
  })
  if (
    !manifest.license ||
    typeof manifest.license !== 'object' ||
    Array.isArray(manifest.license)
  ) {
    throw new Error('Bundled SRD manifest has incomplete license metadata')
  }
  const license = manifest.license as Record<string, unknown>
  return {
    schemaVersion: manifest.schemaVersion,
    packId: manifest.packId,
    packVersion: manifest.packVersion,
    distributionStatus: manifest.distributionStatus,
    documents,
    license: {
      name: requireNonEmptyString(license.name, 'license.name'),
      identifier: requireNonEmptyString(license.identifier, 'license.identifier'),
      url: requireHttpsUrl(license.url, 'license.url'),
    },
    transformationNotice: requireNonEmptyString(
      manifest.transformationNotice,
      'transformationNotice',
    ),
  }
}
