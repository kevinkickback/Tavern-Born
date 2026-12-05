import { describe, expect, test } from 'vitest'
import { prepareToolProficiencySources } from '@/lib/5etools/toolProficiencySource'
import { resolveConcreteToolChoiceCommand } from '@/lib/character/commands/featCommands'
import {
  buildToolChoiceSlots,
  buildToolSubtypeOptionsByKind,
  getGenericToolKind,
} from '@/lib/character/toolProficiencyChoices'
import { addGrant, applyRaceGrants, makeSourceTag } from '@/lib/provenance'
import type { Item5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

const audit = (items: Item5e[]) => prepareToolProficiencySources(items, items)

describe('buildProficienciesData', () => {
  test('getGenericToolKind recognizes known generic tokens', () => {
    expect(getGenericToolKind('Any Musical Instrument')).toBe('musical instrument')
    expect(getGenericToolKind("any artisan's tool")).toBe("artisan's tools")
    expect(getGenericToolKind('Any Gaming Set')).toBe('gaming set')
    expect(getGenericToolKind('anyTool')).toBe('tool')
    expect(getGenericToolKind("Thieves' Tools")).toBeNull()
  })

  test('buildToolSubtypeOptionsByKind filters by allowed sources and deduplicates names', () => {
    const byKind = buildToolSubtypeOptionsByKind({
      itemsBase: audit([
        { name: 'Lute', type: 'INS|PHB', rarity: 'none', source: 'PHB' },
        { name: 'Lyre', type: 'INS|PHB', rarity: 'none', source: 'XGE' },
        { name: "Smith's Tools", type: 'AT|PHB', rarity: 'none', source: 'PHB' },
        { name: 'Dice Set', type: 'GS|PHB', rarity: 'none', source: 'PHB' },
        { name: "Thieves' Tools", type: 'T', rarity: 'none', source: 'PHB' },
      ]),
      allowedSources: ['PHB'],
    })

    expect(byKind['musical instrument']).toEqual(['Lute'])
    expect(byKind["artisan's tools"]).toEqual(["Smith's Tools"])
    expect(byKind['gaming set']).toEqual(['Dice Set'])
    expect(byKind.tool).toContain("Thieves' Tools")
  })

  test('buildToolSubtypeOptionsByKind excludes wondrous instruments from musical instrument list', () => {
    const byKind = buildToolSubtypeOptionsByKind({
      itemsBase: audit([{ name: 'Drum', type: 'INS', rarity: 'none', source: 'PHB' }]),
      items: [
        { name: 'Instrument of Illusions', type: 'INS', source: 'XGE', wondrous: true },
        { name: 'Horn of Silent Alarm', type: 'INS|XPHB', source: 'XDMG', wondrous: true },
        { name: "+1 Rhythm-Maker's Drum", type: 'INS', source: 'TCE', wondrous: true },
      ],
    })

    expect(byKind['musical instrument']).toEqual(['Drum'])
  })

  test('buildToolSubtypeOptionsByKind keeps explicit empty source scope empty', () => {
    const byKind = buildToolSubtypeOptionsByKind({
      itemsBase: [{ name: 'Lute', type: 'INS|PHB', rarity: 'none', source: 'PHB' }],
      items: [{ name: 'Dragonchess Set', type: 'GS|XDMG', rarity: 'none', source: 'XDMG' }],
      allowedSources: ['XPHB'],
    })

    expect(byKind['musical instrument']).toEqual([])
    expect(byKind['gaming set']).toEqual([])
    expect(byKind.tool).toEqual([])
  })

  test('buildToolChoiceSlots expands remaining generic tool picks into slots', () => {
    const slots = buildToolChoiceSlots({
      choices: [
        {
          id: 'choice-1',
          domain: 'tools',
          sourceTag: {
            sourceType: 'class',
            sourceName: 'Bard',
            grantType: 'choice',
            label: 'Bard',
          },
          chooseCount: 2,
          optionPool: ['any musical instrument'],
          selected: ['Lute'],
          status: 'partially-resolved',
        },
      ],
      selectedTools: ['Lute'],
      toolSubtypeOptionsByKind: {
        'musical instrument': ['Lute', 'Lyre'],
        "artisan's tools": ["Smith's Tools"],
        'gaming set': ['Dice Set'],
        tool: ['Dice Set', 'Lute', 'Lyre', "Smith's Tools"],
      },
    })

    expect(slots).toEqual([
      {
        id: 'choice-1',
        remaining: 1,
        label: 'musical instrument',
        sourceName: 'Bard',
        options: ['Lyre'],
      },
    ])
  })

  test('buildToolChoiceSlots supports generic any-tool pools', () => {
    const slots = buildToolChoiceSlots({
      choices: [
        {
          id: 'choice-2',
          domain: 'tools',
          sourceTag: {
            sourceType: 'background',
            sourceName: 'Noble',
            grantType: 'choice',
            label: 'Noble',
          },
          chooseCount: 1,
          optionPool: ['anyTool'],
          selected: [],
          status: 'pending',
        },
      ],
      selectedTools: ['Dice Set'],
      toolSubtypeOptionsByKind: {
        'musical instrument': ['Lute'],
        "artisan's tools": ["Smith's Tools"],
        'gaming set': ['Dice Set'],
        tool: ['Dice Set', 'Dragonchess Set', 'Lute', "Smith's Tools"],
      },
    })

    expect(slots).toEqual([
      {
        id: 'choice-2',
        remaining: 1,
        label: 'tool',
        sourceName: 'Noble',
        options: ['Dragonchess Set', 'Lute', "Smith's Tools"],
      },
    ])
  })
})

const toolPools = {
  tool: ['Drum', 'Flute', 'Dice Set', "Thieves' Tools"],
  'musical instrument': ['Drum', 'Flute'],
  'gaming set': ['Dice Set'],
  "artisan's tools": [],
}

test.each([
  'ERLW',
  'EFA',
])('Warforged %s exact tool grant can be selected, reopened, and removed', (source) => {
  const race = { name: 'Warforged', source, toolProficiencies: [{ any: 1 }] }
  const original = makeCharacterFixture({ race: race.name, raceSource: source })
  const character = {
    ...original,
    provenance: applyRaceGrants(race, undefined, original.provenance),
  }
  const requested = character.provenance.choices.find((row) => row.domain === 'tools')!
  expect(requested).toMatchObject({
    id: JSON.stringify(['race', 'warforged', source.toLowerCase(), null, 'tools', 'generic:0']),
    chooseCount: 1,
    optionPool: ['tool'],
  })
  const stale = {
    ...requested,
    sourceTag: { ...requested.sourceTag, sourceRef: source === 'ERLW' ? 'EFA' : 'ERLW' },
  }
  expect(
    resolveConcreteToolChoiceCommand(character, stale, 'Drum', true, toolPools).provenanceUpdate,
  ).toBe(character.provenance)
  const tool = "Thieves' Tools"
  const result = resolveConcreteToolChoiceCommand(character, requested, tool, true, toolPools)
  expect(result.proficiencyEdit?.changes).toEqual([
    {
      choiceId: requested.id,
      domain: 'tools',
      owner: { type: 'race', name: race.name, source },
      before: [],
      after: [tool.toLowerCase()],
    },
  ])
  const saved = characterPersistenceSchema.parse({
    ...character,
    ...result.characterPatch,
    provenance: result.provenanceUpdate,
  })
  expect(saved.proficiencies.tools).toContain(tool)
  expect(saved.provenance.proficiencies.tools["thieves' tools"]).toEqual([
    expect.objectContaining({ sourceName: 'Warforged', sourceRef: source, grantType: 'choice' }),
  ])
  expect(
    resolveConcreteToolChoiceCommand(saved, requested, 'Drum', true, toolPools).provenanceUpdate,
  ).toBe(saved.provenance)
  const independentlyGranted = {
    ...saved,
    provenance: addGrant(
      saved.provenance,
      'tools',
      tool,
      makeSourceTag('manual', 'User Choice', 'fixed'),
    ),
  }
  const removed = resolveConcreteToolChoiceCommand(independentlyGranted, requested, tool, false)
  expect(removed.characterPatch.proficiencies?.tools).toContain(tool)
  expect(removed.provenanceUpdate.choices.find((row) => row.id === requested.id)?.selected).toEqual(
    [],
  )
  expect(removed.provenanceUpdate.proficiencies.tools["thieves' tools"]).toEqual([
    expect.objectContaining({ sourceType: 'manual' }),
  ])
})

test('an explicit mixed tool pool spends each declared category only once', () => {
  const original = makeCharacterFixture()
  const choice = {
    id: '["background","urban bounty hunter","scag",null,"tools","choose:0"]',
    domain: 'tools' as const,
    sourceTag: makeSourceTag('background', 'Urban Bounty Hunter', 'placeholder', 'SCAG'),
    chooseCount: 2,
    optionPool: ['gaming set', 'musical instrument', "Thieves' Tools"],
    selected: ['Drum'],
    status: 'partially-resolved' as const,
  }
  const character = { ...original, provenance: { ...original.provenance, choices: [choice] } }
  expect(
    resolveConcreteToolChoiceCommand(character, choice, 'Flute', true, toolPools).provenanceUpdate,
  ).toBe(character.provenance)
  expect(
    resolveConcreteToolChoiceCommand(character, choice, 'Dice Set', true, toolPools)
      .provenanceUpdate.choices[0]?.selected,
  ).toEqual(['Drum', 'Dice Set'])
})

test('retained item classification can fill a branch without widening new options', () => {
  const original = makeCharacterFixture()
  const choice = {
    id: '["background","urban bounty hunter","scag",null,"tools","choose:0"]',
    domain: 'tools' as const,
    sourceTag: makeSourceTag('background', 'Urban Bounty Hunter', 'placeholder', 'SCAG'),
    chooseCount: 2,
    optionPool: ['gaming set', 'musical instrument', "Thieves' Tools"],
    selected: ['Bandore'],
    status: 'partially-resolved' as const,
  }
  const character = { ...original, provenance: { ...original.provenance, choices: [choice] } }
  const retained = {
    ...toolPools,
    tool: [...toolPools.tool, 'Bandore'],
    'musical instrument': ['Bandore', ...toolPools['musical instrument']],
  }
  expect(
    resolveConcreteToolChoiceCommand(
      character,
      choice,
      'Flute',
      true,
      toolPools,
      undefined,
      retained,
    ).provenanceUpdate,
  ).toBe(character.provenance)
  expect(
    resolveConcreteToolChoiceCommand(
      character,
      choice,
      'Dice Set',
      true,
      toolPools,
      undefined,
      retained,
    ).provenanceUpdate.choices[0]?.selected,
  ).toEqual(['Bandore', 'Dice Set'])
})

test('an unresolved explicit tool filter cannot grant an unrestricted pick', () => {
  const original = makeCharacterFixture()
  const choice = {
    id: '["background","test","test",null,"tools","choose:0"]',
    domain: 'tools' as const,
    sourceTag: makeSourceTag('background', 'Test', 'placeholder', 'TEST'),
    chooseCount: 1,
    optionPool: [],
    selected: [],
    status: 'pending' as const,
  }
  const character = { ...original, provenance: { ...original.provenance, choices: [choice] } }
  expect(
    resolveConcreteToolChoiceCommand(character, choice, 'Drum', true, toolPools).provenanceUpdate,
  ).toBe(character.provenance)
})
