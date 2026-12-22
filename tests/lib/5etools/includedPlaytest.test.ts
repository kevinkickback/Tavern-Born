import { readFile } from 'node:fs/promises'
import { afterEach, expect, test, vi } from 'vitest'
import { loadDataFromSource } from '@/lib/5etools/dataLoader'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { composeIncludedPlaytestCatalog } from '@/lib/5etools/playtestCatalog'
import { findWithdrawnPlaytestOptions } from '@/lib/playtestSources'

afterEach(() => vi.unstubAllGlobals())

test('the shipped index projects SRD-compatible options and retains exact source opt-in', async () => {
  const pack = await readFile('resources/playtest/prerelease.pack')
  const fetch = vi.fn(async () => new Response(new Uint8Array(pack)))
  vi.stubGlobal('fetch', fetch)
  const srd = await loadDataFromSource(
    {
      type: 'bundled',
      path: 'srd/core',
      packId: 'tavern-born-srd-core',
      packVersion: '1.0.1',
      isValid: true,
    },
    undefined,
    {
      type: 'bundled',
      readJson: async (file) => JSON.parse(await readFile(`resources/srd/data/${file}`, 'utf8')),
    },
  )
  const { data, report, warning } = await composeIncludedPlaytestCatalog(srd)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(report).toHaveLength(107)
  expect(report.find(({ id }) => id === 'UADowntime')).toMatchObject({
    playable: 0,
    references: expect.any(Number),
  })
  expect(report.find(({ id }) => id === 'UAStarterSpells')?.playable).toBeGreaterThan(0)
  expect(warning).toContain('Reanimator')
  const spellKeys = new Set(data.spells.map(({ name, source }) => `${name}|${source}`))
  expect(srd.spells.every(({ name, source }) => spellKeys.has(`${name}|${source}`))).toBe(true)
  const selected = filterCharacterGameData(data, {
    originSystem: '2014',
    allowedSources: ['UASTARTERSPELLS'],
  })
  const unselected = filterCharacterGameData(data, { originSystem: '2014', allowedSources: [] })
  expect(selected.spells.some(({ source }) => source === 'UAStarterSpells')).toBe(true)
  expect(unselected.spells.some(({ source }) => source === 'UAStarterSpells')).toBe(false)
  const artificer = data.classes.find(({ source }) => source === 'XUA2025EberronUpdates')
  expect(artificer?.subclasses?.map(({ name }) => name)).toContain('Alchemist')
  expect(artificer?.subclasses?.map(({ name }) => name)).not.toContain('Reanimator')
  const horror = 'XUA2025HorrorSubclasses'
  const next = {
    ...data,
    classes: data.classes.map((owner) => ({
      ...owner,
      subclasses: owner.subclasses?.filter(
        ({ name, source }) => name !== 'Phantom' || source !== horror,
      ),
    })),
  }
  expect(findWithdrawnPlaytestOptions(data, next)).toEqual([`Phantom (${horror})`])
  expect(findWithdrawnPlaytestOptions(next, data)).toEqual([])
})
