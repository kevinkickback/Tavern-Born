import { expect, test } from 'vitest'
import { getStormAuraChoiceId, stormFeatureRef } from '@/lib/5etools/stormAuraIdentity'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import {
  captureClassChoiceHistory,
  retainCreatorClassHistory,
} from '@/lib/character/characterClassChoiceHistory'
import { appendCharacterHistory } from '@/lib/character/characterSpellHistory'
import { getClassChoiceCandidates } from '@/lib/character/classChoiceOptions'
import { applyClassChoiceSelectionCommand } from '@/lib/character/commands/classChoiceCommands'
import type { CharacterClassChoiceSelection } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'

const mastery: CharacterClassChoiceSelection = {
  choiceId: 'fighter-mastery',
  label: 'Weapon Mastery',
  kind: 'item',
  className: 'Fighter',
  classSource: 'PHB',
  classLevel: 1,
  selected: [
    { entityType: 'item', name: 'Longsword', source: 'PHB', slotLevel: 1 },
    { entityType: 'item', name: 'Dagger', source: 'PHB', slotLevel: 1 },
  ],
}

test('selection order and labels are equivalent, while a changed printing is portable', () => {
  const actor = makeCharacterFixture()
  const previous = { ...actor, classChoiceSelections: [mastery] }
  const reorder = {
    ...actor,
    classChoiceSelections: [
      {
        ...mastery,
        label: 'Mastery',
        selected: [...mastery.selected].reverse(),
        inactive: true,
      },
    ],
  }
  expect(captureClassChoiceHistory(previous, reorder)).toEqual([])
  const revised = { ...mastery.selected[0], source: 'XPHB', minimumClassLevel: 3 }
  const updated = {
    ...actor,
    classChoiceSelections: [
      {
        ...mastery,
        selected: [revised, mastery.selected[1]],
      },
    ],
  }
  const events = captureClassChoiceHistory(previous, updated)
  expect(events).toMatchObject([
    {
      kind: 'class-choice',
      owner: { className: 'Fighter', classSource: 'PHB' },
      before: { selected: expect.arrayContaining([mastery.selected[0]]) },
      after: { selected: expect.arrayContaining([{ ...mastery.selected[0], source: 'XPHB' }]) },
    },
  ])
  const history = appendCharacterHistory(undefined, events)
  expect(characterPersistenceSchema.parse({ ...actor, history }).history).toEqual(history)
  const event = history?.entries[0]
  if (!event || event.kind !== 'class-choice') throw new Error('Missing class choice history')
  expect(
    characterPersistenceSchema.safeParse({
      ...actor,
      history: { version: 1, entries: [{ ...event, after: event.before }] },
    }).success,
  ).toBe(false)
})

test('Creator keeps a confirmed clear for the active owner and drops an abandoned owner', () => {
  const actor = makeCharacterFixture()
  const selected = { ...actor, classChoiceSelections: [mastery] }
  const history = [
    ...captureClassChoiceHistory(actor, selected),
    ...captureClassChoiceHistory(selected, actor),
  ]
  expect(retainCreatorClassHistory(history, actor)).toMatchObject([
    { before: null },
    { after: null },
  ])
  const changed = {
    ...actor,
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
  }
  expect(retainCreatorClassHistory(history, changed)).toEqual([])
})

test('portable admission verifies class history owners, grant levels and family-specific setup', () => {
  const actor = makeCharacterFixture()
  const applied = { ...actor, classChoiceSelections: [mastery] }
  const [entry] = appendCharacterHistory(
    undefined,
    captureClassChoiceHistory(actor, applied),
  )!.entries
  if (entry.kind !== 'class-choice' || !entry.after) throw new Error('Missing class choice history')
  const { id, actor: eventActor, operationId, order, at, ownerLabel } = entry
  const event = { id, actor: eventActor, operationId, order, at, ownerLabel }
  const rejects = (candidate: unknown) =>
    expect(
      characterPersistenceSchema.safeParse({
        ...actor,
        history: { version: 1, entries: [candidate] },
      }).success,
    ).toBe(false)
  rejects({ ...entry, level: 4 })
  rejects({ ...entry, after: { ...entry.after, favoredEnemy: { mode: 'type' } } })
  rejects({
    ...event,
    kind: 'class-feature-adoption',
    owner: ['class', 'ranger', 'phb'],
    target: 'class-feature|favored foe|ranger|phb|1|tce',
    level: 2,
    before: false,
    after: true,
  })
  rejects({
    ...event,
    kind: 'mystic-discipline-replacement',
    owner: entry.owner,
    choiceId: 'unrelated-choice',
    slotLevel: 1,
    level: 2,
    before: null,
    after: { from: { name: 'Longsword', source: 'PHB' }, to: { name: 'Dagger', source: 'PHB' } },
  })
})

