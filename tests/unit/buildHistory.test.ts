import { expect, test } from 'vitest'
import { encodeRaceSpellIdentity } from '@/lib/5etools/raceSpellIdentity'
import { getNativeRacialProfileId } from '@/lib/calculations/nativeRacialSpells'
import { appendCharacterHistory } from '@/lib/character/characterSpellHistory'
import { groupBuildHistory } from '@/pages/build/choices/buildHistory'
import type { PendingCharacterHistoryEntry } from '@/types/characterHistory'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

const record = {
  id: '91b4ec88-2625-4e64-b255-5d7f73c00b50',
  operationId: 'fd5ba243-0118-4cd9-beb0-e33754b9d89d',
  at: '2026-08-01T12:00:00.000Z',
}

function activity(entry: PendingCharacterHistoryEntry) {
  const character = characterPersistenceSchema.parse(
    makeCharacterFixture({ history: appendCharacterHistory(undefined, [entry]) }),
  )
  return groupBuildHistory(character.history!.entries)[0].lead
}

test('narrowing a multiple-feat origin choice does not label its retained feat as newly selected', () => {
  const origin = { type: 'race', name: 'Human', source: 'XPHB' } as const
  const skilled = { name: 'Skilled', source: 'XPHB' }
  expect(
    activity({
      ...record,
      kind: 'feat-selection',
      actor: 'player',
      ownerLabel: origin.name,
      owner: { type: 'origin', origin, choiceId: 'race:human:feats:any:0' },
      before: [skilled, { name: 'Tough', source: 'XPHB' }],
      after: [skilled],
    }),
  ).toMatchObject({
    title: 'Changed feats',
    before: 'Skilled (XPHB), Tough (XPHB)',
    after: 'Skilled (XPHB)',
  })
})

test('a catalog preparation change still shows the spell as available on both sides', () => {
  const spell = { name: 'Shield', source: 'XPHB', policy: 'default', available: true } as const
  expect(
    activity({
      ...record,
      actor: 'catalog',
      kind: 'catalog-spell-status',
      ownerLabel: 'Wizard',
      slot: [
        ['class', 'wizard', 'xphb'],
        'class-spellbook',
        'class-feature|spellcasting|wizard|xphb|1|xphb',
        1,
        0,
      ],
      catalogBefore: 'a'.repeat(64),
      catalogAfter: 'b'.repeat(64),
      before: { ...spell, prepared: true },
      after: { ...spell, prepared: false },
    }),
  ).toMatchObject({
    title: 'Changed preparation for Shield (XPHB)',
    before: 'Available · Prepared',
    after: 'Available · Unprepared',
    editor: 'spells',
  })
})

test('a recorded class cantrip has no preparation status', () => {
  expect(
    activity({
      ...record,
      actor: 'player',
      kind: 'managed-spell',
      ownerLabel: 'Wizard',
      slot: [
        ['class', 'wizard', 'xphb'],
        'class-cantrip',
        'class-feature|spellcasting|wizard|xphb|1|xphb',
        1,
        0,
      ],
      before: null,
      after: { name: 'Mage Hand', source: 'XPHB', policy: 'default', prepared: false },
    }),
  ).toMatchObject({ after: 'Mage Hand (XPHB)' })
})

test('a catalog expertise change identifies the lost benefit as expertise', () => {
  expect(
    activity({
      ...record,
      actor: 'catalog',
      kind: 'catalog-proficiency',
      ownerLabel: 'Catalog',
      domain: 'expertise',
      name: 'perception',
      catalogBefore: 'a'.repeat(64),
      catalogAfter: 'b'.repeat(64),
      before: true,
      after: false,
    }),
  ).toMatchObject({ title: 'Changed expertise for Perception', before: 'Granted', after: 'None' })
})

test('a racial ability moved to another bonus group has distinct before and after values', () => {
  const parent = { name: 'Dhampir', source: 'VRGR' }
  expect(
    activity({
      ...record,
      kind: 'origin-racial-abilities',
      actor: 'player',
      ownerLabel: parent.name,
      race: { parent },
      before: { distribution: 0, choices: [['strength']] },
      after: { distribution: 0, choices: [[], ['strength']] },
    }),
  ).toMatchObject({
    before: 'Option 1 · Group 1: Strength',
    after: 'Option 1 · Group 1: None, Group 2: Strength',
  })
})

test('a saved racial suite describes its recorded name and spell even without a loaded catalog', () => {
  const context = { parent: { name: 'Example ancestry', source: 'TEST' } }
  const owner = getNativeRacialProfileId(context, 'race')
  const suite = (name: string, spell: string) =>
    encodeRaceSpellIdentity('racial-suite', [
      owner,
      JSON.stringify([
        name,
        'wis',
        [],
        [JSON.stringify([spell, 1, false, null, 'PHB'])],
        [],
        '',
        [],
      ]),
    ])
  expect(
    activity({
      ...record,
      kind: 'racial-spell-suite',
      actor: 'player',
      ownerLabel: context.parent.name,
      ownerType: 'race',
      context,
      before: suite('wind', 'feather fall|phb'),
      after: suite('storm', 'thunderwave|phb'),
    }),
  ).toMatchObject({
    before: 'Wind, Spellcasting: Wisdom, Feather Fall (PHB)',
    after: 'Storm, Spellcasting: Wisdom, Thunderwave (PHB)',
    editor: 'race',
  })
})
