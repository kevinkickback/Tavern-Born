import { expect, test } from 'vitest'
import type { CatalogWorkerMessage } from '@/lib/5etools/catalogProtocol'
import { createCatalogWorkerRunner } from '@/lib/5etools/catalogWorkerRunner'
import { makeGameDataFixture } from '../../fixtures/gameDataFixtures'

test('rejects an unserializable worker result without stopping other jobs', async () => {
  const messages: CatalogWorkerMessage[] = []
  const receive = createCatalogWorkerRunner((message) => {
    if (message.kind === 'result' && message.id === 'broken')
      throw new DOMException('Result could not be cloned', 'DataCloneError')
    messages.push(message)
  })
  const command = { kind: 'repair' as const, data: makeGameDataFixture() }

  receive({ kind: 'run', id: 'broken', command })
  await expect
    .poll(() => messages[0])
    .toEqual({
      kind: 'error',
      id: 'broken',
      error: 'Result could not be cloned',
    })

  receive({ kind: 'run', id: 'next', command })
  await expect
    .poll(() => messages[1])
    .toMatchObject({
      kind: 'result',
      id: 'next',
      result: { contentFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) },
    })
})
