import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { BuildChoicesPage } from '@/pages/build/choices/BuildChoicesPage'
import { BuildClassPage } from '@/pages/build/class/ClassPage'
import { BuildProficienciesPage } from '@/pages/build/proficiencies/ProficienciesPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { resetCharacterStore, setActiveCharacter } from '../fixtures/characterStoreFixtures'
import { makeFixedCharacterFixture } from '../fixtures/fixedProficiencyFixtures'

beforeEach(() => {
  resetCharacterStore()
  useCharacterStore.setState({ isActiveCharacterDirty: false })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.hasAttribute('data-selection-scroll-container') ? 600 : 100
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetCharacterStore()
  useGameDataStore.setState({ gameData: null })
})
function mount(
  f: ReturnType<typeof makeFixedCharacterFixture>,
  page: 'class' | 'proficiencies' | 'choices',
) {
  useGameDataStore.setState({ gameData: f.data })
  setActiveCharacter(f.character)
  return render(
    <MemoryRouter initialEntries={[`/build/${page}`]}>
      {page === 'class' ? (
        <BuildClassPage />
      ) : page === 'choices' ? (
        <BuildChoicesPage />
      ) : (
        <BuildProficienciesPage />
      )}
    </MemoryRouter>,
  )
}
test('actual Scout fixed circles are filled and locked, Sources records subclass ownership, source loss and restoration update read-only display', () => {
  const f = makeFixedCharacterFixture()
  mount(f, 'proficiencies')
  for (const name of ['Nature', 'Survival']) {
    const row = screen.getByLabelText(`${name} proficiency`, { selector: 'fieldset' })
    const circle = within(row).getByRole('button', {
      name: new RegExp('expertise.*' + name + '$', 'i'),
    })
    expect(circle.querySelector('[data-expertise-indicator="selected"]')).toBeTruthy()
    // Another source may spend its own Rogue choice, but the fixed source offers no removal action.
    expect(circle.getAttribute('aria-label')).not.toMatch(/^Remove expertise/)
  }
  const sources = screen.getByRole('button', { name: /^Sources/ })
  if (sources.getAttribute('data-state') === 'closed') fireEvent.click(sources)
  const expertiseSources = within(screen.getByText('Expertise:').parentElement!)
  expect(expertiseSources.getByText('(subclass)')).toBeTruthy()
  expect(screen.getByText('Expertise:').parentElement!.textContent).toMatch(/nature.*survival/i)
  expect(useCharacterStore.getState().activeCharacter!.proficiencies.expertise).toEqual([])
  act(() => {
    useCharacterStore.getState().updateCharacter(f.character.id, { allowedSources: ['PHB'] })
  })
  expect(
    screen
      .getByLabelText('Nature proficiency', { selector: 'fieldset' })
      .querySelector('[data-expertise-indicator="selected"]'),
  ).toBeNull()
  act(() => {
    useCharacterStore
      .getState()
      .updateCharacter(f.character.id, { allowedSources: f.character.allowedSources })
  })
  expect(
    screen
      .getByLabelText('Nature proficiency', { selector: 'fieldset' })
      .querySelector('[data-expertise-indicator="selected"]'),
  ).toBeTruthy()
})

test('Build applies Royal Envoy history and fallback together after the final confirmation', async () => {
  await import('@/pages/build/choices/BuildChoiceEditor')
  const f = makeFixedCharacterFixture('Fighter')
  mount(f, 'choices')
  const saved = useCharacterStore.getState().activeCharacter
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search choices' }), {
    target: { value: 'Royal Envoy' },
  })
  fireEvent.click(screen.getByRole('button', { name: /required$/ }))
  const edit = screen.getByRole('button', { name: /^Select Royal Envoy skills$/i })
  const openFallback = async () => {
    fireEvent.click(edit)
    const setup = within(await screen.findByRole('dialog'))
    fireEvent.click(setup.getByRole('button', { name: 'Already proficient in Persuasion' }))
    const fallback = within(await screen.findByRole('dialog', { name: /Choose Royal Envoy/ }))
    fireEvent.change(fallback.getByPlaceholderText('Search available options'), {
      target: { value: 'Insight' },
    })
    fireEvent.click(await fallback.findByText('Insight', { selector: 'span' }))
    expect(useCharacterStore.getState().activeCharacter).toBe(saved)
    return fallback
  }
  fireEvent.click((await openFallback()).getByRole('button', { name: /^Cancel$/ }))
  expect(useCharacterStore.getState().activeCharacter).toBe(saved)
  expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)
  fireEvent.click((await openFallback()).getByText('Confirm', { selector: 'button' }))
  const result = characterPersistenceSchema.parse(useCharacterStore.getState().activeCharacter)
  expect(result.classChoiceSelections?.[0].proficiencyAtGain?.alreadyProficient).toBe(true)
  expect(result.proficiencies.skills).toContain('insight')
})
test('actual Banneret Class confirms history, uses the shared fallback modal and retains setup after clearing', async () => {
  const f = makeFixedCharacterFixture('Fighter')
  mount(f, 'class')
  await screen.findByRole('region', { name: 'Level 7 options' })

  const card = within(screen.getByRole('group', { name: 'Royal Envoy skills' }))
  fireEvent.click(card.getByRole('button', { name: 'Confirm setup' }))
  let dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText(/When you gained this feature/)).toBeTruthy()
  fireEvent.click(dialog.getByRole('button', { name: 'Already proficient in Persuasion' }))
  dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText(/Acquisition setup/)).toBeTruthy()
  fireEvent.change(dialog.getByPlaceholderText('Search available options'), {
    target: { value: 'Insight' },
  })
  fireEvent.click(await dialog.findByText('Insight', { selector: 'span' }))
  fireEvent.click(dialog.getByText('Confirm', { selector: 'button' }))
  const saved = characterPersistenceSchema.parse(useCharacterStore.getState().activeCharacter)
  expect(saved.classChoiceSelections![0].proficiencyAtGain?.alreadyProficient).toBe(true)
  expect(saved.proficiencies.expertise).toEqual(['persuasion'])
  expect(saved.proficiencies.skills).toContain('insight')
  fireEvent.click(card.getByRole('button', { name: 'Edit' }))
  dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: 'Correct setup' }))
  dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: 'Gained Persuasion from this feature' }))
  const corrected = characterPersistenceSchema.parse(useCharacterStore.getState().activeCharacter)
  expect(corrected.classChoiceSelections![0].selected).toEqual([])
  expect(corrected.proficiencies.skills).toEqual(['persuasion'])
  expect(
    within(screen.getByRole('group', { name: 'Royal Envoy skills' })).getByText(
      'Proficiency setup confirmed',
    ),
  ).toBeTruthy()
})
