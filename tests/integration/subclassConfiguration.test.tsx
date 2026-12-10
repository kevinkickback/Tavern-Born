import { existsSync, readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseCreatures } from '@/lib/5etools/parsers/basic'
import { parseClassDocument, parseClasses, parseClassFeatures } from '@/lib/5etools/parsers/classes'
import {
  buildClassChoiceFeatureCatalogs,
  createClassChoiceCatalogs,
  resolveClassChoiceOptions,
} from '@/lib/character/classChoiceOptions'
import { applyClassChoiceSelectionWithGrantsCommand } from '@/lib/character/commands/classChoiceCommands'
import { BuildClassPage } from '@/pages/build/class/ClassPage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Class5e, ClassFeature } from '@/types/5etools'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { resetCharacterStore, setActiveCharacter } from '../fixtures/characterStoreFixtures'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeFeatureOptionFixture, selectFeatureOption } from '../fixtures/featureOptionFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { chooseWorkbenchOption } from '../fixtures/workbenchChoiceFixtures'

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
const active = () => useCharacterStore.getState().activeCharacter!
const modal = () => within(screen.getByRole('dialog'))

function footer(name: 'Confirm' | 'Cancel' | 'Clear saved choice') {
  const candidate = modal().getByText(name, { selector: 'button' })
  const control = within(candidate.parentElement!).getByRole('button', { name })
  expect(control).toBe(candidate)
  if (name === 'Cancel') expect(control.hasAttribute('disabled')).toBe(false)
  return control
}
function mount(data: ReturnType<typeof makeGameDataFixture>, character: Character) {
  useGameDataStore.setState({ gameData: data })
  setActiveCharacter(character)
  return render(
    <MemoryRouter>
      <BuildClassPage />
    </MemoryRouter>,
  )
}
async function expand(level: number) {
  await screen.findByRole('region', { name: 'Level ' + level + ' options' })
}
function row(name: string) {
  fireEvent.change(modal().getByPlaceholderText('Search available options'), {
    target: { value: name },
  })
  return modal().findByRole('button', { name: new RegExp(`^${name}`) })
}
async function confirm() {
  const button = footer('Confirm')
  expect(button.hasAttribute('disabled')).toBe(false)
  fireEvent.click(button)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
async function pickSubclass(parent: string, name: string) {
  fireEvent.click(
    within(screen.getByRole('group', { name: parent })).getByRole('button', {
      name: new RegExp(`^(Choose|Change) ${parent.toLowerCase()}$`),
    }),
  )
  fireEvent.click(await row(name))
  fireEvent.click(footer('Confirm'))
}
function unselected(character: Character): Character {
  return {
    ...character,
    classProgression: character.classProgression.map((entry) => ({
      ...entry,
      subclass: undefined,
      subclassSource: undefined,
    })),
  }
}

function withoutDraconicSubclass(data: ReturnType<typeof makeGameDataFixture>) {
  const unavailable = {
    ...data,
    classes: data.classes.map((row) =>
      row.name === 'Sorcerer' && row.source === 'PHB'
        ? {
            ...row,
            subclasses: row.subclasses?.filter(
              (subclass) => subclass.name !== 'Draconic Bloodline' || subclass.source !== 'PHB',
            ),
          }
        : row,
    ),
  }
  unavailable.lookups = buildGameDataLookups(unavailable)
  return unavailable
}

test('later subclass Details use the exact earned rule and recover when its source returns', async () => {
  const file = 'class/class-paladin.json'
  const data = makeBundledClassCastingLayer(file)
  const { container } = mount(
    data,
    makeCharacterFixture({
      allowedSources: ['PHB'],
      classProgression: [
        {
          name: 'Paladin',
          source: 'PHB',
          levels: 7,
          subclass: 'Oath of Devotion',
          subclassSource: 'PHB',
        },
      ],
    }),
  )
  const seventh = within(await screen.findByRole('region', { name: 'Class features' }))
  const ability = /^Aura of Devotion$/
  const openAura = () => fireEvent.click(seventh.getByRole('button', { name: ability }))
  openAura()
  expect(screen.getByRole('heading', { name: ability })).toBeTruthy()
  expect(container.querySelector('[data-slot="split-pane-right"]')?.textContent).toMatch(
    /can't be charmed while you are conscious/i,
  )
  expect(seventh.queryByRole('button', { name: 'Sacred Oath feature' })).toBeNull()
  const original = JSON.stringify(active())

  const missing = makeBundledClassCastingLayer(file, (document) => {
    document.subclassFeature = document.subclassFeature.filter(
      (feature) => !(feature.name === 'Aura of Devotion' && feature.source === 'PHB'),
    )
  })
  await act(() => useGameDataStore.setState({ gameData: missing }))
  expect(seventh.queryByRole('button', { name: ability })).toBeNull()
  expect(screen.queryByRole('heading', { name: ability })).toBeNull()
  expect(seventh.getByRole('button', { name: 'Sacred Oath feature' })).toBeTruthy()

  await act(() => useGameDataStore.setState({ gameData: data }))
  openAura()
  expect(screen.getByRole('heading', { name: ability })).toBeTruthy()
  expect(JSON.stringify(active())).toBe(original)
})

test('a partially available subclass gain keeps its generic fallback while showing known rules', async () => {
  const extra = 'Additional Sacred Guard'
  const data = makeBundledClassCastingLayer('class/class-paladin.json', (document) => {
    const oath = document.subclass.find(
      (subclass) => subclass.name === 'Oath of Devotion' && subclass.source === 'PHB',
    )!
    const refs = oath.subclassFeatures as string[]
    refs.push(`${extra}|Paladin|PHB|Devotion|PHB|7|TCE`)
    document.subclassFeature.push({
      name: extra,
      source: 'TCE',
      className: 'Paladin',
      classSource: 'PHB',
      subclassShortName: 'Devotion',
      subclassSource: 'PHB',
      level: 7,
      entries: ['The character can use this rule when its source is enabled.'],
    })
  })
  const character = makeCharacterFixture({
    allowedSources: ['PHB', 'TCE'],
    classProgression: [
      {
        name: 'Paladin',
        source: 'PHB',
        levels: 7,
        subclass: 'Oath of Devotion',
        subclassSource: 'PHB',
      },
    ],
  })
  mount(data, character)
  const seventh = within(await screen.findByRole('region', { name: 'Class features' }))
  const note = 'Sacred Oath feature'
  expect(seventh.getByRole('button', { name: extra })).toBeTruthy()
  expect(seventh.queryByRole('button', { name: note })).toBeNull()

  await act(() => setActiveCharacter({ ...character, allowedSources: ['PHB'] }))
  expect(seventh.getByRole('button', { name: 'Aura of Devotion' })).toBeTruthy()
  expect(seventh.queryByRole('button', { name: extra })).toBeNull()
  expect(seventh.getByRole('button', { name: note })).toBeTruthy()

  await act(() => setActiveCharacter(character))
  expect(seventh.getByRole('button', { name: extra })).toBeTruthy()
  expect(seventh.queryByRole('button', { name: note })).toBeNull()
})

test('revised Hunter Builder shows one recovery row and keeps the unsaved group diagnostic', async () => {
  const path = 'resources/srd/data/class/class-ranger.json'
  const document = JSON.parse(readFileSync(path, 'utf8'))
  const prey = "Hunter's Prey"
  const defense = 'Defensive Tactics'
  const load = (source: unknown) => {
    const parsed = parseClassDocument(source, path)
    const data = makeGameDataFixture({
      classes: parsed.classes as Class5e[],
      classFeatures: parsed.classFeatures as ClassFeature[],
    })
    data.lookups = buildGameDataLookups(data)
    return data
  }
  const data = load(document)
  mount(
    data,
    makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['XPHB'],
      classProgression: [
        { name: 'Ranger', source: 'XPHB', levels: 7, subclass: 'Hunter', subclassSource: 'XPHB' },
      ],
    }),
  )
  await expand(3)
  fireEvent.click(screen.getByRole('button', { name: `Choose ${prey}` }))
  fireEvent.click(await row('Horde Breaker'))
  await confirm()
  const saved = JSON.stringify(active())

  const withdrawn = load({
    ...document,
    subclassFeature: document.subclassFeature.filter(
      (feature: { name: string; source: string }) =>
        feature.source !== 'XPHB' || ![prey, defense].includes(feature.name),
    ),
  })
  act(() => {
    useGameDataStore.setState({ gameData: withdrawn })
  })
  const third = within(screen.getByRole('region', { name: 'Level 3 options' }))
  const recovery = screen.getByRole('group', { name: prey })
  expect(within(recovery).getByText('Saved choice — source rules unavailable')).toBeTruthy()
  expect(third.queryByText('Needs review')).toBeNull()
  await expand(7)
  const seventh = within(screen.getByRole('region', { name: 'Level 7 options' }))
  expect(seventh.getByText(defense)).toBeTruthy()
  expect(seventh.getByText('Needs review')).toBeTruthy()

  act(() => {
    useGameDataStore.setState({ gameData: data })
  })
  expect(third.getByRole('button', { name: `Change ${prey}` })).toBeTruthy()
  expect(JSON.stringify(active())).toBe(saved)
})

