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
import { getWarlockPatronConfigurations } from '@/lib/5etools/warlockPatronConfigurations'
import { deriveWeaponActions } from '@/lib/calculations/actions'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getCharacterClassResources } from '@/lib/calculations/classResources'
import { captureSavedCompanionSubject } from '@/lib/character/characterCompanionSnapshot'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { applyClassChoiceSelectionWithGrantsCommand } from '@/lib/character/commands/classChoiceCommands'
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
  getCompanionExportCandidates,
} from '@/lib/character/companionDetails'
import {
  captureCompanionSnapshot,
  getCompanionFormLimit,
  getCompanionSpellSheetRoutes,
  resolveSpellCompanionSheet,
} from '@/lib/character/companionSpellSheets'
import { preserveDailyClassSpellIntent } from '@/lib/character/dailyClassSpells'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import { getManagedClassSpellPool } from '@/lib/character/managedClassSpells'
import { changeCompanionModification } from '@/lib/character/reanimatedCompanion'
import {
  getCompanionSummonForms,
  projectCompanionSummon,
} from '@/lib/character/summonCompanionForms'
import { getReanimatedCompanionChoices } from '@/lib/character/tceCompanions'
import { getWildCompanionReferences, setWildCompanionForm } from '@/lib/character/wildCompanion'
import { createCharacterSheetViewModel } from '@/lib/pdf/characterSheetViewModel'
import { buildCompanionSheetData } from '@/lib/pdf/companionSheet'
import { getOfficial2014SectionText } from '@/lib/pdf/official2014Text'
import { planSheetContent } from '@/lib/pdf/sheetContent'
import { recommendCompanionSetup } from '@/lib/readiness/companionReadiness'
import { COMPANION_COVER_IDS, COMPANION_PLACEHOLDER_COVER } from '@/lib/schema/companionCoverIds'
import type { CompanionSpellSetup } from '@/lib/schema/customCompanionSchema'
import { getEffectiveSources } from '@/lib/sourceCompatibility'
import { SOURCE_PRESETS } from '@/lib/sourcePresets'
import { getDefaultCompanionCover, getDefaultSpellCover } from '@/pages/companions/companionCovers'
import type { Character, CharacterCustomCompanion } from '@/types/character'
import { characterPersistenceSchema, readSavedCharacter } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { authorManagedClassSpellFixture } from '../fixtures/managedClassSpellFixtures'
import { generateTestCharacterSheet } from '../fixtures/pdfTemplates'

const hasCatalog = existsSync('data/class/class-bard.json')

test('the curated gallery supplies common familiar defaults and a fallback', () => {
  const findFamiliar = { name: 'Find Familiar', source: 'XPHB' }
  expect(getDefaultSpellCover(findFamiliar, { name: 'Owl', source: 'XMM' })).toBe('familiar')
  expect(getDefaultSpellCover(findFamiliar, { name: 'Pseudodragon', source: 'XMM' })).toBe(
    'pseudodragon',
  )
  expect(getDefaultSpellCover(findFamiliar, { name: 'Space Guppy', source: 'BAM' })).toBe(
    COMPANION_PLACEHOLDER_COVER,
  )
  expect(getDefaultSpellCover(findFamiliar, { name: 'Quipper', source: 'XMM' })).toBe(
    COMPANION_PLACEHOLDER_COVER,
  )
  expect(getDefaultSpellCover(findFamiliar, { name: 'Weasel', source: 'XMM' })).toBe(
    COMPANION_PLACEHOLDER_COVER,
  )
  for (const cover of COMPANION_COVER_IDS) {
    expect(existsSync(`public/assets/images/companions/${cover}.webp`), cover).toBe(true)
  }
})

