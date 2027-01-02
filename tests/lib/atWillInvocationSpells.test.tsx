import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import { render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { MovementModal } from '@/components/modals/MovementModal'
import { useCharacterGameDataParams } from '@/hooks/data/useFilteredGameData'
import { loadGameDataSourceStack } from '@/lib/5etools/contentLayers'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { prepareHomebrewPack, projectInstalledHomebrew } from '@/lib/5etools/homebrewPack'
import { buildGameDataLookups, buildSpellLookup } from '@/lib/5etools/lookups'
import { parseOptionalFeatures } from '@/lib/5etools/parsers/basic'
import { parseSpellRouteSource } from '@/lib/5etools/spellRouteSources'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { SPECIAL_SPELL_PROFILE_ID } from '@/lib/calculations/spellProfiles.constants'
import { getSpellProfileSelectionCounts } from '@/lib/calculations/spellProfiles.profiles'
import {
  buildClassChoiceFeatureCatalogs,
  createClassChoiceCatalogs,
  getCharacterClassChoices,
} from '@/lib/character/classChoiceOptions'
import { applyClassChoiceSelectionWithGrantsCommand } from '@/lib/character/commands/classChoiceCommands'
import {
  applyClassProgressionUpdate,
  applyLevelDown,
  applyLevelUp,
} from '@/lib/character/commands/classCommands'
import { addManualEquipmentBatchCommand } from '@/lib/character/commands/equipmentCommands'
import {
  type ManagedClassSpellRequest,
  setManagedClassSpellChoicesCommand,
} from '@/lib/character/commands/managedClassSpellCommands'
import { setProfileSpells } from '@/lib/character/commands/spellCommands'
import { createEmptyCharacter, emptyProvenance } from '@/lib/character/createCharacter'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import { getManagedClassSpellPool } from '@/lib/character/managedClassSpells'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import {
  getInvocationRitualTranscriptionOffers,
  getSelectedFeatureCantripSetups,
} from '@/lib/character/selectedFeatureSpells'
import { createCharacterSheetViewModel } from '@/lib/pdf/characterSheetViewModel'
import { validateClassChoices } from '@/lib/readiness/classReadiness'
import { validateSpells } from '@/lib/readiness/spellReadiness'
import { getClassSpellAcquisition } from '@/pages/spells/spellAcquisition'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData, OptionalFeatureLike, Spell5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { generateTestCharacterSheet } from '../fixtures/pdfTemplates'

const cases = [
  ['2014', 'PHB', 'Armor of Shadows', 'Mage Armor', true],
  ['2014', 'PHB', 'Mask of Many Faces', 'Disguise Self', false],
  ['2014', 'PHB', 'Misty Visions', 'Silent Image', true],
  ['2024', 'XPHB', 'Armor of Shadows', 'Mage Armor', false],
  ['2024', 'XPHB', 'Mask of Many Faces', 'Disguise Self', false],
  ['2024', 'XPHB', 'Misty Visions', 'Silent Image', false],
  ['2014', 'PHB', 'Otherworldly Leap', 'Jump', true, 9],
  ['2024', 'XPHB', 'Otherworldly Leap', 'Jump', false, 2],
  ['2014', 'PHB', 'Master of Myriad Forms', 'Alter Self', false, 15],
  ['2024', 'XPHB', 'Master of Myriad Forms', 'Alter Self', false, 5],
  ['2024', 'XPHB', 'One with Shadows', 'Invisibility', false, 5],
  ['2014', 'PHB', 'Visions of Distant Realms', 'Arcane Eye', false, 15],
  ['2024', 'XPHB', 'Visions of Distant Realms', 'Arcane Eye', false, 9],
  ['2014', 'PHB', 'Whispers of the Grave', 'Speak with Dead', false, 9],
  ['2024', 'XPHB', 'Whispers of the Grave', 'Speak with Dead', false, 7],
] as const
const catalogsByEdition = new Map<string, GameData>()
let allowedSources: string[]

beforeAll(async () => {
  const root = resolve('resources/srd/data')
  const readBundledJson = async (path: string) =>
    JSON.parse(readFileSync(resolve(root, path), 'utf8'))
  vi.stubGlobal('electronAPI', { readBundledJson })
  const { packId, packVersion } = await readBundledJson('../manifest.json')
  const data = await loadGameDataSourceStack({
    base: { type: 'bundled', path: 'srd/core', packId, packVersion, isValid: true },
  })
  useGameDataStore.setState({ gameData: { ...data, lookups: buildGameDataLookups(data) } })
  allowedSources = data.sources
    .filter((row) => row.hasCharacterOptions !== false)
    .map((row) => row.abbreviation)
  for (const originSystem of ['2014', '2024'] as const) {
    const hook = renderHook(() => useCharacterGameDataParams({ allowedSources, originSystem }))
    catalogsByEdition.set(originSystem, hook.result.current)
    hook.unmount()
  }
})

afterAll(() => vi.unstubAllGlobals())

test('the revised Tome offers its three cantrips as a separate batch from ordinary Warlock cantrips', () => {
  const fixture = warlock('2024', 'XPHB')
  const actor = fixture.choose(fixture.initial, 'Eldritch Invocations', ['Pact of the Tome'])
  const calculation = fixture.calc(actor)
  const context = calculation.classChoices.spellContext
  if (!context) throw new Error('Missing current Warlock spell context')
  const offers = getClassSpellAcquisition(actor, context, calculation.managedClassSpellStatuses)
  const cantrips = offers.filter((offer) => offer.kind === 'cantrip')
  expect(cantrips.find(({ slots }) => slots[0][1] === 'class-cantrip')?.label).toBe(
    'Warlock · Lv 1 Cantrips',
  )
  const tome = cantrips.filter(({ slots }) => slots[0][1] === 'feature-cantrip')
  expect(tome).toHaveLength(1)
  expect(tome[0].label).toBe('Warlock · Lv 1 Pact of the Tome cantrip')
  expect(tome[0].remaining).toBe(3)
  expect(tome[0].slots.map((slot) => slot[4])).toEqual([0, 1, 2])
})

function patch(
  actor: Character,
  result: { characterPatch: Partial<Character>; provenanceUpdate: Character['provenance'] },
) {
  return characterPersistenceSchema.parse(
    JSON.parse(
      JSON.stringify({
        ...actor,
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      }),
    ),
  )
}

function warlock(edition: '2014' | '2024', source: string) {
  const data = catalogsByEdition.get(edition)
  const cls = data?.classes.find((row) => row.name === 'Warlock' && row.source === source)
  if (!data || !cls) throw new Error('Missing exact Warlock fixture')
  const catalogs = buildClassChoiceFeatureCatalogs(data)
  const lookups = {
    ...buildGameDataLookups(data),
    classChoiceClasses: data.classes,
    classChoiceFeatureCatalogs: catalogs,
  }
  const initial = createEmptyCharacter({
    name: 'Invocation test',
    originSystem: edition,
    allowedSources,
    classProgression: [{ name: 'Warlock', source, levels: 1 }],
    hitPointsInitialized: true,
    hitPoints: { current: 8, temporary: 0 },
    provenance: emptyProvenance(),
  })
  const calc = (actor: Character, current = lookups) =>
    createCharacterCalculationContext(actor, current, lookups)
  const level2 = (actor: Character) =>
    patch(
      actor,
      applyLevelUp(
        actor,
        actor.provenance ?? emptyProvenance(),
        [{ name: 'Warlock', source, levels: 2 }],
        {
          className: 'Warlock',
          classSource: source,
          classLevel: 2,
          hitDie: 8,
          dieResult: 5,
          method: 'average',
        },
        calc(actor),
      ),
    )
  const choose = (actor: Character, label: string, names: string[]) => {
    const choice = getCharacterClassChoices(
      cls,
      undefined,
      createOptionalClassFeatureActivity(actor, catalogs),
      catalogs,
    ).find((row) => row.label === label)
    if (!choice) throw new Error(`Missing native Warlock choice ${label}`)
    return patch(
      actor,
      applyClassChoiceSelectionWithGrantsCommand(
        actor,
        actor.provenance ?? emptyProvenance(),
        choice,
        names.map((name) => ({ entityType: 'optionalFeature', name, source })),
        {
          classes: data.classes,
          catalogs,
          feats: data.feats,
          spellContext: calc(actor).classChoices.spellContext,
        },
      ),
    )
  }
  const bonus = (actor: Character, ...references: string[]) =>
    patch(
      actor,
      setProfileSpells(
        actor,
        actor.provenance ?? emptyProvenance(),
        SPECIAL_SPELL_PROFILE_ID,
        [],
        references,
        lookups.spellsByKey,
      ),
    )
  const select = (actor: Character, ...names: string[]) =>
    choose(actor, 'Eldritch Invocations', names)
  return { data, lookups, initial, level2, select, choose, calc, bonus }
}

test.each(
  cases,
)('%s %s %s grants its exact spell and printing restrictions', (edition, source, invocation, spell, noMaterials, level = 2) => {
  const fixture = warlock(edition, source)
  const original = atLevel(fixture.initial, level)
  const actor = fixture.select(original, invocation)
  const calculation = fixture.calc(actor)
  const reference = `${spell}|${source}`
  expect(calculation.atWillInvocationSpellStatuses).toMatchObject([
    { featureName: invocation, reference, spell: { name: spell, source } },
  ])
  const [grant] = calculation.atWillInvocationSpellStatuses
  expect(grant.rules).toMatch(/without expending a spell slot/)
  expect(grant.rules.includes('or material components')).toBe(noMaterials)
  if (invocation === 'Armor of Shadows' || invocation === 'Otherworldly Leap')
    expect(grant.rules).toMatch(/on yourself/)
  if (invocation === 'One with Shadows') expect(grant.rules).toMatch(/Dim Light or Darkness/)
  if (level > 2)
    expect(fixture.calc(atLevel(actor, level - 1)).atWillInvocationSpellStatuses).toEqual([])
  expect(calculation.classCasting).toEqual(fixture.calc(original).classCasting)
  expect(calculation.classChoices.prerequisites.effectiveSpellProfiles).toEqual(
    fixture.calc(original).classChoices.prerequisites.effectiveSpellProfiles,
  )
  expect(
    validateSpells(actor, calculation, fixture.lookups.spellsByKey).some((row) =>
      row.title.includes(invocation),
    ),
  ).toBe(false)

  const vm = createCharacterSheetViewModel(actor, fixture.lookups, fixture.lookups)
  expect(vm.spellRows).toContainEqual(
    expect.objectContaining({
      name: spell,
      prepared: true,
      castingNote: expect.stringContaining(invocation),
    }),
  )
  expect(
    vm.spellcastingPages.find(({ detail }) => detail.profileId === grant.profileId)?.spellRows,
  ).toContainEqual(
    expect.objectContaining({ name: spell, castingNote: expect.stringContaining(invocation) }),
  )
  expect(fixture.calc(fixture.select(actor)).atWillInvocationSpellStatuses).toEqual([])
})

function atLevel(actor: Character, levels: number): Character {
  return { ...actor, classProgression: [{ ...actor.classProgression[0], levels }] }
}

test.each([
  ['2014', 'PHB', 9, '2014-official'],
  ['2024', 'XPHB', 2, '2024-official'],
] as const)(
  '%s Otherworldly Leap exports Jump on the official spell page',
  async (edition, source, level, template) => {
    const fixture = warlock(edition, source)
    const actor = fixture.select(atLevel(fixture.initial, level), 'Otherworldly Leap')
    const vm = createCharacterSheetViewModel(actor, fixture.lookups, fixture.lookups)
    const bytes = await generateTestCharacterSheet(vm, template)
    const form = (await PDFDocument.load(bytes)).getForm()
    expect(
      form.getFields().flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : [])),
    ).toContain('Jump')
  },
  20_000,
)

