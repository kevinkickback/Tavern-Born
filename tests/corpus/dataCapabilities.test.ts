// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import type { FeatOptionTarget } from '@/lib/character/commands/featCommandIdentity'

import type { Feat5e, GameData, Item5e, Race5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'

import type { CharacterEffect, NumericEffectOperation } from '@/types/effects'

const DATA_ROOT = resolve(process.cwd(), 'data')
const stygianSpearCollision = {
  path: 'magicVariants.Stygian Spear|CoA',
  message: 'Reference collides with concrete equipment; concrete item retained.',
}
const classicWarningBaseDiagnostic = {
  path: 'magicVariants.Weapon of Warning|DMG',
  message: 'Ambiguous or unsupported direct public weapon base.',
}

vi.unmock('@/lib/storage/idb-storage')

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function collection(payload: unknown, field: string): unknown[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return []
  const value = (payload as Record<string, unknown>)[field]
  return Array.isArray(value) ? value : []
}

const configured = existsSync(DATA_ROOT)
describe.runIf(configured)('configured 5etools corpus capabilities', async () => {
  // Register the same skipped cases without loading their application/PDF graph when data is absent.
  const load = <T>(read: () => Promise<T>): Promise<T> =>
    configured ? read() : Promise.resolve({} as T)
  const [
    { PDFDocument, PDFTextField },
    { clear, get },
    { hasReachableFeatSetup },
    { createCorpusCapabilityReport },
    {
      createClassChoiceCoverageMatrix,
      findClassChoiceCoverageGaps,
      getPrimaryClassSourceForEdition,
      getSrdClassCohort,
    },
    { getClassicFixedBackgroundFeat },
    { findLayerDependencyIssues, loadGameDataSourceStack },
    { getCoreFeatSpellRule },
    { FiveEToolsDataLoader },
    { getFeatSpellListExpansion },
    { filterCharacterGameData },
    { getItemRulesEntries },
    { buildGameDataLookups },
    { parseConditions, parseTrapHazards },
    { deriveFeatOptionSteps },
    { filterCharacterItems },
    { CORE_RULES_METADATA },
    { auditSpellRouteMultiplicity },
    { buildItemLookup },
    { getStrixhavenSpellRule },
    { deriveCharacterActions },
    { projectCharacterActions },
    { createCharacterCalculationContext },
    { resolveCurrentOriginFeatChoicePool },
    { getNormalizedItemTraits, isSelectableEquipmentItem },
    { buildPrerequisiteSnapshot, checkAllPrerequisites },
    { ALL_SKILLS },
    { SPECIAL_SPELL_PROFILE_ID, toClassProfileId },
    { getArcaneWarriorReplacementOptions },
    { captureFeatSetupHistory },
    { captureProgressionHistory },
    { changeQuickRitualUse, changeRuntimePools },
    { appendCharacterHistory },
    { buildClassChoiceFeatureCatalogs },
    { getCharacterClassChoices },
    { advanceClassLevel },
    { applyBackgroundSelectionCommand },
    { applyClassChoiceSelectionWithGrantsCommand },
    { applyClassProgressionUpdate, applyLevelDown },
    { confirmFeatOptionsCommand },
    { synchronizeCreatorRaceChoices },
    { setDailyClassSpellPreparedCommand },
    { addManualEquipmentBatchCommand },
    { getFeatOptionSourceTag },
    { applyCharacterCommandResult },
    {
      commitFeatOptionsCommand,
      editFeatOptionsCommand,
      getSavedFeatOptions,
      replaceBonusFeatSelectionsCommand,
      replaceFeatSelectionsCommand,
      resolveFeatChoiceCommand,
    },
    { getFeatLevelUpReplacementChoices },
    { setManagedClassSpellChoiceCommand },
    { projectProficiencyCommandResult },
    { applyRaceSelectionCommand },
    { setProfileSpells },
    { getInheritedFeatSpellListSources, getMagicInitiateReplacementChoices },
    { getCurrentEldritchAdepts, getEldritchAdeptOptions },
    { getEpicBoonSlots, replaceEpicBoonSelection },
    { getFamiliarBenefits },
    { getFeatProficiencyPickerPools },
    { getFeatSetupStatus },
    { getFightingInitiateOptions },
    { getManagedClassSpellSlots },
    { getManagedClassSpellPool },
    { getMartialAdeptOptions },
    { getMetamagicAdeptOptions },
    { createOptionalClassFeatureActivity },
    { getCurrentPactWeaponOwners, getPactWeaponOptions, setPactWeaponSelection },
    { getRevisedMagicInitiateLists },
    { getRevisedWeaponMasterPool },
    { getSkillExpertiseChoices },
    { buildCompendiumEntries, filterCompendiumEntries },
    { renderEntriesToText },
    { buildItemDetailFields },
    { createCharacterSheetViewModel },
    { getCharacterReadiness },
    { normalizeSelectableAllowedSources },
    { useCharacterStore },
    { characterPersistenceSchema },
    { makeCharacterFixture },
    { createCurrentCharacterSheetViewModel, generateTestCharacterSheet },
  ] = await Promise.all([
    load(() => import('@cantoo/pdf-lib')),
    load(() => import('idb-keyval')),
    load(() => import('@/components/character/wizard/creatorChoiceGroups')),
    load(() => import('@/lib/5etools/capabilityReport')),
    load(() => import('@/lib/5etools/classChoiceCoverage')),
    load(() => import('@/lib/5etools/classicBackgroundFeatRules')),
    load(() => import('@/lib/5etools/contentLayers')),
    load(() => import('@/lib/5etools/coreFeatSpellRules')),
    load(() => import('@/lib/5etools/dataLoader')),
    load(() => import('@/lib/5etools/featSpellListExpansion')),
    load(() => import('@/lib/5etools/filterGameData')),
    load(() => import('@/lib/5etools/itemTypeEntries')),
    load(() => import('@/lib/5etools/lookups')),
    load(() => import('@/lib/5etools/parsers')),
    load(() => import('@/lib/5etools/parsers/featOptions')),
    load(() => import('@/lib/5etools/playerItemAvailability')),
    load(() => import('@/lib/5etools/rulesetMetadata')),
    load(() => import('@/lib/5etools/spellRouteSources')),
    load(() => import('@/lib/5etools/startingEquipment')),
    load(() => import('@/lib/5etools/strixhavenSpellRules')),
    load(() => import('@/lib/calculations/actions')),
    load(() => import('@/lib/calculations/characterActionProjection')),
    load(() => import('@/lib/calculations/characterCalculationContext')),
    load(() => import('@/lib/calculations/featChoices')),
    load(() => import('@/lib/calculations/itemClassification')),
    load(() => import('@/lib/calculations/prerequisites')),
    load(() => import('@/lib/calculations/skillNames')),
    load(() => import('@/lib/calculations/spellProfiles.constants')),
    load(() => import('@/lib/character/arcanaFeatCasting')),
    load(() => import('@/lib/character/characterFeatSetupHistory')),
    load(() => import('@/lib/character/characterProgressionHistory')),
    load(() => import('@/lib/character/characterRuntimeHistory')),
    load(() => import('@/lib/character/characterSpellHistory')),
    load(() => import('@/lib/character/classChoiceFeatureCatalogs')),
    load(() => import('@/lib/character/classChoiceOptions')),
    load(() => import('@/lib/character/commands/advanceClassLevel')),
    load(() => import('@/lib/character/commands/backgroundCommands')),
    load(() => import('@/lib/character/commands/classChoiceCommands')),
    load(() => import('@/lib/character/commands/classCommands')),
    load(() => import('@/lib/character/commands/confirmFeatOptions')),
    load(() => import('@/lib/character/commands/creatorRaceChoices')),
    load(() => import('@/lib/character/commands/dailyClassSpellCommands')),
    load(() => import('@/lib/character/commands/equipmentCommands')),
    load(() => import('@/lib/character/commands/featCommandIdentity')),
    load(() => import('@/lib/character/commands/featCommandSupport')),
    load(() => import('@/lib/character/commands/featCommands')),
    load(() => import('@/lib/character/commands/featLevelUpReplacement')),
    load(() => import('@/lib/character/commands/managedClassSpellCommands')),
    load(() => import('@/lib/character/commands/proficiencyProjection')),
    load(() => import('@/lib/character/commands/raceCommands')),
    load(() => import('@/lib/character/commands/spellCommands')),
    load(() => import('@/lib/character/coreFeatCasting')),
    load(() => import('@/lib/character/eldritchAdept')),
    load(() => import('@/lib/character/epicBoonSlots')),
    load(() => import('@/lib/character/familiarCompanionRules')),
    load(() => import('@/lib/character/featProficiencyChoices')),
    load(() => import('@/lib/character/featSetupProgress')),
    load(() => import('@/lib/character/fightingInitiate')),
    load(() => import('@/lib/character/managedClassSpellSlots')),
    load(() => import('@/lib/character/managedClassSpells')),
    load(() => import('@/lib/character/martialAdept')),
    load(() => import('@/lib/character/metamagicAdept')),
    load(() => import('@/lib/character/optionalClassFeatureActivity')),
    load(() => import('@/lib/character/pactWeapons')),
    load(() => import('@/lib/character/revisedMagicInitiate')),
    load(() => import('@/lib/character/revisedWeaponMaster')),
    load(() => import('@/lib/character/skillExpertiseChoices')),
    load(() => import('@/lib/compendiumEntries')),
    load(() => import('@/lib/entryText')),
    load(() => import('@/lib/itemDetailFields')),
    load(() => import('@/lib/pdf/characterSheetViewModel')),
    load(() => import('@/lib/readiness/characterReadiness')),
    load(() => import('@/lib/sourceCompatibility')),
    load(() => import('@/store/characterStore')),
    load(() => import('@/types/characterSchema')),
    load(() => import('../fixtures/characterFixtures')),
    load(() => import('../fixtures/pdfTemplates')),
  ])

  async function saveAndReopenEquipment(
    items: Item5e[],
    originSystem: Character['originSystem'],
    equippedName?: string,
  ) {
    await clear()
    await useCharacterStore.persist.rehydrate()
    const character = await useCharacterStore
      .getState()
      .addCharacter(makeCharacterFixture({ originSystem, equipment: [] }))
    const { characterPatch, provenanceUpdate } = addManualEquipmentBatchCommand(
      character,
      character.provenance,
      items,
    )
    useCharacterStore.getState().setActiveCharacter(character.id)
    useCharacterStore.getState().updateCharacter(character.id, {
      ...characterPatch,
      equipment: characterPatch.equipment?.map((item) =>
        item.name === equippedName ? { ...item, equipped: true } : item,
      ),
      provenance: provenanceUpdate,
    })
    await useCharacterStore.getState().saveActiveCharacter()
    const stored = await get<{ state: { characters: Character[] } }>('character-storage')
    const saved = characterPersistenceSchema.parse(
      stored?.state.characters.find((row) => row.id === character.id),
    )
    useCharacterStore.getState().setActiveCharacter(null)
    await useCharacterStore.persist.rehydrate()
    useCharacterStore.getState().setActiveCharacter(character.id)
    expect(useCharacterStore.getState().activeCharacter).toEqual(saved)
    return saved
  }

  let gameData: GameData
  const failures: string[] = []
  beforeAll(async () => {
    gameData = await loadGameDataSourceStack(
      {
        base: {
          type: 'bundled',
          path: 'srd/core',
          packId: 'tavern-born-srd-core',
          packVersion: 'test',
          isValid: true,
        },
        additional: { type: 'local', path: DATA_ROOT, isValid: true },
      },
      {
        baseReader: {
          type: 'bundled',
          readJson: async (file) => readJson(resolve('resources/srd/data', file)),
        },
        additionalReader: {
          type: 'local',
          readJson: async (file) => readJson(resolve(DATA_ROOT, file)),
        },
        onResourceFailure: (file) => {
          failures.push(file)
        },
      },
    )
  })

  it.each([
    { edition: '2014', core: 'PHB', healing: '1d8' },
    { edition: '2024', core: 'XPHB', healing: '2d8' },
  ] as const)('projects the learned fixed feat spell from the $edition printing with its saved ability', async ({
    edition,
    core,
    healing,
  }) => {
    const catalog = filterCharacterGameData(gameData, {
      originSystem: edition,
      allowedSources: [core, 'FTD'],
    })
    const lookups = buildGameDataLookups(catalog)
    const gift = catalog.feats.find(
      ({ name, source }) => name === 'Gift of the Metallic Dragon' && source === 'FTD',
    )!
    const reference = `Cure Wounds|${core}`
    const base = makeCharacterFixture({
      originSystem: edition,
      allowedSources: [core, 'FTD'],
      race: '',
      background: '',
      classProgression: [{ name: 'Fighter', source: core, levels: 1 }],
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 10,
        wisdom: 12,
        charisma: 16,
      },
    })
    const acquired = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [gift]),
    )
    const target = { name: gift.name, source: gift.source, selectionKind: 'bonus' as const }
    const calculate = (actor: Character, currentLookups = lookups) =>
      createCharacterCalculationContext(actor, currentLookups, gameData.lookups)
    const confirm = (
      actor: Character,
      selections: FeatOptionSelections,
      feats: readonly Feat5e[] = catalog.feats,
    ) =>
      confirmFeatOptionsCommand(
        actor,
        target,
        getSavedFeatOptions(actor, actor.provenance, target) ?? {},
        selections,
        { effectiveCharacter: actor, feats, spells: catalog.spells, lookups },
      )
    expect(deriveFeatOptionSteps(gift)).toEqual([
      {
        kind: 'spellcastingAbility',
        label: 'Choose a spellcasting ability',
        from: ['int', 'wis', 'cha'],
      },
    ])
    expect(calculate(acquired).featCastings).toHaveLength(0)
    expect(() => confirm(acquired, { spellcastingAbility: 'con' })).toThrow(/ability choices/i)
    expect(() => confirm(acquired, { spellcastingAbility: 'cha', spells: [reference] })).toThrow(
      /ability choices/i,
    )
    const saved = characterPersistenceSchema.parse(
      applyCharacterCommandResult(acquired, confirm(acquired, { spellcastingAbility: 'cha' })),
    )
    expect(saved.specialFeats?.[0]?.options).toEqual({ spellcastingAbility: 'cha' })
    expect(saved.provenance.spells).toEqual({})
    expect(calculate(saved).featCastings).toMatchObject([
      {
        profile: {
          label: gift.name,
          spellsKnown: [reference],
          preparedSpells: [],
          castingAbility: 'cha',
        },
        detail: { spellcastingAbility: 'charisma', spellAttackBonus: 5 },
        spellUses: [
          {
            reference,
            allowsSpellSlots: true,
            note: expect.stringMatching(/once per long rest.*using a spell slot/i),
          },
        ],
      },
    ])
    expect(
      renderEntriesToText(
        catalog.spells.find(({ name, source }) => name === 'Cure Wounds' && source === core)
          ?.entries ?? [],
      ),
    ).toContain(healing)
    const sheet = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
    const spellRow = sheet.spellRows.find(({ name }) => name === 'Cure Wounds')
    expect(spellRow).toMatchObject({ prepared: false, allowsSpellSlots: true })
    expect(spellRow?.castOnly).toBeUndefined()
    const pdf = await PDFDocument.load(
      await generateTestCharacterSheet(sheet, `${edition}-official`),
    )
    expect(
      pdf
        .getForm()
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : [])),
    ).toContain('Cure Wounds')

    const noGift = buildGameDataLookups(
      filterCharacterGameData(gameData, { originSystem: edition, allowedSources: [core] }),
    )
    expect(calculate(saved, noGift).featCastings).toHaveLength(0)
    for (const printings of [
      [],
      [gift, gift],
      [{ ...gift, sourceIdentityConflict: true as const }],
    ]) {
      expect(() => confirm(saved, { spellcastingAbility: 'int' }, printings)).toThrow(
        /current feat printing/,
      )
      expect(() => confirm(saved, { spells: [reference] }, printings)).toThrow(
        /current feat printing/,
      )
    }
    expect(calculate(saved).featCastings[0].profile.spellsKnown).toEqual([reference])
    const manuallyKnown = applyCharacterCommandResult(
      saved,
      setProfileSpells(
        saved,
        saved.provenance,
        SPECIAL_SPELL_PROFILE_ID,
        [],
        [reference],
        lookups.spellsByKey,
      ),
    )
    const cleared = characterPersistenceSchema.parse(
      applyCharacterCommandResult(manuallyKnown, confirm(manuallyKnown, {})),
    )
    expect(calculate(cleared).featCastings).toHaveLength(0)
    expect(
      calculate(cleared).character.spells.spellProfiles.find(
        ({ id }) => id === SPECIAL_SPELL_PROFILE_ID,
      )?.spellsKnown,
    ).toEqual([reference])
  }, 20000)

  it('configures the prepared fixed spell for its background owner and keeps conflicting spell rules outside the adapter', () => {
    const allowedSources = ['XPHB', 'LFL', 'FRHoF']
    const catalog = filterCharacterGameData(gameData, { originSystem: '2024', allowedSources })
    const lookups = buildGameDataLookups(catalog)
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Shadowmoor Hexer' && source === 'LFL',
    )!
    const background = catalog.backgrounds.find(
      ({ name, source }) => name === 'Shadowmoor Expert' && source === 'LFL',
    )!
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      background: '',
      race: '',
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
    })
    const actor = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, [], lookups.itemLookup),
    )
    const target = { name: feat.name, source: feat.source, fixedGrant: true as const }
    const saved = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        actor,
        confirmFeatOptionsCommand(
          actor,
          target,
          {},
          { spellcastingAbility: 'wis' },
          {
            effectiveCharacter: actor,
            feats: catalog.feats,
            spells: catalog.spells,
            lookups,
          },
        ),
      ),
    )
    expect(saved.fixedFeatOptions?.['shadowmoor hexer|lfl|']).toEqual({
      spellcastingAbility: 'wis',
    })
    expect(
      createCharacterCalculationContext(saved, lookups, gameData.lookups).featCastings,
    ).toMatchObject([
      {
        profile: {
          label: feat.name,
          spellsKnown: [],
          preparedSpells: ['Hex|XPHB'],
          castingAbility: 'wis',
        },
        spellUses: [{ reference: 'Hex|XPHB', allowsSpellSlots: true }],
      },
    ])
    const hexRow = createCharacterSheetViewModel(saved, gameData.lookups!, lookups).spellRows.find(
      ({ name }) => name === 'Hex',
    )
    expect(hexRow).toMatchObject({ prepared: true, allowsSpellSlots: true })
    expect(hexRow?.castOnly).toBeUndefined()
    const originalEntries = JSON.stringify(feat.entries)
    for (const [original, replacement] of [
      ['once without', 'twice without'],
      ['You can also cast the spell', 'You cannot also cast the spell'],
      ['You always have the', 'You never have the'],
      ['for this spell (choose', 'for these spells (choose'],
      [
        'cursed with {@spell Hex|XPHB} hits',
        'cursed with {@spell Hex|XPHB} or {@spell Bane|XPHB} hits',
      ],
      [
        'spell slots you have.',
        'spell slots you have. Charisma is your spellcasting ability for this spell (choose when you select this feat).',
      ],
      [
        'spell slots you have."',
        'spell slots you have.","When you cast it without a spell slot using this benefit, taking damage cannot break your Concentration on the spell."',
      ],
    ]) {
      expect(originalEntries).toContain(original)
      const conflicting = {
        ...feat,
        entries: JSON.parse(originalEntries.replace(original, replacement)),
      }
      expect(getCoreFeatSpellRule(conflicting)).toBeUndefined()
      expect(() =>
        confirmFeatOptionsCommand(
          actor,
          target,
          {},
          { spellcastingAbility: 'wis' },
          {
            effectiveCharacter: actor,
            feats: [conflicting],
            spells: catalog.spells,
            lookups,
          },
        ),
      ).toThrow(/authorized by the current feat printing/)
    }
    const withoutHex = {
      ...lookups,
      spellsByKey: Object.fromEntries(
        Object.entries(lookups.spellsByKey).filter(([, spell]) => spell.name !== 'Hex'),
      ),
    }
    expect(
      getFeatSetupStatus(saved, saved, target, catalog.feats, undefined, withoutHex),
    ).toMatchObject({
      saved: true,
      complete: false,
      sourceAvailable: false,
    })
    expect(
      createCharacterCalculationContext(saved, withoutHex, gameData.lookups).featCastings,
    ).toEqual([])
  })

  it('applies concentration protection only to the fixed feat spell’s free cast', async () => {
    const allowedSources = ['XPHB', 'LFL']
    const catalog = filterCharacterGameData(gameData, { originSystem: '2024', allowedSources })
    const lookups = buildGameDataLookups(catalog)
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Child of the Sun' && source === 'LFL',
    )!
    const background = catalog.backgrounds.find(
      ({ name, source }) => name === 'Lorwyn Expert' && source === 'LFL',
    )!
    const reference = 'Faerie Fire|XPHB'
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      background: '',
      race: '',
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
    })
    const actor = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, [], lookups.itemLookup),
    )
    const separateSpell = applyCharacterCommandResult(
      actor,
      setProfileSpells(
        actor,
        actor.provenance,
        SPECIAL_SPELL_PROFILE_ID,
        [],
        [reference],
        lookups.spellsByKey,
      ),
    )
    const target = { name: feat.name, source: feat.source, fixedGrant: true as const }
    const confirm = (state: Character, options: FeatOptionSelections) =>
      confirmFeatOptionsCommand(
        state,
        target,
        getSavedFeatOptions(state, state.provenance, target) ?? {},
        options,
        { effectiveCharacter: state, feats: catalog.feats, spells: catalog.spells, lookups },
      )
    const saved = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        separateSpell,
        confirm(separateSpell, { spellcastingAbility: 'wis' }),
      ),
    )
    expect(getCoreFeatSpellRule(feat)).toMatchObject({
      kind: 'fixed-ability',
      freeCastDamageCannotBreakConcentration: true,
    })
    const result = createCharacterCalculationContext(saved, lookups, gameData.lookups)
    expect(result.featCastings).toMatchObject([
      {
        profile: { spellsKnown: [reference], castingAbility: 'wis' },
        spellUses: [
          {
            reference,
            allowsSpellSlots: true,
            note: expect.stringMatching(
              /once per long rest.*damage cannot break concentration on this free casting.*using a spell slot/i,
            ),
          },
        ],
      },
    ])
    const spell = catalog.spells.find(
      ({ name, source }) => name === 'Faerie Fire' && source === 'XPHB',
    )
    expect(spell?.duration).toEqual(
      expect.arrayContaining([expect.objectContaining({ concentration: true })]),
    )
    const sheet = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
    const pdf = await PDFDocument.load(await generateTestCharacterSheet(sheet, '2024-official'))
    const printed = pdf
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
    expect(printed).toContain('Faerie Fire')
    expect(printed).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/damage cannot break concentration on this free casting/i),
      ]),
    )
    const cleared = applyCharacterCommandResult(saved, confirm(saved, {}))
    const remaining = createCharacterCalculationContext(cleared, lookups, gameData.lookups)
    expect(remaining.featCastings).toEqual([])
    expect(
      remaining.character.spells.spellProfiles.find(({ id }) => id === SPECIAL_SPELL_PROFILE_ID)
        ?.spellsKnown,
    ).toEqual([reference])

    const changedText = JSON.stringify(feat.entries).replace(
      'without a spell slot using this benefit',
      'using a spell slot',
    )
    expect(JSON.parse(changedText)).not.toEqual(feat.entries)
    expect(getCoreFeatSpellRule({ ...feat, entries: JSON.parse(changedText) })).toBeUndefined()
  }, 20000)

  it('adds earned creature targeting to independently prepared spells before feat casting setup', async () => {
    const allowedSources = ['XPHB', 'EFA']
    const catalog = filterCharacterGameData(gameData, { originSystem: '2024', allowedSources })
    const lookups = {
      ...buildGameDataLookups(catalog),
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(catalog),
    }
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Mark of Handling' && source === 'EFA',
    )!
    const druid = toClassProfileId('Druid', 'XPHB')
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      classProgression: [{ name: 'Druid', source: 'XPHB', levels: 2 }],
    })
    const actor = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [feat]),
    )
    const calculate = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    const prepare = (character: Character, reference: string) =>
      applyCharacterCommandResult(
        character,
        setDailyClassSpellPreparedCommand(
          character,
          character.provenance,
          druid,
          reference,
          true,
          calculate(character).classChoices.spellContext,
        ),
      )
    const animalSpells = ['Animal Friendship', 'Speak with Animals']
    const prepared = prepare(actor, 'Animal Friendship|XPHB')
    expect(calculate(prepared).featSpellTargetingNotes.size).toBe(0)
    const earned = characterPersistenceSchema.parse({
      ...prepared,
      classProgression: [
        ...prepared.classProgression,
        {
          name: 'Fighter',
          source: 'XPHB',
          levels: 1,
        },
      ],
    })
    const result = calculate(earned)
    expect(result.featCastings).toEqual([])
    const canTarget = /can target a Monstrosity.*Intelligence score is 3 or lower/i
    for (const name of animalSpells) {
      const action = projectCharacterActions(result, lookups).find((row) => row.name === name)
      expect(action?.description).toMatch(canTarget)
    }
    const sheet = createCharacterSheetViewModel(earned, gameData.lookups!, lookups)
    expect(sheet.spellRows.find(({ name }) => name === 'Speak with Animals')).toMatchObject({
      prepared: true,
      ritual: true,
      range: 'Self',
      castingNote: expect.stringMatching(canTarget),
    })
    const pdf = await PDFDocument.load(await generateTestCharacterSheet(sheet, '2024-official'))
    const printed = pdf
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
      .join(' ')
      .replace(/\s+/g, ' ')
    expect(printed).toMatch(
      /Animal Friendship · XPHB — Mark of Handling: .*?can target a Monstrosity.*?Intelligence score is 3 or lower/i,
    )
    const removed = applyCharacterCommandResult(
      earned,
      replaceBonusFeatSelectionsCommand(earned, earned.provenance, []),
    )
    const after = calculate(removed)
    expect(after.featSpellTargetingNotes.size).toBe(0)
    expect(
      after.character.spells.spellProfiles.find(({ id }) => id === druid)?.preparedSpells,
    ).toContain('Animal Friendship|XPHB')
    const retainedAction = projectCharacterActions(after, lookups).find(
      ({ name }) => name === 'Speak with Animals',
    )
    expect(retainedAction?.active).toBe(true)
    expect(retainedAction?.description).not.toMatch(canTarget)
    const target = { name: feat.name, source: feat.source, selectionKind: 'bonus' as const }
    const finished = applyCharacterCommandResult(
      earned,
      confirmFeatOptionsCommand(
        earned,
        target,
        {},
        { spellcastingAbility: 'wis' },
        {
          effectiveCharacter: earned,
          feats: catalog.feats,
          spells: catalog.spells,
          lookups,
        },
      ),
    )
    expect(calculate(finished).featCastings[0]?.profile.alwaysPreparedSpells).toEqual([
      'Animal Friendship|XPHB',
      'Speak with Animals|XPHB',
    ])
  }, 20000)

  it('uses one feat ability for a known cantrip and its later prepared spell', async () => {
    const allowedSources = ['XPHB', 'EFA']
    const catalog = filterCharacterGameData(gameData, { originSystem: '2024', allowedSources })
    const lookups = {
      ...buildGameDataLookups(catalog),
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(catalog),
    }
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Mark of Storm' && source === 'EFA',
    )!
    const fighter = catalog.classes.find(
      ({ name, source }) => name === 'Fighter' && source === 'XPHB',
    )!
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 2 }],
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 8,
        wisdom: 12,
        charisma: 16,
      },
    })
    const actor = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [feat]),
    )
    const target = { name: feat.name, source: feat.source, selectionKind: 'bonus' as const }
    expect(deriveFeatOptionSteps(feat)).toMatchObject([
      { kind: 'spellcastingAbility', from: ['int', 'wis', 'cha'] },
    ])
    const saved = applyCharacterCommandResult(
      actor,
      confirmFeatOptionsCommand(
        actor,
        target,
        {},
        { spellcastingAbility: 'cha' },
        {
          effectiveCharacter: actor,
          feats: catalog.feats,
          spells: catalog.spells,
          lookups,
        },
      ),
    )
    const calculate = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    const early = calculate(saved)
    expect(early.featCastings).toMatchObject([
      {
        profile: {
          castingAbility: 'cha',
          cantrips: ['Thunderclap|XPHB'],
          alwaysPreparedSpells: [],
        },
        detail: { spellSaveDC: 13 },
        spellUses: [],
      },
    ])
    const grown = applyCharacterCommandResult(
      saved,
      advanceClassLevel(
        saved,
        fighter,
        {
          className: 'Fighter',
          classSource: 'XPHB',
          classLevel: 3,
          hitDie: 10,
          dieResult: 6,
          method: 'average',
        },
        early,
      ),
    )
    const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(grown)))
    expect(calculate(reopened).featCastings).toMatchObject([
      {
        profile: {
          castingAbility: 'cha',
          cantrips: ['Thunderclap|XPHB'],
          alwaysPreparedSpells: ['Gust of Wind|XPHB'],
        },
        spellUses: [
          {
            reference: 'Gust of Wind|XPHB',
            allowsSpellSlots: true,
            note: expect.stringMatching(/once per long rest/),
          },
        ],
      },
    ])
    const sheet = createCharacterSheetViewModel(reopened, gameData.lookups!, lookups)
    const pdf = await PDFDocument.load(await generateTestCharacterSheet(sheet, '2024-official'))
    const printed = pdf
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
    expect(printed).toEqual(expect.arrayContaining(['Thunderclap', 'Gust of Wind']))
    const lowered = applyCharacterCommandResult(
      reopened,
      applyLevelDown(reopened, reopened.provenance, calculate(reopened), fighter),
    )
    expect(calculate(lowered).featCastings[0]?.profile).toMatchObject({
      cantrips: ['Thunderclap|XPHB'],
      alwaysPreparedSpells: [],
    })
    const invalidSource = JSON.parse(
      JSON.stringify(feat.entries).replace('Thunderclap|XPHB', 'Thunderclap|XGE'),
    )
    expect(getCoreFeatSpellRule({ ...feat, entries: invalidSource })).toBeUndefined()
  }, 20000)

  it('retains the published Scribing and Detection grants despite their native data differences', () => {
    const catalog = filterCharacterGameData(gameData, {
      originSystem: '2024',
      allowedSources: ['XPHB', 'EFA'],
    })
    const lookups = buildGameDataLookups(catalog)
    const setup = (name: string) => {
      const feat = catalog.feats.find((row) => row.name === name && row.source === 'EFA')!
      const base = makeCharacterFixture({
        originSystem: '2024',
        allowedSources: ['XPHB', 'EFA'],
        classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 3 }],
      })
      const actor = applyCharacterCommandResult(
        base,
        replaceBonusFeatSelectionsCommand(base, base.provenance, [feat]),
      )
      const target = { name, source: feat.source, selectionKind: 'bonus' as const }
      const saved = applyCharacterCommandResult(
        actor,
        confirmFeatOptionsCommand(
          actor,
          target,
          {},
          { spellcastingAbility: 'wis' },
          {
            effectiveCharacter: actor,
            feats: catalog.feats,
            spells: catalog.spells,
            lookups,
          },
        ),
      )
      return createCharacterCalculationContext(saved, lookups, gameData.lookups).featCastings[0]
    }
    expect(setup('Mark of Scribing')).toMatchObject({
      profile: {
        cantrips: ['Message|XPHB'],
        alwaysPreparedSpells: ['Comprehend Languages|XPHB', 'Magic Mouth|XPHB'],
      },
    })
    expect(setup('Mark of Detection')).toMatchObject({
      profile: {
        alwaysPreparedSpells: [
          'Detect Magic|XPHB',
          'Detect Poison and Disease|XPHB',
          'See Invisibility|XPHB',
        ],
      },
      spellUses: expect.arrayContaining([
        expect.objectContaining({
          reference: 'Detect Poison and Disease|XPHB',
          allowsSpellSlots: true,
        }),
      ]),
    })
  })

  it('unlocks a fixed feat spell at total character level and keeps earlier prepared spells', async () => {
    const allowedSources = ['XPHB', 'EFA']
    const catalog = filterCharacterGameData(gameData, { originSystem: '2024', allowedSources })
    const lookups = buildGameDataLookups(catalog)
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Mark of Hospitality' && source === 'EFA',
    )!
    const fighter = catalog.classes.find(
      ({ name, source }) => name === 'Fighter' && source === 'XPHB',
    )!
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      classProgression: [
        { name: 'Fighter', source: 'XPHB', levels: 1 },
        { name: 'Rogue', source: 'XPHB', levels: 1 },
      ],
    })
    const actor = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [feat]),
    )
    const target = { name: feat.name, source: feat.source, selectionKind: 'bonus' as const }
    const saved = applyCharacterCommandResult(
      actor,
      confirmFeatOptionsCommand(
        actor,
        target,
        {},
        { spellcastingAbility: 'wis' },
        {
          effectiveCharacter: actor,
          feats: catalog.feats,
          spells: catalog.spells,
          lookups,
        },
      ),
    )
    const calculate = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    const atFirst = ['Purify Food and Drink|XPHB', 'Unseen Servant|XPHB']
    const atThird = [...atFirst, 'Calm Emotions|XPHB']
    expect(calculate(saved).featCastings).toMatchObject([
      { profile: { castingAbility: 'wis', alwaysPreparedSpells: atFirst } },
    ])
    const grown = applyCharacterCommandResult(
      saved,
      advanceClassLevel(
        saved,
        fighter,
        {
          className: 'Fighter',
          classSource: 'XPHB',
          classLevel: 2,
          hitDie: 10,
          dieResult: 6,
          method: 'average',
        },
        calculate(saved),
      ),
    )
    const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(grown)))
    expect(calculate(reopened).featCastings).toMatchObject([
      {
        profile: { castingAbility: 'wis', alwaysPreparedSpells: atThird },
        spellUses: atThird.map((reference) => ({
          reference,
          allowsSpellSlots: true,
          note: expect.stringMatching(/once per long rest/),
        })),
      },
    ])
    const sheet = createCharacterSheetViewModel(reopened, gameData.lookups!, lookups)
    const pdf = await PDFDocument.load(await generateTestCharacterSheet(sheet, '2024-official'))
    expect(
      pdf
        .getForm()
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : [])),
    ).toContain('Calm Emotions')
    const levelDown = applyCharacterCommandResult(
      reopened,
      applyLevelDown(reopened, reopened.provenance, calculate(reopened), fighter),
    )
    expect(calculate(levelDown).featCastings[0]?.profile.alwaysPreparedSpells).toEqual(atFirst)
    const altered = JSON.stringify(feat.entries).replace(
      'When you reach character level 3',
      'When you reach character level 4',
    )
    expect(getCoreFeatSpellRule({ ...feat, entries: JSON.parse(altered) })).toBeUndefined()
  }, 20000)

  it('adds a background Dragonmark spell to each earned casting list independently of feat setup', () => {
    const allowedSources = ['XPHB', 'EFA']
    const catalog = filterCharacterGameData(gameData, { originSystem: '2024', allowedSources })
    const lookups = {
      ...buildGameDataLookups(catalog),
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(catalog),
    }
    const background = catalog.backgrounds.find(
      ({ name, source }) => name === 'House Jorasco Heir' && source === 'EFA',
    )!
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      classProgression: [
        { name: 'Paladin', source: 'XPHB', levels: 1 },
        { name: 'Warlock', source: 'XPHB', levels: 2 },
      ],
    })
    const calculate = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    const useBackground = (character: Character, selected: typeof background) =>
      applyCharacterCommandResult(
        character,
        applyBackgroundSelectionCommand(
          character,
          character.provenance,
          selected,
          [],
          lookups.itemLookup,
        ),
      )
    const actor = useBackground(base, background)
    const paladin = toClassProfileId('Paladin', 'XPHB')
    const pactSlot = getManagedClassSpellSlots(actor.classProgression[1]).find(
      (slot) => slot[1] === 'class-known',
    )!
    const healingWord = 'Healing Word|XPHB'
    const learn = (character: Character) =>
      applyCharacterCommandResult(
        character,
        setManagedClassSpellChoiceCommand(
          character,
          character.provenance,
          {
            slot: pactSlot,
            target: { name: 'Healing Word', source: 'XPHB' },
            expected: null,
            expectedEmptyRevision: character.managedClassSpellRevision ?? 0,
            policy: 'default',
          },
          calculate(character).classChoices.spellContext,
        ),
      )
    const prepare = (character: Character, reference: string) =>
      applyCharacterCommandResult(
        character,
        setDailyClassSpellPreparedCommand(
          character,
          character.provenance,
          paladin,
          reference,
          true,
          calculate(character).classChoices.spellContext,
        ),
      )
    expect(() => learn(base)).toThrow(/list/)
    expect(() => prepare(base, healingWord)).toThrow(/list/)
    expect(calculate(actor).featCastings).toEqual([])
    const pactPool = getManagedClassSpellPool(
      actor,
      pactSlot,
      calculate(actor).classChoices.spellContext,
    )
    expect(pactPool.defaultReferences).toContain('healing word|xphb')
    expect(pactPool.defaultReferences).not.toContain('prayer of healing|xphb')
    const saved = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify(prepare(prepare(learn(actor), healingWord), 'Bless|XPHB'))),
    )
    expect(calculate(saved).character.spells.spellProfiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: paladin, preparedSpells: [healingWord, 'Bless|XPHB'] }),
        expect.objectContaining({
          id: toClassProfileId('Warlock', 'XPHB'),
          spellsKnown: [healingWord],
        }),
      ]),
    )
    expect(calculate(saved).featCastings).toEqual([])
    const filtered = calculate({ ...saved, allowedSources: ['XPHB'] })
    expect(filtered.managedClassSpellStatuses[0]?.active).toBe(false)
    expect(
      filtered.character.spells.spellProfiles.find(({ id }) => id === paladin)?.preparedSpells,
    ).toEqual(['Bless|XPHB'])
    const other = catalog.backgrounds.find(
      ({ name, source }) => name === 'Soldier' && source === 'XPHB',
    )!
    const removed = useBackground(saved, other)
    const suspended = calculate(removed)
    expect(suspended.managedClassSpellStatuses).toContainEqual(
      expect.objectContaining({
        choice: expect.objectContaining({ target: { name: 'Healing Word', source: 'XPHB' } }),
        active: false,
      }),
    )
    expect(
      suspended.character.spells.spellProfiles.find(({ id }) => id === paladin)?.preparedSpells,
    ).toEqual(['Bless|XPHB'])
    const restored = calculate(useBackground(removed, background))
    expect(
      restored.character.spells.spellProfiles.find(({ id }) => id === paladin)?.preparedSpells,
    ).toEqual([healingWord, 'Bless|XPHB'])
    expect(
      restored.managedClassSpellStatuses.some(
        ({ active, choice }) => active && choice.target.name === 'Healing Word',
      ),
    ).toBe(true)
  }, 20000)

  it('uses the class gain that grants a Dragonmark when validating prior spellbook picks', () => {
    const allowedSources = ['XPHB', 'EFA']
    const catalog = filterCharacterGameData(gameData, { originSystem: '2024', allowedSources })
    const lookups = {
      ...buildGameDataLookups(catalog),
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(catalog),
    }
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Mark of Healing' && source === 'EFA',
    )!
    const wizard = { name: 'Wizard', source: 'XPHB', levels: 4 }
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      classProgression: [wizard],
    })
    const actor = applyCharacterCommandResult(
      base,
      replaceFeatSelectionsCommand(base, base.provenance, [
        { ...feat, className: wizard.name, classSource: wizard.source, classLevel: 4 },
      ]),
    )
    const context = createCharacterCalculationContext(actor, lookups, gameData.lookups)
    const at = (level: number) =>
      getManagedClassSpellSlots(wizard).find(
        (slot) => slot[1] === 'class-spellbook' && slot[3] === level,
      )!
    const before = getManagedClassSpellPool(actor, at(1), context.classChoices.spellContext)
    const after = getManagedClassSpellPool(actor, at(4), context.classChoices.spellContext)
    expect(before.defaultReferences).not.toContain('healing word|xphb')
    expect(after.defaultReferences).toContain('healing word|xphb')
    expect(after.defaultReferences).toContain('prayer of healing|xphb')
    expect(after.defaultReferences).not.toContain('mass healing word|xphb')

    const unrelatedTable = JSON.parse(
      JSON.stringify(feat.entries).replace(
        "added to that feature's spell list",
        'always prepared for you',
      ),
    )
    const conflictingRank = JSON.parse(JSON.stringify(feat.additionalSpells))
    conflictingRank[0].expanded.s2.push(conflictingRank[0].expanded.s1.pop())
    expect(getFeatSpellListExpansion({ ...feat, entries: unrelatedTable })).toBeUndefined()
    expect(
      getFeatSpellListExpansion({ ...feat, additionalSpells: conflictingRank }),
    ).toBeUndefined()
  })

  it('uses the feat increase for a fixed prepared spell and preserves normal slot concentration', async () => {
    const allowedSources = ['XPHB', 'FRHoF']
    const catalog = filterCharacterGameData(gameData, { originSystem: '2024', allowedSources })
    const lookups = buildGameDataLookups(catalog)
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Enclave Magic' && source === 'FRHoF',
    )!
    const background = catalog.backgrounds.find(
      ({ name, source }) => name === 'Emerald Enclave Caretaker' && source === 'FRHoF',
    )!
    const reference = 'Beast Sense|XPHB'
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      background: '',
      race: '',
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 10,
        wisdom: 11,
        charisma: 15,
      },
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }],
    })
    const withBackground = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, [], lookups.itemLookup),
    )
    const actor = applyCharacterCommandResult(
      withBackground,
      replaceBonusFeatSelectionsCommand(withBackground, withBackground.provenance, [feat]),
    )
    const target = { name: feat.name, source: feat.source, selectionKind: 'bonus' as const }
    const confirm = (state: Character, options: FeatOptionSelections) =>
      confirmFeatOptionsCommand(
        state,
        target,
        getSavedFeatOptions(state, state.provenance, target) ?? {},
        options,
        { effectiveCharacter: state, feats: catalog.feats, spells: catalog.spells, lookups },
      )
    expect(deriveFeatOptionSteps(feat)).toMatchObject([
      { kind: 'abilityScore', from: ['int', 'wis', 'cha'] },
    ])
    expect(() => confirm(actor, { abilityScore: 'con' })).toThrow(/ability choices/)
    expect(() => confirm(actor, { abilityScore: 'cha', spellcastingAbility: 'wis' })).toThrow(
      /ability choices/,
    )
    const saved = characterPersistenceSchema.parse(
      applyCharacterCommandResult(actor, confirm(actor, { abilityScore: 'cha' })),
    )
    expect(saved.specialFeats?.[0]?.options).toEqual({ abilityScore: 'cha' })
    const result = createCharacterCalculationContext(saved, lookups, gameData.lookups)
    expect(result.abilityScores.total.charisma).toBe(16)
    expect(result.featCastings).toMatchObject([
      {
        profile: { preparedSpells: [reference], castingAbility: 'cha' },
        spellUses: [
          {
            reference,
            allowsSpellSlots: true,
            note: expect.stringMatching(
              /once per long rest.*free casting requires no concentration.*using a spell slot/i,
            ),
          },
        ],
      },
    ])
    const spell = catalog.spells.find(
      ({ name, source }) => name === 'Beast Sense' && source === 'XPHB',
    )
    expect(spell?.duration).toEqual(
      expect.arrayContaining([expect.objectContaining({ concentration: true })]),
    )
    const sheet = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
    const pdf = await PDFDocument.load(await generateTestCharacterSheet(sheet, '2024-official'))
    const fields = pdf
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
    expect(fields).toContain('Beast Sense')
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/this free casting requires no concentration/i),
      ]),
    )

    const withoutSpell = {
      ...lookups,
      spellsByKey: Object.fromEntries(
        Object.entries(lookups.spellsByKey).filter(([, entry]) => entry.name !== 'Beast Sense'),
      ),
    }
    const suspended = createCharacterCalculationContext(saved, withoutSpell, gameData.lookups)
    expect(suspended.featCastings).toEqual([])
    expect(suspended.abilityScores.total.charisma).toBe(16)
    const changed = applyCharacterCommandResult(saved, confirm(saved, { abilityScore: 'wis' }))
    const updated = createCharacterCalculationContext(changed, lookups, gameData.lookups)
    expect(updated.abilityScores.total.charisma).toBe(15)
    expect(updated.abilityScores.total.wisdom).toBe(12)
    expect(updated.featCastings[0]?.profile.castingAbility).toBe('wis')
  }, 20000)

  it.each([
    { edition: '2014' as const, core: 'PHB' },
    { edition: '2024' as const, core: 'XPHB' },
  ])('$edition derives Divinely Favored spell picks from alignment and preserves independent grants during repair', async ({
    edition,
    core,
  }) => {
    const allowedSources = [core, 'DSotDQ']
    const catalog = filterCharacterGameData(gameData, { originSystem: edition, allowedSources })
    const lookups = buildGameDataLookups(catalog)
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Divinely Favored' && source === 'DSotDQ',
    )!
    const base = makeCharacterFixture({
      originSystem: edition,
      allowedSources,
      background: '',
      race: '',
      classProgression: [{ name: 'Fighter', source: core, levels: 4 }],
      details: { alignment: 'lawful-good' },
    })
    const acquired = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [feat]),
    )
    const target = { name: feat.name, source: feat.source, selectionKind: 'bonus' as const }
    const uid = (name: string) => `${name}|${core}`
    const augury = uid('Augury')
    const cantrip = uid('Guidance')
    const good = uid('Bless')
    const evil = uid('Armor of Agathys')
    const calculate = (actor: Character, current = lookups) =>
      createCharacterCalculationContext(actor, current, gameData.lookups)
    const confirm = (actor: Character, selections: FeatOptionSelections) =>
      confirmFeatOptionsCommand(
        actor,
        target,
        getSavedFeatOptions(actor, actor.provenance, target) ?? {},
        selections,
        { effectiveCharacter: actor, feats: catalog.feats, spells: catalog.spells, lookups },
      )
    const goodOptions = { spellcastingAbility: 'wis' as const, spells: [cantrip, good] }
    expect(getCoreFeatSpellRule(feat)).toMatchObject({
      kind: 'alignment-list',
      fixedReference: augury.toLowerCase(),
      lists: expect.arrayContaining([
        expect.objectContaining({ label: 'Good', name: 'Cleric' }),
        expect.objectContaining({ label: 'Evil', name: 'Warlock' }),
        expect.objectContaining({ label: 'Neutral', name: 'Druid' }),
      ]),
    })
    expect(() =>
      confirm(acquired, { spellcastingAbility: 'wis', spells: [cantrip, evil] }),
    ).toThrow(/ability choices/)
    expect(() => confirm(acquired, { ...goodOptions, spells: [cantrip, good, augury] })).toThrow(
      /ability choices/,
    )
    expect(() => confirm(acquired, { ...goodOptions, spellcastingAbility: 'str' })).toThrow(
      /ability choices/,
    )
    expect(() => confirm({ ...acquired, details: {} }, goodOptions)).toThrow(/ability choices/)
    expect(hasReachableFeatSetup(acquired, acquired, target, feat, catalog, lookups)).toBe(true)
    const missingClericSpells = {
      ...catalog,
      spells: catalog.spells.filter(({ name, source }) =>
        [cantrip, evil, augury].includes(`${name}|${source}`),
      ),
    }
    expect(
      hasReachableFeatSetup(acquired, acquired, target, feat, missingClericSpells, lookups),
    ).toBe(false)
    expect(() => confirm(acquired, { ...goodOptions, spellcastingClass: 'Evil' })).toThrow(
      /ability choices/,
    )
    const actorWithBless = applyCharacterCommandResult(
      acquired,
      setProfileSpells(
        acquired,
        acquired.provenance,
        SPECIAL_SPELL_PROFILE_ID,
        [],
        [good],
        lookups.spellsByKey,
      ),
    )
    const saved = characterPersistenceSchema.parse(
      applyCharacterCommandResult(actorWithBless, confirm(actorWithBless, goodOptions)),
    )
    expect(saved.specialFeats?.[0]?.options).toEqual(goodOptions)
    expect(saved.provenance.spells.augury).toBeUndefined()
    expect(calculate(saved).featCastings).toMatchObject([
      {
        profile: { castingAbility: 'wis', cantrips: [cantrip], spellsKnown: [good, augury] },
        spellUses: [good, augury].map((reference) => ({
          reference,
          allowsSpellSlots: true,
          note: expect.stringMatching(/once per long rest.*using a spell slot/i),
        })),
      },
    ])
    const sheet = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
    const pdf = await PDFDocument.load(
      await generateTestCharacterSheet(sheet, `${edition}-official`),
    )
    expect(
      pdf
        .getForm()
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : [])),
    ).toEqual(expect.arrayContaining(['Augury', 'Guidance', 'Bless']))

    const withoutAugury = {
      ...lookups,
      spellsByKey: Object.fromEntries(
        Object.entries(lookups.spellsByKey).filter(([, spell]) => spell.name !== 'Augury'),
      ),
    }
    expect(calculate(saved, withoutAugury).featCastings[0]?.profile).toMatchObject({
      cantrips: [cantrip],
      spellsKnown: [good],
    })
    expect(
      getFeatSetupStatus(saved, saved, target, catalog.feats, undefined, withoutAugury),
    ).toMatchObject({ complete: true, applied: true })
    const unaligned = { ...saved, details: {} }
    expect(calculate(unaligned).featCastings[0]?.profile).toMatchObject({
      cantrips: [cantrip],
      spellsKnown: [augury],
    })

    const changed = { ...saved, details: { alignment: 'neutral-evil' } }
    const status = getFeatSetupStatus(changed, changed, target, catalog.feats, undefined, lookups)
    expect(status).toMatchObject({ complete: false, applied: true })
    const pending = calculate(changed)
    expect(pending.featCastings[0]?.profile).toMatchObject({
      castingAbility: 'wis',
      cantrips: [cantrip],
      spellsKnown: [augury],
    })
    const repaired = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        changed,
        confirm(changed, { spellcastingAbility: 'wis', spells: [cantrip, evil] }),
      ),
    )
    expect(calculate(repaired).featCastings[0]?.profile.spellsKnown).toEqual([evil, augury])
    const cleared = applyCharacterCommandResult(repaired, confirm(repaired, {}))
    expect(calculate(cleared).featCastings).toEqual([])
    expect(
      calculate(cleared).character.spells.spellProfiles.find(
        ({ id }) => id === SPECIAL_SPELL_PROFILE_ID,
      )?.spellsKnown,
    ).toEqual([good])

    const disabled = buildGameDataLookups(
      filterCharacterGameData(gameData, { originSystem: edition, allowedSources: [core] }),
    )
    expect(calculate(saved, disabled).featCastings).toEqual([])
    const stale = applyCharacterCommandResult(
      acquired,
      commitFeatOptionsCommand(
        acquired,
        acquired.provenance,
        target,
        {
          spellcastingClass: 'Evil',
          spells: [cantrip, evil],
        },
        catalog.spells,
      ),
    )
    const suspended = calculate(stale, disabled)
    expect(suspended.featCastings).toEqual([])
    expect(
      suspended.character.spells.spellProfiles.flatMap(({ spellsKnown }) => spellsKnown),
    ).not.toContain(evil)
    for (const formerOwner of [saved, stale]) {
      const withoutSource = createCharacterCalculationContext(formerOwner, disabled, disabled)
      expect(withoutSource.featCastings).toEqual([])
      expect(
        withoutSource.character.spells.spellProfiles.flatMap(({ cantrips }) => cantrips),
      ).not.toContain(cantrip)
    }
    if (edition === '2024') {
      const rawFeat = gameData.feats.find(
        ({ name, source }) => name === feat.name && source === feat.source,
      )!
      const original = JSON.stringify(rawFeat.entries)
      const mismatched = {
        ...rawFeat,
        entries: JSON.parse(original.replace('class=warlock}', 'class=wizard}')),
      }
      expect(mismatched.entries).not.toEqual(rawFeat.entries)
      expect(getCoreFeatSpellRule(mismatched)).toBeUndefined()
    }
  }, 20000)

  it.each([
    {
      edition: '2014' as const,
      core: 'PHB',
      source: 'TCE',
      name: 'Fey Touched',
      shadow: 'Shadow Touched',
    },
    {
      edition: '2024' as const,
      core: 'XPHB',
      source: 'XPHB',
      name: 'Fey-Touched',
      shadow: 'Shadow-Touched',
    },
  ])('$edition $name uses the selected increase for both school-restricted and fixed spells', async ({
    edition,
    core,
    source,
    name,
    shadow,
  }) => {
    const allowedSources = [...new Set([core, source])]
    const catalog = filterCharacterGameData(gameData, { originSystem: edition, allowedSources })
    const lookups = buildGameDataLookups(catalog)
    const feat = catalog.feats.find((row) => row.name === name && row.source === source)!
    const neighbor = catalog.feats.find((row) => row.name === shadow && row.source === source)!
    const prepared = edition === '2024'
    const uid = (spell: string) => `${spell}|${core}`
    const selected = uid('Hex')
    const fixed = uid('Misty Step')
    const configured = { abilityScore: 'cha', spells: [selected] }
    const base = makeCharacterFixture({
      originSystem: edition,
      allowedSources,
      background: '',
      race: '',
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 10,
        wisdom: 10,
        charisma: 15,
      },
      classProgression: [{ name: 'Fighter', source: core, levels: 4 }],
    })
    const independent = applyCharacterCommandResult(
      base,
      setProfileSpells(
        base,
        base.provenance,
        SPECIAL_SPELL_PROFILE_ID,
        [],
        [selected],
        lookups.spellsByKey,
      ),
    )
    const actor = applyCharacterCommandResult(
      independent,
      replaceBonusFeatSelectionsCommand(independent, independent.provenance, [feat]),
    )
    const target = { name, source, selectionKind: 'bonus' as const }
    const context = (character: Character, current = lookups) =>
      createCharacterCalculationContext(character, current, gameData.lookups)
    const confirm = (character: Character, selections: FeatOptionSelections) =>
      confirmFeatOptionsCommand(
        character,
        target,
        getSavedFeatOptions(character, character.provenance, target) ?? {},
        selections,
        { effectiveCharacter: character, feats: catalog.feats, spells: catalog.spells, lookups },
      )

    expect(deriveFeatOptionSteps(feat)).toMatchObject([
      { kind: 'spells', chooseFilter: 'level=1|school=E;D', requireUniquePrinting: true },
      { kind: 'abilityScore', from: ['int', 'wis', 'cha'] },
    ])
    expect(getCoreFeatSpellRule(neighbor)).toMatchObject({
      kind: 'increased-ability',
      fixedReference: uid('Invisibility').toLowerCase(),
      prepared,
      spellChoice: { filter: { schools: ['I', 'N'] } },
    })
    expect(() => confirm(actor, { ...configured, spells: [uid('Burning Hands')] })).toThrow(
      /ability choices/,
    )
    expect(() => confirm(actor, { ...configured, spellcastingAbility: 'wis' })).toThrow(
      /ability choices/,
    )
    expect(() => confirm(actor, { ...configured, abilityScore: 'con' })).toThrow(/ability choices/)

    const saved = characterPersistenceSchema.parse(
      applyCharacterCommandResult(actor, confirm(actor, configured)),
    )
    const calculated = context(saved)
    expect(saved.specialFeats?.[0]?.options).toEqual(configured)
    expect(calculated.abilityScores.total.charisma).toBe(16)
    expect(calculated.featCastings).toMatchObject([
      {
        profile: {
          castingAbility: 'cha',
          spellsKnown: prepared ? [] : [fixed, selected],
          preparedSpells: prepared ? [fixed, selected] : [],
        },
        detail: { spellcastingAbility: 'charisma', spellSaveDC: 13 },
        spellUses: [fixed, selected].map((reference) => ({
          reference,
          allowsSpellSlots: true,
          note: expect.stringMatching(/once per long rest.*using a spell slot/i),
        })),
      },
    ])
    const characterSheet = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
    expect(characterSheet.spellRows.find(({ name }) => name === 'Misty Step')).toMatchObject({
      prepared,
      allowsSpellSlots: true,
    })
    const pdf = await PDFDocument.load(
      await generateTestCharacterSheet(characterSheet, `${edition}-official`),
    )
    expect(
      pdf
        .getForm()
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : [])),
    ).toEqual(expect.arrayContaining(['Misty Step', 'Hex']))

    const withoutFixed = {
      ...lookups,
      spellsByKey: Object.fromEntries(
        Object.entries(lookups.spellsByKey).filter(([, spell]) => spell.name !== 'Misty Step'),
      ),
    }
    expect(
      context(saved, withoutFixed).featCastings[0]?.spellUses.map(({ reference }) => reference),
    ).toEqual([selected])
    const cleared = characterPersistenceSchema.parse(
      applyCharacterCommandResult(saved, confirm(saved, {})),
    )
    expect(context(cleared).abilityScores.total.charisma).toBe(15)
    expect(context(cleared).featCastings).toEqual([])
    expect(
      context(cleared).character.spells.spellProfiles.find(
        ({ id }) => id === SPECIAL_SPELL_PROFILE_ID,
      )?.spellsKnown,
    ).toEqual([selected])
  }, 20000)

  it('keeps an unrelated generic feat spell when its exact feat printing is offline', () => {
    const catalog = filterCharacterGameData(gameData, {
      originSystem: '2024',
      allowedSources: ['XPHB', 'ABH'],
    })
    const lookups = buildGameDataLookups(catalog)
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Light Bringer' && source === 'ABH',
    )!
    const actor = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['XPHB', 'ABH'],
      background: '',
      race: '',
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }],
    })
    const acquired = applyCharacterCommandResult(
      actor,
      replaceBonusFeatSelectionsCommand(actor, actor.provenance, [feat]),
    )
    const target = { name: feat.name, source: feat.source, selectionKind: 'bonus' as const }
    const saved = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        acquired,
        confirmFeatOptionsCommand(
          acquired,
          target,
          {},
          { abilityScore: 'int', spellcastingClass: 'Cleric Cantrip', spells: ['Guidance|XPHB'] },
          { effectiveCharacter: acquired, feats: catalog.feats, spells: catalog.spells, lookups },
        ),
      ),
    )
    const withoutFeat = buildGameDataLookups({
      ...catalog,
      feats: catalog.feats.filter((row) => row !== feat),
    })
    for (const data of [lookups, withoutFeat]) {
      const calculation = createCharacterCalculationContext(saved, data, data)
      expect(
        calculation.character.spells.spellProfiles.find(({ id }) => id === SPECIAL_SPELL_PROFILE_ID)
          ?.cantrips,
      ).toContain('Guidance|XPHB')
    }
  })

  it('applies Arcana casting ability choices through fixed, selected, and prepared feat grants', () => {
    const allowedSources = ['XPHB', 'AU']
    const catalog = filterCharacterGameData(gameData, { allowedSources, originSystem: '2024' })
    const catalogs = buildClassChoiceFeatureCatalogs(catalog)
    const lookups = { ...buildGameDataLookups(catalog), classChoiceFeatureCatalogs: catalogs }
    const calculate = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    const base = makeCharacterFixture({
      originSystem: '2024',
      race: '',
      background: '',
      allowedSources,
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 16,
        wisdom: 12,
        charisma: 14,
      },
    })
    const background = (character: Character, name: string) =>
      applyCharacterCommandResult(
        character,
        applyBackgroundSelectionCommand(
          character,
          character.provenance,
          catalog.backgrounds.find((entry) => entry.name === name && entry.source === 'AU')!,
          ['b'],
          lookups.itemLookup!,
        ),
      )
    const fixed = (name: string) => ({ name, source: 'AU', fixedGrant: true as const })
    const confirm = (
      character: Character,
      target: Parameters<typeof confirmFeatOptionsCommand>[1],
      options: FeatOptionSelections,
      expected = {},
    ) =>
      characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          character,
          confirmFeatOptionsCommand(character, target, expected, options, {
            effectiveCharacter: calculate(character).character,
            feats: catalog.feats,
            spells: catalog.spells,
            catalogs,
            lookups,
          }),
        ),
      )

    let character = background(base, 'Crucible Storm Chaser')
    const overload = fixed('Arcane Overload')
    expect(calculate(character).featCastings).toEqual([])
    expect(() => confirm(character, overload, { spellcastingAbility: 'str' })).toThrow(
      /casting ability/,
    )
    character = confirm(character, overload, { spellcastingAbility: 'cha' })
    expect(calculate(character).featCastings).toMatchObject([
      {
        profile: { cantrips: ['Fire Bolt|XPHB'] },
        detail: { spellcastingAbility: 'charisma', spellAttackBonus: 4, spellSaveDC: 12 },
      },
    ])

    const withoutFireBolt = {
      ...catalog,
      spells: catalog.spells.filter(
        ({ name, source }) => name !== 'Fire Bolt' || source !== 'XPHB',
      ),
    }
    const incomplete = getFeatSetupStatus(character, character, overload, catalog.feats, catalogs, {
      ...buildGameDataLookups(withoutFireBolt),
      classChoiceFeatureCatalogs: catalogs,
    })
    expect(incomplete).toMatchObject({ sourceAvailable: false, applied: false, saved: true })
    const overloadRules = catalog.feats.find(
      ({ name, source }) => name === overload.name && source === overload.source,
    )!
    expect(
      hasReachableFeatSetup(character, character, overload, overloadRules, withoutFireBolt),
    ).toBe(false)

    const fighter = catalog.classes.find(
      (entry) => entry.name === 'Fighter' && entry.source === 'XPHB',
    )!
    const style = getCharacterClassChoices(
      fighter,
      undefined,
      createOptionalClassFeatureActivity(character, catalogs),
      catalogs,
    ).find((choice) => choice.label === 'Fighting Style')!
    const warrior = { name: 'Arcane Warrior', source: 'AU', classFeatChoiceId: style.id }
    character = applyCharacterCommandResult(
      character,
      applyClassChoiceSelectionWithGrantsCommand(
        character,
        character.provenance,
        style,
        [{ name: warrior.name, source: warrior.source, entityType: 'feat' }],
        { classes: catalog.classes, feats: catalog.feats, catalogs },
      ),
    )
    expect(character.classFeatChoices).toContainEqual(expect.objectContaining({ id: style.id }))
    const warriorRules = catalog.feats.find(
      ({ name, source }) => name === warrior.name && source === warrior.source,
    )!
    expect(
      hasReachableFeatSetup(character, character, warrior, warriorRules, catalog, lookups),
    ).toBe(true)
    const wizardCantrips = ['Fire Bolt|XPHB', 'Chill Touch|XPHB']
    expect(() => confirm(character, warrior, { spells: wizardCantrips })).toThrow(/casting ability/)
    expect(() =>
      confirm(character, warrior, {
        spellcastingAbility: 'int',
        spells: ['Fire Bolt|XPHB', 'Fire Bolt|XPHB'],
      }),
    ).toThrow(/casting ability/)
    character = confirm(character, warrior, { spellcastingAbility: 'int', spells: wizardCantrips })
    expect(
      getFeatSetupStatus(character, character, warrior, catalog.feats, catalogs, lookups).complete,
    ).toBe(true)
    expect(
      hasReachableFeatSetup(character, character, warrior, warriorRules, catalog, lookups),
    ).toBe(false)
    expect(calculate(character).featCastings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          profile: expect.objectContaining({ label: 'Arcane Overload', castingAbility: 'cha' }),
        }),
        expect.objectContaining({
          profile: expect.objectContaining({
            label: 'Arcane Warrior',
            castingAbility: 'int',
            cantrips: wizardCantrips,
          }),
        }),
      ]),
    )

    const replaced = background(character, 'Familiar Trainer')
    expect(calculate(replaced).featCastings).toMatchObject([
      {
        profile: { label: 'Arcane Warrior', cantrips: wizardCantrips },
      },
    ])
    expect(calculate(replaced).featCastings).toHaveLength(1)

    const replacementRequest = {
      ownerKey: `class:${style.id}`,
      from: 'Fire Bolt|XPHB',
      to: 'Mage Hand|XPHB',
    }
    const fighterGain = {
      className: 'Fighter',
      classSource: 'XPHB',
      classLevel: 2,
      hitDie: 10,
      dieResult: 6,
      method: 'average' as const,
    }
    const warriorCasting = (actor: Character, catalogLookups = lookups) =>
      createCharacterCalculationContext(actor, catalogLookups, gameData.lookups).featCastings.find(
        ({ profile }) => profile.label === warrior.name,
      )?.profile
    expect(() =>
      advanceClassLevel(character, fighter, fighterGain, calculate(character), undefined, {
        ...replacementRequest,
        to: 'Guidance|XPHB',
      }),
    ).toThrow(/different Wizard cantrip/)
    const oneSwap = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        character,
        advanceClassLevel(
          character,
          fighter,
          fighterGain,
          calculate(character),
          undefined,
          replacementRequest,
        ),
      ),
    )
    expect(warriorCasting(oneSwap)).toMatchObject({
      cantrips: ['Mage Hand|XPHB', 'Chill Touch|XPHB'],
      castingAbility: 'int',
    })
    const priorWarriorOptions =
      oneSwap.classFeatChoices?.find(({ id }) => id === style.id)?.feats[0]?.options ?? {}
    const correctedBase = confirm(
      oneSwap,
      warrior,
      {
        spellcastingAbility: 'int',
        spells: ['Chill Touch|XPHB', 'Ray of Frost|XPHB'],
      },
      priorWarriorOptions,
    )
    expect(warriorCasting(correctedBase)?.cantrips).toEqual([
      'Chill Touch|XPHB',
      'Ray of Frost|XPHB',
    ])
    expect(
      calculate(oneSwap).featCastings.find(({ profile }) => profile.label === overload.name)
        ?.profile.cantrips,
    ).toEqual(['Fire Bolt|XPHB'])
    const wizard = catalog.classes.find(
      ({ name, source }) => name === 'Wizard' && source === 'XPHB',
    )!
    const twice = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        oneSwap,
        advanceClassLevel(
          oneSwap,
          wizard,
          {
            className: wizard.name,
            classSource: wizard.source,
            classLevel: 1,
            hitDie: 6,
            dieResult: 4,
            method: 'average',
          },
          calculate(oneSwap),
          undefined,
          {
            ...replacementRequest,
            from: 'Chill Touch|XPHB',
            to: 'Fire Bolt|XPHB',
          },
        ),
      ),
    )
    expect(warriorCasting(twice)?.cantrips).toEqual(['Mage Hand|XPHB', 'Fire Bolt|XPHB'])
    const withoutMageHand = {
      ...lookups,
      spellsByKey: buildGameDataLookups({
        ...catalog,
        spells: catalog.spells.filter(
          ({ name, source }) => name !== 'Mage Hand' || source !== 'XPHB',
        ),
      }).spellsByKey,
    }
    expect(warriorCasting(twice, withoutMageHand)?.cantrips).toEqual([
      'Fire Bolt|XPHB',
      'Chill Touch|XPHB',
    ])
    expect(getArcaneWarriorReplacementOptions(twice, withoutMageHand)).toEqual([])
    const undone = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        twice,
        applyLevelDown(twice, twice.provenance, calculate(twice), wizard),
      ),
    )
    expect(warriorCasting(undone)?.cantrips).toEqual(['Mage Hand|XPHB', 'Chill Touch|XPHB'])
    const regained = applyCharacterCommandResult(
      undone,
      advanceClassLevel(
        undone,
        wizard,
        {
          className: wizard.name,
          classSource: wizard.source,
          classLevel: 1,
          hitDie: 6,
          dieResult: 4,
          method: 'average',
        },
        calculate(undone),
      ),
    )
    expect(warriorCasting(regained)?.cantrips).toEqual(['Mage Hand|XPHB', 'Chill Touch|XPHB'])

    const undertaker = fixed('Arcane Undertaker')
    let recruit = background(base, 'Covenant of the Grave Recruit')
    expect(() =>
      confirm(recruit, undertaker, {
        spellcastingAbility: 'wis',
        spells: ['Fire Bolt|XPHB'],
      }),
    ).toThrow(/casting ability/)
    recruit = confirm(recruit, undertaker, {
      spellcastingAbility: 'wis',
      spells: ['Toll the Dead|XPHB'],
    })
    expect(calculate(recruit).featCastings).toMatchObject([
      {
        profile: { cantrips: ['Toll the Dead|XPHB'] },
        detail: { spellcastingAbility: 'wisdom', spellSaveDC: 11 },
      },
    ])

    const friend = fixed('Familiar Friend')
    let trainer = background(base, 'Familiar Trainer')
    trainer = confirm(trainer, friend, { spellcastingAbility: 'int' })
    expect(calculate(trainer).featCastings).toMatchObject([
      {
        profile: {
          alwaysPreparedSpells: ['Find Familiar|XPHB'],
          preparedSpells: ['Find Familiar|XPHB'],
        },
        spellUses: [
          {
            reference: 'Find Familiar|XPHB',
            allowsSpellSlots: true,
            note: expect.stringContaining('without a spell slot or material components'),
          },
        ],
      },
    ])
    const sheet = createCharacterSheetViewModel(trainer, gameData.lookups!, lookups)
    expect(sheet.spellcastingSources).toContainEqual(
      expect.objectContaining({
        sourceName: 'Familiar Friend',
        spellcastingAbility: 'intelligence',
      }),
    )
    expect(sheet.spellRows).toContainEqual(
      expect.objectContaining({ name: 'Find Familiar', ritual: true, material: true }),
    )
    expect(sheet.actions).toContainEqual(
      expect.objectContaining({
        name: 'Find Familiar',
        active: true,
        description: expect.stringContaining('using spell slots'),
      }),
    )
    const primary = filterCharacterGameData(gameData, {
      allowedSources: ['XPHB'],
      originSystem: '2024',
    })
    expect(
      createCharacterCalculationContext(trainer, buildGameDataLookups(primary), gameData.lookups)
        .featCastings,
    ).toEqual([])

    const warlike = {
      name: 'Warlike Familiar',
      source: 'AU',
      className: 'Fighter',
      classSource: 'XPHB',
      classLevel: 4,
    }
    const fourthLevel = {
      ...trainer,
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }],
    }
    const selectedFamiliar = applyCharacterCommandResult(
      fourthLevel,
      replaceFeatSelectionsCommand(fourthLevel, fourthLevel.provenance, [warlike]),
    )
    const configuredFamiliar = confirm(
      selectedFamiliar,
      { ...warlike, selectionKind: 'ordinary' },
      { abilityScore: 'str' },
    )
    const warlikeCasting = (actor: Character) =>
      calculate(actor).featCastings.find(({ profile }) => profile.label === warlike.name)
    expect(configuredFamiliar.feats[0].options).toEqual({ abilityScore: 'str' })
    expect(calculate(configuredFamiliar).abilityScores.total.strength).toBe(11)
    expect(warlikeCasting(configuredFamiliar)).toMatchObject({
      profile: { castingAbility: 'int', alwaysPreparedSpells: ['Battle Familiar|AU'] },
      spellUses: [
        {
          reference: 'Battle Familiar|AU',
          allowsSpellSlots: true,
          note: expect.stringContaining('once per long rest without a spell slot'),
        },
      ],
    })
    const battleRow = createCharacterSheetViewModel(
      configuredFamiliar,
      gameData.lookups!,
      lookups,
    ).spellRows.find(({ name }) => name === 'Battle Familiar')
    expect(battleRow?.material).toBe(true)
    const changedFriend = confirm(
      configuredFamiliar,
      friend,
      { spellcastingAbility: 'cha' },
      { spellcastingAbility: 'int' },
    )
    expect(warlikeCasting(changedFriend)?.profile.castingAbility).toBe('cha')
    const lostFriend = background(changedFriend, 'Crucible Storm Chaser')
    expect(warlikeCasting(lostFriend)).toBeUndefined()
    expect(calculate(lostFriend).abilityScores.total.strength).toBe(11)
    const restoredFriend = confirm(background(lostFriend, 'Familiar Trainer'), friend, {
      spellcastingAbility: 'wis',
    })
    expect(warlikeCasting(restoredFriend)?.profile.castingAbility).toBe('wis')
    const manualWarrior = confirm(
      applyCharacterCommandResult(
        base,
        replaceBonusFeatSelectionsCommand(base, base.provenance, [warrior]),
      ),
      { name: warrior.name, source: warrior.source, selectionKind: 'bonus' },
      { spellcastingAbility: 'wis', spells: wizardCantrips },
    )
    expect(warriorCasting(manualWarrior)?.cantrips).toEqual(wizardCantrips)
  })

  it.each([
    ['2014', 'PHB'],
    ['2024', 'XPHB'],
  ] as const)('%s qualifies feat tool pools, linked saves and edition-specific proficiency rules', (originSystem, core) => {
    const allowedSources = [core, 'XGE', 'TCE']
    const catalog = filterCharacterGameData(gameData, { allowedSources, originSystem })
    const catalogs = buildClassChoiceFeatureCatalogs(catalog)
    const lookups = { ...buildGameDataLookups(catalog), classChoiceFeatureCatalogs: catalogs }
    const base = makeCharacterFixture({
      originSystem,
      allowedSources,
      race: '',
      background: '',
      classProgression: [{ name: 'Fighter', source: core, levels: 4 }],
      proficiencies: {
        armor: [],
        weapons: ['Dagger'],
        tools: [],
        skills: [],
        expertise: [],
        languages: [],
        savingThrows: ['constitution'],
      },
    })
    const calculate = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups).character
    const target = (name: string, source: string = core) => ({
      name,
      source,
      selectionKind: 'bonus' as const,
    })
    const select = (owner: ReturnType<typeof target>) =>
      applyCharacterCommandResult(
        base,
        replaceBonusFeatSelectionsCommand(base, base.provenance, [owner]),
      )
    const configure = (
      character: Character,
      owner: FeatOptionTarget,
      selections: FeatOptionSelections,
      expected: FeatOptionSelections = {},
    ) =>
      characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          character,
          confirmFeatOptionsCommand(character, owner, expected, selections, {
            effectiveCharacter: calculate(character),
            feats: catalog.feats,
            spells: catalog.spells,
            catalogs,
            lookups,
          }),
        ),
      )
    const resilient = target('Resilient')
    const resilientActor = select(resilient)
    if (originSystem === '2024')
      expect(() => configure(resilientActor, resilient, { abilityScore: 'con' })).toThrow(
        /proficiency/,
      )
    const ability = originSystem === '2024' ? 'wis' : 'con'
    const save = originSystem === '2024' ? 'wisdom' : 'constitution'
    const linked = configure(resilientActor, resilient, { abilityScore: ability })
    expect(linked.proficiencies.savingThrows.filter((name) => name === save)).toHaveLength(1)
    expect(linked.provenance.proficiencies.savingThrows[save]).toContainEqual(
      expect.objectContaining({ sourceType: 'feat', sourceName: 'Resilient', sourceRef: core }),
    )
    expect(
      getFeatSetupStatus(linked, calculate(linked), resilient, catalog.feats, catalogs, lookups)
        .complete,
    ).toBe(true)
    const reverted = configure(linked, resilient, {}, { abilityScore: ability })
    expect(reverted.proficiencies.savingThrows).toContain('constitution')
    expect(
      reverted.provenance.proficiencies.savingThrows[save]?.some(
        ({ sourceType }) => sourceType === 'feat',
      ) ?? false,
    ).toBe(false)
    const oldAsiOnly = characterPersistenceSchema.parse({
      ...linked,
      proficiencies: { ...linked.proficiencies, savingThrows: base.proficiencies.savingThrows },
      provenance: {
        ...linked.provenance,
        proficiencies: {
          ...linked.provenance.proficiencies,
          savingThrows: base.provenance.proficiencies.savingThrows,
        },
      },
    })
    expect(
      getFeatSetupStatus(
        oldAsiOnly,
        calculate(oldAsiOnly),
        resilient,
        catalog.feats,
        catalogs,
        lookups,
      ).complete,
    ).toBe(false)
    const repair = confirmFeatOptionsCommand(
      oldAsiOnly,
      resilient,
      { abilityScore: ability },
      { abilityScore: ability },
      {
        effectiveCharacter: calculate(oldAsiOnly),
        feats: catalog.feats,
        spells: catalog.spells,
        catalogs,
        lookups,
      },
    )
    expect(repair.featSetupChange).toMatchObject({
      before: { abilityScore: save },
      after: { abilityScore: save, savingThrow: save },
    })
    expect(repair.featSetupChange?.before.savingThrow).toBeUndefined()

    if (originSystem === '2014') {
      const master = target('Weapon Master')
      const actor = select(master)
      const valid = ['Dagger|PHB', 'Club|PHB', 'Longsword|PHB', 'Shortsword|PHB']
      const masterRules = catalog.feats.find(
        ({ name, source }) => name === master.name && source === master.source,
      )!
      expect(
        getFeatProficiencyPickerPools(masterRules, actor, master, undefined, lookups).weapons,
      ).not.toContain('Staff|PHB')
      expect(() =>
        configure(actor, master, {
          abilityScore: 'str',
          weapons: [...valid.slice(0, 3), 'Staff|PHB'],
        }),
      ).toThrow(/proficiency/)
      expect(() => configure(actor, master, { weapons: valid })).toThrow(/proficiency/)
      expect(() => configure(actor, master, { abilityScore: 'wis', weapons: valid })).toThrow(
        /proficiency/,
      )
      const trained = configure(actor, master, { abilityScore: 'str', weapons: valid })
      expect(trained.proficiencies.weapons).toEqual(
        expect.arrayContaining(['Dagger', 'Club', 'Longsword', 'Shortsword']),
      )
      expect(
        configure(trained, master, {}, { weapons: valid, abilityScore: 'str' }).proficiencies
          .weapons,
      ).toEqual(['Dagger'])
      const legacy = characterPersistenceSchema.parse({
        ...trained,
        specialFeats: trained.specialFeats?.map((feat) => ({
          ...feat,
          options: { abilityScore: 'str' },
        })),
        proficiencies: { ...trained.proficiencies, weapons: base.proficiencies.weapons },
        provenance: {
          ...trained.provenance,
          proficiencies: {
            ...trained.provenance.proficiencies,
            weapons: base.provenance.proficiencies.weapons,
          },
        },
      })
      expect(
        getFeatSetupStatus(legacy, calculate(legacy), master, catalog.feats, catalogs, lookups),
      ).toMatchObject({ saved: true, sourceAvailable: true, complete: false })

      const human = catalog.races.find(({ name, source }) => name === 'Human' && source === 'PHB')!
      const variant = human.subraces?.find(
        ({ name, source }) => name === 'Variant' && source === 'PHB',
      )
      expect(variant).toBeDefined()
      const humanDraft = applyCharacterCommandResult(
        base,
        applyRaceSelectionCommand(base, base.provenance, human, variant, 0, () => []),
      )
      const raceSlot = humanDraft.provenance.choices.find(({ domain }) => domain === 'feats')!
      const raceOwner = {
        name: master.name,
        source: master.source,
        provenanceChoiceId: raceSlot.id,
      }
      const originSelection = applyCharacterCommandResult(
        humanDraft,
        resolveFeatChoiceCommand(humanDraft, humanDraft.provenance, raceSlot.id, raceOwner),
      )
      const originMaster = configure(originSelection, raceOwner, {
        abilityScore: 'dex',
        weapons: valid,
      })
      const originTag = getFeatOptionSourceTag(raceOwner)
      expect(originMaster.proficiencies.weapons).toEqual(
        expect.arrayContaining(['Dagger', 'Club', 'Longsword', 'Shortsword']),
      )
      expect(
        characterPersistenceSchema.safeParse({
          ...originMaster,
          proficiencies: { ...originMaster.proficiencies, weapons: base.proficiencies.weapons },
          provenance: {
            ...originMaster.provenance,
            proficiencies: {
              ...originMaster.provenance.proficiencies,
              weapons: base.provenance.proficiencies.weapons,
            },
          },
        }).success,
      ).toBe(false)
      expect(
        characterPersistenceSchema.safeParse({
          ...originMaster,
          proficiencies: {
            ...originMaster.proficiencies,
            weapons: [...originMaster.proficiencies.weapons, 'Greataxe'],
          },
          provenance: {
            ...originMaster.provenance,
            proficiencies: {
              ...originMaster.provenance.proficiencies,
              weapons: {
                ...originMaster.provenance.proficiencies.weapons,
                greataxe: [{ ...originTag, grantType: 'fixed' }],
              },
            },
          },
        }).success,
      ).toBe(false)
      expect(
        characterPersistenceSchema.safeParse({
          ...originMaster,
          provenance: {
            ...originMaster.provenance,
            abilityBonuses: [
              ...originMaster.provenance.abilityBonuses,
              { ability: 'wisdom', value: 1, sourceTag: originTag },
            ],
          },
        }).success,
      ).toBe(false)

      const initiate = target('Artificer Initiate', 'TCE')
      const actorWithFeat = select(initiate)
      const options = {
        spells: ['Mage Hand|PHB', 'Cure Wounds|PHB'],
        tools: ["Alchemist's Supplies"],
      }
      expect(() => configure(actorWithFeat, initiate, { ...options, tools: ['Lute'] })).toThrow(
        /proficiency/,
      )
      expect(() => configure(actorWithFeat, initiate, { tools: options.tools })).toThrow(
        /proficiency/,
      )
      expect(configure(actorWithFeat, initiate, options).specialFeats?.[0].options).toEqual(options)
    } else {
      const crafter = target('Crafter')
      const artisan = select(crafter)
      const tools = ["Carpenter's Tools", "Mason's Tools", "Smith's Tools"]
      expect(() =>
        configure(artisan, crafter, { tools: [...tools.slice(0, 2), "Cook's Utensils"] }),
      ).toThrow(/proficiency/)
      expect(configure(artisan, crafter, { tools }).proficiencies.tools).toEqual(
        expect.arrayContaining(tools),
      )
      const musician = target('Musician')
      const performer = select(musician)
      expect(() =>
        configure(performer, musician, { tools: ['Drum', 'Flute', "Smith's Tools"] }),
      ).toThrow(/proficiency/)
      expect(() =>
        configure(performer, musician, { tools: ['Drum', 'Flute', 'Lute'], abilityScore: 'str' }),
      ).toThrow(/proficiency/)
      expect(
        configure(performer, musician, { tools: ['Drum', 'Flute', 'Lute'] }).proficiencies.tools,
      ).toEqual(expect.arrayContaining(['Drum', 'Flute', 'Lute']))
      const prodigy = target('Prodigy', 'XGE')
      const gifted = configure(select(prodigy), prodigy, {
        tools: ['Three-Dragon Ante Set'],
        skills: ['perception'],
        languages: ['Elvish'],
        expertiseSkill: 'perception',
      })
      expect(gifted.proficiencies).toMatchObject({
        tools: ['Three-Dragon Ante Set'],
        languages: ['Elvish'],
        skills: ['perception'],
        expertise: ['perception'],
      })
    }
  })

  it.each([
    ['2014', 'PHB'],
    ['2024', 'XPHB'],
  ] as const)('%s validates core feat casting lists, ritual facets and spell preparation', (originSystem, source) => {
    const catalog = filterCharacterGameData(gameData, { allowedSources: [source], originSystem })
    const catalogs = buildClassChoiceFeatureCatalogs(catalog)
    const lookups = {
      ...buildGameDataLookups(catalog),
      featExpertiseFeats: catalog.feats,
      classChoiceFeatureCatalogs: catalogs,
    }
    const base = makeCharacterFixture({
      originSystem,
      allowedSources: [source],
      race: '',
      background: '',
      classProgression: [{ name: 'Fighter', source, levels: 4 }],
    })
    const context = (actor: Character) =>
      createCharacterCalculationContext(actor, lookups, gameData.lookups)
    const target = (name: string) => ({ name, source, selectionKind: 'bonus' as const })
    const select = (name: string, actor = base) =>
      applyCharacterCommandResult(
        actor,
        replaceBonusFeatSelectionsCommand(actor, actor.provenance, [target(name)]),
      )
    const setup = (
      actor: Character,
      feat: FeatOptionTarget,
      options: FeatOptionSelections,
      expected: FeatOptionSelections = {},
    ) =>
      characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          actor,
          confirmFeatOptionsCommand(actor, feat, expected, options, {
            effectiveCharacter: context(actor).character,
            feats: catalog.feats,
            spells: catalog.spells,
            catalogs,
            lookups,
          }),
        ),
      )
    const uid = (name: string) => `${name}|${source}`
    const classic = originSystem === '2014'
    const initiate = target('Magic Initiate')
    const caster = select(initiate.name)
    const wizardSpells = [uid('Fire Bolt'), uid('Mage Hand'), uid('Magic Missile')]
    const options = { spellcastingClass: 'Wizard Spells', spells: wizardSpells }
    const choices: FeatOptionSelections = classic
      ? options
      : { ...options, spellcastingAbility: 'wis' }
    expect(() =>
      setup(caster, initiate, {
        ...choices,
        spells: [uid('Eldritch Blast'), ...wizardSpells.slice(1)],
      }),
    ).toThrow()
    expect(() =>
      setup(caster, initiate, { ...choices, spells: wizardSpells.slice(0, 2) }),
    ).toThrow()
    if (!classic) expect(() => setup(caster, initiate, options)).toThrow()
    const configured = setup(caster, initiate, choices)
    expect(context(configured).featCastings).toMatchObject([
      {
        profile: {
          castingAbility: classic ? 'int' : 'wis',
          cantrips: wizardSpells.slice(0, 2),
          preparedSpells: classic ? [] : wizardSpells.slice(2),
        },
        spellUses: [{ reference: uid('Magic Missile'), allowsSpellSlots: !classic }],
      },
    ])
    const removed = setup(configured, initiate, {}, configured.specialFeats?.[0].options)
    expect(context(removed).featCastings).toHaveLength(0)

    const ritual = target('Ritual Caster')
    const reader = select(ritual.name)
    if (classic) {
      const sorcerer = select(
        initiate.name,
        makeCharacterFixture({
          originSystem,
          allowedSources: [source],
          race: '',
          background: '',
          classProgression: [{ name: 'Sorcerer', source, levels: 4 }],
        }),
      )
      const trained = setup(sorcerer, initiate, {
        ...choices,
        spellcastingClass: 'Sorcerer Spells',
      })
      expect(context(trained).featCastings[0]?.spellUses[0]?.allowsSpellSlots).toBe(true)
      const sniper = target('Spell Sniper')
      const shot = select(sniper.name)
      expect(() =>
        setup(shot, sniper, { spellcastingClass: 'Wizard Spells', spells: [uid('Acid Splash')] }),
      ).toThrow()
      expect(
        context(
          setup(shot, sniper, { spellcastingClass: 'Wizard Spells', spells: [uid('Fire Bolt')] }),
        ).featCastings[0]?.profile.cantrips,
      ).toEqual([uid('Fire Bolt')])

      const rituals = [uid('Detect Magic'), uid('Find Familiar')]
      expect(() =>
        setup(reader, ritual, {
          spellcastingClass: 'Wizard Spells',
          spells: [rituals[0], uid('Shield')],
        }),
      ).toThrow()
      const book = setup(reader, ritual, { spellcastingClass: 'Wizard Spells', spells: rituals })
      const copiedRitual = uid("Leomund's Tiny Hut")
      const bookOptions = book.specialFeats?.[0].options
      if (!bookOptions) throw new Error('Expected the starting rituals to be saved.')
      const extra = { ...bookOptions, ritualBookSpells: [copiedRitual] }
      expect(() => setup(book, ritual, extra, bookOptions)).toThrow(/new rituals/)
      const fifthLevel = {
        ...book,
        classProgression: [...book.classProgression, { name: 'Wizard', source, levels: 1 }],
      }
      expect(() =>
        setup(
          fifthLevel,
          ritual,
          { ...bookOptions, ritualBookSpells: ["{@spell Leomund's Tiny Hut|PHB|Display Label}"] },
          bookOptions,
        ),
      ).toThrow(/new rituals/)
      expect(() =>
        setup(
          fifthLevel,
          ritual,
          {
            ...bookOptions,
            ritualBookSpells: [uid('Speak with Animals')],
          },
          bookOptions,
        ),
      ).toThrow(/new rituals/)
      const copied = setup(fifthLevel, ritual, extra, bookOptions)
      expect(copied.specialFeats?.[0].options?.spells).toEqual(rituals)
      expect(copied.specialFeats?.[0].options?.ritualBookSpells).toEqual([copiedRitual])
      const bardBook = {
        spellcastingClass: 'Bard Spells',
        spells: [uid('Detect Magic'), uid('Comprehend Languages')],
      }
      expect(() =>
        setup(
          copied,
          ritual,
          { ...bardBook, ritualBookSpells: [copiedRitual] },
          copied.specialFeats?.[0].options,
        ),
      ).toThrow(/new rituals/)
      expect(
        setup(copied, ritual, bardBook, copied.specialFeats?.[0].options).specialFeats?.[0].options,
      ).toEqual(bardBook)
      expect(context(copied).featCastings[0]?.spellUses).toContainEqual(
        expect.objectContaining({
          reference: copiedRitual,
          allowsSpellSlots: false,
          ritualOnly: true,
        }),
      )
      for (const edit of [
        (entries: unknown[]) => entries.slice(0, 2),
        (entries: unknown[]) =>
          entries.map((entry) =>
            typeof entry === 'string'
              ? entry.replace('must be on the spell list', 'need not be on the spell list')
              : entry,
          ),
      ]) {
        const withoutCopyRule = catalog.feats.map((feat) =>
          feat.name === ritual.name && feat.source === source
            ? { ...feat, entries: edit(feat.entries ?? []) }
            : feat,
        )
        const noCopyRuleLookups = {
          ...lookups,
          ...buildGameDataLookups({ ...catalog, feats: withoutCopyRule }),
          featExpertiseFeats: withoutCopyRule,
        }
        expect(
          createCharacterCalculationContext(copied, noCopyRuleLookups, gameData.lookups)
            .featCastings[0]?.profile.spellsKnown,
        ).toEqual(rituals)
      }
      const withoutStarter = {
        ...catalog,
        spells: catalog.spells.filter(
          (spell) => spell.name !== 'Find Familiar' || spell.source !== source,
        ),
      }
      const unavailableStarterLookups = { ...lookups, ...buildGameDataLookups(withoutStarter) }
      const incomplete = createCharacterCalculationContext(
        copied,
        unavailableStarterLookups,
        gameData.lookups,
      )
      expect(incomplete.featCastings[0]?.profile.spellsKnown).toEqual([rituals[0], copiedRitual])
      expect(
        getFeatSetupStatus(
          copied,
          incomplete.character,
          ritual,
          catalog.feats,
          catalogs,
          unavailableStarterLookups,
        ).complete,
      ).toBe(false)
      const copyRemoval = confirmFeatOptionsCommand(
        copied,
        ritual,
        copied.specialFeats?.[0].options ?? {},
        bookOptions,
        {
          effectiveCharacter: incomplete.character,
          feats: catalog.feats,
          spells: withoutStarter.spells,
          catalogs,
          lookups: unavailableStarterLookups,
        },
      )
      const partialBook = characterPersistenceSchema.parse(
        applyCharacterCommandResult(copied, copyRemoval),
      )
      expect(partialBook.specialFeats?.[0].options).toEqual(bookOptions)
      expect(
        createCharacterCalculationContext(partialBook, unavailableStarterLookups, gameData.lookups)
          .featCastings[0]?.profile.spellsKnown,
      ).toEqual([rituals[0]])
      const reduced = { ...copied, classProgression: book.classProgression }
      expect(context(reduced).featCastings[0]?.profile.spellsKnown).toEqual(rituals)
      expect(
        getFeatSetupStatus(
          reduced,
          context(reduced).character,
          ritual,
          catalog.feats,
          catalogs,
          lookups,
        ).complete,
      ).toBe(true)
      const clearedCopy = setup(reduced, ritual, bookOptions, reduced.specialFeats?.[0].options)
      expect(clearedCopy.specialFeats?.[0].options?.ritualBookSpells).toBeUndefined()
      const view = createCharacterSheetViewModel(book, gameData.lookups!, lookups)
      expect(view.spellRows).toContainEqual(
        expect.objectContaining({
          name: 'Find Familiar',
          castingTime: 'Ritual only',
          castOnly: true,
          ritual: true,
          prepared: false,
        }),
      )
      expect(view.actions).toContainEqual(
        expect.objectContaining({
          name: 'Detect Magic',
          kind: 'special',
          description: expect.stringContaining('10 minutes longer'),
        }),
      )
      const addedInitiate = applyCharacterCommandResult(
        book,
        replaceBonusFeatSelectionsCommand(book, book.provenance, [ritual, initiate]),
      )
      const both = setup(addedInitiate, initiate, {
        spellcastingClass: 'Wizard Spells',
        spells: [...wizardSpells.slice(0, 2), rituals[0]],
      })
      expect(
        createCharacterSheetViewModel(both, gameData.lookups!, lookups).actions,
      ).toContainEqual(
        expect.objectContaining({ name: 'Detect Magic', kind: 'action', active: true }),
      )
      const warlockClass = catalog.classes.find(
        ({ name, source }) => name === 'Warlock' && source === 'PHB',
      )!
      const warlock = setup(
        select(
          ritual.name,
          makeCharacterFixture({
            originSystem,
            allowedSources: [source],
            race: '',
            background: '',
            classProgression: [{ name: warlockClass.name, source, levels: 4 }],
          }),
        ),
        ritual,
        { spellcastingClass: 'Wizard Spells', spells: rituals },
      )
      const invocation = getCharacterClassChoices(
        warlockClass,
        undefined,
        createOptionalClassFeatureActivity(warlock, catalogs),
        catalogs,
      ).find(({ label }) => label === 'Eldritch Invocations')!
      const eldritchSight = applyCharacterCommandResult(
        warlock,
        applyClassChoiceSelectionWithGrantsCommand(
          warlock,
          warlock.provenance,
          invocation,
          [{ entityType: 'optionalFeature', name: 'Eldritch Sight', source }],
          {
            classes: catalog.classes,
            feats: catalog.feats,
            catalogs,
            spellContext: context(warlock).classChoices.spellContext,
          },
        ),
      )
      expect(
        createCharacterSheetViewModel(eldritchSight, gameData.lookups!, lookups).spellRows,
      ).toContainEqual(
        expect.objectContaining({
          name: 'Detect Magic',
          castingTime: 'Action',
          prepared: true,
          ritual: true,
          castingNote: expect.stringContaining('Eldritch Sight'),
        }),
      )
    } else {
      const sage = catalog.backgrounds.find(
        (background) => background.name === 'Sage' && background.source === source,
      )!
      const scholar = applyCharacterCommandResult(
        base,
        applyBackgroundSelectionCommand(base, base.provenance, sage, [], lookups.itemLookup),
      )
      const fixed = { name: initiate.name, source, fixedGrant: true, grantVariant: 'wizard' }
      const wrongList: FeatOptionSelections = {
        spellcastingClass: 'Cleric Spells',
        spellcastingAbility: 'cha',
        spells: ['Guidance|XPHB', 'Sacred Flame|XPHB', 'Bless|XPHB'],
      }
      expect(() => setup(scholar, fixed, wrongList)).toThrow()
      expect(context(setup(scholar, fixed, choices)).featCastings[0]?.profile.castingAbility).toBe(
        'wis',
      )

      const rituals = [uid('Detect Magic'), uid('Alarm')]
      const prepared = { abilityScore: 'wis', spells: rituals }
      const apprentice = setup(reader, ritual, prepared)
      const veteran = { ...apprentice, classProgression: [{ name: 'Fighter', source, levels: 5 }] }
      expect(
        getFeatSetupStatus(
          veteran,
          context(veteran).character,
          ritual,
          catalog.feats,
          catalogs,
          lookups,
        ),
      ).toMatchObject({ applied: true, complete: false })
      expect(context(veteran).featCastings[0]?.profile.preparedSpells).toEqual(rituals)
      const complete = setup(
        veteran,
        ritual,
        { ...prepared, spells: [...rituals, uid('Speak with Animals')] },
        veteran.specialFeats?.[0].options,
      )
      expect(context(complete).featCastings[0]?.profile.alwaysPreparedSpells).toEqual([
        ...rituals,
        uid('Speak with Animals'),
      ])
      const afterLevelLoss = { ...complete, classProgression: base.classProgression }
      const withdrawn = {
        ...lookups,
        spellsByKey: Object.fromEntries(
          Object.entries(lookups.spellsByKey ?? {}).filter(
            ([, spell]) => spell.name !== 'Speak with Animals' || spell.source !== source,
          ),
        ),
      }
      expect(
        createCharacterCalculationContext(afterLevelLoss, withdrawn, gameData.lookups)
          .featCastings[0]?.profile.alwaysPreparedSpells,
      ).toEqual(rituals)
      expect(
        createCharacterCalculationContext(complete, withdrawn, gameData.lookups).featCastings[0]
          ?.profile.alwaysPreparedSpells,
      ).toEqual(rituals)
      const druid = select(
        ritual.name,
        makeCharacterFixture({
          originSystem,
          allowedSources: [source],
          race: '',
          background: '',
          classProgression: [{ name: 'Druid', source, levels: 5 }],
        }),
      )
      const waterBreathing = uid('Water Breathing')
      const druidContext = context(druid)
      const withDailyRitual = applyCharacterCommandResult(
        druid,
        setDailyClassSpellPreparedCommand(
          druid,
          druid.provenance,
          toClassProfileId('Druid', source),
          waterBreathing,
          true,
          {
            ...druidContext.classChoices.spellContext,
            abilityScores: druidContext.abilityScores.total,
          },
        ),
      )
      expect(context(withDailyRitual).quickRitual?.spells.map(({ name }) => name)).toContain(
        'Water Breathing',
      )
      const withBoth = setup(withDailyRitual, ritual, {
        ...prepared,
        spells: [...rituals, uid('Find Familiar')],
      })
      const ready = context(withBoth).quickRitual
      if (!ready) throw new Error('Expected an active Quick Ritual feature.')
      expect(ready.spells.map(({ name }) => name)).toEqual(
        expect.arrayContaining(['Water Breathing', 'Find Familiar', 'Alarm']),
      )
      expect(() => changeQuickRitualUse(withBoth, ready, uid('Detect Poison and Disease'))).toThrow(
        /currently prepared ritual/,
      )
      expect(() => changeQuickRitualUse(withBoth, ready, `${waterBreathing}|PHB`)).toThrow(
        /currently prepared ritual/,
      )
      const cast = changeQuickRitualUse(withBoth, ready, waterBreathing)
      const spent = characterPersistenceSchema.parse({
        ...withBoth,
        ...cast.patch,
        history: appendCharacterHistory(withBoth.history, cast.events),
      })
      const spentRitual = context(spent).quickRitual
      if (!spentRitual) throw new Error('Expected to retain the used Quick Ritual.')
      expect(spentRitual.used).toBe(true)
      expect(changeQuickRitualUse(spent, spentRitual, uid('Find Familiar')).events).toEqual([])
      expect(context(spent).classCasting.slots).toEqual(context(withBoth).classCasting.slots)
      expect(spent.spells).toEqual(withBoth.spells)
      expect(createCharacterSheetViewModel(spent, gameData.lookups!, lookups).feats).toContainEqual(
        expect.objectContaining({
          name: 'Ritual Caster',
          description: expect.stringContaining('Quick Ritual: Use spent.'),
        }),
      )
      const restored = changeQuickRitualUse(spent, spentRitual)
      expect(context({ ...spent, ...restored.patch }).quickRitual?.used).toBe(false)
    }
  })

  it.each([
    '2014',
    '2024',
  ] as const)('learns two exact Martial Adept maneuvers and uses their chosen saving throw ability in %s', async (edition) => {
    const classSource = edition === '2014' ? 'PHB' : 'XPHB'
    const actor = makeCharacterFixture({
      originSystem: edition,
      allowedSources: ['PHB', classSource],
      race: '',
      background: '',
      classProgression: [
        {
          name: 'Fighter',
          source: classSource,
          levels: 4,
          subclass: 'Battle Master',
          subclassSource: classSource,
        },
      ],
      abilityScores: {
        strength: 16,
        dexterity: 14,
        constitution: 10,
        intelligence: 10,
        wisdom: 10,
        charisma: 10,
      },
    })
    const rules = filterCharacterGameData(gameData, actor)
    const makeLookups = (current: GameData) => ({
      ...buildGameDataLookups(current),
      featExpertiseFeats: current.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(current),
    })
    const lookups = makeLookups(rules)
    const feat = rules.feats.find(
      ({ name, source }) => name === 'Martial Adept' && source === 'PHB',
    )!
    expect(deriveFeatOptionSteps(feat).map(({ kind }) => kind)).toEqual([
      'optionalFeatures',
      'maneuverAbility',
    ])
    const selected = applyCharacterCommandResult(
      actor,
      replaceFeatSelectionsCommand(actor, actor.provenance, [
        {
          name: feat.name,
          source: feat.source,
          className: 'Fighter',
          classSource,
          classLevel: 4,
        },
      ]),
    )
    const target = { ...selected.feats[0], selectionKind: 'ordinary' as const }
    const legacy = applyCharacterCommandResult(
      selected,
      commitFeatOptionsCommand(selected, selected.provenance, target, {
        optionalFeature: 'Trip Attack',
      }),
    )
    const status = (character: Character, current = lookups) =>
      getFeatSetupStatus(
        character,
        character,
        target,
        rules.feats,
        current.classChoiceFeatureCatalogs,
        current,
      )
    expect(status(legacy)).toMatchObject({ saved: true, complete: false, sourceAvailable: true })
    const pool = getMartialAdeptOptions(legacy, feat, lookups.classChoiceFeatureCatalogs)
    const getOption = (name: string) =>
      (pool.find((row) => row.name === name && row.source === classSource) ??
        pool.find((row) => row.name === name))!.reference
    const trip = getOption('Trip Attack')
    const precision = getOption('Precision Attack')
    const confirm = (options: FeatOptionSelections) => {
      const result = confirmFeatOptionsCommand(legacy, target, legacy.feats[0].options!, options, {
        effectiveCharacter: legacy,
        feats: rules.feats,
        catalogs: lookups.classChoiceFeatureCatalogs,
        lookups,
      })
      return characterPersistenceSchema.parse({
        ...applyCharacterCommandResult(legacy, result),
        history: appendCharacterHistory(
          legacy.history,
          captureFeatSetupHistory(result.featSetupChange),
        ),
      })
    }
    expect(() => confirm({ optionalFeatures: [trip, trip], maneuverAbility: 'dex' })).toThrow(
      /two different/,
    )
    expect(() =>
      confirm({ optionalFeatures: [`${trip}|extra`, precision], maneuverAbility: 'dex' }),
    ).toThrow(/two different/)
    expect(() =>
      confirm({ optionalFeatures: [trip, 'Agonizing Blast|PHB'], maneuverAbility: 'dex' }),
    ).toThrow(/two different/)
    const trained = confirm({ optionalFeatures: [trip, precision], maneuverAbility: 'dex' })
    expect(trained.feats[0].options).toEqual({
      optionalFeatures: [trip, precision],
      maneuverAbility: 'dex',
    })
    expect(status(trained).complete).toBe(true)
    const readiness = getCharacterReadiness(trained, {
      includeBuildChoices: true,
      featsByKey: lookups.featsByKey,
      calculation: createCharacterCalculationContext(trained, lookups, gameData.lookups),
    })
    expect(
      readiness.buildChoices?.find(({ label }) => label === 'Martial Adept Options'),
    ).toMatchObject({
      status: 'complete',
      selected: [trip, precision, 'Dexterity'],
    })
    const actions = (character: Character, current = lookups) =>
      deriveCharacterActions(character, {
        abilityModifiers: {
          strength: 3,
          dexterity: 2,
          constitution: 0,
          intelligence: 0,
          wisdom: 0,
          charisma: 0,
        },
        proficiencyBonus: 2,
        classChoiceFeatureCatalogs: current.classChoiceFeatureCatalogs,
      }).filter(({ source }) => source.kind === 'feat' && source.name.startsWith('Martial Adept'))
    expect(actions(trained)).toEqual([
      expect.objectContaining({ name: 'Trip Attack', save: { dc: 12 } }),
      expect.objectContaining({ name: 'Precision Attack' }),
    ])
    const sheet = createCharacterSheetViewModel(trained, gameData.lookups!, lookups)
    expect(sheet.feats).toContainEqual(
      expect.objectContaining({
        name: 'Martial Adept',
        selectedBenefit: 'Trip Attack, Precision Attack',
      }),
    )
    expect(sheet.classResourceRows).toContainEqual(
      expect.objectContaining({
        label: 'Superiority Die (d6)',
        used: 0,
        max: 1,
        recovery: 'Restores all uses on a short or long rest',
      }),
    )
    const die = sheet.classResourceRows.find(({ label }) => label === 'Superiority Die (d6)')!
    const fighterPool = sheet.classResourceRows.find(
      ({ id }) => id === 'fighter-battle-master-superiority-dice',
    )
    expect(fighterPool).toMatchObject({ used: 0, max: 4 })
    const use = (character: Character, value: number) => {
      const changed = changeRuntimePools(character, 'class-resource', [
        {
          id: die.id,
          owner: { name: 'Martial Adept', source: 'PHB' },
          label: die.label,
          max: die.max,
          value,
        },
      ])
      return characterPersistenceSchema.parse({
        ...character,
        ...changed.patch,
        history: appendCharacterHistory(character.history, changed.events),
      })
    }
    const spent = use(trained, 0)
    expect(spent.classResources?.[die.id]).toBe(0)
    expect(spent.classResources?.[fighterPool!.id]).toBeUndefined()
    expect(
      createCharacterSheetViewModel(spent, gameData.lookups!, lookups).classResourceRows.find(
        ({ id }) => id === die.id,
      )?.used,
    ).toBe(1)
    expect(use(spent, 1).classResources?.[die.id]).toBe(1)
    const bonus = applyCharacterCommandResult(
      spent,
      replaceBonusFeatSelectionsCommand(spent, spent.provenance, [feat]),
    )
    expect(actions(bonus).map(({ id }) => id)).toEqual(actions(spent).map(({ id }) => id))
    const bonusTarget = { ...bonus.specialFeats![0], selectionKind: 'bonus' as const }
    const configuredBonus = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        bonus,
        confirmFeatOptionsCommand(
          bonus,
          bonusTarget,
          {},
          { optionalFeatures: [trip, getOption('Disarming Attack')], maneuverAbility: 'str' },
          {
            effectiveCharacter: bonus,
            feats: rules.feats,
            catalogs: lookups.classChoiceFeatureCatalogs,
            lookups,
          },
        ),
      ),
    )
    const tripActions = actions(configuredBonus).filter(({ name }) => name === 'Trip Attack')
    expect(tripActions.map(({ save }) => save?.dc)).toEqual([12, 13])
    expect(tripActions.map(({ source }) => source.name)).toEqual([
      'Martial Adept · Fighter 4',
      'Martial Adept · Bonus feat',
    ])
    expect(new Set(tripActions.map(({ id }) => id)).size).toBe(2)
    expect(
      createCharacterSheetViewModel(configuredBonus, gameData.lookups!, lookups)
        .classResourceRows.filter(({ label }) => label.startsWith('Superiority Die (d6)'))
        .map(({ label, used }) => [label, used]),
    ).toEqual([
      ['Superiority Die (d6) · Fighter 4', 1],
      ['Superiority Die (d6) · Bonus feat', 0],
    ])
    const withdrawnBonus = applyCharacterCommandResult(
      configuredBonus,
      replaceBonusFeatSelectionsCommand(configuredBonus, configuredBonus.provenance, []),
    )
    expect(actions(withdrawnBonus)).toEqual(actions(spent))
    const pdf = await PDFDocument.load(
      await generateTestCharacterSheet(
        createCharacterSheetViewModel(spent, gameData.lookups!, lookups),
        `${edition}-official`,
      ),
    )
    const featFields = pdf
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText() ?? ''] : []))
    expect(
      featFields.some(
        (field) => field.includes('Trip Attack') && field.includes('Precision Attack'),
      ),
    ).toBe(true)
    expect(featFields.some((field) => /Superiority Die \(d6\).*0\/1 available/s.test(field))).toBe(
      true,
    )
    const withoutPrecision = makeLookups({
      ...rules,
      optionalfeatures: rules.optionalfeatures.filter((row) => {
        const feature = row as { name: string; source: string }
        return `${feature.name}|${feature.source}` !== precision
      }),
    })
    expect(status(trained, withoutPrecision).complete).toBe(false)
    expect(actions(trained, withoutPrecision).map(({ name }) => name)).toEqual(['Trip Attack'])
    expect(actions(trained).map(({ name }) => name)).toEqual(['Trip Attack', 'Precision Attack'])
    const recased = makeLookups({
      ...rules,
      optionalfeatures: rules.optionalfeatures.map((row) => {
        const feature = row as { name: string; source: string }
        return `${feature.name}|${feature.source}` === trip
          ? { ...feature, name: 'TRIP ATTACK' }
          : row
      }),
    })
    expect(status(trained, recased).complete).toBe(true)
    const withSpacedReference = characterPersistenceSchema.parse({
      ...trained,
      feats: [
        {
          ...trained.feats[0],
          options: {
            ...trained.feats[0].options,
            optionalFeatures: [trip.replace('|', ' | '), precision],
          },
        },
      ],
    })
    expect(actions(withSpacedReference, recased).map(({ id }) => id)).toEqual(
      actions(trained).map(({ id }) => id),
    )
    const withoutFeat = makeLookups({
      ...rules,
      feats: rules.feats.filter((row) => row !== feat),
    })
    expect(actions(trained, withoutFeat)).toHaveLength(0)
    expect(
      createCharacterSheetViewModel(trained, gameData.lookups!, withoutFeat).classResourceRows,
    ).not.toContainEqual(expect.objectContaining({ label: 'Superiority Die (d6)' }))
    expect(trained.history?.entries.some(({ kind }) => kind === 'feat-setup')).toBe(true)
  }, 12_000)

  it.each([
    '2014',
    '2024',
  ] as const)('learns distinct Metamagic Adept options with points restricted to Metamagic in %s', (edition) => {
    const source = edition === '2014' ? 'PHB' : 'XPHB'
    const actor = makeCharacterFixture({
      originSystem: edition,
      allowedSources: [source, 'TCE'],
      race: '',
      background: '',
      classProgression: [{ name: 'Sorcerer', source, levels: 4 }],
    })
    const rules = filterCharacterGameData(gameData, actor)
    const lookups = {
      ...buildGameDataLookups(rules),
      featExpertiseFeats: rules.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(rules),
    }
    const feat = rules.feats.find(
      ({ name, source }) => name === 'Metamagic Adept' && source === 'TCE',
    )!
    const configuredOptions = getMetamagicAdeptOptions(
      actor,
      feat,
      lookups.classChoiceFeatureCatalogs,
    )
    const find = (name: string) =>
      configuredOptions.find((row) => row.name === name && row.source === source)!.reference
    const options = { optionalFeatures: [find('Quickened Spell'), find('Extended Spell')] }
    const prepare = (character: Character) =>
      applyCharacterCommandResult(
        character,
        replaceBonusFeatSelectionsCommand(character, character.provenance, [feat]),
      )
    const confirm = (selected: Character, choices: FeatOptionSelections) => {
      const result = confirmFeatOptionsCommand(
        selected,
        { ...selected.specialFeats![0], selectionKind: 'bonus' },
        {},
        choices,
        {
          effectiveCharacter: selected,
          feats: rules.feats,
          lookups,
          catalogs: lookups.classChoiceFeatureCatalogs,
        },
      )
      return characterPersistenceSchema.parse(applyCharacterCommandResult(selected, result))
    }
    expect(() =>
      confirm(
        prepare({ ...actor, classProgression: [{ name: 'Fighter', source, levels: 4 }] }),
        options,
      ),
    ).toThrow(/Spellcasting or Pact Magic/)
    expect(() =>
      confirm(prepare(actor), {
        optionalFeatures: [options.optionalFeatures[0], options.optionalFeatures[0]],
      }),
    ).toThrow(/two different/)
    const trained = confirm(prepare(actor), options)
    expect(trained.specialFeats?.[0].options).toEqual(options)
    const sheet = createCharacterSheetViewModel(trained, gameData.lookups!, lookups)
    expect(sheet.feats).toContainEqual(
      expect.objectContaining({
        name: 'Metamagic Adept',
        selectedBenefit: 'Quickened Spell, Extended Spell',
      }),
    )
    expect(sheet.classResourceRows).toContainEqual(
      expect.objectContaining({
        label: 'Metamagic Sorcery Points',
        max: 2,
        used: 0,
        recovery: 'Restores all points on a long rest',
        usageText: 'Spend on Metamagic.',
      }),
    )
    expect(sheet.classResourceRows).toContainEqual(
      expect.objectContaining({ label: 'Sorcery Points', max: 4, used: 0 }),
    )
    const actions = deriveCharacterActions(trained, {
      abilityModifiers: {
        strength: 0,
        dexterity: 0,
        constitution: 0,
        intelligence: 0,
        wisdom: 0,
        charisma: 0,
      },
      proficiencyBonus: 2,
      classChoiceFeatureCatalogs: lookups.classChoiceFeatureCatalogs,
    })
    expect(
      actions.filter(({ source }) => source.name === 'Metamagic Adept').map(({ name }) => name),
    ).toEqual(['Quickened Spell', 'Extended Spell'])
    const sorcerer = rules.classes.find(
      ({ name, source: printing }) => name === 'Sorcerer' && printing === source,
    )!
    const gain = (classLevel: number) => ({
      className: sorcerer.name,
      classSource: source,
      classLevel,
      hitDie: 6,
      dieResult: 4,
      method: 'average' as const,
    })
    const context = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    const seventh = { ...trained, classProgression: [{ name: sorcerer.name, source, levels: 7 }] }
    const incoming = find('Subtle Spell')
    expect(getFeatLevelUpReplacementChoices(trained, lookups, gain(5))).toEqual([])
    const [exchange] = getFeatLevelUpReplacementChoices(seventh, lookups, gain(8))
    const request = { ownerKey: exchange.focusKey, from: options.optionalFeatures[0], to: incoming }
    expect(() =>
      advanceClassLevel(trained, sorcerer, gain(5), context(trained), undefined, undefined, [
        request,
      ]),
    ).toThrow(/class gain/)
    const levelUp = applyCharacterCommandResult(
      seventh,
      advanceClassLevel(seventh, sorcerer, gain(8), context(seventh), undefined, undefined, [
        request,
      ]),
    )
    const advanced = characterPersistenceSchema.parse({
      ...levelUp,
      history: appendCharacterHistory(seventh.history, captureProgressionHistory(seventh, levelUp)),
    })
    expect(advanced.specialFeats?.[0].options?.optionalFeatures).toEqual(options.optionalFeatures)
    expect(advanced.specialFeats?.[0].options?.optionalFeatureReplacements).toEqual([
      {
        className: sorcerer.name,
        classSource: source,
        classLevel: 8,
        from: request.from,
        to: request.to,
      },
    ])
    expect(advanced.history?.entries.some(({ kind }) => kind === 'feat-setup')).toBe(true)
    const portrayal = (character: Character) =>
      createCharacterSheetViewModel(character, gameData.lookups!, lookups).feats.find(
        ({ name }) => name === feat.name,
      )?.selectedBenefit
    expect(portrayal(advanced)).toBe('Subtle Spell, Extended Spell')
    const readiness = getCharacterReadiness(advanced, {
      includeBuildChoices: true,
      featsByKey: lookups.featsByKey,
      calculation: context(advanced),
    })
    expect(
      readiness.buildChoices?.find(({ label }) => label === 'Metamagic Adept Options'),
    ).toMatchObject({
      status: 'complete',
      selected: [incoming, options.optionalFeatures[1]],
    })
    const lowered = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        advanced,
        applyLevelDown(advanced, advanced.provenance, context(advanced), sorcerer),
      ),
    )
    expect(lowered.specialFeats?.[0].options).toEqual(options)
    expect(portrayal(lowered)).toBe('Quickened Spell, Extended Spell')
  })

  it.each([
    '2014',
    '2024',
  ] as const)('sets up and exchanges a Fighting Style with an owned maneuver follow-up in %s', (edition) => {
    const source = edition === '2014' ? 'PHB' : 'XPHB'
    const actor = makeCharacterFixture({
      originSystem: edition,
      allowedSources: [source, 'TCE'],
      race: '',
      background: '',
      classProgression: [{ name: 'Fighter', source, levels: 3 }],
      proficiencies: { ...makeCharacterFixture().proficiencies, weapons: ['Rapier'] },
    })
    const rules = filterCharacterGameData(gameData, actor)
    const catalogs = buildClassChoiceFeatureCatalogs(rules)
    const lookups = { ...buildGameDataLookups(rules), classChoiceFeatureCatalogs: catalogs }
    const feat = rules.feats.find(
      ({ name, source }) => name === 'Fighting Initiate' && source === 'TCE',
    )!
    const fighter = rules.classes.find(
      ({ name, source: printing }) => name === 'Fighter' && printing === source,
    )!
    const selected = applyCharacterCommandResult(
      actor,
      replaceBonusFeatSelectionsCommand(actor, actor.provenance, [feat]),
    )
    const confirm = (character: Character, choices: FeatOptionSelections) =>
      characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          character,
          confirmFeatOptionsCommand(
            character,
            { ...character.specialFeats![0], selectionKind: 'bonus' },
            character.specialFeats?.[0].options ?? {},
            choices,
            { effectiveCharacter: character, feats: rules.feats, lookups, catalogs },
          ),
        ),
      )
    const pool = getFightingInitiateOptions(selected, feat, catalogs)
    const from = pool.find(({ name }) => name === 'Blind Fighting')!.reference
    const to = pool.find(({ name }) => name === 'Superior Technique')!.reference
    expect(() =>
      confirm(
        { ...selected, proficiencies: { ...selected.proficiencies, weapons: ['Dagger'] } },
        { optionalFeatures: [from] },
      ),
    ).toThrow(/martial weapon/)
    expect(() => confirm(selected, { optionalFeatures: [to] })).toThrow()
    const trained = confirm(selected, { optionalFeatures: [from] })
    const gain = {
      className: fighter.name,
      classSource: source,
      classLevel: 4,
      hitDie: 10,
      method: 'average' as const,
      dieResult: 6,
    }
    const context = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    const [choice] = getFeatLevelUpReplacementChoices(trained, lookups, gain)
    const request = { ownerKey: choice.focusKey, from, to }
    const flatStyle = pool.find(({ name }) => name === 'Interception')!.reference
    const flatExchange = applyCharacterCommandResult(
      trained,
      advanceClassLevel(trained, fighter, gain, context(trained), undefined, undefined, [
        { ...request, to: flatStyle },
      ]),
    )
    expect(() => confirm(flatExchange, { optionalFeatures: [from] })).toThrow(
      /eligible level-up gain/,
    )
    expect(
      confirm(flatExchange, { optionalFeatures: [flatStyle] }).specialFeats?.[0].options,
    ).toEqual(flatExchange.specialFeats?.[0].options)
    expect(() =>
      advanceClassLevel(trained, fighter, gain, context(trained), undefined, undefined, [request]),
    ).toThrow(/follow-up/)
    const followUp = { parent: to, choices: [`Trip Attack|${source}`], ability: 'dex' as const }
    const levelUp = applyCharacterCommandResult(
      trained,
      advanceClassLevel(trained, fighter, gain, context(trained), undefined, undefined, [
        { ...request, followUp },
      ]),
    )
    const advanced = characterPersistenceSchema.parse({
      ...levelUp,
      history: appendCharacterHistory(trained.history, captureProgressionHistory(trained, levelUp)),
    })
    expect(advanced.specialFeats?.[0].options?.optionalFeatureReplacements).toMatchObject([
      { classLevel: 4, from, to, followUp },
    ])
    expect(advanced.history?.entries).toContainEqual(
      expect.objectContaining({
        kind: 'feat-setup',
        after: { optionalFeatures: [to], optionalFeatureFollowUps: [followUp] },
      }),
    )
    const sheet = createCharacterSheetViewModel(advanced, gameData.lookups!, lookups)
    expect(sheet.classResourceRows).toContainEqual(
      expect.objectContaining({
        label: 'Superiority Die (d6) · Superior Technique · Fighting Initiate',
        max: 1,
      }),
    )
    const actions = deriveCharacterActions(advanced, {
      abilityModifiers: {
        strength: 1,
        dexterity: 3,
        constitution: 0,
        intelligence: 0,
        wisdom: 0,
        charisma: 0,
      },
      proficiencyBonus: 2,
      classChoiceFeatureCatalogs: catalogs,
    })
    expect(actions).toContainEqual(
      expect.objectContaining({
        name: 'Trip Attack',
        save: { dc: 13 },
        source: expect.objectContaining({ name: 'Superior Technique · Fighting Initiate' }),
      }),
    )
    const repaired = confirm(advanced, {
      optionalFeatures: [to],
      optionalFeatureFollowUps: [{ ...followUp, ability: 'str' }],
    })
    expect(repaired.specialFeats?.[0].options).toEqual({
      optionalFeatures: [from],
      optionalFeatureReplacements: [
        {
          className: fighter.name,
          classSource: source,
          classLevel: 4,
          from,
          to,
          followUp: { ...followUp, ability: 'str' },
        },
      ],
    })
    const lowered = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        repaired,
        applyLevelDown(repaired, repaired.provenance, context(repaired), fighter),
      ),
    )
    expect(lowered.specialFeats?.[0].options).toEqual({ optionalFeatures: [from] })
    expect(
      createCharacterSheetViewModel(lowered, gameData.lookups!, lookups).classResourceRows,
    ).not.toContainEqual(
      expect.objectContaining({ label: expect.stringContaining('Superior Technique') }),
    )
  })

  const eldritchAdeptFixture = (edition: '2014' | '2024') => {
    const source = edition === '2014' ? 'PHB' : 'XPHB'
    const base = makeCharacterFixture({
      originSystem: edition,
      allowedSources: [source, 'TCE', ...(edition === '2014' ? ['XGE', 'EGW'] : [])],
      classProgression: [{ name: 'Wizard', source, levels: 4 }],
      race: '',
      background: '',
    })
    const rules = filterCharacterGameData(gameData, base)
    const catalogs = buildClassChoiceFeatureCatalogs(rules)
    const lookups = { ...buildGameDataLookups(rules), classChoiceFeatureCatalogs: catalogs }
    const feat = rules.feats.find(
      ({ name, source }) => name === 'Eldritch Adept' && source === 'TCE',
    )!
    const context = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    const selected = applyCharacterCommandResult(
      base,
      replaceBonusFeatSelectionsCommand(base, base.provenance, [feat]),
    )
    const confirm = (character: Character, choices: FeatOptionSelections) =>
      applyCharacterCommandResult(
        character,
        confirmFeatOptionsCommand(
          character,
          { ...character.specialFeats![0], selectionKind: 'bonus' },
          character.specialFeats?.[0].options ?? {},
          choices,
          { effectiveCharacter: character, feats: rules.feats, lookups, catalogs },
        ),
      )
    const cast = (character: Character) =>
      context(character).featCastings.find(({ profile }) =>
        profile.label.startsWith('Eldritch Adept'),
      )
    return { source, rules, catalogs, lookups, feat, context, selected, confirm, cast }
  }

  it.each([
    '2014',
    '2024',
  ] as const)('casts an Eldritch Adept invocation through its chosen ability and exchanges on an earned gain in %s', (edition) => {
    const { source, rules, catalogs, lookups, feat, context, selected, confirm, cast } =
      eldritchAdeptFixture(edition)
    const available = getEldritchAdeptOptions(selected, feat, catalogs)
    const armor = available.find(
      ({ name, source: printing }) => name === 'Armor of Shadows' && printing === source,
    )!.reference
    const mask = `Mask of Many Faces|${source}`
    if (edition === '2024')
      expect(available.some(({ reference }) => reference === mask)).toBe(false)
    expect(() =>
      confirm(selected, { optionalFeatures: [armor], spellcastingAbility: 'str' }),
    ).toThrow()
    const trained = characterPersistenceSchema.parse(
      confirm(selected, {
        optionalFeatures: [armor],
        spellcastingAbility: 'wis',
      }),
    )
    expect(() =>
      confirm(trained, { optionalFeatures: [armor], spellcastingAbility: 'int' }),
    ).toThrow(/keep the spellcasting ability/i)
    if (edition === '2024') {
      const tome = 'Pact of the Tome|XPHB'
      const options = { optionalFeatures: [tome], spellcastingAbility: 'cha' as const }
      expect(() => confirm(selected, options)).toThrow(/eligible Eldritch Invocation/)
      const cantrips = ['Fire Bolt|XPHB', 'Mage Hand|XPHB', 'Minor Illusion|XPHB']
      const rituals = ['Detect Magic|XPHB', 'Identify|XPHB']
      const book = characterPersistenceSchema.parse(
        confirm(selected, {
          ...options,
          optionalFeatureFollowUps: [{ parent: tome, choices: [...cantrips, ...rituals] }],
        }),
      )
      expect(cast(book)?.profile).toMatchObject({
        castingAbility: 'charisma',
        cantrips,
        preparedSpells: rituals,
      })
      const chain = confirm(selected, {
        optionalFeatures: ['Pact of the Chain|XPHB'],
        spellcastingAbility: 'cha',
      })
      expect(cast(chain)?.profile.spellsKnown).toEqual(['Find Familiar|XPHB'])
      expect(
        createCharacterSheetViewModel(chain, gameData.lookups!, lookups).spellRows.find(
          ({ name }) => name === 'Find Familiar',
        ),
      ).toMatchObject({ castingTime: 'Magic Action' })
    } else {
      const warlock = rules.classes.find(
        ({ name, source }) => name === 'Warlock' && source === 'PHB',
      )!
      const actor = {
        ...selected,
        classProgression: [{ name: 'Warlock', source, levels: 3 }],
        initialClass: { name: 'Warlock', source },
      }
      const boon = getCharacterClassChoices(
        warlock,
        undefined,
        createOptionalClassFeatureActivity(actor, catalogs),
        catalogs,
      ).find(({ label }) => label === 'Pact Boon')!
      const tome = applyCharacterCommandResult(
        actor,
        applyClassChoiceSelectionWithGrantsCommand(
          actor,
          actor.provenance,
          boon,
          [{ entityType: 'optionalFeature', name: 'Pact of the Tome', source }],
          { classes: rules.classes, catalogs },
        ),
      )
      const parent = 'Book of Ancient Secrets|PHB'
      const book = confirm(tome, {
        optionalFeatures: [parent],
        optionalFeatureFollowUps: [{ parent, choices: ['Detect Magic|PHB', 'Identify|PHB'] }],
        spellcastingAbility: 'wis',
      })
      expect(cast(book)?.profile.spellsKnown).toEqual([])
      expect(
        createCharacterSheetViewModel(book, gameData.lookups!, lookups).spellRows.find(
          ({ name }) => name === 'Identify',
        ),
      ).toMatchObject({ prepared: false, castingTime: 'Ritual only' })
      const editBook = (copies: string[]) =>
        confirm(book, {
          ...book.specialFeats![0].options,
          optionalFeatureFollowUps: [
            {
              parent,
              choices: ['Detect Magic|PHB', 'Identify|PHB'],
              copiedRituals: copies,
            },
          ],
        })
      expect(() => editBook(['Water Breathing|PHB'])).toThrow(/eligible Eldritch Invocation/)
      expect(() => editBook(['Detect Magic|PHB'])).toThrow(/eligible Eldritch Invocation/)
      const copied = characterPersistenceSchema.parse(editBook(['Silence|PHB', 'Wristpocket|EGW']))
      expect(cast(copied)?.spellUses.map(({ reference }) => reference)).toEqual([
        'Detect Magic|PHB',
        'Identify|PHB',
        'Silence|PHB',
        'Wristpocket|EGW',
      ])
      expect(
        createCharacterSheetViewModel(copied, gameData.lookups!, lookups).spellRows.find(
          ({ name }) => name === 'Silence',
        ),
      ).toMatchObject({ prepared: false, castingTime: 'Ritual only' })
      const knownSlot = getManagedClassSpellSlots(copied.classProgression[0]).find(
        (slot) => slot[1] === 'class-known',
      )!
      const knowsRitual = applyCharacterCommandResult(
        copied,
        setManagedClassSpellChoiceCommand(
          copied,
          copied.provenance,
          {
            slot: knownSlot,
            target: { name: 'Unseen Servant', source },
            expected: null,
            expectedEmptyRevision: copied.managedClassSpellRevision ?? 0,
            policy: 'default',
          },
          context(copied).classChoices.spellContext,
        ),
      )
      expect(cast(knowsRitual)?.spellUses).toContainEqual(
        expect.objectContaining({
          reference: 'Unseen Servant|PHB',
          ritualOnly: true,
        }),
      )
      const mixedSources = characterPersistenceSchema.parse(
        confirm(knowsRitual, {
          ...knowsRitual.specialFeats![0].options,
          optionalFeatureFollowUps: [
            {
              parent,
              choices: ['Detect Magic|PHB', 'Ceremony|XGE'],
              copiedRituals: ['Silence|PHB'],
            },
          ],
        }),
      )
      const withdrawn = { ...mixedSources, allowedSources: ['PHB', 'TCE'] }
      const reduced = filterCharacterGameData(gameData, withdrawn)
      const reducedLookups = {
        ...buildGameDataLookups(reduced),
        classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(reduced),
      }
      const surviving = createCharacterCalculationContext(
        withdrawn,
        reducedLookups,
        gameData.lookups,
      ).featCastings.find(({ profile }) => profile.label.startsWith('Eldritch Adept'))
      expect(surviving?.spellUses.map(({ reference }) => reference)).toEqual([
        'Detect Magic|PHB',
        'Silence|PHB',
        'Unseen Servant|PHB',
      ])
      expect(cast(mixedSources)?.spellUses.map(({ reference }) => reference)).toContain(
        'Ceremony|XGE',
      )
      const classicBlast = 'Agonizing Blast|PHB'
      expect(
        getEldritchAdeptOptions(tome, feat, catalogs).map(({ reference }) => reference),
      ).not.toContain(classicBlast)
      const slot = getManagedClassSpellSlots(tome.classProgression[0]).find(
        (slot) => slot[1] === 'class-cantrip',
      )!
      const learned = applyCharacterCommandResult(
        tome,
        setManagedClassSpellChoiceCommand(
          tome,
          tome.provenance,
          {
            slot,
            target: { name: 'Eldritch Blast', source },
            expected: null,
            expectedEmptyRevision: tome.managedClassSpellRevision ?? 0,
            policy: 'default',
          },
          context(tome).classChoices.spellContext,
        ),
      )
      expect(
        getEldritchAdeptOptions(learned, feat, catalogs).map(({ reference }) => reference),
      ).toContain(classicBlast)
    }
    const trainedCasting = cast(trained)
    expect(trainedCasting).toMatchObject({
      profile: { castingAbility: 'wisdom', spellsKnown: [] },
      spellUses: [
        expect.objectContaining({
          reference: `Mage Armor|${source}`,
          castOnly: true,
          allowsSpellSlots: false,
          ...(edition === '2014' && { ignoresMaterial: true }),
        }),
      ],
    })
    const armorOnSheet = createCharacterSheetViewModel(
      trained,
      gameData.lookups!,
      lookups,
    ).spellRows.find(({ name }) => name === 'Mage Armor')
    expect(armorOnSheet?.castingNote).toMatch(/yourself without expending|yourself at will/i)
    expect(armorOnSheet?.castingOwners).toContainEqual({
      name: expect.stringContaining('Eldritch Adept'),
      profileId: trainedCasting?.profile.id,
    })
    const atGain =
      edition === '2014'
        ? trained
        : {
            ...trained,
            classProgression: [...trained.classProgression, { name: 'Warlock', source, levels: 1 }],
          }
    const cls = rules.classes.find(
      ({ name, source: printing }) =>
        name === (edition === '2014' ? 'Wizard' : 'Warlock') && printing === source,
    )!
    const classLevel = edition === '2014' ? 5 : 2
    const gain = {
      className: cls.name,
      classSource: source,
      classLevel,
      hitDie: edition === '2014' ? 6 : 8,
      dieResult: edition === '2014' ? 4 : 5,
      method: 'average' as const,
    }
    if (edition === '2024')
      expect(
        getEldritchAdeptOptions(atGain, feat, catalogs).some(({ reference }) => reference === mask),
      ).toBe(false)
    const choice = getFeatLevelUpReplacementChoices(atGain, lookups, gain).find(({ label }) =>
      label.startsWith('Eldritch Adept'),
    )!
    expect(choice.groups[0].incoming).toContain(mask)
    const changed = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        atGain,
        advanceClassLevel(atGain, cls, gain, context(atGain), undefined, undefined, [
          { ownerKey: choice.focusKey, from: armor, to: mask },
        ]),
      ),
    )
    expect(cast(changed)).toMatchObject({
      profile: { castingAbility: 'wisdom' },
      spellUses: [
        expect.objectContaining({ reference: `Disguise Self|${source}`, castOnly: true }),
      ],
    })
    const lowered = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        changed,
        applyLevelDown(changed, changed.provenance, context(changed), cls),
      ),
    )
    expect(lowered.specialFeats?.[0].options).toEqual(trained.specialFeats?.[0].options)
  }, 15000)

  it('requires the exact revised Eldritch Adept follow-up at the earned Warlock level', () => {
    const { source, rules, catalogs, lookups, context, selected, confirm } =
      eldritchAdeptFixture('2024')
    const armor = 'Armor of Shadows|XPHB'
    const trained = characterPersistenceSchema.parse(
      confirm(selected, { optionalFeatures: [armor], spellcastingAbility: 'wis' }),
    )
    const atGain = {
      ...trained,
      classProgression: [...trained.classProgression, { name: 'Warlock', source, levels: 1 }],
    }
    const cls = rules.classes.find(
      ({ name, source: printing }) => name === 'Warlock' && printing === source,
    )!
    const gain = {
      className: cls.name,
      classSource: source,
      classLevel: 2,
      hitDie: 8,
      dieResult: 5,
      method: 'average' as const,
    }
    const choice = getFeatLevelUpReplacementChoices(atGain, lookups, gain).find(({ label }) =>
      label.startsWith('Eldritch Adept'),
    )!
    const invocation = 'Agonizing Blast|XPHB'
    expect(choice.groups[0].incoming).not.toContain(invocation)
    const warlock = atGain.classProgression[1]
    const slot = getManagedClassSpellSlots(warlock).find((slot) => slot[1] === 'class-cantrip')!
    const learned = applyCharacterCommandResult(
      atGain,
      setManagedClassSpellChoiceCommand(
        atGain,
        atGain.provenance,
        {
          slot,
          target: { name: 'Eldritch Blast', source },
          expected: null,
          expectedEmptyRevision: atGain.managedClassSpellRevision ?? 0,
          policy: 'default',
        },
        context(atGain).classChoices.spellContext,
      ),
    )
    const request = { ownerKey: choice.focusKey, from: armor, to: invocation }
    const learnedContext = context(learned)
    expect(() =>
      advanceClassLevel(learned, cls, gain, learnedContext, undefined, undefined, [request]),
    ).toThrow(/follow-up/)
    const target = { parent: invocation, choices: ['Eldritch Blast|XPHB'] }
    const trainedTarget = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        learned,
        advanceClassLevel(learned, cls, gain, learnedContext, undefined, undefined, [
          { ...request, followUp: target },
        ]),
      ),
    )
    expect(trainedTarget.specialFeats?.[0].options?.optionalFeatureReplacements).toMatchObject([
      { classLevel: 2, to: invocation, followUp: target },
    ])
    expect(
      deriveCharacterActions(trainedTarget, {
        abilityModifiers: context(trainedTarget).abilityScores.modifiers,
        proficiencyBonus: 3,
        classChoiceFeatureCatalogs: catalogs,
      }),
    ).toContainEqual(
      expect.objectContaining({
        name: 'Agonizing Blast — Eldritch Blast (XPHB)',
        description: expect.stringMatching(/Charisma modifier/i),
      }),
    )
    const later = [3, 4].reduce<Character>(
      (character, classLevel) =>
        applyCharacterCommandResult(
          character,
          advanceClassLevel(character, cls, { ...gain, classLevel }, context(character)),
        ),
      trainedTarget,
    )
    const laterSlot = getManagedClassSpellSlots(later.classProgression[1]).find(
      (slot) => slot[1] === 'class-cantrip' && slot[3] === 4,
    )!
    const otherCantrip = applyCharacterCommandResult(
      later,
      setManagedClassSpellChoiceCommand(
        later,
        later.provenance,
        {
          slot: laterSlot,
          target: { name: 'Chill Touch', source },
          expected: null,
          expectedEmptyRevision: later.managedClassSpellRevision ?? 0,
          policy: 'default',
        },
        context(later).classChoices.spellContext,
      ),
    )
    const chosenReference = (character: Character) =>
      getCurrentEldritchAdepts(character, catalogs)[0]?.setup?.picks[0]?.reference
    expect(chosenReference(characterPersistenceSchema.parse(otherCantrip))).toBe(invocation)
    expect(() =>
      confirm(otherCantrip, {
        spellcastingAbility: 'wis',
        optionalFeatures: [invocation],
        optionalFeatureFollowUps: [{ parent: invocation, choices: ['Chill Touch|XPHB'] }],
      }),
    ).toThrow(/eligible Eldritch Invocation/)
    const backdated = structuredClone(otherCantrip)
    backdated.specialFeats![0].options!.optionalFeatureReplacements![0].followUp!.choices = [
      'Chill Touch|XPHB',
    ]
    expect(chosenReference(characterPersistenceSchema.parse(backdated))).toBe(armor)
  }, 15000)

  it('keeps a nonrepeatable Invocation owned by one current class or feat choice', () => {
    const actor = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['XPHB', 'TCE'],
      classProgression: [{ name: 'Warlock', source: 'XPHB', levels: 2 }],
      race: '',
      background: '',
    })
    const rules = filterCharacterGameData(gameData, actor)
    const catalogs = buildClassChoiceFeatureCatalogs(rules)
    const lookups = { ...buildGameDataLookups(rules), classChoiceFeatureCatalogs: catalogs }
    const feat = rules.feats.find(
      ({ name, source }) => name === 'Eldritch Adept' && source === 'TCE',
    )!
    const warlock = rules.classes.find(
      ({ name, source }) => name === 'Warlock' && source === 'XPHB',
    )!
    const selected = applyCharacterCommandResult(
      actor,
      replaceBonusFeatSelectionsCommand(actor, actor.provenance, [feat]),
    )
    const nativePool = getCharacterClassChoices(
      warlock,
      undefined,
      createOptionalClassFeatureActivity(actor, catalogs),
      catalogs,
    ).find(({ label }) => label === 'Eldritch Invocations')!
    const chooseClass = (character: Character, name: string) =>
      characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          character,
          applyClassChoiceSelectionWithGrantsCommand(
            character,
            character.provenance,
            nativePool,
            [{ entityType: 'optionalFeature', name, source: 'XPHB' }],
            { classes: rules.classes, catalogs, feats: rules.feats },
            undefined,
            '',
          ),
        ),
      )
    const chooseFeat = (character: Character, optionalFeatures: string[]) =>
      characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          character,
          confirmFeatOptionsCommand(
            character,
            { ...character.specialFeats![0], selectionKind: 'bonus' },
            {},
            { optionalFeatures, spellcastingAbility: 'wis' },
            { effectiveCharacter: character, feats: rules.feats, lookups, catalogs },
          ),
        ),
      )
    const printing = 'Pact of the Chain|XPHB'
    const classFirst = chooseClass(selected, 'Pact of the Chain')
    expect(
      getEldritchAdeptOptions(classFirst, feat, catalogs).map(({ reference }) => reference),
    ).not.toContain(printing)
    expect(() => chooseFeat(classFirst, [printing])).toThrow(/eligible Eldritch Invocation/)
    const featFirst = chooseFeat(selected, [printing])
    expect(() => chooseClass(featFirst, 'Pact of the Chain')).toThrow(/already have/)
    expect(
      chooseClass(featFirst, 'Armor of Shadows').classChoiceSelections?.[0].selected,
    ).toMatchObject([{ name: 'Armor of Shadows' }])
  }, 10000)

  it.each([
    '2014',
    '2024',
  ] as const)('grants a %s Pact benefit only to the exact chosen weapon', (edition) => {
    const revised = edition === '2024'
    const source = revised ? 'XPHB' : 'PHB'
    const dmg = revised ? 'XDMG' : 'DMG'
    const actor = makeCharacterFixture({
      originSystem: edition,
      allowedSources: [source, dmg, 'HotDQ', ...(!revised ? ['XGE', 'PaBTSO'] : [])],
      classProgression: [{ name: 'Warlock', source, levels: revised ? 1 : 3 }],
      abilityScores: {
        strength: 10,
        dexterity: 14,
        constitution: 12,
        intelligence: 10,
        wisdom: 10,
        charisma: 18,
      },
      equipment: [],
      race: '',
      background: '',
    })
    const rules = filterCharacterGameData(gameData, actor)
    const catalogs = buildClassChoiceFeatureCatalogs(rules)
    const lookups = { ...buildGameDataLookups(rules), classChoiceFeatureCatalogs: catalogs }
    const cls = rules.classes.find(
      ({ name, source: printing }) => name === 'Warlock' && source === printing,
    )!
    const choice = getCharacterClassChoices(
      cls,
      undefined,
      createOptionalClassFeatureActivity(actor, catalogs),
      catalogs,
    ).find(({ label }) => label === (revised ? 'Eldritch Invocations' : 'Pact Boon'))!
    const acquire = (character: Character) =>
      applyCharacterCommandResult(
        character,
        applyClassChoiceSelectionWithGrantsCommand(
          character,
          character.provenance,
          choice,
          [{ entityType: 'optionalFeature', name: 'Pact of the Blade', source }],
          { classes: rules.classes, catalogs },
          undefined,
          '',
        ),
      )
    const name = revised ? 'Rapier' : 'Longsword'
    const mundane = rules.itemsBase.find((item) => item.name === name && item.source === source)!
    const ranged = rules.items.find((item) => item.name === '+1 Longbow' && item.source === dmg)!
    const sentient = rules.items.find((item) => item.name === 'Blackrazor' && item.source === dmg)!
    const dragongleam = rules.items.find(
      ({ name, source }) => name === 'Dragongleam' && source === 'HotDQ',
    )!
    const defensiveStaff = !revised
      ? rules.items.find(({ name, source }) => name === 'Staff of Defense' && source === 'PaBTSO')!
      : undefined
    const inventory = applyCharacterCommandResult(
      actor,
      addManualEquipmentBatchCommand(actor, actor.provenance, [
        mundane,
        ranged,
        sentient,
        dragongleam,
        ...(defensiveStaff ? [defensiveStaff] : []),
      ]),
    )
    const saved = acquire({
      ...inventory,
      equipment: inventory.equipment.map((item) => ({ ...item, equipped: true })),
    })
    const [owner] = getCurrentPactWeaponOwners(saved, catalogs)
    const options = getPactWeaponOptions(saved, owner, catalogs)
    expect(options.forms.some((item) => item.name === 'Longbow')).toBe(false)
    expect(options.bonds.some(({ equipment }) => equipment.name === ranged.name)).toBe(true)
    expect(dragongleam.rarity).toBe('unknown (magic)')
    expect(options.bonds.some(({ printing }) => printing.name === dragongleam.name)).toBe(true)
    if (!revised)
      expect(options.bonds.some(({ equipment }) => equipment.name === 'Blackrazor')).toBe(false)
    const conjured = {
      kind: 'conjured' as const,
      owner: owner.id,
      weapon: `${name}|${source}`,
      ...(revised && { usePactAbility: true as const, damageType: 'R' }),
    }
    const selected = characterPersistenceSchema.parse({
      ...saved,
      ...setPactWeaponSelection(saved, catalogs, owner.id, undefined, conjured),
    })
    const actions = (character: Character) =>
      projectCharacterActions(
        createCharacterCalculationContext(character, lookups, gameData.lookups),
        lookups,
      ).filter(({ kind }) => kind === 'attack')
    const sameForm = actions(selected).filter((action) => action.name === name)
    expect(sameForm).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name, attackBonus: revised ? 2 : 0, proficient: false }),
        expect.objectContaining({ name, attackBonus: revised ? 6 : 2, proficient: true }),
      ]),
    )
    const conjuredAction = sameForm.find(({ proficient }) => proficient)!
    expect(conjuredAction.damage).toMatchObject([
      {
        bonus: revised ? 4 : 0,
        damageType: revised ? 'R' : mundane.dmgType,
      },
    ])
    if (revised) {
      expect(getRevisedWeaponMasterPool(saved, catalogs).some((item) => item.name === name)).toBe(
        false,
      )
      expect(
        getRevisedWeaponMasterPool(selected, catalogs).some((item) => item.name === name),
      ).toBe(true)
    }
    expect(
      createCharacterSheetViewModel(selected, gameData.lookups!, lookups).weaponRows,
    ).toContainEqual(expect.objectContaining({ name, attackBonus: revised ? '+6' : '+2' }))
    expect(() => setPactWeaponSelection(selected, catalogs, owner.id, undefined, conjured)).toThrow(
      /saved pact weapon changed/,
    )
    const bond = {
      owner: owner.id,
      kind: 'bonded' as const,
      equipmentId: saved.equipment[1].id,
      weapon: `${ranged.name}|${dmg}`,
    }
    const withDormantBond = {
      ...selected,
      pactWeapons: [conjured, { ...bond, owner: 'dormant-occurrence' }],
    }
    const bonded = characterPersistenceSchema.parse({
      ...withDormantBond,
      ...setPactWeaponSelection(withDormantBond, catalogs, owner.id, conjured, bond),
    })
    expect(bonded.pactWeapons).toEqual([bond])
    expect(actions(bonded).some(({ id }) => id === conjuredAction.id)).toBe(false)
    expect(actions(bonded).find(({ name }) => name === ranged.name)).toMatchObject({
      proficient: true,
    })
    const disabled = { ...bonded, allowedSources: [source, ...(!revised ? ['XGE'] : [])] }
    expect(actions(disabled).find(({ name }) => name === ranged.name)).toMatchObject({
      proficient: false,
    })
    expect(disabled.pactWeapons).toEqual(bonded.pactWeapons)
    const stacked = {
      ...saved,
      equipment: saved.equipment.map((item) =>
        item.id === bond.equipmentId ? { ...item, quantity: 2 } : item,
      ),
    }
    expect(() => setPactWeaponSelection(stacked, catalogs, owner.id, undefined, bond)).toThrow(
      /weapon permitted/,
    )
    const relinquished = applyCharacterCommandResult(
      bonded,
      applyClassChoiceSelectionWithGrantsCommand(bonded, bonded.provenance, choice, [], {
        classes: rules.classes,
        catalogs,
      }),
    )
    expect(relinquished.pactWeapons).toEqual([])
    expect(relinquished.equipment).toEqual(bonded.equipment)
    if (!revised) {
      const sheathed = {
        ...bonded,
        equipment: bonded.equipment.map((item) =>
          item.id === bond.equipmentId ? { ...item, equipped: false } : item,
        ),
      }
      expect(actions(sheathed).find(({ name }) => name === ranged.name)).toMatchObject({
        proficient: false,
      })
      const invocations = getCharacterClassChoices(
        cls,
        undefined,
        createOptionalClassFeatureActivity(bonded, catalogs),
        catalogs,
      ).find(({ label }) => label === 'Eldritch Invocations')!
      const upgraded = applyCharacterCommandResult(
        bonded,
        applyClassChoiceSelectionWithGrantsCommand(
          bonded,
          bonded.provenance,
          invocations,
          [{ entityType: 'optionalFeature', name: 'Improved Pact Weapon', source: 'XGE' }],
          { classes: rules.classes, catalogs },
        ),
      )
      const [upgradedOwner] = getCurrentPactWeaponOwners(upgraded, catalogs)
      expect(
        getPactWeaponOptions(upgraded, upgradedOwner, catalogs).forms.some(
          ({ name }) => name === 'Longbow',
        ),
      ).toBe(true)
      expect(actions(upgraded).find(({ name }) => name === ranged.name)?.attackBonus).toBe(
        actions(bonded).find(({ name }) => name === ranged.name)?.attackBonus,
      )
      const bow = { owner: owner.id, kind: 'conjured' as const, weapon: 'Longbow|PHB' }
      const newForm = {
        ...upgraded,
        ...setPactWeaponSelection(upgraded, catalogs, owner.id, bond, bow),
      }
      expect(actions(newForm).find(({ name }) => name === 'Longbow')).toMatchObject({
        proficient: true,
        attackBonus: 5,
        damage: [expect.objectContaining({ bonus: 3 })],
      })
      const dismissed = { ...bond, dismissed: true as const }
      const hidden = {
        ...bonded,
        ...setPactWeaponSelection(bonded, catalogs, owner.id, bond, dismissed),
      }
      expect(actions(hidden).some(({ name }) => name === ranged.name)).toBe(false)
      expect(
        actions({
          ...hidden,
          ...setPactWeaponSelection(hidden, catalogs, owner.id, dismissed, bond),
        }).find(({ name }) => name === ranged.name),
      ).toMatchObject({ proficient: true })
      const staff = saved.equipment.find(({ name }) => name === defensiveStaff?.name)!
      const staffBond = { ...bond, equipmentId: staff.id, weapon: `${staff.name}|${staff.source}` }
      const wielded = {
        ...bonded,
        ...setPactWeaponSelection(bonded, catalogs, owner.id, bond, staffBond),
        equipment: bonded.equipment.map((item) =>
          item.id === staff.id ? { ...item, attuned: true } : item,
        ),
      }
      const dismissedStaff = { ...staffBond, dismissed: true as const }
      const staffAway = {
        ...wielded,
        ...setPactWeaponSelection(wielded, catalogs, owner.id, staffBond, dismissedStaff),
      }
      const sheet = (character: Character) =>
        createCharacterSheetViewModel(character, gameData.lookups!, lookups)
      expect(sheet(wielded).effectiveArmorClass).toBe(sheet(staffAway).effectiveArmorClass + 1)
      expect(staffAway.equipment).toEqual(wielded.equipment)
    }
    const released = {
      ...bonded,
      ...setPactWeaponSelection(bonded, catalogs, owner.id, bond, undefined),
    }
    expect(released.equipment).toEqual(bonded.equipment)
    expect(actions(released).find(({ name }) => name === ranged.name)).toMatchObject({
      proficient: false,
    })
  }, 15000)

  it('learns and changes the revised Weapon Master property of a proficient base weapon', async () => {
    const source = 'XPHB'
    const actor = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: [source, 'XDMG'],
      background: '',
      race: '',
      equipment: [],
      classProgression: [{ name: 'Monk', source, levels: 4 }],
      proficiencies: { ...makeCharacterFixture().proficiencies, weapons: ['Simple weapons'] },
    })
    const catalog = filterCharacterGameData(gameData, actor)
    const makeLookups = (rules: GameData) => ({
      ...buildGameDataLookups(rules),
      featExpertiseFeats: rules.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(rules),
    })
    const lookups = makeLookups(catalog)
    const feat = catalog.feats.find((row) => row.name === 'Weapon Master' && row.source === source)!
    expect(deriveFeatOptionSteps(feat).map(({ kind }) => kind)).toContain('weaponMastery')
    const output = (character: Character, current = lookups) =>
      createCharacterSheetViewModel(character, gameData.lookups!, current)
    const picks = getRevisedWeaponMasterPool(actor, lookups.classChoiceFeatureCatalogs)
    expect(picks.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['Quarterstaff', 'Dagger']),
    )
    expect(picks.some(({ name }) => ['Greatsword', 'Staff', 'Wooden Staff'].includes(name))).toBe(
      false,
    )
    const selected = applyCharacterCommandResult(
      actor,
      replaceFeatSelectionsCommand(actor, actor.provenance, [
        {
          name: feat.name,
          source,
          className: 'Monk',
          classSource: source,
          classLevel: 4,
        },
      ]),
    )
    const target = { ...selected.feats[0], selectionKind: 'ordinary' as const }
    const equipped = applyCharacterCommandResult(
      selected,
      addManualEquipmentBatchCommand(selected, selected.provenance, [
        catalog.items.find(
          (row) => row.name === 'Quarterstaff of the Acrobat' && row.source === 'XDMG',
        )!,
        catalog.itemsBase.find((row) => row.name === 'Dagger' && row.source === source)!,
      ]),
    )
    const confirm = (character: Character, options: FeatOptionSelections) => {
      const expected = getSavedFeatOptions(character, character.provenance, target)
      const result = confirmFeatOptionsCommand(character, target, expected ?? {}, options, {
        effectiveCharacter: createCharacterCalculationContext(character, lookups, gameData.lookups)
          .character,
        feats: catalog.feats,
        spells: catalog.spells,
        catalogs: lookups.classChoiceFeatureCatalogs,
        lookups,
      })
      return characterPersistenceSchema.parse({
        ...applyCharacterCommandResult(character, result),
        history: appendCharacterHistory(
          character.history,
          captureFeatSetupHistory(result.featSetupChange),
        ),
      })
    }
    const legacy = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        equipped,
        commitFeatOptionsCommand(equipped, equipped.provenance, target, { abilityScore: 'dex' }),
      ),
    )
    const status = (character: Character) =>
      getFeatSetupStatus(
        character,
        character,
        target,
        catalog.feats,
        lookups.classChoiceFeatureCatalogs,
        lookups,
      )
    expect(status(legacy)).toMatchObject({ saved: true, sourceAvailable: true, complete: false })
    expect(() =>
      confirm(legacy, { abilityScore: 'dex', weaponMastery: `Greatsword|${source}` }),
    ).toThrow(/proficient/)
    const staff = confirm(legacy, { abilityScore: 'dex', weaponMastery: `Quarterstaff|${source}` })
    expect(
      characterPersistenceSchema.safeParse({
        ...staff,
        fixedFeatOptions: { 'alert|xphb': { weaponMastery: `Dagger|${source}` } },
      }).success,
    ).toBe(false)
    expect(
      characterPersistenceSchema.safeParse({
        ...staff,
        feats: [
          { ...staff.feats[0], options: { ...staff.feats[0].options, abilityScore: 'Dexterity' } },
        ],
      }).success,
    ).toBe(false)
    expect(status(staff).complete).toBe(true)
    expect(staff.proficiencies.weapons).toEqual(actor.proficiencies.weapons)
    expect(staff.feats[0].options).toEqual({
      abilityScore: 'dex',
      weaponMastery: `Quarterstaff|${source}`,
    })
    expect(output(staff).weaponRows).toContainEqual(
      expect.objectContaining({
        name: 'Quarterstaff of the Acrobat',
        notes: expect.stringContaining('Topple'),
      }),
    )
    expect(output(staff).weaponRows.find(({ name }) => name === 'Dagger')?.notes).not.toContain(
      'Nick',
    )
    const pdf = await PDFDocument.load(
      await generateTestCharacterSheet(output(staff), '2024-official'),
    )
    const fields = pdf
      .getForm()
      .getFields()
      .filter((field) => field instanceof PDFTextField)
    expect(fields.some((field) => field.getText()?.includes('Topple'))).toBe(true)
    expect(() =>
      confirm(staff, { abilityScore: 'str', weaponMastery: `Dagger|${source}` }),
    ).toThrow(/ability/)
    const dagger = confirm(staff, { abilityScore: 'dex', weaponMastery: `Dagger|${source}` })
    expect(output(dagger).weaponRows).toContainEqual(
      expect.objectContaining({
        name: 'Dagger',
        notes: expect.stringContaining('Nick'),
      }),
    )
    expect(
      output(dagger).weaponRows.find(({ name }) => name === 'Quarterstaff of the Acrobat')?.notes,
    ).not.toContain('Topple')
    expect(dagger.provenance.abilityBonuses).toEqual(staff.provenance.abilityBonuses)
    expect(dagger.history?.entries.filter(({ kind }) => kind === 'feat-setup')).toHaveLength(2)
    const withoutProficiency = {
      ...dagger,
      proficiencies: { ...dagger.proficiencies, weapons: [] },
    }
    expect(status(withoutProficiency).complete).toBe(false)
    expect(
      output(withoutProficiency).weaponRows.find(({ name }) => name === 'Dagger')?.notes,
    ).not.toContain('Nick')
    const withoutFeat = makeLookups({
      ...catalog,
      feats: catalog.feats.filter((row) => row !== feat),
    })
    expect(
      output(dagger, withoutFeat).weaponRows.find(({ name }) => name === 'Dagger')?.notes,
    ).not.toContain('Nick')
    expect(output(dagger).weaponRows.find(({ name }) => name === 'Dagger')?.notes).toContain('Nick')
    const fighter = catalog.classes.find((row) => row.name === 'Fighter' && row.source === source)!
    const fighterContext = createCharacterCalculationContext(dagger, lookups, gameData.lookups)
    const multiclass = applyCharacterCommandResult(
      dagger,
      advanceClassLevel(
        dagger,
        fighter,
        {
          className: fighter.name,
          classSource: source,
          classLevel: 1,
          hitDie: 10,
          dieResult: 6,
          method: 'average',
        },
        fighterContext,
      ),
    )
    const catalogs = lookups.classChoiceFeatureCatalogs
    const mastery = getCharacterClassChoices(
      fighter,
      undefined,
      createOptionalClassFeatureActivity(multiclass, catalogs),
      catalogs,
    ).find(({ optionFilter }) => optionFilter?.requiresMastery)!
    const overlap = applyCharacterCommandResult(
      multiclass,
      applyClassChoiceSelectionWithGrantsCommand(
        multiclass,
        multiclass.provenance,
        mastery,
        [{ entityType: 'item', name: 'Dagger', source }],
        { catalogs, classes: catalog.classes },
      ),
    )
    expect(
      output(overlap)
        .weaponRows.find(({ name }) => name === 'Dagger')
        ?.notes.match(/\bNick\b/g),
    ).toHaveLength(1)
    const retracted = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        overlap,
        replaceFeatSelectionsCommand(overlap, overlap.provenance, []),
      ),
    )
    expect(retracted.feats).toEqual([])
    expect(output(retracted).weaponRows.find(({ name }) => name === 'Dagger')?.notes).toContain(
      'Nick',
    )
  })

  it('keeps earned revised Magic Initiate copies independent and reserves the Sage list', async () => {
    const source = 'XPHB'
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: [source],
      race: '',
      background: '',
      classProgression: [{ name: 'Fighter', source, levels: 8 }],
    })
    const catalog = filterCharacterGameData(gameData, base)
    const lookups = {
      ...buildGameDataLookups(catalog),
      featExpertiseFeats: catalog.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(catalog),
    }
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Magic Initiate' && source === 'XPHB',
    )!
    const sage = catalog.backgrounds.find(
      ({ name, source }) => name === 'Sage' && source === 'XPHB',
    )!
    const scholar = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, sage, [], lookups.itemLookup),
    )
    expect(getRevisedMagicInitiateLists(scholar, feat, lookups)).toEqual([
      'Cleric Spells',
      'Druid Spells',
    ])
    const slot = (classLevel: number) => ({
      name: feat.name,
      source,
      className: 'Fighter',
      classSource: source,
      classLevel,
    })
    const select = (actor: Character, feats: Array<ReturnType<typeof slot>>) =>
      characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          actor,
          replaceFeatSelectionsCommand(actor, actor.provenance, feats),
        ),
      )
    const pending = select(scholar, [slot(4), slot(6)])
    expect(new Set(pending.feats.map(({ id }) => id)).size).toBe(2)
    expect(getRevisedMagicInitiateLists(pending, feat, lookups)).toEqual([])
    const context = (actor: Character) =>
      createCharacterCalculationContext(actor, lookups, gameData.lookups)
    const confirm = (actor: Character, target: FeatOptionTarget, options: FeatOptionSelections) => {
      const result = confirmFeatOptionsCommand(actor, target, {}, options, {
        effectiveCharacter: context(actor).character,
        feats: catalog.feats,
        spells: catalog.spells,
        catalogs: lookups.classChoiceFeatureCatalogs,
        lookups,
      })
      return characterPersistenceSchema.parse({
        ...applyCharacterCommandResult(actor, result),
        history: appendCharacterHistory(
          actor.history,
          captureFeatSetupHistory(result.featSetupChange),
        ),
      })
    }
    const first = { ...pending.feats[0], selectionKind: 'ordinary' as const }
    const second = { ...pending.feats[1], selectionKind: 'ordinary' as const }
    const fixed = { name: feat.name, source, fixedGrant: true, grantVariant: 'wizard' }
    const wizard: FeatOptionSelections = {
      spellcastingClass: 'Wizard Spells',
      spellcastingAbility: 'int',
      spells: ['Fire Bolt|XPHB', 'Mage Hand|XPHB', 'Magic Missile|XPHB'],
    }
    const druid: FeatOptionSelections = {
      spellcastingClass: 'Druid Spells',
      spellcastingAbility: 'wis',
      spells: ['Guidance|XPHB', 'Shillelagh|XPHB', 'Goodberry|XPHB'],
    }
    const cleric: FeatOptionSelections = {
      spellcastingClass: 'Cleric Spells',
      spellcastingAbility: 'cha',
      spells: ['Guidance|XPHB', 'Sacred Flame|XPHB', 'Bless|XPHB'],
    }
    expect(() => confirm(pending, first, wizard)).toThrow(/current spell list/)
    const withFirst = confirm(pending, first, druid)
    expect(() => confirm(withFirst, second, druid)).toThrow(/current spell list/)
    const refreshed = {
      ...lookups,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs({
        ...catalog,
        classFeatures: catalog.classFeatures.filter(
          ({ name, className, level }) =>
            name !== 'Ability Score Improvement' || className !== 'Fighter' || level !== 4,
        ),
      }),
    }
    expect(getRevisedMagicInitiateLists(withFirst, feat, refreshed, second)).toEqual([
      'Cleric Spells',
    ])
    const complete = confirm(confirm(withFirst, second, cleric), fixed, wizard)
    expect(select(complete, [slot(4), slot(6), slot(8)]).feats).toEqual(complete.feats)
    expect(
      replaceBonusFeatSelectionsCommand(complete, complete.provenance, [feat]).provenanceUpdate,
    ).toBe(complete.provenance)
    expect(
      context(complete).featCastings.map(({ profile }) => [
        profile.castingAbility,
        profile.preparedSpells[0],
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['wis', 'Goodberry|XPHB'],
        ['cha', 'Bless|XPHB'],
        ['int', 'Magic Missile|XPHB'],
      ]),
    )
    expect(complete.history?.entries.filter(({ kind }) => kind === 'feat-setup')).toEqual([
      expect.objectContaining({ slot: expect.objectContaining({ level: 4 }) }),
      expect.objectContaining({ slot: expect.objectContaining({ level: 6 }) }),
      expect.objectContaining({ owner: 'fixed:wizard' }),
    ])
    const sheet = createCharacterSheetViewModel(complete, gameData.lookups!, lookups)
    const pdf = await PDFDocument.load(await generateTestCharacterSheet(sheet, '2024-official'))
    const printed = pdf.getForm().getTextField('Text_60').getText() ?? ''
    for (const list of ['Cleric', 'Druid', 'Wizard'])
      expect(printed).toContain(`Magic Initiate (${list})`)
    const removed = select(complete, [slot(4)])
    expect(removed.feats[0].options).toEqual(complete.feats[0].options)
    expect(context(removed).featCastings.map(({ profile }) => profile.preparedSpells[0])).toEqual([
      'Goodberry|XPHB',
      'Magic Missile|XPHB',
    ])
    expect(removed.provenance.spells.bless).toBeUndefined()
    expect(removed.provenance.spells.guidance).toEqual([
      expect.objectContaining({ grantVariant: getFeatOptionSourceTag(first).grantVariant }),
    ])
    const userWizard = select(base, [slot(4)])
    const withWizard = confirm(
      userWizard,
      { ...userWizard.feats[0], selectionKind: 'ordinary' },
      wizard,
    )
    expect(() =>
      applyBackgroundSelectionCommand(
        withWizard,
        withWizard.provenance,
        sage,
        [],
        lookups.itemLookup,
      ),
    ).toThrow(/background grants a Magic Initiate list that conflicts/)
    const human = catalog.races.find(({ name, source }) => name === 'Human' && source === 'XPHB')!
    const humanSage = applyCharacterCommandResult(
      scholar,
      applyRaceSelectionCommand(scholar, scholar.provenance, human, undefined, 0, () => []),
    )
    const choice = humanSage.provenance.choices.find(
      ({ domain, sourceTag }) => domain === 'feats' && sourceTag.sourceName === 'Human',
    )!
    const humanInitiate = applyCharacterCommandResult(
      humanSage,
      resolveFeatChoiceCommand(
        humanSage,
        humanSage.provenance,
        choice.id,
        feat,
        resolveCurrentOriginFeatChoicePool(
          catalog.feats,
          choice,
          humanSage,
          catalog.backgrounds,
          catalog.races,
        ).exactOptionPool,
      ),
    )
    const sameLists = select(humanInitiate, [slot(4)])
    const racial = { name: feat.name, source, provenanceChoiceId: choice.id }
    expect(getRevisedMagicInitiateLists(sameLists, feat, lookups)).toEqual([])
    expect(getRevisedMagicInitiateLists(sameLists, feat, lookups, racial)).toEqual([
      'Cleric Spells',
      'Druid Spells',
    ])
    expect(context(confirm(sameLists, racial, cleric)).featCastings[0]?.profile.label).toBe(
      'Magic Initiate (Cleric)',
    )
  })

  it('replays a revised Human Versatile choice through Creator with the current exact source', () => {
    const source = 'WoW'
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['XPHB', source, 'BMT'],
      race: '',
      background: '',
      classProgression: [],
    })
    const catalog = filterCharacterGameData(gameData, base)
    const lookups = buildGameDataLookups(catalog)
    const human = catalog.races.find((race) => race.name === 'Human' && race.source === source)!
    const before = applyCharacterCommandResult(
      base,
      applyRaceSelectionCommand(base, base.provenance, human, undefined, 0, () => []),
    )
    const choice = before.provenance.choices.find(({ domain }) => domain === 'feats')!
    const pool = (race = human) =>
      resolveCurrentOriginFeatChoicePool(catalog.feats, choice, before, [], [race])
    const magic = pool().eligibleFeats.find(
      ({ name, source }) => name === 'Magic Initiate' && source === 'XPHB',
    )!
    expect(pool().eligibleFeats.some(({ name }) => name === 'Ritual Caster')).toBe(false)
    expect(pool({ ...human, feats: [{ any: 1 }] }).eligibleFeats).toEqual([])
    expect(
      resolveCurrentOriginFeatChoicePool(catalog.feats, choice, before, [], []).eligibleFeats,
    ).toEqual([])
    const result = resolveFeatChoiceCommand(
      before,
      before.provenance,
      choice.id,
      magic,
      pool().exactOptionPool,
    )
    const selected = applyCharacterCommandResult(before, result)
    const criminal = catalog.backgrounds.find(
      ({ name, source }) => name === 'Criminal' && source === 'XPHB',
    )!
    const alert = pool().eligibleFeats.find(
      ({ name, source }) => name === 'Alert' && source === 'XPHB',
    )!
    const withCriminal = applyCharacterCommandResult(
      before,
      applyBackgroundSelectionCommand(before, before.provenance, criminal, [], lookups.itemLookup),
    )
    expect(
      resolveCurrentOriginFeatChoicePool(catalog.feats, choice, withCriminal, catalog.backgrounds, [
        human,
      ]).eligibleFeats,
    ).not.toContain(alert)
    const humanAlert = applyCharacterCommandResult(
      before,
      resolveFeatChoiceCommand(before, before.provenance, choice.id, alert, pool().exactOptionPool),
    )
    expect(() =>
      applyBackgroundSelectionCommand(
        humanAlert,
        humanAlert.provenance,
        criminal,
        [],
        lookups.itemLookup,
      ),
    ).toThrow(/already selected for Human/)
    const rewarded = catalog.backgrounds.find(
      ({ name, source }) => name === 'Rewarded' && source === 'BMT',
    )!
    const lucky = pool().eligibleFeats.find(
      ({ name, source }) => name === 'Lucky' && source === 'XPHB',
    )!
    const humanLucky = applyCharacterCommandResult(
      before,
      resolveFeatChoiceCommand(before, before.provenance, choice.id, lucky, pool().exactOptionPool),
    )
    const withReward = applyCharacterCommandResult(
      humanLucky,
      applyBackgroundSelectionCommand(
        humanLucky,
        humanLucky.provenance,
        rewarded,
        [],
        lookups.itemLookup,
      ),
    )
    const rewardChoice = withReward.provenance.choices.find(
      ({ domain, sourceTag }) => domain === 'feats' && sourceTag.sourceType === 'background',
    )!
    const rewardPool = resolveCurrentOriginFeatChoicePool(
      catalog.feats,
      rewardChoice,
      withReward,
      catalog.backgrounds,
      [human],
    )
    expect(rewardPool.eligibleFeats).not.toContain(lucky)
    expect(rewardPool.eligibleFeats.length).toBeGreaterThan(0)
    expect(
      resolveFeatChoiceCommand(
        withReward,
        withReward.provenance,
        rewardChoice.id,
        lucky,
        rewardPool.exactOptionPool,
      ).provenanceUpdate,
    ).toBe(withReward.provenance)
    const context = {
      feats: catalog.feats,
      spells: catalog.spells,
      lookups,
      languageRules: catalog,
      toolPools: { tool: [], "artisan's tools": [], 'musical instrument': [], 'gaming set': [] },
      effectiveCharacter: (character: Character) => character,
    }
    const replay = (parentRace: Race5e) =>
      synchronizeCreatorRaceChoices(
        before,
        selected,
        before,
        {
          parentRace,
          mergedRace: parentRace,
          subraceData: undefined,
          subraceIsNested: false,
        },
        context,
      )
    const reopened = characterPersistenceSchema.parse(replay(human))
    expect(reopened.provenance.choices).toContainEqual(
      expect.objectContaining({
        id: choice.id,
        optionPool: ['category:O'],
        selectedRefs: [{ name: magic.name, source: magic.source }],
      }),
    )
    expect(() => replay({ ...human, feats: [] })).toThrow(/Review the Human Origin feat/)
    expect(
      characterPersistenceSchema.safeParse({
        ...reopened,
        provenance: { ...reopened.provenance, feats: {} },
      }).success,
    ).toBe(false)
  })

  it('binds an inherited feat spell list to one earned predecessor and exchanges a spell at its authored rank', async () => {
    const source = 'XPHB'
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: [source, 'AU'],
      race: '',
      background: '',
      classProgression: [{ name: 'Fighter', source, levels: 4 }],
    })
    const catalog = filterCharacterGameData(gameData, base)
    const catalogs = buildClassChoiceFeatureCatalogs(catalog)
    const lookups = {
      ...buildGameDataLookups(catalog),
      featExpertiseFeats: catalog.feats,
      classChoiceFeatureCatalogs: catalogs,
    }
    const fighter = catalog.classes.find((row) => row.name === 'Fighter' && row.source === source)!
    const magic = catalog.feats.find(
      (row) => row.name === 'Magic Initiate' && row.source === source,
    )!
    const connoisseur = catalog.feats.find(
      (row) => row.name === 'Magic Connoisseur' && row.source === 'AU',
    )!
    const sage = catalog.backgrounds.find((row) => row.name === 'Sage' && row.source === source)!
    const rule = getCoreFeatSpellRule(connoisseur)
    if (rule?.kind !== 'inherited-list')
      throw new Error('Expected the source-derived inherited list.')
    const calculate = (actor: Character) =>
      createCharacterCalculationContext(actor, lookups, gameData.lookups)
    const configure = (actor: Character, target: FeatOptionTarget, choices: FeatOptionSelections) =>
      applyCharacterCommandResult(
        actor,
        confirmFeatOptionsCommand(
          actor,
          target,
          getSavedFeatOptions(actor, actor.provenance, target) ?? {},
          choices,
          {
            effectiveCharacter: calculate(actor).character,
            feats: catalog.feats,
            spells: catalog.spells,
            lookups,
            catalogs,
          },
        ),
      )
    const gain = (
      actor: Character,
      level: number,
      changes: Parameters<typeof advanceClassLevel>[6] = [],
    ) =>
      applyCharacterCommandResult(
        actor,
        advanceClassLevel(
          actor,
          fighter,
          {
            className: fighter.name,
            classSource: source,
            classLevel: level,
            hitDie: 10,
            dieResult: 6,
            method: 'average',
          },
          calculate(actor),
          undefined,
          undefined,
          changes,
        ),
      )
    const scholar = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, sage, [], lookups.itemLookup),
    )
    const parentTarget = {
      name: magic.name,
      source,
      className: fighter.name,
      classSource: source,
      classLevel: 4,
    }
    const selected = applyCharacterCommandResult(
      scholar,
      replaceFeatSelectionsCommand(scholar, scholar.provenance, [parentTarget]),
    )
    const druid = configure(
      selected,
      { ...selected.feats[0], selectionKind: 'ordinary' },
      {
        spellcastingClass: 'Druid Spells',
        spellcastingAbility: 'wis',
        spells: ['Druidcraft|XPHB', 'Guidance|XPHB', 'Goodberry|XPHB'],
      },
    )
    const both = configure(
      druid,
      { name: magic.name, source, fixedGrant: true, grantVariant: 'wizard' },
      {
        spellcastingClass: 'Wizard Spells',
        spellcastingAbility: 'cha',
        spells: ['Fire Bolt|XPHB', 'Mage Hand|XPHB', 'Magic Missile|XPHB'],
      },
    )
    const sixth = gain(gain(both, 5), 6)
    const earned = applyCharacterCommandResult(
      sixth,
      replaceFeatSelectionsCommand(sixth, sixth.provenance, [
        ...sixth.feats,
        {
          name: connoisseur.name,
          source: connoisseur.source,
          className: fighter.name,
          classSource: source,
          classLevel: 6,
        },
      ]),
    )
    const target = {
      ...earned.feats.find((row) => row.name === connoisseur.name)!,
      selectionKind: 'ordinary' as const,
    }
    const parents = getInheritedFeatSpellListSources(earned, rule, lookups, target)
    expect(parents.map(({ list }) => list.name).sort()).toEqual(['Druid', 'Wizard'])
    const choices = {
      spellListOwner: parents.find(({ list }) => list.name === 'Druid')!.focusKey,
      spellcastingClass: 'Druid Spells',
      abilityScore: 'int',
      spells: ['Entangle|XPHB', 'Moonbeam|XPHB'],
    }
    expect(() =>
      configure(earned, target, { ...choices, spells: ['Shield|XPHB', 'Moonbeam|XPHB'] }),
    ).toThrow()
    expect(() =>
      configure(earned, target, { ...choices, spells: ['Entangle|XPHB', 'Goodberry|XPHB'] }),
    ).toThrow()
    const configured = characterPersistenceSchema.parse(configure(earned, target, choices))
    const casting = (actor: Character) =>
      calculate(actor).featCastings.find(({ profile }) =>
        profile.label.startsWith('Magic Connoisseur'),
      )
    expect(casting(configured)).toMatchObject({
      profile: { castingAbility: 'wis', preparedSpells: choices.spells },
      spellUses: choices.spells.map((reference) => ({
        reference,
        allowsSpellSlots: true,
        note: expect.stringMatching(/once per long rest/i),
      })),
    })
    expect(calculate(configured).abilityScores.total.intelligence).toBe(
      calculate(earned).abilityScores.total.intelligence + 1,
    )
    const option = getFeatLevelUpReplacementChoices(configured, lookups).find(({ label }) =>
      label.startsWith('Magic Connoisseur'),
    )!
    expect(option.groups.map(({ spellLevel }) => spellLevel)).toEqual([1, 2])
    const request = { ownerKey: option.focusKey, from: 'Moonbeam|XPHB', to: 'Spike Growth|XPHB' }
    expect(() => gain(configured, 7, [{ ...request, to: 'Cure Wounds|XPHB' }])).toThrow()
    const leveled = gain(configured, 7, [request])
    const changes = captureProgressionHistory(configured, leveled)
    expect(changes).toContainEqual(
      expect.objectContaining({
        kind: 'feat-setup',
        before: { spells: ['Moonbeam|XPHB'] },
        after: { spells: ['Spike Growth|XPHB'] },
      }),
    )
    const advanced = characterPersistenceSchema.parse({
      ...leveled,
      history: appendCharacterHistory(configured.history, changes),
    })
    const malformed = structuredClone(advanced)
    const malformedOptions = malformed.feats.find(({ name }) => name === connoisseur.name)!.options!
    const savedOwner = malformedOptions.spellListOwner
    malformedOptions.spellListOwner = 'bogus'
    expect(characterPersistenceSchema.safeParse(malformed).success).toBe(false)
    malformedOptions.spellListOwner = savedOwner
    malformedOptions.featSpellReplacements![0].spellLevel = 9
    expect(characterPersistenceSchema.safeParse(malformed).success).toBe(false)
    const changed = ['Entangle|XPHB', 'Spike Growth|XPHB']
    expect(casting(advanced)?.profile.preparedSpells).toEqual(changed)
    expect(
      getFeatSetupStatus(
        advanced,
        calculate(advanced).character,
        target,
        catalog.feats,
        catalogs,
        lookups,
      ),
    ).toMatchObject({ currentSelections: { spells: changed } })
    const unavailableParentCantrip = {
      ...lookups,
      spellsByKey: Object.fromEntries(
        Object.entries(lookups.spellsByKey ?? {}).filter(
          ([, spell]) => spell.name !== 'Druidcraft',
        ),
      ),
    }
    expect(
      createCharacterCalculationContext(
        advanced,
        unavailableParentCantrip,
        gameData.lookups,
      ).featCastings.find(({ profile }) => profile.label.startsWith('Magic Connoisseur'))?.profile
        .preparedSpells,
    ).toEqual(changed)
    const sheet = createCharacterSheetViewModel(advanced, gameData.lookups!, lookups)
    expect(sheet.spellRows).toContainEqual(
      expect.objectContaining({ name: 'Spike Growth', prepared: true }),
    )
    const official = await PDFDocument.load(
      await generateTestCharacterSheet(sheet, '2024-official'),
    )
    const printed = official
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
    expect(printed).toEqual(expect.arrayContaining(['Entangle', 'Spike Growth']))
    expect(printed).not.toContain('Moonbeam')
    const improved = characterPersistenceSchema.parse(
      configure(advanced, target, { ...choices, abilityScore: 'cha' }),
    )
    expect(casting(improved)?.profile.preparedSpells).toEqual(changed)
    const withdrawn = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        improved,
        replaceFeatSelectionsCommand(
          improved,
          improved.provenance,
          improved.feats.filter(({ name }) => name !== magic.name),
        ),
      ),
    )
    expect(casting(withdrawn)).toBeUndefined()
    expect(
      calculate(withdrawn).featCastings.some(
        ({ profile }) => profile.label === 'Magic Initiate (Wizard)',
      ),
    ).toBe(true)
    expect(calculate(improved).abilityScores.total.charisma).toBe(
      calculate(withdrawn).abilityScores.total.charisma + 1,
    )
    const rogue = catalog.classes.find((row) => row.name === 'Rogue' && row.source === source)!
    const withRogue = [1, 2, 3, 4].reduce<Character>(
      (actor, level) =>
        applyCharacterCommandResult(
          actor,
          advanceClassLevel(
            actor,
            rogue,
            {
              className: rogue.name,
              classSource: source,
              classLevel: level,
              hitDie: 8,
              dieResult: 5,
              method: 'average',
            },
            calculate(actor),
          ),
        ),
      { ...configured, hitPointGains: undefined },
    )
    const laterParent = applyCharacterCommandResult(
      withRogue,
      replaceFeatSelectionsCommand(withRogue, withRogue.provenance, [
        ...withRogue.feats,
        {
          ...parentTarget,
          className: rogue.name,
        },
      ]),
    )
    const cleric = configure(
      laterParent,
      {
        ...laterParent.feats.find((entry) => entry.className === rogue.name)!,
        selectionKind: 'ordinary',
      },
      {
        spellcastingClass: 'Cleric Spells',
        spellcastingAbility: 'int',
        spells: ['Guidance|XPHB', 'Sacred Flame|XPHB', 'Bless|XPHB'],
      },
    )
    const alias = { ...target, className: ' fighter ', classSource: 'xphb' }
    expect(
      getInheritedFeatSpellListSources(cleric, rule, lookups, alias)
        .map(({ list }) => list.name)
        .sort(),
    ).toEqual(['Druid', 'Wizard'])
    const lowered = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        advanced,
        applyLevelDown(advanced, advanced.provenance, calculate(advanced), fighter),
      ),
    )
    expect(casting(lowered)?.profile.preparedSpells).toEqual(choices.spells)
  }, 20000)

  it('validates same-rank revised Magic Initiate replacements per owner and actual gain', () => {
    const source = 'XPHB'
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: [source],
      race: '',
      background: '',
      classProgression: [{ name: 'Fighter', source, levels: 4 }],
    })
    const catalog = filterCharacterGameData(gameData, base)
    const lookups = {
      ...buildGameDataLookups(catalog),
      featExpertiseFeats: catalog.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(catalog),
    }
    const magic = catalog.feats.find(
      ({ name, source }) => name === 'Magic Initiate' && source === 'XPHB',
    )!
    const fighter = catalog.classes.find(
      ({ name, source }) => name === 'Fighter' && source === 'XPHB',
    )!
    const sage = catalog.backgrounds.find(
      ({ name, source }) => name === 'Sage' && source === 'XPHB',
    )!
    const calculate = (actor: Character, current = lookups) =>
      createCharacterCalculationContext(actor, current, gameData.lookups)
    const scholar = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, sage, [], lookups.itemLookup),
    )
    const owner = {
      name: magic.name,
      source,
      className: 'Fighter',
      classSource: source,
      classLevel: 4,
    }
    const selected = applyCharacterCommandResult(
      scholar,
      replaceFeatSelectionsCommand(scholar, scholar.provenance, [owner]),
    )
    const configure = (actor: Character, target: FeatOptionTarget, picks: FeatOptionSelections) =>
      applyCharacterCommandResult(
        actor,
        confirmFeatOptionsCommand(actor, target, {}, picks, {
          feats: catalog.feats,
          spells: catalog.spells,
          lookups,
          catalogs: lookups.classChoiceFeatureCatalogs,
          effectiveCharacter: calculate(actor).character,
        }),
      )
    const druid = configure(
      selected,
      { ...selected.feats[0], selectionKind: 'ordinary' },
      {
        spellcastingClass: 'Druid Spells',
        spellcastingAbility: 'wis',
        spells: ['Druidcraft|XPHB', 'Guidance|XPHB', 'Goodberry|XPHB'],
      },
    )
    const trained = configure(
      druid,
      { name: magic.name, source, fixedGrant: true, grantVariant: 'wizard' },
      {
        spellcastingClass: 'Wizard Spells',
        spellcastingAbility: 'cha',
        spells: ['Fire Bolt|XPHB', 'Mage Hand|XPHB', 'Magic Missile|XPHB'],
      },
    )
    const options = getMagicInitiateReplacementChoices(trained, lookups)
    const druidChoice = options.find(({ list }) => list === 'Druid')!
    const wizardChoice = options.find(({ list }) => list === 'Wizard')!
    const cantrip = {
      ownerKey: druidChoice.focusKey,
      from: 'Druidcraft|XPHB',
      to: 'Shillelagh|XPHB',
    }
    const spell = { ownerKey: wizardChoice.focusKey, from: 'Magic Missile|XPHB', to: 'Shield|XPHB' }
    const gain = (actor: Character, level: number, changes: (typeof cantrip)[] = []) => {
      const leveled = applyCharacterCommandResult(
        actor,
        advanceClassLevel(
          actor,
          fighter,
          {
            className: 'Fighter',
            classSource: source,
            classLevel: level,
            hitDie: 10,
            dieResult: 6,
            method: 'average',
          },
          calculate(actor),
          undefined,
          undefined,
          changes,
        ),
      )
      return characterPersistenceSchema.parse({
        ...leveled,
        history: appendCharacterHistory(actor.history, captureProgressionHistory(actor, leveled)),
      })
    }
    expect(() => gain(trained, 5, [{ ...cantrip, to: 'Entangle|XPHB' }])).toThrow(/same level/)
    expect(() => gain(trained, 5, [cantrip, cantrip])).toThrow(/at most one spell/)
    expect(() => gain(trained, 6, [cantrip])).toThrow(/exactly one/)
    const fifth = gain(trained, 5, [cantrip, spell])
    expect(characterPersistenceSchema.safeParse({ ...fifth, hitPointGains: [] }).success).toBe(
      false,
    )
    const [fifthGain] = fifth.hitPointGains!
    for (const invalidHistory of [
      [{ ...fifthGain, characterLevel: 7 }],
      [fifthGain, fifthGain],
      [fifthGain, { ...fifthGain, className: 'Rogue', classLevel: 1 }],
    ]) {
      expect(
        characterPersistenceSchema.safeParse({ ...fifth, hitPointGains: invalidHistory }).success,
      ).toBe(false)
    }
    const [gainedFeat] = fifth.feats
    const [replacement] = gainedFeat.options!.magicInitiateReplacements!
    for (const invalidReplacement of [
      { ...replacement, to: 'Guidance|PHB' },
      { ...replacement, classLevel: 3 },
      { ...replacement, classLevel: 7 },
    ]) {
      const hitPointGains = [fifthGain]
      if (invalidReplacement.classLevel !== 5) {
        hitPointGains.push({
          ...fifthGain,
          classLevel: invalidReplacement.classLevel,
          characterLevel: invalidReplacement.classLevel,
        })
      }
      expect(
        characterPersistenceSchema.safeParse({
          ...fifth,
          hitPointGains,
          feats: [
            {
              ...gainedFeat,
              options: { ...gainedFeat.options, magicInitiateReplacements: [invalidReplacement] },
            },
          ],
        }).success,
      ).toBe(false)
    }
    const rogue = catalog.classes.find((row) => row.name === 'Rogue' && row.source === source)!
    const multiclass = applyCharacterCommandResult(
      trained,
      advanceClassLevel(
        trained,
        rogue,
        {
          className: rogue.name,
          classSource: source,
          classLevel: 1,
          hitDie: 8,
          dieResult: 5,
          method: 'average',
        },
        calculate(trained),
        undefined,
        undefined,
        [cantrip],
      ),
    )
    expect(characterPersistenceSchema.safeParse(multiclass).success).toBe(true)
    const priorAcquisition = {
      ...multiclass,
      classProgression: [
        ...trained.classProgression,
        { name: 'Rogue', source, levels: 2 },
        { name: 'Wizard', source, levels: 1 },
      ],
      hitPointGains: [
        { ...fifthGain, classLevel: 3, characterLevel: 5 },
        { ...multiclass.hitPointGains![0], classLevel: 2, characterLevel: 6 },
      ],
      feats: [
        {
          ...gainedFeat,
          options: {
            ...gainedFeat.options,
            magicInitiateReplacements: [{ ...replacement, className: 'Rogue', classLevel: 2 }],
          },
        },
      ],
    }
    expect(characterPersistenceSchema.safeParse(priorAcquisition).success).toBe(false)
    const sparse = gain(
      {
        ...multiclass,
        hitPointGains: [
          { ...fifthGain, classLevel: 2, characterLevel: 2 },
          ...multiclass.hitPointGains!,
        ],
      },
      5,
      [{ ...cantrip, from: 'Guidance|XPHB', to: 'Thorn Whip|XPHB' }],
    )
    const sparseLowered = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        sparse,
        applyLevelDown(sparse, sparse.provenance, calculate(sparse), rogue),
      ),
    )
    expect(
      sparseLowered.hitPointGains?.map(({ classLevel, characterLevel }) => [
        classLevel,
        characterLevel,
      ]),
    ).toEqual([
      [2, 2],
      [5, 5],
    ])
    expect(sparseLowered.feats[0].options?.magicInitiateReplacements?.map(({ to }) => to)).toEqual([
      'Thorn Whip|XPHB',
    ])
    expect(
      characterPersistenceSchema.safeParse({
        ...multiclass,
        hitPointGains: multiclass.hitPointGains?.map((row) => ({ ...row, characterLevel: 3 })),
      }).success,
    ).toBe(false)
    const multiclassWithTwoSwaps = gain(gain(multiclass, 5), 6, [
      { ...cantrip, from: 'Shillelagh|XPHB', to: 'Thorn Whip|XPHB' },
    ])
    expect(
      characterPersistenceSchema.safeParse({
        ...multiclassWithTwoSwaps,
        hitPointGains: multiclassWithTwoSwaps.hitPointGains?.map((row) =>
          row.className === 'Fighter' ? { ...row, characterLevel: 13 - row.characterLevel } : row,
        ),
      }).success,
    ).toBe(false)
    expect(fifth.feats[0].options?.spells).toEqual(trained.feats[0].options?.spells)
    expect(fifth.history?.entries.filter(({ kind }) => kind === 'feat-setup')).toHaveLength(2)
    const casting = (actor: Character) =>
      calculate(actor).featCastings.map(({ profile }) => ({
        ability: profile.castingAbility,
        cantrips: profile.cantrips,
        prepared: profile.preparedSpells,
      }))
    expect(casting(fifth)).toEqual([
      {
        ability: 'wis',
        cantrips: ['Shillelagh|XPHB', 'Guidance|XPHB'],
        prepared: ['Goodberry|XPHB'],
      },
      { ability: 'cha', cantrips: ['Fire Bolt|XPHB', 'Mage Hand|XPHB'], prepared: ['Shield|XPHB'] },
    ])
    const withoutShield = {
      ...lookups,
      spellsByKey: buildGameDataLookups({
        ...catalog,
        spells: catalog.spells.filter(({ name, source }) => name !== 'Shield' || source !== 'XPHB'),
      }).spellsByKey,
    }
    expect(
      calculate(fifth, withoutShield).featCastings.map(({ profile }) => profile.preparedSpells[0]),
    ).toEqual(['Goodberry|XPHB', 'Magic Missile|XPHB'])
    const withRevisedShield = {
      ...lookups,
      spellsByKey: buildGameDataLookups({
        ...catalog,
        spells: catalog.spells.map((row) =>
          row.name === 'Shield' && row.source === 'XPHB' ? { ...row, level: 2 } : row,
        ),
      }).spellsByKey,
    }
    expect(
      calculate(fifth, withRevisedShield).featCastings.map(
        ({ profile }) => profile.preparedSpells[0],
      ),
    ).toEqual(['Goodberry|XPHB', 'Magic Missile|XPHB'])
    expect(
      getMagicInitiateReplacementChoices(fifth, withRevisedShield).map(({ list }) => list),
    ).toEqual(['Druid'])
    const sixth = gain(fifth, 6, [{ ...cantrip, from: 'Goodberry|XPHB', to: 'Entangle|XPHB' }])
    expect(casting(sixth)[0].prepared).toEqual(['Entangle|XPHB'])
    const lowered = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        sixth,
        applyLevelDown(sixth, sixth.provenance, calculate(sixth), fighter),
      ),
    )
    expect(casting(lowered)).toEqual(casting(fifth))
    expect(casting(gain(lowered, 6))).toEqual(casting(fifth))
  })

  it('offers one sourced feat or Dark Gift per revised background and projects the saved choice', async () => {
    const owners = [
      ['Haunted One', 'RHW', 'Survivor'],
      ['Investigator', 'RHW', 'Sharp Eye'],
      ['Discredited Neural Tuner', 'PL', 'Gathered Whispers'],
      ['Fabricated Mind', 'PL', 'Echoing Soul'],
      ['Mutated Commuter', 'PL', 'Aberrant Anatomy'],
      ['Reconstructed Runaway', 'PL', 'Symbiotic Being'],
    ] as const
    const allowedSources = ['XPHB', 'RHW', 'PL']
    const current = (sources = allowedSources) =>
      filterCharacterGameData(gameData, { allowedSources: sources, originSystem: '2024' })
    const catalog = current()
    const base = makeCharacterFixture({
      originSystem: '2024',
      background: '',
      backgroundSource: undefined,
      allowedSources,
    })
    const start = (name: string, source: string) => {
      const background = catalog.backgrounds.find(
        (row) => row.name === name && row.source === source,
      )!
      return applyCharacterCommandResult(
        base,
        applyBackgroundSelectionCommand(base, base.provenance, background, ['b'], new Map()),
      )
    }
    const slot = (character: Character) => {
      const choices = character.provenance.choices.filter(
        (row) => row.domain === 'feats' && row.sourceTag.sourceType === 'background',
      )
      expect(choices).toHaveLength(1)
      return choices[0]
    }
    const pool = (character: Character, rules = catalog) =>
      resolveCurrentOriginFeatChoicePool(rules.feats, slot(character), character, rules.backgrounds)
    const darkGifts = catalog.feats.filter((feat) => feat.category === 'DG').map(({ name }) => name)
    expect(darkGifts).toHaveLength(9)
    for (const [name, source, exact] of owners) {
      const character = start(name, source)
      expect(slot(character)).toMatchObject({
        chooseCount: 1,
        selected: [],
        sourceTag: { sourceName: name, sourceRef: source },
        optionPool: expect.arrayContaining(['category:DG']),
      })
      expect(
        Object.values(character.provenance.feats)
          .flat()
          .some((grant) => grant.sourceType === 'background'),
      ).toBe(false)
      expect(
        pool(character)
          .eligibleFeats.map((feat) => feat.name)
          .sort(),
      ).toEqual([...new Set([exact, ...darkGifts])].sort())
    }

    const categoryOnly = start('Spirit Medium', 'RHW')
    expect(slot(categoryOnly).optionPool).toEqual(['category:DG'])
    expect(
      pool(categoryOnly)
        .eligibleFeats.map(({ name }) => name)
        .sort(),
    ).toEqual(darkGifts.sort())

    const haunted = start('Haunted One', 'RHW')
    const choose = (character: Character, name: string) => {
      const result = resolveFeatChoiceCommand(
        character,
        character.provenance,
        slot(character).id,
        { name, source: 'RHW' },
        pool(character).exactOptionPool,
      )
      return characterPersistenceSchema.parse(
        JSON.parse(JSON.stringify(applyCharacterCommandResult(character, result))),
      )
    }
    expect(
      resolveFeatChoiceCommand(haunted, haunted.provenance, slot(haunted).id, {
        name: 'Survivor',
        source: 'RHW',
      }).provenanceUpdate,
    ).toBe(haunted.provenance)
    const named = choose(haunted, 'Survivor')
    expect(slot(named).selectedRefs).toEqual([{ name: 'Survivor', source: 'RHW' }])
    const anatomy = choose(start('Mutated Commuter', 'PL'), 'Aberrant Anatomy')
    const anatomySkill = (character: Character, rules = catalog) =>
      createCharacterSheetViewModel(
        character,
        gameData.lookups!,
        buildGameDataLookups(rules),
      ).skillByName.get('perception')
    expect(anatomySkill(anatomy)).toMatchObject({ proficient: true, expertise: true })
    expect(anatomySkill(anatomy, current(['XPHB', 'RHW']))).toMatchObject({
      proficient: false,
      expertise: false,
    })
    expect(anatomySkill(choose(anatomy, 'Touch of Death'))).toMatchObject({ expertise: false })
    expect(anatomySkill(anatomy)).toMatchObject({ expertise: true })

    const echoingSoul = choose(start('Fabricated Mind', 'PL'), 'Echoing Soul')
    const echoingSoulData = catalog.feats.find(({ name }) => name === 'Echoing Soul')!
    expect(deriveFeatOptionSteps(echoingSoulData)).toEqual([
      expect.objectContaining({ kind: 'proficiency', domain: 'skills', count: 2 }),
      expect.objectContaining({ kind: 'proficiency', domain: 'languages', count: 1 }),
      expect.objectContaining({ kind: 'expertise' }),
    ])
    const echoCatalogs = buildClassChoiceFeatureCatalogs(catalog)
    const echoAuthority = { feats: catalog.feats, classes: catalog.classes, catalogs: echoCatalogs }
    const echoModel = getSkillExpertiseChoices(echoingSoul, echoAuthority)
    const echoTarget = { ...echoingSoulData, provenanceChoiceId: slot(echoingSoul).id }
    const echoSetup = confirmFeatOptionsCommand(
      echoingSoul,
      echoTarget,
      {},
      {
        skills: ['nature', 'stealth'],
        languages: ['Elvish'],
        expertiseSkill: 'stealth',
      },
      { ...echoAuthority, effectiveCharacter: echoModel.effective },
    )
    const savedEcho = characterPersistenceSchema.parse(
      applyCharacterCommandResult(echoingSoul, echoSetup),
    )
    expect(savedEcho.proficiencies.skills).toEqual(expect.arrayContaining(['nature', 'stealth']))
    expect(savedEcho.proficiencies.expertise).toContain('stealth')
    const providerUnavailable = current(['XPHB', 'RHW'])
    const withoutProvider = buildClassChoiceFeatureCatalogs(providerUnavailable)
    const suspended = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        savedEcho,
        projectProficiencyCommandResult(
          savedEcho,
          { characterPatch: {}, provenanceUpdate: savedEcho.provenance },
          withoutProvider,
        ),
      ),
    )
    expect(suspended.proficiencies.skills).not.toContain('stealth')
    expect(suspended.proficiencies.skills).not.toContain('nature')
    expect(suspended.proficiencies.expertise).not.toContain('stealth')
    expect(
      getFeatSetupStatus(suspended, suspended, echoTarget, catalog.feats, withoutProvider),
    ).toMatchObject({
      sourceAvailable: false,
      saved: true,
      complete: false,
    })
    const restoredEcho = getSkillExpertiseChoices(suspended, echoAuthority)
    expect(restoredEcho.effective.proficiencies.skills).toEqual(
      expect.arrayContaining(['nature', 'stealth']),
    )
    expect(restoredEcho.effective.proficiencies.expertise).toContain('stealth')
    const replaced = choose(named, 'Touch of Death')
    expect(slot(replaced).selectedRefs).toEqual([{ name: 'Touch of Death', source: 'RHW' }])
    expect(replaced.provenance.feats.survivor).toBeUndefined()

    const view = (rules: GameData) =>
      createCharacterSheetViewModel(replaced, gameData.lookups!, buildGameDataLookups(rules))
    expect(view(catalog).feats).toContainEqual(
      expect.objectContaining({
        name: 'Touch of Death',
        description: expect.stringContaining('Necrotic'),
      }),
    )
    const withdrawn = current(['XPHB', 'PL'])
    expect(pool(replaced, withdrawn).eligibleFeats).toEqual([])
    expect(
      view(withdrawn).feats.find(({ name }) => name === 'Touch of Death')?.description ?? '',
    ).toBe('')
    expect(
      view(catalog).feats.find(({ name }) => name === 'Touch of Death')?.description,
    ).toContain('Necrotic')
    const pdf = await PDFDocument.load(
      await generateTestCharacterSheet(view(catalog), '2024-official', {
        pages: { notes: false, spells: false },
      }),
    )
    expect(pdf.getForm().getTextField('Text_60').getText()).toContain('Touch of Death')
  })

  it('applies automatic and selected Expertise for earned Epic Boons and retracts the replaced boon', () => {
    const allowedSources = ['XPHB', 'FRHoF']
    const rules = filterCharacterGameData(gameData, { allowedSources, originSystem: '2024' })
    const catalogs = buildClassChoiceFeatureCatalogs(rules)
    const authority = { catalogs, feats: rules.feats, classes: rules.classes }
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      classProgression: [{ name: 'Ranger', source: 'XPHB', levels: 19 }],
    })
    const chooseBoon = (actor: Character, name: string) => {
      const [slot] = getEpicBoonSlots(actor, catalogs, rules.feats)
      const feat = rules.feats.find((row) => row.name === name)!
      return replaceEpicBoonSelection(
        actor,
        slot,
        { feat },
        {
          ...authority,
          prerequisites: buildPrerequisiteSnapshot({ character: actor }),
        },
      )
    }
    const skills = chooseBoon(base, 'Boon of Skill')
    const target = { name: 'Boon of Skill', source: 'XPHB', selectionKind: 'ordinary' as const }
    const model = getSkillExpertiseChoices(skills, authority)
    expect(model.effective.proficiencies.skills.slice().sort()).toEqual([...ALL_SKILLS].sort())
    const commit = confirmFeatOptionsCommand(
      skills,
      target,
      {},
      {
        abilityScore: 'wis',
        expertiseSkill: 'arcana',
      },
      { ...authority, effectiveCharacter: model.effective },
    )
    const saved = characterPersistenceSchema.parse(applyCharacterCommandResult(skills, commit))
    expect(saved.proficiencies.expertise).toEqual(['arcana'])

    const terror = characterPersistenceSchema.parse(chooseBoon(saved, 'Boon of Terror'))
    const current = getSkillExpertiseChoices(terror, authority)
    expect(current.effective.proficiencies.expertise).toEqual(['intimidation'])
    expect(current.effective.proficiencies.skills).toEqual(['intimidation'])
    expect(current.featOwners).toEqual([])
    expect(current.rows).toContainEqual(
      expect.objectContaining({
        attribution: 'Boon of Terror (FRHoF)',
        itemName: 'intimidation',
      }),
    )
    const withdrawn = getSkillExpertiseChoices(terror, { ...authority, feats: [] })
    expect(withdrawn.effective.proficiencies.expertise).toEqual([])

    const general = chooseBoon(terror, 'Skill Expert')
    const generalTarget = { ...target, name: 'Skill Expert' }
    const generalModel = getSkillExpertiseChoices(general, authority)
    const generalSetup = confirmFeatOptionsCommand(
      general,
      generalTarget,
      {},
      {
        abilityScore: 'wis',
        skills: ['stealth'],
        expertiseSkill: 'stealth',
      },
      { ...authority, effectiveCharacter: generalModel.effective },
    )
    const savedGeneral = characterPersistenceSchema.parse(
      applyCharacterCommandResult(general, generalSetup),
    )
    expect(savedGeneral.proficiencies.expertise).toContain('stealth')
    const withoutDeclaration = { ...catalogs, classFeatureCandidates: new Map() }
    expect(getEpicBoonSlots(savedGeneral, withoutDeclaration, rules.feats)[0].state).toBe(
      'unavailable',
    )
    const dormant = getSkillExpertiseChoices(savedGeneral, {
      ...authority,
      catalogs: withoutDeclaration,
    })
    expect(dormant.effective.proficiencies.expertise).not.toContain('stealth')
    expect(dormant.effective.proficiencies.skills).not.toContain('stealth')
    expect(
      getSkillExpertiseChoices(savedGeneral, authority).effective.proficiencies.expertise,
    ).toContain('stealth')
  })

  it('materializes the pinned public resistance armor pairs as exact inventory items', () => {
    const names = [
      'Breastplate',
      'Chain Mail',
      'Chain Shirt',
      'Half Plate Armor',
      'Hide Armor',
      'Leather Armor',
      'Padded Armor',
      'Plate Armor',
      'Ring Mail',
      'Scale Mail',
      'Splint Armor',
      'Studded Leather Armor',
    ]
    const damageTypes = [
      'Acid',
      'Cold',
      'Fire',
      'Force',
      'Lightning',
      'Necrotic',
      'Poison',
      'Psychic',
      'Radiant',
      'Thunder',
    ]
    const expected = ['DMG', 'XDMG']
      .flatMap((source) =>
        names.flatMap((base) =>
          damageTypes.map((damage) => `${base} of ${damage} Resistance|${source}`),
        ),
      )
      .sort()
    const actual = gameData.items.filter((item) =>
      /^Armor of .+ Resistance$/.test(item.magicVariantGenerated?.template.name ?? ''),
    )
    expect(actual.map((item) => `${item.name}|${item.source}`).sort()).toEqual(expected)
    expect(gameData.resistanceArmorDiagnostics).toEqual([])
    for (const item of actual) {
      const damageType = /^.+ of (\w+) Resistance$/.exec(item.name)?.[1].toLowerCase()
      expect(isSelectableEquipmentItem(item)).toBe(true)
      expect(item.resist).toEqual([damageType])
      expect(item.reqAttune).toBe(true)
      expect(item.itemEntryDiagnostics).toBeUndefined()
      expect(renderEntriesToText(getItemRulesEntries(item))).toContain(`${damageType} damage`)
    }
  })
  it('verifies all 32 material armor variants through inventory, reopen, details and PDF output', async () => {
    const names = [
      'Breastplate',
      'Chain Mail',
      'Chain Shirt',
      'Half Plate Armor',
      'Plate Armor',
      'Ring Mail',
      'Scale Mail',
      'Splint Armor',
    ]
    const expected = ['DMG', 'XDMG']
      .flatMap((source) =>
        ['Mithral', 'Adamantine'].flatMap((material) =>
          names.map((name) => `${material} ${name}|${source}`),
        ),
      )
      .sort()
    const actual = gameData.items.filter((item) =>
      /^(Mithral|Adamantine) Armor$/.test(item.magicVariantGenerated?.template.name ?? ''),
    )
    expect(actual.map((item) => `${item.name}|${item.source}`).sort()).toEqual(expected)
    for (const item of actual) {
      expect(isSelectableEquipmentItem(item)).toBe(true)
      expect(item.magicVariantGenerated?.base.source).toBe(item.source === 'DMG' ? 'PHB' : 'XPHB')
      const base = gameData.itemsBase.find(
        (row) =>
          row.name === item.magicVariantGenerated?.base.name &&
          row.source === item.magicVariantGenerated?.base.source,
      )!
      expect([item.type, item.ac, item.weight]).toEqual([base.type, base.ac, base.weight])
      const mithral = item.magicVariantGenerated?.template.name === 'Mithral Armor'
      expect(item.strength).toBe(mithral ? null : base.strength)
      expect(item.stealth).toBe(mithral ? false : base.stealth)
      expect(renderEntriesToText(getItemRulesEntries(item))).toMatch(
        mithral ? /mithral is a light, flexible metal/i : /critical hit.*becomes a normal hit/i,
      )
    }
    expect(gameData.materialArmorDiagnostics).toEqual([])
    for (const source of ['DMG', 'XDMG']) {
      const items = actual.filter((item) => item.source === source)
      const originSystem = source === 'DMG' ? '2014' : '2024'
      const saved = await saveAndReopenEquipment(items, originSystem)
      expect(saved.equipment).toHaveLength(16)
      const lookup = gameData.lookups!
      for (const [index, equipment] of saved.equipment.entries()) {
        const item = items[index]
        const base = gameData.itemsBase.find(
          (row) =>
            row.name === item.magicVariantGenerated?.base.name &&
            row.source === item.magicVariantGenerated?.base.source,
        )!
        expect(equipment).toMatchObject({
          name: item.name,
          source,
          ac: base.ac,
          weight: base.weight,
        })
        const current = lookup.itemLookup.get(
          `${equipment.name.toLowerCase()}|${source.toLowerCase()}`,
        )
        expect(current).toBe(item)
        const facts = buildItemDetailFields(equipment, current, {})
        expect(facts).toContainEqual({ label: 'Armor Class', value: base.ac })
        expect(facts.some((field) => field.label === 'Strength')).toBe(Boolean(item.strength))
        expect(facts.some((field) => field.label === 'Stealth')).toBe(Boolean(item.stealth))
      }
      const view = createCurrentCharacterSheetViewModel(saved, lookup)
      expect(view.magicItems).toHaveLength(items.length)
      for (const [index, row] of view.magicItems.entries()) {
        expect(row.description).toContain(renderEntriesToText(items[index].entries))
      }
      const form = (
        await PDFDocument.load(
          await generateTestCharacterSheet(
            view,
            source === 'DMG' ? '2014-custom' : '2024-official',
            { pages: { notes: false, spells: false } },
          ),
        )
      ).getForm()
      const printed =
        source === 'DMG'
          ? items
              .map((_, index) => form.getTextField(`Adventuring Gear Row ${index + 1}`).getText())
              .join('\n')
          : form.getTextField('Text_90').getText()
      for (const item of items) expect(printed).toContain(item.name)
    }
    await clear()
  }, 30_000)
  it('verifies all 77 additional armor variants through inventory, reopen, details and exports', async () => {
    const mithralBases = [
      'Breastplate',
      'Chain Mail',
      'Chain Shirt',
      'Half Plate Armor',
      'Plate Armor',
      'Ring Mail',
      'Scale Mail',
      'Splint Armor',
    ]
    const mediumAndHeavy = [...mithralBases, 'Hide Armor']
    const all = [...mediumAndHeavy, 'Leather Armor', 'Padded Armor', 'Studded Leather Armor']
    const templates = [
      ['Armor of Gleaming', 'XGE', mediumAndHeavy, '', ' of Gleaming', /never gets dirty/i],
      ['Armor of Gleaming', 'XDMG', all, '', ' of Gleaming', /never gets dirty/i],
      ['Cast-Off Armor', 'XGE', all, 'Cast-Off ', '', /doff this armor as an action/i],
      ['Cast-Off Armor', 'XDMG', all, 'Cast-Off ', '', /doff this armor as a Magic action/i],
      ['Smoldering Armor', 'XGE', all, 'Smoldering ', '', /harmless, odorless smoke/i],
      ['Smoldering Armor', 'XDMG', all, 'Smoldering ', '', /harmless, odorless smoke/i],
      ['Mithral +1 Armor', 'AI', mithralBases, 'Mithral +1 ', '', /\+1 bonus to AC/i],
    ] as const
    const lookup = gameData.lookups!
    const targets = new Set<string>(templates.map(([template]) => template))
    const allGenerated = gameData.items.filter((item) =>
      targets.has(item.magicVariantGenerated?.template.name ?? ''),
    )
    expect(allGenerated).toHaveLength(77)
    const classicSources = normalizeSelectableAllowedSources(
      ['AI', 'XGE', 'XPHB', 'XDMG'],
      '2014',
      gameData.sources,
    )
    expect(classicSources).toEqual(['AI', 'XGE'])
    const classicItems = filterCharacterItems(gameData.items, {
      originSystem: '2014',
      allowedSources: classicSources,
    })
    expect(classicItems).toContainEqual(
      expect.objectContaining({ name: 'Coin of Decisionry', source: 'AI' }),
    )
    for (const [template, source, bases, prefix, suffix, authoredRule] of templates) {
      const classic = source === 'XGE'
      const baseSource = classic ? 'PHB' : 'XPHB'
      const originSystem = classic ? '2014' : '2024'
      const items = allGenerated.filter(
        (item) => item.magicVariantGenerated?.template.name === template && item.source === source,
      )
      const expected = bases.map((base) => `${prefix}${base}${suffix}`)
      expect(items.map((item) => item.name).sort()).toEqual(expected.sort())
      expect(filterCharacterItems(items, { originSystem, allowedSources: [baseSource] })).toEqual(
        [],
      )
      expect(
        filterCharacterItems(items, { originSystem, allowedSources: [baseSource, source] }),
      ).toEqual(items)
      const saved = await saveAndReopenEquipment(
        items,
        originSystem,
        source === 'AI' ? 'Mithral +1 Plate Armor' : undefined,
      )
      expect(saved.equipment).toHaveLength(bases.length)
      for (const [index, equipment] of saved.equipment.entries()) {
        const item = items[index]
        const baseName = item.name.slice(prefix.length, item.name.length - suffix.length)
        const base = lookup.itemLookup.get(`${baseName.toLowerCase()}|${baseSource.toLowerCase()}`)!
        expect(item.magicVariantGenerated).toEqual({
          template: { name: template, source },
          base: { name: baseName, source: baseSource },
        })
        expect(item.genericVariant).toEqual({ name: template, source })
        expect(item.edition).toBe(classic ? 'classic' : 'one')
        expect(isSelectableEquipmentItem(item)).toBe(true)
        expect(item.reprintedAs).toBeUndefined()
        expect([item.type, item.ac, item.weight]).toEqual([base.type, base.ac, base.weight])
        expect(item.bonusAc).toBe(source === 'AI' ? '+1' : undefined)
        expect(item.strength).toBe(source === 'AI' ? null : base.strength)
        expect(item.stealth).toBe(source === 'AI' ? false : base.stealth)
        expect(equipment).toMatchObject({
          name: item.name,
          source,
          ac: base.ac,
          weight: base.weight,
        })
        const current = lookup.itemLookup.get(
          `${equipment.name.toLowerCase()}|${source.toLowerCase()}`,
        )
        expect(current).toBe(item)
        const facts = buildItemDetailFields(equipment, current, {})
        expect(facts).toContainEqual({ label: 'Armor Class', value: base.ac })
        expect(facts.some((field) => field.label === 'Strength')).toBe(Boolean(item.strength))
        expect(facts.some((field) => field.label === 'Stealth')).toBe(Boolean(item.stealth))
        expect(renderEntriesToText(getItemRulesEntries(current))).toMatch(authoredRule)
      }
      const view = createCurrentCharacterSheetViewModel(saved, lookup)
      expect(view.magicItems).toHaveLength(items.length)
      for (const row of view.magicItems) expect(row.description).toMatch(authoredRule)
      const bytes = await generateTestCharacterSheet(
        view,
        classic ? '2014-custom' : '2024-official',
        {
          pages: { notes: false, spells: false },
        },
      )
      const form = (await PDFDocument.load(bytes)).getForm()
      const printed = classic
        ? items.map((_, index) => form.getTextField(`Adventuring Gear Row ${index + 1}`).getText())
        : form.getTextField('Text_90').getText()?.split('\n')
      expect(printed).toEqual(items.map((item) => item.name))
      if (source === 'AI') expect(form.getTextField('Text_8').getText()).toBe('19')
      if (classic)
        expect(form.getTextField('Extra.Magic Item Description 1').getText()).toMatch(authoredRule)
    }
    await clear()
  }, 60_000)
  it("materializes all 24 Mariner's Armor variants from their exact printings and bases", () => {
    const bases = [
      'Breastplate',
      'Chain Mail',
      'Chain Shirt',
      'Half Plate Armor',
      'Hide Armor',
      'Leather Armor',
      'Padded Armor',
      'Plate Armor',
      'Ring Mail',
      'Scale Mail',
      'Splint Armor',
      'Studded Leather Armor',
    ]
    const template = "Mariner's Armor"
    const actual = gameData.items.filter(
      (item) => item.magicVariantGenerated?.template.name === template,
    )
    expect(actual.map(({ name, source }) => `${name}|${source}`).sort()).toEqual(
      ['DMG', 'XDMG']
        .flatMap((source) => bases.map((base) => `Mariner's ${base}|${source}`))
        .sort(),
    )
    for (const item of actual) {
      const classic = item.source === 'DMG'
      expect(item.magicVariantGenerated).toEqual({
        template: { name: template, source: item.source },
        base: { name: item.name.slice("Mariner's ".length), source: classic ? 'PHB' : 'XPHB' },
        minimumSwimFromWalk: true,
      })
      expect(isSelectableEquipmentItem(item)).toBe(true)
      expect(item.modifySpeed?.equal).toEqual({ swim: 'walk' })
      expect(renderEntriesToText(getItemRulesEntries(item))).toMatch(
        classic ? /rise 60 feet toward the surface/i : /regain 1d4 Hit Points.*next dawn/i,
      )
    }
  })
  it('loads the bundled and managed source stack with the four fixed equipment families', () => {
    expect(failures).toEqual([])
    expect(findLayerDependencyIssues(gameData, gameData)).toEqual([])
    expect(gameData.magicVariants).toHaveLength(230)
    const generated = gameData.items.filter((item) => item.magicVariantGenerated)
    const weapons = generated.filter((item) =>
      item.magicVariantGenerated?.template.name.endsWith(' Weapon'),
    )
    expect(
      generated
        .filter((item) => item.magicVariantGenerated?.base.name === 'Shield')
        .map((item) => `${item.name}|${item.source}`)
        .sort(),
    ).toEqual([
      '+1 Shield|DMG',
      '+1 Shield|XDMG',
      '+2 Shield|DMG',
      '+2 Shield|XDMG',
      '+3 Shield|DMG',
      '+3 Shield|XDMG',
    ])
    for (const bonus of ['+1', '+2', '+3']) {
      expect(
        weapons.filter((item) => item.bonusWeapon === bonus && item.source === 'DMG'),
      ).toHaveLength(36)
      expect(
        weapons.filter((item) => item.bonusWeapon === bonus && item.source === 'XDMG'),
      ).toHaveLength(38)
      for (const source of ['DMG', 'XDMG'])
        expect(
          generated.filter(
            (item) =>
              item.source === source &&
              item.magicVariantGenerated?.template.name === `${bonus} Armor`,
          ),
        ).toHaveLength(12)
    }
    const ammunition = generated.filter((item) =>
      item.magicVariantGenerated?.template.name.endsWith(' Ammunition'),
    )
    for (const bonus of ['+1', '+2', '+3']) {
      expect(
        ammunition.filter((item) => item.bonusWeapon === bonus && item.source === 'DMG'),
      ).toHaveLength(4)
      expect(
        ammunition.filter((item) => item.bonusWeapon === bonus && item.source === 'XDMG'),
      ).toHaveLength(5)
    }
    expect(generated.filter((item) => /^\+[123] /.test(item.name))).toHaveLength(327)
  })
  it('verifies the remaining 367 armor variants in saved inventory and representative PDFs', async () => {
    const groups: Array<[source: string, counts: number[]]> = [
      ['AU', [1, 1, 8]],
      ['AUD', [12]],
      ['BGG', [3, 4]],
      ['BMT', [4, 5, 9, 12, 12, 12, 12]],
      ['CRCotN', [8]],
      ['DMG', [12]],
      ['DitLCoT', [4]],
      ['EGW', [12]],
      ['ERLW', [12]],
      ['GGR', [8]],
      ['MM', [12, 12, 12]],
      ['VGM', [4]],
      ['XDMG', [2, 2, 2, 2, ...Array<number>(14).fill(12)]],
    ]
    const existing =
      /^(?:\+[123] |Armor of .+ Resistance$|Armor of Gleaming$|(?:Mithral(?: \+1)?|Adamantine|Cast-Off|Smoldering) Armor$)/
    const items = gameData.items.filter(
      (item) =>
        item.magicVariantGenerated &&
        getNormalizedItemTraits(item).isArmor &&
        !existing.test(item.magicVariantGenerated.template.name),
    )
    expect(items).toHaveLength(367)
    expect(new Set(items.map(({ name, source }) => `${name}|${source}`)).size).toBe(367)
    expect(gameData.materialArmorDiagnostics).toEqual([])
    const lookup = gameData.lookups!
    let checkedFullRevisedInventory = false
    for (const [source, expected] of groups) {
      const printings = new Map<string, Item5e[]>()
      for (const item of items.filter((item) => item.source === source)) {
        const name = item.magicVariantGenerated!.template.name
        printings.set(name, [...(printings.get(name) ?? []), item])
      }
      expect([...printings.values()].map((list) => list.length).sort((a, b) => a - b)).toEqual(
        expected,
      )
      for (const [template, variants] of printings) {
        const classic = source === 'DMG'
        const relativeSwim = template === "Mariner's Armor" || template === 'Ruidium Armor'
        const saved = await saveAndReopenEquipment(
          variants,
          classic ? '2014' : '2024',
          relativeSwim ? variants[0].name : undefined,
        )
        expect(saved.equipment).toHaveLength(variants.length)
        // Attune in the export view for the Ruidium movement check.
        const actor =
          source === 'CRCotN'
            ? {
                ...saved,
                equipment: saved.equipment.map((item) => ({ ...item, attuned: item.equipped })),
              }
            : saved
        const view = createCurrentCharacterSheetViewModel(actor, lookup)
        for (const [i, variant] of variants.entries()) {
          const equipment = saved.equipment[i]
          const base = variant.magicVariantGenerated!.base
          const baseRow = lookup.itemLookup.get(
            `${base.name.toLowerCase()}|${base.source.toLowerCase()}`,
          )!
          expect(base.source).toBe(classic ? 'PHB' : 'XPHB')
          expect(isSelectableEquipmentItem(variant)).toBe(true)
          expect(equipment).toMatchObject({
            name: variant.name,
            source,
            ac: baseRow.ac,
            weight: baseRow.weight,
          })
          expect(buildItemDetailFields(equipment, variant, {})).toContainEqual({
            label: 'Armor Class',
            value: baseRow.ac,
          })
          expect(renderEntriesToText(getItemRulesEntries(variant))).not.toMatch(
            /\{=|\[Item rules text unavailable\]/,
          )
        }
        const expectedNames = variants.map(({ name }) => name)
        expect(view.equipmentSummary).toBe(expectedNames.join('\n'))
        expect(view.magicItems.map(({ name }) => name)).toEqual(expectedNames)
        if (relativeSwim) expect(view.movement.speeds.swim).toBe(view.walkingSpeed)
        // Cover both mappers, full inventory rows and each movement projection in real files.
        const fullRevisedInventory =
          source === 'XDMG' && template === 'Armor of Vulnerability (Bludgeoning)'
        if (!classic && !fullRevisedInventory && !relativeSwim) continue
        if (fullRevisedInventory) {
          expect(variants).toHaveLength(12)
          checkedFullRevisedInventory = true
        }
        const form = (
          await PDFDocument.load(
            await generateTestCharacterSheet(view, classic ? '2014-custom' : '2024-official', {
              pages: { notes: false, spells: false },
            }),
          )
        ).getForm()
        const names = classic
          ? variants.map((_, i) => form.getTextField(`Adventuring Gear Row ${i + 1}`).getText())
          : form.getTextField('Text_90').getText()?.split('\n')
        expect(names).toEqual(expectedNames)
        if (relativeSwim) {
          expect(form.getTextField(classic ? 'Racial Traits' : 'Text_59').getText()).toContain(
            'Swim 30 ft.',
          )
        }
      }
    }
    expect(checkedFullRevisedInventory).toBe(true)
    await clear()
  }, 120_000)
  let itemLayer: Promise<GameData> | undefined
  function loadItemLayer() {
    if (itemLayer) return itemLayer
    const files = ['items.json', 'items-base.json', 'magicvariants.json']
    itemLayer = new FiveEToolsDataLoader(
      { type: 'local', path: DATA_ROOT, isValid: true, availableResources: files },
      { type: 'local', readJson: async (file) => readJson(resolve(DATA_ROOT, file)) },
    ).loadAllData()
    return itemLayer
  }

  it('retains canonical templates and resolves all five actual copied magic definitions', async () => {
    const raw = collection(readJson(resolve(DATA_ROOT, 'magicvariants.json')), 'magicvariant')
    const before = structuredClone(raw)
    const data = await loadItemLayer()
    expect(data.magicVariants).toEqual(before)
    expect(data.magicVariants).toHaveLength(230)
    expect(data.magicVariantDiagnostics).toEqual([stygianSpearCollision])
    expect(data.items.filter((item) => item.magicVariantReference)).toHaveLength(229)
    const spears = data.items.filter(
      (item) => item.name === 'Stygian Spear' && item.source === 'CoA',
    )
    expect(spears).toHaveLength(1)
    expect(spears[0]).not.toHaveProperty('magicVariantReference')
    for (const name of [
      'All-Seeing Blade of the Guardian',
      'Resistant Blade of the Guardian',
      'Studious Blade of the Guardian',
      'Regal Breastplate of the Tyrant (*)',
      'Subjugating Breastplate of the Tyrant (*)',
    ]) {
      const item = data.items.find((row) => row.name === name && row.source === 'AU')!
      expect(item).toBeDefined()
      expect(item.type).toBe('GV|XDMG')
      expect(item.propertyAdd).toContain('Evo|AU')
      expect(item).not.toHaveProperty('_copy')
      expect(item.magicVariantReference).toEqual({ name, source: 'AU' })
      expect(renderEntriesToText(item.entries)).toMatch(
        /Studious|Resistant|All-Seeing|Regal|Subjugating/,
      )
    }
    const barding = data.items.find((item) => item.name === 'Barding')!
    expect(barding.type).toBe('GV|DMG')
    expect(
      data.items.find((item) => item.name === '+1 Shield (*)' && item.source === 'XDMG'),
    ).toBeDefined()
  })
  it('projects actual instrument groups, legacy ships and both inherited AIR printings', async () => {
    const raw = readJson(resolve(DATA_ROOT, 'items-base.json')) as {
      itemType: Array<{ abbreviation: string; source: string; entries?: unknown[] }>
    }
    const data = await loadItemLayer()
    for (const source of ['PHB', 'XPHB']) {
      const group = data.items.find(
        (item) => item.name === 'Musical Instrument' && item.source === source,
      )!
      const definition = raw.itemType.find(
        (type) => type.abbreviation === 'INS' && type.source === source,
      )!
      expect(group.primaryItemTypeText?.source).toBe(source)
      expect(group.primaryItemTypeText?.entries).toEqual(definition.entries)
      expect(
        renderEntriesToText(
          getItemRulesEntries(group, { allowedSources: [], originSystem: '2024' }),
        ),
      ).toContain('Instrument')
    }
    const galley = [...data.items, ...data.itemsBase].find(
      (item) => item.name === 'Galley' && item.source === 'DMG',
    )!
    expect(galley.type).toBe('SHP')
    expect(galley.primaryItemTypeText?.source).toBe('DMG')
    for (const source of ['DMG', 'XPHB']) {
      expect(
        data.itemTypes.find((type) => type.abbreviation === 'AIR' && type.source === source)
          ?.entries,
      ).toEqual(
        raw.itemType.find((type) => type.abbreviation === 'SHP' && type.source === source)?.entries,
      )
    }
    expect(
      createCorpusCapabilityReport(data).issues.filter(
        (issue) => issue.code === 'primary-item-type-diagnostic',
      ),
    ).toEqual([])
  })
  it('retains every declared compound reference collection without editing the input', () => {
    const rawConditions = readJson(resolve(DATA_ROOT, 'conditionsdiseases.json'))
    const rawTraps = readJson(resolve(DATA_ROOT, 'trapshazards.json'))
    const before = structuredClone([rawConditions, rawTraps])
    const conditions = parseConditions(rawConditions)
    const traps = parseTrapHazards(rawTraps)
    expect(conditions).toEqual(
      ['condition', 'disease', 'status'].flatMap((kind) =>
        collection(rawConditions, kind).map((row) => ({ ...(row as object), _sourceType: kind })),
      ),
    )
    expect(traps).toEqual(
      ['trap', 'hazard'].flatMap((kind) =>
        collection(rawTraps, kind).map((row) => ({ ...(row as object), _sourceType: kind })),
      ),
    )
    expect([rawConditions, rawTraps]).toEqual(before)
  })
  it('reports parsed capabilities and every observable gap', () => {
    const { classes, races, backgrounds, feats, items } = gameData
    const legacyCoreItems = filterCharacterItems(items, {
      allowedSources: ['PHB'],
      originSystem: '2014',
    })
    const revisedCoreItems = filterCharacterItems(items, {
      allowedSources: ['XPHB'],
      originSystem: '2024',
    })
    const report = createCorpusCapabilityReport(gameData)
    const compendiumEntries = buildCompendiumEntries(gameData)
    const layerDependencyIssues = findLayerDependencyIssues(gameData, gameData)
    const primaryEditionSource = getPrimaryClassSourceForEdition(classes, 'one')
    const primaryEditionClasses = classes.filter(
      (classData) => classData.source === primaryEditionSource,
    )
    const srd52Classes = getSrdClassCohort(classes, 'srd52')
    const maximumLevel = CORE_RULES_METADATA['2024'].maxCharacterLevel
    const choiceCoverage = createClassChoiceCoverageMatrix(srd52Classes, maximumLevel)
    const choiceCoverageGaps = findClassChoiceCoverageGaps(
      srd52Classes,
      choiceCoverage,
      maximumLevel,
    )
    const revisedFighter = classes.find(
      (classData) => classData.name === 'Fighter' && classData.source === 'XPHB',
    )
    const copiedArcaneArcher = revisedFighter?.subclasses?.find(
      (subclass) => subclass.name === 'Arcane Archer' && subclass.source === 'XGE',
    )
    const legacyHuman = races.find((race) => race.name === 'Human' && race.source === 'PHB')
    const variantHuman = legacyHuman?.subraces?.find(
      (subrace) => subrace.name === 'Variant' && subrace.source === 'PHB',
    )
    const revisedHuman = races.find((race) => race.name === 'Human' && race.source === 'XPHB')
    const revisedSoldier = backgrounds.find(
      (background) => background.name === 'Soldier' && background.source === 'XPHB',
    )
    const arcaneTrickster = classes
      .find((classData) => classData.name === 'Rogue' && classData.source === 'PHB')
      ?.subclasses?.find(
        (subclass) => subclass.name === 'Arcane Trickster' && subclass.source === 'PHB',
      )
    const eldritchKnight = revisedFighter?.subclasses?.find(
      (subclass) => subclass.name === 'Eldritch Knight' && subclass.source === 'XPHB',
    )
    const issuesByCode = Object.fromEntries(
      Array.from(
        report.issues.reduce((counts, issue) => {
          counts.set(issue.code, (counts.get(issue.code) ?? 0) + 1)
          return counts
        }, new Map<string, number>()),
      ).sort(([left], [right]) => left.localeCompare(right)),
    )

    console.info(
      '[corpus-capabilities]',
      JSON.stringify(
        {
          entities: report.entities,
          classChoices: report.classChoices,
          primaryEditionChoiceCoverage: {
            source: primaryEditionSource,
            primarySourceClasses: primaryEditionClasses.length,
            srdTaggedClasses: choiceCoverage.length,
            levelsPerClass: maximumLevel,
            gaps: choiceCoverageGaps,
          },
          movement: report.movement,
          fieldCount: report.fields.length,
          issuesByCode,
          choiceGaps: report.issues
            .filter((issue) => issue.code === 'choice-diagnostic')
            .map(({ entity, message }) => ({ entity, message })),
          unresolvedReferenceSamples: report.issues
            .filter((issue) => issue.code === 'unresolved-reference')
            .slice(0, 20)
            .map(({ entity, path, message }) => ({ entity, path, message })),
        },
        null,
        2,
      ),
    )

    expect(report.entities.classes).toBeGreaterThan(0)
    expect(report.entities.races).toBeGreaterThan(0)
    expect(report.fields.length).toBeGreaterThan(0)
    const setupIssues = report.issues.filter((issue) => issue.code === 'choice-diagnostic')
    // Mystic base and order-bonus setup now have source-qualified selectors; absence of
    // diagnostics here is structural coverage, not complete legal progression qualification.
    expect(setupIssues).toEqual([])
    expect(report.issues.filter((issue) => issue.code !== 'choice-diagnostic')).toEqual(
      [stygianSpearCollision, classicWarningBaseDiagnostic].map((diagnostic) => ({
        ...diagnostic,
        code: 'magic-variant-diagnostic',
        collection: 'magicVariants',
        entity: 'Magic item templates',
      })),
    )
    expect(layerDependencyIssues).toEqual([])
    const terrain = classes
      .find((row) => row.name === 'Ranger' && row.source === 'PHB')!
      .normalizedRules!.choices.filter((row) => row.label === 'Natural Explorer')
    expect(terrain.map((row) => row.level)).toEqual([1, 6, 10])
    expect(
      terrain.every(
        (row) =>
          row.kind === 'feature-option' &&
          row.minimumSelections === 1 &&
          row.maximumSelections === 1 &&
          row.options.length === 8,
      ),
    ).toBe(true)
    expect(primaryEditionClasses.length).toBeGreaterThan(0)
    expect(srd52Classes.length).toBeGreaterThan(0)
    expect(choiceCoverage.every((row) => row.levels.length === maximumLevel)).toBe(true)
    // Normalized setup gaps are bounded evidence, not complete legal 1–20 qualification.
    expect(choiceCoverageGaps).toEqual([])
    for (const source of ['PHB', 'XPHB']) {
      const stormRules = classes
        .find((classData) => classData.name === 'Barbarian' && classData.source === source)
        ?.subclasses?.find(
          (subclass) => subclass.name === 'Path of the Storm Herald' && subclass.source === 'XGE',
        )?.normalizedRules
      expect(stormRules?.choiceDiagnostics).toEqual([])
      expect(stormRules?.choices).toMatchObject([
        {
          label: 'Storm Aura',
          kind: 'subclass-feature',
          level: 3,
          minimumSelections: 1,
          maximumSelections: 1,
        },
      ])
      expect(stormRules!.choices[0].options.map((option) => option.ref)).toEqual([
        'Desert|Barbarian|PHB|Storm Herald|XGE|3|XGE',
        'Sea|Barbarian|PHB|Storm Herald|XGE|3|XGE',
        'Tundra|Barbarian|PHB|Storm Herald|XGE|3|XGE',
      ])
    }
    expect(copiedArcaneArcher?.entries?.length).toBeGreaterThan(0)
    expect(copiedArcaneArcher?.subclassFeatureRefs?.length).toBeGreaterThan(0)
    expect(
      filterCompendiumEntries(compendiumEntries, 'wolf', new Set(['Creature']), new Set(['MM'])),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Wolf', type: 'Creature', source: 'MM' }),
      ]),
    )
    expect(
      filterCompendiumEntries(
        compendiumEntries,
        'colossus slayer',
        new Set(['Subclass Feature']),
        new Set(['PHB']),
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Colossus Slayer',
          type: 'Subclass Feature',
          source: 'PHB',
        }),
      ]),
    )
    expect(
      filterCompendiumEntries(
        compendiumEntries,
        'primal companion',
        new Set(['Subclass Feature']),
        new Set(['TCE']),
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Primal Companion',
          type: 'Subclass Feature',
          source: 'TCE',
          context: 'Ranger · Beast Master · Level 3',
        }),
      ]),
    )
    expect(
      filterCompendiumEntries(
        compendiumEntries,
        'beast of the land',
        new Set(['Creature']),
        new Set(['TCE']),
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Beast of the Land',
          type: 'Creature',
          source: 'TCE',
        }),
      ]),
    )
    expect(variantHuman?.ability).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          choose: expect.objectContaining({ count: 2 }),
        }),
      ]),
    )
    expect(variantHuman?.feats).toEqual(
      expect.arrayContaining([expect.objectContaining({ any: 1 })]),
    )
    expect(variantHuman?.skillProficiencies).toEqual(
      expect.arrayContaining([expect.objectContaining({ any: 1 })]),
    )
    expect(revisedHuman?.feats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          anyFromCategory: expect.objectContaining({ category: expect.arrayContaining(['O']) }),
        }),
      ]),
    )
    expect(revisedHuman?.skillProficiencies).toEqual(
      expect.arrayContaining([expect.objectContaining({ any: 1 })]),
    )
    expect(revisedSoldier?.ability).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          choose: expect.objectContaining({
            weighted: expect.objectContaining({ weights: [2, 1] }),
          }),
        }),
      ]),
    )
    expect(revisedSoldier?.feats).toEqual(
      expect.arrayContaining([expect.objectContaining({ 'savage attacker|xphb': true })]),
    )
    expect(arcaneTrickster).toMatchObject({
      casterProgression: expect.stringMatching(/^(?:third|1\/3)$/),
      spellcastingAbility: expect.stringMatching(/int/i),
    })
    expect(eldritchKnight).toMatchObject({
      casterProgression: expect.stringMatching(/^(?:third|1\/3)$/),
      spellcastingAbility: expect.stringMatching(/int/i),
    })
    expect(feats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Alert', source: 'XPHB', category: 'O' }),
        expect.objectContaining({ name: 'Savage Attacker', source: 'XPHB', category: 'O' }),
      ]),
    )
    expect(legacyCoreItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: '+1 Wand of the War Mage', source: 'DMG' }),
        expect.objectContaining({ name: 'Bag of Holding', source: 'DMG' }),
        expect.objectContaining({ name: 'Potion of Healing', source: 'DMG' }),
        expect.objectContaining({ name: 'Spell Scroll (1st Level)', source: 'DMG' }),
      ]),
    )
    expect(revisedCoreItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: '+1 Wand of the War Mage', source: 'XDMG' }),
        expect.objectContaining({ name: 'Bag of Holding', source: 'XDMG' }),
        expect.objectContaining({ name: 'Potion of Healing', source: 'XDMG' }),
        expect.objectContaining({ name: 'Spell Scroll (Level 1)', source: 'XDMG' }),
      ]),
    )
    expect(
      report.movement.absent +
        report.movement.numeric +
        report.movement.structured +
        report.movement.unsupported,
    ).toBe(report.entities.races)
  })

  it('qualifies classic fixed ownership and Wildspacer Tough through current reopen and export', async () => {
    const allowedSources = ['PHB', 'AAG', 'DSotDQ', 'XGE']
    const current = (sources = allowedSources) =>
      filterCharacterGameData(gameData, { originSystem: '2014', allowedSources: sources })
    const catalog = current()
    const itemLookup = buildItemLookup([...catalog.itemsBase, ...catalog.items])
    const view = (character: Character, rules = catalog) =>
      createCharacterSheetViewModel(character, gameData.lookups!, buildGameDataLookups(rules))
    const apply = (character: Character, name: string, source: string) => {
      const background = catalog.backgrounds.find(
        (row) => row.name === name && row.source === source,
      )!
      return characterPersistenceSchema.parse(
        JSON.parse(
          JSON.stringify(
            applyCharacterCommandResult(
              character,
              applyBackgroundSelectionCommand(
                character,
                character.provenance,
                background,
                ['_'],
                itemLookup,
              ),
            ),
          ),
        ),
      )
    }
    const base = makeCharacterFixture({
      background: '',
      backgroundSource: undefined,
      allowedSources,
    })
    const wildspacer = apply(base, 'Wildspacer', 'AAG')
    expect(wildspacer.provenance.feats.tough).toMatchObject([
      {
        sourceType: 'background',
        sourceName: 'Wildspacer',
        sourceRef: 'AAG',
        grantType: 'fixed',
        grantSource: 'phb',
      },
    ])
    expect(view(wildspacer).maxHP - view(base).maxHP).toBe(2)
    const levelTwo = (character: Character) => ({
      ...character,
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 2 }],
    })
    expect(view(levelTwo(wildspacer)).maxHP - view(levelTwo(base)).maxHP).toBe(4)
    expect(view({ ...wildspacer, maxHitPointsOverride: 15 }).maxHP).toBe(15)
    expect(view(wildspacer, current(['PHB', 'DSotDQ'])).maxHP).toBe(view(base).maxHP)
    expect(view(wildspacer, current(['PHB', 'DSotDQ'])).feats).toContainEqual(
      expect.objectContaining({ name: 'Tough', source: 'PHB', description: '' }),
    )
    expect(view(wildspacer).maxHP - view(base).maxHP).toBe(2)

    const earlier = characterPersistenceSchema.parse({
      ...wildspacer,
      provenance: { ...wildspacer.provenance, feats: {} },
    })
    expect(view(earlier).maxHP - view(base).maxHP).toBe(2)
    expect(earlier.provenance.feats).toEqual({})
    const conflicting = characterPersistenceSchema.parse({
      ...wildspacer,
      provenance: {
        ...wildspacer.provenance,
        feats: { tough: [{ ...wildspacer.provenance.feats.tough[0], sourceRef: 'PHB' }] },
      },
    })
    expect(view(conflicting).maxHP).toBe(view(base).maxHP)
    expect(view(conflicting).feats).toContainEqual(
      expect.objectContaining({ name: 'Tough', description: '' }),
    )
    const wrongPrinting = characterPersistenceSchema.parse({
      ...wildspacer,
      provenance: {
        ...wildspacer.provenance,
        feats: { tough: [{ ...wildspacer.provenance.feats.tough[0], grantSource: 'xphb' }] },
      },
    })
    expect(view(wrongPrinting).maxHP).toBe(view(base).maxHP)
    expect(view(wrongPrinting).feats).toContainEqual(
      expect.objectContaining({ name: 'Tough', source: 'XPHB', description: '' }),
    )

    const rawRaces = readJson(resolve(DATA_ROOT, 'races.json'))
    const human = (collection(rawRaces, 'race') as Race5e[]).find(
      (row) => row.name === 'Human' && row.source === 'PHB',
    )!
    const variant = (collection(rawRaces, 'subrace') as Race5e[]).find(
      (row) => row.name === 'Variant' && row.source === 'PHB',
    )!
    const humanDraft = applyCharacterCommandResult(
      base,
      applyRaceSelectionCommand(base, base.provenance, human, variant, 0, () => []),
    )
    const raceSlot = humanDraft.provenance.choices.find(({ domain }) => domain === 'feats')!
    const chosenRace = applyCharacterCommandResult(
      humanDraft,
      resolveFeatChoiceCommand(humanDraft, humanDraft.provenance, raceSlot.id, {
        name: 'Tough',
        source: 'PHB',
      }),
    )
    const overlapping = apply(chosenRace, 'Wildspacer', 'AAG')
    const independentlyAvailable = view(overlapping, current(['PHB', 'DSotDQ']))
    expect(independentlyAvailable.maxHP).toBe(view(chosenRace).maxHP)
    expect(independentlyAvailable.feats.filter(({ name }) => name === 'Tough')).toEqual([
      expect.objectContaining({
        source: 'PHB',
        description: expect.stringContaining('twice your level'),
      }),
    ])
    const noGrantingSources = { ...current(['PHB', 'DSotDQ']), races: [] }
    expect(
      view(overlapping, noGrantingSources).feats.filter(({ name }) => name === 'Tough'),
    ).toEqual([expect.objectContaining({ source: 'PHB', description: '' })])

    const knight = apply(wildspacer, 'Knight of Solamnia', 'DSotDQ')
    expect(knight.provenance.feats.tough).toBeUndefined()
    expect(view(knight).maxHP).toBe(view(base).maxHP)
    expect(view(knight).feats).toContainEqual(
      expect.objectContaining({
        name: 'Squire of Solamnia',
        description: expect.stringContaining('Precise Strike'),
      }),
    )
    expect(view(knight, current(['PHB', 'AAG'])).feats).toContainEqual(
      expect.objectContaining({ name: 'Squire of Solamnia', description: '' }),
    )
    const document = await PDFDocument.load(
      await generateTestCharacterSheet(view(wildspacer), '2014-official'),
    )
    expect(document.getForm().getTextField('HPMax').getText()).toBe(String(view(base).maxHP + 2))

    const astral = apply(
      {
        ...base,
        classProgression: [{ name: 'Wizard', source: 'PHB', levels: 1 }],
        initialClass: { name: 'Wizard', source: 'PHB' },
        abilityScores: { ...base.abilityScores, wisdom: 16, intelligence: 12 },
      },
      'Astral Drifter',
      'AAG',
    )
    const [grant] = astral.provenance.feats['magic initiate']
    expect(grant).toMatchObject({
      sourceType: 'background',
      sourceName: 'Astral Drifter',
      sourceRef: 'AAG',
      grantType: 'fixed',
      grantSource: 'phb',
      grantVariant: 'cleric',
    })
    const target = {
      name: 'Magic Initiate',
      source: 'PHB',
      fixedGrant: true,
      grantVariant: 'cleric',
    }
    const options = {
      spellcastingClass: 'Cleric Spells',
      spells: ['Guidance|PHB', 'Toll the Dead|XGE', 'Bless|PHB'],
    }
    const lookups = buildGameDataLookups(catalog)
    const calculate = (actor: Character, rules = catalog) =>
      createCharacterCalculationContext(actor, buildGameDataLookups(rules), gameData.lookups)
    const confirm = (
      actor: Character,
      selections: FeatOptionSelections = options,
      previous: FeatOptionSelections = {},
      rules = catalog,
    ) =>
      confirmFeatOptionsCommand(actor, target, previous, selections, {
        effectiveCharacter: calculate(actor, rules).character,
        feats: rules.feats,
        spells: rules.spells,
        lookups: buildGameDataLookups(rules),
      })
    for (const invalid of [
      { ...options, spellcastingClass: 'Wizard Spells' },
      { ...options, spells: ['Fire Bolt|PHB', 'Toll the Dead|XGE', 'Bless|PHB'] },
      { ...options, spells: ['Guidance|PHB', 'Toll the Dead|XGE', 'Aid|PHB'] },
      { ...options, spells: ['Guidance|PHB', 'Guidance|PHB', 'Bless|PHB'] },
      { ...options, spells: ['Guidance|PHB', 'Bless|PHB'] },
      { ...options, abilityScore: 'wis' },
    ])
      expect(() => confirm(astral, invalid)).toThrow(/Choose two Cleric cantrips/)
    expect(() => confirm(astral, options, {}, current(['PHB', 'XGE']))).toThrow(/current sources/)
    // A character made by the prior v17 Creator has the background but no grant tag.
    const unconfigured = { ...astral, provenance: { ...astral.provenance, feats: {} } }
    const setup = applyCharacterCommandResult(unconfigured, confirm(unconfigured))
    const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(setup)))
    expect(reopened.provenance.feats['magic initiate']).toEqual([grant])
    expect(reopened.fixedFeatOptions?.['magic initiate|phb|cleric']).toEqual(options)
    expect(calculate(reopened).featCastings[0]).toMatchObject({
      detail: { spellcastingAbility: 'wisdom', spellSaveDC: 13, spellAttackBonus: 5 },
      profile: {
        cantrips: ['Guidance|PHB', 'Toll the Dead|XGE'],
        spellsKnown: ['Bless|PHB'],
        preparedSpells: [],
      },
      spellUses: [
        {
          reference: 'Bless|PHB',
          note: expect.stringMatching(/once per long rest.*without expending a spell slot/),
        },
      ],
    })
    const missingSpell = calculate(reopened, current(['AAG', 'PHB']))
    expect(missingSpell.featCastings[0]?.profile.cantrips).toEqual(['Guidance|PHB'])
    const missingBackground = calculate(reopened, current(['PHB', 'XGE']))
    expect(missingBackground.featCastings[0]).toBeUndefined()
    expect(
      missingBackground.character.spells.spellProfiles.flatMap(({ spellsKnown }) => spellsKnown),
    ).not.toContain('Bless|PHB')
    expect(
      calculate(reopened, {
        ...catalog,
        feats: catalog.feats.filter(({ name }) => name !== 'Magic Initiate'),
      }).featCastings[0],
    ).toBeUndefined()
    expect(calculate(reopened).featCastings[0]?.profile.cantrips).toContain('Toll the Dead|XGE')
    const replacement = {
      ...options,
      spells: ['Guidance|PHB', 'Toll the Dead|XGE', 'Cure Wounds|PHB'],
    }
    const edited = applyCharacterCommandResult(reopened, confirm(reopened, replacement, options))
    expect(calculate(edited).featCastings[0]?.spellUses[0]?.reference).toBe('Cure Wounds|PHB')
    expect(edited.provenance.spells.bless).toBeUndefined()
    const clearedWhileUnavailable = applyCharacterCommandResult(
      reopened,
      confirm(reopened, {}, options, current(['PHB', 'XGE'])),
    )
    expect(calculate(clearedWhileUnavailable).featCastings[0]).toBeUndefined()

    const withIndependentSpell = applyCharacterCommandResult(
      astral,
      setProfileSpells(
        astral,
        astral.provenance,
        'special:unrestricted',
        [],
        ['Bless|PHB'],
        lookups.spellsByKey,
      ),
    )
    const both = applyCharacterCommandResult(withIndependentSpell, confirm(withIndependentSpell))
    const fighterWithBoth = view({
      ...both,
      classProgression: base.classProgression,
      initialClass: base.initialClass,
    })
    expect(fighterWithBoth.spellcastingPages).toMatchObject([
      {
        detail: { sourceName: 'Magic Initiate (Cleric)' },
        spellRows: expect.arrayContaining([
          expect.objectContaining({ name: 'Bless', castOnly: true, prepared: false }),
        ]),
      },
      {
        detail: { sourceName: 'Other Spells' },
        spellRows: [expect.objectContaining({ name: 'Bless', prepared: true })],
      },
    ])
    expect(
      calculate(both, current(['PHB', 'XGE'])).character.spells.spellProfiles.flatMap(
        ({ spellsKnown }) => spellsKnown,
      ),
    ).toContain('Bless|PHB')
    const replaced = apply(both, 'Wildspacer', 'AAG')
    expect(replaced.fixedFeatOptions?.['magic initiate|phb|cleric']).toBeUndefined()
    expect(replaced.provenance.feats['magic initiate']).toBeUndefined()
    expect(calculate(replaced).featCastings[0]).toBeUndefined()
    expect(replaced.spells.spellProfiles.flatMap(({ spellsKnown }) => spellsKnown)).toContain(
      'Bless|PHB',
    )

    const astralView = createCharacterSheetViewModel(reopened, gameData.lookups!, {
      ...lookups,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(catalog),
    })
    const astralPdf = await PDFDocument.load(
      await generateTestCharacterSheet(astralView, '2014-official'),
    )
    const form = astralPdf.getForm()
    expect(form.getTextField('SpellcastingAbility 2').getText()).toBe('Intelligence')
    expect(form.getTextField('SpellPage2__Spellcasting Class 2').getText()).toBe(
      'Magic Initiate (Cleric)',
    )
    expect(form.getTextField('SpellPage2__SpellcastingAbility 2').getText()).toBe('Wisdom')
    expect(form.getTextField('SpellPage2__SlotsTotal 19').getText() ?? '').toBe('')
    const featFields = form
      .getFields()
      .filter((field) => field.getName().startsWith('SpellPage2__'))
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
    expect(featFields).toEqual(expect.arrayContaining(['Guidance', 'Toll the Dead', 'Bless']))
    expect(view(reopened).actions).toContainEqual(
      expect.objectContaining({
        name: 'Bless',
        active: true,
        description: expect.stringContaining('once per long rest through the feat'),
      }),
    )
  }, 20_000)

  it('qualifies the five Strixhaven college pools and Lorehold’s full spell lifecycle', async () => {
    const allowedSources = ['PHB', 'SCC', 'XGE']
    const rules = (sources = allowedSources) =>
      filterCharacterGameData(gameData, { originSystem: '2014', allowedSources: sources })
    const catalog = rules()
    const lookups = (current = catalog) => ({
      ...buildGameDataLookups(current),
      featExpertiseFeats: current.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(current),
    })
    const calculate = (character: Character, current = catalog) =>
      createCharacterCalculationContext(character, lookups(current), gameData.lookups)
    const apply = (character: Character, name: string, source: string) => {
      const background = catalog.backgrounds.find(
        (row) => row.name === name && row.source === source,
      )
      if (!background) throw new Error(`Missing ${name}|${source}`)
      const result = applyBackgroundSelectionCommand(
        character,
        character.provenance,
        background,
        ['_'],
        buildItemLookup([...catalog.itemsBase, ...catalog.items]),
      )
      return characterPersistenceSchema.parse(applyCharacterCommandResult(character, result))
    }
    const base = makeCharacterFixture({
      race: '',
      background: '',
      backgroundSource: undefined,
      allowedSources,
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 1 }],
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 12,
        wisdom: 10,
        charisma: 16,
      },
    })
    const priorSave = apply(base, 'Lorehold Student', 'SCC')
    const target = {
      name: 'Strixhaven Initiate',
      source: 'SCC',
      fixedGrant: true,
      grantVariant: 'lorehold',
    }
    const owner = priorSave.provenance.feats['strixhaven initiate']
    expect(owner).toMatchObject([
      {
        sourceType: 'background',
        sourceName: 'Lorehold Student',
        sourceRef: 'SCC',
        grantSource: 'scc',
        grantType: 'fixed',
        grantVariant: 'lorehold',
      },
    ])
    const options: FeatOptionSelections = {
      spellcastingAbility: 'cha',
      spells: ['Light|PHB', 'Thaumaturgy|PHB', 'Magic Missile|PHB'],
    }
    const confirm = (
      actor: Character,
      selections: FeatOptionSelections,
      previous: FeatOptionSelections = {},
      current = catalog,
    ) =>
      confirmFeatOptionsCommand(actor, target, previous, selections, {
        effectiveCharacter: calculate(actor, current).character,
        feats: current.feats,
        spells: current.spells,
        lookups: lookups(current),
      })
    for (const spells of [
      ['Light|PHB', 'Fire Bolt|PHB', 'Magic Missile|PHB'],
      ['Light|PHB', 'Light|PHB', 'Magic Missile|PHB'],
      ['Light|XPHB', 'Thaumaturgy|PHB', 'Magic Missile|PHB'],
      ['Light|PHB', 'Thaumaturgy|PHB', 'Dissonant Whispers|PHB'],
      ['Light|PHB', 'Thaumaturgy|PHB', 'Aid|PHB'],
    ])
      expect(() => confirm(priorSave, { ...options, spells })).toThrow(
        /Choose two Lorehold cantrips/,
      )
    expect(() => confirm(priorSave, { ...options, spellcastingAbility: 'con' })).toThrow(
      /Choose two Lorehold cantrips/,
    )
    expect(() => confirm(priorSave, { ...options, abilityScore: 'cha' })).toThrow(
      /Choose two Lorehold cantrips/,
    )
    const light = catalog.spells.find((row) => row.name === 'Light' && row.source === 'PHB')!
    const ambiguousSpells = auditSpellRouteMultiplicity([...catalog.spells, { ...light }])
    expect(() => confirm(priorSave, options, {}, { ...catalog, spells: ambiguousSpells })).toThrow(
      /Choose two Lorehold cantrips/,
    )
    const feat = catalog.feats.find(
      (row) => row.name === target.name && row.source === target.source,
    )!
    const malformed = structuredClone(feat)
    const [row] = malformed.additionalSpells as Array<{ name: unknown }>
    row.name = [row.name]
    expect(getStrixhavenSpellRule(malformed, 'lorehold')).toBeUndefined()
    const conflicting = structuredClone(feat)
    for (const row of conflicting.additionalSpells as Array<{
      name: string
      known: { _: string[] }
    }>) {
      if (row.name.startsWith('Lorehold')) {
        row.known._ = row.known._.map((spell) => (spell === 'light#c' ? 'light|XPHB#c' : spell))
      }
    }
    expect(getStrixhavenSpellRule(conflicting, 'lorehold')).toBeUndefined()
    const background = catalog.backgrounds.find((row) => row.name === 'Lorehold Student')!
    const extraDeclaration = {
      type: 'entries',
      data: { isFeature: true },
      entries: [
        'You gain the {@feat Strixhaven Initiate|SCC} feat and must choose Prismari within it.',
      ],
    }
    expect(
      getClassicFixedBackgroundFeat({
        ...background,
        entries: [...(background.entries ?? []), extraDeclaration],
      }),
    ).toBeUndefined()

    const earlier = { ...priorSave, provenance: { ...priorSave.provenance, feats: {} } }
    const setup = confirm(earlier, options)
    const reopened = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify(applyCharacterCommandResult(earlier, setup))),
    )
    expect(reopened.provenance.feats['strixhaven initiate']).toEqual(owner)
    expect(reopened.fixedFeatOptions?.['strixhaven initiate|scc|lorehold']).toEqual(options)
    const active = calculate(reopened)
    expect(active.abilityScores.total.charisma).toBe(16)
    expect(active.featCastings[0]?.detail).toMatchObject({
      sourceName: 'Strixhaven Initiate (Lorehold)',
      spellcastingAbility: 'charisma',
      spellSaveDC: 13,
      spellAttackBonus: 5,
    })
    expect(active.classCasting.slots).toEqual(calculate(base).classCasting.slots)
    expect(active.featCastings[0]?.spellUses[0]?.note).toMatch(
      /once per long rest.*any spell slots you have/,
    )
    expect(calculate(reopened, rules(['PHB', 'XGE'])).featCastings[0]).toBeUndefined()
    expect(() => confirm(priorSave, options, {}, rules(['PHB', 'XGE']))).toThrow(/current rules/)
    const changedAbility = confirm(reopened, { ...options, spellcastingAbility: 'wis' }, options)
    expect(changedAbility.featSetupChange).toMatchObject({
      before: { spellcastingAbility: 'cha' },
      after: { spellcastingAbility: 'wis' },
    })
    const expandedPick = {
      spellcastingAbility: 'int',
      spells: ['Light|PHB', 'Sacred Flame|PHB', 'Absorb Elements|XGE'],
    } as const
    const updated = applyCharacterCommandResult(
      reopened,
      confirm(reopened, { ...expandedPick, spells: [...expandedPick.spells] }, options),
    )
    expect(calculate(updated, rules(['PHB', 'SCC'])).featCastings[0]?.spellUses[0]).toBeUndefined()
    expect(calculate(updated).featCastings[0]?.spellUses[0]?.reference).toBe('Absorb Elements|XGE')
    const clericPick: FeatOptionSelections = {
      spellcastingAbility: 'wis',
      spells: ['Sacred Flame|PHB', 'Thaumaturgy|PHB', 'Bless|PHB'],
    }
    expect(
      calculate(applyCharacterCommandResult(priorSave, confirm(priorSave, clericPick)))
        .featCastings[0]?.spellUses[0]?.reference,
    ).toBe('Bless|PHB')

    const manual = applyCharacterCommandResult(
      priorSave,
      setProfileSpells(
        priorSave,
        priorSave.provenance,
        'special:unrestricted',
        [],
        ['Magic Missile|PHB'],
        lookups().spellsByKey,
      ),
    )
    const both = applyCharacterCommandResult(manual, confirm(manual, options))
    const replaced = apply(both, 'Acolyte', 'PHB')
    expect(replaced.provenance.feats['strixhaven initiate']).toBeUndefined()
    expect(replaced.fixedFeatOptions?.['strixhaven initiate|scc|lorehold']).toBeUndefined()
    expect(replaced.spells.spellProfiles.flatMap(({ spellsKnown }) => spellsKnown)).toContain(
      'Magic Missile|PHB',
    )

    const view = createCharacterSheetViewModel(reopened, gameData.lookups!, lookups())
    const pdf = await PDFDocument.load(await generateTestCharacterSheet(view, '2014-official'))
    const form = pdf.getForm()
    expect(form.getTextField('SpellcastingAbility 2').getText()).toBe('Intelligence')
    expect(form.getTextField('SlotsTotal 19').getText()).toBe('2')
    expect(form.getTextField('SpellPage2__Spellcasting Class 2').getText()).toBe(
      'Strixhaven Initiate (Lorehold)',
    )
    expect(form.getTextField('SpellPage2__SpellcastingAbility 2').getText()).toBe('Charisma')
    expect(form.getTextField('SpellPage2__SlotsTotal 19').getText() ?? '').toBe('')
    const printed = form
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
    expect(printed).toEqual(expect.arrayContaining(['Light', 'Thaumaturgy', 'Magic Missile']))
    expect(printed.join(' ')).toMatch(/any spell slots you have/)
    expect(view.actions).toContainEqual(
      expect.objectContaining({
        name: 'Magic Missile',
        active: true,
        description: expect.stringContaining('using any spell slots'),
      }),
    )

    for (const [college, classes, cantrips, spell] of [
      ['Prismari', 'bard|sorcerer', ['Fire Bolt', 'Prestidigitation', 'Ray of Frost'], 'Bane'],
      ['Quandrix', 'druid|wizard', ['Druidcraft', 'Guidance', 'Mage Hand'], 'Entangle'],
      ['Silverquill', 'bard|cleric', ['Sacred Flame', 'Thaumaturgy', 'Vicious Mockery'], 'Bless'],
      [
        'Witherbloom',
        'druid|wizard',
        ['Chill Touch', 'Druidcraft', 'Spare the Dying'],
        'Magic Missile',
      ],
    ] as const) {
      const variant = college.toLowerCase()
      const selected = apply(base, `${college} Student`, 'SCC')
      const currentTarget = { ...target, grantVariant: variant }
      const refs = cantrips.map((cantrip) => `${cantrip}|PHB`)
      const spellReference = `${spell}|PHB`
      const rule = getStrixhavenSpellRule(feat, variant)
      expect(rule?.cantrips.pool.slice().sort()).toEqual(
        refs.map((ref) => ref.toLowerCase()).sort(),
      )
      expect(rule?.limited.filter?.classes.slice().sort().join('|')).toBe(classes)
      const choices: FeatOptionSelections = {
        spellcastingAbility: 'wis',
        spells: [...refs.slice(0, 2), spellReference],
      }
      const authority = {
        effectiveCharacter: calculate(selected).character,
        feats: catalog.feats,
        spells: catalog.spells,
        lookups: lookups(),
      }
      expect(() =>
        confirmFeatOptionsCommand(
          selected,
          currentTarget,
          {},
          {
            ...choices,
            spells: [refs[0], 'Light|PHB', spellReference],
          },
          authority,
        ),
      ).toThrow(/Choose two/)
      const result = confirmFeatOptionsCommand(selected, currentTarget, {}, choices, authority)
      const saved = characterPersistenceSchema.parse(applyCharacterCommandResult(selected, result))
      expect(saved.fixedFeatOptions?.[`strixhaven initiate|scc|${variant}`]).toEqual(choices)
      expect(calculate(saved).featCastings[0]).toMatchObject({
        detail: { sourceName: `Strixhaven Initiate (${college})`, spellcastingAbility: 'wisdom' },
        spellUses: [{ reference: spellReference, allowsSpellSlots: true }],
      })
    }
    const switchedCollege = apply(reopened, 'Prismari Student', 'SCC')
    expect(switchedCollege.fixedFeatOptions?.['strixhaven initiate|scc|lorehold']).toBeUndefined()
    expect(calculate(switchedCollege).featCastings[0]).toBeUndefined()
  }, 20_000)

  it('revised Strixhaven students complete their exact college feat with revised spells', async () => {
    const allowedSources = ['SCC', 'XPHB']
    const getCatalog = (sources = allowedSources) =>
      filterCharacterGameData(gameData, { originSystem: '2024', allowedSources: sources })
    const catalog = getCatalog()
    const lookups = buildGameDataLookups(catalog)
    const calculate = (actor: Character, sources = lookups) =>
      createCharacterCalculationContext(actor, sources, gameData.lookups)
    const base = makeCharacterFixture({ originSystem: '2024', allowedSources, background: '' })
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Strixhaven Initiate' && source === 'SCC',
    )!
    const targets = [
      ['Lorehold', ['Light', 'Sacred Flame', 'Thaumaturgy'], 'Magic Missile'],
      ['Prismari', ['Fire Bolt', 'Prestidigitation', 'Ray of Frost'], 'Bane'],
      ['Quandrix', ['Druidcraft', 'Guidance', 'Mage Hand'], 'Entangle'],
      ['Silverquill', ['Sacred Flame', 'Thaumaturgy', 'Vicious Mockery'], 'Bless'],
      ['Witherbloom', ['Chill Touch', 'Druidcraft', 'Spare the Dying'], 'Magic Missile'],
    ] as const
    for (const [college, pool, levelOne] of targets) {
      const background = catalog.backgrounds.find(
        ({ name, source }) => name === `${college} Student` && source === 'SCC',
      )!
      const variant = college.toLowerCase()
      const target = {
        name: feat.name,
        source: feat.source,
        fixedGrant: true,
        grantVariant: variant,
      }
      const actor = applyCharacterCommandResult(
        base,
        applyBackgroundSelectionCommand(base, base.provenance, background, [], lookups.itemLookup),
      )
      const grant = actor.provenance.feats['strixhaven initiate'][0]
      expect(grant).toMatchObject({
        sourceName: background.name,
        grantSource: 'scc',
        grantVariant: variant,
      })
      expect(getStrixhavenSpellRule(feat, variant)?.cantrips.pool.slice().sort()).toEqual(
        pool.map((name) => `${name.toLowerCase()}|xphb`).sort(),
      )
      const choices: FeatOptionSelections = {
        spellcastingAbility: 'wis',
        spells: [`${pool[0]}|XPHB`, `${pool[1]}|XPHB`, `${levelOne}|XPHB`],
      }
      const authority = {
        effectiveCharacter: calculate(actor).character,
        feats: catalog.feats,
        spells: catalog.spells,
        lookups,
      }
      expect(() =>
        confirmFeatOptionsCommand(
          actor,
          target,
          {},
          {
            ...choices,
            spells: [`${pool[0]}|PHB`, `${pool[1]}|XPHB`, `${levelOne}|XPHB`],
          },
          authority,
        ),
      ).toThrow(/Choose two/)
      let earlier = characterPersistenceSchema.parse({
        ...actor,
        provenance: {
          ...actor.provenance,
          feats: {
            ...actor.provenance.feats,
            'strixhaven initiate': [{ ...grant, grantVariant: undefined }],
          },
        },
      })
      const oldOptions = {
        spellcastingClass: 'Prismari 1',
        spells: ['Dissonant Whispers|XPHB'],
      } satisfies FeatOptionSelections
      if (college === 'Lorehold') {
        earlier = characterPersistenceSchema.parse(
          applyCharacterCommandResult(
            earlier,
            commitFeatOptionsCommand(
              earlier,
              earlier.provenance,
              { name: feat.name, source: feat.source, fixedGrant: true },
              oldOptions,
              catalog.spells,
            ),
          ),
        )
        expect(earlier.fixedFeatOptions?.['strixhaven initiate|scc|']).toEqual(oldOptions)
        const savedProfiles = earlier.spells.spellProfiles.flatMap(({ cantrips, spellsKnown }) => [
          ...cantrips,
          ...spellsKnown,
        ])
        expect(savedProfiles).toContain('Dissonant Whispers|XPHB')
        for (const current of [lookups, buildGameDataLookups(getCatalog(['XPHB']))]) {
          const effective = calculate(earlier, current).character
          const spells = effective.spells.spellProfiles.flatMap(({ cantrips, spellsKnown }) => [
            ...cantrips,
            ...spellsKnown,
          ])
          expect(spells).not.toContain('Dissonant Whispers|XPHB')
        }
      }
      const result = confirmFeatOptionsCommand(earlier, target, {}, choices, authority)
      const saved = characterPersistenceSchema.parse(
        JSON.parse(JSON.stringify(applyCharacterCommandResult(earlier, result))),
      )
      expect(saved.fixedFeatOptions?.[`strixhaven initiate|scc|${variant}`]).toEqual(choices)
      expect(saved.provenance.feats['strixhaven initiate']).toEqual([grant])
      const mascot = catalog.feats.find(
        ({ name, source }) => name === 'Strixhaven Mascot' && source === 'SCC',
      )!
      const mascotOwner = applyCharacterCommandResult(
        saved,
        replaceBonusFeatSelectionsCommand(saved, saved.provenance, [mascot]),
      )
      const expectedMascot = {
        lorehold: 'Spirit Statue Mascot',
        prismari: 'Art Elemental Mascot',
        quandrix: 'Fractal Mascot',
        silverquill: 'Inkling Mascot',
        witherbloom: 'Pest Mascot',
      }[variant]!
      expect(getFamiliarBenefits(mascotOwner, lookups).mascots[0].forms).toEqual([
        { name: expectedMascot.toLowerCase(), source: 'SCC' },
      ])
      expect(calculate(saved).featCastings[0]).toMatchObject({
        detail: { sourceName: `Strixhaven Initiate (${college})`, spellcastingAbility: 'wisdom' },
        spellUses: [{ reference: `${levelOne}|XPHB`, allowsSpellSlots: true }],
      })
      expect(
        calculate(saved, buildGameDataLookups(getCatalog(['XPHB']))).featCastings,
      ).toHaveLength(0)
      if (college !== 'Lorehold') continue
      expect(saved.fixedFeatOptions?.['strixhaven initiate|scc|']).toEqual(oldOptions)
      expect(saved.spells.spellProfiles.flatMap(({ spellsKnown }) => spellsKnown)).not.toContain(
        'Dissonant Whispers|XPHB',
      )
      const imported = characterPersistenceSchema.parse({
        ...saved,
        provenance: {
          ...saved.provenance,
          feats: {
            ...saved.provenance.feats,
            'strixhaven initiate': [
              {
                ...grant,
                grantVariant: ' LoReHoLd ',
                sourceName: ' LOREHOLD Student ',
                sourceRef: ' sCc ',
              },
            ],
          },
        },
      })
      expect(calculate(imported).featCastings[0]).toEqual(calculate(saved).featCastings[0])
      expect(calculate(imported).character.provenance.feats['strixhaven initiate']).toHaveLength(1)
      expect(
        calculate(imported, buildGameDataLookups(getCatalog(['XPHB']))).featCastings,
      ).toHaveLength(0)
      const sheet = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
      const pdf = await PDFDocument.load(await generateTestCharacterSheet(sheet, '2024-official'))
      const printed = pdf
        .getForm()
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
        .join(' ')
        .replace(/\s+/g, ' ')
      expect(printed).toMatch(/Magic Missile.*Strixhaven Initiate \(Lorehold\).*level 1/i)
    }
  }, 20_000)

  it.each([
    ['2014', 'PHB'],
    ['2024', 'XPHB'],
  ] as const)('%s Giant Foundling strikes qualify only their exact earned feat', async (edition, core) => {
    const allowedSources = [core, 'BGG']
    const catalog = filterCharacterGameData(gameData, { originSystem: edition, allowedSources })
    const lookups = {
      ...buildGameDataLookups(catalog),
      featExpertiseFeats: catalog.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(catalog),
    }
    const background = catalog.backgrounds.find(
      ({ name, source }) => name === 'Giant Foundling' && source === 'BGG',
    )!
    const strikes = [
      ['Cloud Strike', 'Guile of the Cloud Giant'],
      ['Fire Strike', 'Ember of the Fire Giant'],
      ['Frost Strike', 'Fury of the Frost Giant'],
      ['Hill Strike', 'Vigor of the Hill Giant'],
      ['Stone Strike', 'Keenness of the Stone Giant'],
      ['Storm Strike', 'Soul of the Storm Giant'],
    ] as const
    const strikeTarget = { name: 'Strike of the Giants', source: 'BGG', fixedGrant: true }
    const strikeRules = catalog.feats.find(
      ({ name, source }) => name === strikeTarget.name && source === strikeTarget.source,
    )!
    const dependents = strikes.map(
      ([, featName]) =>
        catalog.feats.find(({ name, source }) => name === featName && source === 'BGG')!,
    )
    const base = makeCharacterFixture({
      originSystem: edition,
      allowedSources,
      race: '',
      background: '',
      backgroundSource: undefined,
      classProgression: [{ name: 'Fighter', source: core, levels: 4 }],
    })
    const actor = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, [], lookups.itemLookup),
    )
    const calculate = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    const confirm = (character: Character, featVariant: string, expected = {}) =>
      applyCharacterCommandResult(
        character,
        confirmFeatOptionsCommand(
          character,
          strikeTarget,
          expected,
          { featVariant },
          {
            effectiveCharacter: calculate(character).character,
            feats: catalog.feats,
            lookups,
          },
        ),
      )
    const statuses = (character: Character, current = lookups) => {
      const snapshot = buildPrerequisiteSnapshot({
        character,
        featCatalog: current.featExpertiseFeats,
        featOriginLookups: current,
        classChoiceFeatureCatalogs: current.classChoiceFeatureCatalogs,
      })
      return dependents.map((feat) => checkAllPrerequisites(feat, snapshot).status)
    }
    expect(
      hasReachableFeatSetup(actor, calculate(actor).character, strikeTarget, strikeRules, catalog),
    ).toBe(true)
    expect(statuses(actor)).toEqual(strikes.map(() => 'unmet'))
    expect(() => confirm(actor, 'Rune Strike')).toThrow(/required feat choices/)
    for (const [index, [variant]] of strikes.entries()) {
      const saved = characterPersistenceSchema.parse(
        JSON.parse(JSON.stringify(confirm(actor, variant))),
      )
      expect(saved.fixedFeatOptions?.['strike of the giants|bgg|']).toEqual({
        featVariant: variant,
      })
      expect(statuses(saved)).toEqual(strikes.map((_, i) => (i === index ? 'met' : 'unmet')))
      expect(calculate(saved).giantStrike?.name).toBe(variant)
      if (variant !== 'Stone Strike') continue
      for (const extra of [{ spellcastingAbility: 'wis' }, { spells: [`Guidance|${core}`] }]) {
        const invalidSetup = characterPersistenceSchema.parse(
          JSON.parse(
            JSON.stringify({
              ...saved,
              fixedFeatOptions: {
                ...saved.fixedFeatOptions,
                'strike of the giants|bgg|': { featVariant: variant, ...extra },
              },
            }),
          ),
        )
        expect(calculate(invalidSetup).giantStrike).toBeUndefined()
        expect(statuses(invalidSetup)[index]).toBe('unmet')
      }
      const earlier = { ...saved, classProgression: [{ name: 'Fighter', source: core, levels: 3 }] }
      expect(statuses(earlier)[index]).toBe('unmet')
      const changed = confirm(saved, 'Cloud Strike', { featVariant: 'Stone Strike' })
      expect(statuses(changed)[index]).toBe('unmet')
      const withoutSource = filterCharacterGameData(gameData, {
        originSystem: edition,
        allowedSources: [core],
      })
      expect(
        statuses(saved, {
          ...buildGameDataLookups(withoutSource),
          featExpertiseFeats: withoutSource.feats,
          classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(withoutSource),
        })[index],
      ).not.toBe('met')

      const view = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
      expect(view.feats).toContainEqual(
        expect.objectContaining({
          name: strikeTarget.name,
          source: 'BGG',
          selectedBenefit: 'Stone Strike',
        }),
      )
      const pdf = await PDFDocument.load(
        await generateTestCharacterSheet(view, `${edition}-official`),
      )
      const text = pdf
        .getForm()
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
        .join(' ')
      expect(text).toMatch(/Strike of the Giants \(Stone Strike\).*1d6 force/is)
      expect(text).not.toContain('Cloud Strike')
    }
  })

  it.each([
    ['2014', 'PHB', 'XGE', 'Half-Orc', 150],
    ['2024', 'XPHB', 'XPHB', 'Dragonborn', 180],
  ] as const)('%s Keenness composes with exact race and Gloom Stalker sight', async (edition, core, subclassSource, raceWithSight, combinedRange) => {
    const allowedSources = [...new Set([core, subclassSource, 'BGG'])]
    const catalog = filterCharacterGameData(gameData, { originSystem: edition, allowedSources })
    const buildLookups = (rules = catalog) => ({
      ...buildGameDataLookups(rules),
      featExpertiseFeats: rules.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(rules),
    })
    const lookups = buildLookups()
    const calculate = (actor: Character, current = lookups) =>
      createCharacterCalculationContext(actor, current, gameData.lookups)
    const range = (actor: Character, current = lookups) =>
      calculate(actor, current).senses.find(({ type }) => type.toLowerCase() === 'darkvision')
        ?.range
    const background = catalog.backgrounds.find(
      ({ name, source }) => name === 'Giant Foundling' && source === 'BGG',
    )!
    const base = makeCharacterFixture({
      originSystem: edition,
      allowedSources,
      race: '',
      background: '',
      backgroundSource: undefined,
      classProgression: [{ name: 'Ranger', source: core, levels: 4 }],
      abilityScores: {
        strength: 10,
        constitution: 15,
        dexterity: 14,
        intelligence: 10,
        wisdom: 13,
        charisma: 10,
      },
    })
    const pickRace = (actor: Character, name: string) => {
      const race = catalog.races.find((row) => row.name === name && row.source === core)!
      return applyCharacterCommandResult(
        actor,
        applyRaceSelectionCommand(actor, actor.provenance, race, undefined, 0, () => []),
      )
    }
    const started = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, [], lookups.itemLookup),
    )
    const human = pickRace(started, 'Human')
    const strike = { name: 'Strike of the Giants', source: 'BGG', fixedGrant: true }
    const feat = { name: 'Keenness of the Stone Giant', source: 'BGG' }
    const confirm = (
      actor: Character,
      target: typeof strike | (typeof feat & { selectionKind: 'ordinary' }),
      options: FeatOptionSelections,
      expected = {},
    ) =>
      applyCharacterCommandResult(
        actor,
        confirmFeatOptionsCommand(actor, target, expected, options, {
          effectiveCharacter: calculate(actor).character,
          feats: catalog.feats,
          lookups,
        }),
      )
    const chooseStrike = confirm(human, strike, { featVariant: 'Stone Strike' })
    const gloom = {
      ...chooseStrike,
      classProgression: [
        { name: 'Ranger', source: core, levels: 4, subclass: 'Gloom Stalker', subclassSource },
      ],
    }
    expect(range(chooseStrike)).toBeUndefined()
    expect(range(gloom)).toBe(60)
    const earn = (actor: Character) =>
      applyCharacterCommandResult(
        actor,
        replaceFeatSelectionsCommand(actor, actor.provenance, [
          { ...feat, className: 'Ranger', classSource: core, classLevel: 4 },
        ]),
      )
    const featTarget = { ...feat, selectionKind: 'ordinary' as const }
    const setup = (actor: Character) =>
      characterPersistenceSchema.parse(
        JSON.parse(JSON.stringify(confirm(earn(actor), featTarget, { abilityScore: 'wis' }))),
      )
    const plain = setup(chooseStrike)
    const combined = setup(pickRace(gloom, raceWithSight))
    expect(range(plain)).toBe(60)
    expect(range(setup(pickRace(chooseStrike, raceWithSight)))).toBe(120)
    expect(range(setup(gloom))).toBe(120)
    expect(range(combined)).toBe(combinedRange)
    const sources = calculate(setup(gloom)).effects.sourceDeclarations.filter(
      ({ target }) => target.kind === 'sense' && target.sense === 'darkvision',
    )
    expect(sources).toMatchObject([
      { label: 'Umbral Sight', operation: { kind: 'base', value: 60 } },
      { label: 'Cavernous Sight', operation: { kind: 'add', value: 60 } },
    ])
    const manualSight = (actor: Character, operation: NumericEffectOperation) => ({
      ...actor,
      manualEffects: [
        {
          id: 'test-manual-sight',
          label: 'Manual sight adjustment',
          target: { kind: 'sense', sense: 'darkvision' },
          operation,
          source: { kind: 'manual', name: 'Manual adjustment' },
        } satisfies CharacterEffect,
      ],
    })
    expect(range(manualSight(plain, { kind: 'add', value: -30 }))).toBe(30)
    expect(range(manualSight(plain, { kind: 'multiply', value: 2 }))).toBe(120)
    expect(range(manualSight(combined, { kind: 'add', value: -90 }))).toBe(combinedRange - 90)
    const overrideView = createCharacterSheetViewModel(
      manualSight(combined, { kind: 'override', value: 30 }),
      gameData.lookups!,
      lookups,
    )
    expect(overrideView.feats.find(({ name }) => name === feat.name)?.description).toContain(
      'Cavernous Sight: +60 ft. darkvision. Effective darkvision 30 ft.',
    )
    expect(range(earn(gloom))).toBe(120)
    expect(calculate(earn(gloom)).stoneThrow).toBeUndefined()
    const swapped = confirm(
      combined,
      strike,
      { featVariant: 'Cloud Strike' },
      { featVariant: 'Stone Strike' },
    )
    expect(range(swapped)).toBe(edition === '2014' ? 90 : combinedRange)
    expect(calculate(swapped).abilityScores.total.wisdom).toBe(edition === '2014' ? 13 : 14)
    const withoutSource = buildLookups(
      filterCharacterGameData(gameData, {
        originSystem: edition,
        allowedSources: allowedSources.filter((source) => source !== 'BGG'),
      }),
    )
    expect(range(combined, withoutSource)).toBe(combinedRange - 60)
    expect(calculate(combined, withoutSource).abilityScores.total.wisdom).toBe(13)
    expect(calculate(combined, withoutSource).stoneThrow).toBeUndefined()
    if (edition === '2024') {
      const exact = catalog.feats.find(
        ({ name, source }) => name === feat.name && source === feat.source,
      )!
      const duplicated = { ...lookups, featExpertiseFeats: [...catalog.feats, { ...exact }] }
      expect(range(combined, duplicated)).toBe(combinedRange - 60)
      expect(calculate(combined, duplicated).stoneThrow).toBeUndefined()
    }
    expect(
      range(
        applyCharacterCommandResult(
          combined,
          replaceFeatSelectionsCommand(combined, combined.provenance, []),
        ),
      ),
    ).toBe(combinedRange - 60)

    const view = createCharacterSheetViewModel(combined, gameData.lookups!, lookups)
    expect(view.visionSummary).toBe(`Darkvision ${combinedRange} ft.`)
    const stone = view.actions.filter((action) => action.source.name === feat.name)
    expect(stone).toMatchObject([
      {
        name: 'Stone Throw',
        kind: 'bonus-action',
        active: true,
        attackBonus: 4,
        range: '60 ft.',
        damage: [{ dice: '1d10', bonus: 0, damageType: 'force' }],
        save: { ability: 'strength', dc: 12 },
        description: expect.stringMatching(/2 uses.*long rest/i),
      },
    ])
    const constitution = confirm(
      combined,
      featTarget,
      { abilityScore: 'con' },
      { abilityScore: 'wis' },
    )
    const updated = createCharacterSheetViewModel(constitution, gameData.lookups!, lookups)
    expect(updated.actions.find(({ name }) => name === 'Stone Throw')).toMatchObject({
      attackBonus: 5,
      save: { dc: 13 },
    })
    const pdf = await PDFDocument.load(
      await generateTestCharacterSheet(view, `${edition}-official`),
    )
    const text = pdf
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
      .join(' ')
      .replace(/\s+/g, ' ')
    expect(text).toMatch(/Stone Throw.*\+4.*DC 12.*2 uses/is)
    expect(text).toContain(
      `Cavernous Sight: +60 ft. darkvision. Effective darkvision ${combinedRange} ft.`,
    )
  })

  describe.each([
    ['2014', 'PHB'],
    ['2024', 'XPHB'],
  ] as const)('%s conditional feat prerequisites', (edition, core) => {
    const makeFixture = () => {
      const allowedSources = [core, 'DSotDQ', 'SatO']
      const filtered = (sources = allowedSources) =>
        filterCharacterGameData(gameData, { originSystem: edition, allowedSources: sources })
      const catalog = filtered()
      const lookup = (current = catalog) => ({
        ...buildGameDataLookups(current),
        featExpertiseFeats: current.feats,
        classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(current),
      })
      const lookups = lookup()
      const calculate = (actor: Character, current = lookups) =>
        createCharacterCalculationContext(actor, current, gameData.lookups)
      const read = (actor: Character) =>
        characterPersistenceSchema.parse(JSON.parse(JSON.stringify(actor)))
      const base = makeCharacterFixture({
        originSystem: edition,
        allowedSources,
        background: '',
        backgroundSource: undefined,
        classProgression: [{ name: 'Wizard', source: core, levels: 4 }],
      })
      const chooseBackground = (name: string, source: string) => {
        const row = catalog.backgrounds.find(
          (background) => background.name === name && background.source === source,
        )!
        return applyCharacterCommandResult(
          base,
          applyBackgroundSelectionCommand(base, base.provenance, row, [], lookups.itemLookup),
        )
      }
      const owned = (name: string, source: string) =>
        catalog.feats.find((feat) => feat.name === name && feat.source === source)!
      const status = (
        actor: Character,
        names: readonly string[],
        source: string,
        current = lookups,
      ) => {
        const snapshot = buildPrerequisiteSnapshot({
          character: actor,
          featCatalog: current.featExpertiseFeats,
          featOriginLookups: current,
          classChoiceFeatureCatalogs: current.classChoiceFeatureCatalogs,
        })
        return names.map((name) => checkAllPrerequisites(owned(name, source), snapshot).status)
      }
      const confirm = (
        actor: Character,
        name: string,
        source: string,
        options: FeatOptionSelections,
        before: FeatOptionSelections = {},
        effectiveCharacter = calculate(actor).character,
      ) =>
        read(
          applyCharacterCommandResult(
            actor,
            confirmFeatOptionsCommand(actor, { name, source, fixedGrant: true }, before, options, {
              effectiveCharacter,
              feats: catalog.feats,
              spells: catalog.spells,
              lookups,
            }),
          ),
        )
      return {
        calculate,
        catalog,
        chooseBackground,
        confirm,
        filtered,
        lookup,
        read,
        status,
        allowedSources,
        base,
        lookups,
        owned,
      }
    }

    it('moon choices unlock only their exact Adept feats', () => {
      const { calculate, catalog, chooseBackground, confirm, filtered, lookup, read, status } =
        makeFixture()
      const moons = [
        ['Nuitari', 'Adept of the Black Robes', 'False Life', 'Hex'],
        ['Lunitari', 'Adept of the Red Robes', 'Disguise Self', 'Feather Fall'],
        ['Solinari', 'Adept of the White Robes', 'Shield', 'Protection from Evil and Good'],
      ] as const
      const mage = chooseBackground('Mage of High Sorcery', 'DSotDQ')
      const effectiveMage = calculate(mage).character
      const initiate = 'Initiate of High Sorcery'
      const moonNames = moons.map(([, name]) => name)
      expect(status(mage, moonNames, 'DSotDQ')).toEqual(moonNames.map(() => 'unmet'))
      for (const [index, [moon, , first, second]] of moons.entries()) {
        const selected = [first, second].map((spell) => `${spell}|${core}`)
        const options = {
          featVariant: moon,
          spellcastingAbility: 'int',
          spells: [`Light|${core}`, ...selected],
        } satisfies FeatOptionSelections
        const saved = confirm(mage, initiate, 'DSotDQ', options, {}, effectiveMage)
        expect(status(saved, moonNames, 'DSotDQ')).toEqual(
          moonNames.map((_, position) => (position === index ? 'met' : 'unmet')),
        )
        const context = calculate(saved)
        expect(status(context.character, moonNames, 'DSotDQ')[index]).toBe('met')
        expect(context.featCastings[0]?.profile.cantrips).toEqual([`Light|${core}`])
        expect(context.featCastings[0]?.spellUses.map(({ reference }) => reference)).toEqual(
          selected,
        )
        if (moon !== 'Solinari') continue
        const trimmed = confirm(
          saved,
          initiate,
          'DSotDQ',
          { ...options, spells: options.spells.slice(0, 2) },
          saved.fixedFeatOptions?.['initiate of high sorcery|dsotdq|'],
        )
        expect(status(trimmed, moonNames, 'DSotDQ')[index]).toBe('met')
        const cleared = confirm(
          saved,
          initiate,
          'DSotDQ',
          { ...options, spells: [] },
          saved.fixedFeatOptions?.['initiate of high sorcery|dsotdq|'],
        )
        expect(status(cleared, moonNames, 'DSotDQ')[index]).toBe('met')
        const key = 'initiate of high sorcery|dsotdq|'
        const pending = read({
          ...saved,
          fixedFeatOptions: { [key]: { featVariant: moon, spellcastingAbility: 'int' } },
        })
        expect(status(pending, moonNames, 'DSotDQ')[index]).toBe('unmet')
        for (const spell of ['Sacred Flame', 'Magic Missile', 'Comprehend Languages']) {
          const reopened = read(
            applyCharacterCommandResult(
              saved,
              editFeatOptionsCommand(
                saved,
                saved.provenance,
                { name: initiate, source: 'DSotDQ', fixedGrant: true },
                options,
                { ...options, spells: [`${spell}|${core}`, ...selected] },
                catalog.spells,
              ),
            ),
          )
          expect(reopened.fixedFeatOptions?.[key].spells).toContain(`${spell}|${core}`)
          expect(status(reopened, moonNames, 'DSotDQ')[index], spell).toBe('unmet')
        }
        const withdrawn = lookup(filtered([core, 'SatO']))
        expect(status(saved, moonNames, 'DSotDQ', withdrawn)[index]).not.toBe('met')
        expect(calculate(saved, withdrawn).featCastings[0]).toBeUndefined()
      }
    })

    it('plane choices unlock only their exact follow-on feats and project their effects', async () => {
      const {
        allowedSources,
        base,
        calculate,
        catalog,
        chooseBackground,
        confirm,
        lookup,
        lookups,
        owned,
        status,
      } = makeFixture()
      const planes = [
        ['Chaotic Outer Plane', 'Cohort of Chaos', 'Minor Illusion', 'poison'],
        ['Evil Outer Plane', 'Baleful Scion', 'Chill Touch', 'necrotic'],
        ['Good Outer Plane', 'Righteous Heritor', 'Sacred Flame', 'radiant'],
        ['Lawful Outer Plane', 'Agent of Order', 'Guidance', 'force'],
        ['The Outlands', 'Outlands Envoy', 'Mage Hand', 'psychic'],
      ] as const
      const scion = 'Scion of the Outer Planes'
      const planeNames = planes.map(([, name]) => name)
      const gate = chooseBackground('Gate Warden', 'SatO')
      const philosopher = chooseBackground('Planar Philosopher', 'SatO')
      const effectiveGate = calculate(gate).character
      const effectivePhilosopher = calculate(philosopher).character
      expect(status(gate, planeNames, 'SatO')).toEqual(planeNames.map(() => 'unmet'))
      expect(status(gate, ['Planar Wanderer'], 'SatO')).toEqual(['met'])
      const withoutStatement = lookup({
        ...catalog,
        backgrounds: catalog.backgrounds.map((row) =>
          row.name === 'Gate Warden' && row.source === 'SatO' ? { ...row, entries: [] } : row,
        ),
      })
      const outlands = confirm(
        gate,
        scion,
        'SatO',
        { featVariant: 'The Outlands', spellcastingAbility: 'wis' },
        {},
        effectiveGate,
      )
      expect(status(outlands, ['Planar Wanderer', 'Outlands Envoy'], 'SatO')).toEqual([
        'met',
        'met',
      ])
      expect(
        status(outlands, ['Planar Wanderer', 'Outlands Envoy'], 'SatO', withoutStatement),
      ).not.toContain('met')
      expect(calculate(outlands, withoutStatement).planarInfusion).toBeUndefined()
      const independent = applyCharacterCommandResult(
        outlands,
        replaceBonusFeatSelectionsCommand(outlands, outlands.provenance, [
          { name: scion, source: 'SatO' },
        ]),
      )
      expect(status(independent, ['Planar Wanderer'], 'SatO', withoutStatement)).toEqual(['met'])
      const unreadableScion = {
        ...(JSON.parse(JSON.stringify(owned(scion, 'SatO'))) as Feat5e),
        additionalSpells: [],
      }
      expect(
        status(gate, ['Planar Wanderer'], 'SatO', {
          ...lookups,
          featExpertiseFeats: [unreadableScion],
        }),
      ).toEqual(['met'])
      expect(
        status(outlands, ['Planar Wanderer'], 'SatO', {
          ...withoutStatement,
          featExpertiseFeats: [unreadableScion],
        }),
      ).not.toContain('met')
      if (edition === '2024') {
        const otherProvider = {
          ...catalog.backgrounds.find(
            (row) => row.name === 'Gate Warden' && row.source === 'SatO',
          )!,
          name: 'Planar Visitor',
          entries: [],
        }
        const withOtherProvider = lookup({
          ...catalog,
          backgrounds: [...catalog.backgrounds, otherProvider],
        })
        const visitor = applyCharacterCommandResult(
          base,
          applyBackgroundSelectionCommand(
            base,
            base.provenance,
            otherProvider,
            [],
            lookups.itemLookup,
          ),
        )
        expect(status(visitor, ['Planar Wanderer'], 'SatO', withOtherProvider)).toEqual(['met'])
        const disputed = {
          ...gameData,
          lookups: undefined,
          spells: gameData.spells.map((spell) =>
            spell.name === 'Guidance' && spell.source === 'PHB'
              ? { ...spell, sourceIdentityConflict: true as const }
              : spell,
          ),
        }
        const blockedCatalog = filterCharacterGameData(disputed, {
          originSystem: edition,
          allowedSources,
        })
        expect(() =>
          confirmFeatOptionsCommand(
            gate,
            { name: scion, source: 'SatO', fixedGrant: true },
            {},
            { featVariant: 'Lawful Outer Plane', spellcastingAbility: 'wis' },
            {
              effectiveCharacter: gate,
              feats: blockedCatalog.feats,
              lookups: lookup(blockedCatalog),
            },
          ),
        ).toThrow('Complete the required feat choices using the current sources.')
      }
      for (const [index, [plane, , cantrip, damageType]] of planes.entries()) {
        const [background, effectiveBackground] =
          index % 2 === 0 ? [gate, effectiveGate] : [philosopher, effectivePhilosopher]
        const saved = confirm(
          background,
          scion,
          'SatO',
          { featVariant: plane, spellcastingAbility: 'wis' },
          {},
          effectiveBackground,
        )
        expect(status(saved, planeNames, 'SatO')).toEqual(
          planeNames.map((_, position) => (position === index ? 'met' : 'unmet')),
        )
        const context = calculate(saved)
        expect(context.featCastings[0]?.profile.cantrips).toEqual([`${cantrip}|${core}`])
        expect(context.effects.declarations).toContainEqual(
          expect.objectContaining({ target: { kind: 'damage-resistance', damageType } }),
        )
        if (plane !== 'The Outlands') continue
        const view = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
        const pdf = await PDFDocument.load(
          await generateTestCharacterSheet(view, `${edition}-official`),
        )
        const text = pdf
          .getForm()
          .getFields()
          .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
          .join(' ')
          .replace(/\s+/g, ' ')
        expect(text).toMatch(/Scion of the Outer Planes \(The Outlands\).*psychic resistance/i)
        expect(text).toContain(cantrip)
      }
    })
  })

  it.each([
    ['2014', 'PHB'],
    ['2024', 'XPHB'],
  ] as const)('%s ordinary Rune Shaper preserves separate moon and rune casting rules', async (edition, core) => {
    const allowedSources = [core, 'BGG', 'DSotDQ']
    const catalog = filterCharacterGameData(gameData, { originSystem: edition, allowedSources })
    const catalogs = buildClassChoiceFeatureCatalogs(catalog)
    const lookups = {
      ...buildGameDataLookups(catalog),
      featExpertiseFeats: catalog.feats,
      classChoiceFeatureCatalogs: catalogs,
    }
    const calculate = (actor: Character) =>
      createCharacterCalculationContext(actor, lookups, gameData.lookups)
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Rune Shaper' && source === 'BGG',
    )!
    const eligibility = (actor: Character) =>
      checkAllPrerequisites(
        feat,
        buildPrerequisiteSnapshot({
          character: actor,
          featCatalog: catalog.feats,
          featOriginLookups: lookups,
          classChoiceFeatureCatalogs: catalogs,
        }),
      ).status
    const base = makeCharacterFixture({
      originSystem: edition,
      allowedSources,
      background: '',
      backgroundSource: undefined,
      classProgression: [{ name: 'Wizard', source: core, levels: 9 }],
    })
    const fighter: Character = {
      ...base,
      classProgression: [{ name: 'Fighter', source: core, levels: 9 }],
    }
    const warlock: Character = {
      ...base,
      classProgression: [{ name: 'Warlock', source: core, levels: 9 }],
    }
    const choose = (actor: Character, name: string, source: string) =>
      applyCharacterCommandResult(
        actor,
        applyBackgroundSelectionCommand(
          actor,
          actor.provenance,
          catalog.backgrounds.find((row) => row.name === name && row.source === source)!,
          [],
          lookups.itemLookup,
        ),
      )
    expect(eligibility(base)).toBe('met')
    expect(eligibility(fighter)).toBe('unmet')
    expect(eligibility(warlock)).toBe('unmet')
    expect(eligibility(choose(fighter, 'Rune Carver', 'BGG'))).toBe('met')
    expect(eligibility({ ...fighter, background: 'Rune Carver', backgroundSource: 'PHB' })).toBe(
      'unmet',
    )

    const config = (
      actor: Character,
      target: Parameters<typeof confirmFeatOptionsCommand>[1],
      options: FeatOptionSelections,
    ) =>
      applyCharacterCommandResult(
        actor,
        confirmFeatOptionsCommand(actor, target, {}, options, {
          effectiveCharacter: calculate(actor).character,
          feats: catalog.feats,
          spells: catalog.spells,
          lookups,
          catalogs,
        }),
      )
    const bonus = applyCharacterCommandResult(
      fighter,
      replaceBonusFeatSelectionsCommand(fighter, fighter.provenance, [feat]),
    )
    expect(() =>
      config(
        bonus,
        { name: feat.name, source: feat.source, selectionKind: 'bonus' },
        { spellcastingAbility: 'cha', spells: [`Fog Cloud|${core}`, `Goodberry|${core}`] },
      ),
    ).toThrow(/requires the Spellcasting feature/)
    const moon = config(
      choose(base, 'Mage of High Sorcery', 'DSotDQ'),
      { name: 'Initiate of High Sorcery', source: 'DSotDQ', fixedGrant: true },
      {
        featVariant: 'Lunitari',
        spellcastingAbility: 'int',
        spells: [`Light|${core}`, `Disguise Self|${core}`, `Feather Fall|${core}`],
      },
    )
    const earned = applyCharacterCommandResult(
      moon,
      replaceFeatSelectionsCommand(moon, moon.provenance, [
        {
          name: feat.name,
          source: feat.source,
          className: 'Wizard',
          classSource: core,
          classLevel: 4,
        },
      ]),
    )
    const target = { name: feat.name, source: feat.source, selectionKind: 'ordinary' as const }
    expect(() =>
      config(earned, target, {
        spellcastingAbility: 'cha',
        spells: [`Disguise Self|${core}`, `Shield|${core}`],
      }),
    ).toThrow()
    const choices = {
      spellcastingAbility: 'cha' as const,
      spells: [`Disguise Self|${core}`, `Chromatic Orb|${core}`],
    }
    const setup = config(earned, target, choices)
    const saved = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(setup)))
    const context = calculate(saved)
    const known = context.featCastings.map(({ profile }) => [
      profile.label,
      profile.castingAbility,
      profile.spellsKnown,
    ])
    expect(known).toEqual(
      expect.arrayContaining([
        [
          'Initiate of High Sorcery (Lunitari)',
          'int',
          [`Disguise Self|${core}`, `Feather Fall|${core}`],
        ],
        ['Rune Shaper', 'cha', [`Comprehend Languages|${core}`]],
      ]),
    )
    const view = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
    expect(view.spellcastingSources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceName: 'Initiate of High Sorcery (Lunitari)',
          spellcastingAbility: 'intelligence',
        }),
        expect.objectContaining({ sourceName: 'Rune Shaper', spellcastingAbility: 'charisma' }),
      ]),
    )
    expect(view.actions.find(({ name }) => name === 'Disguise Self')).toMatchObject({
      active: true,
      description: expect.stringMatching(
        /Initiate of High Sorcery[\s\S]*Enemy rune|Enemy rune[\s\S]*Initiate of High Sorcery/,
      ),
    })
    expect(view.actions.find(({ name }) => name === 'Chromatic Orb')).toMatchObject({
      active: false,
    })
    expect(view.spellRows.find(({ name }) => name === 'Comprehend Languages')?.ritual).toBe(false)
    const pdf = await PDFDocument.load(
      await generateTestCharacterSheet(view, `${edition}-official`),
    )
    const text = pdf
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
      .join(' ')
      .replace(/\s+/g, ' ')
    expect(text).toContain('Initiate of High Sorcery (Lunitari)')
    expect(text).toMatch(/Disguise Self.*Rune Shaper.*Enemy rune/i)
    const removed = applyCharacterCommandResult(
      saved,
      replaceFeatSelectionsCommand(saved, saved.provenance, []),
    )
    expect(calculate(removed).featCastings.map(({ profile }) => profile.label)).toEqual([
      'Initiate of High Sorcery (Lunitari)',
    ])
    const early = { ...saved, classProgression: [{ ...saved.classProgression[0], levels: 8 }] }
    expect(
      getFeatSetupStatus(
        early,
        calculate(early).character,
        target,
        catalog.feats,
        catalogs,
        lookups,
      ).complete,
    ).toBe(false)
    const mixed = makeCharacterFixture({
      originSystem: edition,
      allowedSources,
      classProgression: [
        { name: 'Fighter', source: core, levels: 9 },
        { name: 'Wizard', source: core, levels: 1 },
      ],
    })
    const learned = config(
      applyCharacterCommandResult(
        mixed,
        replaceFeatSelectionsCommand(mixed, mixed.provenance, [
          {
            name: feat.name,
            source: feat.source,
            className: 'Fighter',
            classSource: core,
            classLevel: 4,
          },
        ]),
      ),
      target,
      choices,
    )
    const retrained = applyCharacterCommandResult(
      learned,
      applyClassProgressionUpdate(learned, learned.provenance, [learned.classProgression[0]]),
    )
    const after = calculate(retrained)
    expect(
      getFeatSetupStatus(retrained, after.character, target, catalog.feats, catalogs, lookups),
    ).toMatchObject({ complete: true, applied: edition === '2024', suspended: edition === '2014' })
    expect(after.featCastings.some(({ profile }) => profile.label === 'Rune Shaper')).toBe(
      edition === '2024',
    )
  })

  describe.each([
    ['2014', 'PHB'],
    ['2024', 'XPHB'],
  ] as const)('%s inherited feat spells', (edition, core) => {
    const makeFixture = () => {
      const allowedSources = [core, 'DSotDQ', 'SatO', 'SCC', 'TCE']
      const catalog = filterCharacterGameData(gameData, { originSystem: edition, allowedSources })
      const lookups = {
        ...buildGameDataLookups(catalog),
        featExpertiseFeats: catalog.feats,
        classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(catalog),
      }
      const calculate = (actor: Character, current = lookups) =>
        createCharacterCalculationContext(actor, current, gameData.lookups)
      const base = makeCharacterFixture({
        originSystem: edition,
        allowedSources,
        background: '',
        backgroundSource: undefined,
        classProgression: [{ name: 'Fighter', source: core, levels: 4 }],
      })
      const choose = (name: string, source: string) =>
        applyCharacterCommandResult(
          base,
          applyBackgroundSelectionCommand(
            base,
            base.provenance,
            catalog.backgrounds.find((row) => row.name === name && row.source === source)!,
            [],
            lookups.itemLookup,
          ),
        )
      const confirm = (
        actor: Character,
        target: Parameters<typeof confirmFeatOptionsCommand>[1],
        selections: FeatOptionSelections,
        expected: FeatOptionSelections = {},
        effectiveCharacter = calculate(actor).character,
      ) =>
        characterPersistenceSchema.parse(
          JSON.parse(
            JSON.stringify(
              applyCharacterCommandResult(
                actor,
                confirmFeatOptionsCommand(actor, target, expected, selections, {
                  effectiveCharacter,
                  feats: catalog.feats,
                  spells: catalog.spells,
                  lookups,
                }),
              ),
            ),
          ),
        )
      const acquire = (actor: Character, name: string, source: string) =>
        applyCharacterCommandResult(
          actor,
          replaceFeatSelectionsCommand(actor, actor.provenance, [
            { name, source, className: 'Fighter', classSource: core, classLevel: 4 },
          ]),
        )
      return { acquire, calculate, choose, confirm, lookups, allowedSources }
    }

    it('Adept spell picks inherit and track the matching Initiate ability', async () => {
      const { acquire, calculate, choose, confirm, lookups } = makeFixture()
      const initiate = { name: 'Initiate of High Sorcery', source: 'DSotDQ', fixedGrant: true }
      const mage = choose('Mage of High Sorcery', 'DSotDQ')
      const moons = [
        [
          'Nuitari',
          'Adept of the Black Robes',
          'False Life',
          'Hex',
          edition === '2014' ? 'Blindness/Deafness|PHB' : "Tasha's Mind Whip|TCE",
        ],
        [
          'Lunitari',
          'Adept of the Red Robes',
          'Disguise Self',
          'Feather Fall',
          edition === '2024' ? 'Blindness/Deafness|XPHB' : 'Invisibility|PHB',
        ],
        [
          'Solinari',
          'Adept of the White Robes',
          'Shield',
          'Detect Evil and Good',
          'Borrowed Knowledge|SCC',
        ],
      ] as const
      for (const [moon, robe, first, second, spell] of moons) {
        const options = {
          featVariant: moon,
          spellcastingAbility: 'wis',
          spells: [`Light|${core}`, `${first}|${core}`, `${second}|${core}`],
        } satisfies FeatOptionSelections
        const prepared = confirm(mage, initiate, options)
        const pending = acquire(prepared, robe, 'DSotDQ')
        const target = { name: robe, source: 'DSotDQ', selectionKind: 'ordinary' as const }
        const effectivePending = calculate(pending).character
        const confirmRobe = (selections: FeatOptionSelections) =>
          confirm(pending, target, selections, {}, effectivePending)
        expect(() => confirmRobe({ spells: [`Shatter|${core}`] })).toThrow(/eligible 2nd-level/)
        expect(() => confirmRobe({ spells: [`Shield|${core}`] })).toThrow(/eligible 2nd-level/)
        expect(() => confirmRobe({ spells: [spell], spellcastingAbility: 'cha' })).toThrow()
        const actor = confirmRobe({ spells: [spell] })
        const casting = (draft: Character, current = lookups) =>
          calculate(draft, current).featCastings.find(({ profile }) => profile.label === robe)
        const confirmedCasting = casting(actor)
        expect(actor.feats[0].options).toEqual({ spells: [spell] })
        expect(confirmedCasting?.profile).toMatchObject({
          castingAbility: 'wis',
          spellsKnown: [spell],
        })
        expect(confirmedCasting?.spellUses[0]).toMatchObject({
          reference: spell,
          allowsSpellSlots: true,
          note: expect.stringMatching(/level 2 once per long rest.*appropriate spell slot/i),
        })
        if (moon !== 'Solinari') continue
        const sheet = createCharacterSheetViewModel(actor, gameData.lookups!, lookups)
        expect(sheet.actions).toContainEqual(
          expect.objectContaining({ name: robe, kind: 'reaction', active: true }),
        )
        const adeptPdf = await PDFDocument.load(
          await generateTestCharacterSheet(sheet, `${edition}-official`),
        )
        const adeptText = adeptPdf
          .getForm()
          .getFields()
          .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
          .join(' ')
          .replace(/\s+/g, ' ')
        expect(adeptText).toMatch(/Borrowed Knowledge.*Adept of the White Robes.*level 2/i)
        const established = actor.fixedFeatOptions?.['initiate of high sorcery|dsotdq|']
        const reapplied = confirm(
          actor,
          initiate,
          { ...options, spellcastingAbility: 'cha' },
          established,
        )
        expect(casting(reapplied)?.profile.castingAbility).toBe('cha')
        const archived = confirm(
          actor,
          initiate,
          {
            featVariant: 'Lunitari',
            spellcastingAbility: 'wis',
            spells: [`Light|${core}`, `Disguise Self|${core}`, `Feather Fall|${core}`],
          },
          established,
        )
        expect(casting(archived)).toBeUndefined()
        expect(archived.feats[0].options).toEqual({ spells: [spell] })
        expect(
          createCharacterSheetViewModel(archived, gameData.lookups!, lookups).actions.some(
            ({ name }) => name === robe,
          ),
        ).toBe(false)
        expect(
          casting(actor, {
            ...lookups,
            spellsByKey: Object.fromEntries(
              Object.entries(lookups.spellsByKey).filter(([, row]) => row.source !== 'SCC'),
            ),
          }),
        ).toBeUndefined()
      }
    })

    it('Outlands Envoy spells use the exact Scion ability through source and ownership changes', async () => {
      const { acquire, allowedSources, calculate, choose, confirm, lookups } = makeFixture()
      const scion = confirm(
        choose('Gate Warden', 'SatO'),
        { name: 'Scion of the Outer Planes', source: 'SatO', fixedGrant: true },
        { featVariant: 'The Outlands', spellcastingAbility: 'int' },
      )
      const scionDexterity = calculate(scion).abilityScores.total.dexterity
      const pendingEnvoy = acquire(scion, 'Outlands Envoy', 'SatO')
      const envoyCasting = (context: ReturnType<typeof calculate>) =>
        context.featCastings.find(({ profile }) => profile.label === 'Outlands Envoy')
      expect(envoyCasting(calculate(pendingEnvoy))?.profile.spellsKnown).toEqual([
        `Misty Step|${core}`,
        `Tongues|${core}`,
      ])
      const envoy = confirm(
        pendingEnvoy,
        { name: 'Outlands Envoy', source: 'SatO', selectionKind: 'ordinary' },
        { abilityScore: 'dex' },
      )
      const confirmedEnvoy = calculate(envoy)
      const confirmedEnvoyCasting = envoyCasting(confirmedEnvoy)
      expect(confirmedEnvoy.abilityScores.total.dexterity).toBe(scionDexterity + 1)
      expect(confirmedEnvoyCasting?.profile.castingAbility).toBe('int')
      expect(confirmedEnvoyCasting?.spellUses).toMatchObject([
        { note: expect.stringMatching(/level 2 once per long rest/) },
        {
          note: expect.stringMatching(
            /level 3 once per long rest.*without expending a spell slot or using material components/,
          ),
        },
      ])
      expect(
        envoyCasting(
          calculate(envoy, {
            ...lookups,
            spellsByKey: Object.fromEntries(
              Object.entries(lookups.spellsByKey).filter(([, spell]) => spell.name !== 'Tongues'),
            ),
          }),
        )?.profile.spellsKnown,
      ).toEqual([`Misty Step|${core}`])
      const scionTarget = { name: 'Scion of the Outer Planes', source: 'SatO', fixedGrant: true }
      const establishedScion = { featVariant: 'The Outlands', spellcastingAbility: 'int' } as const
      const lawful = { featVariant: 'Lawful Outer Plane', spellcastingAbility: 'int' } as const
      const scionKey = 'scion of the outer planes|sato|'
      const switched = confirm(envoy, scionTarget, lawful, envoy.fixedFeatOptions?.[scionKey])
      const staleSlot = characterPersistenceSchema.parse({
        ...envoy,
        classProgression: [
          { name: 'Fighter', source: core, levels: 3 },
          { name: 'Rogue', source: core, levels: 1 },
        ],
      })
      const duplicate = characterPersistenceSchema.parse(
        applyCharacterCommandResult(
          envoy,
          replaceBonusFeatSelectionsCommand(envoy, envoy.provenance, [
            { name: 'Outlands Envoy', source: 'SatO' },
          ]),
        ),
      )
      const withdrawn = filterCharacterGameData(gameData, {
        originSystem: edition,
        allowedSources: allowedSources.filter((source) => source !== 'SatO'),
      })
      const withdrawnLookups = {
        ...buildGameDataLookups(withdrawn),
        featExpertiseFeats: withdrawn.feats,
        classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(withdrawn),
      }
      for (const [actor, current] of [
        [switched, lookups],
        [staleSlot, lookups],
        [duplicate, lookups],
        [envoy, withdrawnLookups],
      ] as const) {
        const context = calculate(actor, current)
        expect(envoyCasting(context)).toBeUndefined()
        expect(context.abilityScores.total.dexterity).toBe(scionDexterity)
        expect(actor.feats[0].options).toEqual({ abilityScore: 'dex' })
      }
      expect(() =>
        confirm(
          staleSlot,
          { name: 'Outlands Envoy', source: 'SatO', selectionKind: 'ordinary' },
          { abilityScore: 'str' },
          { abilityScore: 'dex' },
        ),
      ).toThrow(/prerequisite feat/)
      const restored = confirm(
        switched,
        scionTarget,
        establishedScion,
        switched.fixedFeatOptions?.[scionKey],
      )
      const restoredEnvoy = calculate(restored)
      expect(envoyCasting(restoredEnvoy)?.profile.castingAbility).toBe('int')
      expect(restoredEnvoy.abilityScores.total.dexterity).toBe(scionDexterity + 1)
      const view = createCharacterSheetViewModel(envoy, gameData.lookups!, lookups)
      expect(view.spellRows.find(({ name }) => name === 'Tongues')?.components).toMatch(/M/)
      const print = await PDFDocument.load(
        await generateTestCharacterSheet(view, `${edition}-official`),
      )
      const fields = print
        .getForm()
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
      expect(fields.join(' ').replace(/\s+/g, ' ')).toMatch(/Tongues.*Outlands Envoy.*level 3/i)
    })
  })

  it('repairs a legacy Aberrant Heir cantrip with a fixed Constitution rest-cast spell', async () => {
    const allowedSources = ['XPHB', 'EFA']
    const catalog = filterCharacterGameData(gameData, { originSystem: '2024', allowedSources })
    const lookups = buildGameDataLookups(catalog)
    const feat = catalog.feats.find(
      ({ name, source }) => name === 'Aberrant Dragonmark' && source === 'EFA',
    )!
    const background = catalog.backgrounds.find(
      ({ name, source }) => name === 'Aberrant Heir' && source === 'EFA',
    )!
    const base = makeCharacterFixture({
      originSystem: '2024',
      allowedSources,
      abilityScores: {
        strength: 8,
        dexterity: 10,
        constitution: 16,
        intelligence: 10,
        wisdom: 12,
        charisma: 8,
      },
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
    })
    const actor = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, [], lookups.itemLookup),
    )
    const target = { name: feat.name, source: feat.source, fixedGrant: true as const }
    const cantrip = 'Fire Bolt|XPHB'
    const chosen = 'Burning Hands|XPHB'
    const legacy = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        actor,
        commitFeatOptionsCommand(
          actor,
          actor.provenance,
          target,
          { spells: [cantrip] },
          catalog.spells,
        ),
      ),
    )
    const calculate = (character: Character) =>
      createCharacterCalculationContext(character, lookups, gameData.lookups)
    expect(deriveFeatOptionSteps(feat)).toMatchObject([
      { kind: 'spells', chooseFilter: 'level=0|class=Sorcerer' },
      { kind: 'spells', chooseFilter: 'level=1|class=Sorcerer' },
    ])
    expect(calculate(legacy).featCastings[0]?.profile.cantrips).toEqual([cantrip])
    expect(
      getFeatSetupStatus(
        legacy,
        calculate(legacy).character,
        target,
        catalog.feats,
        undefined,
        lookups,
      ),
    ).toMatchObject({ saved: true, complete: false })
    const confirm = (options: FeatOptionSelections) =>
      confirmFeatOptionsCommand(legacy, target, { spells: [cantrip] }, options, {
        effectiveCharacter: legacy,
        feats: catalog.feats,
        spells: catalog.spells,
        lookups,
      })
    expect(() => confirm({ spells: [cantrip, 'Bless|XPHB'] })).toThrow(/spell.*choices/)
    expect(() => confirm({ spells: [cantrip, chosen], spellcastingAbility: 'cha' })).toThrow(
      /spell.*choices/,
    )
    const saved = characterPersistenceSchema.parse(
      JSON.parse(
        JSON.stringify(applyCharacterCommandResult(legacy, confirm({ spells: [cantrip, chosen] }))),
      ),
    )
    const result = calculate(saved)
    expect(result.featCastings).toMatchObject([
      {
        profile: { cantrips: [cantrip], alwaysPreparedSpells: [chosen], castingAbility: 'con' },
        detail: { spellcastingAbility: 'constitution', spellAttackBonus: 5, spellSaveDC: 13 },
        spellUses: [
          {
            reference: chosen,
            allowsSpellSlots: true,
            note: expect.stringMatching(/short or long rest/i),
          },
        ],
      },
    ])
    const retained = applyCharacterCommandResult(legacy, confirm({}))
    expect(calculate(retained).featCastings).toHaveLength(0)
    expect(
      getCharacterReadiness(retained, {
        includeBuildChoices: true,
        featsByKey: lookups.featsByKey,
        calculation: calculate(retained),
      }).buildChoices,
    ).toContainEqual(
      expect.objectContaining({
        label: 'Aberrant Dragonmark Options',
        selected: [],
        status: 'incomplete',
      }),
    )
    const conflicting = {
      ...catalog,
      feats: catalog.feats.map((row) =>
        row === feat
          ? {
              ...row,
              entries: JSON.parse(
                JSON.stringify(row.entries).replace('Constitution is your', 'Wisdom is your'),
              ),
            }
          : row,
      ),
    }
    const changedLookups = buildGameDataLookups(conflicting)
    const changed = createCharacterCalculationContext(saved, changedLookups, gameData.lookups)
    expect(changed.featCastings).toEqual([])
    const readiness = (calculation: typeof result) =>
      getCharacterReadiness(saved, {
        includeBuildChoices: true,
        featsByKey: calculation.lookups.primary.featsByKey,
        calculation,
      })
    const unavailable = readiness(changed)
    expect(unavailable.issues).toContainEqual(
      expect.objectContaining({
        title: 'Restore the Aberrant Dragonmark spell rules',
        severity: 'blocking',
      }),
    )
    expect(unavailable.buildChoices).toContainEqual(
      expect.objectContaining({
        label: 'Aberrant Dragonmark Options',
        selected: [cantrip, chosen],
        status: 'unavailable',
      }),
    )
    expect(readiness(result).buildChoices).toContainEqual(
      expect.objectContaining({
        label: 'Aberrant Dragonmark Options',
        selected: [cantrip, chosen],
        status: 'complete',
      }),
    )
    const sheet = createCharacterSheetViewModel(saved, gameData.lookups!, lookups)
    const pdf = await PDFDocument.load(await generateTestCharacterSheet(sheet, '2024-official'))
    expect(
      pdf
        .getForm()
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : [])),
    ).toEqual(expect.arrayContaining(['Fire Bolt', 'Burning Hands']))
  }, 20000)

  it('revised Rune Carver learns exact Rune Shaper spells as proficiency grows', async () => {
    const edition = '2024'
    const allowedSources = ['XPHB', 'BGG']
    const rules = (sources = allowedSources) =>
      filterCharacterGameData(gameData, { originSystem: edition, allowedSources: sources })
    const catalog = rules()
    const lookup = (source = catalog) => ({
      ...buildGameDataLookups(source),
      featExpertiseFeats: source.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(source),
    })
    const currentLookups = lookup()
    const calculate = (actor: Character, current = currentLookups) =>
      createCharacterCalculationContext(actor, current, gameData.lookups)
    const coreBackground = catalog.backgrounds.find(
      ({ name, source }) => name === 'Soldier' && source === 'XPHB',
    )!
    const background = catalog.backgrounds.find(
      ({ name, source }) => name === 'Rune Carver' && source === 'BGG',
    )!
    const shaper = catalog.feats.find(
      ({ name, source }) => name === 'Rune Shaper' && source === 'BGG',
    )!
    const target = { name: shaper.name, source: shaper.source, fixedGrant: true }
    const base = makeCharacterFixture({
      originSystem: edition,
      allowedSources,
      background: '',
      backgroundSource: undefined,
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
    })
    const withBackground = (actor: Character, backgroundRow: typeof background) =>
      applyCharacterCommandResult(
        actor,
        applyBackgroundSelectionCommand(
          actor,
          actor.provenance,
          backgroundRow,
          [],
          currentLookups.itemLookup,
        ),
      )
    const atLevel = (actor: Character, levels: number): Character => ({
      ...actor,
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels }],
    })
    const carver = withBackground(base, background)
    expect(hasReachableFeatSetup(carver, carver, target, shaper, catalog)).toBe(true)
    const confirm = (
      actor: Character,
      spells: string[],
      ability: FeatOptionSelections['spellcastingAbility'] = 'wis',
    ) => {
      const prior = actor.fixedFeatOptions?.['rune shaper|bgg|'] ?? {}
      const applied = applyCharacterCommandResult(
        actor,
        confirmFeatOptionsCommand(
          actor,
          target,
          prior,
          { spells, spellcastingAbility: ability },
          {
            effectiveCharacter: calculate(actor).character,
            feats: catalog.feats,
            spells: catalog.spells,
            lookups: currentLookups,
          },
        ),
      )
      return characterPersistenceSchema.parse(JSON.parse(JSON.stringify(applied)))
    }
    const setup = (actor: Character) =>
      getFeatSetupStatus(
        actor,
        calculate(actor).character,
        target,
        catalog.feats,
        undefined,
        currentLookups,
      )
    const fog = 'Fog Cloud|XPHB'
    const berry = 'Goodberry|XPHB'
    const orb = 'Chromatic Orb|XPHB'
    expect(() => confirm(carver, ['Fog Cloud|PHB'])).toThrow()
    expect(() => confirm(carver, [fog, berry])).toThrow()
    const first = confirm(carver, [fog])
    expect(calculate(first).featCastings[0]?.profile).toMatchObject({
      castingAbility: 'wis',
      spellsKnown: ['Comprehend Languages|XPHB'],
    })
    expect(setup(atLevel(first, 8)).complete).toBe(true)
    expect(setup(atLevel(first, 9)).complete).toBe(false)
    expect(calculate(atLevel(first, 9)).featCastings[0]?.spellUses).toMatchObject([
      { reference: 'Comprehend Languages|XPHB', allowsSpellSlots: true },
      { reference: fog, conditional: true, allowsSpellSlots: true },
    ])
    const second = confirm(atLevel(first, 9), [fog, berry], 'int')
    expect(setup(atLevel(second, 16)).complete).toBe(true)
    expect(setup(atLevel(second, 17)).complete).toBe(false)
    const third = confirm(atLevel(second, 17), [fog, berry, orb], 'cha')
    expect(setup(atLevel(third, 20)).complete).toBe(true)
    expect(
      calculate(third).featCastings[0]?.spellUses.find(({ reference }) => reference === orb),
    ).toMatchObject({
      reference: orb,
      conditional: true,
      allowsSpellSlots: true,
      note: expect.stringMatching(
        /Dragon rune.*long rest.*without a spell slot or material components/i,
      ),
    })
    expect(calculate(third, lookup(rules(['XPHB']))).featCastings[0]).toBeUndefined()
    expect(calculate(withBackground(third, coreBackground)).featCastings[0]).toBeUndefined()
    const view = createCharacterSheetViewModel(third, gameData.lookups!, currentLookups)
    expect(view.spellRows.find(({ name }) => name === 'Comprehend Languages')?.ritual).toBe(false)
    expect(view.actions).toContainEqual(
      expect.objectContaining({ name: 'Chromatic Orb', active: false }),
    )
    const pdf = await PDFDocument.load(await generateTestCharacterSheet(view, '2024-official'))
    const text = pdf
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
      .join(' ')
      .replace(/\s+/g, ' ')
    expect(text).toMatch(/Comprehend Languages/)
    expect(text).toMatch(/Chromatic Orb.*Dragon rune/)
  })

  it('qualifies the fixed moon, plane, strike and rune choices on their exact background owners', async () => {
    const allowedSources = ['PHB', 'DSotDQ', 'BGG', 'SatO']
    const rules = (sources = allowedSources) =>
      filterCharacterGameData(gameData, { originSystem: '2014', allowedSources: sources })
    const catalog = rules()
    const lookups = (current = catalog) => ({
      ...buildGameDataLookups(current),
      featExpertiseFeats: current.feats,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(current),
    })
    const view = (character: Character, sources = allowedSources) =>
      createCharacterSheetViewModel(character, gameData.lookups!, lookups(rules(sources)))
    const context = (character: Character, sources = allowedSources) =>
      createCharacterCalculationContext(character, lookups(rules(sources)), gameData.lookups)
    const background = (character: Character, name: string, source: string) => {
      const row = catalog.backgrounds.find((item) => item.name === name && item.source === source)
      if (!row) throw new Error(`Missing ${name}|${source}`)
      return applyCharacterCommandResult(
        character,
        applyBackgroundSelectionCommand(
          character,
          character.provenance,
          row,
          ['_'],
          buildItemLookup([...catalog.itemsBase, ...catalog.items]),
        ),
      )
    }
    const base = makeCharacterFixture({
      race: '',
      background: '',
      backgroundSource: undefined,
      allowedSources,
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 1 }],
    })
    const confirm = (
      actor: Character,
      name: string,
      source: string,
      options: FeatOptionSelections,
      previous: FeatOptionSelections = {},
    ) =>
      applyCharacterCommandResult(
        actor,
        confirmFeatOptionsCommand(actor, { name, source, fixedGrant: true }, previous, options, {
          effectiveCharacter: context(actor).character,
          feats: catalog.feats,
          spells: catalog.spells,
          lookups: lookups(),
        }),
      )
    const reopen = (character: Character) =>
      characterPersistenceSchema.parse(JSON.parse(JSON.stringify(character)))

    const mage = background(base, 'Mage of High Sorcery', 'DSotDQ')
    const moon = {
      featVariant: 'Solinari',
      spellcastingAbility: 'cha',
      spells: ['Light|PHB', 'Shield|PHB', 'Bless|PHB'],
    } satisfies FeatOptionSelections
    expect(() => confirm(mage, 'Initiate of High Sorcery', 'DSotDQ', moon)).toThrow(
      /required feat choices/,
    )
    const mageConfigured = reopen(
      confirm(mage, 'Initiate of High Sorcery', 'DSotDQ', {
        ...moon,
        spells: ['Light|PHB', 'Shield|PHB', 'Detect Evil and Good|PHB'],
      }),
    )
    expect(
      context(mageConfigured).featCastings[0]?.spellUses.map(({ reference }) => reference),
    ).toEqual(['Shield|PHB', 'Detect Evil and Good|PHB'])
    expect(context(mageConfigured).classCasting.slots).toEqual(context(base).classCasting.slots)
    expect(view(mageConfigured).actions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Shield',
          active: true,
          description: expect.stringContaining('once per long rest'),
        }),
        expect.objectContaining({ name: 'Detect Evil and Good', active: true }),
      ]),
    )
    expect(context(mageConfigured, ['PHB']).featCastings[0]).toBeUndefined()
    const noSolinariSpells = {
      ...catalog,
      spells: catalog.spells.filter(
        ({ name, source }) =>
          source !== 'PHB' ||
          ![
            'Shield',
            'Detect Evil and Good',
            'Comprehend Languages',
            'Protection from Evil and Good',
          ].includes(name),
      ),
    }
    expect(
      hasReachableFeatSetup(
        mageConfigured,
        context(mageConfigured).character,
        { name: 'Initiate of High Sorcery', source: 'DSotDQ', fixedGrant: true },
        catalog.feats.find(
          ({ name, source }) => name === 'Initiate of High Sorcery' && source === 'DSotDQ',
        )!,
        noSolinariSpells,
      ),
    ).toBe(true)

    const gate = background(base, 'Gate Warden', 'SatO')
    const planar = {
      featVariant: 'Chaotic Outer Plane',
      spellcastingAbility: 'wis',
    } satisfies FeatOptionSelections
    expect(() =>
      confirm(gate, 'Scion of the Outer Planes', 'SatO', { ...planar, spells: ['Guidance|PHB'] }),
    ).toThrow(/required feat choices/)
    const scion = reopen(confirm(gate, 'Scion of the Outer Planes', 'SatO', planar))
    const philosopher = background(scion, 'Planar Philosopher', 'SatO')
    for (const character of [scion, philosopher]) {
      expect(context(character).featCastings[0]?.profile.cantrips).toEqual(['Minor Illusion|PHB'])
      expect(context(character).effects.declarations).toContainEqual(
        expect.objectContaining({
          target: { kind: 'damage-resistance', damageType: 'poison' },
        }),
      )
      expect(view(character).actions).toContainEqual(
        expect.objectContaining({
          name: 'Minor Illusion',
          description: expect.stringContaining('without material components'),
        }),
      )
    }
    expect(context(background(philosopher, 'Acolyte', 'PHB')).featCastings[0]).toBeUndefined()
    expect(context(scion, ['PHB']).featCastings[0]).toBeUndefined()

    const giant = background(base, 'Giant Foundling', 'BGG')
    expect(() =>
      confirm(giant, 'Strike of the Giants', 'BGG', { featVariant: 'Rune Strike' }),
    ).toThrow(/required feat choices/)
    const strike = reopen(
      confirm(giant, 'Strike of the Giants', 'BGG', { featVariant: 'Cloud Strike' }),
    )
    expect(view(strike).actions).toContainEqual(
      expect.objectContaining({
        name: 'Cloud Strike',
        active: true,
        description: expect.stringMatching(
          /once per turn.*1d4.*Wisdom saving throw.*proficiency bonus.*long rest/i,
        ),
      }),
    )
    expect(view(strike, ['PHB']).actions.some(({ name }) => name === 'Cloud Strike')).toBe(false)

    const carver = background(
      { ...base, classProgression: [{ name: 'Wizard', source: 'PHB', levels: 9 }] },
      'Rune Carver',
      'BGG',
    )
    const runes = {
      spellcastingAbility: 'int',
      spells: ['Fog Cloud|PHB', 'Goodberry|PHB'],
    } satisfies FeatOptionSelections
    expect(() =>
      confirm(carver, 'Rune Shaper', 'BGG', { ...runes, spells: [...runes.spells, 'Shield|PHB'] }),
    ).toThrow(/required feat choices/)
    const shaper = reopen(confirm(carver, 'Rune Shaper', 'BGG', runes))
    expect(context(shaper).featCastings[0]?.profile.spellsKnown).toEqual([
      'Comprehend Languages|PHB',
    ])
    expect(
      context(shaper).featCastings[0]?.spellUses.map(({ reference, conditional }) => [
        reference,
        conditional,
      ]),
    ).toEqual([
      ['Comprehend Languages|PHB', undefined],
      ['Fog Cloud|PHB', true],
      ['Goodberry|PHB', true],
    ])
    expect(view(shaper).actions).toContainEqual(
      expect.objectContaining({
        name: 'Goodberry',
        active: false,
        inactiveReason: 'Requires an inscribed rune',
      }),
    )
    const print = async (character: Character) => {
      const pdf = await PDFDocument.load(
        await generateTestCharacterSheet(view(character), '2014-official'),
      )
      return pdf
        .getForm()
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
    }
    const [magePrint, planePrint, strikePrint, runePrint] = await Promise.all(
      [mageConfigured, scion, strike, shaper].map(print),
    )
    expect(magePrint).toEqual(
      expect.arrayContaining(['Shield', 'Detect Evil and Good', 'Charisma']),
    )
    expect(planePrint.join(' ')).toMatch(
      /Scion of the Outer Planes \(Chaotic Outer Plane\).*poison resistance/is,
    )
    expect(strikePrint.join(' ')).toMatch(
      /Strike of the Giants \(Cloud Strike\).*extra 1d4 thunder/is,
    )
    expect(strikePrint.join(' ')).not.toContain('Fire Strike')
    const bonusStrike = applyCharacterCommandResult(
      strike,
      replaceBonusFeatSelectionsCommand(strike, strike.provenance, [
        { name: 'Strike of the Giants', source: 'BGG' },
      ]),
    )
    expect(
      view(bonusStrike).feats.filter(({ name }) => name === 'Strike of the Giants'),
    ).toMatchObject([{ selectedBenefit: 'Cloud Strike' }])
    const bonusOnly = background(bonusStrike, 'Acolyte', 'PHB')
    expect(
      view(bonusOnly).feats.find(({ name }) => name === 'Strike of the Giants')?.selectedBenefit,
    ).toBeUndefined()
    expect(runePrint.join(' ').replace(/\s+/g, ' ')).toMatch(
      /Inscribe the Hill rune on a nonmagical object/i,
    )
  }, 20_000)
})
