import { expect, test } from 'vitest'
import { homebrewPrerequisites } from '@/lib/5etools/homebrewChoiceRules'
import { checkAllPrerequisites } from '@/lib/calculations/prerequisiteRules'
import { getFeatPrerequisiteEvidence } from '@/lib/character/featPrerequisiteEvidence'
import { getProficiencyPrerequisiteEvidence } from '@/lib/character/proficiencyPrerequisiteEvidence'
import { applyClassGrants } from '@/lib/provenance/applyClassGrants'
import {
  applyProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import { addGrant } from '@/lib/provenance/ledger'
import { makeSourceTag } from '@/lib/provenance/sourceLabels'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeRaceFixture } from '../fixtures/gameDataFixtures'

const evaluate = (
  prerequisite: NonNullable<Parameters<typeof checkAllPrerequisites>[0]['prerequisite']>,
  character: Parameters<typeof checkAllPrerequisites>[1],
) => checkAllPrerequisites({ prerequisite }, character)

test('native armor alternatives are OR, combined weapon/armor requirements are AND, and missing evidence stays unknown', () => {
  const actor = {
    progression: [],
    armorProficiencyCategories: new Set(['shield']),
    weaponProficiencyCategories: new Set(['martial']),
  }
  expect(evaluate([{ proficiency: [{ armor: 'medium' }, { armor: 'shield' }] }], actor).met).toBe(
    true,
  )
  expect(evaluate([{ proficiency: [{ armor: 'shield', weapon: 'martial' }] }], actor).met).toBe(
    true,
  )
  expect(evaluate([{ proficiency: [{ armor: 'shield', weapon: 'simple' }] }], actor).met).toBe(
    false,
  )
  expect(evaluate([{ proficiency: [{ armor: 'heavy' }] }], actor).met).toBe(false)
  expect(evaluate([{ proficiency: [{ armor: 'heavy' }] }], { progression: [] }).status).toBe(
    'unsupported',
  )
  expect(
    evaluate([{ proficiency: [{ armor: 'heavy' }, { armor: 'shield' }] }], {
      ...actor,
      unverifiedArmorProficiencyCategories: new Set(['heavy']),
    }).met,
  ).toBe(true)
  expect(
    homebrewPrerequisites.safeParse([{ proficiency: [{ armor: 'shield', weapon: 'martial' }] }])
      .success,
  ).toBe(true)
  expect(
    homebrewPrerequisites.safeParse([{ proficiency: [{ skill: ['athletics'] }] }]).success,
  ).toBe(false)
})

test('current class declarations control armor evidence and removing one provider retains an independent grant', () => {
  const actor = makeCharacterFixture()
  actor.proficiencies.armor = ['light armor', 'shields', 'heavy armor', 'flight armor']
  const tag = makeSourceTag('class', 'Fighter', 'fixed', 'PHB')
  for (const name of actor.proficiencies.armor)
    actor.provenance = addGrant(actor.provenance, 'armor', name, tag)
  const cls = makeClassFixture({
    name: 'Fighter',
    source: 'PHB',
    classFeatures: [],
    startingProficiencies: { armor: ['light', 'shield'] },
  })
  const catalogs = { classes: [cls], classFeatures: [], subclassFeatures: [] }
  expect(
    [...getProficiencyPrerequisiteEvidence(actor, catalogs).armorProficiencyCategories].sort(),
  ).toEqual(['light', 'shield'])
  expect(
    getProficiencyPrerequisiteEvidence(actor, { ...catalogs, classes: [] })
      .armorProficiencyCategories.size,
  ).toBe(0)
  expect(
    getProficiencyPrerequisiteEvidence(actor, {
      ...catalogs,
      classes: [],
    }).unverifiedArmorProficiencyCategories.has('light'),
  ).toBe(true)
  expect(
    getProficiencyPrerequisiteEvidence(actor, {
      ...catalogs,
      classes: [{ ...cls, startingProficiencies: {} }],
    }).armorProficiencyCategories.size,
  ).toBe(0)
  actor.provenance = addGrant(
    actor.provenance,
    'armor',
    'shields',
    makeSourceTag('manual', 'Independent training', 'fixed'),
  )
  expect([
    ...getProficiencyPrerequisiteEvidence(actor, { ...catalogs, classes: [] })
      .armorProficiencyCategories,
  ]).toEqual(['shield'])
  expect(
    [...getProficiencyPrerequisiteEvidence(actor, catalogs).armorProficiencyCategories].sort(),
  ).toEqual(['light', 'shield'])
})