test.each([
  ['2014', 'PHB', 'Thief of Five Fates', 'Bane', 2, 'using a warlock spell slot'],
  ['2014', 'PHB', 'Mire the Mind', 'Slow', 5, 'using a warlock spell slot'],
  ['2014', 'PHB', 'Sign of Ill Omen', 'Bestow Curse', 5, 'using a warlock spell slot'],
  ['2014', 'PHB', 'Bewitching Whispers', 'Compulsion', 7, 'using a warlock spell slot'],
  ['2014', 'PHB', 'Dreadful Word', 'Confusion', 7, 'using a warlock spell slot'],
  ['2014', 'PHB', 'Sculptor of Flesh', 'Polymorph', 7, 'using a warlock spell slot'],
  ['2014', 'PHB', 'Minions of Chaos', 'Conjure Elemental', 9, 'using a warlock spell slot'],
  ['2014', 'PHB', 'Chains of Carceri', 'Hold Monster', 15, 'same creature again'],
  ['2024', 'XPHB', 'Gift of the Depths', 'Water Breathing', 5, 'without expending a spell slot'],
] as const)('%s %s %s grants the printed limited cast', (edition, source, invocation, spell, level, restriction) => {
  const fixture = warlock(edition, source)
  let original = atLevel(fixture.initial, level)
  if (invocation === 'Chains of Carceri')
    original = fixture.choose(original, 'Pact Boon', ['Pact of the Chain'])
  const actor = fixture.select(original, invocation)
  const calculation = fixture.calc(actor)
  expect(calculation.fixedClassSpellStatuses).toContainEqual(
    expect.objectContaining({
      featureName: invocation,
      active: true,
      prepared: false,
      castOnly: {},
      castingNote: expect.stringContaining(restriction),
    }),
  )
  expect(calculation.atWillInvocationSpellStatuses).toEqual([])
  expect(calculation.character.spells.spellProfiles).toEqual(
    fixture.calc(original).character.spells.spellProfiles,
  )
  expect(
    validateSpells(actor, calculation, fixture.lookups.spellsByKey).some((row) =>
      row.title.includes(invocation),
    ),
  ).toBe(false)
  const vm = createCharacterSheetViewModel(actor, fixture.lookups, fixture.lookups)
  expect(vm.spellRows).toContainEqual(
    expect.objectContaining({
      name: spell,
      castOnly: true,
      prepared: false,
      castingNote: expect.stringContaining(restriction),
    }),
  )
  expect(
    fixture
      .calc(fixture.select(actor))
      .fixedClassSpellStatuses.some((row) => row.featureName === invocation),
  ).toBe(false)
})

