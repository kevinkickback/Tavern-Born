import { expect, test } from 'vitest'
import { buildItemLookup } from '@/lib/5etools/startingEquipment'
import { createStartingEquipmentPolicy } from '@/lib/5etools/startingEquipmentPolicy'
import {
  captureStartingEquipmentHistory,
  retainCreatorEquipmentHistory,
} from '@/lib/character/characterEquipmentHistory'
import { appendCharacterHistory } from '@/lib/character/characterSpellHistory'
import {
  applyBackgroundEquipmentChoiceCommand,
  applyBackgroundSelectionCommand,
} from '@/lib/character/commands/backgroundCommands'
import {
  applyClassEquipmentChoiceCommand,
  applyClassSelectionCommand,
} from '@/lib/character/commands/classCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeStartingEquipmentScenario } from '../fixtures/startingEquipmentFixtures'

test('a retained Class bank keeps its equipment history and a replaced Background loses its draft events', () => {
  const { character, data } = makeStartingEquipmentScenario()
  const fighter = data.classes[0]
  const background = data.backgrounds[0]
  const items = [...data.items, ...data.itemsBase]
  const lookup = buildItemLookup(items)
  const classChoice = applyClassEquipmentChoiceCommand(
    character,
    character.provenance,
    fighter,
    0,
    'b',
    lookup,
  )
  const fighterHistory = captureStartingEquipmentHistory(
    character,
    classChoice.characterPatch,
    'class',
    { packages: 0 },
  )
  expect(fighterHistory).toContainEqual(
    expect.objectContaining({ kind: 'starting-package', block: 0, after: 'b' }),
  )
  const afterClass = applyCharacterCommandResult(character, classChoice)
  const noOp = applyClassEquipmentChoiceCommand(
    afterClass,
    afterClass.provenance,
    fighter,
    0,
    'b',
    lookup,
  )
  expect(captureStartingEquipmentHistory(afterClass, noOp.characterPatch, 'class', {})).toEqual([])

  const backgroundPolicy = createStartingEquipmentPolicy(
    afterClass,
    { ...background, kind: 'background' },
    background.startingEquipment,
    items,
  )
  const backgroundChoice = applyBackgroundEquipmentChoiceCommand(
    afterClass,
    background,
    ['b'],
    lookup,
    {},
    backgroundPolicy,
  )
  const backgroundHistory = captureStartingEquipmentHistory(
    afterClass,
    backgroundChoice.characterPatch,
    'background',
    { packages: 'all' },
  )
  expect(backgroundHistory).toContainEqual(
    expect.objectContaining({ kind: 'starting-package', block: 0, after: 'b' }),
  )
  const afterBackground = applyCharacterCommandResult(afterClass, backgroundChoice)
  let pending = [...fighterHistory, ...backgroundHistory]

  const ranger = applyCharacterCommandResult(
    afterBackground,
    applyClassSelectionCommand(
      afterBackground,
      afterBackground.provenance,
      { name: 'Ranger', source: 'PHB' },
      undefined,
      lookup,
    ),
  )
  expect(ranger.classEquipmentChoices?.['Fighter|PHB']?.[0]).toBe('b')
  pending = retainCreatorEquipmentHistory(pending, ranger)
  expect(pending).toEqual([...fighterHistory, ...backgroundHistory])
  const replaced = applyCharacterCommandResult(
    ranger,
    applyBackgroundSelectionCommand(
      ranger,
      ranger.provenance,
      { name: 'Hermit', source: 'PHB' },
      [],
      lookup,
    ),
  )
  pending = retainCreatorEquipmentHistory(pending, replaced)
  expect(pending).toEqual(fighterHistory)
  const returned = applyCharacterCommandResult(
    replaced,
    applyClassSelectionCommand(replaced, replaced.provenance, fighter, undefined, lookup),
  )
  expect(returned.classEquipmentChoices?.['Fighter|PHB']?.[0]).toBe('b')
  expect(retainCreatorEquipmentHistory(pending, returned)).toEqual(fighterHistory)
})

test('applying a default package records its explicit address and transfer rejects normalized no-ops', () => {
  const { character, data } = makeStartingEquipmentScenario()
  const fighter = data.classes[0]
  const lookup = buildItemLookup([...data.items, ...data.itemsBase])
  const applied = applyClassEquipmentChoiceCommand(
    character,
    character.provenance,
    fighter,
    0,
    'a',
    lookup,
  )
  const changes = captureStartingEquipmentHistory(character, applied.characterPatch, 'class', {
    packages: 0,
  })
  const after = {
    ...applyCharacterCommandResult(character, applied),
    history: appendCharacterHistory(undefined, changes),
  }
  const saved = characterPersistenceSchema.parse(after)
  const entry = saved.history?.entries.find(({ kind }) => kind === 'starting-package')
  expect(entry).toMatchObject({
    owner: { role: 'class', name: 'Fighter', source: 'PHB' },
    block: 0,
    before: null,
    after: 'a',
  })
  if (entry?.kind !== 'starting-package') throw new Error('Expected the committed default package')
  entry.before = ' A '
  expect(characterPersistenceSchema.safeParse(saved).success).toBe(false)
})
