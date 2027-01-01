import { registerCatalogTransport } from './catalogClient'
import type { CatalogReply, CatalogRequestMessage, CatalogWorkerMessage } from './catalogProtocol'

interface NativeCatalog {
  readBundled(path: string): Promise<ArrayBuffer>
  begin(id: string, root: string, grant?: string, rootId?: string): Promise<void>
  verify(id: string): Promise<void>
  end(id: string): void
  readLocal(id: string, path: string, probe: boolean): Promise<CatalogReply>
}

interface LocalJob {
  id: string
  root: string
}

interface WorkerJob {
  retainedProjection?: boolean
  local?: LocalJob
  parent?: { id: string; job: WorkerJob }
  reads: Set<number>
}

interface ActiveWorker {
  worker: Worker
  jobs: Map<string, WorkerJob>
}

function relativeReadPath(path: string, grantRoot: string) {
  const separator = grantRoot.includes('\\') ? '\\' : '/'
  const prefix = grantRoot.endsWith(separator) ? grantRoot : `${grantRoot}${separator}`
  if (!path.startsWith(prefix))
    throw new Error('The catalog request is outside its data directory.')
  return path.slice(prefix.length).replace(/\\/g, '/')
}

export function installWebCatalogWorker(native: NativeCatalog) {
  const subscribers = new Set<(message: CatalogWorkerMessage) => void>()
  let active: ActiveWorker | undefined

  function send(message: CatalogWorkerMessage) {
    for (const receive of subscribers) receive(message)
  }

  function stop(worker: Worker) {
    if (active?.worker !== worker) return
    for (const [id, job] of active.jobs) {
      if (job.local?.id === id) native.end(id)
    }
    active = undefined
    worker.terminate()
    send({ kind: 'closed' })
  }

  function current(instance: ActiveWorker, id: string, job: WorkerJob) {
    return active === instance && instance.jobs.get(id) === job
  }

  function localError(instance: ActiveWorker, id: string, job: WorkerJob, error: unknown) {
    if (current(instance, id, job))
      send({ kind: 'error', id, error: error instanceof Error ? error.message : String(error) })
  }

  function deliver(
    instance: ActiveWorker,
    message: Extract<CatalogWorkerMessage, { kind: 'result' }>,
    job: WorkerJob,
  ) {
    if (!current(instance, message.id, job)) return
    if (job.parent && !current(instance, job.parent.id, job.parent.job)) {
      localError(instance, message.id, job, 'This catalog preview expired. Check the source again.')
    } else {
      // A completed Homebrew projection owns its snapshot independently of its old parent.
      if (job.retainedProjection) job.parent = undefined
      send(message)
    }
  }

  async function readNative(
    message: Extract<CatalogWorkerMessage, { kind: 'read' }>,
    job: WorkerJob,
  ) {
    const { request } = message
    if (request.kind === 'bundled') return { bytes: await native.readBundled(request.path) }
    if (request.kind !== 'local' || job.local?.root !== request.root)
      throw new Error('The catalog request is outside its data directory.')
    const path = relativeReadPath(request.path, job.local.root)
    return native.readLocal(job.local.id, path, request.observation?.probe === true)
  }

  function receive(instance: ActiveWorker, message: CatalogWorkerMessage) {
    if (active !== instance || !('id' in message)) return
    const job = instance.jobs.get(message.id)
    if (!job) return
    if (message.kind === 'cancel-read' && job.reads.delete(message.readId)) return
    if (message.kind === 'read' && message.request.kind !== 'remote') {
      const { id, readId } = message
      job.reads.add(readId)
      const reply = (value: CatalogReply) => {
        if (job.reads.delete(readId) && current(instance, id, job))
          post(instance.worker, { kind: 'read-result', id, readId, reply: value })
      }
      void readNative(message, job).then(reply, (error: unknown) =>
        reply({ error: error instanceof Error ? error.message : String(error) }),
      )
    } else if (message.kind === 'result' && job.local) {
      void native.verify(job.local.id).then(
        () => deliver(instance, message, job),
        (error: unknown) => localError(instance, message.id, job, error),
      )
    } else if (message.kind === 'result') deliver(instance, message, job)
    else send(message)
  }

  function start() {
    const worker = new Worker(new URL('./catalogWebWorker.ts', import.meta.url), { type: 'module' })
    const instance: ActiveWorker = { worker, jobs: new Map() }
    worker.addEventListener('error', () => stop(worker))
    worker.addEventListener('messageerror', () => stop(worker))
    worker.addEventListener('message', ({ data }: MessageEvent<CatalogWorkerMessage>) =>
      receive(instance, data),
    )
    return instance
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

  function run(instance: ActiveWorker, message: Extract<CatalogRequestMessage, { kind: 'run' }>) {
    const { id, command } = message
    if (instance.jobs.has(id) || instance.jobs.size >= 8)
      throw new Error('Too many active catalog requests.')
    const job: WorkerJob = {
      reads: new Set(),
      retainedProjection: command.kind === 'homebrew-change',
    }
    let authorization: Promise<void> | undefined
    if (command.kind === 'prepare' && command.config.type === 'local') {
      job.local = { id, root: command.config.path }
      authorization = native.begin(
        id,
        job.local.root,
        command.folderGrant,
        command.config.localRootId,
      )
    } else if (
      command.kind === 'compare' ||
      command.kind === 'take' ||
      command.kind === 'homebrew-change' ||
      command.kind === 'homebrew-fingerprint'
    ) {
      const candidate = instance.jobs.get(command.workerId)
      if (!candidate) throw new Error('This catalog preview expired. Check the source again.')
      job.parent = { id: command.workerId, job: candidate }
      job.local = candidate.local
      if (job.local) authorization = native.verify(job.local.id)
    }
    instance.jobs.set(id, job)
    if (!authorization) {
      post(instance.worker, message)
      return
    }
    void authorization.then(
      () => {
        if (!current(instance, id, job)) {
          if (job.local?.id === id) native.end(id)
        } else if (job.parent && !current(instance, job.parent.id, job.parent.job)) {
          localError(instance, id, job, 'This catalog preview expired. Check the source again.')
        } else post(instance.worker, message)
      },
      (error: unknown) => localError(instance, id, job, error),
    )
  }

  registerCatalogTransport({
    onCatalogMessage(receive) {
      subscribers.add(receive)
      return () => subscribers.delete(receive)
    },
    sendCatalogMessage(message) {
      if (message.kind === 'run') {
        active ??= start()
        run(active, message)
      } else if (active) {
        const job = active.jobs.get(message.id)
        if (!job) return
        if (message.kind === 'drop') {
          active.jobs.delete(message.id)
          if (job.local?.id === message.id) native.end(message.id)
          for (const [id, dependent] of active.jobs) {
            if (dependent.parent?.job === job)
              localError(
                active,
                id,
                dependent,
                'This catalog preview expired. Check the source again.',
              )
          }
        }
        post(active.worker, message)
      }
    },
  })
}
