import { afterEach, expect, test, vi } from 'vitest'
import { previewRemotePlaytest } from '@/lib/5etools/playtestCatalog'
import { readHomebrewLibrary } from '@/lib/storage/homebrewLibrary'
import { PLAYTEST_RELEASES } from '@/types/playtest'

const revision = '1b8d635f0bea408fd2a6a32b36def70f7a5b778e'
const index = Object.fromEntries(PLAYTEST_RELEASES.map((id) => [id, `class/${id} package.json`]))

afterEach(() => vi.unstubAllGlobals())

test('reads the GitHub Prerelease index and packages from one pinned repository root', async () => {
  const url = 'https://github.com/TheGiddyLimit/unearthed-arcana'
  const api = 'https://api.github.com/repos/TheGiddyLimit/unearthed-arcana'
  const raw = `https://raw.githubusercontent.com/TheGiddyLimit/unearthed-arcana/${revision}`
  const fetch = vi.fn((address: string) => {
    if (address === api) return Promise.resolve(Response.json({ default_branch: 'master' }))
    if (address === `${api}/commits/master`)
      return Promise.resolve(Response.json({ sha: revision }))
    if (address === `${raw}/_generated/index-sources.json`)
      return Promise.resolve(Response.json(index))
    const id = PLAYTEST_RELEASES.find((entry) => address === `${raw}/class/${entry}%20package.json`)
    return Promise.resolve(id ? Response.json({ id }) : new Response(null, { status: 404 }))
  })
  vi.stubGlobal('fetch', fetch)

  const snapshot = await previewRemotePlaytest(url, new AbortController().signal)

  expect(snapshot.remote).toEqual({ url, revision })
  expect(Object.keys(snapshot.documents)).toEqual([...PLAYTEST_RELEASES])
  expect(fetch.mock.calls).toHaveLength(6)
  expect(
    readHomebrewLibrary({ version: 1, revision: 'accepted', packs: [], playtest: snapshot })
      ?.playtest,
  ).toEqual(snapshot)
})

test('rejects mutable HTTPS files that change between reads without staging mixed bytes', async () => {
  let reads = 0
  const fetch = vi.fn((address: string) =>
    Promise.resolve(
      address.endsWith('_generated/index-sources.json')
        ? Response.json(index)
        : Response.json({ content: ++reads }),
    ),
  )
  vi.stubGlobal('fetch', fetch)

  await expect(
    previewRemotePlaytest('https://example.test/playtest', new AbortController().signal),
  ).rejects.toThrow('changed during the check')
  expect(fetch.mock.calls.every(([url]) => url.startsWith('https://example.test/playtest/'))).toBe(
    true,
  )
})

test('enforces the index limit and continues to read legacy folder snapshots', async () => {
  const fetch = vi.fn(() => Promise.resolve(new Response(' '.repeat(128 * 1024 + 1))))
  vi.stubGlobal('fetch', fetch)

  await expect(
    previewRemotePlaytest('https://example.test/playtest', new AbortController().signal),
  ).rejects.toThrow('size limit')
  expect(fetch).toHaveBeenCalledTimes(1)

  const documents = Object.fromEntries(PLAYTEST_RELEASES.map((id) => [id, '{}']))
  const local = { folder: 'C:/Prerelease', documents }
  const envelope = { version: 1, revision: 'accepted', packs: [] }
  expect(readHomebrewLibrary({ ...envelope, playtest: local })?.playtest).toEqual(local)
  expect(
    readHomebrewLibrary({
      ...envelope,
      playtest: { ...local, remote: { url: 'http://example.test/' } },
    }),
  ).toBeNull()
})

test('rejects a normalized address that would exceed the persisted source limit', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await expect(
    previewRemotePlaytest(`https://example.test/${'é'.repeat(420)}`, new AbortController().signal),
  ).rejects.toThrow('web address is too long')
  expect(fetch).not.toHaveBeenCalled()
})
