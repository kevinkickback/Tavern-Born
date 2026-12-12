// Executed as static code in an isolated world at the compiled renderer's file URL.
;(async (maxBytes) => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('keyval-store')
    request.onupgradeneeded = () => request.transaction.abort()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })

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

  try {
    const { library, revision, libraryKey, revisionKey } = await new Promise((resolve, reject) => {
      const transaction = db.transaction('keyval', 'readonly')
      const store = transaction.objectStore('keyval')
      const library = store.get('character-storage')
      const revision = store.get('character-storage-revision')
      const libraryKey = store.getKey('character-storage')
      const revisionKey = store.getKey('character-storage-revision')
      transaction.oncomplete = () =>
        resolve({
          library: library.result,
          revision: revision.result,
          libraryKey: libraryKey.result,
          revisionKey: revisionKey.result,
        })
      transaction.onabort = () => reject(transaction.error)
    })
    if (libraryKey === undefined && revisionKey === undefined) {
      return {
        revision: null,
        records: '{"characters":[],"unsupportedCharacters":[]}',
        libraryPresent: false,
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
    const budget = { remaining: maxBytes - 128 }
    const live = serializeRows(characters, false, budget)
    const recovery = serializeRows(originals, true, budget)
    return {
      revision: revision ?? null,
      records: `{"characters":${live},"unsupportedCharacters":${recovery}}`,
      libraryPresent: true,
    }
  } finally {
    db.close()
  }
})(0 /* snapshot byte limit */)
