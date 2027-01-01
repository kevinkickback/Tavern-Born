import { afterEach, expect, test, vi } from 'vitest'
import {
  prepareHomebrewChangeCandidate,
  registerCatalogTransport,
  releaseHomebrewPreparation,
} from '@/lib/5etools/catalogClient'
import { computeGameDataFingerprint } from '@/lib/5etools/catalogFingerprint'
import type { CatalogRequestMessage, CatalogWorkerMessage } from '@/lib/5etools/catalogProtocol'
import { installWebCatalogWorker } from '@/lib/5etools/catalogWebTransport'
import { createCatalogWorkerRunner } from '@/lib/5etools/catalogWorkerRunner'
import type { HomebrewPreparationInput } from '@/lib/homebrew/prepareHomebrewChange'
import { makeGameDataFixture } from '../../fixtures/gameDataFixtures'

class TestWorker {
  static instance: TestWorker
  listeners = new Map<string, ((event: { data: CatalogWorkerMessage }) => void)[]>()
  live = new Set<string>()
  seeds = 0
  max = 0
  stopped = false
  receive = createCatalogWorkerRunner((message) => {
    if (!this.stopped)
      for (const listener of this.listeners.get('message') ?? [])
        listener({ data: structuredClone(message) })
  })
  constructor() {
    TestWorker.instance = this
  }
  addEventListener(kind: string, listener: (event: { data: CatalogWorkerMessage }) => void) {
    this.listeners.set(kind, [...(this.listeners.get(kind) ?? []), listener])
  }
  postMessage(message: CatalogRequestMessage) {
    if (message.kind === 'run') {
      this.live.add(message.id)
      if (message.command.kind === 'homebrew-base') this.seeds++
      this.max = Math.max(this.max, this.live.size)
    } else if (message.kind === 'drop') this.live.delete(message.id)
    const snapshot = structuredClone(message)
    queueMicrotask(() => this.receive(snapshot))
  }
  terminate() {
    this.stopped = true
  }
  crash() {
    for (const listener of this.listeners.get('error') ?? []) listener({} as never)
  }
}
function setup() {
  vi.stubGlobal('Worker', TestWorker)
  const forbidden = vi.fn(() =>
    Promise.reject(new Error('Homebrew must not read native source files')),
  )
  installWebCatalogWorker({
    readBundled: forbidden,
    readLocal: forbidden,
    begin: forbidden,
    verify: forbidden,
    end: vi.fn(),
  })
  return forbidden
}
afterEach(() => {
  registerCatalogTransport(undefined)
  vi.unstubAllGlobals()
})
const input: HomebrewPreparationInput = {
  homebrewLibrary: { revision: null, packs: [] },
  homebrewBlocked: {},
  change: {
    kind: 'collection',
    change: {
      kind: 'create-bundle',
      bundle: { id: 'pack', name: 'Pack', description: '', entryIds: [], referenceOriginIds: [] },
    },
  },
}

test('prepared Homebrew edits reuse one accepted worker base and release superseded candidates beyond the job limit', async () => {
  const native = setup()
  const base = makeGameDataFixture()
  let effective = base
  let library = input.homebrewLibrary
  for (let i = 0; i < 10; i++) {
    const candidate = await prepareHomebrewChangeCandidate(
      base,
      effective,
      {
        ...input,
        homebrewLibrary: library,
        change: {
          kind: 'collection',
          change: {
            kind: 'create-bundle',
            bundle: {
              id: `pack-${i}`,
              name: `Pack ${i}`,
              description: '',
              entryIds: [],
              referenceOriginIds: [],
            },
          },
        },
      },
      new AbortController().signal,
    )
    expect(candidate.result.nextFingerprint).toBe(computeGameDataFingerprint(candidate.result.data))
    if (i === 0)
      expect(await candidate.readPriorFingerprint()).toBe(computeGameDataFingerprint(effective))
    candidate.accept()
    candidate.release()
    effective = candidate.result.data
    library = candidate.result.library
  }
  expect(TestWorker.instance.seeds).toBe(1)
  expect(TestWorker.instance.live.size).toBe(1)
  // Accepted base + proposal + one transient lazy-history digest; only one remains retained.
  expect(TestWorker.instance.max).toBeLessThanOrEqual(3)
  expect(native).not.toHaveBeenCalled()
  // A rejected native commit releases its proposal and retains the accepted parent for retry.
  const discarded = await prepareHomebrewChangeCandidate(
    base,
    effective,
    { ...input, homebrewLibrary: library },
    new AbortController().signal,
  )
  discarded.release()
  expect(TestWorker.instance.live.size).toBe(1)
  releaseHomebrewPreparation()
  expect(TestWorker.instance.live.size).toBe(0)
})

test('an idle worker exit invalidates the retained handle and the next edit reseeds automatically', async () => {
  setup()
  const base = makeGameDataFixture()
  const first = await prepareHomebrewChangeCandidate(
    base,
    base,
    input,
    new AbortController().signal,
  )
  first.accept()
  first.release()
  TestWorker.instance.crash()
  const retry = await prepareHomebrewChangeCandidate(
    base,
    first.result.data,
    {
      ...input,
      homebrewLibrary: first.result.library,
      change: {
        kind: 'collection',
        change: {
          kind: 'create-bundle',
          bundle: {
            id: 'retry',
            name: 'Retry',
            description: '',
            entryIds: [],
            referenceOriginIds: [],
          },
        },
      },
    },
    new AbortController().signal,
  )
  retry.release()
  expect(TestWorker.instance.seeds).toBe(1)
})

test('abort drops retained preparation and a late worker completion cannot publish', async () => {
  setup()
  const base = makeGameDataFixture()
  const controller = new AbortController()
  const preparing = prepareHomebrewChangeCandidate(base, base, input, controller.signal)
  controller.abort(new Error('Cancelled preparation'))
  await expect(preparing).rejects.toThrow('Cancelled preparation')
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(TestWorker.instance.live.size).toBe(0)
})
