import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RulesPreviewManager } from '@/components/editor/RulesPreviewManager'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { BuildClassPage } from '@/pages/build/class/ClassPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { resetCharacterStore, setActiveCharacter } from '../fixtures/characterStoreFixtures'
import { makeOptionalDeclarationCatalog } from '../fixtures/optionalClassDeclarationFixtures'
import { makeOptionalClassSectionData } from '../fixtures/optionalClassSectionFixtures'

beforeEach(() => {
  resetCharacterStore()
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetCharacterStore()
  useGameDataStore.setState({ gameData: null })
})

test('Class adopts source-backed Fighting Style Options, uses the existing picker, and reopens book details', async () => {
  const { data } = makeOptionalClassSectionData()
  const { data: maneuverData } = makeOptionalDeclarationCatalog('class/class-fighter.json', [
    'class',
    'fighter',
    'phb',
  ])
  const trip = (maneuverData.optionalfeatures as Array<{ name: string; source: string }>).find(
    ({ name, source }) => name === 'Trip Attack' && source === 'PHB',
  )
  expect(trip).toBeDefined()
  data.optionalfeatures.push(trip)
  data.lookups = buildGameDataLookups(data)
  useGameDataStore.setState({ gameData: data })
  setActiveCharacter(
    makeCharacterFixture({
      allowedSources: ['PHB', 'TCE'],
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 1 }],
      variantRules: { optionalClassFeatures: true },
    }),
  )
  render(
    <MemoryRouter initialEntries={['/build/class']}>
      <Routes>
        <Route path="/build/class" element={<BuildClassPage />} />
      </Routes>
    </MemoryRouter>,
  )
  await screen.findByRole('region', { name: 'Level 1 options' })

  const section = within(screen.getByRole('region', { name: 'Optional class features' }))
  const add = section.getByRole('button', { name: 'Add Fighting Style Options' })
  expect(section.queryByRole('button', { name: 'Remove Fighting Style Options' })).toBeNull()
  const details = section.getByRole('button', { name: 'Fighting Style Options' })
  expect(section.getAllByRole('button', { name: 'Fighting Style Options' })).toHaveLength(1)
  const beforePreview = JSON.stringify(useCharacterStore.getState().activeCharacter)
  fireEvent.click(details)
  expect(
    await screen.findByRole('heading', { level: 3, name: 'Fighting Style Options' }),
  ).toBeDefined()
  expect(JSON.stringify(useCharacterStore.getState().activeCharacter)).toBe(beforePreview)
  expect(section.queryByRole('button', { name: 'Remove Fighting Style Options' })).toBeNull()
  fireEvent.click(add)
  await waitFor(() =>
    expect(useCharacterStore.getState().activeCharacter?.optionalClassFeatureAdoptions).toEqual([
      { owner: ['class', 'fighter', 'phb'], target: 'book-section|tce|0dc', earnedLevel: 1 },
    ]),
  )
  expect(section.getAllByRole('button', { name: 'Fighting Style Options' })).toHaveLength(1)
  const selectedBeforeDetails = JSON.stringify(useCharacterStore.getState().activeCharacter)
  fireEvent.click(section.getByRole('button', { name: 'Fighting Style Options' }))
  expect(JSON.stringify(useCharacterStore.getState().activeCharacter)).toBe(selectedBeforeDetails)
  expect(section.getByRole('button', { name: 'Remove Fighting Style Options' })).toBeTruthy()
  expect(
    await screen.findByRole('heading', { level: 3, name: 'Fighting Style Options' }),
  ).toBeDefined()
  expect(screen.getAllByText(/Interception/).length).toBeGreaterThan(0)
  const saved = characterPersistenceSchema.parse(
    JSON.parse(JSON.stringify(useCharacterStore.getState().activeCharacter)),
  )
  expect(saved.features.some((row) => row.name === 'Fighting Style Options')).toBe(false)
  const style = screen.getByRole('group', { name: 'Fighting Style' })
  fireEvent.click(within(style).getByRole('button', { name: 'Choose' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.change(dialog.getByPlaceholderText('Search available options'), {
    target: { value: 'Superior Technique' },
  })
  fireEvent.click(await dialog.findByRole('button', { name: /^Superior Technique\b/ }))
  const confirm = dialog.getByText('Confirm', { selector: 'button' })
  expect((confirm as HTMLButtonElement).disabled).toBe(true)
  fireEvent.keyDown(dialog.getByRole('combobox', { name: 'Superior Technique maneuver' }), {
    key: 'ArrowDown',
  })
  fireEvent.click(await screen.findByRole('option', { name: 'Trip Attack (PHB)' }))
  fireEvent.keyDown(
    dialog.getByRole('combobox', { name: 'Superior Technique maneuver save DC ability' }),
    {
      key: 'ArrowDown',
    },
  )
  fireEvent.click(await screen.findByRole('option', { name: 'Strength' }))
  fireEvent.click(within(confirm.parentElement!).getByRole('button', { name: 'Confirm' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const selected = useCharacterStore.getState().activeCharacter!
  expect(selected.features.some((row) => row.name === 'Superior Technique')).toBe(true)
  expect(
    characterPersistenceSchema.parse(JSON.parse(JSON.stringify(selected)))
      .classChoiceSelections?.[0].selected,
  ).toMatchObject([
    {
      name: 'Superior Technique',
      source: 'TCE',
      optionalFeatureFollowUp: {
        parent: 'Superior Technique|TCE',
        choices: ['Trip Attack|PHB'],
        ability: 'str',
      },
    },
  ])
  fireEvent.click(section.getByRole('button', { name: 'Remove Fighting Style Options' }))
  await waitFor(() =>
    expect(
      useCharacterStore
        .getState()
        .activeCharacter?.features.some((row) => row.name === 'Superior Technique'),
    ).toBe(false),
  )
  expect(useCharacterStore.getState().activeCharacter?.classChoiceSelections).toEqual(
    selected.classChoiceSelections,
  )
})

test('2014 Sorcerer previews and unlocks the two Tasha Metamagic options', async () => {
  const { data } = makeOptionalDeclarationCatalog('class/class-sorcerer.json', [
    'class',
    'sorcerer',
    'phb',
  ])
  data.lookups = buildGameDataLookups(data)
  useGameDataStore.setState({ gameData: data })
  setActiveCharacter(
    makeCharacterFixture({
      originSystem: '2014',
      allowedSources: ['PHB', 'TCE'],
      classProgression: [{ name: 'Sorcerer', source: 'PHB', levels: 3 }],
      variantRules: { optionalClassFeatures: true },
    }),
  )
  render(
    <MemoryRouter>
      <RulesPreviewManager>
        <BuildClassPage />
      </RulesPreviewManager>
    </MemoryRouter>,
  )
  await screen.findByRole('region', { name: 'Level 3 options' })

  const section = within(screen.getByRole('region', { name: 'Optional class features' }))
  const adoption = section.getByRole('button', { name: 'Add Metamagic Options' })
  const openPicker = async () => {
    const group = within(screen.getByRole('group', { name: 'Metamagic' }))
    fireEvent.click(group.getByRole('button', { name: 'Choose' }))
    const picker = within(await screen.findByRole('dialog', { name: 'Choose Metamagic' }))
    expect(picker.getByText(/^0\/2\b/)).toBeDefined()
    return picker
  }
  const search = (picker: ReturnType<typeof within>, value: string) =>
    fireEvent.change(picker.getByPlaceholderText('Search available options'), {
      target: { value },
    })
  const before = await openPicker()
  expect(await before.findByRole('button', { name: /^Careful Spell\b/ })).toBeDefined()
  for (const name of ['Seeking Spell', 'Transmuted Spell']) {
    search(before, name)
    expect(before.getByText('No results match your filters.')).toBeDefined()
  }
  fireEvent.click(before.getByRole('button', { name: 'Cancel' }))

  fireEvent.click(adoption)
  const after = await openPicker()
  for (const name of ['Seeking Spell', 'Transmuted Spell']) {
    search(after, name)
    const option = await after.findByRole('button', { name: new RegExp(`^${name}\\b`) })
    expect(within(option).getByText('TCE')).toBeDefined()
    fireEvent.click(option)
    expect(option.getAttribute('aria-pressed')).toBe('true')
  }
  search(after, 'Careful Spell')
  expect(
    (after.getByRole('button', { name: /^Careful Spell\b/ }) as HTMLButtonElement).disabled,
  ).toBe(true)
  fireEvent.click(after.getByRole('button', { name: 'Cancel' }))

  fireEvent.click(section.getByRole('button', { name: 'Metamagic Options' }))
  const seeking = await screen.findByRole('button', { name: 'Seeking Spell' })
  const transmuted = screen.getByRole('button', { name: 'Transmuted Spell' })
  expect(seeking.getAttribute('data-hover-source')).toBe('TCE')
  expect(transmuted.getAttribute('data-hover-source')).toBe('TCE')
  fireEvent.mouseMove(seeking)
  const preview = await screen.findByRole('dialog', { name: 'Seeking Spell preview' })
  expect(preview.textContent).toContain('TCE')
  expect(preview.textContent).toMatch(/reroll/i)
})
