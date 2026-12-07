import { existsSync, readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { useSpellProfileMutations } from '@/hooks/character/useSpellProfileMutations'
import { useSpellSlots } from '@/hooks/character/useSpellSlots'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseFeats } from '@/lib/5etools/parsers/basic'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import { confirmFeatOptionsCommand } from '@/lib/character/commands/confirmFeatOptions'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import { SpellsPage } from '@/pages/spells/SpellsPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Spell5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { setActiveCharacter } from '../fixtures/characterStoreFixtures'
import { makeGameDataFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'
import {
  spellTrainingBackground as background,
  spellTrainingFeat as feat,
  makeFixedSpellPrintingCharacter,
  makeNonracialSourceCharacter,
} from '../fixtures/nonracialSourceCharacter'
import { finishBonusSelection } from '../fixtures/spellEditing'

const options = { spells: ['Toll the Dead|XGE'] }
const requested = makeSpellFixture({ name: 'Toll the Dead', source: 'XGE', level: 0 })
const printingRules = (spells: Spell5e[]) =>
  makeGameDataFixture({ feats: [feat], backgrounds: [background], spells })

function install(target = 'XGE') {
  const original = makeFixedSpellPrintingCharacter()
  const result = commitFeatOptionsCommand(
    original,
    original.provenance,
    feat,
    { spells: [`Toll the Dead|${target}`] },
    [{ ...requested, source: target }],
  )
  const character = characterPersistenceSchema.parse({
    ...original,
    ...result.characterPatch,
    provenance: result.provenanceUpdate,
  })
  useCharacterStore.setState({
    characters: [character],
    activeCharacter: character,
    activeCharacterId: character.id,
    isActiveCharacterDirty: false,
  })
  const data = printingRules([
    requested,
    { ...requested, source: 'XPHB' },
    makeSpellFixture({ name: 'Light', source: 'XPHB', level: 0 }),
  ])
  useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
  return character
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useCharacterStore.setState({
    characters: [],
    activeCharacter: null,
    activeCharacterId: null,
    isActiveCharacterDirty: false,
  })
  useGameDataStore.setState({ gameData: null })
})

test.runIf(existsSync('data/feats.json'))(
  'Spells spends one shared Quick Ritual use and restores it after a long rest',
  async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
    Element.prototype.hasPointerCapture = () => false
    Element.prototype.setPointerCapture = () => undefined
    Element.prototype.releasePointerCapture = () => undefined
    Element.prototype.scrollIntoView = () => undefined
    const ritual = parseFeats(JSON.parse(readFileSync('data/feats.json', 'utf8'))).find(
      ({ name, source }) => name === 'Ritual Caster' && source === 'XPHB',
    )!
    const spells = parseSpells({
      spell: ['Alarm', 'Detect Magic', 'Comprehend Languages'].map((name) => ({
        ...makeSpellFixture({ name, source: 'XPHB', level: 1 }),
        meta: { ritual: true },
        time: [{ number: 1, unit: 'minute' }],
      })),
    }) as Spell5e[]
    const data = makeGameDataFixture({ feats: [ritual], spells })
    const lookups = buildGameDataLookups(data)
    const base = makeCharacterFixture({ originSystem: '2024', allowedSources: ['XPHB'] })
    const selected = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [ritual]),
    )
    const character = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        selected,
        confirmFeatOptionsCommand(
          selected,
          { ...ritual, selectionKind: 'bonus' },
          {},
          { abilityScore: 'wis', spells: ['Alarm|XPHB', 'Detect Magic|XPHB'] },
          { effectiveCharacter: selected, feats: [ritual], spells, lookups },
        ),
      ),
    )
    setActiveCharacter(character)
    useGameDataStore.setState({ gameData: { ...data, lookups } })
    const user = userEvent.setup()
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={['/spells?view=bonus']}>
          <SpellsPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    await user.click(screen.getByRole('button', { name: /^Add spells/ }))
    const addSpells = within(screen.getByRole('dialog'))
    await user.type(
      addSpells.getByRole('textbox', { name: 'Search add bonus spells' }),
      'Comprehend',
    )
    await user.click(addSpells.getByText('Comprehend Languages'))
    await user.click(addSpells.getByRole('button', { name: 'Confirm' }))
    const spellsBeforeUse = useCharacterStore.getState().activeCharacter?.spells
    await user.click(screen.getByRole('button', { name: 'Quick Ritual' }))
    expect(
      (screen.getByRole('button', { name: 'Use Quick Ritual' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    await user.click(screen.getByRole('combobox', { name: 'Prepared ritual' }))
    expect(screen.getByRole('option', { name: /Comprehend Languages/ })).toBeTruthy()
    await user.click(screen.getByRole('option', { name: /Alarm.*1 minute/ }))
    await user.click(screen.getByRole('button', { name: 'Use Quick Ritual' }))
    expect(
      characterPersistenceSchema.parse(useCharacterStore.getState().activeCharacter),
    ).toMatchObject({ quickRitualUsed: true, spells: spellsBeforeUse })
    await user.click(screen.getByRole('button', { name: 'Quick Ritual' }))
    expect(screen.getByText('Your Quick Ritual use has been spent.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Restore after Long Rest' }))
    expect(useCharacterStore.getState().activeCharacter?.quickRitualUsed).toBeUndefined()
    await user.click(screen.getByRole('button', { name: 'Quick Ritual' }))
    await user.click(screen.getByRole('combobox', { name: 'Prepared ritual' }))
    expect(screen.getByRole('option', { name: /Detect Magic/ })).toBeTruthy()
  },
)

test.runIf(existsSync('data/feats.json'))(
  'Familiar Friend shows its prepared spell and both casting modes in the Editor',
  () => {
    const declarations = parseFeats(JSON.parse(readFileSync('data/feats.json', 'utf8')))
    const familiar = declarations.find(
      ({ name, source }) => name === 'Familiar Friend' && source === 'AU',
    )!
    const spell = makeSpellFixture({ name: 'Find Familiar', source: 'XPHB', level: 1 })
    const data = makeGameDataFixture({
      feats: [familiar],
      spells: parseSpells({ spell: [spell] }) as Spell5e[],
    })
    const lookups = buildGameDataLookups(data)
    const base = makeCharacterFixture({ originSystem: '2024', allowedSources: ['XPHB', 'AU'] })
    const selected = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [familiar]),
    )
    const configured = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        selected,
        confirmFeatOptionsCommand(
          selected,
          { ...familiar, selectionKind: 'bonus' },
          {},
          {
            spellcastingAbility: 'int',
          },
          { effectiveCharacter: selected, feats: [familiar], lookups },
        ),
      ),
    )
    setActiveCharacter(configured)
    useGameDataStore.setState({ gameData: { ...data, lookups } })
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={['/spells?view=bonus']}>
          <SpellsPage />
        </MemoryRouter>
      </TooltipProvider>,
    )
    expect(screen.getByRole('button', { name: 'Find Familiar' })).toBeTruthy()
    expect(
      screen.getByText(
        /once per long rest without a spell slot or material components.*using spell slots/i,
      ),
    ).toBeTruthy()
    expect(screen.getByLabelText(/Always prepared.*Granted spell/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Remove Find Familiar/i })).toBeNull()
  },
)