test('retired feature-table history keeps the exact selected reference and owner', () => {
  const data = makeBundledClassCastingLayer('class/class-sorcerer.json')
  const actor = makeCharacterFixture({
    classProgression: [
      {
        name: 'Sorcerer',
        source: 'PHB',
        levels: 1,
        subclass: 'Draconic Bloodline',
        subclassSource: 'PHB',
      },
    ],
  })
  const cls = data.classes.find(({ name, source }) => name === 'Sorcerer' && source === 'PHB')
  const subclass = cls?.subclasses?.find(
    ({ name, source }) => name === 'Draconic Bloodline' && source === 'PHB',
  )
  const context = getCachedCharacterCalculationContext(actor, data, data.lookups)
  const choice =
    cls &&
    getClassChoiceCandidates(cls, subclass, context.classChoices.catalogs).find(
      ({ label }) => label === 'Dragon Ancestor',
    )
  const red = choice?.options.find(({ name }) => name === 'Red')
  if (!choice || !red) throw new Error('Missing the exact Dragon Ancestor choice')
  const patch = applyClassChoiceSelectionCommand(actor, choice, [red], context.classChoices)
  const history = appendCharacterHistory(
    undefined,
    captureClassChoiceHistory(actor, { ...actor, ...patch }),
  )
  const entry = history?.entries[0]
  if (!entry || entry.kind !== 'class-choice' || !entry.after)
    throw new Error('Missing Dragon Ancestor history')
  const retired = makeCharacterFixture()
  expect(characterPersistenceSchema.safeParse({ ...retired, history }).success).toBe(true)
  const [selected] = entry.after.selected
  for (const invalid of [
    { ...entry, after: { ...entry.after, selected: [{ ...selected, source: 'XPHB' }] } },
    { ...entry, after: { ...entry.after, selected: [{ ...selected, ref: undefined }] } },
    { ...entry, owner: { ...entry.owner, classSource: 'XPHB' } },
  ]) {
    expect(
      characterPersistenceSchema.safeParse({
        ...retired,
        history: { version: 1, entries: [invalid] },
      }).success,
    ).toBe(false)
  }
})

test('Storm Aura history verifies the target printing independently of its revised owner', () => {
  const owner = {
    name: 'Barbarian',
    source: 'XPHB',
    subclassName: 'Path of the Storm Herald',
    subclassSource: 'XGE',
  }
  const actor = makeCharacterFixture()
  const sea: CharacterClassChoiceSelection = {
    choiceId: getStormAuraChoiceId(owner, 3),
    label: 'Storm Aura',
    kind: 'subclass-feature',
    className: owner.name,
    classSource: owner.source,
    subclassName: owner.subclassName,
    subclassSource: owner.subclassSource,
    classLevel: 3,
    selected: [
      {
        entityType: 'subclassFeature',
        name: 'Sea',
        source: 'XGE',
        ref: stormFeatureRef('Sea', 3),
        slotLevel: 3,
      },
    ],
  }
  const recorded = (choice: CharacterClassChoiceSelection) =>
    appendCharacterHistory(
      undefined,
      captureClassChoiceHistory(actor, {
        ...actor,
        classChoiceSelections: [choice],
      }),
    )
  expect(characterPersistenceSchema.safeParse({ ...actor, history: recorded(sea) }).success).toBe(
    true,
  )
  const counterfeit = { ...sea, selected: [{ ...sea.selected[0], source: 'PHB' }] }
  expect(
    characterPersistenceSchema.safeParse({
      ...actor,
      history: recorded(counterfeit),
    }).success,
  ).toBe(false)
})
