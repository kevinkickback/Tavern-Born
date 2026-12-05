import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import { RulesPreviewManager } from '@/components/editor/RulesPreviewManager'
import { useCharacterActions } from '@/hooks/character/useCharacterActions'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useClassChoiceFeatureCatalogs } from '@/hooks/character/useClassChoiceFeatureCatalogs'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { mapCharacterSheet2014 } from '@/lib/pdf/characterSheetMapping2014'
import { mapCharacterSheet2014Official } from '@/lib/pdf/characterSheetMapping2014Official'
import { mapCharacterSheet2024 } from '@/lib/pdf/characterSheetMapping2024'
import { projectCharacterSheetViewModel } from '@/lib/pdf/characterSheetViewModel'
import { getPdfExportPreflight } from '@/lib/pdf/exportPreflight'
import { SourceDerivedEffects } from '@/pages/adjustments/components/DerivedMechanicsOverview'
import { BuildOverviewPage } from '@/pages/build/overview/OverviewPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Item5e } from '@/types/5etools'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { createCurrentCharacterSheetViewModel } from '../fixtures/pdfTemplates'
import { characterWithWeapons, venom } from '../fixtures/weaponBonusFixtures'

afterEach(() => {
  cleanup()
  useGameDataStore.setState({ gameData: null })
  vi.clearAllMocks()
})

test('weapon totals and exact Overview rules follow catalog replacement', async () => {
  const character = characterWithWeapons()
  character.allowedSources = ['DMG']
  const exactRules = 'This printing lets you coat the blade with poison.'
  const competingRules = 'This printing uses a different poison rule.'
  const exactPrinting = { ...venom, entries: [exactRules] }
  const publish = (items: Item5e[]) => {
    const data = makeGameDataFixture({
      items,
      sources: [{ abbreviation: 'DMG', name: 'Dungeon Master Guide', group: 'Core' }],
    })
    data.lookups = buildGameDataLookups(data)
    useGameDataStore.setState({ gameData: data })
    return data
  }
  const data = publish([exactPrinting])
  useCharacterStore.setState({
    characters: [character],
    activeCharacterId: character.id,
    activeCharacter: character,
  })
  const before = JSON.stringify(character)
  const hook = renderHook(() => {
    const calculation = useCharacterCalculationContext(character)
    const catalogs = useClassChoiceFeatureCatalogs()
    const actions = useCharacterActions(character, calculation)
    return { calculation, catalogs, actions }
  })
  const initial = hook.result.current
  expect(initial.catalogs).toBe(initial.calculation?.classChoices.catalogs)
  expect(initial.actions.find((action) => action.id === 'weapon:owned-0')?.attackBonus).toBe(6)
  if (!initial.calculation || !data.lookups) throw new Error('Missing shared calculation')
  const pdf = projectCharacterSheetViewModel(initial.calculation, data.lookups)
  expect(pdf.weaponRows[0]).toMatchObject({ attackBonus: '+6', damage: '1d4 + 4' })
  expect(mapCharacterSheet2014(pdf).textFields['Attack.1.To Hit']).toBe('+6')
  expect(mapCharacterSheet2014(pdf).textFields['Attack.1.Damage']).toBe('1d4 + 4')
  expect(mapCharacterSheet2014Official(pdf).textFields['Wpn1 AtkBonus']).toBe('+6')
  expect(mapCharacterSheet2014Official(pdf).textFields['Wpn1 Damage']).toBe('1d4 + 4 Pierc.')
  expect(mapCharacterSheet2024(pdf).textFields.Text_67).toBe('+6')
  expect(mapCharacterSheet2024(pdf).textFields.Text_73).toBe('1d4 + 4 Piercing')
  render(
    <MemoryRouter initialEntries={['/build/overview']}>
      <RulesPreviewManager>
        <BuildOverviewPage />
      </RulesPreviewManager>
    </MemoryRouter>,
  )
  fireEvent.keyDown(await screen.findByRole('tab', { name: 'Attacks & actions' }), { key: 'Enter' })
  const user = userEvent.setup()
  const readAttackPreview = async () => {
    await user.click(screen.getByRole('button', { name: 'Dagger of Venom' }))
    const preview = within(await screen.findByRole('dialog', { name: 'Dagger of Venom preview' }))
    const hasExactRules = !!preview.queryByText(exactRules)
    expect(preview.getByText('Dagger of Venom · DMG')).toBeTruthy()
    expect(preview.queryByText(/to hit/)).toBeNull()
    expect(preview.queryByText(competingRules)).toBeNull()
    await user.keyboard('{Escape}')
    return hasExactRules
  }
  expect(await readAttackPreview()).toBe(true)
  await act(() =>
    publish([{ ...venom, source: 'XDMG', bonusWeapon: '+3', entries: [competingRules] }]),
  )
  expect(hook.result.current.catalogs).not.toBe(initial.catalogs)
  expect(hook.result.current.catalogs).toBe(hook.result.current.calculation?.classChoices.catalogs)
  expect(
    hook.result.current.actions.find((action) => action.id === 'weapon:owned-0')?.attackBonus,
  ).toBe(5)
  expect(await readAttackPreview()).toBe(false)
  await act(() => publish([exactPrinting]))
  expect(
    hook.result.current.actions.find((action) => action.id === 'weapon:owned-0')?.attackBonus,
  ).toBe(6)
  expect(await readAttackPreview()).toBe(true)
  expect(JSON.stringify(useCharacterStore.getState().activeCharacter)).toBe(before)
})

