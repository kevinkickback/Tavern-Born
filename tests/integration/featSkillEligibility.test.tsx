import { existsSync, readFileSync } from 'node:fs'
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
import { getCreatorRaceProficiencyReader } from '@/components/character/wizard/creatorChoiceGroups'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { isAuditedSkilledFeat } from '@/lib/5etools/featSkillRules'
import { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseFeats, parseItems } from '@/lib/5etools/parsers/basic'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import { prepareToolProficiencySources } from '@/lib/5etools/toolProficiencySource'
import { buildClassChoiceOwner } from '@/lib/character/buildChoices'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { applyManualProficiencyCommand } from '@/lib/character/commands/equipmentCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
  replaceFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import { canChangeFeatExpertise } from '@/lib/character/featExpertiseSelections'
import { canChangeSkilledSkills, getSkilledSkillPool } from '@/lib/character/featSkillSelections'
import { projectHomebrewBundles } from '@/lib/homebrew/bundleActivation'
import { withoutSheetDescriptions } from '@/lib/pdf/characterSheetViewModel'
import { ClassBuildChoiceEditor } from '@/pages/build/choices/ClassBuildChoiceEditor'
import {
  CharacterEditingContext,
  createCharacterEditingDraft,
} from '@/store/characterEditingContext'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Feat5e, Item5e, Spell5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import {
  importActiveCharacter,
  resetCharacterStore,
  setActiveCharacter,
} from '../fixtures/characterStoreFixtures'
import { makeClassProficiencyFixture } from '../fixtures/classProficiencyFixtures'
import { makeFixedSourceData } from '../fixtures/fixedProficiencyFixtures'
import { manualExpertiseFixtureGrant } from '../fixtures/manualProficiency'
import { createCurrentCharacterSheetViewModel } from '../fixtures/pdfTemplates'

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