test.each([
  ['2014', 'PHB', 2, '2014-official', 'Thief of Five Fates', 'Bane'],
  ['2024', 'XPHB', 5, '2024-official', 'Gift of the Depths', 'Water Breathing'],
] as const)(
  '%s exports the limited cast to the official PDF',
  async (edition, source, level, template, invocation, spell) => {
    const fixture = warlock(edition, source)
    const actor = fixture.select(atLevel(fixture.initial, level), invocation)
    const vm = createCharacterSheetViewModel(actor, fixture.lookups, fixture.lookups)
    const bytes = await generateTestCharacterSheet(vm, template)
    const form = (await PDFDocument.load(bytes)).getForm()
    expect(
      form.getFields().flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : [])),
    ).toContain(spell)
  },
  20_000,
)

test('revised Gift of the Depths follows walking speed while preserving a faster swim speed', () => {
  const fixture = warlock('2024', 'XPHB')
  const leveled = atLevel(fixture.initial, 5)
  const actor = { ...leveled, movement: { ...leveled.movement, speeds: { walk: 35, swim: 20 } } }
  const selected = fixture.select(actor, 'Gift of the Depths')
  expect(fixture.calc(selected).movement.speeds.swim).toBe(35)
  expect(
    fixture.calc({ ...selected, movement: { ...actor.movement, speeds: { walk: 35, swim: 45 } } })
      .movement.speeds.swim,
  ).toBe(45)
  const vm = createCharacterSheetViewModel(selected, fixture.lookups, fixture.lookups)
  expect(vm.additionalMovementSummary).toBe('Swim 35 ft.')
  const noSpell = fixture.calc(selected, { ...fixture.lookups, spellsByKey: {} })
  expect(noSpell.fixedClassSpellStatuses).toContainEqual(
    expect.objectContaining({ featureName: 'Gift of the Depths', active: false }),
  )
  expect(noSpell.movement.speeds.swim).toBe(35)
  expect(fixture.calc(fixture.select(selected)).movement.speeds.swim).toBe(20)
})

test('previews source-derived swim speed before saving the walking override', async () => {
  const fixture = warlock('2024', 'XPHB')
  const leveled = atLevel(fixture.initial, 5)
  const actor = { ...leveled, movement: { ...leveled.movement, speeds: { walk: 30 } } }
  const selected = fixture.select(actor, 'Gift of the Depths')
  const previous = useCharacterStore.getState()
  useCharacterStore.setState({
    activeCharacter: selected,
    activeCharacterId: selected.id,
    characters: [selected],
  })
  const modal = render(<MovementModal open onOpenChange={() => {}} />)
  try {
    const user = userEvent.setup()
    expect(screen.getByText('Walk 30 ft., Swim 30 ft.')).toBeTruthy()
    await user.click(screen.getByText('Exact movement overrides'))
    await user.type(screen.getByLabelText(/^walk$/i), '40')
    expect(screen.getByText('Walk 40 ft., Swim 40 ft.')).toBeTruthy()
    expect(useCharacterStore.getState().activeCharacter).toBe(selected)
    await user.click(screen.getByRole('button', { name: 'Save movement' }))
    const saved = useCharacterStore.getState().activeCharacter!
    expect(saved.movementOverrides).toEqual({ walk: 40 })
    expect(fixture.calc(saved).movement.speeds).toMatchObject({ walk: 40, swim: 40 })
  } finally {
    modal.unmount()
    useCharacterStore.setState(previous)
  }
})

