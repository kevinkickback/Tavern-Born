import { describe, expect, test } from 'vitest'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { managedClassSpellId } from '@/lib/character/managedClassSpellIdentity'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import { makeSourceTag } from '@/lib/provenance'
import { getCharacterReadiness } from '@/lib/readiness/characterReadiness'
import { validateClassChoices } from '@/lib/readiness/classReadiness'
import type { Background5e, Class5e, Feat5e, Item5e, Race5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassCastingLayer } from '../fixtures/classCastingFixtures'
import {
  authorManagedClassSpellFixture,
  makeManagedClassSpellFixtures,
} from '../fixtures/managedClassSpellFixtures'

describe('getCharacterReadiness', () => {
  test('treats an unfinished subclass companion as a required class-page choice', () => {
    const companionChoice = {
      id: 'class:ranger|phb|subclass:beast-master|phb|choice:companion|3',
      label: 'Companion',
      kind: 'creature' as const,
      owner: {
        type: 'subclass' as const,
        name: 'Ranger',
        source: 'PHB',
        subclassName: 'Beast Master',
        subclassSource: 'PHB',
      },
      level: 3,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: [0, 0, ...Array(18).fill(1)],
      options: [],
      optionFilter: { entityType: 'creature' as const, creatureTypes: ['beast'] },
      repeatable: false,
      replacement: { cadence: 'never' as const },
      source: { kind: 'class-feature-options' as const, field: 'fixture' },
    }
    const ranger = {
      name: 'Ranger',
      source: 'PHB',
      hd: { faces: 10 },
      normalizedRules: {
        resources: [],
        asiLevels: [],
        ritualCasting: false,
        choices: [],
        choiceDiagnostics: [],
      },
      subclasses: [
        {
          name: 'Beast Master',
          shortName: 'Beast Master',
          source: 'PHB',
          className: 'Ranger',
          classSource: 'PHB',
          normalizedRules: {
            resources: [],
            asiLevels: [],
            ritualCasting: false,
            choices: [companionChoice],
            choiceDiagnostics: [],
          },
        },
      ],
    } as Class5e
    const character = makeCharacterFixture({
      classProgression: [
        {
          name: 'Ranger',
          source: 'PHB',
          levels: 3,
          subclass: 'Beast Master',
          subclassSource: 'PHB',
        },
      ],
      classChoiceSelections: [],
    })
    const calculation = createCharacterCalculationContext(character, {
      classesByKey: { 'Ranger|PHB': ranger },
    })

    const issueId = `class-choice:${companionChoice.id}`
    const readiness = getCharacterReadiness(character, { calculation })
    expect(readiness.blockingIssues.find(({ id }) => id === issueId)).toMatchObject({
      section: 'class',
      navigationTarget: expect.stringMatching(/^\/build\/class\?/),
    })
    expect(readiness.recommendations.some(({ id }) => id === issueId)).toBe(false)
  })

  test('does not count an unresolved explicit class option as eligible', () => {
    const primalCompanion = {
      id: 'class:ranger|phb|choice:primal-companion|3',
      label: 'Primal Companion',
      kind: 'subclass-feature' as const,
      owner: { type: 'class' as const, name: 'Ranger', source: 'PHB' },
      level: 3,
      minimumSelections: 1,
      maximumSelections: 1,
      selectionCountByLevel: [0, 0, ...Array(18).fill(1)],
      options: [
        { entityType: 'subclassFeature' as const, name: 'Beast of the Land', source: 'TCE' },
      ],
      repeatable: false,
      replacement: { cadence: 'never' as const },
      source: { kind: 'class-feature-options' as const, field: 'fixture' },
    }
    const ranger = {
      name: 'Ranger',
      source: 'PHB',
      hd: { faces: 10 },
      normalizedRules: {
        resources: [],
        asiLevels: [],
        ritualCasting: false,
        choices: [primalCompanion],
        choiceDiagnostics: [],
      },
    } as Class5e
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Ranger', source: 'PHB', levels: 3 }],
      classChoiceSelections: [
        {
          choiceId: primalCompanion.id,
          label: primalCompanion.label,
          kind: primalCompanion.kind,
          className: 'Ranger',
          classSource: 'PHB',
          classLevel: 3,
          selected: [
            {
              entityType: 'subclassFeature',
              name: 'Beast of the Land',
              source: 'TCE',
              slotLevel: 3,
            },
          ],
        },
      ],
    })
    const calculation = createCharacterCalculationContext(character, {
      classesByKey: { 'Ranger|PHB': ranger },
    })

    const issues = validateClassChoices(character, calculation, {
      classFeatures: [],
      subclassFeatures: [],
      creatures: [],
      feats: [],
      items: [],
      itemsBase: [],
      itemMasteries: [],
      optionalFeatures: [],
      itemPropertyByAbbr: {},
      itemTypeByAbbr: {},
      weaponProficiencies: [],
    })

    expect(issues.map((issue) => issue.id)).toContain(`class-choice:${primalCompanion.id}`)
    expect(
      issues.find((issue) => issue.id === `class-choice:${primalCompanion.id}`)?.explanation,
    ).toBe('Ranger: choose 1 selection; 0 chosen.')
  })

  test('validates point-buy against allocated scores when a feat grants an ability bonus', () => {
    const character = makeCharacterFixture({
      variantRules: { abilityScoreMethod: 'point-buy' },
      abilityScores: {
        strength: 15,
        dexterity: 15,
        constitution: 15,
        intelligence: 8,
        wisdom: 8,
        charisma: 8,
      },
      provenance: {
        ...makeCharacterFixture().provenance!,
        abilityBonuses: [
          {
            ability: 'intelligence',
            value: 1,
            sourceTag: makeSourceTag('feat', 'Skill Expert', 'choice', 'TCE'),
          },
        ],
      },
    })

    const result = getCharacterReadiness(character)

    expect(result.blockingIssues.map((issue) => issue.id)).not.toContain('ability-scores:point-buy')
  })

  test('returns stable navigation issues for an incomplete draft without game data', () => {
    const character = makeCharacterFixture({
      name: '',
      race: '',
      classProgression: [],
      background: '',
      variantRules: {},
      portrait: undefined,
    })

    const result = getCharacterReadiness(character)

    expect(result.status).toBe('incomplete')
    expect(result.blockingIssues.map((entry) => entry.id)).toEqual([
      'identity:name',
      'identity:race',
      'identity:class',
      'identity:background',
      'rules:ability-score-method',
    ])
    expect(result.issues.find((entry) => entry.id === 'identity:race')?.navigationTarget).toBe(
      '/build/race',
    )
    expect(result.recommendations.map((entry) => entry.id)).toEqual(['portrait:missing'])
  })

  test('validates structured origin, subclass, class-choice, ASI, and provenance requirements', () => {
    const testRace = {
      name: 'Test Race',
      source: 'TEST',
      ability: [{ choose: { count: 1, amount: 2, from: ['str', 'dex'] } }],
    } as Race5e
    const testClass = {
      name: 'Test Class',
      source: 'TEST',
      hd: { faces: 8 },
      subclasses: [
        { name: 'Test Path', shortName: 'Test Path', source: 'TEST', className: 'Test Class' },
      ],
      classFeatureRefs: [
        {
          ref: 'Test Choice Level|Test Class|TEST|1|TEST',
          name: 'Test Choice Level',
          className: 'Test Class',
          level: 1,
          gainSubclassFeature: true,
        },
      ],
      normalizedRules: {
        resources: [],
        asiLevels: [1],
        ritualCasting: false,
        choiceDiagnostics: [],
        choices: [
          {
            id: 'test-choice',
            label: 'Test Choice',
            kind: 'class-feature',
            owner: { type: 'class', name: 'Test Class', source: 'TEST' },
            level: 1,
            minimumSelections: 1,
            maximumSelections: 1,
            selectionCountByLevel: Array.from({ length: 20 }, () => 1),
            options: [{ entityType: 'classFeature', name: 'Test Option', source: 'TEST' }],
            repeatable: false,
            replacement: { cadence: 'never' },
            source: { kind: 'class-feature-options', field: 'test' },
          },
        ],
      },
    } as Class5e
    const character = makeCharacterFixture({
      name: 'Test Character',
      race: testRace.name,
      raceSource: testRace.source,
      classProgression: [{ name: testClass.name, source: testClass.source, levels: 1 }],
      background: 'Test Background',
      backgroundSource: 'TEST',
      raceAsiChoices: [],
      asiChoices: [],
      classChoiceSelections: [],
      provenance: {
        ...makeCharacterFixture().provenance!,
        choices: [
          {
            id: 'test-skill-choice',
            domain: 'skills',
            sourceTag: {
              sourceType: 'race',
              sourceName: testRace.name,
              sourceRef: testRace.source,
              grantType: 'choice',
              label: 'Test skill choice',
            },
            chooseCount: 1,
            optionPool: ['test skill'],
            selected: [],
            status: 'pending',
          },
        ],
      },
    })
    const calculation = createCharacterCalculationContext(character, {
      racesByKey: { [`${testRace.name}|${testRace.source}`]: testRace },
      classesByKey: { [`${testClass.name}|${testClass.source}`]: testClass },
      backgroundsByKey: { 'Test Background|TEST': { name: 'Test Background', source: 'TEST' } },
    })

    const result = getCharacterReadiness(character, { calculation })

    expect(result.blockingIssues.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([
        'race:ability-choice:0',
        'choice:test-skill-choice',
        'class:subclass:Test Class|TEST',
        'class-choice:test-choice',
        'class:asi:Test Class|TEST:1',
      ]),
    )
    expect(
      result.issues.find((entry) => entry.id === 'race:ability-choice:0')?.navigationTarget,
    ).toBe('/build/ability-scores')
    const classChoiceTarget = result.issues.find(
      (entry) => entry.id === 'class-choice:test-choice',
    )?.navigationTarget
    expect(classChoiceTarget).toBeTruthy()
    const classChoiceParams = new URL(classChoiceTarget!, 'https://tavern-born.test').searchParams
    expect(classChoiceParams.get('class')).toBe('Test Class|TEST')
    expect(classChoiceParams.get('level')).toBe('1')
    expect(classChoiceParams.get('choice')).toBe('test-choice')
    for (const issueId of ['class:subclass:Test Class|TEST', 'class:asi:Test Class|TEST:1']) {
      const target = result.issues.find((entry) => entry.id === issueId)?.navigationTarget
      const params = new URL(target!, 'https://tavern-born.test').searchParams
      expect(params.get('class')).toBe('Test Class|TEST')
      expect(params.get('level')).toBe('1')
    }
  })

  test('routes revised background ability choices to the canonical ability-score editor', () => {
    const testRace = { name: 'Test Race', source: 'TEST' } as Race5e
    const testBackground = {
      name: 'Test Background',
      source: 'TEST',
      ability: [
        {
          choose: {
            weighted: { from: ['str', 'dex', 'con'], weights: [2, 1] },
          },
        },
      ],
    } as Background5e
    const character = makeCharacterFixture({
      originSystem: '2024',
      race: testRace.name,
      raceSource: testRace.source,
      background: testBackground.name,
      backgroundSource: testBackground.source,
      backgroundAsiChoices: [],
    })
    const calculation = createCharacterCalculationContext(character, {
      racesByKey: { 'Test Race|TEST': testRace },
      backgroundsByKey: { 'Test Background|TEST': testBackground },
    })

    const result = getCharacterReadiness(character, { calculation })

    expect(
      result.issues.find((entry) => entry.id === 'background:ability-choices')?.navigationTarget,
    ).toBe('/build/ability-scores')
  })

  test('normalizes abbreviated origin ability choices before checking readiness', () => {
    const testRace = {
      name: 'Test Race',
      source: 'TEST',
      ability: [{ choose: { count: 1, amount: 2, from: ['str', 'dex'] } }],
    } as Race5e
    const testBackground = {
      name: 'Test Background',
      source: 'TEST',
      ability: [
        {
          choose: {
            weighted: { from: ['str', 'dex', 'con'], weights: [2, 1] },
          },
        },
      ],
    } as Background5e
    const character = makeCharacterFixture({
      originSystem: '2024',
      race: testRace.name,
      raceSource: testRace.source,
      background: testBackground.name,
      backgroundSource: testBackground.source,
      raceAsiChoices: [['STR']],
      backgroundAsiBlockIndex: 0,
      backgroundAsiChoices: ['DEX', 'constitution'],
    })
    const calculation = createCharacterCalculationContext(character, {
      racesByKey: { 'Test Race|TEST': testRace },
      backgroundsByKey: { 'Test Background|TEST': testBackground },
    })

    const result = getCharacterReadiness(character, { calculation })

    expect(result.issues.map((issue) => issue.id)).not.toContain('race:ability-choice:0')
    expect(result.issues.map((issue) => issue.id)).not.toContain('background:ability-choices')
  })

  test('rejects duplicate race ability choices across separate choice blocks', () => {
    const testRace = {
      name: 'Test Race',
      source: 'TEST',
      ability: [
        { choose: { count: 1, amount: 2, from: ['str', 'dex'] } },
        { choose: { count: 1, amount: 1, from: ['str', 'dex'] } },
      ],
    } as Race5e
    const character = buildInitialCharacter(
      {
        initial: makeCharacterFixture(),
        race: testRace,
        raceAsiChoices: [['str'], ['str']],
      },
      new Map(),
      () => [],
    )
    const calculation = createCharacterCalculationContext(character, {
      racesByKey: { 'Test Race|TEST': testRace },
    })

    const result = getCharacterReadiness(character, { calculation })

    expect(result.issues.map((issue) => issue.id)).not.toContain('race:ability-choice:0')
    expect(result.issues.map((issue) => issue.id)).toContain('race:ability-choice:1')
  })

  test('does not count abbreviated and full ability names as different choices', () => {
    const testBackground = {
      name: 'Test Background',
      source: 'TEST',
      ability: [
        {
          choose: {
            weighted: { from: ['str', 'dex', 'con'], weights: [2, 1] },
          },
        },
      ],
    } as Background5e
    const character = makeCharacterFixture({
      originSystem: '2024',
      background: testBackground.name,
      backgroundSource: testBackground.source,
      backgroundAsiBlockIndex: 0,
      backgroundAsiChoices: ['str', 'strength'],
    })
    const calculation = createCharacterCalculationContext(character, {
      backgroundsByKey: { 'Test Background|TEST': testBackground },
    })

    expect(
      getCharacterReadiness(character, { calculation }).issues.map((issue) => issue.id),
    ).toContain('background:ability-choices')
  })

  test('treats a stored class choice outside its current eligibility rules as incomplete', () => {
    const testClass = {
      name: 'Test Barbarian',
      source: 'TEST',
      hd: { faces: 12 },
      normalizedRules: {
        resources: [],
        asiLevels: [],
        ritualCasting: false,
        choiceDiagnostics: [],
        choices: [
          {
            id: 'test-mastery-choice',
            label: 'Weapon Mastery',
            kind: 'item',
            owner: { type: 'class', name: 'Test Barbarian', source: 'TEST' },
            level: 1,
            minimumSelections: 1,
            maximumSelections: 1,
            selectionCountByLevel: Array.from({ length: 20 }, () => 1),
            options: [],
            optionFilter: {
              entityType: 'item',
              itemTypes: ['simple weapon', 'martial weapon'],
              weaponRanges: ['melee'],
              requiresMastery: true,
            },
            repeatable: false,
            replacement: { cadence: 'long-rest', maximumPerEvent: 1 },
            source: { kind: 'class-feature-options', field: 'test' },
          },
        ],
      },
    } as Class5e
    const character = makeCharacterFixture({
      classProgression: [{ name: testClass.name, source: testClass.source, levels: 1 }],
      classChoiceSelections: [
        {
          choiceId: 'test-mastery-choice',
          label: 'Weapon Mastery',
          kind: 'item',
          className: testClass.name,
          classSource: testClass.source,
          classLevel: 1,
          selected: [{ entityType: 'item', name: 'Test Bow', source: 'TEST', slotLevel: 1 }],
        },
      ],
    })
    const calculation = createCharacterCalculationContext(character, {
      classesByKey: { [`${testClass.name}|${testClass.source}`]: testClass },
    })
    const testBow = {
      name: 'Test Bow',
      source: 'TEST',
      type: 'R',
      weaponCategory: 'martial',
      mastery: ['Vex|TEST'],
    } as Item5e

    const result = getCharacterReadiness(character, {
      calculation,
      classChoiceCatalogs: {
        classFeatures: [],
        subclassFeatures: [],
        creatures: [],
        feats: [],
        items: [],
        itemsBase: [testBow],
        itemMasteries: [],
        optionalFeatures: [],
        itemPropertyByAbbr: {},
        itemTypeByAbbr: {},
        weaponProficiencies: ['martial weapons'],
      },
    })

    expect(result.blockingIssues.map((entry) => entry.id)).toContain(
      'class-choice:test-mastery-choice',
    )
  })

  test('distinguishes optional recommendations from blockers for a complete data-driven character', () => {
    const testRace = { name: 'Test Race', source: 'TEST' } as Race5e
    const testClass = {
      name: 'Test Class',
      source: 'TEST',
      hd: { faces: 8 },
      normalizedRules: {
        resources: [],
        asiLevels: [],
        ritualCasting: false,
        choices: [],
        choiceDiagnostics: [],
      },
    } as Class5e
    const character = buildInitialCharacter(
      {
        initial: makeCharacterFixture({
          name: 'Test Character',
          race: testRace.name,
          raceSource: testRace.source,
          classProgression: [{ name: testClass.name, source: testClass.source, levels: 1 }],
          background: 'Test Background',
          backgroundSource: 'TEST',
          portrait: undefined,
          variantRules: { abilityScoreMethod: 'standard-array' },
          abilityScores: {
            strength: 15,
            dexterity: 14,
            constitution: 13,
            intelligence: 12,
            wisdom: 10,
            charisma: 8,
          },
        }),
        race: testRace,
        raceAsiChoices: [['strength'], ['dexterity']],
      },
      new Map(),
      () => [],
    )
    const calculation = createCharacterCalculationContext(character, {
      racesByKey: { [`${testRace.name}|${testRace.source}`]: testRace },
      classesByKey: { [`${testClass.name}|${testClass.source}`]: testClass },
      backgroundsByKey: { 'Test Background|TEST': { name: 'Test Background', source: 'TEST' } },
    })

    const result = getCharacterReadiness(character, { calculation })

    expect(result.blockingIssues).toEqual([])
    expect(result.status).toBe('ready')
    expect(result.recommendations.map((entry) => entry.id)).toEqual(['portrait:missing'])
  })

  test('reports missing content records and unresolved equipment without discarding the draft', () => {
    const character = makeCharacterFixture({
      name: 'Test Character',
      race: 'Missing Race',
      raceSource: 'TEST',
      classProgression: [{ name: 'Missing Class', source: 'TEST', levels: 1 }],
      background: 'Missing Background',
      backgroundSource: 'TEST',
      variantRules: { abilityScoreMethod: 'standard-array' },
      abilityScores: {
        strength: 15,
        dexterity: 14,
        constitution: 13,
        intelligence: 12,
        wisdom: 10,
        charisma: 8,
      },
      equipment: [
        {
          id: 'test-item',
          name: 'Missing Item',
          type: 'G',
          quantity: 1,
          equipped: false,
          _unresolved: true,
        },
      ],
    })
    const calculation = createCharacterCalculationContext(character, {})

    const result = getCharacterReadiness(character, { calculation })

    expect(result.blockingIssues.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([
        'source:race:Missing Race|TEST',
        'source:background:Missing Background|TEST',
        'source:class:Missing Class|TEST',
        'equipment:unresolved:test-item',
      ]),
    )
    expect(character.race).toBe('Missing Race')
    expect(character.equipment).toHaveLength(1)
  })

  test('requires structured feat setup when the selected feat declares follow-up choices', () => {
    const character = makeCharacterFixture({
      feats: [
        {
          id: 'test-feat-instance',
          name: 'Test Feat',
          source: 'TEST',
          description: '',
        },
      ],
    })
    const feat = {
      name: 'Test Feat',
      source: 'TEST',
      ability: [{ choose: { count: 1, amount: 1, from: ['str', 'dex'] } }],
    } as Feat5e

    const result = getCharacterReadiness(character, {
      featsByKey: { 'Test Feat|TEST': feat },
    })

    expect(result.blockingIssues.map((entry) => entry.id)).toContain('feat:setup:Test Feat|TEST::')
  })

  test('requires setup for class, provenance-choice, and fixed feat grants', () => {
    const feat = {
      name: 'Test Feat',
      source: 'TEST',
      ability: [{ choose: { count: 1, amount: 1, from: ['str', 'dex'] } }],
    } as Feat5e
    const fixedTag = {
      ...makeSourceTag('background', 'Test Background', 'fixed', 'TEST'),
      grantSource: 'TEST',
    }
    const character = makeCharacterFixture({
      classFeatChoices: [
        {
          id: 'fighter-test-feat',
          className: 'Fighter',
          classSource: 'TEST',
          progressionName: 'Test Progression',
          categories: ['TEST'],
          feats: [
            {
              id: 'class-test-feat',
              name: 'Test Feat',
              source: 'TEST',
              description: '',
              className: 'Fighter',
              classSource: 'TEST',
              classLevel: 1,
            },
          ],
        },
      ],
      provenance: {
        ...makeCharacterFixture().provenance!,
        feats: { 'test feat': [fixedTag] },
        choices: [
          {
            id: 'race-test-feat',
            domain: 'feats',
            sourceTag: makeSourceTag('race', 'Test Race', 'placeholder', 'TEST'),
            chooseCount: 1,
            optionPool: [],
            selected: ['Test Feat'],
            selectedRefs: [{ name: 'Test Feat', source: 'TEST' }],
            status: 'resolved',
          },
        ],
      },
    })

    const result = getCharacterReadiness(character, {
      featsByKey: { 'Test Feat|TEST': feat },
    })
    const featIssueIds = result.blockingIssues
      .map((issue) => issue.id)
      .filter((id) => id.startsWith('feat:setup:Test Feat|TEST:'))

    expect(featIssueIds).toHaveLength(3)
    expect(featIssueIds).toEqual(
      expect.arrayContaining([
        expect.stringContaining('class:fighter-test-feat'),
        expect.stringContaining('choice:race-test-feat'),
        expect.stringContaining('fixed:background:Test Background:'),
      ]),
    )
  })

  test('groups Artificer class proficiencies and earned choices under one exact source', () => {
    const data = makeClassCastingLayer('class/class-artificer.json')
    const entry = { name: 'Artificer', source: 'TCE', levels: 6 }
    const artificer = data.classes.find(
      ({ name, source }) => name === entry.name && source === entry.source,
    )!
    const character = buildInitialCharacter(
      {
        initial: makeCharacterFixture({
          classProgression: [entry],
          allowedSources: ['PHB', 'TCE'],
        }),
        classEntity: artificer,
      },
      new Map(),
      () => [],
    )
    const calculation = createCharacterCalculationContext(character, buildGameDataLookups(data))
    const baseChoices = getCharacterReadiness(character, {
      calculation,
      includeBuildChoices: true,
    }).buildChoices!.filter(({ source }) => source === 'Artificer (TCE)')
    expect(baseChoices.map(({ type }) => type)).toEqual(
      expect.arrayContaining(['Skill Proficiencies', 'Tool Proficiencies', 'Features', 'Spells']),
    )
    expect(new Set(baseChoices.map(({ sourceKey }) => sourceKey)).size).toBe(1)
    expect(new Set(baseChoices.map(({ sourceHeading }) => sourceHeading))).toEqual(
      new Set(['Class: Artificer']),
    )
  })

  test('reports finite earned choices and an exact unavailable saved target', () => {
    const fixture = makeManagedClassSpellFixtures()
    const initial = makeCharacterFixture({
      classProgression: [{ name: 'Bard', source: 'PHB', levels: 1 }],
    })
    const character = authorManagedClassSpellFixture(initial, fixture, [
      {
        owner: initial.classProgression[0],
        domain: 'class-cantrip',
        gain: 1,
        targets: [{ name: 'Light', source: 'PHB' }],
      },
    ])
    const primary = { ...fixture.lookups, spellsByKey: {} }
    const calculation = createCharacterCalculationContext(character, primary, fixture.lookups)
    const result = getCharacterReadiness(character, { calculation, spellsByKey: {} })
    const slots = getManagedClassSpellSlots(character.classProgression[0])
    const cantrip = slots.find((slot) => slot[1] === 'class-cantrip')!
    const known = slots.find((slot) => slot[1] === 'class-known')!
    expect(
      result.blockingIssues.filter((issue) => issue.section === 'spells').map((issue) => issue.id),
    ).toEqual([
      'spells:managed:' + managedClassSpellId(cantrip),
      'spells:managed:' + managedClassSpellId(known),
    ])
    expect(
      result.blockingIssues.find(
        (issue) => issue.id === 'spells:managed:' + managedClassSpellId(cantrip),
      )?.explanation,
    ).toContain('Light (PHB): Restore the exact selected spell printing.')
    expect(characterPersistenceSchema.safeParse(character).success).toBe(true)
    expect(character.managedClassSpellChoices).toHaveLength(1)
  })

  test('derives the missing class profile for a 2014 Arcane Trickster', () => {
    const fixture = makeManagedClassSpellFixtures()
    const character = makeCharacterFixture({
      classProgression: [
        {
          name: 'Rogue',
          source: 'PHB',
          levels: 3,
          subclass: 'Arcane Trickster',
          subclassSource: 'PHB',
        },
      ],
    })
    const calculation = createCharacterCalculationContext(character, fixture.lookups)
    const result = getCharacterReadiness(character, { calculation })
    const issues = result.blockingIssues.filter((issue) => issue.section === 'spells')
    const slots = getManagedClassSpellSlots(character.classProgression[0])
    expect(issues.map((issue) => issue.id)).toEqual([
      'spells:managed:' + managedClassSpellId(slots.find((slot) => slot[1] === 'class-cantrip')!),
      'spells:managed:' + managedClassSpellId(slots.find((slot) => slot[1] === 'class-known')!),
    ])
    expect(issues.map((issue) => issue.explanation)).toEqual([
      '2 choices are earned here; 0 are active.',
      '3 choices are earned here; 0 are active.',
    ])
    for (const issue of issues) {
      const target = new URL(issue.navigationTarget, 'https://tavern-born.test')
      expect(target.pathname).toBe('/build/class')
      expect(target.searchParams.get('class')).toBe('Rogue|PHB')
      expect(target.searchParams.get('level')).toBe('3')
    }
    expect(issues.some((issue) => issue.id === 'spells:profile:class:Rogue|PHB')).toBe(false)
  })

  test('blocks readiness when the selected subclass printing cannot be resolved', () => {
    const rogue = {
      name: 'Rogue',
      source: 'PHB',
      hd: { faces: 8 },
      subclasses: [
        {
          name: 'Arcane Trickster',
          shortName: 'Arcane Trickster',
          source: 'PHB',
          className: 'Rogue',
          classSource: 'PHB',
        },
      ],
    } as Class5e
    const character = makeCharacterFixture({
      classProgression: [
        {
          name: 'Rogue',
          source: 'PHB',
          levels: 3,
          subclass: 'Arcane Trickster',
          subclassSource: 'XPHB',
        },
      ],
    })
    const calculation = createCharacterCalculationContext(character, {
      classesByKey: { 'Rogue|PHB': rogue },
    })

    const result = getCharacterReadiness(character, { calculation })
    const issue = result.blockingIssues.find((entry) => entry.id === 'class:subclass:Rogue|PHB')

    expect(issue).toMatchObject({
      title: 'Restore Arcane Trickster',
      explanation: 'The selected subclass cannot be resolved from its exact sourcebook printing.',
    })
    expect(issue?.navigationTarget).toContain('class=Rogue%7CPHB')
    const selected = {
      ...character,
      classProgression: [{ ...character.classProgression[0], subclassSource: 'HarborHB' }],
    }
    const sourceCatalog = [
      {
        abbreviation: 'HarborHB',
        name: 'Harbor subclasses',
        group: 'homebrew',
        homebrewInternal: true as const,
      },
    ]
    const sourceIssues = (classesByKey: Record<string, Class5e>) =>
      getCharacterReadiness(selected, {
        calculation: createCharacterCalculationContext(selected, { classesByKey, sourceCatalog }),
      }).blockingIssues.filter(({ id }) => id.startsWith('source:'))
    const missing = sourceIssues({ 'Rogue|PHB': rogue })
    expect(missing).toContainEqual(
      expect.objectContaining({
        title: 'Restore the source for Arcane Trickster (HarborHB)',
        navigationTarget: '/sources',
      }),
    )
    expect(missing.some(({ id }) => id.startsWith('source:class:'))).toBe(false)
    const restored = { ...rogue, subclasses: [{ ...rogue.subclasses![0], source: 'HarborHB' }] }
    expect(
      sourceIssues({ 'Rogue|PHB': restored }).some(({ id }) => id.startsWith('source:subclass:')),
    ).toBe(false)
    expect(sourceIssues({}).some(({ id }) => id.startsWith('source:class:'))).toBe(true)
  })

  test('matches selected spell references case-insensitively and by name-only compatibility', () => {
    const character = makeCharacterFixture({
      spells: {
        ...makeCharacterFixture().spells,
        spellProfiles: [
          {
            id: 'special:unrestricted',
            type: 'special',
            label: 'Bonus Spells',
            cantrips: [],
            spellsKnown: ['dispel magic', 'DISPEL MAGIC|PHB'],
            preparedSpells: [],
            alwaysPrepared: true,
          },
        ],
      },
    })
    const calculation = createCharacterCalculationContext(character, {})

    const result = getCharacterReadiness(character, {
      calculation,
      spellsByKey: {
        'Dispel Magic|PHB': {
          name: 'Dispel Magic',
          source: 'PHB',
          level: 3,
          school: 'A',
          time: [],
          range: { type: 'point', distance: { type: 'self' } },
          duration: [],
        },
      },
    })

    expect(result.blockingIssues.filter((issue) => issue.id.startsWith('source:spell:'))).toEqual(
      [],
    )
  })

  test('validates Wizard earned choices and current preparation capacity independently', () => {
    const fixture = makeManagedClassSpellFixtures()
    const initial = makeCharacterFixture({
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 1 }],
      abilityScores: { ...makeCharacterFixture().abilityScores, intelligence: 16 },
    })
    const owner = initial.classProgression[0]
    const cantrips = {
      owner,
      domain: 'class-cantrip' as const,
      gain: 1,
      targets: ['Fire Bolt', 'Mage Hand', 'Ray of Frost'].map((name) => ({ name, source: 'PHB' })),
    }
    const names = [
      'Burning Hands',
      'Mage Armor',
      'Magic Missile',
      'Sleep',
      'Detect Magic',
      'Shield',
    ]
    const book = (count: number) => ({
      owner,
      domain: 'class-spellbook' as const,
      gain: 1,
      targets: names.map((name, index) => ({
        name,
        source: 'PHB',
        ...(index < count ? { prepare: true as const } : {}),
      })),
    })
    const character = authorManagedClassSpellFixture(initial, fixture, [cantrips, book(4)])
    const calculation = createCharacterCalculationContext(character, fixture.lookups)
    expect(
      getCharacterReadiness(character, { calculation }).blockingIssues.filter(
        (issue) => issue.section === 'spells',
      ),
    ).toEqual([])
    expect(
      calculation.character.spells.spellProfiles.find((profile) => profile.className === 'Wizard')
        ?.preparedSpells,
    ).toHaveLength(4)
    expect(() => authorManagedClassSpellFixture(initial, fixture, [cantrips, book(5)])).toThrow(
      /preparation|prepared|capacity/i,
    )
    const lowerAbility = {
      ...character,
      abilityScores: { ...character.abilityScores, intelligence: 12 },
    }
    const reduced = createCharacterCalculationContext(lowerAbility, fixture.lookups)
    expect(
      reduced.character.spells.spellProfiles.find((profile) => profile.className === 'Wizard')
        ?.preparedSpells,
    ).toHaveLength(2)
    expect(lowerAbility.managedClassSpellChoices?.filter((choice) => choice.prepare)).toHaveLength(
      4,
    )
    expect(reduced.managedClassSpellStatuses.filter((row) => row.active)).toHaveLength(9)
    expect(characterPersistenceSchema.safeParse(lowerAbility).success).toBe(true)
  })
})
