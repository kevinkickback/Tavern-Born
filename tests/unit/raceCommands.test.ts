import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import {
  areCreatorReplacementsAvailable,
  type CreatorProficiencyOverlap,
  getCreatorChoiceGroups,
  getCreatorProficiencyOverlaps,
  getCreatorReplacementCount,
} from '@/components/character/wizard/creatorChoiceGroups'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { replaceCreatorProficiencyChoices } from '@/lib/character/commands/creatorProficiencyChoices'
import { synchronizeCreatorRaceChoices } from '@/lib/character/commands/creatorRaceChoices'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  resolveFeatChoiceCommand,
  resolveProficiencyChoiceCommand,
} from '@/lib/character/commands/featCommands'
import {
  applyRaceSelectionCommand,
  applySubraceSelectionCommand,
} from '@/lib/character/commands/raceCommands'
import { buildToolSubtypeOptionsByKind } from '@/lib/character/toolProficiencyChoices'
import { makeSourceTag } from '@/lib/provenance'
import { addGrant } from '@/lib/provenance/ledger'
import { emptyProvenance } from '@/store/characterStore'
import type { Feat5e, Item5e, Race5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

const resolveNoChoices = () => []
const emptyChoiceCatalog = {
  backgrounds: [],
  classes: [],
  feats: [],
  items: [],
  itemsBase: [],
  languages: [],
  optionalfeatures: [],
  races: [],
  spells: [],
}

describe('race commands', () => {
  test('a child skill overwrite replaces the parent choice and leaves its other grants intact', () => {
    const [parent] = parseRaces({
      race: [
        {
          name: 'Half-Elf',
          source: 'PHB',
          skillProficiencies: [{ any: 2, perception: true }],
          languageProficiencies: [{ anyStandard: 1 }],
          subraces: [
            {
              name: 'Drow Descent',
              source: 'SCAG',
              skillProficiencies: [{ any: 2 }],
              overwrite: { skillProficiencies: true },
            },
          ],
        },
      ],
    }) as Race5e[]
    const child = parent.subraces?.[0]
    expect(child).toBeDefined()
    const empty = makeCharacterFixture({ race: '', raceSource: '', originSystem: '2014' })
    const newSelection = applyRaceSelectionCommand(
      empty,
      empty.provenance,
      parent,
      child,
      0,
      resolveNoChoices,
    )
    const starting = applyCharacterCommandResult(
      empty,
      applyRaceSelectionCommand(empty, empty.provenance, parent, undefined, 0, resolveNoChoices),
    )
    const changed = applyCharacterCommandResult(
      starting,
      applySubraceSelectionCommand(starting, starting.provenance, parent, child, resolveNoChoices),
    )
    for (const ledger of [newSelection.provenanceUpdate, changed.provenance]) {
      expect(ledger.choices.filter((choice) => choice.domain === 'skills')).toEqual([
        expect.objectContaining({
          chooseCount: 2,
          sourceTag: expect.objectContaining({ sourceType: 'subrace' }),
        }),
      ])
      expect(ledger.proficiencies.skills.perception).toBeUndefined()
      expect(ledger.choices.filter((choice) => choice.domain === 'languages')).toHaveLength(1)
    }
    expect(changed.proficiencies.skills).not.toContain('perception')
    const restored = applySubraceSelectionCommand(
      changed,
      changed.provenance,
      parent,
      undefined,
      resolveNoChoices,
    )
    expect(restored.characterPatch.proficiencies?.skills).toContain('perception')
    expect(
      restored.provenanceUpdate.choices.filter((choice) => choice.domain === 'skills'),
    ).toEqual([
      expect.objectContaining({
        chooseCount: 2,
        sourceTag: expect.objectContaining({ sourceType: 'race' }),
      }),
    ])
  })

  test('a racial feat requires setup only when the current catalog can fulfill it', () => {
    const empty = makeCharacterFixture({ race: '', raceSource: '', originSystem: '2014' })
    const race: Race5e = { name: 'Custom Lineage', source: 'TCE', feats: [{ any: 1 }] }
    const feat: Feat5e = {
      name: 'Linguist',
      source: 'PHB',
      languageProficiencies: [{ any: 3 }],
    }
    const character = applyCharacterCommandResult(
      empty,
      applyRaceSelectionCommand(empty, empty.provenance, race, undefined, 0, resolveNoChoices),
    )
    const [choice] = character.provenance.choices.filter(({ domain }) => domain === 'feats')
    const selected = applyCharacterCommandResult(
      character,
      resolveFeatChoiceCommand(character, character.provenance, choice.id, feat),
    )
    const catalog = {
      ...emptyChoiceCatalog,
      feats: [feat],
      languages: [{ name: 'Common' }],
    }
    expect(getCreatorChoiceGroups(character, catalog, 'race').pendingChoices.has(choice.id)).toBe(
      true,
    )
    expect(getCreatorChoiceGroups(selected, catalog, 'race').pendingChoices.has(choice.id)).toBe(
      false,
    )
    expect(
      getCreatorChoiceGroups(
        selected,
        {
          ...catalog,
          languages: ['Common', 'Dwarvish', 'Elvish', 'Halfling'].map((name) => ({ name })),
        },
        'race',
      ).pendingChoices.has(choice.id),
    ).toBe(true)
  })

  test('a starting class weapon category covers earlier racial weapon picks and all options', () => {
    const race: Race5e = {
      name: 'Hobgoblin',
      source: 'VGM',
      weaponProficiencies: [
        { choose: { fromFilter: 'type=martial weapon|miscellaneous=mundane', count: 2 } },
      ],
    }
    const empty = makeCharacterFixture({ race: '', raceSource: '', originSystem: '2014' })
    const raceDraft = applyCharacterCommandResult(
      empty,
      applyRaceSelectionCommand(empty, empty.provenance, race, undefined, 0, () => [
        'Longsword',
        'Shortsword',
        'Longbow',
      ]),
    )
    const choice = raceDraft.provenance.choices.find(({ domain }) => domain === 'weapons')!
    const picked = applyCharacterCommandResult(
      raceDraft,
      resolveProficiencyChoiceCommand(
        raceDraft,
        raceDraft.provenance,
        'weapons',
        'Shortsword',
        true,
        choice.id,
      ),
    )
    const fighter = {
      name: 'Fighter',
      source: 'PHB',
      startingProficiencies: { weapons: ['martial'] },
    }
    const effective = {
      ...picked,
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 1 }],
      proficiencies: {
        ...picked.proficiencies,
        weapons: [...picked.proficiencies.weapons, 'martial'],
      },
      provenance: addGrant(
        picked.provenance,
        'weapons',
        'martial',
        makeSourceTag('class', 'Fighter', 'fixed', 'PHB'),
      ),
    }
    const items = (
      JSON.parse(readFileSync('resources/srd/data/items-base.json', 'utf8')).baseitem as Item5e[]
    ).filter(
      ({ source, name }) =>
        source === 'PHB' && ['Longsword', 'Shortsword', 'Longbow'].includes(name),
    )
    const catalog = { ...emptyChoiceCatalog, classes: [fighter], itemsBase: items }
    expect(getCreatorProficiencyOverlaps(picked, catalog, 'race', effective)).toMatchObject([
      { previous: 'Shortsword', options: [], grant: { sourceName: 'Fighter' } },
    ])
    const conflictedCatalog = {
      ...catalog,
      itemsBase: items.map((item) =>
        item.name === 'Shortsword' ? { ...item, sourceIdentityConflict: true } : item,
      ),
    }
    expect(getCreatorProficiencyOverlaps(picked, conflictedCatalog, 'race', effective)).toEqual([])
  })

  test('Creator replaces a racial Skilled pick and preserves its other picks and the background grant', () => {
    const race: Race5e = { name: 'Variant Human', source: 'PHB', feats: [{ any: 1 }] }
    const empty = makeCharacterFixture({ race: '', raceSource: '', originSystem: '2014' })
    const raceDraft = applyCharacterCommandResult(
      empty,
      applyRaceSelectionCommand(empty, empty.provenance, race, undefined, 0, resolveNoChoices),
    )
    const feat = (
      JSON.parse(readFileSync('tests/fixtures/skilledFeatSources.json', 'utf8')) as Feat5e[]
    ).find(({ source }) => source === 'PHB')!
    const choice = raceDraft.provenance.choices.find(({ domain }) => domain === 'feats')!
    const selected = applyCharacterCommandResult(
      raceDraft,
      resolveFeatChoiceCommand(raceDraft, raceDraft.provenance, choice.id, feat),
    )
    const picked = applyCharacterCommandResult(
      selected,
      commitFeatOptionsCommand(
        selected,
        selected.provenance,
        { name: feat.name, source: feat.source, provenanceChoiceId: choice.id },
        { skills: ['insight', 'perception', 'stealth'] },
      ),
    )
    const effective = {
      ...picked,
      provenance: addGrant(
        picked.provenance,
        'skills',
        'stealth',
        makeSourceTag('background', 'Criminal', 'fixed', 'PHB'),
      ),
    }
    const catalog = { ...emptyChoiceCatalog, feats: [feat] }
    const overlaps = getCreatorProficiencyOverlaps(picked, catalog, 'race', effective)
    expect(overlaps).toMatchObject([{ owner: 'Skilled', previous: 'stealth' }])
    const earlierRace = applyCharacterCommandResult(
      picked,
      commitFeatOptionsCommand(
        picked,
        picked.provenance,
        { name: feat.name, source: feat.source, provenanceChoiceId: choice.id },
        { skills: ['insight', 'perception', 'nature'] },
      ),
    )
    const retainedOrigin = {
      ...effective,
      proficiencies: {
        ...effective.proficiencies,
        skills: [...earlierRace.proficiencies.skills, 'stealth'],
      },
      provenance: addGrant(
        earlierRace.provenance,
        'skills',
        'stealth',
        makeSourceTag('background', 'Criminal', 'fixed', 'PHB'),
      ),
    }
    const revisited = getCreatorProficiencyOverlaps(picked, catalog, 'race', retainedOrigin)
    expect(revisited).toMatchObject([{ owner: 'Skilled', previous: 'stealth' }])
    expect(revisited[0].options).toContain('nature')
    const [overlap] = overlaps
    expect(overlap.options).toContain('survival')
    expect(overlap.options).not.toContain('insight')
    const result = replaceCreatorProficiencyChoices(
      effective,
      [{ ...overlap, replacement: 'survival' }],
      buildToolSubtypeOptionsByKind(catalog),
      [],
      { classes: [] },
      { feats: catalog.feats, languageRules: catalog, effectiveCharacter: (draft) => draft },
    )
    expect(result.provenanceUpdate.proficiencies.skills.stealth).toEqual([
      expect.objectContaining({ sourceName: 'Criminal', grantType: 'fixed' }),
    ])
    expect(
      result.provenanceUpdate.choices.find(({ id }) => id === choice.id)?.selectedRefs,
    ).toMatchObject([
      { name: 'Skilled', options: { skills: ['insight', 'perception', 'survival'] } },
    ])
  })

  test('Creator treats two fixed racial providers as one setup in overlap and replay', () => {
    const race: Race5e = { name: 'Variant Human', source: 'PHB', feats: [{ 'skilled|phb': true }] }
    const subrace: Race5e = { name: 'Trailborn', source: 'PHB', feats: [{ 'skilled|phb': true }] }
    const empty = makeCharacterFixture({ race: '', raceSource: '', originSystem: '2014' })
    const raceDraft = applyCharacterCommandResult(
      empty,
      applyRaceSelectionCommand(empty, empty.provenance, race, subrace, 0, resolveNoChoices),
    )
    const feat = (
      JSON.parse(readFileSync('tests/fixtures/skilledFeatSources.json', 'utf8')) as Feat5e[]
    ).find(({ source }) => source === 'PHB')!
    const configured = applyCharacterCommandResult(
      raceDraft,
      commitFeatOptionsCommand(
        raceDraft,
        raceDraft.provenance,
        { name: feat.name, source: feat.source, fixedGrant: true },
        { skills: ['insight', 'perception', 'stealth'] },
      ),
    )
    const complete = {
      ...configured,
      provenance: addGrant(
        configured.provenance,
        'skills',
        'stealth',
        makeSourceTag('background', 'Criminal', 'fixed', 'PHB'),
      ),
    }
    expect(configured.provenance.feats.skilled).toHaveLength(2)
    const rules = { ...emptyChoiceCatalog, feats: [feat] }
    expect(getCreatorProficiencyOverlaps(configured, rules, 'race', complete)).toMatchObject([
      { owner: 'Skilled', previous: 'stealth' },
    ])
    const result = synchronizeCreatorRaceChoices(
      complete,
      raceDraft,
      configured,
      { parentRace: race, subraceData: subrace, mergedRace: race, subraceIsNested: true },
      {
        feats: [feat],
        spells: [],
        lookups: {},
        languageRules: emptyChoiceCatalog,
        toolPools: buildToolSubtypeOptionsByKind(emptyChoiceCatalog),
        effectiveCharacter: (draft) => draft,
      },
    )
    expect(result.fixedFeatOptions?.['skilled|phb|']).toBeUndefined()
    expect(result.provenance.feats.skilled).toEqual(configured.provenance.feats.skilled)
    expect(result.provenance.proficiencies.skills.stealth).toEqual([
      expect.objectContaining({ sourceName: 'Criminal', grantType: 'fixed' }),
    ])
    expect(result.proficiencies.skills).toContain('stealth')
    expect(result.proficiencies.skills).not.toContain('perception')
  })

  test('an unmatched tool pick still uses its original source branch', () => {
    const owner = makeSourceTag('background', 'Urban Bounty Hunter', 'placeholder', 'SCAG')
    const choice = {
      id: 'background:tools:choose:0',
      sourceTag: owner,
      domain: 'tools' as const,
      chooseCount: 2,
      optionPool: ['gaming set', 'musical instrument', "thieves' tools"],
      selected: [],
      status: 'pending' as const,
    }
    const grant = makeSourceTag('class', 'Rogue', 'fixed', 'PHB')
    const overlaps: CreatorProficiencyOverlap[] = ['Lute', "Thieves' Tools"].map((previous) => ({
      id: previous,
      scope: 'background',
      choiceId: choice.id,
      domain: 'tools',
      owner: owner.sourceName,
      previous,
      grant,
      options: ['Flute'],
      tools: {
        choice,
        pools: {
          tool: ['Flute', 'Lute', "Thieves' Tools"],
          'musical instrument': ['Flute', 'Lute'],
          'gaming set': [],
          "artisan's tools": [],
        },
      },
    }))
    expect(getCreatorReplacementCount(overlaps)).toBe(1)
    expect(areCreatorReplacementsAvailable(overlaps, { Lute: 'Flute' })).toBe(true)
    expect(areCreatorReplacementsAvailable(overlaps, { "Thieves' Tools": 'Flute' })).toBe(false)
  })

  test('version selection replaces parent mechanics atomically and returning to the base restores them once', () => {
    const race = (
      parseRaces({
        race: [
          {
            name: 'Test Race',
            source: 'PHB',
            speed: 30,
            ability: [{ dex: 2 }],
            darkvision: 60,
            resist: ['fire'],
            skillProficiencies: [{ perception: true }],
            feats: [{ any: 1 }],
            additionalSpells: [{ innate: { 1: ['light'] } }],
            _versions: [
              {
                name: 'Test Race; Changed',
                source: 'HB',
                darkvision: null,
                resist: null,
                skillProficiencies: null,
                feats: null,
                additionalSpells: null,
              },
            ],
          },
        ],
      }) as Race5e[]
    )[0]
    const original = makeCharacterFixture({ race: '', raceSource: '' })
    const baseResult = applyRaceSelectionCommand(
      original,
      emptyProvenance(),
      race,
      undefined,
      0,
      resolveNoChoices,
    )
    const baseCharacter = { ...original, ...baseResult.characterPatch }
    const changed = applySubraceSelectionCommand(
      baseCharacter,
      baseResult.provenanceUpdate,
      race,
      race.subraces?.[0],
      resolveNoChoices,
    )
    expect(changed.characterPatch).toMatchObject({
      race: 'Test Race',
      raceSource: 'PHB',
      subrace: 'Changed',
      subraceSource: 'HB',
    })
    expect(changed.characterPatch.proficiencies?.skills).not.toContain('perception')
    expect(changed.characterPatch.visions).toBeUndefined()
    expect(changed.characterPatch.racialDefenses?.resist).toEqual({
      ownerType: 'subrace',
      values: [],
    })
    expect(changed.provenanceUpdate.abilityBonuses).toEqual([
      expect.objectContaining({
        ability: 'dexterity',
        value: 2,
        sourceTag: expect.objectContaining({ sourceType: 'subrace', sourceName: 'Changed' }),
      }),
    ])
    expect(changed.provenanceUpdate.proficiencies.skills.perception).toBeUndefined()
    expect(changed.provenanceUpdate.choices.filter((choice) => choice.domain === 'feats')).toEqual(
      [],
    )
    expect(changed.provenanceUpdate.spells.light).toBeUndefined()
    const restored = applySubraceSelectionCommand(
      { ...baseCharacter, ...changed.characterPatch },
      changed.provenanceUpdate,
      race,
      undefined,
      resolveNoChoices,
    )
    expect(restored.characterPatch.proficiencies?.skills).toContain('perception')
    expect(restored.characterPatch.visions).toEqual([{ type: 'darkvision', range: 60 }])
    expect(restored.characterPatch.racialDefenses?.resist).toEqual({
      ownerType: 'race',
      values: ['fire'],
    })
    expect(restored.provenanceUpdate.abilityBonuses).toEqual([
      expect.objectContaining({
        ability: 'dexterity',
        value: 2,
        sourceTag: expect.objectContaining({ sourceType: 'race' }),
      }),
    ])
  })

  test('applies identity, proficiencies, and traits in one result', () => {
    const character = makeCharacterFixture({ race: '', raceSource: '' })
    const race = {
      name: 'Elf',
      source: 'PHB',
      skillProficiencies: [{ perception: true }],
      languageProficiencies: [{ elvish: true }],
      darkvision: 60,
      resist: ['fire'],
      speed: 35,
    } as Race5e

    const result = applyRaceSelectionCommand(
      character,
      emptyProvenance(),
      race,
      undefined,
      0,
      resolveNoChoices,
    )

    expect(result.characterPatch.race).toBe('Elf')
    expect(result.characterPatch.raceSource).toBe('PHB')
    expect(result.characterPatch.proficiencies?.skills).toContain('perception')
    expect(result.characterPatch.proficiencies?.languages).toContain('elvish')
    expect(result.characterPatch.visions).toContainEqual({ type: 'darkvision', range: 60 })
    expect(result.characterPatch.racialDefenses?.resist).toEqual({
      ownerType: 'race',
      values: ['fire'],
    })
    expect(result.characterPatch.movement).toEqual({
      speeds: { walk: 35 },
      source: { kind: 'race', name: 'Elf', source: 'PHB' },
    })
  })

  test('subrace selection owns identity and resets race ASI choices', () => {
    const character = makeCharacterFixture({
      race: 'Dwarf',
      raceSource: 'PHB',
      raceAsiChoices: [['strength']],
    })
    const race = { name: 'Dwarf', source: 'PHB', darkvision: 60, speed: 25 } as Race5e
    const subrace = {
      name: 'Duergar',
      source: 'SCAG',
      darkvision: 120,
      speed: { walk: 30, climb: 30 },
    } as Race5e

    const result = applySubraceSelectionCommand(
      character,
      emptyProvenance(),
      race,
      subrace,
      resolveNoChoices,
    )

    expect(result.characterPatch.subrace).toBe('Duergar')
    expect(result.characterPatch.subraceSource).toBe('SCAG')
    expect(result.characterPatch.raceAsiChoices).toEqual([])
    expect(result.characterPatch.visions).toContainEqual({ type: 'darkvision', range: 120 })
    expect(result.characterPatch.movement).toMatchObject({
      speeds: { walk: 30, climb: 30 },
      source: { name: 'Duergar', source: 'SCAG' },
    })
  })

  test('allows a 2024 lineage selection before unrelated background choices are complete', () => {
    const character = makeCharacterFixture({
      originSystem: '2024',
      race: 'Elf',
      raceSource: 'XPHB',
      background: 'Sage',
      backgroundSource: 'XPHB',
    })
    const race = { name: 'Elf', source: 'XPHB' } as Race5e
    const lineage = {
      name: 'Drow Lineage',
      source: 'XPHB',
      ability: [{ dex: 2 }],
      feats: [{ any: 1 }],
      languageProficiencies: [{ elvish: true }],
    } as Race5e

    const result = applySubraceSelectionCommand(
      character,
      emptyProvenance(),
      race,
      lineage,
      resolveNoChoices,
    )

    expect(result.characterPatch.subrace).toBe('Drow Lineage')
    expect(result.provenanceUpdate.abilityBonuses).toEqual([])
    expect(result.provenanceUpdate.feats).toEqual({})
    expect(result.provenanceUpdate.proficiencies.languages.elvish).toBeUndefined()
  })

  test('race changes replace only racial base movement and preserve manual settings', () => {
    const character = makeCharacterFixture({
      race: 'Dwarf',
      raceSource: 'PHB',
      movement: {
        speeds: { walk: 25 },
        source: { kind: 'race', name: 'Dwarf', source: 'PHB' },
      },
      movementAdjustments: [
        {
          id: 'training',
          label: 'Training',
          mode: 'walk',
          amount: 5,
          sourceType: 'manual',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      movementOverrides: { swim: 20 },
    })

    const result = applyRaceSelectionCommand(
      character,
      emptyProvenance(),
      { name: 'Elf', source: 'PHB', speed: 30 } as Race5e,
      undefined,
      0,
      resolveNoChoices,
    )
    const updated = { ...character, ...result.characterPatch }

    expect(updated.movement).toMatchObject({
      speeds: { walk: 30 },
      source: { name: 'Elf', source: 'PHB' },
    })
    expect(updated.movementAdjustments).toEqual(character.movementAdjustments)
    expect(updated.movementOverrides).toEqual({ swim: 20 })
  })

  test('changing race retracts options owned by its feat choice', () => {
    const choiceId = 'variant-human-feat'
    const character = makeCharacterFixture({
      race: 'Variant Human',
      raceSource: 'PHB',
      proficiencies: {
        armor: [],
        weapons: [],
        tools: [],
        skills: ['arcana'],
        expertise: [],
        languages: [],
        savingThrows: [],
      },
    })
    const ledger = {
      ...emptyProvenance(),
      proficiencies: {
        ...emptyProvenance().proficiencies,
        skills: {
          arcana: [
            {
              ...makeSourceTag('feat', 'Skill Expert', 'choice', 'TCE'),
              grantVariant: `choice:${choiceId}`,
            },
          ],
        },
      },
      choices: [
        {
          id: choiceId,
          domain: 'feats' as const,
          sourceTag: makeSourceTag('race', 'Variant Human', 'placeholder', 'PHB'),
          chooseCount: 1,
          optionPool: [],
          selected: ['Skill Expert'],
          selectedRefs: [{ name: 'Skill Expert', source: 'TCE', options: { skills: ['Arcana'] } }],
          status: 'resolved' as const,
        },
      ],
    }

    const result = applyRaceSelectionCommand(
      character,
      ledger,
      { name: 'Elf', source: 'PHB' } as Race5e,
      undefined,
      0,
      resolveNoChoices,
    )

    expect(result.characterPatch.proficiencies?.skills).toEqual([])
    expect(result.characterPatch.proficiencies?.expertise).toEqual([])
    expect(result.provenanceUpdate.proficiencies.skills.arcana).toBeUndefined()
  })

  test.each([
    false,
    true,
  ])("race removal retains another printing's feat follow-up (overlap: %s)", (overlap) => {
    const choice = (id: string, source: string) => ({
      id,
      domain: 'feats' as const,
      sourceTag: makeSourceTag('race', 'Parent', 'placeholder', source),
      chooseCount: 1,
      optionPool: [],
      selected: ['Skill Expert'],
      selectedRefs: [{ name: 'Skill Expert', source: 'TCE', options: { skills: ['Arcana'] } }],
      status: 'resolved' as const,
    })
    const foreign = choice('foreign-feat', 'OTHER')
    const selected = choice('selected-feat', 'PHB')
    const featTag = (id: string) => ({
      ...makeSourceTag('feat', 'Skill Expert', 'choice', 'TCE'),
      grantVariant: `choice:${id}`,
    })
    const character = makeCharacterFixture({ race: 'Parent', raceSource: 'PHB' })
    character.proficiencies.skills = ['arcana']
    const ledger = emptyProvenance()
    ledger.choices = overlap ? [foreign, selected] : [foreign]
    ledger.proficiencies.skills.arcana = overlap
      ? [featTag(foreign.id), featTag(selected.id)]
      : [featTag(foreign.id)]
    const before = structuredClone(ledger)
    const result = applyRaceSelectionCommand(
      character,
      ledger,
      { name: 'Replacement', source: 'PHB' } as Race5e,
      undefined,
      0,
      resolveNoChoices,
    )
    expect(result.characterPatch.proficiencies!.skills).toEqual(['arcana'])
    expect(result.provenanceUpdate.choices.filter((record) => record.domain === 'feats')).toEqual([
      foreign,
    ])
    expect(result.provenanceUpdate.proficiencies.skills.arcana).toEqual([featTag(foreign.id)])
    expect(ledger).toEqual(before)
  })
})
