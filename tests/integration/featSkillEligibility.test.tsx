import { readFileSync } from 'node:fs'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { isAuditedSkilledFeat } from '@/lib/5etools/featSkillRules'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { buildClassChoiceOwner } from '@/lib/character/buildChoices'
import { applyManualProficiencyCommand } from '@/lib/character/commands/equipmentCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
  replaceFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import { canChangeFeatExpertise } from '@/lib/character/featExpertiseSelections'
import { canChangeSkilledSkills, getSkilledSkillPool } from '@/lib/character/featSkillSelections'
import { ClassBuildChoiceEditor } from '@/pages/build/choices/ClassBuildChoiceEditor'
import {
  CharacterEditingContext,
  createCharacterEditingDraft,
} from '@/store/characterEditingContext'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Feat5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import {
  importActiveCharacter,
  resetCharacterStore,
  setActiveCharacter,
} from '../fixtures/characterStoreFixtures'
import { makeClassProficiencyFixture } from '../fixtures/classProficiencyFixtures'
import { makeFixedSourceData } from '../fixtures/fixedProficiencyFixtures'
import { manualExpertiseFixtureGrant } from '../fixtures/manualProficiency'

const skilled = JSON.parse(
  readFileSync('tests/fixtures/skilledFeatSources.json', 'utf8'),
) as Feat5e[]
const experts = JSON.parse(
  readFileSync('tests/fixtures/expertiseFeatSources.json', 'utf8'),
) as Feat5e[]
const active = () => useCharacterStore.getState().activeCharacter!
afterEach(() => {
  cleanup()
  resetCharacterStore()
  useGameDataStore.setState({ gameData: null })
})
function fixture(name: string, source: string) {
  resetCharacterStore()
  const f = makeClassProficiencyFixture('Rogue', source === 'XPHB' ? 'XPHB' : 'PHB', 1)
  f.data.feats = [...skilled, ...experts]
  f.data.items = makeFixedSourceData().data.items
  f.data.lookups = buildGameDataLookups(f.data)
  const feat = f.data.feats.find((row) => row.name === name && row.source === source)!
  const target = { ...feat, selectionKind: 'bonus' as const }
  for (const command of [replaceBonusFeatSelectionsCommand, replaceFeatSelectionsCommand])
    f.character = applyCharacterCommandResult(
      f.character,
      command(f.character, f.character.provenance, [feat]),
    )
  return { ...f, feat, target }
}
function store(f: ReturnType<typeof fixture>) {
  useGameDataStore.setState({ gameData: f.data })
  setActiveCharacter(f.character)
}

test.each([
  'PHB',
  'XPHB',
])('%s Skilled uses one mixed quota, applies exact grants, and clears them', async (source) => {
  const f = fixture('Skilled', source)
  store(f)
  const { result } = renderHook(() => useFeatProvenanceMutations())
  const before = active()
  act(() => result.current.editFeatWithOptions(f.target, {}, { skills: ['stealth'] }))
  expect(active()).toBe(before)
  render(
    <MemoryRouter>
      <FeatOptionsModal
        open
        onOpenChange={() => {}}
        feat={f.feat}
        optionTarget={f.target}
        onFinish={(options) => result.current.editFeatWithOptions(f.target, {}, options)}
      />
    </MemoryRouter>,
  )
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText('Choose 3 skill or tool proficiencies')).toBeTruthy()
  expect(dialog.queryByRole('checkbox', { name: /^stealth$/i })).toBeNull()
  const gameSet = 'Three-Dragon Ante Set'
  const tool = source === 'PHB' ? 'Vehicles (Land)' : gameSet
  expect(dialog.getAllByRole('checkbox', { name: /^Three-Dragon Ante Set$/i })).toHaveLength(1)
  expect(!!dialog.queryByRole('checkbox', { name: /^Vehicles \(Land\)$/i })).toBe(source === 'PHB')
  for (const name of ['acrobatics', 'athletics'])
    fireEvent.click(dialog.getByRole('checkbox', { name: new RegExp('^' + name + '$', 'i') }))
  fireEvent.click(dialog.getByRole('checkbox', { name: tool }))
  expect(
    (dialog.getByRole('checkbox', { name: /^deception$/i }) as HTMLInputElement).disabled,
  ).toBe(true)
  fireEvent.click(dialog.getByRole('button', { name: 'Finish' }))
  await waitFor(() =>
    expect(active().specialFeats?.[0].options).toEqual({
      skills: ['acrobatics', 'athletics'],
      tools: [tool],
    }),
  )
  const saved = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(active())))
  expect(saved.feats[0].options).toBeUndefined()
  expect(saved.proficiencies.tools).toContain(tool)
  expect(saved.provenance.proficiencies.tools[tool.toLowerCase()]).toHaveLength(1)
  expect(getSkilledSkillPool(saved, saved, f.target, f.data.feats)).toContain('acrobatics')
  const ordinary = { ...f.target, selectionKind: 'ordinary' as const }
  expect(getSkilledSkillPool(saved, saved, ordinary, f.data.feats)).not.toContain('acrobatics')
  expect(
    canChangeSkilledSkills(
      saved,
      saved,
      f.target,
      { skills: [' Acrobatics ', 'athletics', 'deception'] },
      f.data.feats,
    ),
  ).toBe(true)
  act(() => result.current.clearFeatWithOptions(f.target, saved.specialFeats![0].options!))
  expect(active().proficiencies.skills).not.toContain('acrobatics')
  expect(active().proficiencies.skills).toContain('stealth')
  expect(active().proficiencies.tools).not.toContain(tool)
  expect(characterPersistenceSchema.safeParse(active()).success).toBe(true)
})