test.runIf(existsSync('data/spells/spells-phb.json'))(
  'classic Ritual Caster can copy a ritual without discarding unavailable saved rituals',
  async () => {
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute('data-selection-scroll-container') ? 600 : 160
      })
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
    onTestFinished(() => {
      height.mockRestore()
      width.mockRestore()
    })
    const read = (path: string) => JSON.parse(readFileSync(`data/${path}.json`, 'utf8'))
    const feat = parseFeats(read('feats')).find(
      ({ name, source }) => name === 'Ritual Caster' && source === 'PHB',
    )!
    const f = makeClassProficiencyFixture('Rogue', 'PHB', 5)
    f.data.feats = [feat]
    f.data.spells = parseSpells(
      read('spells/spells-phb').spell.filter(({ name }: { name: string }) =>
        ['Detect Magic', "Leomund's Tiny Hut", "Rary's Telepathic Bond", 'Shield'].includes(name),
      ),
      { sourceLookup: read('generated/gendata-spell-source-lookup') },
    ) as Spell5e[]
    f.data.lookups = buildGameDataLookups(f.data)
    const owner = { name: feat.name, source: feat.source, selectionKind: 'bonus' as const }
    const selected = applyCharacterCommandResult(
      f.character,
      replaceBonusFeatSelectionsCommand(f.character, f.character.provenance, [feat]),
    )
    const options = {
      spellcastingClass: 'Wizard Spells',
      spells: ['Detect Magic|PHB', 'Find Familiar|PHB'],
      ritualBookSpells: ["Rary's Telepathic Bond|PHB"],
    }
    useGameDataStore.setState({ gameData: f.data })
    setActiveCharacter(selected)
    const finish = vi.fn()
    render(
      <MemoryRouter>
        <FeatOptionsModal
          open
          onOpenChange={() => {}}
          feat={feat}
          optionTarget={owner}
          initialSelections={options}
          onFinish={finish}
        />
      </MemoryRouter>,
    )
    const wizard = within(screen.getByRole('dialog', { name: 'Configure: Ritual Caster' }))
    fireEvent.click(wizard.getByRole('button', { name: 'Next' }))
    expect((wizard.getByRole('button', { name: 'Finish' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect(wizard.getByText(/Telepathic Bond.*Unavailable/)).toBeTruthy()
    fireEvent.click(wizard.getByRole('button', { name: 'Choose copied rituals' }))
    const book = within(screen.getByRole('dialog', { name: 'Copy rituals into your book' }))
    const tinyHut = await book.findByText("Leomund's Tiny Hut", { exact: true })
    expect(book.queryByText(/Shield|Telepathic Bond|Find Familiar/)).toBeNull()
    fireEvent.click(tinyHut)
    fireEvent.click(book.getByRole('button', { name: 'Confirm' }))
    fireEvent.click(wizard.getByRole('button', { name: 'Finish' }))
    expect(finish).toHaveBeenCalledWith({
      ...options,
      ritualBookSpells: ["Leomund's Tiny Hut|PHB", "Rary's Telepathic Bond|PHB"],
    })
  },
)

test.runIf(existsSync('data/items-base.json')).each([
  {
    name: 'Musician',
    source: 'XPHB',
    pool: ['Drum', 'Flute', 'Lute', 'Horn', 'Club'],
    existing: ['Flute'],
    choose: ['Drum', 'Lute', 'Horn'],
    excluded: ['Flute', 'Club'],
    field: 'tools',
  },
  {
    name: 'Weapon Master',
    source: 'PHB',
    pool: ['Club', 'Dagger', 'Longsword', 'Shortsword', 'Staff'],
    existing: [],
    choose: ['Club', 'Dagger', 'Longsword', 'Shortsword'],
    excluded: ['Staff'],
    field: 'weapons',
  },
] as const)(
  '$name offers only eligible choices and saves each selected proficiency',
  async ({ name, source, pool, existing, choose, excluded, field }) => {
    const f = makeClassProficiencyFixture('Rogue', source, 1)
    const feat = parseFeats(JSON.parse(readFileSync('data/feats.json', 'utf8'))).find(
      (row) => row.name === name && row.source === source,
    )!
    const raw = (
      JSON.parse(readFileSync('data/items-base.json', 'utf8')).baseitem as Item5e[]
    ).filter((item) => item.source === source && pool.some((name) => name === item.name))
    const parsed = parseItems({ baseitem: raw }) as Item5e[]
    f.data.itemsBase = prepareToolProficiencySources(parsed, parsed)
    f.data.feats = [feat]
    f.data.lookups = buildGameDataLookups(f.data)
    const target = { name, source, selectionKind: 'bonus' as const }
    const base = {
      ...f.character,
      proficiencies: { ...f.character.proficiencies, tools: [...existing] },
    }
    const selected = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [feat]),
    )
    useGameDataStore.setState({ gameData: f.data })
    setActiveCharacter(selected)
    const { result } = renderHook(() => useFeatProvenanceMutations())
    render(
      <MemoryRouter>
        <FeatOptionsModal
          open
          onOpenChange={() => {}}
          feat={feat}
          optionTarget={target}
          onFinish={(options) => result.current.editFeatWithOptions(target, {}, options)}
        />
      </MemoryRouter>,
    )
    const dialog = within(screen.getByRole('dialog'))
    if (field === 'weapons') {
      fireEvent.click(dialog.getByRole('button', { name: 'Strength' }))
      fireEvent.click(dialog.getByRole('button', { name: 'Next' }))
    }
    for (const unavailable of excluded)
      expect(
        dialog.queryByRole('checkbox', { name: new RegExp(`^${unavailable}(?: |$)`, 'i') }),
      ).toBeNull()
    for (const pick of choose)
      fireEvent.click(dialog.getByRole('checkbox', { name: new RegExp(`^${pick}(?: |$)`, 'i') }))
    fireEvent.click(dialog.getByRole('button', { name: 'Finish' }))
    await waitFor(() =>
      expect(active().specialFeats?.[0].options?.[field]).toEqual(
        field === 'weapons' ? choose.map((pick) => `${pick}|${source}`) : [...choose],
      ),
    )
    expect(characterPersistenceSchema.parse(active()).proficiencies[field]).toEqual(
      expect.arrayContaining([...choose, ...existing]),
    )
  },
)

