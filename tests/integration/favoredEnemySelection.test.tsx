import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { BuildChoicesPage } from '@/pages/build/choices/BuildChoicesPage'
import { BuildOverviewPage } from '@/pages/build/overview/OverviewPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { resetCharacterStore, setActiveCharacter } from '../fixtures/characterStoreFixtures'
import { makeFavoredEnemyFixture, selectFavoredEnemy } from '../fixtures/favoredEnemyFixtures'

import { openBuildChoice, openOverviewSetupLink } from '../fixtures/overviewSetup'

beforeEach(() => {
  resetCharacterStore()
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetCharacterStore()
  useGameDataStore.setState({ gameData: null })
})
const active = () => useCharacterStore.getState().activeCharacter!
function mount(
  f: ReturnType<typeof makeFavoredEnemyFixture>,
  c = f.character,
  initialPath = '/build/overview',
) {
  useGameDataStore.setState({ gameData: f.data })
  setActiveCharacter(c)
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/build/overview" element={<BuildOverviewPage />} />
        <Route path="/build/choices" element={<BuildChoicesPage />} />
      </Routes>
    </MemoryRouter>,
  )
}
const dialog = () => within(screen.getByRole('dialog'))
async function select(label: string, value: string) {
  fireEvent.click(dialog().getByRole('combobox', { name: label }))
  fireEvent.click(await screen.findByRole('option', { name: value }))
}
async function confirm() {
  fireEvent.click(dialog().getByRole('button', { name: 'Confirm' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
async function open() {
  await openBuildChoice('Favored Enemy')
}
test('Overview opens the shared Favored Enemy editor for partial setup, Cancel and pair confirmation', async () => {
  const f = makeFavoredEnemyFixture(1)
  mount(f)
  await openOverviewSetupLink(/^Finish Favored Enemy/)
  await open()
  fireEvent.mouseDown(dialog().getByRole('tab', { name: 'Two humanoid races' }), {
    button: 0,
    ctrlKey: false,
  })
  await confirm()
  expect(active().classChoiceSelections![0]).toMatchObject({
    selected: [],
    favoredEnemy: { mode: 'humanoid-races' },
  })
  const before = JSON.stringify(active())
  await open()
  fireEvent.change(dialog().getByLabelText('Humanoid race 1'), { target: { value: 'Gnoll' } })
  fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }))
  expect(JSON.stringify(active())).toBe(before)
  await open()
  fireEvent.change(dialog().getByLabelText('Humanoid race 1'), { target: { value: 'Gnoll' } })
  fireEvent.change(dialog().getByLabelText('Humanoid race 2'), { target: { value: 'Orc' } })
  await select('Associated language', 'Orc')
  expect(dialog().queryByRole('checkbox')).toBeNull()
  await confirm()
  const saved = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(active())))
  expect(saved.classChoiceSelections![0].favoredEnemy).toEqual({
    mode: 'humanoid-races',
    humanoidsConfirmed: true,
    language: { kind: 'spoken', name: 'orc' },
  })
  expect(saved.proficiencies.languages).toContain('orc')
  expect(
    screen.getByRole('button', { name: 'Change Favored Enemy' }).closest('li')?.textContent,
  ).toContain('Complete')
})