test('Skilled rechecks a new proficiency gained while its picker is open before Finish or mutation', () => {
  const f = fixture('Skilled', 'PHB')
  store(f)
  const { result } = renderHook(() => useFeatProvenanceMutations())
  render(
    <MemoryRouter>
      <FeatOptionsModal
        open
        onOpenChange={() => {}}
        feat={f.feat}
        optionTarget={f.target}
        onFinish={(options) => result.current.editFeatWithOptions(f.target, {}, options)}
      />
    </MemoryRouter>,
  )
  const dialog = within(screen.getByRole('dialog'))
  for (const name of ['acrobatics', 'athletics', 'deception'])
    fireEvent.click(dialog.getByRole('checkbox', { name: new RegExp('^' + name + '$', 'i') }))
  const finish = dialog.getByRole('button', { name: 'Finish' })
  expect(finish.hasAttribute('disabled')).toBe(false)
  act(() => {
    const current = active()
    const change = applyManualProficiencyCommand(
      current,
      current.provenance,
      'skills',
      'acrobatics',
      true,
    )
    useCharacterStore.getState().updateCharacter(current.id, {
      ...change.characterPatch,
      provenance: change.provenanceUpdate,
    })
  })
  expect(finish.hasAttribute('disabled')).toBe(true)
  expect(dialog.getByText('Already proficient')).toBeTruthy()
  const before = active()
  act(() =>
    result.current.editFeatWithOptions(
      f.target,
      {},
      {
        skills: ['acrobatics', 'athletics', 'deception'],
      },
    ),
  )
  expect(active()).toBe(before)
  fireEvent.click(dialog.getByRole('checkbox', { name: /^acrobatics/i }))
  fireEvent.click(dialog.getByRole('checkbox', { name: /^performance$/i }))
  expect(finish.hasAttribute('disabled')).toBe(false)
  fireEvent.click(finish)
  expect(active().specialFeats![0].options?.skills).toEqual([
    'athletics',
    'deception',
    'performance',
  ])
  expect(active().proficiencies.skills).toContain('acrobatics')
  expect(characterPersistenceSchema.safeParse(active()).success).toBe(true)
})