test.runIf(existsSync('data/feats.json'))(
  'revised Resilient offers an untrained save and uses one pick for both benefits',
  () => {
    const f = makeClassProficiencyFixture('Rogue', 'XPHB', 1)
    const feat = parseFeats(JSON.parse(readFileSync('data/feats.json', 'utf8'))).find(
      ({ name, source }) => name === 'Resilient' && source === 'XPHB',
    )!
    const target = { name: feat.name, source: feat.source, selectionKind: 'bonus' as const }
    const base = {
      ...f.character,
      proficiencies: { ...f.character.proficiencies, savingThrows: ['constitution'] },
    }
    const selected = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [feat]),
    )
    f.data.feats = [feat]
    f.data.lookups = buildGameDataLookups(f.data)
    useGameDataStore.setState({ gameData: f.data })
    setActiveCharacter(selected)
    const { result } = renderHook(() => useFeatProvenanceMutations())
    render(
      <MemoryRouter>
        <FeatOptionsModal
          open
          onOpenChange={() => {}}
          feat={feat}
          optionTarget={target}
          onFinish={(options) => result.current.editFeatWithOptions(target, {}, options)}
        />
      </MemoryRouter>,
    )
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.queryByRole('button', { name: 'Constitution' })).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: 'Wisdom' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Finish' }))
    const saved = characterPersistenceSchema.parse(active())
    expect(saved.specialFeats?.[0].options).toEqual({ abilityScore: 'wis' })
    expect(saved.proficiencies.savingThrows).toContain('wisdom')
    expect(saved.provenance.abilityBonuses).toContainEqual(
      expect.objectContaining({
        ability: 'wisdom',
        value: 1,
        sourceTag: expect.objectContaining({ sourceName: 'Resilient' }),
      }),
    )
  },
)

