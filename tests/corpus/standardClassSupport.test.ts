// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PDFDocument } from '@cantoo/pdf-lib'
import { expect, test } from 'vitest'
import { loadGameDataSourceStack } from '@/lib/5etools/contentLayers'
import { resolveRecordVersions } from '@/lib/5etools/copyResolution'
import { DataFilter } from '@/lib/5etools/filters'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { buildSuppressedKeys, collectReprintableEntities } from '@/lib/5etools/reprints'
import { XPHB_LEGACY_SUBCLASS_KEYS } from '@/lib/5etools/rulesetMetadata'
import { deriveWeaponActions } from '@/lib/calculations/actions'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getCharacterClassResources } from '@/lib/calculations/classResources'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { applyClassProgressionUpdate } from '@/lib/character/commands/classCommands'
import {
  removeCompanionCommand,
  saveCompanionCommand,
} from '@/lib/character/commands/companionCommands'
import { confirmFeatOptionsCommand } from '@/lib/character/commands/confirmFeatOptions'
import { setDailyClassSpellPreparedCommand } from '@/lib/character/commands/dailyClassSpellCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { replaceBonusFeatSelectionsCommand } from '@/lib/character/commands/featCommands'
import { setManagedClassSpellChoiceCommand } from '@/lib/character/commands/managedClassSpellCommands'
import { setOptionalClassAdoptionCommand } from '@/lib/character/commands/optionalClassFeatureCommands'
import {
  getCalculatedCompanionRoster,
  getCharacterCompanionRoster,
} from '@/lib/character/companionDetails'
import {
  getCompanionSpellSheetRoutes,
  resolveSpellCompanionSheet,
} from '@/lib/character/companionSpellSheets'
import { preserveDailyClassSpellIntent } from '@/lib/character/dailyClassSpells'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import { getManagedClassSpellPool } from '@/lib/character/managedClassSpells'
import { getWildCompanionReferences, setWildCompanionForm } from '@/lib/character/wildCompanion'
import { captureSavedCompanionSubject } from '@/lib/pdf/characterCompanionSnapshot'
import { createCharacterSheetViewModel } from '@/lib/pdf/characterSheetViewModel'
import { buildCompanionSheetData } from '@/lib/pdf/companionSheet'
import { getEffectiveSources } from '@/lib/sourceCompatibility'
import { SOURCE_PRESETS } from '@/lib/sourcePresets'
import { characterPersistenceSchema, readSavedCharacter } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { authorManagedClassSpellFixture } from '../fixtures/managedClassSpellFixtures'
import { generateTestCharacterSheet } from '../fixtures/pdfTemplates'

const hasCatalog = existsSync('data/class/class-bard.json')

test.skipIf(!hasCatalog)(
  'classic Wild Companion requires its adoption and retains an unavailable exact familiar form',
  async () => {
    const { primary, sources } = await loadStandardCatalog('2014')
    const catalogs = primary.classChoiceFeatureCatalogs
    const actor = makeCharacterFixture({
      allowedSources: [...new Set([...sources, 'MM', 'TCE', 'XMM'])],
      classProgression: [{ name: 'Druid', source: 'phb', levels: 2 }],
      variantRules: { optionalClassFeatures: true },
    })
    const octopus = { name: 'Octopus', source: 'MM' }
    expect(() => setWildCompanionForm(actor, catalogs, 'TCE', octopus)).toThrow(/Wild Companion/)
    const adoption = setOptionalClassAdoptionCommand(
      actor,
      actor.provenance,
      catalogs,
      {
        owner: ['class', 'druid', 'phb'],
        target: 'class-feature|wild companion|druid|phb|2|tce',
        earnedLevel: 2,
      },
      true,
      [],
    )
    const druid = characterPersistenceSchema.parse({
      ...actor,
      ...adoption.characterPatch,
      provenance: adoption.provenanceUpdate,
    })
    expect(() =>
      setWildCompanionForm(druid, catalogs, 'TCE', { ...octopus, source: 'XMM' }),
    ).toThrow(/Wild Companion/)
    const wildCompanionForms = setWildCompanionForm(druid, catalogs, 'TCE', octopus)
    const reopened = readSavedCharacter(
      JSON.parse(JSON.stringify({ ...druid, wildCompanionForms })),
    )
    expect(reopened.success).toBe(true)
    expect(readSavedCharacter({ ...druid, wildCompanionForms, schemaVersion: 17 }).success).toBe(
      false,
    )
    if (!reopened.success) throw reopened.error
    const [row] = getWildCompanionReferences(reopened.data, catalogs)
    expect(row.creature).toMatchObject({ name: 'Octopus', type: 'fey' })
    expect(row.creature?.action?.map(({ name }) => name)).toEqual([
      expect.stringMatching(/Ink Cloud/),
    ])
    const withoutForm = {
      ...catalogs,
      creatures: catalogs.creatures?.filter(
        (creature) => creature.name !== 'Octopus' || creature.source !== 'MM',
      ),
    }
    const roster = getCharacterCompanionRoster(reopened.data, catalogs.classes ?? [], withoutForm)
    expect(roster.unavailable).toContain('Wild Companion (Octopus)')
    expect(roster.printable.some(({ name }) => name.startsWith('Wild Companion'))).toBe(false)
    expect(setWildCompanionForm(reopened.data, withoutForm, 'TCE', undefined)).toBeUndefined()

    const context = createCharacterCalculationContext(reopened.data, primary)
    const reference = getCharacterCompanionRoster(
      reopened.data,
      catalogs.classes ?? [],
      catalogs,
    ).managed.find(({ kind }) => kind === 'reference')!
    const edited = saveCompanionCommand(reopened.data, context, {
      id: reference.id,
      draft: {
        kind: 'earned',
        details: {
          name: 'Ink Spot',
          notes: 'Companion notes',
          overrides: { armorClass: 18, statistics: { currentHp: 0 } },
        },
      },
      cover: { assignment: 'trail' },
    })
    const saved = characterPersistenceSchema.parse({ ...reopened.data, ...edited.characterPatch })
    const makeRoster = (character: typeof saved) =>
      getCharacterCompanionRoster(character, catalogs.classes ?? [], catalogs)
    expect(makeRoster(saved).printable.find(({ id }) => id === reference.id)).toMatchObject({
      name: 'Ink Spot',
      notes: 'Companion notes',
      overrides: { armorClass: 18, statistics: { currentHp: 0 } },
    })
    const owl = saveCompanionCommand(saved, context, {
      id: reference.id,
      draft: { kind: 'earned', wildForm: {}, details: { name: 'Ink Spot' } },
    })
    const changed = characterPersistenceSchema.parse({ ...saved, ...owl.characterPatch })
    expect(makeRoster(changed).managed.find(({ id }) => id === reference.id)).toMatchObject({
      name: 'Ink Spot',
      creature: { name: 'Owl' },
    })
    expect(makeRoster(changed).managed.find(({ id }) => id === reference.id)).toMatchObject({
      overrides: undefined,
    })
    const cleared = removeCompanionCommand(changed, context, reference.id)
    expect(cleared.characterPatch.companionDetails).toBeUndefined()
    expect(cleared.characterPatch.companionCovers).toBeUndefined()
    expect(cleared.characterPatch).not.toHaveProperty('wildCompanionForms')
  },
  30_000,
)