test('2014 Book of Ancient Secrets chooses, retains and exports ritual-only spells', async () => {
  const fixture = warlock('2014', 'PHB')
  const name = 'Book of Ancient Secrets'
  const tome = fixture.choose(atLevel(fixture.initial, 3), 'Pact Boon', ['Pact of the Tome'])
  const book = fixture.select(tome, name)
  const calculation = fixture.calc(book)
  const slots = getManagedClassSpellSlots(
    book.classProgression[0],
    book,
    calculation.classChoices.catalogs,
    calculation.classChoices.prerequisites,
  )
  const ritualSlots = slots.filter((slot) => slot[1] === 'feature-prepared')
  expect(ritualSlots).toHaveLength(2)
  const [first, second] = ritualSlots
  expect(validateSpells(book, calculation, fixture.lookups.spellsByKey)).toContainEqual(
    expect.objectContaining({ title: expect.stringContaining(name), severity: 'blocking' }),
  )
  const pool = getManagedClassSpellPool(book, first, calculation.classChoices.spellContext)
  expect(pool.spells.length).toBeGreaterThan(2)
  expect(pool.spells.every((spell) => spell.meta?.ritual && spell.level === 1)).toBe(true)
  expect(pool.spells.map((spell) => spell.name)).toContain('Find Familiar')
  const assign = (actor: Character, ...requests: ManagedClassSpellRequest[]) =>
    patch(
      actor,
      setManagedClassSpellChoicesCommand(
        actor,
        actor.provenance,
        requests,
        fixture.calc(actor).classChoices.spellContext,
      ),
    )
  const pick = (
    actor: Character,
    slot: ManagedClassSpellRequest['slot'],
    spell: string,
  ): ManagedClassSpellRequest => ({
    slot,
    expected: null,
    expectedEmptyRevision: actor.managedClassSpellRevision ?? 0,
    target: { name: spell, source: 'PHB' },
    policy: 'default',
  })
  expect(() => assign(book, pick(book, first, 'Augury'))).toThrow(/eligible ritual/)
  expect(() => assign(book, pick(book, first, 'Magic Missile'))).toThrow(/eligible ritual/)
  expect(() =>
    assign(book, pick(book, first, 'Find Familiar'), pick(book, second, 'Find Familiar')),
  ).toThrow()

  const ordinary = slots.find((slot) => slot[1] === 'class-known')
  if (!ordinary) throw new Error('Missing Pact Magic spell choice')
  const boonSlots = slots.filter((slot) => slot[1] === 'feature-cantrip')
  expect(boonSlots).toHaveLength(3)
  expect(slots.some((slot) => slot[1] === 'class-cantrip')).toBe(true)
  const bonusCantrips = ['Guidance', 'Sacred Flame', 'Shillelagh']
  const boonPool = getManagedClassSpellPool(
    book,
    boonSlots[0],
    calculation.classChoices.spellContext,
  )
  expect(boonPool.spells.map(({ name }) => name)).toEqual(expect.arrayContaining(bonusCantrips))
  expect(boonPool.spells.every(({ level }) => level === 0)).toBe(true)
  const learned = assign(
    book,
    pick(book, ordinary, 'Comprehend Languages'),
    ...boonSlots.map((slot, index) => pick(book, slot, bonusCantrips[index])),
  )
  const knownRitual = fixture
    .calc(learned)
    .fixedClassSpellStatuses.filter(({ featureName }) => featureName === name)
  expect(knownRitual).toEqual([
    expect.objectContaining({
      reference: 'Comprehend Languages|PHB',
      active: true,
      prepared: false,
      castOnly: { castingTime: 'Ritual only' },
      castingNote: expect.stringContaining('spell you know as a ritual'),
    }),
  ])
  const knownRitualSheet = createCharacterSheetViewModel(learned, fixture.lookups, fixture.lookups)
  expect(knownRitualSheet.spellRows).toContainEqual(
    expect.objectContaining({
      name: 'Comprehend Languages',
      prepared: true,
      ritual: true,
      castingNote: expect.stringContaining('spell you know as a ritual'),
    }),
  )
  const ready = assign(
    learned,
    pick(learned, first, 'Find Familiar'),
    pick(learned, second, 'Comprehend Languages'),
  )
  const reopened = fixture.calc(ready)
  const profile = reopened.character.spells.spellProfiles.find(
    (row) => row.className === 'Warlock',
  )!
  expect(profile.spellsKnown).toEqual(['Comprehend Languages|PHB'])
  expect(profile.cantrips).toEqual(bonusCantrips.map((name) => name + '|PHB'))
  expect(profile?.alwaysPreparedSpells ?? []).toEqual([])
  expect(
    validateSpells(ready, reopened, fixture.lookups.spellsByKey).some((issue) =>
      issue.title.includes(name),
    ),
  ).toBe(false)
  const offer = (actor: Character) => {
    const { catalogs, prerequisites } = fixture.calc(actor).classChoices
    const setups = getSelectedFeatureCantripSetups(actor, catalogs, prerequisites)
    const [current] = getInvocationRitualTranscriptionOffers(
      actor,
      actor.classProgression[0],
      setups,
    )
    if (!current) throw new Error('Missing active transcription offer')
    return current.slot
  }
  const transcription = offer(ready)
  expect(transcription[3]).toBe(3)
  expect(
    getManagedClassSpellSlots(ready.classProgression[0], ready, reopened.classChoices.catalogs),
  ).not.toContainEqual(transcription)
  const eligible = getManagedClassSpellPool(
    ready,
    transcription,
    reopened.classChoices.spellContext,
  )
  expect(eligible.allowedLevels).toEqual([1, 2])
  expect(eligible).toMatchObject({ transcription: { hoursPerLevel: 2, goldPerLevel: 50 } })
  expect(() => assign(ready, pick(ready, transcription, 'Water Breathing'))).toThrow(
    /eligible ritual/,
  )
  expect(() => assign(ready, pick(ready, transcription, 'Find Familiar'))).toThrow(
    /owns that spell choice/,
  )
  const transcribed = assign(ready, pick(ready, transcription, 'Augury'))
  const levelFive = atLevel(transcribed, 5)
  const savedRitual = transcribed.managedClassSpellChoices?.find(
    (row) => row.target.name === 'Augury',
  )
  if (!savedRitual) throw new Error('Missing saved transcription')
  expect(() =>
    assign(levelFive, {
      ...pick(levelFive, savedRitual.slot, 'Animal Messenger'),
      expected: { revision: savedRitual.revision, target: savedRitual.target },
    }),
  ).toThrow(/current class level/)
  const later = offer(levelFive)
  expect(() => assign(levelFive, pick(levelFive, later, 'Augury'))).toThrow(
    /owns that spell choice/,
  )
  expect(() =>
    assign(
      levelFive,
      pick(
        levelFive,
        [...transcription.slice(0, 4), 1] as typeof transcription,
        'Animal Messenger',
      ),
    ),
  ).toThrow(/current class level/)
  const expanded = assign(levelFive, pick(levelFive, later, 'Water Breathing'))
  const rolledBack = patch(
    expanded,
    applyClassProgressionUpdate(expanded, expanded.provenance, transcribed.classProgression),
  )
  expect(rolledBack.managedClassSpellChoices?.map((row) => row.target.name)).toContain('Augury')
  expect(rolledBack.managedClassSpellChoices?.map((row) => row.target.name)).not.toContain(
    'Water Breathing',
  )
  const vm = createCharacterSheetViewModel(expanded, fixture.lookups, fixture.lookups)
  expect(vm.spellRows).toContainEqual(
    expect.objectContaining({
      name: 'Guidance',
      level: 'C',
      prepared: true,
      castingNote: expect.stringContaining('cast those cantrips at will'),
    }),
  )
  expect(vm.spellRows).toContainEqual(
    expect.objectContaining({ name: 'Water Breathing', castOnly: true, ritual: true }),
  )
  expect(vm.spellRows).toContainEqual(
    expect.objectContaining({
      name: 'Find Familiar',
      ritual: true,
      prepared: false,
      castOnly: true,
      castingTime: 'Ritual only',
      castingNote: expect.stringContaining('Book of Shadows in hand'),
    }),
  )
  for (const template of ['2014-official', '2014-custom'] as const) {
    const bytes = await generateTestCharacterSheet(vm, template)
    const form = (await PDFDocument.load(bytes)).getForm()
    const values = form
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText() ?? ''] : []))
    for (const spell of ['Find Familiar', 'Augury', 'Water Breathing', ...bonusCantrips])
      expect(values.some((text) => text.includes(spell))).toBe(true)
    expect(values.some((text) => text.includes('Book of Shadows in hand'))).toBe(true)
    if (template === '2014-official') {
      expect(values).toContain('Augury (ritual only)')
      expect(values).toContain('Comprehend Languages')
    }
  }

  const cleared = fixture.select(expanded)
  const clearedCalculation = fixture.calc(cleared)
  expect(cleared.managedClassSpellChoices).toHaveLength(4)
  expect(
    clearedCalculation.character.spells.spellProfiles.find((row) => row.className === 'Warlock')
      ?.spellsKnown,
  ).toEqual(['Comprehend Languages|PHB'])
  expect(clearedCalculation.fixedClassSpellStatuses.some((row) => row.featureName === name)).toBe(
    false,
  )
  const switched = fixture.choose(ready, 'Pact Boon', ['Pact of the Blade'])
  const switchedCalculation = fixture.calc(switched)
  expect(switchedCalculation.fixedClassSpellStatuses.some((row) => row.featureName === name)).toBe(
    false,
  )
  expect(
    switchedCalculation.character.spells.spellProfiles.find((row) => row.className === 'Warlock')
      ?.cantrips,
  ).toEqual([])
}, 25_000)