test('unsupported weapon note is visible in source effects and Overview and warns in PDF preflight even unattuned', async () => {
  const data: Item5e = { ...venom, name: 'Hazirawn', source: 'HotDQ', reqAttune: true }
  const character = characterWithWeapons([data])
  character.allowedSources = ['HotDQ']
  const gameData = makeGameDataFixture({
    items: [data],
    sources: [{ abbreviation: 'HotDQ', name: 'Hoard of the Dragon Queen', group: 'Adventure' }],
  })
  gameData.lookups = buildGameDataLookups(gameData)
  useGameDataStore.setState({ gameData })
  useCharacterStore.setState({
    characters: [character],
    activeCharacter: character,
    activeCharacterId: character.id,
  })
  const { result } = renderHook(() => useCharacterCalculationContext(character))
  const calculation = result.current!
  render(
    <SourceDerivedEffects
      effects={calculation.effects.declarations}
      resolutionContext={calculation.effects.resolutionContext}
    />,
  )
  expect(
    screen.getByText(/Its \+1 unattuned and \+2 attuned bonuses need manual handling\./),
  ).toBeTruthy()
  cleanup()
  render(
    <MemoryRouter initialEntries={['/build/overview']}>
      <RulesPreviewManager>
        <BuildOverviewPage />
      </RulesPreviewManager>
    </MemoryRouter>,
  )
  fireEvent.keyDown(await screen.findByRole('tab', { name: 'Traits' }), { key: 'Enter' })
  const conditional = within(screen.getByText('Conditional notes').closest('section')!)
  fireEvent.click(conditional.getByRole('button', { name: /Hazirawn/i }))
  const preview = within(await screen.findByRole('dialog', { name: /Hazirawn.*preview/i }))
  expect(
    preview.getByText('Its +1 unattuned and +2 attuned bonuses need manual handling.'),
  ).toBeTruthy()
  const pdf = createCurrentCharacterSheetViewModel(character, gameData.lookups!)
  expect(pdf.weaponRows[0]).toMatchObject({ attackBonus: '+5', damage: '1d4 + 3' })
  const warning = getPdfExportPreflight(
    '2014-custom',
    pdf,
    null,
    calculation.effects.declarations,
    calculation.effects.resolutionContext,
  )
  expect(warning.issues).toContainEqual(
    expect.objectContaining({
      id: 'unsupported:item:owned-0:weapon-note',
      category: 'unsupported',
    }),
  )
})