test.skipIf(!hasCatalog)(
  'qualifies special familiars from exact sources and prints one empowered familiar',
  async () => {
    const { data, primary, raw, sources } = await loadStandardCatalog('2024', ['AU', 'XMM'])
    const unconfigured = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: sources,
      classProgression: [
        {
          name: 'Wizard',
          source: 'XPHB',
          levels: 5,
          subclass: 'Necromancer',
          subclassSource: 'AU',
        },
      ],
    })
    const learnedBattle = authorManagedClassSpellFixture(
      unconfigured,
      {
        data,
        spells: data.spells,
        lookups: primary,
        context: { catalogs: primary.classChoiceFeatureCatalogs, spellsByKey: primary.spellsByKey },
      },
      [
        {
          owner: unconfigured.classProgression[0],
          domain: 'class-spellbook',
          gain: 3,
          targets: [{ name: 'Battle Familiar', source: 'AU' }],
        },
      ],
    )
    const bookOnly = createCharacterCalculationContext(learnedBattle, primary, raw)
    expect(
      bookOnly.character.spells.spellProfiles.find(({ id }) => id === 'class:Wizard|XPHB')
        ?.spellsKnown,
    ).toEqual(expect.arrayContaining(['Battle Familiar|AU', 'find familiar|xphb']))
    expect(
      getCompanionSpellSheetRoutes(bookOnly).some(({ kind }) => kind === 'battleFamiliar'),
    ).toBe(false)
    const prepared = setDailyClassSpellPreparedCommand(
      unconfigured,
      unconfigured.provenance,
      'class:Wizard|XPHB',
      'Find Familiar|XPHB',
      true,
      { ...bookOnly.classChoices.spellContext, abilityScores: bookOnly.abilityScores.total },
    )
    const preparedActor = characterPersistenceSchema.parse({
      ...unconfigured,
      ...prepared.characterPatch,
    })
    const dormant = characterPersistenceSchema.parse(
      preserveDailyClassSpellIntent(preparedActor, {
        ...preparedActor,
        allowedSources: ['XPHB', 'XMM'],
        spells: {
          ...preparedActor.spells,
          spellProfiles: preparedActor.spells.spellProfiles.map((profile) => ({
            ...profile,
            preparedSpells: [],
            fixedSpells: [],
          })),
        },
      }),
    )
    expect(
      dormant.spells.spellProfiles.find(({ id }) => id === 'class:Wizard|XPHB')?.preparedSpells,
    ).toEqual(expect.arrayContaining([expect.stringMatching(/^find familiar\|xphb$/i)]))
    const restored = createCharacterCalculationContext(
      { ...dormant, allowedSources: sources },
      primary,
      raw,
    )
    expect(
      restored.character.spells.spellProfiles.find(({ id }) => id === 'class:Wizard|XPHB')
        ?.preparedSpells,
    ).toEqual(expect.arrayContaining([expect.stringMatching(/^find familiar\|xphb$/i)]))
    expect(
      createCharacterCalculationContext(
        preparedActor,
        primary,
        raw,
      ).character.spells.spellProfiles.find(({ id }) => id === 'class:Wizard|XPHB')?.preparedSpells,
    ).toEqual(expect.arrayContaining([expect.stringMatching(/^find familiar\|xphb$/i)]))
    const feats = Object.values(primary.featsByKey ?? {}).filter(
      ({ name, source }) =>
        source === 'AU' &&
        ['Familiar Friend', 'Warlike Familiar', 'Elemental Familiar'].includes(name),
    )
    const selected = applyCharacterCommandResult(
      unconfigured,
      replaceBonusFeatSelectionsCommand(unconfigured, unconfigured.provenance, feats),
    )
    const friend = feats.find(({ name }) => name === 'Familiar Friend')!
    const actor = applyCharacterCommandResult(
      selected,
      confirmFeatOptionsCommand(
        selected,
        { ...friend, selectionKind: 'bonus' },
        {},
        { spellcastingAbility: 'int' },
        {
          effectiveCharacter: selected,
          feats,
          lookups: primary,
        },
      ),
    )
    const calculation = createCharacterCalculationContext(actor, primary, raw)
    const routes = getCompanionSpellSheetRoutes(calculation)
    expect(calculation.fixedClassSpellStatuses).toContainEqual(
      expect.objectContaining({
        reference: 'Find Familiar|XPHB',
        featureName: 'Necromancy Spellbook',
        prepared: false,
        castOnly: { castingTime: 'Ritual only' },
      }),
    )
    const ritual = routes.find(({ label }) => label === 'Necromancy Spellbook')!
    const warlike = routes.find(({ label }) => label === 'Warlike Familiar')!
    expect(ritual.levels).toEqual([1])
    expect(warlike.battleModes).toEqual([
      { mode: 'feature', levels: [2] },
      { mode: 'shared', levels: [2, 3] },
    ])
    const skeleton = {
      id: '84d5bd6f-a95a-4573-8db9-bc1371f2a0f2',
      name: 'Bones',
      size: 'M' as const,
      companionType: 'familiar' as const,
      bestiary: { name: 'Skeleton', source: 'XMM' },
      spellSetup: {
        spell: { name: 'Find Familiar', source: 'XPHB' },
        profileId: ritual.profileId,
        level: 1,
        spirit: 'undead' as const,
        familiarOptions: { elemental: 'fire' as const },
      },
      statistics: { currentHp: 0 },
      battleFamiliar: {
        spell: { name: 'Battle Familiar', source: 'AU' },
        profileId: warlike.profileId,
        level: 3,
        castMode: 'shared' as const,
        battleForm: 'Flyer' as const,
        spirit: 'fey' as const,
      },
    }
    const creatures = primary.classChoiceFeatureCatalogs?.creatures
    const sourceBattle = creatures?.find(
      ({ name, source }) => name === 'Battle Familiar' && source === 'AU',
    )
    expect(sourceBattle).toBeDefined()
    expect(resolveRecordVersions({ ...sourceBattle! }, 'monster').diagnostics).toEqual([])
    expect(resolveSpellCompanionSheet(skeleton, calculation, creatures)?.creature).toBeDefined()
    expect(
      resolveSpellCompanionSheet(
        { ...skeleton, spellSetup: skeleton.battleFamiliar },
        calculation,
        creatures,
      )?.creature,
    ).toBeDefined()
    const saved = saveCompanionCommand(actor, calculation, {
      draft: { kind: 'manual', record: skeleton },
    })
    const reopened = characterPersistenceSchema.parse({ ...actor, ...saved.characterPatch })
    const roster = getCalculatedCompanionRoster(
      createCharacterCalculationContext(reopened, primary, raw),
      reopened,
    )
    const base = roster.managed.find(({ name }) => name === 'Bones')!
    expect(base.creature).toMatchObject({ type: 'undead', hp: { average: 23 }, resist: ['fire'] })
    expect(base.creature?.action?.length).toBeGreaterThan(0)
    const empowered = roster.printable.find((row) => 'referenceOf' in row)!
    expect(empowered.creature).toMatchObject({
      type: 'undead',
      hp: { average: 23 },
      ac: [14],
      speed: { fly: { number: 30 } },
    })
    expect(empowered.creature?.action?.map(({ name }) => name)).toEqual(['Multiattack', 'Rend'])
    expect(
      resolveSpellCompanionSheet(
        { ...skeleton, spellSetup: { ...skeleton.battleFamiliar, castMode: 'feature' } },
        calculation,
        primary.classChoiceFeatureCatalogs?.creatures,
      ),
    ).toBeUndefined()
    const patch = saveCompanionCommand(
      reopened,
      createCharacterCalculationContext(reopened, primary, raw),
      {
        id: base.id,
        draft: {
          kind: 'battle',
          overrides: {
            armorClass: 17,
            rules: {
              traits: { added: [{ name: 'Moonlit', description: 'A printable house rule.' }] },
            },
          },
        },
      },
    )
    const edited = characterPersistenceSchema.parse({ ...reopened, ...patch.characterPatch })
    const unavailable = {
      ...primary,
      classChoiceFeatureCatalogs: {
        ...primary.classChoiceFeatureCatalogs!,
        spells: primary.classChoiceFeatureCatalogs?.spells?.filter(
          ({ name, source }) => name !== 'Battle Familiar' || source !== 'AU',
        ),
      },
    }
    const missing = createCharacterSheetViewModel(edited, raw, unavailable)
    expect(missing.companions).toHaveLength(1)
    expect(edited.customCompanions?.[0].battleFamiliar?.overrides?.armorClass).toBe(17)
    const alternateSetup = edited.customCompanions?.[0].battleFamiliar
    if (!alternateSetup) throw new Error('The empowered setup must survive persistence.')
    const chosenBase = characterPersistenceSchema.parse({
      ...edited,
      customCompanions: edited.customCompanions?.map((companion) => ({
        ...companion,
        battleFamiliar: { ...alternateSetup, printInPdf: false },
      })),
    })
    expect(createCharacterSheetViewModel(chosenBase, raw, primary).companions).toHaveLength(1)
    expect(chosenBase.customCompanions?.[0].battleFamiliar?.overrides?.armorClass).toBe(17)
    const view = createCharacterSheetViewModel(edited, raw, primary)
    const baseOnly = await generateTestCharacterSheet(view, '2024-official', {
      pages: { companion: true, companionReferences: false, spells: false, notes: false },
    })
    const alternate = await generateTestCharacterSheet(view, '2024-official', {
      pages: { companion: true, companionReferences: true, spells: false, notes: false },
    })
    expect(view.companions[1].creature?.trait?.some(({ name }) => name === 'Moonlit')).toBe(false)
    expect(JSON.stringify(buildCompanionSheetData(view, view.companions[1]))).toContain('Moonlit')
    const basePdf = await PDFDocument.load(baseOnly)
    const alternatePdf = await PDFDocument.load(alternate)
    expect(alternatePdf.getPageCount()).toBe(basePdf.getPageCount())
    expect(view.companions.map((sheet) => buildCompanionSheetData(view, sheet))).toEqual([
      expect.objectContaining({
        name: 'Bones',
        currentHp: '0',
        temporaryHp: '0',
        armorClass: '14',
      }),
      expect.objectContaining({
        name: 'Bones',
        currentHp: '0',
        temporaryHp: '25',
        armorClass: '17',
        defenses: expect.objectContaining({ resist: ['fire'] }),
      }),
    ])
  },
  30_000,
)