test('Skill Expert rejects a disabled Homebrew skill provider and accepts its exact restoration', () => {
  const f = fixture('Skill Expert', 'TCE')
  const document = JSON.stringify({
    _meta: {
      sources: [{ json: 'StudyHB', full: 'Study background', abbreviation: 'SHB', version: '1' }],
      edition: 'classic',
    },
    background: [
      {
        name: 'Study Background',
        source: 'StudyHB',
        skillProficiencies: [{ insight: true }],
        entries: ['Study people.'],
      },
      {
        name: 'Herbal Background',
        source: 'StudyHB',
        skillProficiencies: [{ medicine: true }],
        entries: ['Study plants.'],
      },
    ],
  })
  const preview = prepareHomebrewPack(document, f.data, [], undefined, true)
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  const background = preview.data.backgrounds.find((row) => row.name === 'Study Background')!
  f.character.allowedSources = [...f.character.allowedSources!, background.source]
  f.character = applyCharacterCommandResult(
    f.character,
    applyBackgroundSelectionCommand(
      f.character,
      f.character.provenance,
      background,
      [],
      new Map(),
      {},
      undefined,
      true,
      f.data.feats,
    ),
  )
  expect(f.character.proficiencies.skills).toContain('insight')
  f.character.allowedSources = f.character.allowedSources!.filter(
    (source) => source !== background.source,
  )
  let laterOrigin: typeof f.character = {
    ...f.character,
    allowedSources: [...f.character.allowedSources!, background.source],
  }
  const herbal = preview.data.backgrounds.find((row) => row.name === 'Herbal Background')!
  laterOrigin = applyCharacterCommandResult(
    laterOrigin,
    applyBackgroundSelectionCommand(
      laterOrigin,
      laterOrigin.provenance,
      herbal,
      [],
      new Map(),
      {},
      undefined,
      true,
      f.data.feats,
    ),
  )
  laterOrigin = applyCharacterCommandResult(
    laterOrigin,
    applyManualProficiencyCommand(
      laterOrigin,
      laterOrigin.provenance,
      'skills',
      'persuasion',
      true,
    ),
  )
  laterOrigin.allowedSources = f.character.allowedSources
  f.data = projectHomebrewBundles(preview.data, {
    schemaVersion: 5,
    revision: 'study',
    packs: [],
    origins: [
      {
        id: 'study',
        filename: 'study.json',
        sources: [{ id: background.source, name: 'Study background', version: '1' }],
        document,
      },
    ],
    entries: [
      {
        id: 'study-background',
        originId: 'study',
        family: 'background',
        row: { ...background },
        approved: true,
      },
      {
        id: 'herbal-background',
        originId: 'study',
        family: 'background',
        row: { ...herbal },
        approved: true,
      },
    ],
    bundles: [
      {
        id: 'study',
        name: 'Study background',
        description: '',
        entryIds: ['study-background', 'herbal-background'],
        referenceOriginIds: [],
      },
    ],
    deletedEntries: [],
  })
  f.data.lookups = buildGameDataLookups(f.data)
  store(f)
  const additionalSkills = (draft: typeof f.character, feats: readonly Feat5e[]) =>
    getCreatorRaceProficiencyReader(
      draft,
      laterOrigin,
      feats,
      useGameDataStore.getState().gameData,
    )('skills')
  const { result } = renderHook(() => useFeatProvenanceMutations(additionalSkills))
  const options = { abilityScore: 'dex', skills: ['acrobatics'], expertiseSkill: 'insight' }
  const before = active()
  act(() => result.current.editFeatWithOptions(f.target, {}, options))
  expect(active()).toBe(before)
  const modal = render(
    <MemoryRouter>
      <FeatOptionsModal
        open
        onOpenChange={() => {}}
        feat={f.feat}
        optionTarget={f.target}
        proficientSkillNames={before.proficiencies.skills}
        additionalProficientSkillNames={additionalSkills(before, f.data.feats)}
        onFinish={() => {}}
      />
    </MemoryRouter>,
  )
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: 'Dexterity' }))
  fireEvent.click(dialog.getByRole('button', { name: 'Next' }))
  fireEvent.click(dialog.getByRole('checkbox', { name: /^acrobatics$/i }))
  fireEvent.click(dialog.getByRole('button', { name: 'Next' }))
  expect(dialog.queryByRole('button', { name: /^insight$/i })).toBeNull()
  expect(dialog.queryByRole('button', { name: /^medicine$/i })).toBeNull()
  expect(dialog.getByRole('button', { name: /^persuasion$/i })).toBeTruthy()
  expect(dialog.getByRole('button', { name: /^history$/i })).toBeTruthy()
  modal.unmount()
  act(() =>
    useCharacterStore.getState().updateCharacter(before.id, {
      allowedSources: [...before.allowedSources!, 'HB-BUNDLE:STUDY'],
    }),
  )
  act(() => result.current.editFeatWithOptions(f.target, {}, options))
  const reopened = characterPersistenceSchema.parse(active())
  expect(reopened.proficiencies.expertise).toContain('insight')
  expect(reopened.proficiencies.skills).toContain('history')
  expect(reopened.proficiencies.skills).not.toContain('persuasion')
  expect(reopened.proficiencies.skills).not.toContain('medicine')
})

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
  const names = withoutSheetDescriptions(
    createCurrentCharacterSheetViewModel(saved, { featsByKey: f.data.lookups!.featsByKey }),
  )
  expect(names.featChoiceSummaries).toEqual([
    `Skilled proficiencies: Acrobatics, Athletics, ${tool}`,
  ])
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
    fireEvent.click(screen.getByRole('button', { name: 'Choose feat' }))
    const picker = within(await screen.findByRole('dialog', { name: 'Choose a feat' }))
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
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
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