test('configured ancestry parent becomes incomplete when its subclass disappears and completes on exact restoration without a write', async () => {
  const fixture = makeFeatureOptionFixture()
  const reopened = characterPersistenceSchema.parse(
    JSON.parse(JSON.stringify(selectFeatureOption(fixture))),
  )
  mount(fixture.data, reopened)
  await expand(1)
  const bytes = JSON.stringify(active())
  expect(
    within(screen.getByRole('group', { name: 'Sorcerous Origin' })).getByText('Complete'),
  ).toBeTruthy()
  await act(async () => {
    useGameDataStore.setState({ gameData: withoutDraconicSubclass(fixture.data) })
  })
  expect(
    within(screen.getByRole('group', { name: 'Sorcerous Origin' })).queryByText('Complete'),
  ).toBeNull()
  expect(screen.queryByRole('button', { name: 'Change Dragon Ancestor' })).toBeNull()
  expect(JSON.stringify(active())).toBe(bytes)
  expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)
  await act(async () => {
    useGameDataStore.setState({ gameData: fixture.data })
  })
  expect(
    within(screen.getByRole('group', { name: 'Sorcerous Origin' })).getByText('Complete'),
  ).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Change Dragon Ancestor' })).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(JSON.stringify(active())).toBe(bytes)
  expect(active().features).toEqual(reopened.features)
  expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)
})