test.skipIf(!hasCatalog)(
  'revised Simulacrum validates the exact saved subject and excludes its restricted spell action',
  async () => {
    const { data, primary, raw, sources } = await loadStandardCatalog('2024')
    const wizard = { name: 'Wizard', source: 'XPHB', levels: 13 }
    const actor = authorManagedClassSpellFixture(
      makeCharacterFixture({
        name: 'Orin',
        originSystem: '2024',
        allowedSources: sources,
        raceSource: 'XPHB',
        classProgression: [wizard],
      }),
      {
        data,
        spells: data.spells,
        context: { catalogs: primary.classChoiceFeatureCatalogs, spellsByKey: primary.spellsByKey },
        lookups: primary,
      },
      [
        {
          owner: wizard,
          domain: 'class-spellbook',
          gain: 13,
          targets: [{ name: 'Simulacrum', source: 'XPHB', prepare: true }],
        },
      ],
    )
    const calculation = createCharacterCalculationContext(actor, primary, raw)
    const copied = captureSavedCompanionSubject(actor, data, 'XPHB')
    const legacy = captureSavedCompanionSubject(actor, data, 'PHB')
    expect(JSON.stringify(legacy?.spellcasting)).toContain('Simulacrum')
    expect(copied?.name).toBe(actor.name)
    expect(JSON.stringify(copied?.spellcasting)).not.toContain('Simulacrum')
    expect(copied?.action?.some(({ name }) => name === 'Simulacrum')).toBe(false)
    const record = {
      id: '722c52f2-ba45-4bdb-b282-50d9b8370edc',
      name: 'Copy of Orin',
      size: 'M' as const,
      companionType: 'follower' as const,
      snapshotCharacterId: actor.id,
      snapshot: copied,
      spellSetup: {
        spell: { name: 'Simulacrum', source: 'XPHB' },
        profileId: 'class:Wizard|XPHB',
        level: 7,
      },
    }
    const resolveCharacterSubject = (id: string) => (id === actor.id ? copied : undefined)
    const saved = saveCompanionCommand(actor, calculation, {
      draft: { kind: 'manual', record },
      resolveCharacterSubject,
    })
    const reopened = characterPersistenceSchema.parse({ ...actor, ...saved.characterPatch })
    expect(() =>
      saveCompanionCommand(reopened, calculation, {
        id: saved.createdId,
        draft: {
          kind: 'manual',
          record: { ...record, snapshotCharacterId: 'different-character' },
        },
        resolveCharacterSubject,
      }),
    ).toThrow(/snapshot/)
    expect(
      saveCompanionCommand(reopened, calculation, {
        id: saved.createdId,
        draft: { kind: 'manual', record: { ...record, name: 'Renamed copy' } },
        resolveCharacterSubject: () => undefined,
      }).characterPatch.customCompanions?.[0].snapshot,
    ).toEqual(copied)
  },
  30_000,
)