test('Included Rules revised Pact of the Chain grants Find Familiar without a spell choice', () => {
  const fixture = warlock('2024', 'XPHB')
  const actor = fixture.select(fixture.initial, 'Pact of the Chain')
  const calculation = fixture.calc(actor)
  expect(calculation.fixedClassSpellStatuses).toMatchObject([
    {
      featureName: 'Pact of the Chain',
      reference: 'Find Familiar|XPHB',
      active: true,
      castOnly: { castingTime: 'Magic Action' },
    },
  ])
  expect(
    calculation.character.spells.spellProfiles.find((row) => row.className === 'Warlock'),
  ).toMatchObject({ spellsKnown: ['Find Familiar|XPHB'], fixedSpells: ['Find Familiar|XPHB'] })
  expect(
    validateSpells(actor, calculation, fixture.lookups.spellsByKey).filter((row) =>
      row.title.includes('Pact of the Chain'),
    ),
  ).toEqual([])
})

test('classic Pact of the Chain learns its fixed ritual and preserves independently added copies', async () => {
  const fixture = warlock('2014', 'PHB')
  const levelThree = atLevel(fixture.initial, 3)
  const actor = fixture.choose(levelThree, 'Pact Boon', ['Pact of the Chain'])
  const reference = 'Find Familiar|PHB'
  const chain = fixture.calc(actor)
  const warlockProfile = (calculation: typeof chain) =>
    calculation.character.spells.spellProfiles.find((row) => row.className === 'Warlock')!
  const issues = (calculation: typeof chain) =>
    validateSpells(actor, calculation, fixture.lookups.spellsByKey).filter((row) =>
      row.title.includes('Pact of the Chain'),
    )
  expect(warlockProfile(chain)).toMatchObject({
    spellsKnown: [reference],
    fixedSpells: [reference],
  })
  expect(getSpellProfileSelectionCounts(warlockProfile(chain)).spells).toBe(0)
  expect(issues(chain)).toEqual([])

  const unavailable = fixture.calc(actor, {
    ...fixture.lookups,
    spellsByKey: Object.fromEntries(
      Object.entries(fixture.lookups.spellsByKey).filter(
        ([, spell]) => spell.name !== 'Find Familiar' || spell.source !== 'PHB',
      ),
    ),
  })
  expect(warlockProfile(unavailable).spellsKnown).toEqual([])
  expect(issues(unavailable)).toMatchObject([
    { title: 'Restore Pact of the Chain spell: find familiar|PHB' },
  ])
  expect(warlockProfile(fixture.calc(actor)).spellsKnown).toEqual([reference])

  const withBonus = fixture.bonus(actor, reference)
  const switched = fixture.choose(withBonus, 'Pact Boon', ['Pact of the Blade'])
  const lowered = patch(
    withBonus,
    applyLevelDown(withBonus, withBonus.provenance, fixture.calc(withBonus)),
  )
  for (const changed of [switched, lowered]) {
    const after = fixture.calc(changed)
    expect(warlockProfile(after).spellsKnown).toEqual([])
    expect(
      after.character.spells.spellProfiles.find((row) => row.id === SPECIAL_SPELL_PROFILE_ID)
        ?.spellsKnown,
    ).toEqual([reference])
  }

  const vm = createCharacterSheetViewModel(actor, fixture.lookups, fixture.lookups)
  expect(vm.spellRows).toContainEqual(
    expect.objectContaining({
      name: 'Find Familiar',
      ritual: true,
      castingNote: 'Pact of the Chain: Can be cast as a ritual.',
    }),
  )
  expect(vm.actions).toContainEqual(
    expect.objectContaining({
      name: 'Find Familiar',
      description: expect.stringContaining('Can be cast as a ritual.'),
    }),
  )
  for (const template of ['2014-official', '2014-custom'] as const) {
    const form = (await PDFDocument.load(await generateTestCharacterSheet(vm, template))).getForm()
    const fields = form
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText() ?? ''] : []))
    expect(fields.some((value) => value.includes('Find Familiar'))).toBe(true)
    expect(fields.some((value) => value.includes('Can be cast as a ritual.'))).toBe(true)
  }
}, 25_000)

test('classic Pact of the Chain blocks redundant new known choices without removing saved choices', () => {
  const fixture = warlock('2014', 'PHB')
  const levelThree = atLevel(fixture.initial, 3)
  const actor = fixture.choose(levelThree, 'Pact Boon', ['Pact of the Chain'])
  const slots = getManagedClassSpellSlots(actor.classProgression[0])
  const earned = slots.find((slot) => slot[1] === 'class-known' && slot[3] === 3)!
  const earlier = slots.find((slot) => slot[1] === 'class-known' && slot[3] === 1)!
  const target = { name: 'Find Familiar', source: 'PHB' }
  const hasFamiliar = (slot: typeof earned) =>
    getManagedClassSpellPool(
      actor,
      slot,
      fixture.calc(actor).classChoices.spellContext,
    ).spells.some((spell) => spell.name === target.name && spell.source === target.source)
  expect(hasFamiliar(earned)).toBe(false)
  expect(hasFamiliar(earlier)).toBe(true)

  const pick = (character: Character) =>
    patch(
      character,
      setManagedClassSpellChoicesCommand(
        character,
        character.provenance,
        [
          {
            slot: earned,
            target,
            expected: null,
            expectedEmptyRevision: 0,
            policy: 'ignore-class-list',
          },
        ],
        fixture.calc(character).classChoices.spellContext,
      ),
    )
  expect(() => pick(actor)).toThrow('this class already grants that spell at this level')
  const saved = fixture.choose(pick(levelThree), 'Pact Boon', ['Pact of the Chain'])
  const switched = fixture.choose(saved, 'Pact Boon', ['Pact of the Blade'])
  for (const character of [saved, switched]) {
    expect(fixture.calc(character).managedClassSpellStatuses).toMatchObject([
      { choice: { slot: earned, target }, active: true },
    ])
  }
})

