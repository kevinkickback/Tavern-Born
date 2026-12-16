import { z } from 'zod'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseRemoteDataSourceUrl } from '@/lib/5etools/urlUtils'
import { inflateCatalogHandoff } from '@/lib/character/catalogHandoffEncoding'
import {
  GAME_DATA_CACHE_GENERATION_KEY,
  GAME_DATA_CACHE_KEY,
  GAME_DATA_REFRESH_CHECK_KEY,
  GAME_DATA_SETTINGS_KEY,
  LEGACY_LOCAL_CATALOG_PATH_KEY,
} from '@/lib/storage/catalogStorageKeys'
import {
  computeGameDataFingerprint,
  GAME_DATA_CACHE_SCHEMA_VERSION,
  GAME_DATA_STORE_VERSION,
  isCacheForSource,
} from '@/lib/storage/dataCache'
import type { DataSourceConfig, GameData } from '@/types/5etools'

const date = z.iso.datetime({ offset: true })
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/)
const sourceFields = {
  isValid: z.boolean(),
  lastLoaded: date.optional(),
}
const remoteUrl = z.string().refine((value) => parseRemoteDataSourceUrl(value).kind !== 'invalid')
const remoteSource = z.strictObject({
  ...sourceFields,
  type: z.literal('remote'),
  path: remoteUrl,
  availableResources: z.array(z.string()).optional(),
  catalogInventoryVersion: z.number().int().nonnegative().optional(),
  acceptedRevision: z.string().optional(),
  verifiedRevision: z.string().optional(),
  resourceProof: z
    .strictObject({
      kind: z.literal('remote'),
      entries: z.array(z.tuple([z.string(), z.string().nullable()])),
    })
    .optional(),
})
const bundledSource = z.strictObject({
  ...sourceFields,
  type: z.literal('bundled'),
  path: z.string().min(1),
  packId: z.string().min(1),
  packVersion: z.string().min(1),
})
const settings = z.strictObject({
  version: z.literal(GAME_DATA_STORE_VERSION),
  state: z.strictObject({
    dataSourceConfig: z.discriminatedUnion('type', [bundledSource, remoteSource]).nullable(),
    lastUpdateCheckAt: date.nullish(),
    lastContentFingerprint: fingerprint.nullish(),
    lastDataChangedAt: date.nullish(),
  }),
})

const sourceIdentity = z.strictObject({
  type: z.enum(['bundled', 'remote']),
  path: z.string(),
  packId: z.string().optional(),
  packVersion: z.string().optional(),
  resources: z.array(z.string()).optional(),
})
const catalogArrays = z.array(z.unknown())
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Keep the original object property order for the released cache fingerprint.
const records = z.array(z.custom<Record<string, unknown>>(isRecord))
const sourceBooks = z.array(
  z.custom<Record<string, unknown>>(
    (value) =>
      isRecord(value) &&
      typeof value.abbreviation === 'string' &&
      typeof value.name === 'string' &&
      typeof value.group === 'string',
  ),
)
const projectedData = z.looseObject({
  lookups: z.never().optional(),
  psionics: records.optional(),
  creatures: records.optional(),
  races: records,
  classes: records,
  backgrounds: records,
  organizations: records,
  spells: records,
  feats: records,
  items: records,
  itemsBase: records,
  itemProperties: records,
  itemTypes: records,
  classFeatures: records,
  actions: catalogArrays,
  conditions: catalogArrays,
  deities: catalogArrays,
  skills: catalogArrays,
  senses: catalogArrays,
  languages: records,
  optionalfeatures: catalogArrays,
  variantrules: catalogArrays,
  trapHazards: catalogArrays,
  rewards: catalogArrays,
  cultsBoons: catalogArrays,
  sources: sourceBooks,
})
const cache = z.strictObject({
  cacheSchemaVersion: z.literal(GAME_DATA_CACHE_SCHEMA_VERSION),
  generation: z.uuid(),
  cachedAt: date,
  contentFingerprint: fingerprint,
  lastDataChangedAt: date.optional(),
  sourceSnapshot: sourceIdentity.extend({
    layers: z
      .array(
        sourceIdentity.extend({
          role: z.enum(['base', 'additional']),
          contentFingerprint: fingerprint.optional(),
          entityCount: z.number().int().nonnegative().optional(),
        }),
      )
      .optional(),
  }),
  data: projectedData,
  externalKeys: z.array(z.string()).optional(),
})
const refresh = z.strictObject({
  source: z.strictObject({ type: z.literal('remote'), path: remoteUrl }),
  lastAttemptAt: z.number(),
  lastSuccessAt: z.number().nullable(),
  consecutiveFailures: z.number().int().nonnegative(),
  needsReview: z.boolean().optional(),
})

const catalogEnvelope = z.strictObject({
  [GAME_DATA_SETTINGS_KEY]: settings,
  [GAME_DATA_CACHE_KEY]: z.unknown().optional(),
  [GAME_DATA_CACHE_GENERATION_KEY]: z.unknown().optional(),
  [GAME_DATA_REFRESH_CHECK_KEY]: refresh.optional(),
})
const persistedCatalog = catalogEnvelope.extend({
  [GAME_DATA_CACHE_KEY]: cache.optional(),
  [GAME_DATA_CACHE_GENERATION_KEY]: z.uuid().optional(),
})
const incompatibleCache = z.object({
  cacheSchemaVersion: z
    .number()
    .int()
    .positive()
    .refine((version) => {
      return version !== GAME_DATA_CACHE_SCHEMA_VERSION
    }),
})
const localPath = z.strictObject({ [LEGACY_LOCAL_CATALOG_PATH_KEY]: z.string().min(1) })
const catalogRecord = z.union([localPath, catalogEnvelope])