test.skipIf(!hasCatalog)(
  'classic Sorcerer can replace one bonus spell per earned level without an ordinary spell choice',
  async () => {
    const { sources, primary, raw } = await loadStandardCatalog('2014')
    const calculate = (actor: ReturnType<typeof makeCharacterFixture>) =>
      createCharacterCalculationContext(actor, primary, raw)
    for (const [subclass, first, second, original] of [
      ['Aberrant Mind', 'Charm Person', 'Sleep', 'Arms of Hadar'],
      ['Clockwork Soul', 'Mage Armor', 'Shield', 'Alarm'],
    ] as const) {
      const actor = makeCharacterFixture({
        originSystem: '2014',
        allowedSources: sources,
        classProgression: [
          { name: 'Sorcerer', source: 'PHB', subclass, subclassSource: 'TCE', levels: 3 },
        ],
      })
      const slots = getManagedClassSpellSlots(
        actor.classProgression[0],
        actor,
        primary.classChoiceFeatureCatalogs,
      ).filter((slot) => slot[1] === 'subclass-spell-replacement')
      expect(slots.filter((slot) => slot[3] === 1)).toHaveLength(0)
      const atTwo = slots.find((slot) => slot[3] === 2 && slot[4] === 0)!
      const anotherAtTwo = slots.find((slot) => slot[3] === 2 && slot[4] === 1)!
      const atThree = slots.find((slot) => slot[3] === 3 && slot[4] === 0)!
      const reopen = (
        current: typeof actor,
        result: ReturnType<typeof setManagedClassSpellChoiceCommand>,
      ) =>
        characterPersistenceSchema.parse(
          JSON.parse(
            JSON.stringify({
              ...current,
              ...result.characterPatch,
              provenance: result.provenanceUpdate,
            }),
          ),
        )
      const edit = (
        current: typeof actor,
        slot: typeof atTwo,
        target?: string,
        policy: 'default' | 'ignore-class-list' = 'default',
      ) =>
        reopen(
          current,
          setManagedClassSpellChoiceCommand(
            current,
            current.provenance,
            {
              slot,
              expected:
                current.managedClassSpellChoices?.find(
                  (choice) => JSON.stringify(choice.slot) === JSON.stringify(slot),
                ) ?? null,
              expectedEmptyRevision: current.managedClassSpellRevision ?? 0,
              target: target ? { name: target, source: 'PHB' } : undefined,
              policy,
            },
            calculate(current).classChoices.spellContext,
          ),
        )
      const known = (character: typeof actor) =>
        calculate(character)
          .character.spells.spellProfiles.find((profile) => profile.id === 'class:Sorcerer|PHB')!
          .spellsKnown.map((ref) => ref.toLowerCase())
      const context = calculate(actor).classChoices.spellContext
      const pool = getManagedClassSpellPool(actor, atTwo, context)
      expect(pool.defaultReferences.has(`${first.toLowerCase()}|phb`)).toBe(true)
      expect(pool.defaultReferences.has('fireball|phb')).toBe(false)
      expect(pool.defaultReferences.has('burning hands|phb')).toBe(false)
      expect(() => edit(actor, atTwo, 'Burning Hands')).toThrow()
      expect(() => edit(actor, atTwo, first, 'ignore-class-list')).toThrow()
      const originalRef = `${original.toLowerCase()}|phb`
      const firstRef = `${first.toLowerCase()}|phb`
      const secondRef = `${second.toLowerCase()}|phb`
      expect(known(actor)).toContain(originalRef)
      const changed = edit(actor, atTwo, first)
      expect(known(changed)).toContain(firstRef)
      expect(known(changed)).not.toContain(originalRef)
      expect(known(changed)).toHaveLength(known(actor).length)
      expect(changed.managedClassSpellChoices).toHaveLength(1)
      const ordinary = getManagedClassSpellSlots(
        actor.classProgression[0],
        actor,
        primary.classChoiceFeatureCatalogs,
      ).find((slot) => slot[1] === 'class-known' && slot[3] === 3)!
      expect(() => edit(changed, ordinary, first)).toThrow(/already grants/)
      expect(known(edit(changed, ordinary, original, 'ignore-class-list'))).toContain(originalRef)
      expect(() => edit(changed, anotherAtTwo, second)).toThrow()
      const changedAgain = edit(changed, atThree, second)
      expect(known(changedAgain)).toContain(secondRef)
      expect(known(changedAgain)).not.toContain(firstRef)
      expect(known(edit(changedAgain, atThree))).toContain(firstRef)
      expect(known(edit(changed, atTwo))).toContain(originalRef)
      const withMissingTarget = { ...primary.spellsByKey }
      delete withMissingTarget[`${first}|PHB`]
      const unavailable = createCharacterCalculationContext(
        changed,
        { ...primary, spellsByKey: withMissingTarget },
        raw,
      )
      expect(unavailable.managedClassSpellStatuses).toMatchObject([{ active: false }])
      expect(
        unavailable.character.spells.spellProfiles[0].spellsKnown.map((ref) => ref.toLowerCase()),
      ).toContain(originalRef)
      const rollback = reopen(
        changedAgain,
        applyClassProgressionUpdate(changedAgain, changedAgain.provenance, [
          { ...actor.classProgression[0], levels: 2 },
        ]),
      )
      expect(rollback.managedClassSpellChoices).toHaveLength(1)
      expect(known(rollback)).toContain(firstRef)
    }
  },
  30_000,
)