test('unconfigured ancestry parent stays incomplete when the persisted subclass is unavailable', async () => {
  const fixture = makeFeatureOptionFixture()
  const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(fixture.character)))
  mount(withoutDraconicSubclass(fixture.data), reopened)
  await expand(1)
  expect(
    within(screen.getByRole('group', { name: 'Sorcerous Origin' })).queryByText('Complete'),
  ).toBeNull()
  expect(active().classProgression).toEqual(reopened.classProgression)
  expect(active().classChoiceSelections).toEqual(reopened.classChoiceSelections)
  expect(active().features).toEqual(reopened.features)
  expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)
})

test('resolved Champion parent completes without a separate initial configuration', async () => {
  const document = JSON.parse(readFileSync('resources/srd/data/class/class-fighter.json', 'utf8'))
  const data = makeGameDataFixture({
    classes: parseClasses(document) as Class5e[],
    classFeatures: parseClassFeatures(document) as ClassFeature[],
  })
  data.lookups = buildGameDataLookups(data)
  const character = makeCharacterFixture({
    originSystem: '2014',
    allowedSources: ['PHB'],
    classProgression: [
      { name: 'Fighter', source: 'PHB', levels: 3, subclass: 'Champion', subclassSource: 'PHB' },
    ],
  })
  mount(data, character)
  await expand(3)
  expect(
    within(screen.getByRole('group', { name: 'Martial Archetype' })).getByText('Complete'),
  ).toBeTruthy()
  expect(active().classProgression).toEqual(character.classProgression)
  expect(active().classChoiceSelections ?? []).toEqual([])
})

