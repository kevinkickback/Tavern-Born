import { invoke } from '@tauri-apps/api/core'
import { parseBundledSrdManifest } from './bundledManifest'
import { registerBundledManifestReader } from './bundledSource'
import { installWebCatalogWorker } from './catalogWebTransport'

export function installTauriCatalog() {
  registerBundledManifestReader(async () => {
    const bytes = await invoke('included_srd_manifest')
    if (!(bytes instanceof ArrayBuffer)) throw new Error('Invalid Included SRD manifest response.')
    return parseBundledSrdManifest(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    )
  })
  installWebCatalogWorker(async (path) => {
    const bytes = await invoke('read_included_srd', { path })
    if (!(bytes instanceof ArrayBuffer)) throw new Error('Invalid Included SRD resource response.')
    return bytes
  })
}