async function loadStandardCatalog(
  edition: '2014' | '2024' = '2024',
  additionalSources: string[] = [],
) {
  const readJson = (root: string) => async (file: string) =>
    JSON.parse(await readFile(resolve(root, file), 'utf8'))
  const data = await loadGameDataSourceStack(
    {
      base: {
        type: 'bundled',
        path: 'srd/core',
        packId: 'tavern-born-srd-core',
        packVersion: '1.0.1',
        isValid: true,
      },
      additional: { type: 'local', path: resolve('data'), isValid: true },
    },
    {
      baseReader: { type: 'bundled', readJson: readJson('resources/srd/data') },
      additionalReader: { type: 'local', readJson: readJson('data') },
    },
  )
  const sources = getEffectiveSources(
    [...SOURCE_PRESETS[0].abbreviations, ...additionalSources],
    edition,
    data.sources,
  )
  const suppressedKeys =
    edition === '2024'
      ? buildSuppressedKeys(collectReprintableEntities(data), new Set(sources))
      : undefined
  const filters = { sources, suppressedKeys }
  const current = {
    ...data,
    classes: DataFilter.filterClasses(data.classes, {
      ...filters,
      allowedSubclassKeys: edition === '2024' ? XPHB_LEGACY_SUBCLASS_KEYS : undefined,
    }),
    classFeatures: DataFilter.filterClassFeatures(data.classFeatures, filters),
    spells: DataFilter.filterSpells(data.spells, filters),
  }
  const primary = {
    ...buildGameDataLookups(current),
    classChoiceClasses: current.classes,
    classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(current),
  }
  const raw = buildGameDataLookups(data)
  return { data, sources, primary, raw }
}

