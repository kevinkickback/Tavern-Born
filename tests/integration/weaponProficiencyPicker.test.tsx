import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test } from 'vitest'
import { parseItems } from '@/lib/5etools/parsers/basic'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { resolveProficiencyChoiceCommand } from '@/lib/character/commands/featCommands'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { resolveRaceGrantFilterOptions } from '@/lib/provenance/raceGrantFilterOptions'
import { BuildProficienciesPage } from '@/pages/build/proficiencies/ProficienciesPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Class5e, Item5e, Race5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { resetCharacterStore, setActiveCharacter } from '../fixtures/characterStoreFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

afterEach(() => {
  cleanup()
  resetCharacterStore()
  useGameDataStore.setState({ gameData: null })
})

function makeWeaponChoice(originSystem: '2014' | '2024', source: string, name: string) {
  const folder = 'resources/srd/data'
  const parsed = parseClassDocument(
    JSON.parse(readFileSync(`${folder}/class/class-${name.toLowerCase()}.json`, 'utf8')),
  )
  const classEntity = (parsed.classes as Class5e[]).find(
    (row) => row.name === name && row.source === source,
  )!
  const itemsBase = (
    JSON.parse(readFileSync(`${folder}/items-base.json`, 'utf8')).baseitem as Item5e[]
  ).filter((item) => item.source === source && ['Longsword', 'Shortsword'].includes(item.name))
  const race: Race5e = {
    name: 'Hobgoblin',
    source: 'VGM',
    weaponProficiencies: [
      { choose: { fromFilter: 'type=martial weapon|miscellaneous=mundane', count: 2 } },
    ],
  }
  const data = makeGameDataFixture({ classes: [classEntity], itemsBase, races: [race] })
  const character = buildInitialCharacter(
    {
      initial: { name: 'Martial Training', originSystem, allowedSources: [source, race.source] },
      race,
      classEntity: { ...classEntity, startingEquipment: undefined },
    },
    new Map(),
    (domain, filter) => resolveRaceGrantFilterOptions(domain, filter, data),
  )
  const choice = character.provenance.choices.find(({ domain }) => domain === 'weapons')!
  return { character, choice, data }
}

test.each([
  ['2014', 'PHB', 'Fighter', 'Granted'],
  ['2024', 'XPHB', 'Rogue', 'Available'],
] as const)('%s Weapons honors the %s %s grant and lets saved picks be removed', (originSystem, source, name, longswordStatus) => {
  const { character, choice, data } = makeWeaponChoice(originSystem, source, name)
  const saved = applyCharacterCommandResult(
    character,
    resolveProficiencyChoiceCommand(
      character,
      character.provenance,
      'weapons',
      'Shortsword',
      true,
      choice.id,
    ),
  )
  useGameDataStore.setState({ gameData: data })
  setActiveCharacter(saved)
  render(
    <MemoryRouter initialEntries={['/build/proficiencies']}>
      <BuildProficienciesPage />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('tab', { name: /^Weapons/ }))
  const shortsword = screen.getByRole('button', { name: /^Shortsword/ })
  const longsword = screen.getByRole('button', { name: /^Longsword/ })
  const selected = () =>
    useCharacterStore
      .getState()
      .activeCharacter?.provenance.choices.find(({ id }) => id === choice.id)?.selected

  expect(within(shortsword).getByText('Chosen')).toBeTruthy()
  fireEvent.click(shortsword)
  expect(within(shortsword).getByText('Granted')).toBeTruthy()
  fireEvent.click(shortsword)
  expect(selected()).toEqual([])

  expect(within(longsword).getByText(longswordStatus)).toBeTruthy()
  fireEvent.click(longsword)
  expect(selected()).toEqual(longswordStatus === 'Available' ? ['Longsword'] : [])
})

test('Weapons requires a verified printing before treating a category-covered choice as granted', async () => {
  const { character, choice, data } = makeWeaponChoice('2024', 'XPHB', 'Rogue')
  const shortsword = data.itemsBase.find(({ name }) => name === 'Shortsword')!
  const [conflicted] = parseItems({ baseitem: [shortsword, { ...shortsword }] }) as Item5e[]
  expect(conflicted.sourceIdentityConflict).toBe(true)
  useGameDataStore.setState({
    gameData: { ...data, itemsBase: [conflicted] },
  })
  setActiveCharacter(character)
  render(
    <MemoryRouter initialEntries={['/build/proficiencies']}>
      <BuildProficienciesPage />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('tab', { name: /^Weapons/ }))
  const row = () => screen.getByRole('button', { name: /^Shortsword/ })
  expect(within(row()).getByText('Available')).toBeTruthy()
  fireEvent.click(row())
  expect(within(row()).getByText('Chosen')).toBeTruthy()

  act(() => useGameDataStore.setState({ gameData: data }))
  fireEvent.click(row())
  await waitFor(() => expect(within(row()).getByText('Granted')).toBeTruthy())
  expect(
    useCharacterStore
      .getState()
      .activeCharacter?.provenance.choices.find(({ id }) => id === choice.id)?.selected,
  ).toEqual([])
  expect(useCharacterStore.getState().activeCharacter?.history).toBeUndefined()
  await act(async () => useCharacterStore.getState().saveActiveCharacter())
  const saved = characterPersistenceSchema.parse(useCharacterStore.getState().characters[0])
  const owner = { type: 'race', name: 'Hobgoblin', source: 'VGM' }
  const choiceId = JSON.stringify(['race', 'hobgoblin', 'vgm', null, 'weapons', 'choose:0'])
  expect(saved.history?.entries).toMatchObject([
    {
      kind: 'proficiency-choice',
      owner,
      choiceId,
      domain: 'weapons',
      before: [],
      after: ['shortsword'],
    },
    {
      kind: 'proficiency-choice',
      owner,
      choiceId,
      domain: 'weapons',
      before: ['shortsword'],
      after: [],
    },
  ])
})