test('subclass confirmation immediately configures ancestry; one parent holds both badges and its own edit control', async () => {
  const fixture = makeFeatureOptionFixture()
  mount(fixture.data, unselected(fixture.character))
  await expand(1)
  await pickSubclass('Sorcerous Origin', 'Draconic Bloodline')
  expect(
    await within(await screen.findByRole('dialog')).findByRole('heading', {
      name: 'Choose Dragon Ancestor',
    }),
  ).toBeTruthy()
  fireEvent.click(await row('Red'))
  await confirm()
  const parent = within(screen.getByRole('group', { name: 'Sorcerous Origin' }))
  expect(parent.getByRole('button', { name: 'Draconic Bloodline' })).toBeTruthy()
  expect(parent.getByRole('button', { name: 'Red' })).toBeTruthy()
  expect(screen.queryByRole('group', { name: 'Dragon Ancestor' })).toBeNull()
  const saved = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(active())))
  const bytes = JSON.stringify(active())
  useCharacterStore.setState({ isActiveCharacterDirty: false })
  fireEvent.click(parent.getByRole('button', { name: 'Change Dragon Ancestor' }))
  fireEvent.click(await row('Red'))
  await confirm()
  expect(JSON.stringify(active())).toBe(bytes)
  expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)
  expect(saved.classChoiceSelections).toEqual(active().classChoiceSelections)
})

test('Cancel leaves the selected subclass and missing setup editable; Clear ends setup without auto-reopening', async () => {
  const fixture = makeFeatureOptionFixture()
  mount(fixture.data, unselected(fixture.character))
  await expand(1)
  await pickSubclass('Sorcerous Origin', 'Draconic Bloodline')
  await within(await screen.findByRole('dialog')).findByRole('heading', {
    name: 'Choose Dragon Ancestor',
  })
  const bytes = JSON.stringify(active())
  fireEvent.click(footer('Cancel'))
  expect(JSON.stringify(active())).toBe(bytes)
  const parent = screen.getByRole('group', { name: 'Sorcerous Origin' })
  expect(within(parent).queryByText('Complete')).toBeNull()
  fireEvent.click(within(parent).getByRole('button', { name: 'Choose Dragon Ancestor' }))
  await confirm()
  expect(active().classProgression[0].subclass).toBe('Draconic Bloodline')
  expect(active().classChoiceSelections ?? []).toEqual([])
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('configured reselect does not reopen ancestry; changing only ancestry preserves subclass and unrelated features', async () => {
  const fixture = makeFeatureOptionFixture()
  mount(fixture.data, selectFeatureOption(fixture))
  await expand(1)
  const subclass = structuredClone(active().classProgression)
  const features = structuredClone(active().features)
  fireEvent.click(
    within(screen.getByRole('group', { name: 'Sorcerous Origin' })).getByRole('button', {
      name: 'Change sorcerous origin',
    }),
  )
  await confirm()
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(
    within(screen.getByRole('group', { name: 'Sorcerous Origin' })).getByRole('button', {
      name: 'Change Dragon Ancestor',
    }),
  )
  fireEvent.click(await row('Blue'))
  await confirm()
  expect(active().classChoiceSelections?.[0].selected.map((option) => option.name)).toEqual([
    'Blue',
  ])
  expect(active().classProgression).toEqual(subclass)
  expect(active().features).toEqual(features)
})

const rangerAvailable =
  existsSync('data/class/class-ranger.json') && existsSync('data/bestiary/bestiary-mm.json')
function classicCompanionFixture() {
  const document = JSON.parse(readFileSync('data/class/class-ranger.json', 'utf8'))
  const data = makeGameDataFixture({
    classes: parseClasses(document) as Class5e[],
    classFeatures: parseClassFeatures(document) as ClassFeature[],
    creatures: parseCreatures(JSON.parse(readFileSync('data/bestiary/bestiary-mm.json', 'utf8'))),
  })
  data.lookups = buildGameDataLookups(data)
  const character = makeCharacterFixture({
    originSystem: '2014',
    allowedSources: ['PHB', 'MM'],
    classProgression: [{ name: 'Ranger', source: 'PHB', levels: 3 }],
    features: [{ id: 'manual:keep', name: 'Independent', source: 'PHB', description: 'Keep me' }],
  })
  return { data, character }
}

test.runIf(rangerAvailable)(
  'actual classic Beast Master companion configures under Ranger Archetype and strictly reopens',
  async () => {
    const { data, character } = classicCompanionFixture()
    mount(data, character)
    await expand(3)
    await pickSubclass('Ranger Archetype', 'Beast Master')
    expect(
      await within(await screen.findByRole('dialog')).findByRole('heading', {
        name: "Choose Ranger's Companion",
      }),
    ).toBeTruthy()
    fireEvent.click(await row('Wolf'))
    await confirm()
    expect(screen.queryByRole('group', { name: "Ranger's Companion" })).toBeNull()
    expect(
      within(screen.getByRole('group', { name: 'Ranger Archetype' })).getByRole('button', {
        name: 'Wolf',
      }),
    ).toBeTruthy()
    const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(active())))
    expect(reopened.classChoiceSelections).toEqual(active().classChoiceSelections)
    expect(reopened.classChoiceSelections?.[0]).toMatchObject({
      className: 'Ranger',
      classSource: 'PHB',
      subclassName: 'Beast Master',
      subclassSource: 'PHB',
      classLevel: 3,
      selected: [{ name: 'Wolf', source: 'MM', slotLevel: 3 }],
    })
    expect(active().features).toEqual(character.features)
  },
)