test.skipIf(!hasCatalog)(
  'Standard retains the 2024 College of Spirits and Shadow Magic spells',
  async () => {
    const { sources, primary, raw } = await loadStandardCatalog()
    for (const [name, subclass, subclassSource, spell, list, castingNote] of [
      ['Bard', 'College of Spirits', 'VRGR', 'Guidance', 'cantrips', '60 feet'],
      ['Sorcerer', 'Shadow Magic', 'XGE', 'Darkness', 'spellsKnown', '2 Sorcery Points'],
    ] as const) {
      const actor = (levels: number) =>
        makeCharacterFixture({
          originSystem: '2024',
          allowedSources: sources,
          classProgression: [{ name, source: 'XPHB', levels, subclass, subclassSource }],
        })
      const revised = `${spell}|XPHB`
      const classic = `${spell}|PHB`
      const calculate = (level: number) =>
        createCharacterCalculationContext(actor(level), primary, raw)
      const findSpell = (result: ReturnType<typeof calculate>) =>
        result.fixedClassSpellStatuses.find((row) => row.reference === revised)

      for (const level of [2, 3, 6, 14, 18, 20]) {
        const result = calculate(level)
        const profile = result.character.spells.spellProfiles.find(
          (row) => row.id === `class:${name}|XPHB`,
        )
        if (level < 3) {
          expect(findSpell(result), `${subclass} level ${level}`).toBeUndefined()
        } else {
          expect(findSpell(result), `${subclass} level ${level}`).toMatchObject({
            active: true,
            castingNote: expect.stringContaining(castingNote),
          })
          expect(profile?.[list]).toContain(revised)
          expect(profile?.[list]).not.toContain(classic)
        }
      }

      const sheet = createCharacterSheetViewModel(actor(3), raw, primary)
      expect(sheet.spellRows.find((row) => row.name === spell)).toMatchObject({
        prepared: true,
        castingNote: expect.stringContaining(castingNote),
      })

      const withoutReprintProof = { ...raw.spellsByKey }
      delete withoutReprintProof[classic]
      const result = createCharacterCalculationContext(actor(3), primary, {
        ...raw,
        spellsByKey: withoutReprintProof,
      })
      expect(findSpell(result)?.active).not.toBe(true)

      const withoutVisibleSpell = { ...primary.spellsByKey }
      delete withoutVisibleSpell[revised]
      expect(
        findSpell(
          createCharacterCalculationContext(
            actor(3),
            {
              ...primary,
              spellsByKey: withoutVisibleSpell,
            },
            raw,
          ),
        )?.active,
      ).not.toBe(true)
    }
  },
  30_000,
)