test('adding an unrelated bonus spell retains both established printings and their ownership', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  const before = install()
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={['/spells?view=bonus']}>
        <SpellsPage />
      </MemoryRouter>
    </TooltipProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /^Add spells/ }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByRole('textbox', { name: 'Search add bonus spells' }), {
    target: { value: 'Light' },
  })
  fireEvent.click(dialog.getByText('Light'))
  fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }))
  const after = characterPersistenceSchema.parse(useCharacterStore.getState().activeCharacter)
  const special = after.spells.spellProfiles.find((profile) => profile.type === 'special')!
  expect(special.cantrips).toHaveLength(3)
  expect(special.cantrips).toEqual(
    expect.arrayContaining(['Toll the Dead|XPHB', 'Toll the Dead|XGE', 'Light|XPHB']),
  )
  expect(special.fixedSpells).toEqual(['Toll the Dead|XGE'])
  expect(after.provenance.spells['toll the dead']).toEqual(
    before.provenance.spells['toll the dead'],
  )
  expect(after.provenance.spells.light).toEqual([
    expect.objectContaining({ sourceType: 'manual', grantSource: 'XPHB' }),
  ])
  expect(after.fixedFeatOptions).toEqual(before.fixedFeatOptions)
})

test('Spells locks the feat printing while the independent manual printing remains removable', () => {
  install()
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={['/spells?view=bonus']}>
        <SpellsPage />
      </MemoryRouter>
    </TooltipProvider>,
  )
  expect(screen.queryByRole('button', { name: 'Remove Toll the Dead|XGE' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Remove Toll the Dead|XPHB' }))
  const after = useCharacterStore.getState().activeCharacter!
  expect(
    after.spells.spellProfiles.find((profile) => profile.type === 'special')?.cantrips,
  ).toEqual(['Toll the Dead|XGE'])
  expect(after.provenance.spells['toll the dead'].map((tag) => tag.sourceType)).toEqual([
    'class',
    'feat',
  ])
})

test('the mutation boundary independently protects the exact feat target', () => {
  const before = install()
  const { result } = renderHook(() => {
    const character = useCharacterStore((state) => state.activeCharacter)!
    return useSpellProfileMutations(character.spells.spellProfiles)
  })
  act(() =>
    result.current.removeSpellFromProfile('special:unrestricted', 'Toll the Dead|XGE', 'cantrip'),
  )
  expect(useCharacterStore.getState().activeCharacter).toBe(before)
  expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)
  act(() =>
    result.current.removeSpellFromProfile('special:unrestricted', 'Toll the Dead|XPHB', 'cantrip'),
  )
  expect(
    useCharacterStore
      .getState()
      .activeCharacter?.spells.spellProfiles.find((profile) => profile.type === 'special')
      ?.cantrips,
  ).toEqual(['Toll the Dead|XGE'])
})

test('rejected feat edits leave the whole draft, timestamp and dirty status unchanged', () => {
  const before = install()
  const { result } = renderHook(useFeatProvenanceMutations)
  act(() =>
    result.current.editFeatWithOptions(
      feat,
      options,
      { spells: ['Toll the Dead|ABSENT'], skills: ['Arcana'] },
      [requested],
    ),
  )
  expect(useCharacterStore.getState().activeCharacter).toBe(before)
  expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)
})

