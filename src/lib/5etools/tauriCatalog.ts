import { invoke } from '@tauri-apps/api/core'
import { parseBundledSrdManifest } from './bundledManifest'
import { registerBundledManifestReader } from './bundledSource'
import { installWebCatalogWorker } from './catalogWebTransport'
import {
  type LocalFolderSelection,
  registerLocalCatalogAccess,
  registerPlaytestFolderReader,
} from './localCatalogAccess'

async function call<T>(command: string, args?: Record<string, unknown>) {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error))
  }
}

export function installTauriCatalog() {
  registerBundledManifestReader(async () => {
    const bytes = await invoke('included_srd_manifest')
    if (!(bytes instanceof ArrayBuffer)) throw new Error('Invalid Included SRD manifest response.')
    return parseBundledSrdManifest(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    )
  })
  registerLocalCatalogAccess({
    pick: () => call<LocalFolderSelection | null>('pick_local_catalog'),
    discard: (grant) => {
      void call('discard_local_catalog', { grant }).catch(() => {})
    },
    approve: (root, grant, rootId) => call<void>('approve_local_catalog', { root, grant, rootId }),
  })
  registerPlaytestFolderReader(async ({ path: root, grant, rootId }, read) => {
    const job = crypto.randomUUID()
    await call('begin_local_catalog', { job, root, grant, rootId })
    try {
      const decoder = new TextDecoder('utf-8', { fatal: true })
      const observed = new Map<string, string>()
      const snapshot = await read(async (path, limit) => {
        const response = await call('read_local_catalog', { job, path, probe: false })
        if (!(response instanceof ArrayBuffer) || response.byteLength < 64)
          throw new Error('Invalid playtest resource response.')
        if (response.byteLength - 64 > limit) throw new Error('This playtest file is too large.')
        observed.set(path, decoder.decode(new Uint8Array(response, 0, 64)))
        return decoder.decode(new Uint8Array(response, 64))
      })
      for (const [path, hash] of observed) {
        const proof = await call('read_local_catalog', { job, path, probe: true })
        if (
          !(proof instanceof ArrayBuffer) ||
          proof.byteLength !== 64 ||
          decoder.decode(proof) !== hash
        )
          throw new Error('The playtest folder changed during the check. Choose it again.')
      }
      await call('verify_local_catalog', { job })
      return snapshot
    } finally {
      await call('end_local_catalog', { job }).catch(() => {})
    }
  })
  installWebCatalogWorker({
    readBundled: async (path) => {
      const bytes = await invoke('read_included_srd', { path })
      if (!(bytes instanceof ArrayBuffer))
        throw new Error('Invalid Included SRD resource response.')
      return bytes
    },
    begin: (job, root, grant, rootId) =>
      call<void>('begin_local_catalog', { job, root, grant, rootId }),
    verify: (job) => call<void>('verify_local_catalog', { job }),
    end: (job) => {
      void call('end_local_catalog', { job }).catch(() => {})
    },
    readLocal: async (job, path, probe) => {
      const bytes = await call('read_local_catalog', { job, path, probe })
      if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 64)
        throw new Error('Invalid local catalog resource response.')
      const hash = new TextDecoder().decode(new Uint8Array(bytes, 0, 64))
      if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid local catalog resource hash.')
      return probe ? { stamp: hash } : { bytes, offset: 64, stamp: `${hash}#${hash}` }
    },
  })
}