test.skipIf(!hasCatalog).each(['2014', '2024'] as const)(
  'Standard projects Battle Ready attacks and earned TCE companions (%s)',
  async (edition) => {
    const { sources, primary, raw } = await loadStandardCatalog(edition)
    const source = edition === '2024' ? 'XPHB' : 'PHB'
    const actor = (name: string, subclass: string, levels: number) => {
      const character = makeCharacterFixture({
        originSystem: edition,
        allowedSources: sources,
        classProgression: [
          {
            name,
            source: name === 'Artificer' ? 'TCE' : source,
            levels,
            subclass,
            subclassSource: 'TCE',
          },
        ],
      })
      character.abilityScores.intelligence = 20
      character.abilityScores.strength = 10
      return character
    }
    const smith = actor('Artificer', 'Battle Smith', 3)
    smith.equipment = [
      {
        id: 'bloodaxe',
        name: 'Bloodaxe',
        source: 'EGW',
        type: 'M',
        quantity: 1,
        equipped: true,
        attuned: true,
        dmg1: '1d12',
        dmgType: 'S',
        weaponCategory: 'martial',
      },
      {
        id: 'axe',
        name: 'Greataxe',
        source,
        type: 'M',
        quantity: 1,
        equipped: true,
        dmg1: '1d12',
        dmgType: 'S',
        weaponCategory: 'martial',
      },
    ]
    const attacks = (character: typeof smith) => {
      const calculated = createCharacterCalculationContext(character, primary, raw)
      return deriveWeaponActions(calculated.character, {
        abilityModifiers: calculated.abilityScores.modifiers,
        proficiencyBonus: 2,
        itemLookup: primary.itemLookup,
        classChoiceFeatureCatalogs: primary.classChoiceFeatureCatalogs,
        effects: calculated.effects.declarations,
        effectContext: calculated.effects.resolutionContext,
      })
    }
    expect(attacks(smith).find((row) => row.name === 'Bloodaxe')).toMatchObject({
      ability: 'intelligence',
      attackBonus: 9,
      damage: [{ bonus: 7 }],
    })
    expect(attacks(smith).find((row) => row.name === 'Greataxe')).toMatchObject({
      ability: 'strength',
    })
    const rolledBack = { ...smith, classProgression: [{ ...smith.classProgression[0], levels: 2 }] }
    expect(attacks(rolledBack).find((row) => row.name === 'Bloodaxe')).toMatchObject({
      ability: 'strength',
    })
    expect(
      createCharacterSheetViewModel(smith, raw, primary).weaponRows.find(
        (row) => row.name === 'Bloodaxe',
      ),
    ).toMatchObject({ attackBonus: '+9' })
    for (const [name, subclass, companion, gain, hp] of [
      ['Artificer', 'Battle Smith', 'Steel Defender', 3, 22],
      [
        'Druid',
        'Circle of Wildfire',
        'Wildfire Spirit',
        edition === '2014' ? 2 : 3,
        edition === '2014' ? 15 : 20,
      ],
      ['Bard', 'College of Creation', 'Dancing Item', 6, 40],
    ] as const) {
      const sheet = (level: number) =>
        createCharacterSheetViewModel(actor(name, subclass, level), raw, primary)
      expect(sheet(gain - 1).companions.some((row) => row.name === companion)).toBe(false)
      const earned = sheet(gain)
      const earnedRow = earned.companions.find((row) => row.name === companion)
      expect(earnedRow).toBeDefined()
      const roster = getCharacterCompanionRoster(
        actor(name, subclass, gain),
        primary.classChoiceClasses,
        primary.classChoiceFeatureCatalogs,
      )
      expect(roster.managed.find((row) => row.name === companion)?.kind).toBe(
        name === 'Artificer' ? 'feature' : 'reference',
      )
      expect(buildCompanionSheetData(earned, earnedRow!).maxHp).toBe(String(hp))
      const max = sheet(20)
      const projected = buildCompanionSheetData(
        max,
        max.companions.find((row) => row.name === companion)!,
      )
      expect(projected.actions[0].damage).toMatch(/\+ 6/)
      if (name === 'Artificer') {
        expect(roster.managed[0]).toMatchObject({
          label: 'Battle Smith',
          featureName: 'Steel Defender',
        })
        const catalogs = primary.classChoiceFeatureCatalogs
        const defender = catalogs.creatures?.find(
          (row) => row.name === 'Steel Defender' && row.source === 'TCE',
        )
        if (!defender) throw new Error('Missing exact TCE Steel Defender')
        const duplicate = {
          ...catalogs,
          creatures: [
            ...(catalogs.creatures ?? []),
            { ...defender, name: 'steel defender', source: 'tce' },
          ],
        }
        const ambiguous = getCharacterCompanionRoster(
          actor(name, subclass, gain),
          primary.classChoiceClasses,
          duplicate,
        )
        expect(ambiguous.managed).toMatchObject([
          {
            id: roster.managed[0].id,
            name: 'Steel Defender',
            featureName: 'Steel Defender',
            creature: undefined,
          },
        ])
        expect(ambiguous.printable).toEqual([])
        expect(projected).toMatchObject({ maxHp: '107', armorClass: '17', hitDice: '20d8' })
        const veteran = actor(name, subclass, 15)
        veteran.companionDetails = {
          [roster.managed[0].id]: {
            overrides: {
              rules: {
                reactions: {
                  edits: [{ originalName: 'Deflect Attack', replacement: { name: 'Aegis' } }],
                },
              },
            },
          },
        }
        const renamed = createCharacterSheetViewModel(veteran, raw, primary)
        const veteranStats = buildCompanionSheetData(renamed, renamed.companions[0])
        expect(veteranStats.passive).toBe('20')
        expect(veteranStats.traits).toMatch(/Aegis.*force damage/su)
        const pdf = await PDFDocument.load(
          await generateTestCharacterSheet(
            max,
            edition === '2014' ? '2014-official' : '2024-official',
            { pages: { companion: true } },
          ),
        )
        expect(pdf.getForm().getTextField('Companion1__companion name').getText()).toBe(companion)
        expect(pdf.getForm().getTextField('Companion1__MAX HP').getText()).toBe('107')
      }
    }
  },
  30_000,
)

test.skipIf(!hasCatalog).each(['2014', '2024'] as const)(
  'Standard computes the audited subclass resources (%s)',
  async (edition) => {
    const { sources, primary } = await loadStandardCatalog(edition)
    const revised = edition === '2024'
    const core = revised ? 'XPHB' : 'PHB'
    const cases = [
      [
        'Warlock',
        revised ? 'Celestial Patron' : 'The Celestial',
        revised ? core : 'XGE',
        'Healing Light',
        revised ? 3 : 1,
        21,
      ],
      ['Warlock', 'The Fathomless', 'TCE', 'Tentacle of the Deeps', revised ? 3 : 1, 6],
      ['Warlock', 'The Genie', 'TCE', 'Elemental Gift', 6, 6],
      ['Warlock', 'The Undead', 'VRGR', 'Form of Dread', revised ? 3 : 1, 6],
      ['Druid', 'Circle of Dreams', 'XGE', 'Balm of the Summer Court', revised ? 3 : 2, 20],
      ['Druid', 'Circle of Dreams', 'XGE', 'Hidden Paths', 10, 3],
      [
        'Druid',
        revised ? 'Circle of the Stars' : 'Circle of Stars',
        revised ? core : 'TCE',
        'Cosmic Omen',
        6,
        revised ? 3 : 6,
      ],
      ['Druid', 'Circle of Spores', 'TCE', 'Fungal Infestation', 6, 3],
      ['Druid', 'Circle of Wildfire', 'TCE', 'Cauterizing Flames', 10, 6],
      ['Cleric', 'Light Domain', core, 'Warding Flare', revised ? 3 : 1, 3],
      ['Cleric', 'Tempest Domain', 'PHB', 'Wrath of the Storm', revised ? 3 : 1, 3],
      ['Cleric', 'War Domain', core, 'War Priest', revised ? 3 : 1, 3],
      ['Cleric', 'Grave Domain', 'XGE', 'Eyes of the Grave', revised ? 3 : 1, 3],
      ['Cleric', 'Order Domain', 'TCE', 'Embodiment of the Law', 6, 3],
      ['Cleric', 'Peace Domain', 'TCE', 'Emboldening Bond', revised ? 3 : 1, 6],
      ['Cleric', 'Twilight Domain', 'TCE', 'Steps of Night', 6, 6],
      ['Wizard', 'Bladesinging', 'TCE', 'Bladesong', revised ? 3 : 2, 6],
      ['Wizard', 'Chronurgy Magic', 'EGW', 'Momentary Stasis', 6, 3],
      ['Wizard', 'Graviturgy Magic', 'EGW', 'Violent Attraction', 10, 3],
      ['Artificer', 'Battle Smith', 'TCE', 'Arcane Jolt', 9, 3],
      [
        'Sorcerer',
        revised ? 'Clockwork Sorcery' : 'Clockwork Soul',
        revised ? core : 'TCE',
        'Restore Balance',
        revised ? 3 : 1,
        revised ? 3 : 6,
      ],
      ['Bard', 'College of Eloquence', 'TCE', 'Infectious Inspiration', 14, 3],
    ] as const
    for (const [name, subclass, subclassSource, label, gain, maximum] of cases) {
      const source = name === 'Artificer' ? 'TCE' : core
      const currentClass = primary.classesByKey[`${name}|${source}`]
      const resources = (level: number) =>
        getCharacterClassResources(
          makeCharacterFixture({
            originSystem: edition,
            allowedSources: sources,
            classProgression: [{ name, source, levels: level, subclass, subclassSource }],
          }),
          () => currentClass,
          {
            catalogs: primary.classChoiceFeatureCatalogs,
            charismaModifier: 3,
            abilityModifiers: {
              strength: 3,
              dexterity: 3,
              constitution: 3,
              intelligence: 3,
              wisdom: 3,
              charisma: 3,
            },
            unlimitedWildShape: false,
          },
        ).filter((resource) => resource.label === label)
      if (gain > 1) expect(resources(gain - 1), label).toEqual([])
      expect(resources(gain), `${subclass} ${label} at ${gain}`).toHaveLength(1)
      expect(resources(20), `${subclass} ${label} at 20`).toMatchObject([
        {
          max: maximum,
          current: maximum,
          restType: revised && ['Warding Flare', 'War Priest'].includes(label) ? 'short' : 'long',
        },
      ])
    }
  },
  30_000,
)