test('classic Pact of the Chain verifies the spell declaration independently of familiar rules', () => {
  const fixture = warlock('2014', 'PHB')
  const actor = fixture.choose(atLevel(fixture.initial, 3), 'Pact Boon', ['Pact of the Chain'])
  const features = fixture.lookups.classChoiceFeatureCatalogs.optionalFeatures
  const original = features.find((row) => row.name === 'Pact of the Chain' && row.source === 'PHB')
  if (!original || typeof original.entries?.[0] !== 'string')
    throw new Error('Missing classic Pact of the Chain')
  const grantClause = original.entries[0].replace(
    '{@spell find familiar}',
    '{@spell comprehend languages}',
  )
  const edited = {
    ...original,
    additionalSpells: [{ ability: 'cha', innate: { _: { ritual: ['comprehend languages|PHB'] } } }],
  }
  const agreed = {
    ...edited,
    entries: [grantClause, 'When you summon your familiar, choose its form.'],
  }
  const withFeature = (feature?: OptionalFeatureLike) =>
    fixture.calc(actor, {
      ...fixture.lookups,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs({
        ...fixture.data,
        optionalfeatures: features.flatMap((row) =>
          row === original ? (feature ? [feature] : []) : [row],
        ),
      }),
    })
  expect(withFeature(agreed).fixedClassSpellStatuses).toMatchObject([
    { reference: 'Comprehend Languages|PHB', active: true },
  ])
  const conflict = withFeature(edited)
  expect(conflict.fixedClassSpellStatuses).toEqual([])
  expect(
    validateSpells(actor, conflict, fixture.lookups.spellsByKey).filter((issue) =>
      issue.title.includes('Pact of the Chain'),
    ),
  ).toMatchObject([{ title: 'Restore Pact of the Chain spell rules' }])
  expect(
    withFeature({ ...agreed, entries: [grantClause.replace('as a ritual', 'using a spell slot')] })
      .fixedClassSpellStatuses,
  ).toEqual([])
  const withdrawn = withFeature()
  expect(withdrawn.fixedClassSpellStatuses).toEqual([])
  expect(
    validateSpells(actor, withdrawn, fixture.lookups.spellsByKey).filter((issue) =>
      issue.title.includes('Pact of the Chain'),
    ),
  ).toEqual([])
  expect(
    validateClassChoices(
      actor,
      withdrawn,
      createClassChoiceCatalogs(withdrawn.classChoices.catalogs!),
    ).map((issue) => issue.title),
  ).toContain('Finish Pact Boon')
})

test('revised replacement may fill the first slot and still follows current Warlock level', () => {
  const fixture = warlock('2024', 'XPHB')
  const levelOne = fixture.select(fixture.initial, 'Armor of Shadows')
  expect(fixture.calc(levelOne).atWillInvocationSpellStatuses[0]?.spell?.name).toBe('Mage Armor')
  const replaced = fixture.select(fixture.level2(levelOne), 'Mask of Many Faces')
  expect(replaced.classChoiceSelections?.[0]?.selected[0]?.slotLevel).toBe(1)
  const down = patch(
    replaced,
    applyLevelDown(replaced, replaced.provenance ?? emptyProvenance(), fixture.calc(replaced)),
  )
  expect(down.classChoiceSelections?.[0]?.selected[0]?.name).toBe('Mask of Many Faces')
  const lower = fixture.calc(down)
  expect(lower.atWillInvocationSpellStatuses).toEqual([])
  expect(lower.character.features.some((row) => row.name === 'Mask of Many Faces')).toBe(false)
  expect(
    validateClassChoices(
      down,
      lower,
      createClassChoiceCatalogs(fixture.lookups.classChoiceFeatureCatalogs),
    ),
  ).toContainEqual(
    expect.objectContaining({ title: 'Finish Eldritch Invocations', severity: 'blocking' }),
  )
  expect(fixture.calc(fixture.level2(down)).atWillInvocationSpellStatuses[0]?.spell?.name).toBe(
    'Disguise Self',
  )
})