test('the actual Spells page follows a refreshed kind and Clear unlocks its remaining manual owner', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  install('XPHB')
  const data = printingRules([{ ...requested, source: 'XPHB', level: 1 }])
  await act(async () => {
    useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
    await useCharacterStore.getState().saveActiveCharacter()
  })
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={['/spells?view=bonus']}>
        <SpellsPage />
      </MemoryRouter>
    </TooltipProvider>,
  )
  const after = characterPersistenceSchema.parse(useCharacterStore.getState().activeCharacter)
  expect(
    after.spells.spellProfiles.find((profile) => profile.type === 'special')?.spellsKnown,
  ).toEqual(['Toll the Dead|XPHB'])
  expect(screen.queryByRole('button', { name: 'Remove Toll the Dead|XPHB' })).toBeNull()
  expect(
    screen.getAllByRole('img', {
      name: 'Always prepared, exempt from the preparation limit. Granted spell — cannot be removed.',
    }),
  ).toHaveLength(1)
  expect(screen.queryByText('Cantrips')).toBeNull()
  expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
  const { result } = renderHook(useFeatProvenanceMutations)
  act(() => result.current.editFeatWithOptions(feat, { spells: ['Toll the Dead|XPHB'] }, {}, []))
  expect(
    useCharacterStore
      .getState()
      .activeCharacter?.spells.spellProfiles.find((profile) => profile.type === 'special')
      ?.fixedSpells,
  ).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Remove Toll the Dead|XPHB' }))
  const removed = characterPersistenceSchema.parse(useCharacterStore.getState().activeCharacter)
  expect(
    removed.spells.spellProfiles.find((profile) => profile.type === 'special')?.spellsKnown,
  ).toEqual([])
  expect(removed.provenance.spells['toll the dead'].map((tag) => tag.sourceType)).toEqual(['class'])
})

test.each(
  [0, 1].flatMap((level) => ['add', 'bulk'].map((action) => ({ level, action }))),
)('cached missing-index metadata $level governs actual $action edits', async ({
  level,
  action,
}) => {
  const original = characterPersistenceSchema.parse(makeNonracialSourceCharacter())
  useCharacterStore.setState({
    characters: [original],
    activeCharacter: original,
    activeCharacterId: original.id,
    isActiveCharacterDirty: false,
  })
  const data = makeGameDataFixture({
    spells: [makeSpellFixture({ name: 'Light', source: 'XPHB', level })],
  })
  useGameDataStore.getState().setGameData(data)
  expect(data.lookups).toBeUndefined()
  expect(useGameDataStore.getState().gameData?.spells).toBe(data.spells)
  const { result } = renderHook(() => {
    const slots = useSpellSlots()
    return useSpellProfileMutations(slots.spellProfiles)
  })
  act(() => {
    if (action === 'add')
      finishBonusSelection(result.current, 'Light|XPHB', level === 0 ? 'spell' : 'cantrip')
    else
      result.current.setProfileSpells(
        'special:unrestricted',
        ['Toll the Dead|XPHB', ...(level === 1 ? ['Light|XPHB'] : [])],
        level === 0 ? ['Light|XPHB'] : [],
      )
  })
  await act(async () => {
    await useCharacterStore.getState().saveActiveCharacter()
  })
  useGameDataStore.getState().setGameData(makeGameDataFixture())
  const saved = characterPersistenceSchema.parse(useCharacterStore.getState().characters[0])
  const profile = saved.spells.spellProfiles.find((profile) => profile.type === 'special')!
  expect(profile.cantrips).toEqual(
    level === 0 ? ['Toll the Dead|XPHB', 'Light|XPHB'] : ['Toll the Dead|XPHB'],
  )
  expect(profile.spellsKnown).toEqual(level === 1 ? ['Light|XPHB'] : [])
  expect(saved.provenance.spells.light).toEqual([
    expect.objectContaining({ sourceType: 'manual', grantSource: 'XPHB' }),
  ])
})