test.skipIf(!hasCatalog)(
  'Standard retains the 2024 TCE Artificer spell list and specialty schedules',
  async () => {
    const { sources, primary, raw } = await loadStandardCatalog()
    const actor = (levels: number, subclass?: string) =>
      makeCharacterFixture({
        originSystem: '2024',
        allowedSources: sources,
        classProgression: [
          {
            name: 'Artificer',
            source: 'TCE',
            levels,
            subclass,
            subclassSource: subclass ? 'TCE' : undefined,
          },
        ],
      })
    const calculate = (character: ReturnType<typeof actor>) =>
      createCharacterCalculationContext(character, primary, raw)
    const current = actor(1)
    const entry = current.classProgression[0]
    const context = calculate(current).classChoices.spellContext
    const slot = getManagedClassSpellSlots(entry, current, primary.classChoiceFeatureCatalogs).find(
      (candidate) => candidate[1] === 'class-cantrip',
    )!
    const pool = getManagedClassSpellPool(current, slot, context)
    expect(pool.defaultReferences.has('fire bolt|xphb')).toBe(true)
    expect(pool.defaultReferences.has('fire bolt|phb')).toBe(false)
    expect(pool.defaultReferences.has('eldritch blast|xphb')).toBe(false)
    const result = setManagedClassSpellChoiceCommand(
      current,
      current.provenance,
      {
        slot,
        expected: null,
        expectedEmptyRevision: 0,
        target: { name: 'Fire Bolt', source: 'XPHB' },
        policy: 'default',
      },
      context,
    )
    const reopened = characterPersistenceSchema.parse(
      JSON.parse(
        JSON.stringify({
          ...current,
          ...result.characterPatch,
          provenance: result.provenanceUpdate,
        }),
      ),
    )
    expect(calculate(reopened).managedClassSpellStatuses).toMatchObject([{ active: true }])
    const prepared = setDailyClassSpellPreparedCommand(
      reopened,
      reopened.provenance,
      'class:Artificer|TCE',
      'Cure Wounds|XPHB',
      true,
      calculate(reopened).classChoices.spellContext,
    )
    const daily = characterPersistenceSchema.parse({
      ...reopened,
      ...prepared.characterPatch,
      provenance: prepared.provenanceUpdate,
    })
    expect(calculate(daily).character.spells.spellProfiles[0].preparedSpells).toContain(
      'Cure Wounds|XPHB',
    )
    const withoutTce = { ...reopened, allowedSources: sources.filter((source) => source !== 'TCE') }
    expect(calculate(withoutTce).managedClassSpellStatuses.some((status) => status.active)).toBe(
      false,
    )
    expect(calculate(reopened).managedClassSpellStatuses).toMatchObject([{ active: true }])
    for (const subclass of ['Alchemist', 'Armorer', 'Artillerist', 'Battle Smith']) {
      for (let level = 1; level <= 20; level++) {
        const profile = calculate(
          actor(level, level >= 3 ? subclass : undefined),
        ).character.spells.spellProfiles.find((row) => row.id === 'class:Artificer|TCE')
        const prepared = profile?.alwaysPreparedSpells ?? []
        expect(prepared, `${subclass} level ${level}`).toHaveLength(
          2 * [3, 5, 9, 13, 17].filter((gain) => gain <= level).length,
        )
        expect(prepared.every((spell) => spell.endsWith('|XPHB'))).toBe(true)
        if (subclass === 'Battle Smith' && level >= 5) {
          expect(prepared).toContain('Shining Smite|XPHB')
        }
      }
    }
  },
  30_000,
)
