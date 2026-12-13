// Executed as static code in an isolated world at the compiled renderer's file URL.
;(async ({
  READ_INDEXED_DB,
  MAX_PACKAGED_LIBRARY_BYTES,
  MAX_PACKAGED_PROFILE_BYTES,
  PLAYER_STATE_KEYS,
  LOCAL_STORAGE_HANDOFF_KEYS,
  PENDING_LOCAL_PREFERENCES_KEY,
  LEGACY_CATALOG_STORAGE_KEYS,
  GAME_DATA_SETTINGS_KEY,
  GAME_DATA_CACHE_KEY,
  LEGACY_LOCAL_CATALOG_PATH_KEY,
  MAX_DECODED_CATALOG_BYTES,
  MAX_ENCODED_CATALOG_BYTES,
}) => {
  const db = READ_INDEXED_DB
    ? await new Promise((resolve, reject) => {
        const request = indexedDB.open('keyval-store')
        request.onupgradeneeded = () => request.transaction.abort()
        request.onerror = () => reject(request.error)
        request.onsuccess = () => resolve(request.result)
      })
    : null

  function assertDenseArray(array) {
    const keys = Object.keys(array)
    if (keys.length !== array.length || keys.some((key, index) => key !== String(index))) {
      throw new Error('The saved library contains an array that cannot be copied as JSON.')
    }
  }

  function serializeRows(rows, recovery, budget) {
    assertDenseArray(rows)
    const encoder = new TextEncoder()
    const seen = new WeakSet()
    const serialized = []
    for (const row of rows) {
      const text = JSON.stringify(row, function (key, value) {
        const original = this[key]
        if (original === null) return value
        if (original === undefined && !recovery && !Array.isArray(this)) return undefined
        if (typeof original === 'object') {
          const prototype = Object.getPrototypeOf(original)
          if (Array.isArray(original)) assertDenseArray(original)
          if (
            (!Array.isArray(original) && prototype !== Object.prototype && prototype !== null) ||
            (recovery && seen.has(original))
          ) {
            throw new Error('The saved library contains a value that cannot be copied as JSON.')
          }
          if (recovery) seen.add(original)
          return value
        }
        if (
          typeof original === 'string' ||
          typeof original === 'boolean' ||
          (typeof original === 'number' &&
            Number.isFinite(original) &&
            (!recovery || !Object.is(original, -0)))
        ) {
          return value
        }
        throw new Error('The saved library contains a value that cannot be copied as JSON.')
      })
      if (typeof text !== 'string') throw new Error('A saved record could not be copied.')
      budget.remaining -= encoder.encode(text).byteLength + 1
      if (budget.remaining < 0) throw new Error('The saved library exceeds the preview size limit.')
      serialized.push(text)
    }
    return `[${serialized.join(',')}]`
  }

  async function encodeCatalog(rows) {
    if (!rows.length) return null
    if (rows.some(([, value]) => value === undefined)) {
      throw new Error('The saved catalog contains an unreadable record.')
    }
    const tuple = Object.fromEntries(rows)
    const config = tuple[GAME_DATA_SETTINGS_KEY]?.state?.dataSourceConfig
    const cache = tuple[GAME_DATA_CACHE_KEY]
    let projected = tuple
    // Electron paths do not authorize Tauri filesystem access.
    if (config?.type === 'local') {
      projected = { [LEGACY_LOCAL_CATALOG_PATH_KEY]: config.path }
    } else if (cache?.data) {
      // Lookups are derived and include Maps that do not have a JSON representation.
      const { lookups: _lookups, ...data } = cache.data
      projected = { ...tuple, [GAME_DATA_CACHE_KEY]: { ...cache, data } }
    }
    const budget = { remaining: MAX_DECODED_CATALOG_BYTES }
    const json = serializeRows([projected], false, budget).slice(1, -1)
    const bytes = new Uint8Array(
      await new Response(
        new Blob([json]).stream().pipeThrough(new CompressionStream('gzip')),
      ).arrayBuffer(),
    )
    if (Math.ceil(bytes.length / 3) * 4 > MAX_ENCODED_CATALOG_BYTES) {
      throw new Error('The saved catalog exceeds the compressed transfer size limit.')
    }
    const chunks = []
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)))
    }
    return btoa(chunks.join(''))
  }

  try {
    const { library, revision, libraryKey, revisionKey, storedState, catalogRows } = db
      ? await new Promise((resolve, reject) => {
          const transaction = db.transaction('keyval', 'readonly')
          const store = transaction.objectStore('keyval')
          const library = store.get('character-storage')
          const revision = store.get('character-storage-revision')
          const libraryKey = store.getKey('character-storage')
          const revisionKey = store.getKey('character-storage-revision')
          const readRows = (keys) =>
            keys.map((key) => ({
              key,
              marker: store.getKey(key),
              value: store.get(key),
            }))
          const observed = (rows) =>
            rows
              .filter(({ marker }) => marker.result !== undefined)
              .map(({ key, value }) => [key, value.result])
          const playerState = readRows(PLAYER_STATE_KEYS)
          const catalog = readRows(LEGACY_CATALOG_STORAGE_KEYS)
          transaction.oncomplete = () =>
            resolve({
              library: library.result,
              revision: revision.result,
              libraryKey: libraryKey.result,
              revisionKey: revisionKey.result,
              storedState: observed(playerState),
              catalogRows: observed(catalog),
            })
          transaction.onabort = () => reject(transaction.error)
        })
      : { storedState: [], catalogRows: [] }
    const localPreferences = Object.fromEntries(
      LOCAL_STORAGE_HANDOFF_KEYS.flatMap((key) => {
        const value = localStorage.getItem(key)
        return value === null ? [] : [[key, value]]
      }),
    )
    if (Object.keys(localPreferences).length) {
      storedState.push([PENDING_LOCAL_PREFERENCES_KEY, localPreferences])
    }
    const profileBudget = { remaining: MAX_PACKAGED_PROFILE_BYTES - 256 }
    const stateEntries = storedState.map(
      ([key, value]) =>
        `${JSON.stringify(key)}:${serializeRows([value], true, profileBudget).slice(1, -1)}`,
    )
    const playerState = stateEntries.length ? `{${stateEntries.join(',')}}` : null
    const catalog = await encodeCatalog(catalogRows)
    if (libraryKey === undefined && revisionKey === undefined) {
      return {
        revision: null,
        records: '{"characters":[],"unsupportedCharacters":[]}',
        libraryPresent: false,
        playerState,
        catalog,
      }
    }
    const characters = library?.state?.characters
    const unsupported = library?.state?.unsupportedCharacters
    const originals = unsupported === undefined ? [] : unsupported
    if (
      (library?.version !== undefined && library.version !== 0) ||
      !Array.isArray(characters) ||
      !Array.isArray(originals) ||
      (revisionKey !== undefined && (typeof revision !== 'string' || revision.length > 128))
    ) {
      throw new Error('There is no supported saved library to copy.')
    }
    const budget = {
      remaining: Math.min(MAX_PACKAGED_LIBRARY_BYTES - 128, profileBudget.remaining),
    }
    const live = serializeRows(characters, false, budget)
    const recovery = serializeRows(originals, true, budget)
    return {
      revision: revision ?? null,
      records: `{"characters":${live},"unsupportedCharacters":${recovery}}`,
      libraryPresent: true,
      playerState,
      catalog,
    }
  } finally {
    db?.close()
  }
})({} /* snapshot limits */)