test('an open Skilled picker cannot commit into a replacement draft with the same character ID', () => {
  const f = fixture('Skilled', 'XPHB')
  useGameDataStore.setState({ gameData: f.data })
  const opening = createCharacterEditingDraft(f.character)
  const replacement = createCharacterEditingDraft(f.character)
  function Setup() {
    const { editFeatWithOptions } = useFeatProvenanceMutations()
    return (
      <FeatOptionsModal
        open
        onOpenChange={() => {}}
        feat={f.feat}
        optionTarget={f.target}
        onFinish={(choices) => editFeatWithOptions(f.target, {}, choices)}
      />
    )
  }
  const modal = (draft: typeof opening) => (
    <MemoryRouter>
      <CharacterEditingContext.Provider value={draft}>
        <Setup />
      </CharacterEditingContext.Provider>
    </MemoryRouter>
  )
  const { rerender } = render(modal(opening))
  const dialog = within(screen.getByRole('dialog'))
  for (const name of [/^acrobatics$/i, /^athletics$/i, /^deception$/i])
    fireEvent.click(dialog.getByRole('checkbox', { name }))
  rerender(modal(replacement))
  const finish = screen.getByRole('button', { name: 'Finish' })
  expect(finish.hasAttribute('disabled')).toBe(false)
  fireEvent.click(finish)
  expect(opening.getState().activeCharacter).toBe(f.character)
  expect(replacement.getState().activeCharacter).toBe(f.character)
})

test('Build advancement publishes Skilled setup and its history only after Done and Save', async () => {
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  onTestFinished(() => {
    height.mockRestore()
    width.mockRestore()
  })
  const f = makeClassProficiencyFixture('Rogue', 'PHB', 4)
  f.data.feats = skilled.filter(({ source }) => source === 'PHB')
  f.data.lookups = buildGameDataLookups(f.data)
  useGameDataStore.setState({ gameData: f.data })
  await act(async () => importActiveCharacter(f.character))
  const original = active()
  const open = () => {
    const entry = original.classProgression[0]
    return render(
      <MemoryRouter>
        <ClassBuildChoiceEditor
          choice={{
            ...buildClassChoiceOwner(entry),
            id: 'rogue-4',
            label: 'Ability Score Improvement',
            type: 'Advancement',
            selected: [],
            required: true,
            status: 'empty',
            destination: '/build/class',
          }}
          editor={{ kind: 'advancement', entry, level: 4 }}
          character={original}
          onClose={() => {}}
        />
      </MemoryRouter>,
    )
  }
  const chooseSkills = async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Choose$/ }))
    const picker = within(await screen.findByRole('dialog', { name: 'Choose Feat' }))
    fireEvent.click(await picker.findByText('Skilled', { selector: 'span', exact: true }))
    fireEvent.click(picker.getByRole('button', { name: 'Confirm' }))
    const setup = within(await screen.findByRole('dialog', { name: 'Configure: Skilled' }))
    for (const skill of ['Acrobatics', 'Athletics', 'Deception'])
      fireEvent.click(setup.getByRole('checkbox', { name: skill }))
    fireEvent.click(setup.getByRole('button', { name: 'Finish' }))
  }
  const first = open()
  await chooseSkills()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  first.unmount()
  expect(active()).toBe(original)
  expect(useCharacterStore.getState().characters[0].history).toBeUndefined()

  open()
  await chooseSkills()
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  expect(active().feats[0].options?.skills).toEqual(['acrobatics', 'athletics', 'deception'])
  expect(useCharacterStore.getState().characters[0].history).toBeUndefined()
  await act(async () => useCharacterStore.getState().saveActiveCharacter())
  const entries = useCharacterStore.getState().characters[0].history?.entries ?? []
  expect(entries).toEqual([
    expect.objectContaining({
      kind: 'feat-selection',
      owner: { type: 'class-slot', slot: { name: 'Rogue', source: 'PHB', level: 4 } },
      before: [],
      after: [{ name: 'Skilled', source: 'PHB' }],
    }),
    expect.objectContaining({
      kind: 'skilled-skills',
      feat: { name: 'Skilled', source: 'PHB' },
      owner: 'selection:ordinary',
      before: [],
      after: ['acrobatics', 'athletics', 'deception'],
    }),
  ])
  expect(entries[0].operationId).toBe(entries[1].operationId)
})

