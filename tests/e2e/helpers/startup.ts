import { expect, type Page } from '@playwright/test'
import { computeGameDataFingerprint, GAME_DATA_CACHE_SCHEMA_VERSION } from '@/lib/storage/dataCache'
import type { DataSourceConfig, GameData } from '@/types/5etools'

export const MINIMAL_GAME_DATA: GameData = {
  races: [],
  classes: [],
  backgrounds: [],
  spells: [],
  feats: [],
  items: [],
  itemsBase: [],
  itemProperties: [],
  itemTypes: [],
  classFeatures: [],
  actions: [],
  conditions: [],
  deities: [],
  skills: [],
  senses: [],
  languages: [],
  optionalfeatures: [],
  variantrules: [],
  trapHazards: [],
  rewards: [],
  cultsBoons: [],
  organizations: [],
  sources: [],
}

interface AppStateSeed {
  sourcePath: string
  currentCache?: boolean
  dataSourceConfig?: DataSourceConfig
  gameData?: GameData
  characters?: unknown[]
  activeCharacterId?: string | null
}

/**
 * Seeds the persisted browser state used by the real app, without mocking its stores.
 * Call this only after the page has visited the app origin, then reload before asserting UI.
 */
export async function seedAppState(
  page: Page,
  {
    sourcePath,
    currentCache = false,
    dataSourceConfig,
    gameData = MINIMAL_GAME_DATA,
    characters,
    activeCharacterId = null,
  }: AppStateSeed,
) {
  // Let the app finish hydrating its persisted stores before replacing them.
  // Otherwise the first render can write its older in-memory state over this seed.
  await expect(page.getByTestId('app-loading-overlay')).toBeHidden({ timeout: 10_000 })

  const now = new Date().toISOString()
  const generation = currentCache ? crypto.randomUUID() : undefined
  // Persist source data, not runtime Maps serialized as plain objects by page.evaluate.
  // The app rebuilds lookup indexes when it restores the seed.
  const { lookups: _runtimeLookups, ...cacheData } = gameData
  const resolvedConfig: DataSourceConfig = dataSourceConfig ?? {
    type: 'remote',
    path: sourcePath,
    isValid: true,
  }
  const bundledManifest =
    resolvedConfig.type === 'bundled'
      ? null
      : await page.evaluate(async () => {
          try {
            return await window.electronAPI?.getBundledManifest()
          } catch {
            return null
          }
        })
  const sourceSnapshot =
    resolvedConfig.type === 'bundled'
      ? {
          type: resolvedConfig.type,
          path: resolvedConfig.path,
          packId: resolvedConfig.packId,
          packVersion: resolvedConfig.packVersion,
        }
      : {
          type: resolvedConfig.type,
          path: resolvedConfig.path,
          ...(resolvedConfig.availableResources
            ? { resources: [...new Set(resolvedConfig.availableResources)].sort() }
            : {}),
          ...(bundledManifest
            ? {
                layers: [
                  {
                    role: 'base',
                    type: 'bundled',
                    path: 'srd/core',
                    packId: bundledManifest.packId,
                    packVersion: bundledManifest.packVersion,
                  },
                  {
                    role: 'additional',
                    type: resolvedConfig.type,
                    path: resolvedConfig.path,
                    ...(resolvedConfig.availableResources
                      ? {
                          resources: [...new Set(resolvedConfig.availableResources)].sort(),
                        }
                      : {}),
                  },
                ],
              }
            : {}),
        }

  await page.evaluate(
    async ({ cacheSeed, configSeed, characterSeed }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('keyval-store')
        request.onerror = () => reject(request.error)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains('keyval')) {
            db.createObjectStore('keyval')
          }
        }
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('keyval', 'readwrite')
          const store = tx.objectStore('keyval')
          store.put(cacheSeed, 'tb:game-data-cache')
          if ('generation' in cacheSeed && cacheSeed.generation)
            store.put(cacheSeed.generation, 'tb:game-data-cache-generation')
          store.put(configSeed, 'game-data-storage')
          if (characterSeed) store.put(characterSeed, 'character-storage')
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      })
    },
    {
      cacheSeed: {
        data: cacheData,
        ...(currentCache && {
          generation,
          contentFingerprint: computeGameDataFingerprint(gameData),
        }),
        cacheSchemaVersion: GAME_DATA_CACHE_SCHEMA_VERSION,
        cachedAt: now,
        sourceSnapshot,
      },
      configSeed: {
        state: {
          dataSourceConfig: { ...resolvedConfig, lastLoaded: now },
        },
        version: 0,
      },
      characterSeed: characters
        ? {
            state: { characters, activeCharacterId },
            version: 0,
          }
        : null,
    },
  )
}

/**
 * Resolves the startup data-source modal by seeding a minimal config/cache and reloading.
 */
export async function ensureStartupPromptResolved(
  page: Page,
  sourcePath = 'e2e-startup-seeded',
  gameData: GameData = MINIMAL_GAME_DATA,
) {
  const hasPersistedCache = await page.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open('keyval-store')
        request.onerror = () => reject(request.error)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains('keyval')) {
            db.createObjectStore('keyval')
          }
        }
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('keyval', 'readonly')
          const read = tx.objectStore('keyval').get('tb:game-data-cache')
          read.onerror = () => reject(read.error)
          read.onsuccess = () => {
            resolve(Boolean(read.result))
            db.close()
          }
        }
      }),
  )

  const startupHeading = page
    .getByRole('heading', {
      name: /Welcome to Tavern Born|Choose Game Data/i,
    })
    .first()

  const startupVisible = hasPersistedCache
    ? false
    : await startupHeading
        .waitFor({ state: 'visible', timeout: 10_000 })
        .then(() => true)
        .catch(() => false)

  if (startupVisible) {
    await seedAppState(page, { sourcePath, gameData })
    await page.reload()
  }

  await startupHeading.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {
    // Some runs may not render the modal in the first place.
  })
}

export async function openCharacterFromHome(page: Page, name: string) {
  const cardTitle = page.getByRole('heading', { level: 3, name, exact: true })
  await expect(cardTitle).toBeVisible()
  await cardTitle.click()

  const activeName = page.getByRole('banner').getByText(name, { exact: true })
  const missingRules = page.getByRole('dialog', {
    name: 'Additional content unavailable',
    exact: true,
  })
  await expect(activeName.or(missingRules).first()).toBeVisible()
  // Browser fixtures can intentionally omit rules outside the workflow being tested.
  if (await missingRules.isVisible()) {
    await expect(missingRules).toContainText(name)
    await missingRules.getByRole('button', { name: 'Open with limited access' }).click()
  }
  await expect(activeName).toBeVisible()
}

export async function selectCharacterFromHome(page: Page, name: string) {
  await openCharacterFromHome(page, name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await expect(page.getByRole('complementary', { name: 'Editor navigation' })).toBeVisible()
}

export function readPersistedCharacters(page: Page): Promise<unknown[]> {
  return page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const request = indexedDB.open('keyval-store')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('keyval', 'readonly')
          const read = tx.objectStore('keyval').get('character-storage')
          read.onerror = () => reject(read.error)
          read.onsuccess = () => {
            const payload = read.result as { state?: { characters?: unknown[] } } | undefined
            resolve(payload?.state?.characters ?? [])
            db.close()
          }
        }
      }),
  )
}

/** Fail exactly the next character write, then restore the real IndexedDB operation for retry. */
export async function failNextCharacterWrite(page: Page) {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'character-storage') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Injected write failure', 'QuotaExceededError')
      }
      return put.call(this, value, key)
    }
  })
}
