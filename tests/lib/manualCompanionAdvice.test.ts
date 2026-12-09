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
    compatible: true,
  })
  expect(advised.find(({ label }) => label === 'Griffon · MM')).toMatchObject({
    recommended: true,
    compatible: true,
  })
  const construct = advised.find(({ label }) => label === 'Aquatic Construct · MM')
  expect(construct).toMatchObject({
    recommended: false,
    compatible: true,
    hint: 'Choose a larger size',
  })
  const archived = getAdvisedCompanionStatBlocks(options, {
    ...config,
    sizeOverrides: { [construct!.value]: { size: 'M' } },
  })
  expect(archived.find(({ value }) => value === construct!.value)?.compatible).toBe(false)
  expect(getMountSizeFit(undefined, ['L'])).toBe('unknown')
  expect(getManualMountWarning({ companionType: 'mount', size: 'M' }, 'M')).toContain(
    'This mount is Medium',
  )
  expect(getManualMountWarning({ companionType: 'mount', size: 'M' }, 'S')).toBeUndefined()
  expect(getManualMountWarning({ companionType: 'pet', size: 'M' }, 'M')).toBeUndefined()
})