test('a homebrew granted cast follows the exact installed invocation through save, source loss and PDF', async () => {
  const { data: base, initial } = warlock('2014', 'PHB')
  const source = 'WorkshopInvocations'
  const name = 'Workshop Grease'
  const version = '1.0.0'
  const raw = JSON.stringify({
    _meta: {
      edition: 'classic',
      sources: [{ json: source, full: 'Workshop Invocations', abbreviation: 'WI', version }],
    },
    item: [{ name: 'Workshop Buckler', source, type: 'S', ac: 2, rarity: 'none' }],
    optionalfeature: [
      {
        name,
        source,
        featureType: ['EI'],
        additionalSpells: [{ innate: { _: { daily: { '1e': ['grease'] } } } }],
        entries: [
          "You can cast {@spell grease} without expending a spell slot and without using material components. You can't do so again until you finish a long rest.",
        ],
      },
      {
        name: 'Incorrectly linked cast',
        source,
        featureType: ['EI'],
        additionalSpells: [{ innate: { _: { daily: { '1e': ['heroism'] } } } }],
        entries: [
          "You can cast {@spell grease} without expending a spell slot and without using material components. You can't do so again until you finish a long rest.",
        ],
      },
    ],
  })
  const preview = prepareHomebrewPack(raw, base, [], undefined, true)
  if (!preview.ok || !preview.partial) throw new Error('Expected exact and unsupported invocations')
  expect(preview.partial.selection.optionalfeature).toEqual([0])
  const pack = {
    id: 'workshop',
    filename: 'workshop.json',
    document: raw,
    selection: preview.partial.selection,
    sources: [{ id: source, name: 'Workshop Invocations', version }],
  }
  const data = projectInstalledHomebrew(base, [pack]).data
  const actor = atLevel(
    { ...initial, allowedSources: [...(initial.allowedSources ?? []), source] },
    3,
  )
  function current(character: Character, catalog = data) {
    const filtered = filterCharacterGameData(catalog, character)
    const catalogs = buildClassChoiceFeatureCatalogs(filtered)
    const lookups = {
      ...buildGameDataLookups(filtered),
      classChoiceClasses: filtered.classes,
      classChoiceFeatureCatalogs: catalogs,
    }
    return {
      catalogs,
      lookups,
      classes: filtered.classes,
      calculation: createCharacterCalculationContext(character, lookups, lookups),
    }
  }
  const authority = current(actor)
  const cls = authority.classes.find(({ name, source }) => name === 'Warlock' && source === 'PHB')
  const choice =
    cls &&
    getCharacterClassChoices(
      cls,
      undefined,
      createOptionalClassFeatureActivity(actor, authority.catalogs),
      authority.catalogs,
    ).find(({ label }) => label === 'Eldritch Invocations')
  if (!choice) throw new Error('Missing native invocation pool')
  const invocation = patch(
    actor,
    applyClassChoiceSelectionWithGrantsCommand(
      actor,
      actor.provenance,
      choice,
      [{ entityType: 'optionalFeature', name, source }],
      authority,
    ),
  )
  const gear = data.items.find((item) => item.name === 'Workshop Buckler' && item.source === source)
  if (!gear) throw new Error('Missing admitted Workshop Buckler')
  const withGear = patch(
    invocation,
    addManualEquipmentBatchCommand(invocation, invocation.provenance, [gear]),
  )
  const selected = characterPersistenceSchema.parse({
    ...withGear,
    equipment: withGear.equipment.map((item) =>
      item.name === gear.name ? { ...item, equipped: true } : item,
    ),
  })
  const profile = current(selected)
  const statuses = profile.calculation.fixedClassSpellStatuses.filter(
    ({ featureName }) => featureName === name,
  )
  expect(statuses).toMatchObject([
    {
      active: true,
      prepared: false,
      reference: 'Grease|PHB',
      castOnly: { ignoresMaterial: true },
      castingNote: expect.stringContaining('long rest'),
    },
  ])
  expect(profile.calculation.classCasting).toEqual(authority.calculation.classCasting)
  expect(selected.spells.spellProfiles.flatMap(({ spellsKnown }) => spellsKnown)).not.toContain(
    'Grease|PHB',
  )
  const withoutExact = {
    ...data,
    spells: data.spells.filter((spell) => spell.name !== 'Grease' || spell.source !== 'PHB'),
  }
  expect(
    current(selected, withoutExact).calculation.fixedClassSpellStatuses.filter(
      ({ featureName }) => featureName === name,
    ),
  ).toMatchObject([{ active: false, reference: 'Grease|PHB' }])
  const exact = data.spells.find((spell) => spell.name === 'Grease' && spell.source === 'PHB')
  if (!exact) throw new Error('Missing classic Grease')
  const duplicate = { ...data, spells: [...data.spells, exact] }
  expect(
    current(selected, duplicate).calculation.fixedClassSpellStatuses.some(
      ({ active, featureName }) => active && featureName === name,
    ),
  ).toBe(false)
  for (const check of [
    current({ ...selected, allowedSources: initial.allowedSources }),
    current(selected, base),
    current(
      patch(
        selected,
        applyClassChoiceSelectionWithGrantsCommand(
          selected,
          selected.provenance,
          choice,
          [],
          authority,
        ),
      ),
    ),
  ]) {
    expect(
      check.calculation.fixedClassSpellStatuses.some(
        ({ featureName, active }) => active && featureName === name,
      ),
    ).toBe(false)
  }
  const vm = createCharacterSheetViewModel(selected, profile.lookups, profile.lookups)
  expect(vm.spellRows).toContainEqual(
    expect.objectContaining({
      name: 'Grease',
      pageReference: 'PHB',
      material: false,
      castingNote: expect.stringContaining(name),
    }),
  )
  const bytes = await generateTestCharacterSheet(vm, '2014-official')
  const form = (await PDFDocument.load(bytes)).getForm()
  const exportedFields = form
    .getFields()
    .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
  expect(exportedFields).toContain('Grease')
  expect(exportedFields.some((value) => value?.includes('Workshop Buckler'))).toBe(true)
}, 20_000)
test('exact spell loss, restoration and clearing preserve independent ownership', () => {
  const fixture = warlock('2014', 'PHB')
  const actor = fixture.bonus(
    fixture.select(fixture.level2(fixture.initial), 'Armor of Shadows'),
    'Mage Armor|PHB',
  )
  const spellsByKey = buildSpellLookup(
    fixture.data.spells.filter((row) => row.name !== 'Mage Armor' || row.source !== 'PHB'),
  )
  const missing = fixture.calc(actor, { ...fixture.lookups, spellsByKey })
  expect(missing.atWillInvocationSpellStatuses[0]?.spell).toBeUndefined()
  expect(
    validateSpells(actor, missing, spellsByKey).some((row) =>
      row.title.includes('Restore Armor of Shadows spell'),
    ),
  ).toBe(true)
  expect(fixture.calc(actor).atWillInvocationSpellStatuses[0]?.spell?.source).toBe('PHB')
  const withoutInvocation = fixture.calc(fixture.select(actor))
  expect(withoutInvocation.atWillInvocationSpellStatuses).toEqual([])
  expect(
    withoutInvocation.character.spells.spellProfiles.find(
      (row) => row.id === SPECIAL_SPELL_PROFILE_ID,
    )?.spellsKnown,
  ).toEqual(['Mage Armor|PHB'])
  const withoutBonus = fixture.calc(fixture.bonus(actor))
  expect(withoutBonus.atWillInvocationSpellStatuses[0]?.spell?.source).toBe('PHB')
})

test('changed or ambiguous Invocation declarations do not grant a spell', () => {
  const fixture = warlock('2014', 'PHB')
  const actor = fixture.select(fixture.level2(fixture.initial), 'Armor of Shadows')
  const features = fixture.lookups.classChoiceFeatureCatalogs.optionalFeatures
  const matches = (row: OptionalFeatureLike) =>
    row.name === 'Armor of Shadows' && row.source === 'PHB'
  const original = features.find(matches)
  if (!original) throw new Error('Missing native Armor of Shadows fixture')
  for (const rows of [
    features.map((row) =>
      matches(row)
        ? { ...row, entries: [...(row.entries ?? []), 'Only while wearing the amulet.'] }
        : row,
    ),
    features.map((row) =>
      matches(row)
        ? { ...row, additionalSpells: [{ innate: { _: { will: ['mage armor'] } } }] }
        : row,
    ),
    [...features, original],
  ]) {
    const catalogs = buildClassChoiceFeatureCatalogs({ ...fixture.data, optionalfeatures: rows })
    expect(
      fixture.calc(actor, { ...fixture.lookups, classChoiceFeatureCatalogs: catalogs })
        .atWillInvocationSpellStatuses,
    ).toEqual([])
  }
})

test('duplicate current Warlock declarations suspend the spell and exact restoration reactivates it', () => {
  const fixture = warlock('2014', 'PHB')
  const actor = fixture.select(fixture.level2(fixture.initial), 'Armor of Shadows')
  const classes = fixture.data.classes
  const owner = classes.find((row) => row.name === 'Warlock' && row.source === 'PHB')
  if (!owner) throw new Error('Missing native Warlock fixture')
  for (const currentClasses of [
    [...classes, { ...owner }],
    classes.map((row) => (row === owner ? { ...row, sourceIdentityConflict: true as const } : row)),
  ]) {
    const catalogs = { ...fixture.lookups.classChoiceFeatureCatalogs, classes: currentClasses }
    const calculation = fixture.calc(actor, {
      ...fixture.lookups,
      classChoiceFeatureCatalogs: catalogs,
    })
    expect(calculation.atWillInvocationSpellStatuses).toMatchObject([
      {
        featureName: 'Armor of Shadows',
        spell: undefined,
        reason: 'Restore a single exact Warlock class declaration.',
      },
    ])
    expect(validateSpells(actor, calculation, fixture.lookups.spellsByKey)).toContainEqual(
      expect.objectContaining({ explanation: 'Restore a single exact Warlock class declaration.' }),
    )
  }
  expect(fixture.calc(actor).atWillInvocationSpellStatuses[0]?.spell?.name).toBe('Mage Armor')
})

