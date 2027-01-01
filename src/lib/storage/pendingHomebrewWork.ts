type Work = { run: () => Promise<unknown>; pending?: Promise<unknown>; error?: unknown }
const work = new Map<string, Work>()
let queue: Promise<unknown> = Promise.resolve()
let reserved = false

/** Serialize durable local work; failed operations remain retryable until acknowledged. */
export function writeHomebrewWork<T>(key: string, run: () => Promise<T>): Promise<T> {
  if (reserved)
    return Promise.reject(
      new Error('Homebrew is closing. Your last saved work will reopen next time.'),
    )
  return enqueue(key, run)
}

function enqueue<T>(key: string, run: () => Promise<T>): Promise<T> {
  const next: Work = { run }
  const pending = queue.then(run)
  next.pending = pending
  work.set(key, next)
  queue = pending.catch(() => undefined)
  void pending.then(
    () => {
      if (work.get(key) === next) work.delete(key)
    },
    (error) => {
      next.pending = undefined
      next.error = error
    },
  )
  return pending
}

export function hasPendingHomebrewWork() {
  return work.size > 0
}

export async function flushHomebrewWork() {
  for (const [key, entry] of work) {
    if (!entry.pending) void enqueue(key, entry.run).catch(() => undefined)
  }
  while ([...work.values()].some(({ pending }) => pending)) {
    await Promise.allSettled(
      [...work.values()].flatMap(({ pending }) => (pending ? [pending] : [])),
    )
  }
  const failure = [...work.values()].find(({ error }) => error)
  if (failure)
    throw new Error('Your homebrew work could not be saved on this device. Retry before closing.')
}

export function reserveHomebrewWork() {
  reserved = true
  return {
    drained: flushHomebrewWork(),
    release: () => {
      reserved = false
    },
  }
}
