import { readFile } from 'node:fs/promises'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import {
  getClassCastingGainAuthority,
  getCurrentClassCastingParent,
} from '@/lib/5etools/classCastingSource'
import { loadDataFromSource } from '@/lib/5etools/dataLoader'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { composeIncludedPlaytestCatalog } from '@/lib/5etools/playtestCatalog'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { findWithdrawnPlaytestOptions } from '@/lib/playtestSources'
import type { GameData } from '@/types/5etools'

afterEach(() => vi.unstubAllGlobals())

let srd: GameData
let pack: Uint8Array<ArrayBuffer>

// Loading the base fixture has its own bound. The test still times the real archive projection.
beforeAll(async () => {
  pack = new Uint8Array(await readFile('resources/playtest/prerelease.pack'))
  srd = await loadDataFromSource(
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
}, 5000)

test('the shipped index projects SRD-compatible options and retains exact source opt-in', async () => {
  const fetch = vi.fn(async () => new Response(pack))
  vi.stubGlobal('fetch', fetch)
  const cantrips = (
    catalog: ReturnType<typeof buildClassChoiceFeatureCatalogs>,
    source: 'phb' | 'xphb',
  ) =>
    getClassCastingGainAuthority(
      catalog,
      ['class', 'sorcerer', source],
      `class-feature|spellcasting|sorcerer|${source}|1|${source}`,
      1,
      'class-cantrip',
      1,
    )
  const revisedSpellcasting = srd.classFeatures.find(
    ({ name, className, classSource, source }) =>
      name === 'Spellcasting' &&
      className === 'Sorcerer' &&
      classSource === 'XPHB' &&
      source === 'XPHB',
  )
  if (!revisedSpellcasting)
    throw new Error('Missing the archived XPHB Sorcerer Spellcasting declaration')
  expect(cantrips(buildClassChoiceFeatureCatalogs(srd), 'xphb')?.gain).toEqual({
    level: 1,
    count: 4,
  })
  // Exercise both an intact and an ambiguous base printing with one full archive projection.
  srd.classFeatures.push({ ...revisedSpellcasting })
  const { data, report, warning } = await composeIncludedPlaytestCatalog(srd)
  expect(fetch).toHaveBeenCalledTimes(1)
  const withPlaytest = buildClassChoiceFeatureCatalogs(data)
  for (const name of ['Ranger', 'Sorcerer', 'Warlock']) {
    const exactClass = ['class', name.toLowerCase(), 'phb'] as const
    expect(getCurrentClassCastingParent(withPlaytest, exactClass)).toMatchObject({
      name,
      source: 'PHB',
    })
  }
  expect(cantrips(withPlaytest, 'phb')?.gain).toEqual({ level: 1, count: 4 })
  expect(cantrips(withPlaytest, 'xphb')).toBeUndefined()
  const revisedSorcerer = data.classes.find(
    ({ name, source }) => name === 'Sorcerer' && source === 'XPHB',
  )
  expect(revisedSorcerer?.subclasses?.map(({ source }) => source)).toContain(
    'XUA2025ApocalypticSubclasses',
  )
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
