import { registerCatalogTransport } from './catalogClient'
import type { CatalogReply, CatalogRequestMessage, CatalogWorkerMessage } from './catalogProtocol'

export function installWebCatalogWorker(readBundledJson: (path: string) => Promise<ArrayBuffer>) {
  const subscribers = new Set<(message: CatalogWorkerMessage) => void>()
  let active: { worker: Worker; jobs: Set<string> } | undefined

  function send(message: CatalogWorkerMessage) {
    for (const receive of subscribers) receive(message)
  }

  function stop(worker: Worker) {
    if (active?.worker !== worker) return
    active = undefined
    worker.terminate()
    send({ kind: 'closed' })
  }

  function start() {
    const worker = new Worker(new URL('./catalogWebWorker.ts', import.meta.url), { type: 'module' })
    const jobs = new Set<string>()
    const bundledReads = new Set<number>()
    worker.addEventListener('error', () => stop(worker))
    worker.addEventListener('messageerror', () => stop(worker))
    worker.addEventListener('message', ({ data: message }: MessageEvent<CatalogWorkerMessage>) => {
      if (active?.worker !== worker || !('id' in message) || !jobs.has(message.id)) return
      if (message.kind === 'cancel-read' && bundledReads.delete(message.readId)) return
      if (message.kind === 'read' && message.request.kind === 'bundled') {
        const { id, readId, request } = message
        bundledReads.add(readId)
        const reply = (value: CatalogReply) => {
          if (bundledReads.delete(readId) && active?.worker === worker && jobs.has(id))
            post(worker, { kind: 'read-result', id, readId, reply: value })
        }
        void readBundledJson(request.path).then(
          (bytes) => reply({ bytes }),
          (error: unknown) =>
            reply({ error: error instanceof Error ? error.message : String(error) }),
        )
      } else if (message.kind === 'read' && message.request.kind === 'local') {
        post(worker, {
          kind: 'read-result',
          id: message.id,
          readId: message.readId,
          reply: { error: 'Catalog folders are unavailable in this Tauri preview.' },
        })
      } else {
        send(message)
      }
    })
    return { worker, jobs }
  }

  function post(worker: Worker, message: CatalogRequestMessage) {
    const transfer =
      message.kind === 'read-result' && 'bytes' in message.reply ? [message.reply.bytes] : []
    try {
      worker.postMessage(message, transfer)
    } catch {
      stop(worker)
    }
  }

  registerCatalogTransport({
    onCatalogMessage(receive) {
      subscribers.add(receive)
      return () => subscribers.delete(receive)
    },
    sendCatalogMessage(message) {
      if (message.kind === 'run') {
        active ??= start()
        if (active.jobs.has(message.id) || active.jobs.size >= 8)
          throw new Error('Too many active catalog requests.')
        active.jobs.add(message.id)
      } else if (!active?.jobs.has(message.id)) return
      if (message.kind === 'drop') active.jobs.delete(message.id)
      post(active.worker, message)
    },
  })
}