test.runIf(rangerAvailable)(
  'classic companion remains editable when the creature is absent and removable when its feature is absent',
  async () => {
    const { data, character } = classicCompanionFixture()
    const label = "Ranger's Companion"
    mount(data, character)
    await expand(3)
    await pickSubclass('Ranger Archetype', 'Beast Master')
    fireEvent.click(await row('Wolf'))
    await confirm()
    const saved = JSON.stringify(active())

    const missingCreature = {
      ...data,
      creatures: (data.creatures ?? []).filter((row) => row.name !== 'Wolf' || row.source !== 'MM'),
    }
    act(() => {
      useGameDataStore.setState({ gameData: missingCreature })
    })
    fireEvent.click(screen.getByRole('button', { name: `Change ${label}` }))
    expect(within(await row('Wolf')).getByText('Unavailable')).toBeTruthy()
    expect(await row('Panther')).toBeTruthy()
    fireEvent.click(footer('Cancel'))
    expect(JSON.stringify(active())).toBe(saved)

    const document = JSON.parse(readFileSync('data/class/class-ranger.json', 'utf8'))
    document.subclassFeature = document.subclassFeature.filter(
      (feature: { name: string; source: string }) =>
        feature.name !== label || feature.source !== 'PHB',
    )
    const missingFeature = {
      ...data,
      classes: parseClasses(document) as Class5e[],
      classFeatures: parseClassFeatures(document) as ClassFeature[],
    }
    missingFeature.lookups = buildGameDataLookups(missingFeature)
    act(() => {
      useGameDataStore.setState({ gameData: missingFeature })
    })
    const recovery = await screen.findByRole('group', { name: label })
    fireEvent.click(within(recovery).getByRole('button', { name: 'Review saved choice' }))
    expect(modal().getByRole('heading', { name: `Review saved ${label}` })).toBeTruthy()
    fireEvent.click(footer('Cancel'))
    act(() => {
      useGameDataStore.setState({ gameData: data })
    })
    expect(screen.getByRole('button', { name: `Change ${label}` })).toBeTruthy()
    expect(JSON.stringify(active())).toBe(saved)

    act(() => {
      useGameDataStore.setState({ gameData: missingFeature })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Review saved choice' }))
    fireEvent.click(await row('Wolf'))
    await confirm()
    expect(active().classChoiceSelections?.some((selection) => selection.label === label)).toBe(
      false,
    )
    expect(active().features).toEqual(character.features)
  },
)

test.runIf(rangerAvailable)(
  'classic companion replacement stages locally, preserves canceled choices and repairs reselected choices',
  async () => {
    const { data, character } = classicCompanionFixture()
    const classData = data.classes.find((row) => row.name === 'Ranger' && row.source === 'PHB')!
    const subclass = classData.subclasses!.find(
      (row) => row.name === 'Beast Master' && row.source === 'PHB',
    )!
    const choice = subclass.normalizedRules!.choices.find(
      (row) => row.label === "Ranger's Companion",
    )!
    const catalogs = {
      ...createClassChoiceCatalogs(buildClassChoiceFeatureCatalogs(data)),
      creatures: data.creatures ?? [],
    }
    const wolf = resolveClassChoiceOptions(choice, catalogs).find(
      (option) => option.reference.name === 'Wolf' && option.reference.source === 'MM',
    )!
    expect(wolf.availability).toBe('eligible')
    const selected = {
      ...character,
      classProgression: character.classProgression.map((entry) => ({
        ...entry,
        subclass: 'Beast Master',
        subclassSource: 'PHB',
      })),
    }
    const result = applyClassChoiceSelectionWithGrantsCommand(
      selected,
      selected.provenance!,
      choice,
      [wolf.reference],
    )
    const reopened = characterPersistenceSchema.parse(
      JSON.parse(
        JSON.stringify({
          ...selected,
          ...result.characterPatch,
          provenance: result.provenanceUpdate,
        }),
      ),
    )
    mount(data, reopened)
    await expand(3)
    const bytes = JSON.stringify(active())
    await act(async () => {
      await useCharacterStore.setState({ isActiveCharacterDirty: false })
    })
    fireEvent.click(screen.getByRole('button', { name: "Change Ranger's Companion" }))
    expect((footer('Confirm') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(await row('Panther'))
    expect((footer('Confirm') as HTMLButtonElement).disabled).toBe(false)
    expect(JSON.stringify(active())).toBe(bytes)
    fireEvent.click(footer('Cancel'))
    expect(JSON.stringify(active())).toBe(bytes)
    expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: "Change Ranger's Companion" }))
    fireEvent.click(await row('Wolf'))
    await confirm()
    expect(JSON.stringify(active())).toBe(bytes)
    expect(active().classChoiceSelections).toEqual(reopened.classChoiceSelections)
    expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)
    expect(active().features).toEqual(character.features)

    const malformed = characterPersistenceSchema.parse({
      ...reopened,
      classChoiceSelections: reopened.classChoiceSelections?.map((selection) => ({
        ...selection,
        selected: selection.selected.map((pick) => ({ ...pick, slotLevel: 2 })),
      })),
    })
    act(() => {
      setActiveCharacter(malformed)
    })
    expect(
      within(screen.getByRole('group', { name: 'Ranger Archetype' })).queryByText('Complete'),
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: "Change Ranger's Companion" }))
    fireEvent.click(await row('Wolf'))
    await confirm()
    expect(active().classChoiceSelections?.[0].selected[0].slotLevel).toBe(3)

    fireEvent.click(screen.getByRole('button', { name: "Change Ranger's Companion" }))
    fireEvent.click(await row('Panther'))
    await confirm()
    expect(active().classChoiceSelections?.[0].selected).toMatchObject([
      { name: 'Panther', source: 'MM', slotLevel: 3 },
    ])
    fireEvent.click(screen.getByRole('button', { name: "Change Ranger's Companion" }))
    fireEvent.click(footer('Clear saved choice'))
    expect(
      active().classChoiceSelections?.some(({ label }) => label === "Ranger's Companion"),
    ).toBe(false)
    expect(active().features).toEqual(character.features)
  },
)