export type CatalogHandoff = Partial<z.infer<typeof persistedCatalog> & z.infer<typeof localPath>>
export type CatalogAdmissionStep =
  | 'stage-catalog-stream-unavailable'
  | 'stage-catalog-inflate'
  | 'stage-catalog-json'
  | 'stage-catalog-shape'
  | 'stage-catalog-settings'
  | 'stage-catalog-source'
  | 'stage-catalog-fingerprint'
  | 'stage-catalog-lookups'

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function matchesReleasedCatalogOrder(data: GameData, expected: string): boolean {
  const fields = Object.keys(data)
  if (
    fields.some((field) => !/^[A-Za-z][A-Za-z0-9]*$/.test(field)) ||
    new Set(fields.map((field) => field.toLowerCase())).size !== fields.length
  ) {
    return false
  }
  // Released Electron builds sort field names using their default collation.
  // For these ASCII fields, the observed English and POSIX orders have
  // deterministic equivalents even when the destination's Intl differs.
  return (
    computeGameDataFingerprint(data, compareAscii) === expected ||
    computeGameDataFingerprint(data, (a, b) => compareAscii(a.toLowerCase(), b.toLowerCase())) ===
      expected
  )
}

function checkCatalogIdentity(
  values: z.infer<typeof persistedCatalog>,
  reportStep?: (step: CatalogAdmissionStep) => void,
) {
  reportStep?.('stage-catalog-settings')
  const configured = values[GAME_DATA_SETTINGS_KEY].state
  const config: DataSourceConfig | null = configured.dataSourceConfig
  const entry = values[GAME_DATA_CACHE_KEY]
  const stamp = values[GAME_DATA_CACHE_GENERATION_KEY]
  const check = values[GAME_DATA_REFRESH_CHECK_KEY]
  if (
    (check && (config?.type !== 'remote' || config.path !== check.source.path)) ||
    entry?.generation !== stamp
  ) {
    throw new Error('The saved catalog generation or refresh check does not match its settings.')
  }
  if (!entry) return
  if (!config?.isValid || entry.contentFingerprint !== configured.lastContentFingerprint) {
    throw new Error('The saved catalog does not match its accepted settings.')
  }

  const base = entry.sourceSnapshot.layers?.[0]
  const identity =
    base?.type === 'bundled' && base.packId && base.packVersion && config.type === 'remote'
      ? {
          base: {
            type: 'bundled' as const,
            path: base.path,
            packId: base.packId,
            packVersion: base.packVersion,
            isValid: true,
          },
          additional: config,
        }
      : base && config.type === 'bundled'
        ? { base: config }
        : config
  // Catalog admission checks the persisted shape, then exercises the same lookup builder as startup.
  const data = entry.data as unknown as GameData
  reportStep?.('stage-catalog-source')
  if (!isCacheForSource(entry, identity)) {
    throw new Error('The saved catalog source could not be verified.')
  }
  reportStep?.('stage-catalog-fingerprint')
  const fingerprint = computeGameDataFingerprint(data)
  if (
    fingerprint !== entry.contentFingerprint &&
    !matchesReleasedCatalogOrder(data, entry.contentFingerprint)
  ) {
    throw new Error('The saved catalog content fingerprint could not be verified.')
  }
  reportStep?.('stage-catalog-lookups')
  try {
    buildGameDataLookups(data)
  } catch {
    throw new Error('The saved catalog could not be searched or opened.')
  }
  // Startup and refresh compare both values using the destination engine.
  entry.contentFingerprint = fingerprint
  configured.lastContentFingerprint = fingerprint
}

export async function readCatalogHandoff(
  encoded: string,
  reportStep?: (step: CatalogAdmissionStep) => void,
): Promise<CatalogHandoff> {
  if (typeof DecompressionStream !== 'function') {
    reportStep?.('stage-catalog-stream-unavailable')
    throw new Error('This webview cannot decompress the catalog backup.')
  }
  reportStep?.('stage-catalog-inflate')
  const text = await inflateCatalogHandoff(encoded)
  reportStep?.('stage-catalog-json')
  const decoded: unknown = JSON.parse(text, (_key, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('The catalog backup contains an invalid number.')
    }
    return value
  })
  reportStep?.('stage-catalog-shape')
  const record = catalogRecord.parse(decoded)
  if (!(GAME_DATA_SETTINGS_KEY in record)) return record
  const {
    [GAME_DATA_CACHE_KEY]: body,
    [GAME_DATA_CACHE_GENERATION_KEY]: stamp,
    ...retained
  } = record
  // Leave incompatible cache bytes in the retained backup. Its source preferences
  // can still reopen against Included SRD until the external catalog is refreshed.
  const admitted = persistedCatalog.parse(
    incompatibleCache.safeParse(body).success
      ? retained
      : { ...retained, [GAME_DATA_CACHE_KEY]: body, [GAME_DATA_CACHE_GENERATION_KEY]: stamp },
  )
  checkCatalogIdentity(admitted, reportStep)
  return admitted
}