test.skipIf(!hasCatalog)(
  'Reanimated Companion keeps dormant modifications through level and source recovery',
  async () => {
    const { primary, sources } = await loadStandardCatalog('2024', ['EFA', 'RHW'])
    const catalogs = primary.classChoiceFeatureCatalogs
    const owner = {
      name: 'Artificer',
      source: 'EFA',
      subclass: 'Reanimator',
      subclassSource: 'RHW',
      levels: 15,
    }
    const artificer = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: sources,
      classProgression: [owner],
    })
    const choicesFor = (character: typeof artificer) =>
      getReanimatedCompanionChoices(character, catalogs)
    const [pending] = choicesFor(artificer)
    expect(pending).toMatchObject({ required: 3, selected: [] })
    const selections = ['Ferocity', 'Gaunt', 'Moist']
    const setup = saveCompanionCommand(
      artificer,
      createCharacterCalculationContext(artificer, primary),
      {
        id: pending.id,
        draft: { kind: 'earned', details: { referenceOptions: selections } },
      },
    )
    const configured = characterPersistenceSchema.parse({ ...artificer, ...setup.characterPatch })
    const reduced = { ...configured, classProgression: [{ ...owner, levels: 9 }] }
    const reducedContext = createCharacterCalculationContext(reduced, primary)
    expect(choicesFor(reduced)).toMatchObject([
      { id: pending.id, required: 2, selected: ['Ferocity', 'Gaunt'] },
    ])
    const reducedCompanion = getCalculatedCompanionRoster(reducedContext).managed.find(
      ({ id }) => id === pending.id,
    )
    expect(reducedCompanion?.creature?.trait?.map(({ name }) => name)).not.toContain('Moist')
    if (reducedCompanion?.kind !== 'reference' || !reducedCompanion.reanimation)
      throw new Error('Expected Reanimated Companion rules at level 9')
    const clearedOptions = changeCompanionModification(
      reducedCompanion.reanimation.rules,
      selections,
      'Ferocity',
      false,
    )
    const edited = saveCompanionCommand(reduced, reducedContext, {
      id: pending.id,
      draft: { kind: 'earned', details: { referenceOptions: clearedOptions } },
    })
    const partial = characterPersistenceSchema.parse({ ...reduced, ...edited.characterPatch })
    expect(choicesFor(partial)).toMatchObject([
      { id: pending.id, required: 2, selected: ['Gaunt'] },
    ])
    const rename = saveCompanionCommand(reduced, reducedContext, {
      id: pending.id,
      draft: { kind: 'earned', details: { name: 'Dusk', referenceOptions: selections } },
    })
    const restored = characterPersistenceSchema.parse({
      ...reduced,
      ...rename.characterPatch,
      classProgression: [owner],
    })
    expect(restored.companionDetails?.[pending.id]?.referenceOptions).toEqual(selections)
    expect(choicesFor(restored)).toMatchObject([
      { id: pending.id, required: 3, selected: selections },
    ])
    expect(
      getReanimatedCompanionChoices(restored, {
        ...catalogs,
        creatures: catalogs.creatures?.filter(
          ({ name, source }) => name !== 'Reanimated Companion' || source !== 'RHW',
        ),
      }),
    ).toEqual([])
  },
  30_000,
)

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
    expect(
      getDefaultCompanionCover(
        roster.managed.find(({ name }) => name === 'Wild Companion (Octopus)'),
      ),
    ).toBe('octopus')
    expect(
      getCompanionExportCandidates(roster).some(({ name }) => name.startsWith('Wild Companion')),
    ).toBe(false)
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
      cover: { assignment: 'raven' },
    })
    const saved = characterPersistenceSchema.parse({ ...reopened.data, ...edited.characterPatch })
    const makeRoster = (character: typeof saved) =>
      getCharacterCompanionRoster(character, catalogs.classes ?? [], catalogs)
    expect(
      getCompanionExportCandidates(makeRoster(saved)).find(({ id }) => id === reference.id),
    ).toMatchObject({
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
    const learnedFamiliar = authorManagedClassSpellFixture(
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
          gain: 1,
          targets: [{ name: 'Find Familiar', source: 'XPHB', prepare: true }],
        },
      ],
    )
    const learnedFamiliarContext = createCharacterCalculationContext(learnedFamiliar, primary, raw)
    const familiarInscription = learnedFamiliarContext.fixedClassSpellStatuses.find(
      ({ featureName }) => featureName === 'Necromancy Spellbook',
    )
    expect(familiarInscription?.prepared).toBe(true)
    expect(familiarInscription?.castOnly).toBeUndefined()
    expect(
      getCompanionSpellSheetRoutes(learnedFamiliarContext).find(
        ({ label }) => label === 'Necromancy Spellbook',
      )?.levels,
    ).toEqual([1, 2, 3])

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
    expect(recommendCompanionSetup(calculation, []).map(({ title }) => title)).toContain(
      'Add a companion from Find Familiar',
    )
    const withoutCreatures = createCharacterCalculationContext(
      actor,
      {
        ...primary,
        classChoiceFeatureCatalogs: { ...primary.classChoiceFeatureCatalogs, creatures: [] },
      },
      raw,
    )
    expect(getCompanionSpellSheetRoutes(withoutCreatures)).toContainEqual(
      expect.objectContaining({ id: ritual.id }),
    )
    expect(recommendCompanionSetup(withoutCreatures, [])).toEqual([])
    expect(warlike.castModes).toEqual([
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
    const alternateContext = createCharacterCalculationContext(reopened, primary, raw)
    const roster = getCalculatedCompanionRoster(alternateContext)
    const base = roster.managed.find(({ name }) => name === 'Bones')!
    expect(base.creature).toMatchObject({ type: 'undead', hp: { average: 23 }, resist: ['fire'] })
    expect(base.creature?.action?.length).toBeGreaterThan(0)
    const empowered = getCompanionExportCandidates(roster, alternateContext).find(
      (row) => 'referenceOf' in row,
    )!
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
    const optedOut = createCharacterSheetViewModel(chosenBase, raw, primary)
    expect(
      planSheetContent(optedOut, '2024-official', {}, { companionReferences: true }).viewModel
        .companions,
    ).toHaveLength(1)
    const optedOutAlternate = optedOut.companions.find(({ referenceOf }) => referenceOf)!
    expect(
      planSheetContent(
        optedOut,
        '2024-official',
        { companions: [optedOutAlternate.id!] },
        { companionReferences: true },
      ).viewModel.companions,
    ).toEqual([optedOutAlternate])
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
    const explicitAlternate = await generateTestCharacterSheet(view, '2024-official', {
      pages: { companion: false, companionReferences: true, spells: false, notes: false },
      content: { companions: [view.companions.find(({ referenceOf }) => referenceOf)!.id!] },
    })
    const explicitPdf = await PDFDocument.load(explicitAlternate)
    expect(explicitPdf.getForm().getTextField('Companion1__MAX HP').getText()).toBe('23')
    expect(explicitPdf.getForm().getFieldMaybe('Companion2__companion name')).toBeUndefined()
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

test.skipIf(!hasCatalog).each(['2014', '2024'] as const)(
  '%s Wizard retains ritual setup and suspends unprepared non-ritual companions',
  async (edition) => {
    const { data, primary, raw, sources } = await loadStandardCatalog(edition, ['FRAiF'])
    const source = edition === '2014' ? 'PHB' : 'XPHB'
    const wizard = { name: 'Wizard', source, levels: 13 }
    const spell = { name: 'Simulacrum', source }
    const profileId = `class:Wizard|${source}`
    const actor = authorManagedClassSpellFixture(
      makeCharacterFixture({
        originSystem: edition,
        allowedSources: sources,
        raceSource: source,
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
          gain: 1,
          targets: [{ name: 'Find Familiar', source }],
        },
        ...(edition === '2014'
          ? [
              {
                owner: wizard,
                domain: 'class-spellbook' as const,
                gain: 11,
                targets: [{ name: 'Create Homunculus', source: 'XGE' }],
              },
            ]
          : []),
        { owner: wizard, domain: 'class-spellbook', gain: 13, targets: [spell] },
      ],
    )
    const calculate = (current: typeof actor) =>
      createCharacterCalculationContext(current, primary, raw)
    const names = (current: typeof actor) =>
      getCompanionSpellSheetRoutes(calculate(current)).map(({ kind }) => kind)
    const setPrepared = (current: typeof actor, prepare: boolean) => {
      const choice = current.managedClassSpellChoices?.find(
        ({ target }) => target.name === spell.name && target.source === spell.source,
      )
      if (!choice) throw new Error('Expected the learned spell choice.')
      const calculation = calculate(current)
      const result = setManagedClassSpellChoiceCommand(
        current,
        current.provenance,
        {
          slot: choice.slot,
          expected: choice,
          target: spell,
          policy: choice.policy,
          prepare,
        },
        {
          ...calculation.classChoices.spellContext,
          abilityScores: calculation.abilityScores.total,
        },
      )
      return characterPersistenceSchema.parse(applyCharacterCommandResult(current, result))
    }
    expect(names(actor)).toContain('familiar')
    expect(names(actor)).not.toContain('simulacrum')
    expect(names(actor)).not.toContain('homunculus')
    const prepared = setPrepared(actor, true)
    const subject =
      edition === '2024' ? { name: 'Manshoon', source: 'FRAiF' } : { name: 'Owl', source: 'MM' }
    const creature = primary.classChoiceFeatureCatalogs.creatures?.find(
      (entry) => entry.name === subject.name && entry.source === subject.source,
    )
    if (!creature) throw new Error(`Expected exact Simulacrum subject ${subject.name}`)
    const snapshot = captureCompanionSnapshot(creature)
    if (edition === '2024')
      expect(JSON.stringify(snapshot?.spellcasting)).toMatch(/\{@spell simulacrum\|XPHB}/i)
    const record: CharacterCustomCompanion = {
      id: 'af4d1eec-9445-43ca-8235-8379a54a0d9e',
      name: 'Frost',
      companionType: 'follower',
      size: 'M',
      bestiary: subject,
      snapshot,
      spellSetup: { spell, profileId, level: 7 },
    }
    const saved = saveCompanionCommand(prepared, calculate(prepared), {
      draft: { kind: 'manual', record },
    })
    const reopened = characterPersistenceSchema.parse({ ...prepared, ...saved.characterPatch })
    const view = (current: typeof actor) => createCharacterSheetViewModel(current, raw, primary)
    expect(view(reopened).companions[0].creature?.type).toBe('construct')
    if (edition === '2024') {
      const casting = JSON.stringify(view(reopened).companions[0].creature?.spellcasting)
      expect(casting).not.toMatch(/\{@spell simulacrum\b/i)
      expect(casting).toMatch(/\{@spell /i)
    }
    const unprepared = characterPersistenceSchema.parse(setPrepared(reopened, false))
    expect(unprepared.customCompanions?.[0].snapshot).toEqual(snapshot)
    expect(view(unprepared).unavailableCompanions).toContain('Frost')
    expect(view(unprepared).companions).toEqual([])
    expect(view(setPrepared(unprepared, true)).companions.map(({ name }) => name)).toContain(
      'Frost',
    )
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
        proficiencies: {
          ...makeCharacterFixture().proficiencies,
          savingThrows: ['intelligence', 'wisdom'],
        },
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
    expect(copied?.saveProficiencies).toContain('int')
    expect(copied?.saveProficiencies).not.toContain('str')
    const recalculated = createCharacterCalculationContext(reopened, primary, raw)
    const edited = saveCompanionCommand(reopened, recalculated, {
      id: saved.createdId,
      draft: {
        kind: 'manual',
        record: {
          ...record,
          statistics: {
            saveTraining: { str: { proficient: true }, int: { proficient: false } },
          },
        },
      },
    })
    const view = createCharacterSheetViewModel(
      { ...reopened, ...edited.characterPatch },
      raw,
      primary,
    )
    const copy = buildCompanionSheetData(view, view.companions[0])
    expect(copy.abilities.find(({ key }) => key === 'str')).toMatchObject({ trained: true })
    expect(copy.abilities.find(({ key }) => key === 'int')).toMatchObject({ trained: false })
    expect(edited.characterPatch.customCompanions?.[0].snapshot).toEqual(copied)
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

test.skipIf(!hasCatalog)(
  'qualifies exact creation forms and the earned Necromancer casting assumptions',
  async () => {
    const { data, primary, raw, sources } = await loadStandardCatalog('2024', [
      'AU',
      'IDRotF',
      'XMM',
    ])
    const owner = {
      name: 'Wizard',
      source: 'XPHB',
      levels: 16,
      subclass: 'Necromancer',
      subclassSource: 'AU',
    }
    const actor = authorManagedClassSpellFixture(
      makeCharacterFixture({
        originSystem: '2024',
        allowedSources: sources,
        classProgression: [owner],
      }),
      {
        data,
        spells: data.spells,
        context: { catalogs: primary.classChoiceFeatureCatalogs, spellsByKey: primary.spellsByKey },
        lookups: primary,
      },
      [
        {
          owner,
          domain: 'class-spellbook',
          gain: 13,
          targets: [{ name: 'Create Undead', source: 'XPHB', prepare: true }],
        },
      ],
    )
    const calculation = createCharacterCalculationContext(actor, primary, raw)
    const routes = getCompanionSpellSheetRoutes(calculation)
    const undead = routes.find(({ kind }) => kind === 'createUndead')!
    expect(undead.castModes).toContainEqual({ mode: 'shared', levels: [6, 7, 8] })
    const wight = { name: 'Wight', source: 'XMM' }
    expect(getCompanionFormLimit(undead, { level: 7 }, wight)).toBe(0)
    expect(getCompanionFormLimit(undead, { level: 8 }, wight)).toBe(2)
    const creatures = primary.classChoiceFeatureCatalogs.creatures
    const base = creatures?.find(
      ({ name, source }) => name === wight.name && source === wight.source,
    )
    if (base?.hp?.average === undefined) throw new Error('Expected the revised Wight stat block.')
    const sheet = {
      id: 'created-wight',
      name: 'Wights',
      size: 'M' as const,
      companionType: 'follower' as const,
      bestiary: wight,
      spellSetup: {
        spell: { name: undead.spell.name, source: undead.spell.source },
        profileId: undead.profileId,
        level: 8,
        castMode: 'shared' as const,
        quantity: 2,
        undeadSpellbook: true as const,
      },
    }
    expect(resolveSpellCompanionSheet(sheet, calculation, creatures)).toMatchObject({
      representedCreatures: 2,
      creature: {
        hp: { average: base.hp.average + 8 + calculation.abilityScores.modifiers.intelligence },
      },
    })
    expect(
      resolveSpellCompanionSheet(
        {
          ...sheet,
          spellSetup: { ...sheet.spellSetup, quantity: 3 },
        },
        calculation,
        creatures,
      ),
    ).toBeUndefined()
    const animate = routes.find(({ kind }) => kind === 'animateDead')!
    expect(animate.castModes).toContainEqual({ mode: 'feature', levels: [3] })
    expect(getCompanionFormLimit(animate, { level: 3, undeadUpcast: true })).toBe(3)

    const withoutBenefit = createCharacterCalculationContext(
      {
        ...actor,
        classProgression: [{ ...owner, subclass: undefined, subclassSource: undefined }],
      },
      primary,
      raw,
    )
    expect(resolveSpellCompanionSheet(sheet, withoutBenefit, creatures)).toMatchObject({
      representedCreatures: 2,
      creature: { hp: { average: base.hp.average } },
    })
  },
  30_000,
)

test.skipIf(!hasCatalog)(
  'inscribes classic Animate Dead, prepares it through Spells, and uses Wizard level for Thralls HP',
  async () => {
    const { data, primary, raw, sources } = await loadStandardCatalog('2014', [
      'MM',
      'TCE',
      'PHB',
      'IDRotF',
    ])
    const owner = {
      name: 'Wizard',
      source: 'PHB',
      levels: 13,
      subclass: 'School of Necromancy',
      subclassSource: 'PHB',
    }
    const unconfigured = makeCharacterFixture({
      originSystem: '2014',
      allowedSources: sources,
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 4 }, owner],
    })
    const actor = authorManagedClassSpellFixture(
      unconfigured,
      {
        data,
        spells: data.spells,
        context: { catalogs: primary.classChoiceFeatureCatalogs, spellsByKey: primary.spellsByKey },
        lookups: primary,
      },
      [
        {
          owner,
          domain: 'class-spellbook',
          gain: 13,
          targets: [{ name: 'Create Magen', source: 'IDRotF', prepare: true }],
        },
      ],
    )
    const before = createCharacterCalculationContext(actor, primary, raw)
    const profile = before.character.spells.spellProfiles.find(
      ({ className }) => className === 'Wizard',
    )!
    const creatures = primary.classChoiceFeatureCatalogs.creatures
    expect(profile.spellsKnown).toContain('Animate Dead|PHB')
    expect(profile.preparedSpells).not.toContain('Animate Dead|PHB')
    expect(getCompanionSpellSheetRoutes(before).map(({ kind }) => kind)).not.toContain(
      'animateDead',
    )

    const preparation = setDailyClassSpellPreparedCommand(
      actor,
      actor.provenance,
      profile.id,
      'Animate Dead|PHB',
      true,
      { ...before.classChoices.spellContext, abilityScores: before.abilityScores.total },
    )
    const saved = characterPersistenceSchema.parse(applyCharacterCommandResult(actor, preparation))
    const after = createCharacterCalculationContext(saved, primary, raw)
    const hasAnimateDeadRoute = (candidate: typeof after) =>
      getCompanionSpellSheetRoutes(candidate).some(({ kind }) => kind === 'animateDead')
    const lacksFeature = {
      ...primary,
      classChoiceFeatureCatalogs: {
        ...primary.classChoiceFeatureCatalogs,
        subclassTargets: undefined,
      },
    }
    const withoutFeature = createCharacterCalculationContext(saved, lacksFeature, raw)
    const shieldSlot = getManagedClassSpellSlots(owner).find(
      ([, domain, , gain]) => domain === 'class-spellbook' && gain === 1,
    )
    if (!shieldSlot) throw Error('Expected a Wizard spellbook slot.')
    const unrelated = setManagedClassSpellChoiceCommand(
      saved,
      saved.provenance,
      {
        slot: shieldSlot,
        expected: null,
        expectedEmptyRevision: saved.managedClassSpellRevision,
        target: { name: 'Shield', source: 'PHB' },
        policy: 'default',
      },
      withoutFeature.classChoices.spellContext,
    )
    const duringOutage = characterPersistenceSchema.parse(
      applyCharacterCommandResult(saved, unrelated),
    )
    expect(
      hasAnimateDeadRoute(createCharacterCalculationContext(duringOutage, lacksFeature, raw)),
    ).toBe(false)
    expect(hasAnimateDeadRoute(createCharacterCalculationContext(duringOutage, primary, raw))).toBe(
      true,
    )

    const changeOwner = (character: Character, wizard: typeof owner) =>
      characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          character,
          applyClassProgressionUpdate(character, character.provenance, [
            character.classProgression[0],
            wizard,
          ]),
        ),
      )
    for (const changedOwner of [
      { ...owner, subclass: 'School of Evocation' },
      { ...owner, levels: 5 },
    ]) {
      const changed = changeOwner(saved, changedOwner)
      expect(
        changed.spells.spellProfiles.find(({ id }) => id === profile.id)?.preparedSpells,
      ).not.toContain('Animate Dead|PHB')
      const regained = createCharacterCalculationContext(changeOwner(changed, owner), primary, raw)
      expect(hasAnimateDeadRoute(regained)).toBe(false)
    }

    const learned = authorManagedClassSpellFixture(
      unconfigured,
      {
        data,
        spells: data.spells,
        lookups: primary,
        context: { catalogs: primary.classChoiceFeatureCatalogs, spellsByKey: primary.spellsByKey },
      },
      [
        {
          owner,
          domain: 'class-spellbook',
          gain: 5,
          targets: [{ name: 'Animate Dead', source: 'PHB', prepare: true }],
        },
      ],
    )
    const earlierChoice = learned.managedClassSpellChoices?.find(
      ({ target }) => target.name === 'Animate Dead',
    )
    if (!earlierChoice) throw Error('Expected the independently learned Animate Dead spell.')
    const learnedContext = createCharacterCalculationContext(learned, primary, raw)
    expect(hasAnimateDeadRoute(learnedContext)).toBe(true)
    const evocation = createCharacterCalculationContext(
      changeOwner(learned, { ...owner, subclass: 'School of Evocation' }),
      primary,
      raw,
    )
    expect(hasAnimateDeadRoute(evocation)).toBe(true)

    const unprepared = setManagedClassSpellChoiceCommand(
      learned,
      learned.provenance,
      {
        slot: earlierChoice.slot,
        expected: earlierChoice,
        target: earlierChoice.target,
        policy: earlierChoice.policy,
        prepare: false,
      },
      {
        ...learnedContext.classChoices.spellContext,
        abilityScores: learnedContext.abilityScores.total,
      },
    )
    const unpreparedSave = characterPersistenceSchema.parse(
      applyCharacterCommandResult(learned, unprepared),
    )
    const afterUnprepare = createCharacterCalculationContext(unpreparedSave, primary, raw)
    expect(
      afterUnprepare.character.spells.spellProfiles.find(({ id }) => id === profile.id)
        ?.spellsKnown,
    ).toContain('Animate Dead|PHB')
    expect(hasAnimateDeadRoute(afterUnprepare)).toBe(false)

    const cleared = setManagedClassSpellChoiceCommand(
      learned,
      learned.provenance,
      { slot: earlierChoice.slot, expected: earlierChoice },
      learnedContext.classChoices.spellContext,
    )
    const afterClear = createCharacterCalculationContext(
      characterPersistenceSchema.parse(applyCharacterCommandResult(learned, cleared)),
      primary,
      raw,
    )
    expect(
      afterClear.character.spells.spellProfiles.find(({ id }) => id === profile.id)?.spellsKnown,
    ).toContain('Animate Dead|PHB')
    expect(hasAnimateDeadRoute(afterClear)).toBe(false)

    const unpreparedChoice = unpreparedSave.managedClassSpellChoices?.find(
      ({ target }) => target.name === 'Animate Dead',
    )
    if (!unpreparedChoice) throw Error('Expected the unprepared spellbook choice.')
    const preparedFromFeature = setDailyClassSpellPreparedCommand(
      unpreparedSave,
      unpreparedSave.provenance,
      profile.id,
      'Animate Dead|PHB',
      true,
      {
        ...afterUnprepare.classChoices.spellContext,
        abilityScores: afterUnprepare.abilityScores.total,
      },
    )
    const coOwned = characterPersistenceSchema.parse(
      applyCharacterCommandResult(unpreparedSave, preparedFromFeature),
    )
    const removeLearning = setManagedClassSpellChoiceCommand(
      coOwned,
      coOwned.provenance,
      { slot: unpreparedChoice.slot, expected: unpreparedChoice },
      learnedContext.classChoices.spellContext,
    )
    const fromFeatureOnly = characterPersistenceSchema.parse(
      applyCharacterCommandResult(coOwned, removeLearning),
    )
    expect(
      hasAnimateDeadRoute(createCharacterCalculationContext(fromFeatureOnly, primary, raw)),
    ).toBe(true)

    const higherGain = { ...owner, levels: 7, subclass: 'School of Evocation' }
    const higherLearning = authorManagedClassSpellFixture(
      changeOwner(unconfigured, higherGain),
      {
        data,
        spells: data.spells,
        lookups: primary,
        context: { catalogs: primary.classChoiceFeatureCatalogs, spellsByKey: primary.spellsByKey },
      },
      [
        {
          owner: higherGain,
          domain: 'class-spellbook',
          gain: 7,
          targets: [{ name: 'Animate Dead', source: 'PHB', prepare: true }],
        },
      ],
    )
    const beforeRetirement = changeOwner(higherLearning, { ...owner, levels: 7 })
    expect(
      hasAnimateDeadRoute(createCharacterCalculationContext(beforeRetirement, primary, raw)),
    ).toBe(true)
    const afterRetirement = changeOwner(beforeRetirement, { ...owner, levels: 6 })
    expect(
      hasAnimateDeadRoute(createCharacterCalculationContext(afterRetirement, primary, raw)),
    ).toBe(false)

    const skeleton = { name: 'Skeleton', source: 'MM' }
    const base = creatures?.find(
      ({ name, source }) => name === skeleton.name && source === skeleton.source,
    )
    if (base?.hp?.average === undefined) throw Error('Expected the classic Skeleton.')
    const animate = getCompanionSpellSheetRoutes(after).find(({ kind }) => kind === 'animateDead')!
    const sheet = {
      id: 'animated-skeletons',
      name: 'Animated Skeletons',
      size: 'M' as const,
      companionType: 'follower' as const,
      bestiary: skeleton,
      spellSetup: {
        spell: { name: animate.spell.name, source: animate.spell.source },
        profileId: animate.profileId,
        level: 3,
        quantity: 2,
      },
    }
    const result = resolveSpellCompanionSheet(sheet, after, creatures)
    expect(result).toMatchObject({
      representedCreatures: 2,
      creature: { hp: { average: base.hp.average + owner.levels } },
    })
    expect(JSON.stringify(result?.creature.action)).toContain('{@damage 1d6 + 2 + 6}')
    const magen = getCompanionSpellSheetRoutes(after).find(({ kind }) => kind === 'createMagen')!
    const magenSheet = resolveSpellCompanionSheet(
      {
        ...sheet,
        bestiary: { name: 'Demos Magen', source: 'IDRotF' },
        spellSetup: {
          spell: { name: magen.spell.name, source: magen.spell.source },
          profileId: magen.profileId,
          level: 7,
          castMode: 'shared',
        },
      },
      after,
      creatures,
    )
    expect(JSON.stringify(magenSheet?.creature.trait)).toContain('2 maximum Hit Points')
  },
  30_000,
)

test.skipIf(!hasCatalog)(
  'the PHB Knight prints the authored squire reference without duplicating ordinary retainers',
  async () => {
    const { primary, raw, sources } = await loadStandardCatalog('2014', ['MM', 'PHB'])
    const character = makeCharacterFixture({
      originSystem: '2014',
      allowedSources: sources,
      background: 'Variant Noble (Knight)',
      backgroundSource: 'PHB',
    })
    const view = createCharacterSheetViewModel(character, raw, primary)
    expect(view.backgroundFeature.description).toContain('squire')
    expect(getOfficial2014SectionText(view)['Features and Traits']).toContain('squire')
    expect(view.companions).toEqual([])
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
  'source-exact summon forms support spell and feature casting without creating companions automatically',
  async () => {
    const { data, primary, raw, sources } = await loadStandardCatalog('2024', [
      'AU',
      'RHW',
      'BMT',
      'WoW',
    ])
    const catalogs = primary.classChoiceFeatureCatalogs
    for (const spell of data.spells.filter(
      ({ name, source }) =>
        ['TCE', 'XPHB', 'FTD', 'BMT', 'AU'].includes(source) &&
        (/^Summon (Beast|Fey|Aberration|Celestial|Construct|Dragon|Draconic Spirit|Elemental|Fiend|Undead|Shadowspawn|Dinosaur|Plant)$/u.test(
          name,
        ) ||
          (name === 'Giant Insect' && source === 'XPHB') ||
          name === 'Spirit of Death'),
    )) {
      expect(
        getCompanionSummonForms(spell, data.creatures).length,
        `${spell.name}|${spell.source}`,
      ).toBeGreaterThan(0)
    }
    const deathSpell = data.spells.find(
      ({ name, source }) => name === 'Spirit of Death' && source === 'BMT',
    )!
    const [reaper] = getCompanionSummonForms(deathSpell, data.creatures)
    for (const [level, attacks] of [
      [4, 2],
      [6, 3],
    ]) {
      expect(
        projectCompanionSummon(reaper, level).action?.find(({ name }) => name === 'Multiattack')
          ?.entries,
      ).toEqual([`The spirit makes ${attacks} Reaping Scythe attacks.`])
    }
    const actor = (
      name: string,
      subclass: string,
      subclassSource: string,
      levels: number,
      source = 'XPHB',
    ) =>
      makeCharacterFixture({
        originSystem: '2024',
        allowedSources: sources,
        classProgression: [{ name, source, subclass, subclassSource, levels }],
      })
    const context = (character: ReturnType<typeof actor>, lookups = primary) =>
      createCharacterCalculationContext(character, lookups, raw)
    const routes = (character: ReturnType<typeof actor>) =>
      getCompanionSpellSheetRoutes(context(character)).filter(({ kind }) => kind === 'summon')
    const setup = (
      route: ReturnType<typeof routes>[number],
      summonForm: string,
      castMode: CompanionSpellSetup['castMode'],
      level: number,
      options?: Partial<CompanionSpellSetup>,
    ): CharacterCustomCompanion => ({
      id: '84d5bd6f-a95a-4573-8db9-bc1371f2a0f2',
      name: 'Trial spirit',
      size: 'M',
      companionType: 'follower',
      spellSetup: {
        spell: { name: route.spell.name, source: route.spell.source },
        profileId: route.profileId,
        summonForm,
        castMode,
        level,
        ...options,
      },
    })
    const resolveSheet = (custom: CharacterCustomCompanion, character: ReturnType<typeof actor>) =>
      resolveSpellCompanionSheet(custom, context(character), catalogs.creatures)
    const draconic = actor('Sorcerer', 'Draconic Sorcery', 'XPHB', 18)
    const [dragon] = routes(draconic)
    expect(dragon.spell.name).toBe('Summon Dragon')
    expect(dragon.castModes).toContainEqual({ mode: 'feature', levels: [5] })
    expect(getCalculatedCompanionRoster(context(draconic)).managed).toEqual([])
    const dragonSetup = setup(dragon, 'Cold', 'feature', 5, {
      summonResistance: 'fire',
      summonVariant: true,
    })
    const summoned = resolveSheet(dragonSetup, draconic)
    expect(summoned?.creature).toMatchObject({ ac: [19], hp: { average: 50 } })
    expect(
      summoned?.creature.action?.find(({ name }) => name === 'Breath Weapon')?.entries?.[0],
    ).toContain('Cold damage')
    expect(
      summoned?.creature.trait?.find(({ name }) => name === 'Shared Resistances')?.entries?.[0],
    ).toContain('fire damage')
    expect(resolveSheet(setup(dragon, 'Cold', 'feature', 6), draconic)).toBeUndefined()
    expect(
      resolveSheet(dragonSetup, {
        ...draconic,
        classProgression: [{ ...draconic.classProgression[0], levels: 17 }],
      }),
    ).toBeUndefined()
    const evoker = actor('Evoker', 'Draconic Sorcery', 'WoW', 18, 'WoW')
    expect(
      routes(evoker).find(({ spell }) => spell.name === 'Summon Dragon')?.castModes,
    ).toContainEqual({
      mode: 'feature',
      levels: [5],
    })
    const classicData = await loadStandardCatalog('2014', ['TCE'])
    const feyWanderer = makeCharacterFixture({
      originSystem: '2014',
      allowedSources: classicData.sources,
      classProgression: [
        {
          name: 'Ranger',
          source: 'PHB',
          subclass: 'Fey Wanderer',
          subclassSource: 'TCE',
          levels: 11,
        },
      ],
    })
    const classicRoute = getCompanionSpellSheetRoutes(
      createCharacterCalculationContext(feyWanderer, classicData.primary, classicData.raw),
    ).find(({ kind }) => kind === 'summon')
    expect(classicRoute?.spell).toMatchObject({ name: 'Summon Fey', source: 'TCE' })
    expect(classicRoute?.castModes).toContainEqual({ mode: 'feature', levels: [3] })

    const ranger = actor('Ranger', 'Fey Wanderer', 'XPHB', 11)
    const [fey] = routes(ranger)
    expect(fey.spell).toMatchObject({ name: 'Summon Fey', source: 'XPHB' })
    expect(fey.castModes).toContainEqual({ mode: 'feature', levels: [3] })
    const wizardOwner = { name: 'Wizard', source: 'XPHB', levels: 6 }
    const wizardWithFey = (prepare?: true) =>
      authorManagedClassSpellFixture(
        makeCharacterFixture({
          originSystem: '2024',
          allowedSources: sources,
          classProgression: [wizardOwner],
        }),
        {
          data,
          spells: data.spells,
          context: { catalogs, spellsByKey: primary.spellsByKey },
          lookups: primary,
        },
        [
          {
            owner: wizardOwner,
            domain: 'class-spellbook',
            gain: 5,
            targets: [{ name: 'Summon Fey', source: 'XPHB', prepare }],
          },
        ],
      )
    expect(routes(wizardWithFey())).toEqual([])
    expect(routes(wizardWithFey(true))[0].castModes).toEqual([{ mode: 'shared', levels: [3] }])
    const valor = actor('Bard', 'College of Valor', 'XPHB', 10)
    const secrets = authorManagedClassSpellFixture(
      valor,
      {
        data,
        spells: data.spells,
        context: { catalogs, spellsByKey: primary.spellsByKey },
        lookups: primary,
      },
      [
        {
          owner: valor.classProgression[0],
          domain: 'class-known',
          gain: 10,
          targets: [{ name: 'Summon Beast', source: 'XPHB' }],
        },
      ],
    )
    expect(routes(secrets).find(({ spell }) => spell.name === 'Summon Beast')?.castModes).toEqual([
      { mode: 'shared', levels: [2, 3, 4, 5] },
    ])
    const dinoCaster = authorManagedClassSpellFixture(
      makeCharacterFixture({
        originSystem: '2024',
        allowedSources: sources,
        classProgression: [{ name: 'Druid', source: 'XPHB', levels: 13 }],
      }),
      {
        data,
        spells: data.spells,
        context: { catalogs, spellsByKey: primary.spellsByKey },
        lookups: primary,
      },
      [],
      [{ profileId: 'class:Druid|XPHB', reference: 'Summon Dinosaur|AU' }],
    )
    const dinosaur = routes(dinoCaster).find(({ spell }) => spell.name === 'Summon Dinosaur')!
    const dinoView = createCharacterSheetViewModel(
      {
        ...dinoCaster,
        customCompanions: [setup(dinosaur, 'Ankylosaur', 'shared', 7)],
      },
      raw,
      primary,
    )
    const dinoSheet = dinoView.companions.find(({ name }) => name === 'Trial spirit')!
    const dino = buildCompanionSheetData(dinoView, dinoSheet)
    expect(dino.abilities.filter(({ key }) => ['str', 'con'].includes(key))).toMatchObject([
      { key: 'str', save: '+8', trained: false },
      { key: 'con', save: '+5', trained: false },
    ])
    const ill = actor('Wizard', 'Illusionist', 'XPHB', 6)
    const beast = routes(ill).find(({ spell }) => spell.name === 'Summon Beast')!
    const spectral = resolveSheet(setup(beast, 'Air', 'feature', 2), ill)
    expect(spectral?.creature).toMatchObject({
      name: 'Spectral Bestial Spirit (Air)',
      hp: { average: 10 },
    })
    expect(JSON.stringify(spectral?.creature.trait)).toMatch(/Improved Illusions: Range 150 feet/)
    expect(
      resolveSheet(setup(beast, 'Air', 'shared', 3, { summonVariant: true }), ill)?.creature.hp
        ?.average,
    ).toBe(25)
    const shadow = actor('Sorcerer', 'Shadow Sorcery', 'RHW', 6)
    const [shadowBeast] = routes(shadow)
    expect(shadowBeast.castModes).toEqual([{ mode: 'feature', levels: [2] }])
    expect(
      JSON.stringify(
        resolveSheet(setup(shadowBeast, 'Land', 'feature', 2), shadow)?.creature.trait,
      ),
    ).toMatch(/3 Sorcery Points/)
    const goo = actor('Warlock', 'Great Old One Patron', 'XPHB', 14)
    const arcanumOwner = goo.classProgression[0]
    const withArcanum = authorManagedClassSpellFixture(
      goo,
      {
        data,
        spells: data.spells,
        context: { catalogs, spellsByKey: primary.spellsByKey },
        lookups: primary,
      },
      [
        {
          owner: arcanumOwner,
          domain: 'class-arcanum',
          gain: 11,
          targets: [{ name: 'Summon Fiend', source: 'XPHB' }],
        },
      ],
    )
    const fiend = routes(withArcanum).find(({ spell }) => spell.name === 'Summon Fiend')
    expect(fiend?.castModes).toEqual([{ mode: 'feature', levels: [6] }])
    const [aberration] = routes(goo)
    expect(aberration.castModes).toEqual([{ mode: 'pact', levels: [5] }])
    const thrall = resolveSheet(setup(aberration, 'Slaad', 'pact', 5, { summonVariant: true }), goo)
    expect(thrall?.startingTemporaryHp).toBe(14 + context(goo).abilityScores.modifiers.charisma)
    expect(
      resolveSheet(setup(aberration, 'Slaad', 'pact', 5), goo)?.startingTemporaryHp,
    ).toBeUndefined()

    const saved = saveCompanionCommand(draconic, context(draconic), {
      draft: { kind: 'manual', record: dragonSetup },
    })
    const reopened = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify({ ...draconic, ...saved.characterPatch })),
    )
    expect(reopened.spells).toEqual(draconic.spells)
    const view = createCharacterSheetViewModel(reopened, raw, primary)
    expect(view.companions[0]).toMatchObject({ name: 'Trial spirit', referenceOnly: true })
    const normal = await PDFDocument.load(
      await generateTestCharacterSheet(view, '2024-official', {
        pages: { spells: false, notes: false },
      }),
    )
    const withReference = await PDFDocument.load(
      await generateTestCharacterSheet(view, '2024-official', {
        pages: { companionReferences: true, spells: false, notes: false },
      }),
    )
    expect(withReference.getPageCount()).toBe(normal.getPageCount() + 1)
    const withoutBestiary = {
      ...primary,
      classChoiceFeatureCatalogs: { ...catalogs, creatures: [] },
    }
    expect(getCompanionSpellSheetRoutes(context(reopened, withoutBestiary))).not.toContainEqual(
      expect.objectContaining({ kind: 'summon' }),
    )
    expect(getCalculatedCompanionRoster(context(reopened, withoutBestiary)).unavailable).toContain(
      'Trial spirit',
    )
  },
  60_000,
)

test.skipIf(!hasCatalog)(
  'Vestige Semblance of Life keeps the base setup and lends the spirit HP to the optional reference',
  async () => {
    const { primary, raw, sources } = await loadStandardCatalog('2024', ['AU'])
    const catalogs = primary.classChoiceFeatureCatalogs
    const actor = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: sources,
      classProgression: [
        {
          name: 'Warlock',
          source: 'XPHB',
          subclass: 'Vestige Patron',
          subclassSource: 'AU',
          levels: 14,
        },
      ],
    })
    const context = (character: typeof actor) =>
      createCharacterCalculationContext(character, primary, raw)
    const [choice] = getWarlockPatronConfigurations(
      actor.classProgression[0],
      { name: 'Vestige Patron', source: 'AU' },
      catalogs.classes,
    ).filter(({ label }) => label === 'Vestige Companion Type')
    const fiend = choice.options.find(({ name }) => name === 'Fiend')!
    const selected = applyCharacterCommandResult(
      actor,
      applyClassChoiceSelectionWithGrantsCommand(
        actor,
        actor.provenance,
        choice,
        [fiend],
        context(actor).classChoices,
      ),
    )
    const [base] = getCalculatedCompanionRoster(context(selected)).managed
    expect(base).toMatchObject({ kind: 'feature', featureName: 'Vestige Companion' })
    const saved = saveCompanionCommand(selected, context(selected), {
      id: base.id,
      draft: {
        kind: 'earned',
        details: {
          name: 'Ember',
          semblanceForm: 'Demon',
          overrides: { statistics: { currentHp: 0 } },
        },
      },
    })
    const reopened = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify({ ...selected, ...saved.characterPatch })),
    )
    expect(getCalculatedCompanionRoster(context(reopened)).managed).toHaveLength(1)
    const view = createCharacterSheetViewModel(reopened, raw, primary)
    const alternate = view.companions.find(({ referenceOf }) => referenceOf === base.id)!
    expect(buildCompanionSheetData(view, alternate)).toMatchObject({
      name: 'Ember',
      armorClass: '19',
      maxHp: '60',
      currentHp: '0',
      temporaryHp: '65',
      hitDice: '14d6',
    })
    expect(JSON.stringify(alternate.creature?.trait)).toContain('{@damage 2d10 + 7}')
    expect(JSON.stringify(alternate.creature?.bonus)).toContain('Fiendish Swap')
    expect(JSON.stringify(alternate.creature?.bonus)).not.toMatch(/Healing Touch|Cursed Invocation/)
    const lowered = {
      ...reopened,
      classProgression: [{ ...reopened.classProgression[0], levels: 13 }],
    }
    const loweredContext = context(lowered)
    expect(
      getCompanionExportCandidates(getCalculatedCompanionRoster(loweredContext), loweredContext),
    ).toHaveLength(1)
    expect(lowered.companionDetails?.[base.id]?.semblanceForm).toBe('Demon')
  },
  60_000,
)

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
        expect(getCompanionExportCandidates(ambiguous)).toEqual([])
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