test('historical evidence preserves initial training but does not invent multiclass gain order', () => {
  const fighter = makeClassFixture({
    name: 'Fighter',
    source: 'PHB',
    classFeatures: [],
    startingProficiencies: { armor: ['heavy', 'shield'] },
    multiclassing: { proficienciesGained: { armor: ['shield'] } },
  })
  const wizard = makeClassFixture({
    name: 'Wizard',
    source: 'PHB',
    classFeatures: [],
    startingProficiencies: {},
  })
  const actor = makeCharacterFixture({
    classProgression: [
      { name: 'Wizard', source: 'PHB', levels: 4 },
      { name: 'Fighter', source: 'PHB', levels: 1 },
    ],
  })
  actor.provenance = applyClassGrants(fighter, undefined, actor.provenance, {
    isMulticlassGrant: true,
  })
  actor.proficiencies.armor = ['shield']
  const catalogs = { classes: [fighter, wizard], classFeatures: [], subclassFeatures: [] }
  const progression = [actor.classProgression[0]]
  const uncertain = getFeatPrerequisiteEvidence(actor, catalogs, [], {
    progression,
    maximumLevel: 5,
  })
  expect(uncertain.armorProficiencyCategories?.has('shield')).toBe(false)
  expect(uncertain.unverifiedArmorProficiencyCategories?.has('shield')).toBe(true)
  expect(
    getFeatPrerequisiteEvidence(actor, catalogs, [], {
      progression,
      maximumLevel: 4,
    }).unverifiedArmorProficiencyCategories?.has('shield'),
  ).toBe(false)
  expect(
    getProficiencyPrerequisiteEvidence(actor, catalogs).armorProficiencyCategories.has('shield'),
  ).toBe(true)
  actor.initialClass = { name: 'Fighter', source: 'PHB' }
  actor.provenance = applyClassGrants(fighter, undefined, actor.provenance)
  actor.proficiencies.armor.push('heavy')
  expect(
    getProficiencyPrerequisiteEvidence(actor, catalogs, {
      progression,
      maximumLevel: 5,
    }).armorProficiencyCategories.has('heavy'),
  ).toBe(true)
})

test('origin armor uses exact current parent, normalized fixed grants and valid current choice selections', () => {
  const actor = makeCharacterFixture()
  const race = makeRaceFixture({
    armorProficiencies: [{ light: true, choose: { from: ['medium', 'shield'], count: 1 } }],
  })
  const tag = makeSourceTag('race', race.name, 'fixed', race.source)
  actor.provenance = applyProficiencyBlocks(
    actor.provenance,
    'armor',
    toProficiencyBlocks(race.armorProficiencies),
    tag,
  )
  const choice = actor.provenance.choices.find((row) => row.domain === 'armor')!
  choice.selected = ['shield']
  actor.provenance = addGrant(actor.provenance, 'armor', 'shield', choice.sourceTag)
  actor.proficiencies.armor = ['light', 'shield']
  const catalogs = {
    classes: [],
    classFeatures: [],
    subclassFeatures: [],
    featOriginLookups: { racesByKey: { 'Human|PHB': race } },
  }
  expect(
    [...getProficiencyPrerequisiteEvidence(actor, catalogs).armorProficiencyCategories].sort(),
  ).toEqual(['light', 'shield'])
  choice.selected = ['heavy']
  expect([
    ...getProficiencyPrerequisiteEvidence(actor, catalogs).armorProficiencyCategories,
  ]).toEqual(['light'])
  expect(
    getProficiencyPrerequisiteEvidence(actor, {
      ...catalogs,
      featOriginLookups: {},
    }).unverifiedArmorProficiencyCategories.has('light'),
  ).toBe(true)
  const child = makeRaceFixture({
    name: 'Armored child',
    raceName: 'Elf',
    raceSource: 'PHB',
    armorProficiencies: [{ heavy: true }],
  })
  actor.subrace = child.name
  actor.subraceSource = child.source
  actor.proficiencies.armor.push('heavy')
  actor.provenance = addGrant(
    actor.provenance,
    'armor',
    'heavy',
    makeSourceTag('subrace', child.name, 'fixed', child.source),
  )
  const originLookups = { racesByKey: { 'Human|PHB': race, 'Armored child|PHB': child } }
  expect(
    getProficiencyPrerequisiteEvidence(actor, catalogs, { originLookups })
      .armorProficiencyCategories.size,
  ).toBe(0)
  child.raceName = 'Human'
  child.raceSource = 'XPHB'
  expect(
    getProficiencyPrerequisiteEvidence(actor, catalogs, { originLookups })
      .armorProficiencyCategories.size,
  ).toBe(0)
  child.raceSource = 'PHB'
  expect(
    getProficiencyPrerequisiteEvidence(actor, catalogs, {
      originLookups,
    }).armorProficiencyCategories.has('heavy'),
  ).toBe(true)
  child._isVersion = true
  expect(
    getProficiencyPrerequisiteEvidence(actor, catalogs, {
      originLookups,
    }).armorProficiencyCategories.has('light'),
  ).toBe(false)
  expect(
    getProficiencyPrerequisiteEvidence(actor, catalogs, {
      originLookups,
    }).armorProficiencyCategories.has('heavy'),
  ).toBe(true)
  expect(
    getFeatPrerequisiteEvidence(actor, undefined, [], {
      originLookups,
    }).armorProficiencyCategories?.has('heavy'),
  ).toBe(true)
})