test('Skilled retains source-unavailable own picks and independent overlap but rejects additions, changed sources and stale new proficiency', () => {
  const f = fixture('Skilled', 'PHB')
  f.character = applyCharacterCommandResult(
    f.character,
    commitFeatOptionsCommand(f.character, f.character.provenance, f.target, {
      skills: ['acrobatics'],
    }),
  )
  f.character = applyCharacterCommandResult(
    f.character,
    applyManualProficiencyCommand(
      f.character,
      f.character.provenance,
      'skills',
      'acrobatics',
      true,
    ),
  )
  for (const feats of [
    [],
    [f.feat, f.feat],
    [{ ...f.feat, entries: ['Changed'] }],
    [{ ...f.feat, expertise: [{ anyProficientSkill: 1 }] }],
  ]) {
    expect(
      canChangeSkilledSkills(f.character, f.character, f.target, { skills: ['acrobatics'] }, feats),
    ).toBe(true)
    expect(
      canChangeSkilledSkills(f.character, f.character, f.target, { skills: ['athletics'] }, feats),
    ).toBe(false)
  }
  expect(isAuditedSkilledFeat(f.feat)).toBe(true)
  expect(
    canChangeSkilledSkills(
      f.character,
      f.character,
      f.target,
      { skills: ['acrobatics', ' ACROBATICS '] },
      f.data.feats,
    ),
  ).toBe(false)
  store(f)
  useGameDataStore.setState({ gameData: { ...f.data, feats: [] } })
  const draft = createCharacterEditingDraft(f.character)
  const { result } = renderHook(() => useFeatProvenanceMutations(), {
    wrapper: ({ children }) => (
      <CharacterEditingContext.Provider value={draft}>{children}</CharacterEditingContext.Provider>
    ),
  })
  const before = draft.getState().activeCharacter
  act(() =>
    result.current.editFeatWithOptions(f.target, { skills: ['stale'] }, { skills: ['athletics'] }),
  )
  expect(draft.getState().activeCharacter).toBe(before)
  act(() => result.current.clearFeatWithOptions(f.target, {}))
  expect(draft.getState().activeCharacter).toBe(before)
  act(() =>
    result.current.editFeatWithOptions(
      f.target,
      { skills: ['acrobatics'] },
      {
        skills: ['acrobatics'],
        abilityScore: 'int',
      },
    ),
  )
  expect(draft.getState().activeCharacter).toBe(before)
  act(() => {
    result.current.editFeatWithOptions(
      f.target,
      { skills: ['acrobatics'] },
      { skills: ['acrobatics'] },
    )
  })
  expect(draft.getState().pendingHistory).toEqual([])
  act(() => result.current.clearFeatWithOptions(f.target, { skills: ['acrobatics'] }))
  const cleared = draft.getState()
  expect(cleared.activeCharacter?.specialFeats?.[0].options).toEqual({})
  expect(cleared.activeCharacter?.proficiencies.skills).toContain('acrobatics')
  expect(cleared.pendingHistory).toEqual([
    expect.objectContaining({
      kind: 'skilled-skills',
      feat: { name: 'Skilled', source: 'PHB' },
      owner: 'selection:bonus',
      before: ['acrobatics'],
      after: [],
    }),
  ])
})

test.each([
  'TCE',
  'XPHB',
])('%s Skill Expert picker and confirmation reject another Expertise grant', (source) => {
  const f = fixture('Skill Expert', source)
  f.character = applyCharacterCommandResult(
    f.character,
    manualExpertiseFixtureGrant(f.character, f.character.provenance, 'stealth'),
  )
  store(f)
  const { result } = renderHook(() => useFeatProvenanceMutations())
  const before = active()
  act(() =>
    result.current.editFeatWithOptions(
      f.target,
      {},
      {
        abilityScore: 'dex',
        skills: ['acrobatics'],
        expertiseSkill: 'stealth',
      },
    ),
  )
  expect(active()).toBe(before)
  expect(
    canChangeFeatExpertise(
      active(),
      active(),
      f.target,
      { skills: ['acrobatics'], expertiseSkill: 'stealth' },
      f.data.feats,
    ),
  ).toBe(false)
  render(
    <MemoryRouter>
      <FeatOptionsModal
        open
        onOpenChange={() => {}}
        feat={f.feat}
        optionTarget={f.target}
        proficientSkillNames={f.character.proficiencies.skills}
        onFinish={() => {}}
      />
    </MemoryRouter>,
  )
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: 'Dexterity' }))
  fireEvent.click(dialog.getByRole('button', { name: 'Next' }))
  fireEvent.click(dialog.getByRole('checkbox', { name: /^acrobatics$/i }))
  fireEvent.click(dialog.getByRole('button', { name: 'Next' }))
  expect(dialog.queryByRole('button', { name: /^stealth$/i })).toBeNull()
  expect(dialog.getByRole('button', { name: /^acrobatics$/i })).toBeTruthy()
})