test('replaces a confirmed Favored Enemy pair and clears the resulting partial setup', async () => {
  const f = makeFavoredEnemyFixture(1)
  const saved = selectFavoredEnemy(f, 1, ['Gnoll', 'Orc'], {
    mode: 'humanoid-races',
    humanoidsConfirmed: true,
    language: { kind: 'spoken', name: 'orc' },
  })
  mount(f, saved, '/build/choices')
  expect(active().proficiencies.languages).toContain('orc')
  await open()
  fireEvent.mouseDown(dialog().getByRole('tab', { name: 'One creature type' }), {
    button: 0,
    ctrlKey: false,
  })
  fireEvent.change(dialog().getByLabelText('Creature type'), { target: { value: 'Beast' } })
  await confirm()
  expect(active().classChoiceSelections![0].favoredEnemy).toEqual({ mode: 'type' })
  expect(active().proficiencies.languages).not.toContain('orc')
  expect(
    screen.getByRole('button', { name: /^(Select|Change) Favored Enemy$/ }).closest('li')
      ?.textContent,
  ).toContain('Selection required')
  await open()
  fireEvent.click(dialog().getByRole('button', { name: 'Clear' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(active().classChoiceSelections).toEqual([])
})
test('source-unavailable intent has targeted recovery, exact restoration without a write, and source-free Clear', async () => {
  const f = makeFavoredEnemyFixture(1),
    saved = selectFavoredEnemy(f)
  const missing = makeFavoredEnemyFixture(1, (d) => {
    d.classFeature = d.classFeature.filter(
      (x) => !(x.name === 'Favored Enemy' && x.source === 'PHB'),
    )
  })
  mount(missing, saved)
  await openOverviewSetupLink(/^Restore or remove Favored Enemy/)
  await open()
  expect(dialog().queryByRole('button', { name: 'Confirm' })).toBeNull()
  fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }))
  const before = JSON.stringify(active())
  await act(async () => useGameDataStore.setState({ gameData: f.data }))
  expect(JSON.stringify(active())).toBe(before)
  await act(async () => useGameDataStore.setState({ gameData: missing.data }))
  await open()
  fireEvent.click(dialog().getByRole('button', { name: 'Clear' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(active().classChoiceSelections).toEqual([])
  expect(active().proficiencies.languages).not.toContain('common')
})

test('autocomplete, single suggestion, Show all and saved-language preservation use the actual Class command', async () => {
  const f = makeFavoredEnemyFixture(1)
  f.data.creatures = [
    { name: 'Speech fixture', source: 'MM', type: { type: 'dragon' }, languages: ['Draconic'] },
    { name: 'Disabled source fixture', source: 'FTD', type: 'dragon', languages: ['Common'] },
  ]
  f.data.races = [
    { name: 'Elf', source: 'PHB', languageProficiencies: [{ common: true, elvish: true }] },
  ]
  mount(f)
  await openOverviewSetupLink(/^Finish Favored Enemy/)
  await open()
  const before = JSON.stringify(active())
  const type = dialog().getByRole('combobox', { name: 'Creature type' })
  fireEvent.focus(type)
  expect(screen.getByRole('listbox', { name: 'Creature type suggestions' }).textContent).toContain(
    'Dragon',
  )
  fireEvent.change(type, { target: { value: 'Dra' } })
  expect((dialog().getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  fireEvent.change(type, { target: { value: 'Dragon' } })
  expect(dialog().getByRole('combobox', { name: 'Associated language' }).textContent).toContain(
    'Draconic',
  )
  expect(JSON.stringify(active())).toBe(before)
  fireEvent.click(dialog().getByRole('combobox', { name: 'Associated language' }))
  expect(screen.queryByRole('option', { name: 'Common' })).toBeNull()
  fireEvent.click(screen.getByRole('option', { name: 'Draconic' }))
  fireEvent.click(dialog().getByRole('button', { name: 'Show all languages' }))
  await select('Associated language', 'Elvish')
  await confirm()
  expect(characterPersistenceSchema.parse(active()).classChoiceSelections![0].favoredEnemy).toEqual(
    { mode: 'type', language: { kind: 'spoken', name: 'elvish' } },
  )
  await open()
  expect(dialog().getByRole('combobox', { name: 'Associated language' }).textContent).toContain(
    'Elvish',
  )
  const saved = JSON.stringify(active())
  await act(async () => useGameDataStore.setState({ gameData: { ...f.data, creatures: [] } }))
  expect(dialog().getByRole('combobox', { name: 'Associated language' }).textContent).toContain(
    'Elvish',
  )
  expect(JSON.stringify(active())).toBe(saved)
  fireEvent.mouseDown(dialog().getByRole('tab', { name: 'Two humanoid races' }), {
    button: 0,
    ctrlKey: false,
  })
  const race = dialog().getByLabelText('Humanoid race 1')
  fireEvent.focus(race)
  expect(
    screen.getByRole('listbox', { name: 'Humanoid race 1 suggestions' }).textContent,
  ).toContain('Elf (PHB)')
  fireEvent.change(race, { target: { value: 'Elf' } })
  fireEvent.change(dialog().getByLabelText('Humanoid race 2'), {
    target: { value: 'Campaign people' },
  })
  expect(dialog().getByRole('combobox', { name: 'Associated language' }).textContent).toContain(
    'Elvish',
  )
  fireEvent.click(dialog().getByRole('combobox', { name: 'Associated language' }))
  expect(screen.queryByRole('option', { name: 'Common' })).toBeNull()
  expect(screen.getByRole('option', { name: 'Elvish' })).toBeTruthy()
  expect(screen.queryByRole('option', { name: 'Draconic' })).toBeNull()
  fireEvent.click(screen.getByRole('option', { name: 'Elvish' }))
  fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }))
  expect(JSON.stringify(active())).toBe(saved)
})

test('known languages are excluded before defaults and Show all; editing and Clear preserve independent providers', async () => {
  const f = makeFavoredEnemyFixture(1)
  f.character.proficiencies.languages = ['Common']
  f.data.creatures = [
    {
      name: 'Dragon language fixture',
      source: 'MM',
      type: 'dragon',
      languages: ['Common', 'Draconic'],
    },
  ]
  mount(f)
  await openOverviewSetupLink(/^Finish Favored Enemy/)
  await open()
  fireEvent.change(dialog().getByRole('combobox', { name: 'Creature type' }), {
    target: { value: 'Dragon' },
  })
  expect(dialog().getByRole('combobox', { name: 'Associated language' }).textContent).toContain(
    'Draconic',
  )
  fireEvent.click(dialog().getByRole('button', { name: 'Show all languages' }))
  fireEvent.click(dialog().getByRole('combobox', { name: 'Associated language' }))
  expect(screen.queryByRole('option', { name: 'Common' })).toBeNull()
  fireEvent.click(screen.getByRole('option', { name: 'Draconic' }))
  await confirm()
  await open()
  expect(dialog().getByRole('combobox', { name: 'Associated language' }).textContent).toContain(
    'Draconic',
  )
  await select('Associated language', 'Draconic')
  fireEvent.click(dialog().getByRole('button', { name: 'Clear' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(active().proficiencies.languages.map((x) => x.toLowerCase())).toEqual(['common'])
})

test('when all found languages are known, remaining options stay available and setup does not imply none', async () => {
  const f = makeFavoredEnemyFixture(1)
  f.character.proficiencies.languages = ['common', 'draconic']
  f.data.creatures = [
    {
      name: 'Dragon language fixture',
      source: 'MM',
      type: 'dragon',
      languages: ['Common', 'Draconic'],
    },
  ]
  mount(f)
  await openOverviewSetupLink(/^Finish Favored Enemy/)
  await open()
  fireEvent.change(dialog().getByRole('combobox', { name: 'Creature type' }), {
    target: { value: 'Dragon' },
  })
  expect(dialog().getByRole('combobox', { name: 'Associated language' }).textContent).toContain(
    'Decide later',
  )
  fireEvent.click(dialog().getByRole('combobox', { name: 'Associated language' }))
  expect(screen.queryByRole('option', { name: 'Common' })).toBeNull()
  expect(screen.queryByRole('option', { name: 'Draconic' })).toBeNull()
  fireEvent.click(screen.getByRole('option', { name: 'Elvish' }))
  await confirm()
  expect(characterPersistenceSchema.parse(active()).classChoiceSelections![0].favoredEnemy).toEqual(
    { mode: 'type', language: { kind: 'spoken', name: 'elvish' } },
  )
})