test('duplicate Invocation pools and invalid winning spell packages fail closed', () => {
  const fixture = warlock('2024', 'XPHB')
  const actor = fixture.select(fixture.initial, 'Armor of Shadows')
  const classes = fixture.data.classes
  const owner = classes.find((row) => row.name === 'Warlock' && row.source === 'XPHB')
  const rules = owner?.normalizedRules
  const pool = rules?.choices.find((row) => row.label === 'Eldritch Invocations')
  if (!rules || !pool) throw new Error('Missing native Invocation pool')
  const catalogs = {
    ...fixture.lookups.classChoiceFeatureCatalogs,
    classes: classes.map((row) =>
      row === owner
        ? {
            ...row,
            normalizedRules: {
              ...rules,
              choices: [
                ...rules.choices,
                { ...pool, source: { ...pool.source, field: 'optionalfeatureProgression[1]' } },
              ],
            },
          }
        : row,
    ),
  }
  expect(
    fixture.calc(actor, { ...fixture.lookups, classChoiceFeatureCatalogs: catalogs })
      .atWillInvocationSpellStatuses,
  ).toMatchObject([
    { spell: undefined, reason: 'Restore a single exact Eldritch Invocations declaration.' },
  ])

  const genuine = fixture.data.spells.find(
    (row) => row.name === 'Mage Armor' && row.source === 'XPHB',
  )
  if (!genuine) throw new Error('Missing native Mage Armor')
  const malformed = {
    ...genuine,
    classSpellRouteSource: {},
    entries: ['Conflicting rules'],
  } as Spell5e
  const spellsByKey = buildSpellLookup([malformed, ...fixture.data.spells])
  expect(
    fixture.calc(actor, { ...fixture.lookups, spellsByKey }).atWillInvocationSpellStatuses,
  ).toMatchObject([{ spell: undefined }])
  const badRoute = {
    ...genuine,
    classes: { ...genuine.classes, fromClassList: [{ name: '', source: 'XPHB' }] },
  }
  delete badRoute.classSpellRouteSource
  const diagnosed = parseSpellRouteSource(badRoute, 'test-spell-document', 'mage-armor')
  expect(diagnosed.classSpellRouteDiagnostics).toContainEqual(
    expect.objectContaining({ code: 'invalid-owner' }),
  )
  const diagnosedLookup = buildSpellLookup([
    diagnosed,
    ...fixture.data.spells.filter((row) => row !== genuine),
  ])
  expect(
    fixture.calc(actor, { ...fixture.lookups, spellsByKey: diagnosedLookup })
      .atWillInvocationSpellStatuses,
  ).toMatchObject([{ spell: undefined }])
  expect(fixture.calc(actor).atWillInvocationSpellStatuses[0]?.spell?.name).toBe('Mage Armor')
})

test('normal native Invocation casts use the shared slot-limited reader and current earned extension', () => {
  const { data: base, initial } = warlock('2024', 'XPHB')
  const source = 'WorkshopNative'
  const feature = {
    name: 'Workshop Shield',
    source,
    featureType: ['EI'],
    prerequisite: [{ level: { level: 2, class: { name: 'Warlock', source: 'XPHB' } } }],
    additionalSpells: [{ innate: { _: { daily: { '1': ['Shield|XPHB'] } } } }],
    entries: [
      "You can cast {@spell Shield|XPHB} once using a warlock spell slot. You can't do so again until you finish a long rest.",
    ],
  }
  const actor = atLevel(
    { ...initial, allowedSources: [...(initial.allowedSources ?? []), source] },
    3,
  )
  for (const prerequisite of [feature.prerequisite, [{ level: 2 }], undefined]) {
    const row = { ...feature, prerequisite }
    const data = {
      ...base,
      sources: [
        ...base.sources,
        { abbreviation: source, name: 'Native options', group: 'homebrew' as const },
      ],
      optionalfeatures: [
        ...base.optionalfeatures,
        ...(parseOptionalFeatures({ optionalfeature: [row] }) as OptionalFeatureLike[]),
      ],
    }
    const filtered = filterCharacterGameData(data, actor)
    const catalogs = buildClassChoiceFeatureCatalogs(filtered)
    const cls = filtered.classes.find((row) => row.name === 'Warlock' && row.source === 'XPHB')!
    const choice = getCharacterClassChoices(
      cls,
      undefined,
      createOptionalClassFeatureActivity(actor, catalogs),
      catalogs,
    ).find((row) => row.label === 'Eldritch Invocations')!
    const lookups = {
      ...buildGameDataLookups(filtered),
      classChoiceFeatureCatalogs: catalogs,
      classChoiceClasses: filtered.classes,
    }
    const selected = patch(
      actor,
      applyClassChoiceSelectionWithGrantsCommand(
        actor,
        actor.provenance,
        choice,
        [{ entityType: 'optionalFeature', name: row.name, source }],
        { catalogs, classes: filtered.classes },
      ),
    )
    const calculated = createCharacterCalculationContext(selected, lookups, lookups)
    expect(calculated.fixedClassSpellStatuses).toContainEqual(
      expect.objectContaining({
        featureName: row.name,
        active: true,
        reference: 'Shield|XPHB',
        castingNote: expect.stringContaining('warlock spell slot'),
      }),
    )
    if (prerequisite === feature.prerequisite) {
      for (const challenged of [
        {
          ...filtered,
          classFeatures: filtered.classFeatures.map((value) =>
            value.name === 'Eldritch Invocations' && value.classSource === 'XPHB'
              ? { ...value, entries: ['Altered root.'] }
              : value,
          ),
        },
        {
          ...filtered,
          optionalfeatures: (filtered.optionalfeatures as OptionalFeatureLike[]).map((value) =>
            value.name === feature.name
              ? { ...value, reprintedAs: ['Workshop Shield|XPHB'] }
              : value,
          ),
        },
      ].map((value) => buildClassChoiceFeatureCatalogs(value))) {
        expect(() =>
          applyClassChoiceSelectionWithGrantsCommand(
            actor,
            actor.provenance,
            choice,
            [{ entityType: 'optionalFeature', name: row.name, source }],
            { catalogs: challenged, classes: challenged.classes ?? [] },
          ),
        ).toThrow()
      }
      const inactive = createCharacterCalculationContext(
        { ...selected, allowedSources: initial.allowedSources },
        lookups,
        lookups,
      )
      expect(
        inactive.fixedClassSpellStatuses.some(
          (row) => row.featureName === feature.name && row.active,
        ),
      ).toBe(false)
    }
    const missing = { ...catalogs, classes: [] }
    expect(() =>
      applyClassChoiceSelectionWithGrantsCommand(
        actor,
        actor.provenance,
        choice,
        [{ entityType: 'optionalFeature', name: row.name, source }],
        { catalogs: missing, classes: [] },
      ),
    ).toThrow()
    expect(characterPersistenceSchema.parse(JSON.parse(JSON.stringify(selected)))).toEqual(selected)
    const cleared = patch(
      selected,
      applyClassChoiceSelectionWithGrantsCommand(selected, selected.provenance, choice, [], {
        catalogs,
        classes: filtered.classes,
      }),
    )
    expect(
      createCharacterCalculationContext(cleared, lookups, lookups).fixedClassSpellStatuses.some(
        (row) => row.featureName === feature.name,
      ),
    ).toBe(false)
  }
})