test.runIf(existsSync('data/class/class-sorcerer.json'))(
  'existing 2024 source policy does not offer a replaced legacy subclass or launch its setup',
  async () => {
    const document = JSON.parse(readFileSync('data/class/class-sorcerer.json', 'utf8'))
    const data = makeGameDataFixture({
      classes: parseClasses(document) as Class5e[],
      classFeatures: parseClassFeatures(document) as ClassFeature[],
    })
    data.lookups = buildGameDataLookups(data)
    const character = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['PHB', 'XPHB'],
      classProgression: [{ name: 'Sorcerer', source: 'XPHB', levels: 3 }],
    })
    mount(data, character)
    await expand(3)
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Sorcerer Subclass' })).getByRole('button', {
        name: 'Choose sorcerer subclass',
      }),
    )
    fireEvent.change(modal().getByPlaceholderText('Search available options'), {
      target: { value: 'Draconic Bloodline' },
    })
    expect(modal().queryByRole('button', { name: /^Draconic Bloodline/ })).toBeNull()
    fireEvent.click(footer('Cancel'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(active().classProgression).toEqual(character.classProgression)
    expect(active().classChoiceSelections ?? []).toEqual([])
  },
)

test
  .runIf(
    rangerAvailable &&
      existsSync('data/bestiary/bestiary-tce.json') &&
      existsSync('data/bestiary/bestiary-xphb.json'),
  )
  .each([
    ['PHB', 'PHB', 'TCE', 'Ranger Archetype', true],
    ['XPHB', 'XPHB', 'XPHB', 'Ranger Subclass', false],
  ] as const)(
  'actual %s/%s Primal Companion keeps an independent rest-changing picker',
  async (classSource, subclassSource, creatureSource, parent, optional) => {
    const document = JSON.parse(readFileSync('data/class/class-ranger.json', 'utf8'))
    const parsed = parseClassDocument(document)
    const data = makeGameDataFixture({
      classes: parsed.classes as Class5e[],
      classFeatures: parsed.classFeatures as ClassFeature[],
      optionalClassFeatureSources: parsed.optionalClassFeatureSources,
      creatures: parseCreatures(
        JSON.parse(
          readFileSync(`data/bestiary/bestiary-${creatureSource.toLowerCase()}.json`, 'utf8'),
        ),
      ),
    })
    data.lookups = buildGameDataLookups(data)
    const character = makeCharacterFixture({
      originSystem: classSource === 'PHB' ? '2014' : '2024',
      allowedSources: ['PHB', creatureSource],
      classProgression: [{ name: 'Ranger', source: classSource, levels: 3 }],
    })
    character.variantRules = { ...character.variantRules, optionalClassFeatures: optional }
    mount(data, character)
    await expand(3)
    await pickSubclass(parent, 'Beast Master')
    if (optional) {
      expect(active().optionalClassFeatureAdoptions ?? []).toEqual([])
      expect(await screen.findByRole('heading', { name: "Choose Ranger's Companion" })).toBeTruthy()
      fireEvent.click(footer('Cancel'))
      await chooseWorkbenchOption("Ranger's Companion replacement", 'Primal Companion')
      expect(active().optionalClassFeatureAdoptions).toHaveLength(1)
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(
      within(screen.getByRole('group', { name: parent })).queryByRole('button', {
        name: /Primal Companion/,
      }),
    ).toBeNull()
    const choice = within(screen.getByRole('group', { name: 'Primal Companion' }))
    fireEvent.click(choice.getByRole('button', { name: 'Choose' }))
    fireEvent.click(await row('Beast of the Land'))
    await confirm()
    expect(
      active().classChoiceSelections?.find((selection) => selection.label === 'Primal Companion'),
    ).toMatchObject({
      subclassSource,
      selected: [{ name: 'Beast of the Land', source: creatureSource }],
    })
  },
)
