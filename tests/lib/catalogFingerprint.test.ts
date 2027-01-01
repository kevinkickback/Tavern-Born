import { webcrypto } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import {
  computeGameDataFingerprint,
  computeGameDataFingerprintAsync,
} from '@/lib/5etools/catalogFingerprint'
import { makeGameDataFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'

afterEach(() => vi.unstubAllGlobals())

test('native async fingerprints preserve the established digest and snapshot data before yielding', async () => {
  vi.stubGlobal('crypto', webcrypto)
  const data = makeGameDataFixture({
    spells: [makeSpellFixture({ name: 'Étoile ✨', source: 'Custom' })],
  })
  const expected = computeGameDataFingerprint(data)
  const pending = computeGameDataFingerprintAsync(data)
  data.spells = [
    ...data.spells,
    makeSpellFixture({ name: 'Changed after hashing began', source: 'Custom' }),
  ]
  expect(await pending).toBe(expected)
  expect(await computeGameDataFingerprintAsync(data)).toBe(computeGameDataFingerprint(data))
  expect(await computeGameDataFingerprintAsync(data)).not.toBe(expected)
})

test('legacy environments retain the same digest while native digest failures propagate', async () => {
  const data = makeGameDataFixture()
  vi.stubGlobal('crypto', undefined)
  expect(await computeGameDataFingerprintAsync(data)).toBe(computeGameDataFingerprint(data))
  vi.stubGlobal('crypto', {
    subtle: { digest: vi.fn().mockRejectedValue(new Error('Native digest failed')) },
  })
  await expect(computeGameDataFingerprintAsync(data)).rejects.toThrow('Native digest failed')
})
