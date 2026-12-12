import type { CatalogRequestMessage } from './catalogProtocol'
import { createCatalogWorkerRunner } from './catalogWorkerRunner'

const receive = createCatalogWorkerRunner((message) => self.postMessage(message))
self.addEventListener('message', ({ data }: MessageEvent<CatalogRequestMessage>) => receive(data))
