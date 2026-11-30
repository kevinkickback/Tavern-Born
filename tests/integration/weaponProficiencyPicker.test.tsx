import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test } from 'vitest'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { resolveProficiencyChoiceCommand } from '@/lib/character/commands/featCommands'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { resolveRaceGrantFilterOptions } from '@/lib/provenance/raceGrantFilterOptions'
import { BuildProficienciesPage } from '@/pages/build/proficiencies/ProficienciesPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Class5e, Item5e, Race5e } from '@/types/5etools'
import { resetCharacterStore, setActiveCharacter } from '../fixtures/characterStoreFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

afterEach(() => {
  cleanup()
  resetCharacterStore()
  useGameDataStore.setState({ gameData: null })
})

test.each([
  ['2014', 'PHB', 'Fighter', 'Granted'],
  ['2024', 'XPHB', 'Rogue', 'Available'],
] as const)('%s Weapons honors the %s %s grant and lets saved picks be removed', (originSystem, source, name, longswordStatus) => {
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
