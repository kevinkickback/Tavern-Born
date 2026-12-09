import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { getManualCompanionStatBlockOptions } from '@/lib/character/companionBestiary'
import {
  getAdvisedCompanionStatBlocks,
  getManualMountWarning,
  getMountSizeFit,
} from '@/lib/character/manualCompanionAdvice'
import type { Creature5e, Spell5e } from '@/types/5etools'

test('uses the appropriate familiar declaration for recommendations and keeps all exact forms', () => {
  const creatures: Creature5e[] = [
    { name: 'Poisonous Snake', source: 'MM', type: 'beast', size: ['T'], cr: '1/8' },
    { name: 'Other small beast', source: 'MM', type: 'beast', size: ['S'], cr: '0' },
    { name: 'Pseudodragon', source: 'MM', type: 'dragon', size: ['T'], cr: '1/4' },
    { name: 'Pseudodragon', source: 'XMM', type: 'dragon', size: ['T'], cr: '1/4' },
    { name: 'Sphinx of Wonder', source: 'XMM', type: 'celestial', size: ['T'], cr: '1' },
    {
      name: 'Swarm Example',
      source: 'XMM',
      type: { type: 'beast', swarmSize: 'T' },
      size: ['M'],
      cr: '0',
    },
  ]
  const spells = ['phb', 'xphb'].flatMap((source) => {
    const rows = JSON.parse(readFileSync(`resources/srd/data/spells/spells-${source}.json`, 'utf8'))
      .spell as Spell5e[]
    return rows.filter(({ name }) => name === 'Find Familiar')
  })
  expect(spells).toHaveLength(2)
  const catalogs: ClassChoiceFeatureCatalogs = {
    classFeatures: [],
    subclassFeatures: [],
    creatures,
    spells,
  }
  const options = getManualCompanionStatBlockOptions(creatures, '2014', [], undefined)
  const recommended = (edition: '2014' | '2024', label: string) =>
    getAdvisedCompanionStatBlocks(options, {
      type: 'familiar',
      rider: undefined,
      edition,
      catalogs,
    }).find((row) => row.label === label)?.recommended
  expect(recommended('2014', 'Poisonous Snake · MM')).toBe(true)
  expect(recommended('2014', 'Other small beast · MM')).toBe(false)
  expect(recommended('2024', 'Other small beast · MM')).toBe(true)
  expect(recommended('2024', 'Swarm Example · XMM')).toBe(false)
  expect(recommended('2014', 'Pseudodragon · MM')).toBe(true)
  expect(recommended('2014', 'Pseudodragon · XMM')).toBe(false)
  expect(recommended('2024', 'Pseudodragon · XMM')).toBe(true)
  expect(recommended('2024', 'Sphinx of Wonder · XMM')).toBe(true)
  const offlineRevised = getAdvisedCompanionStatBlocks(options, {
    type: 'familiar',
    rider: undefined,
    edition: '2024',
    catalogs: { ...catalogs, spells: [] },
  })
  expect(offlineRevised.find(({ label }) => label === 'Other small beast · MM')?.recommended).toBe(
    true,
  )
})

test('separates conventional mounts, objective size checks, and manual overrides', () => {
  const creatures: Creature5e[] = [
    { name: 'Camel', source: 'MM', type: 'beast', size: ['L'], cr: '1/8' },
    { name: 'Griffon', source: 'MM', type: 'monstrosity', size: ['L'], cr: '2' },
    {
      name: 'Aquatic Construct',
      source: 'MM',
      type: 'construct',
      size: ['M', 'L'],
      speed: { swim: 40 },
    },
  ]
  const catalogs: ClassChoiceFeatureCatalogs = {
    classFeatures: [],
    subclassFeatures: [],
    creatures,
    items: [{ name: 'Camel', source: 'PHB', type: 'MNT' }],
  }
  const options = getManualCompanionStatBlockOptions(creatures, '2014', [], undefined)
  const config = { type: 'mount', rider: 'M', edition: '2014', catalogs } as const
  const advised = getAdvisedCompanionStatBlocks(options, config)
  expect(advised.find(({ label }) => label === 'Camel · MM')).toMatchObject({
    recommended: true,
  })
  expect(advised.find(({ label }) => label === 'Griffon · MM')).toMatchObject({
    recommended: true,
  })
  const construct = advised.find(({ label }) => label === 'Aquatic Construct · MM')
  expect(construct).toMatchObject({
    recommended: false,
    hint: 'Choose a larger size',
  })
  const archived = getAdvisedCompanionStatBlocks(options, {
    ...config,
    sizeOverrides: { [construct!.value]: { size: 'M' } },
  })
  expect(archived.find(({ value }) => value === construct!.value)).toMatchObject({
    hint: 'Too small for this rider',
  })
  expect(getMountSizeFit(undefined, ['L'])).toBe('unknown')
  expect(getManualMountWarning({ companionType: 'mount', size: 'M' }, 'M')).toContain(
    'This mount is Medium',
  )
  expect(getManualMountWarning({ companionType: 'mount', size: 'M' }, 'S')).toBeUndefined()
  expect(getManualMountWarning({ companionType: 'pet', size: 'M' }, 'M')).toBeUndefined()
})

test('recommends available edition counterparts without changing exact Bestiary choices', () => {
  const old = { name: 'Drow Elite Warrior', source: 'MM', reprintedAs: ['Gladiator|XMM'] }
  const revised = { name: 'Gladiator', source: 'XMM' }
  const oldSupplement = {
    name: 'Pirate Captain',
    source: 'GoS',
    reprintedAs: ['Pirate Captain|XMM'],
  }
  const newSupplement = { name: 'Pirate Captain', source: 'XMM' }
  const unreplaced = { name: 'Abjurer Wizard', source: 'MPMM' }
  const unrelated = { name: 'Gladiator', source: 'HB' }
  const advice = (edition: '2014' | '2024', creatures: Creature5e[]) =>
    getAdvisedCompanionStatBlocks(
      getManualCompanionStatBlockOptions(creatures, edition, ['2014:cat'], undefined),
      {
        type: undefined,
        rider: undefined,
        edition,
        catalogs: { classFeatures: [], subclassFeatures: [], creatures },
      },
    )
  const creatures = [old, revised, oldSupplement, newSupplement, unreplaced, unrelated]
  const matches = (rows: ReturnType<typeof advice>, bestiary: Creature5e, recommended: boolean) => {
    expect(rows).toContainEqual(
      expect.objectContaining({
        bestiary: { name: bestiary.name, source: bestiary.source },
        recommended,
      }),
    )
  }

  const modern = advice('2024', creatures)
  matches(modern, old, false)
  matches(modern, revised, true)
  matches(modern, oldSupplement, false)
  matches(modern, newSupplement, true)
  matches(modern, unreplaced, true)
  expect(modern).toContainEqual(expect.objectContaining({ preset: '2014:cat', recommended: false }))
  expect(modern).toContainEqual(expect.objectContaining({ preset: '2024:cat', recommended: true }))

  const classic = advice('2014', creatures)
  matches(classic, old, true)
  matches(classic, revised, false)
  matches(classic, unreplaced, true)

  matches(advice('2024', [old, unrelated]), old, true)
  matches(advice('2024', [old, { ...revised, sourceIdentityConflict: true }]), old, true)
})
