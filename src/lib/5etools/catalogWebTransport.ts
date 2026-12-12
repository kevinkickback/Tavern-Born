import { registerCatalogTransport } from './catalogClient'
import type { CatalogRequestMessage, CatalogWorkerMessage } from './catalogProtocol'

export function installWebCatalogWorker() {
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
    worker.addEventListener('error', () => stop(worker))
    worker.addEventListener('messageerror', () => stop(worker))
    worker.addEventListener('message', ({ data: message }: MessageEvent<CatalogWorkerMessage>) => {
      if (active?.worker !== worker || !('id' in message) || !jobs.has(message.id)) return
      if (message.kind === 'read' && message.request.kind !== 'remote') {
        post(worker, {
          kind: 'read-result',
          id: message.id,
          readId: message.readId,
          reply: { error: 'Native catalog resources are unavailable in this Tauri preview.' },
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
