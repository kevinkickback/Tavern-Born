import type { CatalogRequestMessage } from '@/lib/5etools/catalogProtocol'
import { createCatalogWorkerRunner } from '@/lib/5etools/catalogWorkerRunner'

const port = process.parentPort
if (!port) throw new Error('Catalog worker requires a parent process')

const receive = createCatalogWorkerRunner((message) => port.postMessage(message))
port.on('message', ({ data }: { data: CatalogRequestMessage }) => receive(data))
