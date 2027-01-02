import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { loadDataFromSource } from '@/lib/5etools/dataLoader'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { homebrewCastingFields } from '@/lib/5etools/homebrewClassCasting'
import { homebrewCastingSchema } from '@/lib/5etools/homebrewClassCastingSchema'
import { homebrewBackgroundFields } from '@/lib/5etools/homebrewOrigins'
import {
  prepareHomebrewPack,
  projectInstalledHomebrew,
  reviewHomebrewPack,
  reviewInstalledHomebrew,
  reviewStoredHomebrewOptions,
} from '@/lib/5etools/homebrewPack'
import * as lookupBuilders from '@/lib/5etools/lookups'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import {
  readNativeClassCasting,
  replaceNativeHomebrewClassCasting,
} from '@/lib/5etools/nativeClassCasting'
import { parseFeats } from '@/lib/5etools/parsers/basic'
import { createIndexedClassDocumentParser, parseClassDocument } from '@/lib/5etools/parsers/classes'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { asObject } from '@/lib/5etools/parsers/shared'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import { buildItemLookup, resolveClassEquipmentBlocks } from '@/lib/5etools/startingEquipment'
import { createStartingEquipmentPolicy } from '@/lib/5etools/startingEquipmentPolicy'
import { getEarnedSubclassSpellGrants, parseSubclassSpells } from '@/lib/5etools/subclassSpells'
import { prepareToolProficiencySources } from '@/lib/5etools/toolProficiencySource'
import { computeEffectiveCharacterArmorClass } from '@/lib/calculations/armorClass'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { deriveEffectiveAbilityScores } from '@/lib/calculations/characterCalculationContext'
import {
  deriveStructuredFeatEffects,
  deriveStructuredItemEffects,
} from '@/lib/calculations/characterEffects'
import { checkMulticlassRequirements } from '@/lib/calculations/gameRules'
import { refreshNativeRacialSpellState } from '@/lib/calculations/nativeRacialSpells'
import { checkAllPrerequisites } from '@/lib/calculations/prerequisites'
import { isLevelOnlyPreparedCaster } from '@/lib/calculations/spellProfiles.casting'
import { toClassProfileId } from '@/lib/calculations/spellProfiles.constants'
import {
  formatCastingTime,
  formatComponents,
  formatDuration,
  formatRange,
  isRitualSpell,
} from '@/lib/calculations/spellUtils'
import {
  getCurrentWeaponProficiencies,
  isProficientWithWeapon,
} from '@/lib/calculations/weaponProficiency'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import {
  createClassChoiceCatalogs,
  getCharacterClassChoices,
  resolveClassChoiceOptions,
} from '@/lib/character/classChoiceOptions'
import { hasCurrentClassSpellListRoute } from '@/lib/character/classSpellAuthority'
import {
  applyBackgroundAbilityChoicesCommand,
  applyBackgroundSelectionCommand,
} from '@/lib/character/commands/backgroundCommands'
import { applyClassChoiceSelectionWithGrantsCommand } from '@/lib/character/commands/classChoiceCommands'
import {
  addMulticlass,
  applyClassEquipmentChoiceCommand,
  applyClassSelectionCommand,
  removeMulticlass,
} from '@/lib/character/commands/classCommands'
import { isCurrentClassProficiencyChoice } from '@/lib/character/commands/classProficiencies'
import { confirmFeatOptionsCommand } from '@/lib/character/commands/confirmFeatOptions'
import { setDailyClassSpellPreparedCommand } from '@/lib/character/commands/dailyClassSpellCommands'
import { addManualEquipmentBatchCommand } from '@/lib/character/commands/equipmentCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
  replaceFeatSelectionsCommand,
  resolveConcreteToolChoiceCommand,
  resolveProficiencyChoiceCommand,
} from '@/lib/character/commands/featCommands'
import { setManagedClassSpellChoiceCommand } from '@/lib/character/commands/managedClassSpellCommands'
import {
  applyRaceAsiChoicesCommand,
  applyRaceAsiDistributionCommand,
  applyRaceSelectionCommand,
} from '@/lib/character/commands/raceCommands'
import { getEffectiveClassChoiceFeatureRoutes } from '@/lib/character/effectiveClassChoiceFeatures'
import { equipmentFromItem } from '@/lib/character/equipmentFromItem'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import { getManagedClassSpellPool } from '@/lib/character/managedClassSpells'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import { getProficiencyPrerequisiteEvidence } from '@/lib/character/proficiencyPrerequisiteEvidence'
import { parseCharacterData } from '@/lib/character/savedCharacterAdmission'
import { getIndependentPreparedNames } from '@/lib/character/selectedFeatureSpells'
import { buildToolSubtypeOptionsByKind } from '@/lib/character/toolProficiencyChoices'
import { getClassCastingTemplates } from '@/lib/homebrew/classCastingTemplates'
import { homebrewCollection } from '@/lib/homebrew/collectionModel'
import { prepareHomebrewChange, projectHomebrewOnBase } from '@/lib/homebrew/prepareHomebrewChange'
import { addGrant } from '@/lib/provenance/ledger'
import { readHomebrewLibrary, serializeHomebrewLibrary } from '@/lib/storage/homebrewLibrary'
import type { Class5e, ClassFeature, GameData, Item5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import {
  MAX_HOMEBREW_PACK_BYTES,
  MAX_HOMEBREW_PACK_MIB,
  MAX_HOMEBREW_PACK_SOURCES,
} from '@/types/homebrew'
import {
  makeCharacterFixture,
  makePrereqCharacterSnapshotFixture,
} from '../../fixtures/characterFixtures'
import {
  makeBundledClassCastingLayer,
  makeClassCastingLayer,
} from '../../fixtures/classCastingFixtures'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeSpellFixture,
} from '../../fixtures/gameDataFixtures'
import {
  homebrewCreatureFixture,
  homebrewPsionicFixture,
  homebrewPackFixture as pack,
  homebrewSource as source,
} from '../../fixtures/homebrewPackFixture'

const wizard = { name: 'Wizard', source: 'XPHB', levels: 1 }

function makeCatalog() {
  return makeGameDataFixture({
    classes: [makeClassFixture({ source: 'XPHB' })],
    spells: [makeSpellFixture({ name: 'Cinder Signal', source: 'XPHB' })],
    itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }],
    sources: [{ abbreviation: 'XPHB', name: 'Player’s Handbook', group: 'core' }],
  })
}

describe('standalone homebrew packs', () => {
  it('retains level-only preparation from a verified ordinary casting template', () => {
    const catalog = makeClassCastingLayer('class/class-sorcerer.json')
    const template = getClassCastingTemplates(catalog, '2024').find(
      ({ name, source }) => name === 'Sorcerer' && source === 'XPHB',
    )
    expect(template).toBeDefined()
    if (!template) throw Error('Expected verified revised Sorcerer template')
    expect(template.casting.preparedOnLevelUp).toBe(true)
    const casting = homebrewCastingSchema.parse(JSON.parse(JSON.stringify(template.casting)))
    expect(
      isLevelOnlyPreparedCaster({
        ...catalog.classes.find((row) => row.source === 'XPHB')!,
        ...homebrewCastingFields(casting),
      }),
    ).toBe(true)
    for (const change of [{ mode: 'daily' }, { mode: 'spellbook' }, { preparedOnLevelUp: false }])
      expect(homebrewCastingSchema.safeParse({ ...casting, ...change }).success).toBe(false)
  })
  it('keeps a generated shield bound to its exact base and rejects a concrete collision', () => {
    const base = makeCatalog()
    base.itemsBase = [
      {
        name: 'Shield',
        source: 'XPHB',
        ac: 2,
        type: 'S|XPHB',
        rarity: 'none',
        edition: 'one',
        srd52: true,
        startingEquipmentCategory: 'Basic',
      },
      {
        name: 'Shield',
        source: 'PHB',
        ac: 2,
        type: 'S',
        rarity: 'none',
        edition: 'classic',
        srd: true,
        startingEquipmentCategory: 'Basic',
      },
    ]
    base.itemTypes.push({ abbreviation: 'S', source: 'XPHB', name: 'Shield' })
    const recipe = {
      name: 'Reflection',
      type: 'GV|XDMG',
      requires: [{ name: 'Shield', source: 'XPHB' }],
      inherits: {
        source,
        rarity: 'rare',
        nameSuffix: ' of Reflection',
        bonusAc: '+2',
        entries: ['You gain a {=bonusAc} bonus to AC while holding this shield.'],
      },
    }
    const content = { _meta: pack._meta, magicvariant: [recipe] }
    const document = JSON.stringify(content)
    const preview = prepareHomebrewPack(document, base, [], undefined, true)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.partial?.selection.magicvariant).toEqual([0])
    const item = preview.data.items.find((row) => row.name === 'Shield of Reflection')
    expect(item).toMatchObject({
      source,
      ac: 2,
      bonusAc: '+2',
      entries: ['You gain a +2 bonus to AC while holding this shield.'],
      magicVariantGenerated: { base: { name: 'Shield', source: 'XPHB' } },
    })
    if (!item) throw new Error('Missing generated shield')
    const equipped = { ...equipmentFromItem(item, 'reflection'), equipped: true }
    const actor = makeCharacterFixture({
      originSystem: '2024',
      equipment: [equipped],
      allowedSources: [source],
    })
    const installed = {
      id: 'reflection',
      filename: 'reflection.json',
      document,
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
      selection: preview.partial?.selection,
    }
    const withoutBase = projectInstalledHomebrew({ ...base, itemsBase: [base.itemsBase[1]] }, [
      installed,
    ])
    expect(withoutBase.data.items).toHaveLength(0)
    expect(withoutBase.blocked.reflection).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'magicvariant.0' })]),
    )
    const restored = projectInstalledHomebrew(base, [installed]).data
    const ctx = getCachedCharacterCalculationContext(
      actor,
      filterCharacterGameData(restored, actor),
      buildGameDataLookups(restored),
    )
    expect(ctx.character.equipment).toContainEqual(
      expect.objectContaining({ id: 'reflection', source }),
    )
    const currentItems = buildItemLookup(restored.items)
    const effects = deriveStructuredItemEffects(ctx.character.equipment, currentItems, undefined, [
      source,
    ])
    expect(computeEffectiveCharacterArmorClass(ctx.character, undefined, effects)).toBe(14)
    const collision = prepareHomebrewPack(
      JSON.stringify({
        ...content,
        item: [
          {
            name: item.name,
            source,
            type: 'S|XPHB',
            rarity: 'rare',
            ac: 2,
          },
        ],
      }),
      base,
      [],
      undefined,
      true,
    )
    expect(collision).toMatchObject({ ok: true, counts: { items: 1 } })
    if (collision.ok) expect(collision.partial?.selection.magicvariant).toBeUndefined()
    const referenceCollision = prepareHomebrewPack(
      JSON.stringify({
        ...content,
        item: [
          {
            name: item.name,
            source,
            type: 'S|XPHB',
            rarity: 'rare',
            unsupportedField: true,
            entries: ['A different rule for this exact item.'],
          },
        ],
      }),
      base,
      [],
      undefined,
      true,
    )
    expect(referenceCollision).toMatchObject({
      ok: true,
      counts: { items: 0 },
      partial: {
        unresolved: [expect.objectContaining({ kind: 'conflict', path: 'magicvariant.0' })],
      },
    })
    const authored = prepareHomebrewPack(
      JSON.stringify({
        ...content,
        item: [{ name: 'Kite Shield', source, type: 'S|XPHB', rarity: 'none', ac: 3 }],
        magicvariant: [{ ...recipe, requires: [{ name: 'Kite Shield', source }] }],
      }),
      base,
      [],
      undefined,
      true,
    )
    expect(authored).toMatchObject({
      ok: true,
      counts: { items: 2 },
      data: {
        items: expect.arrayContaining([
          expect.objectContaining({
            name: 'Kite Shield of Reflection',
            source,
            ac: 3,
            bonusAc: '+2',
            magicVariantGenerated: {
              base: { name: 'Kite Shield', source },
              template: { name: 'Reflection', source },
            },
          }),
        ]),
      },
    })

    const reservedName = prepareHomebrewPack(
      JSON.stringify({
        ...content,
        item: [{ name: 'Construc', source, type: 'S|XPHB', rarity: 'none', ac: 3 }],
        magicvariant: [
          {
            ...recipe,
            requires: [{ name: 'Construc', source }],
            inherits: { ...recipe.inherits, nameSuffix: 'tor' },
          },
        ],
      }),
      base,
      [],
      undefined,
      true,
    )
    expect(reservedName).toMatchObject({ ok: true, counts: { items: 1 } })
    if (reservedName.ok) expect(reservedName.partial?.selection.magicvariant).toBeUndefined()
  })

  it.each([
    'known',
    'daily',
    'native',
    'native-daily',
    'native-table',
    'native-book',
    'native-level',
    'native-pact',
    'native-pact-daily',
  ] as const)('keeps %s spell intent dormant without its class and restores it after reopen', (producer) => {
    const isNative = producer.startsWith('native')
    const isPact = producer.startsWith('native-pact')
    const slotGroup = isPact ? 'pact' : 'shared'
    const mode =
      producer === 'native-book'
        ? 'spellbook'
        : producer === 'native-daily' ||
            producer === 'native-table' ||
            producer === 'native-pact-daily'
          ? 'daily'
          : isNative
            ? 'known'
            : producer
    const base = makeCatalog()
    if (isPact) {
      const wizardLayer = makeBundledClassCastingLayer('class/class-wizard.json')
      base.classes = wizardLayer.classes
      base.classFeatures = wizardLayer.classFeatures
      base.classCastingSources = wizardLayer.classCastingSources
    }
    base.spells = parseSpells([
      makeSpellFixture({ name: 'Shield', source: 'XPHB', level: 1 }),
      ...(isNative
        ? [
            makeSpellFixture({
              name: 'Magic Missile',
              source: 'XPHB',
              classes: { fromClassList: [{ name: 'Wizard', source: 'XPHB' }] },
            }),
          ]
        : []),
    ]) as typeof base.spells
    const owner = { name: 'Lantern Mage', source }
    const feature = {
      name: isPact ? 'Pact Magic' : 'Spellcasting',
      source,
      className: owner.name,
      classSource: source,
      level: 1,
      entries: ['You cast spells from the Lantern Mage spell list.'],
    }
    const document = JSON.stringify({
      _meta: pack._meta,
      class: [
        {
          ...owner,
          hd: { number: 1, faces: 8 },
          proficiency: ['int', 'wis'],
          classFeatures: [`${feature.name}|${owner.name}|${source}|1|${source}`],
          homebrewCasting: {
            ability: 'int',
            mode,
            level: 1,
            progression: 'full',
            slots: Array.from({ length: 20 }, () => [2, 0, 0, 0, 0, 0, 0, 0, 0]),
            cantrips: Array.from({ length: 20 }, () => 0),
            spells: Array.from({ length: 20 }, () => 1),
            spellList: ['Shield|XPHB'],
          },
        },
      ],
      classFeature: [feature],
    })
    const raw = JSON.parse(document)
    if (isNative) {
      raw.classFeature[0].entries.push(
        { type: 'abilityDc', name: 'Spell', attributes: ['int'] },
        { type: 'abilityAttackMod', name: 'Spell', attributes: ['int'] },
      )
      raw.classFeature[0].entries.push({
        type: 'table',
        rows: [[{ type: 'bonus', value: 2 }, 'Casting study']],
      })
      const row = raw.class[0]
      const { homebrewCasting } = row
      delete row.homebrewCasting
      Object.assign(row, {
        spellcastingAbility: 'int',
        casterProgression: isPact ? 'pact' : 'full',
        cantripProgression: homebrewCasting.cantrips,
        spellsKnownProgression: homebrewCasting.spells,
        classSpells: [
          'Shield|XPHB',
          'Unseen Servant',
          { className: 'Wizard', classSource: 'XPHB' },
        ],
        classTableGroups: [
          {
            title: 'Clarity',
            colLabels: ['Clarity'],
            rows: Array.from({ length: 20 }, (_, index) => [
              { type: 'dice', toRoll: [{ number: 1, faces: index ? 8 : 6 }] },
            ]),
          },
          ...(isPact
            ? [
                {
                  title: 'Pact Magic',
                  colLabels: ['Spell Slots', 'Slot Level', 'Invocations Known'],
                  rows: Array.from({ length: 20 }, () => ['2', '1st', 0]),
                },
              ]
            : producer === 'native'
              ? [
                  {
                    title: 'Spell Slots per Spell Level',
                    foundryAdvice: { ignored: true },
                    colLabels: ['{@filter 1st|spells|level=1|class=Lantern Mage}'],
                    rows: Array.from({ length: 20 }, () => [2]),
                  },
                ]
              : [
                  {
                    colLabels: ['1st'],
                    rowsSpellProgression: Array.from({ length: 20 }, () => [2]),
                  },
                ]),
        ],
      })
      if (producer !== 'native' && producer !== 'native-pact') {
        delete row.spellsKnownProgression
        row.preparedSpellsChange = producer === 'native-level' ? 'level' : 'restLong'
        if (producer === 'native-daily' || producer === 'native-pact-daily') {
          row.preparedSpells = '<$level$> + <$int_mod$>'
          raw.classFeature[0].entries.push(
            'You prepare your spells, choosing a number of spells equal to your class level plus your Intelligence modifier (minimum of one spell).',
          )
          raw.classFeature[0].entries.push(
            'You can change your list of prepared spells when you finish a long rest.',
          )
          delete row.preparedSpellsChange
        } else row.preparedSpellsProgression = Array.from({ length: 20 }, () => 1)
        if (producer === 'native-book') {
          row.spellsKnownProgressionFixed = Array.from({ length: 20 }, (_, index) =>
            index < 2 ? 1 : 0,
          )
          row.spellsKnownProgressionFixedAllowLowerLevel = true
        }
      }
      if (producer === 'native') {
        delete row.cantripProgression
        delete row.spellsKnownProgression
        row.classTableGroups[1] = {
          foundryAdvice: { ignored: true },
          colLabels: [
            '{@filter Cantrips Known|spells|level=0}',
            'Spells Known',
            '{@filter 1st|spells|level=1|class=Lantern Mage}',
            'Study',
          ],
          colStyles: ['cantrips', 'known', 'slots', 'study'],
          rows: Array.from({ length: 20 }, () => ['—', '1', '2', 'Read']),
        }
      }
      const native = readNativeClassCasting(row)
      expect(native.casting?.spellList).toEqual(['Shield|XPHB', 'Unseen Servant|PHB'])
      expect(native.casting?.listBase).toEqual({ name: 'Wizard', source: 'XPHB' })
      if (!native.casting) throw new Error(native.issue)
      expect(native.casting.mode).toBe(mode)
      expect(native.casting.preparedOnLevelUp).toBe(producer === 'native-level' ? true : undefined)
      if (mode === 'spellbook') expect(native.casting.spells.slice(0, 3)).toEqual([1, 2, 2])
      const conversion = replaceNativeHomebrewClassCasting(row, native.casting, raw.classFeature)
      if (!conversion) throw new Error('Expected atomic native casting conversion')
      const customized = conversion.row
      expect(conversion.features).toEqual(
        raw.classFeature.map((value: Record<string, unknown>) => ({
          ...value,
          name: 'Spellcasting',
        })),
      )
      expect(customized.spellcastingAbility).toBeUndefined()
      expect(customized.classSpells).toBeUndefined()
      expect(customized.classTableGroups).toEqual([
        row.classTableGroups[0],
        ...(isPact
          ? [
              {
                title: 'Pact Magic',
                colLabels: ['Invocations Known'],
                rows: Array.from({ length: 20 }, () => [0]),
              },
            ]
          : []),
        ...(producer === 'native'
          ? [
              {
                foundryAdvice: { ignored: true },
                colLabels: ['Study'],
                colStyles: ['study'],
                rows: Array.from({ length: 20 }, () => ['Read']),
              },
            ]
          : []),
      ])
      expect(
        prepareHomebrewPack(
          JSON.stringify({ ...raw, class: [customized], classFeature: conversion.features }),
          base,
          [],
          undefined,
          true,
        ),
      ).toMatchObject({ ok: true, counts: { classes: 1 } })
      for (const invalid of [
        { ...row, classTableGroups: [] },
        { ...row, classTableGroups: [...row.classTableGroups, row.classTableGroups[1]] },
        { ...row, homebrewCasting },
        { ...row, classSpells: ['Shield|XPHB|ignored'] },
        { ...row, classSpells: ['Shield|XPHB', 'shield|xphb'] },
        {
          ...row,
          classSpells: [
            { className: 'Wizard', classSource: 'PHB' },
            { className: 'Wizard', classSource: 'XPHB' },
          ],
        },
        { ...row, preparedSpellsChange: 'restShort' },
        ...(producer === 'native'
          ? [
              { ...row, cantripProgression: [] },
              { ...row, spellsKnownProgression: [] },
              {
                ...row,
                classTableGroups: [
                  row.classTableGroups[0],
                  {
                    ...row.classTableGroups[1],
                    rowsSpellProgression: Array.from({ length: 20 }, () => [2, 0, 0, 0]),
                  },
                ],
              },
              {
                ...row,
                classTableGroups: [
                  ...row.classTableGroups,
                  { colLabels: ['Spells Known'], rows: [] },
                ],
              },
              {
                ...row,
                classTableGroups: [
                  row.classTableGroups[0],
                  {
                    ...row.classTableGroups[1],
                    colLabels: [
                      '{@filter Cantrips Known|spells|level=1}',
                      ...row.classTableGroups[1].colLabels.slice(1),
                    ],
                  },
                ],
              },
            ]
          : []),
        {
          ...row,
          preparedSpells: '<$level$> + <$int_mod$>',
          spellsKnownProgression: homebrewCasting.spells,
        },
        {
          ...row,
          preparedSpells: '<$level$> + <$wis_mod$>',
          preparedSpellsProgression: undefined,
          spellsKnownProgression: undefined,
        },
        ...(producer === 'native-book'
          ? [
              { ...row, spellsKnownProgressionFixedAllowLowerLevel: false },
              { ...row, spellsKnownProgressionFixedAllowLowerLevel: undefined },
            ]
          : []),
      ]) {
        const rejected = prepareHomebrewPack(
          JSON.stringify({ ...raw, class: [invalid] }),
          base,
          [],
          undefined,
          true,
        )
        expect(rejected.ok).toBe(true)
        if (rejected.ok) expect(rejected.counts.classes ?? 0).toBe(0)
      }
    }
    if (producer === 'native-daily' || producer === 'native-pact-daily') {
      for (const entries of [
        [...raw.classFeature[0].entries, 'You prepare spells from your spellbook.'],
        raw.classFeature[0].entries.filter(
          (entry: unknown) => typeof entry !== 'string' || !entry.includes('minimum of one'),
        ),
        raw.classFeature[0].entries.filter(
          (entry: unknown) => typeof entry !== 'string' || !entry.startsWith('You can change'),
        ),
        raw.classFeature[0].entries.map((entry: unknown) =>
          typeof entry === 'string' ? entry.replace('You can change', 'You cannot change') : entry,
        ),
      ]) {
        const rejected = prepareHomebrewPack(
          JSON.stringify({ ...raw, classFeature: [{ ...raw.classFeature[0], entries }] }),
          base,
          [],
          undefined,
          true,
        )
        expect(rejected.ok && rejected.counts.classes).toBeFalsy()
      }
    }
    if (producer === 'native') {
      const explicitZero = readNativeClassCasting({
        ...raw.class[0],
        spellsKnownProgression: Array.from({ length: 20 }, () => 0),
        cantripProgression: Array.from({ length: 20 }, () => 0),
      })
      expect(explicitZero.casting?.spells[0]).toBe(0)
      expect(explicitZero.casting?.cantrips[0]).toBe(0)
      expect(
        replaceNativeHomebrewClassCasting(
          {
            ...raw.class[0],
            spellsKnownProgression: Array.from({ length: 20 }, () => 0),
            cantripProgression: Array.from({ length: 20 }, () => 0),
          },
          explicitZero.casting!,
          raw.classFeature,
        )?.row.classTableGroups,
      ).toEqual([
        raw.class[0].classTableGroups[0],
        {
          foundryAdvice: { ignored: true },
          colLabels: ['Study'],
          colStyles: ['study'],
          rows: Array.from({ length: 20 }, () => ['Read']),
        },
      ])
      const tableOnly = structuredClone(raw)
      for (const key of [
        'spellcastingAbility',
        'casterProgression',
        'cantripProgression',
        'spellsKnownProgression',
        'classSpells',
      ])
        delete (tableOnly.class[0] as Record<string, unknown>)[key]
      const rejectedTableOnly = prepareHomebrewPack(
        JSON.stringify(tableOnly),
        base,
        [],
        undefined,
        true,
      )
      expect(rejectedTableOnly.ok && rejectedTableOnly.counts.classes).toBeFalsy()
      expect(
        (parseClassDocument(tableOnly).classes[0] as Class5e).nativeClassCasting,
      ).toBeUndefined()
      const rejectedDisplay = parseClassDocument({
        ...tableOnly,
        class: [
          {
            ...tableOnly.class[0],
            classTableGroups: [
              {
                title: 'Spell Slots per Spell Level',
                colLabels: ['1st'],
                rows: Array.from({ length: 20 }, () => [9]),
              },
            ],
          },
        ],
      })
      expect(rejectedDisplay.classCastingSources).toEqual([])
      expect((rejectedDisplay.classes[0] as Class5e).nativeClassCasting).toBeUndefined()
      expect((rejectedDisplay.classes[0] as Class5e).spellSlotProgression).toBeUndefined()
      for (const table of [
        { type: 'table', rows: [] },
        { type: 'table', rows: [['one'], ['two', 'extra']] },
        {
          type: 'table',
          colLabels: ['One'],
          rows: [[{ type: 'dice', toRoll: [{ number: 1, faces: 6, modifier: 2 }] }]],
        },
      ]) {
        const rejected = prepareHomebrewPack(
          JSON.stringify({ ...raw, classFeature: [{ ...raw.classFeature[0], entries: [table] }] }),
          base,
          [],
          undefined,
          true,
        )
        expect(rejected.ok && rejected.counts.classes).toBeFalsy()
      }
      const typedSlots = {
        ...raw,
        class: [
          {
            ...raw.class[0],
            classTableGroups: [
              {
                colLabels: ['1st'],
                rowsSpellProgression: Array.from({ length: 20 }, () => [
                  { type: 'bonus', value: 2 },
                ]),
              },
            ],
          },
        ],
      }
      const rejected = prepareHomebrewPack(JSON.stringify(typedSlots), base, [], undefined, true)
      expect(rejected.ok && rejected.counts.classes).toBeFalsy()
      expect(
        (parseClassDocument(typedSlots).classes[0] as Class5e).nativeClassCasting,
      ).toBeUndefined()
    }
    if (producer === 'native-pact') {
      const root = raw.classFeature[0]
      const documents = [
        ...[
          { name: 'Other' },
          { name: 'Spellcasting' },
          { className: 'Other' },
          { classSource: 'Other' },
          { source: 'Other' },
          { level: 2 },
          { gainSubclassFeature: true },
          { entries: [] },
          { entries: undefined },
          { sourceIdentityConflict: true },
          { isClassFeatureVariant: true },
        ].map((patch) => ({ ...raw, classFeature: [{ ...root, ...patch }] })),
        ...[
          `Spellcasting|${owner.name}|${source}|1|${source}`,
          `Pact Magic|Other|${source}|1|${source}`,
          `Pact Magic|${owner.name}|Other|1|${source}`,
          `Pact Magic|${owner.name}|${source}|2|${source}`,
          `Pact Magic|${owner.name}|${source}|1|Other`,
        ].map((reference) => ({
          ...raw,
          class: [{ ...raw.class[0], classFeatures: [reference] }],
        })),
        ...[
          { source: 'Other' },
          { className: 'Other' },
          { classSource: 'Other' },
          { name: 'Other' },
          { level: 2 },
          { isClassFeatureVariant: true },
          { sourceIdentityConflict: true },
          { gainSubclassFeature: true },
        ].map((patch) => ({
          ...raw,
          class: [
            {
              ...raw.class[0],
              classFeatures: [{ classFeature: raw.class[0].classFeatures[0], ...patch }],
            },
          ],
        })),
        {
          ...raw,
          class: [{ ...raw.class[0], classFeatures: [`${raw.class[0].classFeatures[0]}|ignored`] }],
        },
        {
          ...raw,
          class: [
            {
              ...raw.class[0],
              classTableGroups: [
                ...raw.class[0].classTableGroups,
                { colLabels: ['1st'], rowsSpellProgression: Array.from({ length: 20 }, () => [1]) },
              ],
            },
          ],
        },
        { ...raw, classFeature: [root, root] },
        {
          ...raw,
          class: [
            {
              ...raw.class[0],
              classFeatures: [
                ...raw.class[0].classFeatures,
                `Spellcasting|${owner.name}|${source}|1|${source}`,
              ],
            },
          ],
          classFeature: [root, { ...root, name: 'Spellcasting' }],
        },
      ]
      for (const invalid of documents) {
        expect(
          (parseClassDocument(invalid).classes[0] as Class5e).nativeClassCasting,
        ).toBeUndefined()
        const rejected = prepareHomebrewPack(JSON.stringify(invalid), base, [], undefined, true)
        expect(rejected.ok && rejected.counts.classes).toBeFalsy()
        const casting = readNativeClassCasting(raw.class[0]).casting!
        expect(
          replaceNativeHomebrewClassCasting(invalid.class[0], casting, invalid.classFeature),
        ).toBeUndefined()
      }
      expect(readNativeClassCasting(raw.class[0]).casting?.progression).toBe('pact')
    }
    const installedDocument = JSON.stringify(raw)
    const preview = prepareHomebrewPack(installedDocument, base, [], undefined, true)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.counts.classes).toBe(1)
    const installed = {
      id: 'lantern-spells',
      filename: 'lantern-spells.json',
      document: installedDocument,
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
      selection: preview.partial?.selection,
    }
    const actor = makeCharacterFixture({
      originSystem: '2024',
      initialClass: owner,
      classProgression: [{ ...owner, levels: 1 }],
      allowedSources: ['XPHB', source],
    })
    const installedLive = projectInstalledHomebrew(base, [installed]).data
    const normal = isNative ? parseClassDocument(raw, 'class/native-parity.json') : undefined
    const normalLive = normal && {
      ...base,
      sources: [
        ...base.sources,
        { abbreviation: source, name: 'Native data', group: 'homebrew' as const },
      ],
      classes: [...base.classes, ...(normal.classes as Class5e[])],
      classFeatures: [...base.classFeatures, ...(normal.classFeatures as ClassFeature[])],
      classCastingSources: [...(base.classCastingSources ?? []), ...normal.classCastingSources],
    }
    if (normalLive) {
      expect(normalLive.classes[normalLive.classes.length - 1]).toMatchObject({
        nativeClassCasting: true,
      })
      if (!isPact)
        expect((normal!.classes[0] as Class5e).spellSlotProgression?.[0]).toEqual([
          2, 0, 0, 0, 0, 0, 0, 0, 0,
        ])
      expect(normalLive.classes[normalLive.classes.length - 1]?.installedHomebrew).toBeUndefined()
      const reserved = parseClassDocument({
        ...raw,
        class: [
          {
            ...raw.class[0],
            name: 'Wizard',
            source: 'XPHB',
            nativeClassCasting: true,
            classFeatures: ['Spellcasting|Wizard|XPHB|1|XPHB'],
          },
        ],
        classFeature: raw.classFeature.map((feature: Record<string, unknown>) => ({
          ...feature,
          className: 'Wizard',
          classSource: 'XPHB',
          source: 'XPHB',
        })),
      })
      expect((reserved.classes[0] as Class5e).nativeClassCasting).toBeUndefined()
      const child = {
        ...raw.class[0],
        name: 'Copied Lantern',
        _copy: { name: owner.name, source },
        classFeatures: [`Spellcasting|Copied Lantern|${source}|1|${source}`],
      }
      const {
        spellcastingAbility: _ability,
        casterProgression: _progression,
        cantripProgression: _cantrips,
        spellsKnownProgression: _known,
        classTableGroups: _tables,
        preparedSpells: _prepared,
        preparedSpellsProgression: _preparedProgression,
        spellsKnownProgressionFixed: _fixed,
        ...copy
      } = child
      const indexed = createIndexedClassDocumentParser(
        { PARENT: 'parent', CHILD: 'child' },
        new Map<string, unknown>([
          ['parent', raw],
          [
            'child',
            {
              _meta: { dependencies: { class: ['PARENT'] } },
              class: [copy],
              classFeature: [{ ...raw.classFeature[0], className: 'Copied Lantern' }],
            },
          ],
        ]),
      )('child')
      expect((indexed.classes[0] as Class5e).spellcastingAbility).toBe('int')
      expect((indexed.classes[0] as Class5e).nativeClassCasting).toBeUndefined()
      expect(indexed.classCastingSources.some((proof) => proof.kind === 'homebrew-casting')).toBe(
        false,
      )
    }
    for (const live of normalLive ? [installedLive, normalLive] : [installedLive]) {
      if (isNative) {
        const cls = live.classes.find((row) => row.name === owner.name)
        expect(cls?.classTableGroups).toEqual(
          expect.arrayContaining([raw.class[0].classTableGroups[0]]),
        )
        expect(JSON.parse(installed.document).class[0].homebrewCasting).toBeUndefined()
      }
      const contextFor = (character: typeof actor, data = live) =>
        getCachedCharacterCalculationContext(
          character,
          filterCharacterGameData(data, character),
          buildGameDataLookups(data),
        )
      if (producer === 'native-pact') {
        for (const patch of [
          { name: 'Other' },
          { className: 'Other' },
          { classSource: 'Other' },
          { source: 'Other' },
          { level: 2 },
          { gainSubclassFeature: true },
        ]) {
          const conflict = {
            ...live,
            classes: live.classes.map((cls) =>
              cls.name === owner.name
                ? {
                    ...cls,
                    classFeatureRefs: cls.classFeatureRefs?.map((reference) => ({
                      ...reference,
                      ...patch,
                    })),
                  }
                : cls,
            ),
          }
          expect(contextFor(actor, conflict).classCasting.slots.pact).toEqual({})
        }
        const duplicateRoot = {
          ...live,
          classes: live.classes.map((cls) =>
            cls.name === owner.name
              ? {
                  ...cls,
                  classFeatureRefs: [
                    ...(cls.classFeatureRefs ?? []),
                    ...(cls.classFeatureRefs ?? []),
                  ],
                }
              : cls,
          ),
        }
        expect(contextFor(actor, duplicateRoot).classCasting.slots.pact).toEqual({})
        for (const suffix of ['', '|ignored']) {
          const rawOpposite = {
            ...live,
            classes: live.classes.map((cls) =>
              cls.name === owner.name
                ? {
                    ...cls,
                    classFeatures: [
                      ...(cls.classFeatures ?? []),
                      `Spellcasting|${owner.name}|${source}|1|${source}${suffix}`,
                    ] as Class5e['classFeatures'],
                  }
                : cls,
            ),
          }
          expect(contextFor(actor, rawOpposite).classCasting.slots.pact).toEqual({})
        }
        const filtered = contextFor({ ...actor, allowedSources: ['XPHB'] })
        expect(filtered.classCasting.slots.pact).toEqual({})
      }
      const liveContext = contextFor(actor)
      if (producer === 'native')
        expect(
          live.classes
            .find((cls) => cls.name === owner.name)
            ?.normalizedRules?.resources.some((resource) => resource.label === 'Clarity'),
        ).toBe(false)
      expect(liveContext.classCasting.slots[slotGroup][1]?.max).toBe(2)
      if (isPact) {
        expect(liveContext.classCasting.slots.pact[1]?.isPactMagic).toBe(true)
        expect(liveContext.classCasting.slots.shared).toEqual({})
        expect(live.classes.find((row) => row.name === owner.name)?.nativeClassCasting).toBe(true)
        const mixed = contextFor({
          ...actor,
          classProgression: [
            ...actor.classProgression,
            { name: 'Wizard', source: 'XPHB', levels: 1 },
          ],
        })
        expect(mixed.classCasting.slots.shared[1]?.max).toBe(2)
        expect(mixed.classCasting.slots.pact[1]?.max).toBe(2)
        if (producer === 'native-pact') {
          const used = {
            ...actor,
            spells: {
              ...actor.spells,
              spellSlots: { 1: { max: 9, used: 3 } },
              pactSpellSlots: { 1: { max: 9, used: 1 } },
            },
          }
          const before = JSON.stringify(used)
          expect(contextFor(used).classCasting.slots.mergedPactWithUsage[1]).toMatchObject({
            max: 2,
            used: 1,
            isPactMagic: true,
          })
          expect(contextFor(used).classCasting.slots.mergedSharedWithUsage).toEqual({})
          expect(JSON.stringify(used)).toBe(before)
        }
      }
      const spellContext = liveContext.classChoices.spellContext
      if (!spellContext) throw new Error('Expected current spellcasting context')
      const chooseKnown = () => {
        const [slot] = getManagedClassSpellSlots(
          actor.classProgression[0],
          actor,
          spellContext.catalogs,
        )
        expect(slot?.slice(1)).toEqual([
          mode === 'spellbook' ? 'class-spellbook' : 'class-known',
          `homebrew-spellcasting|lantern mage|${source.toLowerCase()}|1|${mode}`,
          1,
          0,
        ])
        expect(getManagedClassSpellPool(actor, slot, spellContext).defaultReferences).toEqual(
          new Set(isNative ? ['shield|xphb', 'magic missile|xphb'] : ['shield|xphb']),
        )
        if (isNative) {
          const withoutProvider = {
            ...live,
            classes: live.classes.filter(({ name }) => name !== 'Wizard'),
          }
          const withoutProviderContext = contextFor(actor, withoutProvider).classChoices
            .spellContext
          if (!withoutProviderContext) throw new Error('Expected casting without the list provider')
          expect(
            getManagedClassSpellPool(actor, slot, withoutProviderContext).defaultReferences,
          ).toEqual(new Set(['shield|xphb']))
        }
        return setManagedClassSpellChoiceCommand(
          actor,
          actor.provenance,
          {
            slot,
            expected: null,
            expectedEmptyRevision: 0,
            target: { name: 'Shield', source: 'XPHB' },
            policy: 'default',
            ...(mode === 'spellbook' && { prepare: true }),
          },
          spellContext,
        )
      }
      const chosen = applyCharacterCommandResult(
        actor,
        mode !== 'daily'
          ? chooseKnown()
          : setDailyClassSpellPreparedCommand(
              actor,
              actor.provenance,
              toClassProfileId(owner.name, owner.source),
              'Shield|XPHB',
              true,
              spellContext,
            ),
      )
      const { data: reopened, error } = parseCharacterData(JSON.parse(JSON.stringify(chosen)))
      if (!reopened) throw new Error(error ?? 'Character failed to reopen')
      const dormant = contextFor(reopened, base)
      expect(dormant.classCasting.slots[slotGroup][1]).toBeUndefined()
      if (mode !== 'daily') expect(dormant.character.managedClassSpellChoices).toHaveLength(1)
      else
        expect(reopened.spells.spellProfiles).toContainEqual(
          expect.objectContaining({
            dailyCastingTarget: expect.stringContaining('|daily'),
            preparedSpells: ['Shield|XPHB'],
          }),
        )
      expect(contextFor(reopened).character.spells.spellProfiles).toContainEqual(
        expect.objectContaining({
          className: owner.name,
          [mode === 'known' ? 'spellsKnown' : 'preparedSpells']: ['Shield|XPHB'],
        }),
      )
      if (isNative) {
        const missingRoot = {
          ...live,
          classFeatures: live.classFeatures.filter((row) => row.className !== owner.name),
          classes: live.classes.map((row) =>
            row.name === owner.name
              ? {
                  ...row,
                  classFeatureRefs: row.classFeatureRefs?.map((ref) => ({
                    ...ref,
                    feature: undefined,
                  })),
                }
              : row,
          ),
        }
        expect(contextFor(reopened, missingRoot).classCasting.slots[slotGroup][1]).toBeUndefined()
        const changedRoot = {
          ...live,
          classFeatures: live.classFeatures.map((row) =>
            row.className === owner.name ? { ...row, entries: ['A changed rule.'] } : row,
          ),
        }
        expect(contextFor(reopened, changedRoot).classCasting.slots[slotGroup][1]).toBeUndefined()
        const { casting } = readNativeClassCasting(raw.class[0])
        if (!casting) throw new Error('Expected native casting')
        const converted = replaceNativeHomebrewClassCasting(raw.class[0], casting, raw.classFeature)
        if (!converted) throw new Error('Expected current native conversion')
        const convertedData = projectInstalledHomebrew(base, [
          {
            ...installed,
            document: JSON.stringify({
              ...raw,
              class: [converted.row],
              classFeature: converted.features,
            }),
          },
        ]).data
        const convertedContext = contextFor(reopened, convertedData)
        expect(
          isLevelOnlyPreparedCaster(convertedData.classes.find((row) => row.name === owner.name)),
        ).toBe(producer === 'native-level')
        if (producer === 'native-level') {
          expect(convertedContext.classChoices.spellContext).toBeDefined()
          expect(
            getIndependentPreparedNames(
              convertedContext.character,
              convertedContext.classChoices.spellContext,
            ),
          ).toContain('shield')
          expect(
            getIndependentPreparedNames(dormant.character, dormant.classChoices.spellContext),
          ).not.toContain('shield')
          expect(
            getManagedClassSpellSlots(
              reopened.classProgression[0],
              reopened,
              convertedContext.classChoices.spellContext?.catalogs,
            ),
          ).toEqual(
            getManagedClassSpellSlots(
              reopened.classProgression[0],
              reopened,
              spellContext.catalogs,
            ),
          )
        }
        expect(contextFor(reopened, convertedData).character.spells.spellProfiles).toContainEqual(
          expect.objectContaining({
            className: owner.name,
            [mode === 'known' ? 'spellsKnown' : 'preparedSpells']: ['Shield|XPHB'],
          }),
        )
      }
    }
  })

  it('preserves native charge metadata independently of the recharge timing code', () => {
    const item = {
      name: 'Evening Mantle',
      source,
      wondrous: true,
      rarity: 'rare',
      charges: '{@dice 1d6 + 1}',
      rechargeAmount: '3',
      entries: ['The mantle regains 3 expended charges daily at sunset.'],
    }
    const result = prepareHomebrewPack(
      JSON.stringify({ _meta: pack._meta, item: [item] }),
      makeCatalog(),
    )
    expect(result).toMatchObject({
      ok: true,
      counts: { items: 1 },
      data: { items: [item] },
    })
  })

  it('applies a copied species spell schedule at its authored levels and reopens the exact profile', () => {
    const base = makeCatalog()
    base.races = [
      {
        name: 'Hillfolk',
        source: 'XPHB',
        edition: 'one',
        size: ['M'],
        speed: 30,
        entries: ['Hillfolk traits.'],
        additionalSpells: [{ ability: 'wis', known: { 1: ['Minor Illusion|XPHB#c'] } }],
      },
    ]
    base.spells.push(makeSpellFixture({ name: 'Minor Illusion', source: 'XPHB', level: 0 }))
    const copied = { source, _copy: { name: 'Hillfolk', source: 'XPHB' } }
    const document = JSON.stringify({
      ...pack,
      race: [
        { ...copied, name: 'Watch Hillfolk' },
        {
          ...copied,
          name: 'Signal Hillfolk',
          additionalSpells: [
            {
              ability: 'int',
              known: { 1: ['Minor Illusion|XPHB#c'] },
              innate: { 3: { daily: { '1': [`Cinder Signal|${source}`] } } },
            },
          ],
        },
        { ...copied, name: 'Quiet Hillfolk', additionalSpells: [] },
      ],
    })
    const preview = prepareHomebrewPack(document, base, [], undefined, true)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.partial?.selection.race).toEqual([0, 1, 2])
    const character = makeCharacterFixture({ originSystem: '2024', classProgression: [wizard] })
    const [, inherited, race, clear] = preview.data.races
    const select = (option: typeof race) =>
      applyCharacterCommandResult(
        character,
        applyRaceSelectionCommand(character, character.provenance, option, undefined, 0, () => []),
      )
    const racialProfile = (actor: typeof character) =>
      actor.spells.spellProfiles.find(({ type }) => type === 'racial')
    expect(racialProfile(select(inherited))).toMatchObject({
      castingAbility: 'wis',
      cantrips: ['Minor Illusion|XPHB'],
    })
    expect(racialProfile(select(clear))).toBeUndefined()
    const draft = select(race)
    expect(racialProfile(draft)).toMatchObject({
      raceName: 'Signal Hillfolk',
      raceSource: source,
      castingAbility: 'int',
      cantrips: ['Minor Illusion|XPHB'],
      spellsKnown: [],
    })
    const advanced = refreshNativeRacialSpellState(
      {
        ...draft,
        classProgression: [{ ...wizard, levels: 3 }],
      },
      { parentRace: race, subraceData: undefined, subraceIsNested: false },
    )
    const { data: reopened, error } = parseCharacterData(JSON.parse(JSON.stringify(advanced)))
    if (!reopened) throw new Error(error ?? 'Expected a saved racial spell profile')
    expect(racialProfile(reopened)).toMatchObject({
      cantrips: ['Minor Illusion|XPHB'],
      spellsKnown: [`Cinder Signal|${source}`],
      racial: {
        fixed: expect.arrayContaining([
          { reference: `Cinder Signal|${source}`, isCantrip: false, dailyUses: 1 },
        ]),
      },
    })
    expect(reopened.provenance.spells['cinder signal']).toEqual([
      expect.objectContaining({ sourceRef: source, grantSource: source }),
    ])
  })

  it('keeps species with unresolved or unsupported spell grants in the reference preview', () => {
    const base = makeCatalog()
    base.spells.push(makeSpellFixture({ name: 'Light', source: 'XPHB', level: 0 }))
    const schedule = (innate: unknown) => [{ ability: 'cha', innate }]
    const inputs = [
      ['Exact Cantrip', schedule({ 1: ['Light|XPHB#c'] })],
      ['Wrong Printing', schedule({ 1: ['Light|PHB#c'] })],
      ['Wrong Rank', schedule({ 1: ['Light|XPHB'] })],
      ['Upcast', schedule({ 1: ['Cinder Signal|XPHB#2'] })],
      ['Short Rest', schedule({ 1: { rest: { '1': ['Cinder Signal|XPHB'] } } })],
      ['Shared Daily', schedule({ 1: { daily: { '1': ['Cinder Signal|XPHB', 'Light|XPHB#c'] } } })],
      ['Impossible Choice', schedule({ 1: [{ choose: { from: ['Light|XPHB#c'], count: 2 } }] })],
      ['Empty Suite', [{}]],
      ['Malformed Suite Name', [{ name: ' Fey ', ...schedule({ 1: ['Light|XPHB#c'] })[0] }]],
    ] as const
    const preview = prepareHomebrewPack(
      JSON.stringify({
        _meta: pack._meta,
        race: inputs.map(([name, additionalSpells]) => ({
          name,
          source,
          size: ['M'],
          speed: 30,
          entries: ['An example trait.'],
          additionalSpells,
        })),
      }),
      base,
      [],
      undefined,
      true,
    )
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.partial?.selection.race).toEqual([0])
    expect(preview.partial?.references.map(({ name }) => name)).toEqual(
      inputs.slice(1).map(([name]) => name),
    )
  })

  it('keeps common parent spells when a subspecies has no named spell suite', () => {
    const base = makeCatalog()
    base.spells.push(
      makeSpellFixture({ name: 'Light', source: 'XPHB', level: 0 }),
      makeSpellFixture({ name: 'Minor Illusion', source: 'XPHB', level: 0 }),
    )
    const preview = prepareHomebrewPack(
      JSON.stringify({
        _meta: pack._meta,
        race: [
          {
            name: 'Hillfolk',
            source,
            size: ['M'],
            speed: 30,
            entries: ['Hillfolk traits.'],
            additionalSpells: [
              { ability: 'cha', known: { 1: ['Light|XPHB#c'] } },
              { name: 'Fey', ability: 'int', known: { 1: ['Minor Illusion|XPHB#c'] } },
            ],
          },
        ],
        subrace: ['Plain', 'Fey'].map((name) => ({
          name,
          source,
          raceName: 'Hillfolk',
          raceSource: source,
          entries: ['Subspecies traits.'],
        })),
      }),
      base,
      [],
      undefined,
      true,
    )
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.partial?.selection.subrace).toEqual([0, 1])
    const [race] = preview.data.races
    const character = makeCharacterFixture({ originSystem: '2024', classProgression: [wizard] })
    const result = applyRaceSelectionCommand(
      character,
      character.provenance,
      race,
      race.subraces?.[0],
      0,
      () => [],
    )
    expect(
      result.characterPatch.spells?.spellProfiles.find(({ type }) => type === 'racial'),
    ).toMatchObject({
      cantrips: ['Light|XPHB'],
      castingAbility: 'cha',
    })
  })

  it('switches a copied species between fixed and weighted alternatives without stacking grants', () => {
    const base = makeGameDataFixture({
      races: [
        { name: 'Hillfolk', source: 'PHB', size: ['M'], speed: 30, entries: ['Hillfolk traits.'] },
      ],
      sources: [{ abbreviation: 'PHB', group: 'core', name: 'Player’s Handbook' }],
    })
    const copied = {
      name: 'Watch Hillfolk',
      source,
      _copy: { name: 'Hillfolk', source: 'PHB' },
      ability: [
        { str: 2, con: 1 },
        { con: 3 },
        { choose: { weighted: { from: ['dex', 'wis', 'cha'], weights: [2, 1] } } },
      ],
    }
    const raw = JSON.stringify({
      _meta: { ...pack._meta, edition: 'classic' },
      race: [
        copied,
        {
          ...copied,
          name: 'Lookout Hillfolk',
          _copy: {
            ...copied._copy,
            _mod: {
              entries: {
                mode: 'appendArr',
                items: {
                  type: 'entries',
                  name: 'Lookout',
                  page: { invalid: 'two' },
                  entries: ['You stand watch.'],
                },
              },
            },
          },
        },
      ],
    })
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.partial?.selection.race).toEqual([0])
    const race = preview.data.races[1]
    const draft = makeCharacterFixture()
    let character = applyCharacterCommandResult(
      draft,
      applyRaceSelectionCommand(draft, draft.provenance, race, undefined, 0, () => []),
    )
    expect(deriveEffectiveAbilityScores(character, race).racialBonuses).toEqual({
      strength: 2,
      constitution: 1,
    })
    character = applyCharacterCommandResult(
      character,
      applyRaceAsiDistributionCommand(character, character.provenance, race, undefined, 2),
    )
    expect(character.provenance.abilityBonuses).toEqual([])
    character = applyCharacterCommandResult(
      character,
      applyRaceAsiChoicesCommand(character, character.provenance, [['dexterity'], ['wisdom']], {
        parentRace: race,
        subraceData: undefined,
      }),
    )
    const { data: reopened, error } = parseCharacterData(JSON.parse(JSON.stringify(character)))
    if (!reopened) throw new Error(error ?? 'Expected a saved ability distribution')
    expect(reopened.raceAsiBlockIndex).toBe(2)
    expect(deriveEffectiveAbilityScores(reopened, race).racialBonuses).toEqual({
      dexterity: 2,
      wisdom: 1,
    })
    expect(
      deriveEffectiveAbilityScores({ ...reopened, originSystem: '2024' }, race).racialBonuses,
    ).toEqual({})
  })

  it('restores an approved native species copy only with its exact unambiguous parent', () => {
    const parent = {
      name: 'Valley Gnome',
      source: 'XPHB',
      edition: 'one',
      size: ['S'],
      speed: 30,
      darkvision: 60,
      entries: [{ type: 'entries', name: 'Lineage', entries: ['Original lineage.'] }],
      presentationEntries: ['Original presentation.'],
      soundClip: { type: 'internal', path: 'races/valley-gnome.opus' },
      subraces: [
        { name: 'Valley Lineage', source: 'XPHB', _isVersion: true },
        { name: 'Old Lineage', source: 'XPHB', raceName: 'valley gnome' },
      ],
    }
    const native = { ...makeCatalog(), races: [parent] }
    const document = JSON.stringify({
      _meta: pack._meta,
      race: [
        {
          name: 'Observatory Gnome',
          source,
          _copy: {
            name: 'valley gnome',
            source: 'xphb',
            _mod: {
              entries: {
                mode: 'replaceArr',
                replace: 'Lineage',
                items: {
                  type: 'entries',
                  name: 'Starcraft',
                  entries: ['You can build a telescope.'],
                },
              },
            },
          },
        },
        {
          name: 'Unapproved Gnome',
          source,
          _copy: { name: 'Valley Gnome', source: 'XPHB' },
          entries: ['An alternate edition of the rules.'],
        },
      ],
      background: [{ name: 'Field Observer', source, entries: ['Reference text.'] }],
    })
    const approved = { spell: [], item: [], race: [0] }
    const installed = {
      id: 'copied-species',
      filename: 'observatory.json',
      document,
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
    }
    const project = (races: typeof native.races, selection = approved) =>
      projectInstalledHomebrew({ ...native, races }, [{ ...installed, selection }])
    const initial = project(native.races)
    const copied = initial.data.races.filter((row) => row.source === source)
    expect(copied).toHaveLength(1)
    expect(copied[0]).toMatchObject({
      name: 'Observatory Gnome',
      speed: 30,
      darkvision: 60,
      presentationEntries: [{ name: 'Starcraft', entries: ['You can build a telescope.'] }],
    })
    expect(copied[0].subraces).toBeUndefined()
    for (const replacements of [[{ ...parent, source: 'PHB' }], [parent, { ...parent }]]) {
      const unavailable = project(replacements)
      expect(unavailable.data.races.some((row) => row.source === source)).toBe(false)
      expect(unavailable.blocked[installed.id]).toEqual([
        expect.objectContaining({ path: 'race.0' }),
      ])
    }
    expect(project(native.races).data.races[1]).toEqual(copied[0])
    expect(project(native.races, { spell: [], item: [], race: [] }).data.races).toEqual(
      native.races,
    )
  })

  it('materializes a same-source background chain with native edits and removal', () => {
    const content = {
      _meta: { ...pack._meta, edition: 'classic', internalCopies: ['background'] },
      background: [
        {
          name: 'Lookout',
          source,
          skillProficiencies: [{ perception: true }],
          languageProficiencies: [{ dwarvish: true }],
          entries: [{ type: 'entries', name: 'Post', entries: ['You watch the docks.'] }],
          fluff: { entries: ['This description belongs to the original.'] },
        },
        {
          name: 'Tower Lookout',
          source,
          _copy: { name: 'Lookout', source },
          languageProficiencies: null,
        },
        {
          name: 'Harbor Watch',
          source,
          _copy: {
            name: 'Tower Lookout',
            source,
            _mod: {
              entries: { mode: 'insertArr', index: 0, items: 'You signal incoming ships.' },
            },
          },
        },
        {
          name: 'Missing Lookout',
          source,
          _copy: { name: 'Tower Lookout', source: 'PHB' },
          entries: ['You watch the harbor.'],
        },
      ],
    }
    const preview = prepareHomebrewPack(JSON.stringify(content), makeCatalog(), [], undefined, true)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.partial?.selection.background).toEqual([0, 1, 2])
    expect(preview.partial?.skipped).toBe(1)
    const copy = preview.data.backgrounds[2]
    expect(copy).toMatchObject({
      name: 'Harbor Watch',
      source,
      entries: ['You signal incoming ships.', { name: 'Post', entries: ['You watch the docks.'] }],
    })
    expect(copy.fluffEntries).toBeUndefined()
    const character = makeCharacterFixture()
    const applied = applyBackgroundSelectionCommand(
      character,
      character.provenance,
      copy,
      [],
      new Map(),
    )
    expect(applied.characterPatch.proficiencies).toMatchObject({
      skills: ['perception'],
      languages: [],
    })
  })

  it('applies direct species and a same-source subspecies through the normal character grants', () => {
    const content = {
      _meta: { ...pack._meta, edition: 'classic', internalCopies: ['race'] },
      race: [
        {
          name: 'Marshkin',
          source,
          size: ['M'],
          speed: 30,
          ability: [{ con: 2 }],
          armorProficiencies: [{ light: true }],
          weaponProficiencies: [{ simple: true }],
          entries: ['Marshkin traits.'],
        },
        { name: 'Dunefolk', source, size: ['M'], speed: 30, entries: ['Dunefolk traits.'] },
        {
          name: 'Hillfolk',
          source,
          size: ['M'],
          speed: 30,
          ability: [{ con: 3 }, { con: 2, str: 1 }, { str: 3 }, { dex: 3 }],
          entries: ['Choose from the alternative ability increases.'],
        },
      ],
      subrace: [
        {
          name: 'Reed Runner',
          source,
          raceName: 'marshkin',
          raceSource: source,
          speed: { walk: 30, swim: 20 },
          darkvision: 60,
          resist: ['acid'],
          skillProficiencies: [{ athletics: true }],
          armorProficiencies: [{ shield: true }],
          weaponProficiencies: [{ Longbow: true }],
          entries: ['You swim through the marsh.'],
        },
        {
          name: 'Sand Runner',
          source,
          raceName: 'Dunefolk',
          raceSource: source,
          additionalSpells: [{}],
          entries: ['You learn a spell.'],
        },
      ],
    }
    const base = makeCatalog()
    base.items = [{ name: 'Longbow', source: 'PHB', type: 'R', weaponCategory: 'martial' }]
    const document = JSON.stringify(content)
    const preview = prepareHomebrewPack(document, base, [], undefined, true)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.counts).toMatchObject({ species: 1, subspecies: 1 })
    expect(preview.partial?.references.map(({ name }) => name)).toEqual([
      'Dunefolk',
      'Hillfolk',
      'Sand Runner',
    ])
    const installed = {
      id: 'origins',
      filename: 'origins.json',
      document,
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
      selection: preview.partial?.selection,
    }
    const { data } = projectInstalledHomebrew(base, [installed])
    const filter = (allowedSources: string[]) =>
      filterCharacterGameData(data, { originSystem: '2014', allowedSources })
    expect(filter([]).races).toEqual([])
    const [race] = filter([source]).races
    const [subrace] = race.subraces ?? []
    const character = makeCharacterFixture()
    const result = applyRaceSelectionCommand(
      character,
      character.provenance,
      race,
      subrace,
      0,
      () => [],
    )
    expect(result.characterPatch).toMatchObject({
      race: 'Marshkin',
      raceSource: source,
      subrace: 'Reed Runner',
      subraceSource: source,
      movement: { speeds: { walk: 30, swim: 20 } },
    })
    expect(result.provenanceUpdate.proficiencies.skills.athletics).toHaveLength(1)
    expect(result.characterPatch.proficiencies).toMatchObject({
      armor: ['light', 'shield'],
      weapons: ['simple', 'Longbow'],
    })
    expect(result.provenanceUpdate.proficiencies.armor.light).toHaveLength(1)
    expect(result.provenanceUpdate.proficiencies.armor.shield).toHaveLength(1)
    const normalRace = (
      parseRaces({ race: content.race, subrace: content.subrace }) as GameData['races']
    )[0]
    const normal = applyRaceSelectionCommand(
      character,
      character.provenance,
      normalRace,
      normalRace.subraces?.[0],
      0,
      () => [],
    )
    expect(normal.characterPatch.proficiencies).toEqual(result.characterPatch.proficiencies)
    const appliedTraining = applyCharacterCommandResult(character, result)
    const reopenedTraining = characterPersistenceSchema.parse(
      JSON.parse(JSON.stringify(appliedTraining)),
    )
    expect(reopenedTraining.proficiencies.weapons).toContain('Longbow')
    const clearedTraining = applyRaceSelectionCommand(
      appliedTraining,
      appliedTraining.provenance,
      { name: 'Plainfolk', source: 'PHB', size: ['M'], speed: 30 },
      undefined,
      0,
      () => [],
    )
    expect(clearedTraining.characterPatch.proficiencies?.weapons).not.toContain('Longbow')
    expect(clearedTraining.characterPatch.proficiencies?.armor).not.toContain('shield')
    for (const weapons of [
      { 'Longbow|PHB': true },
      { '{@item Longbow|PHB}': true },
      { choose: { from: ['Longbow'], count: 1 } },
      { 'Missing weapon': true },
    ]) {
      const rejected = prepareHomebrewPack(
        JSON.stringify({
          ...content,
          subrace: [{ ...content.subrace[0], weaponProficiencies: [weapons] }],
        }),
        base,
        [],
        undefined,
        true,
      )
      expect(rejected.ok && rejected.partial?.selection.subrace?.length).toBeFalsy()
    }
    expect(result.provenanceUpdate.abilityBonuses).toContainEqual(
      expect.objectContaining({ ability: 'constitution', value: 2 }),
    )
    const oldApproval = projectInstalledHomebrew(base, [
      { ...installed, selection: { spell: [], item: [] } },
    ])
    expect(oldApproval.data.races).toEqual([])
    expect(oldApproval.data.homebrewReferences?.map(({ name }) => name)).toContain('Marshkin')
  })

  it('admits a revised background with an exact Origin feat and approved starting gear', () => {
    const base = makeCatalog()
    base.feats = [{ name: 'Skilled', source: 'XPHB', category: 'O' }]
    base.items = [{ ...pack.item[0], name: 'Generic Template', source: 'XPHB', type: 'GV' }]
    const background = {
      name: 'Port Reporter',
      source,
      ability: [{ choose: { weighted: { from: ['int', 'wis', 'cha'], weights: [2, 1] } } }],
      feats: [{ 'Skilled|XPHB': true }],
      skillProficiencies: [{ investigation: true }],
      startingEquipment: [{ A: [`Canvas Wrap|${source}`, { value: 200 }], B: [{ value: 5000 }] }],
      entries: ['You cover events at the harbor.'],
    }
    const document = JSON.stringify({
      ...pack,
      background: [
        background,
        { ...background, name: 'Unknown Feat', feats: [{ 'Skilled|PHB': true }] },
        { ...background, name: 'Unknown Gear', startingEquipment: [{ _: ['Canvas Wrap|XPHB'] }] },
        {
          ...background,
          name: 'Generic Gear',
          startingEquipment: [{ _: ['Generic Template|XPHB'] }],
        },
      ],
    })
    const preview = prepareHomebrewPack(document, base, [], undefined, true)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.partial?.selection.background).toEqual([0])
    expect(preview.partial?.references.map(({ name }) => name)).toEqual([
      'Unknown Feat',
      'Unknown Gear',
      'Generic Gear',
    ])
    const [reporter] = preview.data.backgrounds
    expect(reporter.normalizedOriginRules).toMatchObject({
      ability: background.ability,
      feats: background.feats,
    })
    const character = makeCharacterFixture({ originSystem: '2024' })
    const result = applyBackgroundSelectionCommand(
      character,
      character.provenance,
      reporter,
      ['A'],
      buildItemLookup(preview.data.items),
    )
    expect(result.characterPatch).toMatchObject({
      background: 'Port Reporter',
      backgroundSource: source,
    })
    expect(result.provenanceUpdate.proficiencies.skills.investigation).toHaveLength(1)
    expect(result.provenanceUpdate.feats.skilled).toEqual([
      expect.objectContaining({ grantSource: 'XPHB' }),
    ])
    expect(result.characterPatch.startingEquipmentGrants?.background).toMatchObject({
      items: [{ reference: { name: 'Canvas Wrap', source }, issuedQuantity: 1 }],
      declaredCurrency: { gp: 2 },
    })
    const applied = applyCharacterCommandResult(character, result)
    const ability = applyBackgroundAbilityChoicesCommand(applied, applied.provenance, reporter, 0, [
      'intelligence',
      'wisdom',
    ])
    expect(ability.provenanceUpdate.abilityBonuses).toContainEqual(
      expect.objectContaining({ ability: 'intelligence', value: 2 }),
    )
  })

  it('copies exact subclass declarations and suspends the copied option without its donor sources', () => {
    const layer = makeBundledClassCastingLayer('class/class-cleric.json')
    const fromClass = 'XUATestCleric'
    const fromSubclass = 'XUATestDomain'
    const donor = {
      name: 'Workshop Domain',
      shortName: 'Workshop',
      source: fromSubclass,
      className: 'Cleric',
      classSource: fromClass,
    }
    const uid = `Workshop Domain|Cleric|${fromClass}|Workshop|${fromSubclass}|3`
    const parsed = parseClassDocument({
      class: [{ name: 'Cleric', source: fromClass }],
      subclass: [
        {
          ...donor,
          subclassFeatures: [uid],
          additionalSpells: [
            { prepared: { 3: ['Light|XPHB#c'] }, expanded: { 5: ['Mirror Image|XPHB'] } },
          ],
        },
      ],
      subclassFeature: [
        {
          name: donor.name,
          source: fromSubclass,
          className: donor.className,
          classSource: fromClass,
          subclassShortName: donor.shortName,
          subclassSource: fromSubclass,
          level: 3,
          entries: ['Your workshop teaches you Light.'],
        },
      ],
    }).classes as typeof layer.classes
    const base = makeGameDataFixture({
      classes: [...layer.classes, ...parsed],
      classFeatures: layer.classFeatures,
      classCastingSources: layer.classCastingSources,
      spells: [
        makeSpellFixture({ name: 'Light', source: 'XPHB', level: 0 }),
        ...(parseSpells([
          makeSpellFixture({ name: 'Mirror Image', source: 'XPHB', level: 2 }),
        ]) as GameData['spells']),
      ],
      sources: [
        { abbreviation: 'XPHB', group: 'core', name: 'Player’s Handbook' },
        { abbreviation: fromClass.toUpperCase(), group: 'playtest', name: 'Test Cleric' },
        { abbreviation: fromSubclass.toUpperCase(), group: 'playtest', name: 'Test Domain' },
      ],
    })
    const raw = JSON.stringify({
      _meta: { ...pack._meta, dependencies: { subclass: [fromSubclass] } },
      subclass: [{ ...donor, classSource: 'XPHB', source, _copy: donor }],
    })
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected a playable copied subclass')
    expect(preview.partial.selection.subclass).toEqual([0])
    const copied = preview.data.classes
      .find((owner) => owner.source === 'XPHB')
      ?.subclasses?.find((option) => option.source === source)
    expect(copied?.subclassFeatureRefs?.[0]).toMatchObject({
      ref: uid,
      feature: { source: fromSubclass, classSource: fromClass },
    })
    expect(copied?.homebrewSubclassSpells).toContainEqual({
      reference: 'Mirror Image|XPHB',
      classLevel: 5,
      spellLevel: 2,
      mode: 'expanded',
    })
    const entry = {
      name: 'Cleric',
      source: 'XPHB',
      levels: 3,
      subclass: donor.name,
      subclassSource: source,
    }
    const actor = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: [source],
      classProgression: [entry],
    })
    const grants = (allowedSources: string[], levels = 3) => {
      const selected = { ...entry, levels }
      const character = { ...actor, allowedSources, classProgression: [selected] }
      const data = filterCharacterGameData(preview.data, character)
      const owner = data.classes.find((row) => row.source === 'XPHB')
      return getEarnedSubclassSpellGrants(owner, selected, levels, { character })
    }
    expect(grants([source, fromSubclass])).toBeUndefined()
    expect(grants([source, fromSubclass, fromClass])).toMatchObject([
      { spellName: 'Light|XPHB', mode: 'prepared', isCantrip: true, expectedSpellLevel: 0 },
    ])
    expect(grants([source, fromSubclass, fromClass], 5)).toMatchObject([
      { spellName: 'Light|XPHB', mode: 'prepared' },
      { spellName: 'Mirror Image|XPHB', mode: 'expanded', level: 5, expectedSpellLevel: 2 },
    ])
    expect(grants([source, fromClass], 5)).toBeUndefined()
    const withoutDonor = { ...base, classes: layer.classes }
    const installed = {
      id: 'copied-domain',
      document: raw,
      filename: 'copied-domain.json',
      selection: preview.partial.selection,
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
    }
    expect(projectInstalledHomebrew(withoutDonor, [installed]).blocked[installed.id]).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'subclass.0._copy' })]),
    )
    expect(projectInstalledHomebrew(base, [installed]).blocked[installed.id]).toBeUndefined()
  })

  it('keeps an enabled homebrew invocation in its own native pool through save and reopen', () => {
    const layer = makeBundledClassCastingLayer('class/class-warlock.json')
    const base = makeGameDataFixture({
      ...layer,
      sources: [{ abbreviation: 'XPHB', name: 'Player’s Handbook', group: 'core' }],
    })
    const feature = {
      name: 'Workshop Whisper',
      source,
      featureType: ['EI'],
      prerequisite: [{ level: { level: 2, class: { name: 'Warlock', source: 'XPHB' } } }],
      entries: ['You can leave a quiet message in an object for the next person to touch it.'],
    }
    const document = JSON.stringify({
      _meta: pack._meta,
      optionalfeature: [
        feature,
        {
          ...feature,
          name: 'Unsupported Grant',
          additionalSpells: [{ innate: { 1: ['Shield'] } }],
        },
      ],
    })
    const preview = prepareHomebrewPack(document, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected a playable invocation')
    expect(preview.counts.optionalFeatures).toBe(1)
    expect(preview.partial.selection.optionalfeature).toEqual([0])
    expect(preview.partial.references.map(({ name }) => name)).toContain('Unsupported Grant')
    const installed = {
      id: 'workshop-options',
      filename: 'workshop-options.json',
      document,
      selection: preview.partial.selection,
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
    }
    const projected = projectInstalledHomebrew(base, [installed]).data
    const initial = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: [source],
      classProgression: [{ name: 'Warlock', source: 'XPHB', levels: 3 }],
    })
    function options(actor: typeof initial, data = projected) {
      const filtered = filterCharacterGameData(data, actor)
      const owner = filtered.classes.find(
        ({ name, source }) => name === 'Warlock' && source === 'XPHB',
      )
      const catalogs = buildClassChoiceFeatureCatalogs(filtered)
      const choice =
        owner &&
        getCharacterClassChoices(
          owner,
          undefined,
          createOptionalClassFeatureActivity(actor, catalogs),
          catalogs,
        ).find(({ label }) => label === 'Eldritch Invocations')
      if (!choice) throw new Error('Missing published Invocation pool')
      const views = resolveClassChoiceOptions(
        choice,
        createClassChoiceCatalogs(catalogs),
        actor.classChoiceSelections?.[0]?.selected,
        actor.classProgression[0].levels,
        actor,
      )
      return {
        choice,
        catalogs,
        classes: filtered.classes,
        view: views.find(
          ({ reference }) => reference.name === feature.name && reference.source === source,
        ),
      }
    }
    const { choice, catalogs, classes, view } = options(initial)
    expect(view).toMatchObject({ availability: 'eligible', minimumClassLevel: 2 })
    if (!view) throw new Error('Missing approved homebrew option')
    const lowered = {
      ...initial,
      classProgression: [{ name: 'Warlock', source: 'XPHB', levels: 1 }],
    }
    expect(options(lowered).view?.availability).toBe('retained')
    expect(() =>
      applyClassChoiceSelectionWithGrantsCommand(
        lowered,
        lowered.provenance,
        choice,
        [view.reference],
        { catalogs, classes },
      ),
    ).toThrow(/availability changed/)
    const disabled = { ...initial, allowedSources: [] }
    for (const [actor, authority, option] of [
      [initial, { catalogs, classes }, { ...view.reference, ref: 'unverified' }],
      [initial, options(initial, base), view.reference],
      [disabled, options(disabled), view.reference],
    ] as const) {
      expect(() =>
        applyClassChoiceSelectionWithGrantsCommand(
          actor,
          actor.provenance,
          choice,
          [option],
          authority,
        ),
      ).toThrow(/availability changed/)
    }
    const selected = applyCharacterCommandResult(
      initial,
      applyClassChoiceSelectionWithGrantsCommand(
        initial,
        initial.provenance,
        choice,
        [view.reference],
        { catalogs, classes },
      ),
    )
    const reopened = parseCharacterData(JSON.parse(JSON.stringify(selected)))
    if (!reopened.data) throw new Error(reopened.error ?? 'Could not reopen')
    expect(reopened.data.classChoiceSelections?.[0].selected).toMatchObject([
      { entityType: 'optionalFeature', name: feature.name, source },
    ])
    expect(options(reopened.data).view?.availability).toBe('eligible')
    expect(options({ ...reopened.data, allowedSources: [] }).view?.availability).toBe('retained')
    expect(options(reopened.data, base).view?.availability).toBe('retained')
  })

  it('projects exact subclass grants and list access at the owning class levels', () => {
    const cleric = makeBundledClassCastingLayer('class/class-cleric.json')
    const base = makeGameDataFixture({
      classes: cleric.classes,
      classFeatures: cleric.classFeatures,
      classCastingSources: cleric.classCastingSources,
      spells: parseSpells([
        makeSpellFixture({ name: 'Shield', source: 'XPHB', level: 1 }),
        makeSpellFixture({ name: 'Mirror Image', source: 'XPHB', level: 2 }),
        makeSpellFixture({ name: 'Light', source: 'TCE', level: 0 }),
        makeSpellFixture({
          name: 'Light',
          source: 'XPHB',
          level: 0,
          classes: { fromClassList: [{ name: 'Cleric', source: 'XPHB' }] },
        }),
        makeSpellFixture({ name: 'Haste', source: 'XPHB', level: 3 }),
        makeSpellFixture({ name: 'Shield', source: 'PHB', level: 1 }),
        makeSpellFixture({ name: 'Fireball', source: 'XPHB', level: 3 }),
        makeSpellFixture({ name: 'Fly', source: 'XPHB', level: 3 }),
      ]) as ReturnType<typeof makeGameDataFixture>['spells'],
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook', group: 'core' },
        { abbreviation: 'TCE', name: 'Tasha’s Cauldron of Everything', group: 'supplement' },
      ],
    })
    const name = 'Workshop Domain'
    const additionalSpells = [
      {
        prepared: { 3: ['Shield|XPHB'], 5: ['Haste|XPHB'] },
        known: { 3: ['Light|TCE#c'] },
        expanded: { 5: ['Mirror Image|XPHB'], 3: ['Fireball|XPHB'], s3: ['Fly|XPHB'] },
      },
    ]
    const openingFeature = {
      name: 'Workshop Spells',
      source,
      className: 'Cleric',
      classSource: 'XPHB',
      subclassShortName: 'Workshop',
      subclassSource: source,
      level: 3,
      entries: [
        'You gain the Workshop Spells.',
        {
          type: 'refSubclassFeature',
          subclassFeature: `Arcane Lessons|Cleric|XPHB|Workshop|${source}|3`,
        },
      ],
    }
    const content = {
      _meta: pack._meta,
      subclass: [
        {
          name,
          shortName: 'Workshop',
          source,
          className: 'Cleric',
          classSource: 'XPHB',
          subclassFeatures: [`Workshop Spells|Cleric|XPHB|Workshop|${source}|3`],
          additionalSpells,
          subclassSpells: ['Shield|XPHB', 'Haste|XPHB', 'Light|TCE', 'Mirror Image|XPHB'],
        },
      ],
      subclassFeature: [
        openingFeature,
        { ...openingFeature, name: 'Arcane Lessons', entries: ['The tabletop lessons continue.'] },
      ],
    }
    const raw = JSON.stringify(content)
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected a playable subclass')
    expect(preview.counts.subclasses).toBe(1)
    const imported = preview.data.classes
      .find((row) => row.source === 'XPHB')
      ?.subclasses?.find((row) => row.name === name && row.source === source)
    expect(imported?.homebrewSubclassSpells).toEqual(
      expect.arrayContaining([
        { reference: 'Mirror Image|XPHB', classLevel: 5, spellLevel: 2, mode: 'expanded' },
        { reference: 'Fireball|XPHB', classLevel: 3, spellLevel: 3, mode: 'expanded' },
        { reference: 'Fly|XPHB', classLevel: 3, spellLevel: 3, mode: 'expanded' },
      ]),
    )
    expect(parseSubclassSpells(additionalSpells, 3)).toContainEqual({
      spellName: 'Fireball|XPHB',
      level: 3,
      isCantrip: false,
      mode: 'expanded',
    })
    expect(
      parseSubclassSpells(additionalSpells, 3).some(({ spellName }) =>
        spellName.startsWith('Mirror Image'),
      ),
    ).toBe(false)
    expect(imported?.levelFeatures?.[0].features[0].entries).toContainEqual(
      expect.objectContaining({
        feature: expect.objectContaining({
          name: 'Arcane Lessons',
          entries: ['The tabletop lessons continue.'],
        }),
      }),
    )
    const installed = {
      id: 'workshop-domain',
      document: raw,
      filename: 'workshop-domain.json',
      selection: preview.partial.selection,
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
    }
    const catalog = projectInstalledHomebrew(base, [installed]).data
    const selected = {
      name: 'Cleric',
      source: 'XPHB',
      levels: 3,
      subclass: name,
      subclassSource: source,
    }
    const character = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: [source, 'TCE'],
      classProgression: [selected],
    })
    function current(actor: typeof character, gameData = catalog, spell = base.spells[1]) {
      const filtered = filterCharacterGameData(gameData, {
        originSystem: actor.originSystem,
        allowedSources: actor.allowedSources,
      })
      const context = getCachedCharacterCalculationContext(
        actor,
        filtered,
        buildGameDataLookups(gameData),
      )
      const profile = context.character.spells.spellProfiles.find(
        ({ className }) => className === 'Cleric',
      )
      return {
        prepared: profile?.alwaysPreparedSpells ?? [],
        cantrips: profile?.cantrips ?? [],
        expanded: hasCurrentClassSpellListRoute(actor, actor.classProgression[0], spell, {
          catalogs: context.classChoices.catalogs,
          spellsByKey: context.lookups.primary.spellsByKey,
        }),
      }
    }
    expect(current(character)).toEqual({
      prepared: ['Shield|XPHB'],
      cantrips: ['Light|TCE'],
      expanded: false,
    })
    const withCoreOnly = {
      ...character,
      allowedSources: [source],
      classProgression: [{ ...selected, levels: 4 }],
    }
    expect(current(character, catalog, base.spells[6]).expanded).toBe(true)
    expect(current(character, catalog, base.spells[7]).expanded).toBe(true)
    const levelFive = characterPersistenceSchema.parse(
      JSON.parse(
        JSON.stringify({
          ...character,
          classProgression: [{ ...selected, levels: 5 }],
        }),
      ),
    )
    expect(current(levelFive).expanded).toBe(true)
    const filtered = filterCharacterGameData(catalog, withCoreOnly)
    const actor = getCachedCharacterCalculationContext(
      withCoreOnly,
      filtered,
      buildGameDataLookups(catalog),
    )
    const spellContext = actor.classChoices.spellContext
    if (!spellContext) throw new Error('Expected current spellcasting rules')
    const slot = getManagedClassSpellSlots(
      withCoreOnly.classProgression[0],
      withCoreOnly,
      spellContext.catalogs,
    ).find((address) => address[1] === 'class-cantrip' && address[3] === 4)
    if (!slot) throw new Error('Expected the level 4 cantrip choice')
    expect(getManagedClassSpellPool(withCoreOnly, slot, spellContext).defaultReferences).toContain(
      'light|xphb',
    )
    expect(
      current({
        ...character,
        classProgression: [{ ...selected, levels: 5 }],
      }).prepared,
    ).toEqual(['Shield|XPHB', 'Haste|XPHB'])
    const unavailable = { prepared: [], cantrips: [], expanded: false }
    expect(current({ ...character, classProgression: [{ ...selected, levels: 2 }] })).toEqual(
      unavailable,
    )
    expect(current({ ...character, allowedSources: [] })).toEqual(unavailable)
    expect(current(character, base)).toEqual(unavailable)
    const missingTarget = {
      ...base,
      spells: base.spells.filter((spell) => spell.name !== 'Shield' || spell.source !== 'XPHB'),
    }
    const withoutExactPrinting = projectInstalledHomebrew(missingTarget, [installed])
    expect(current(character, withoutExactPrinting.data)).toEqual(unavailable)
    expect(withoutExactPrinting.blocked[installed.id]).toContainEqual(
      expect.objectContaining({ path: 'subclass.0' }),
    )
    expect(current(character, projectInstalledHomebrew(base, [installed]).data)).toEqual(
      current(character),
    )
    const cycle = prepareHomebrewPack(
      JSON.stringify({
        ...content,
        subclassFeature: [openingFeature, { ...openingFeature, name: 'Arcane Lessons' }],
      }),
      base,
      [],
      undefined,
      true,
    )
    expect(cycle.ok && cycle.counts.subclasses).toBeFalsy()
    for (const reference of ['Mirror Image', 'Fly']) {
      const wrongRank = prepareHomebrewPack(
        raw.replace(`${reference}|XPHB`, `${reference}|XPHB#c`),
        base,
        [],
        undefined,
        true,
      )
      expect(wrongRank.ok && wrongRank.counts.subclasses).toBeFalsy()
    }
    for (const listed of [
      { ...content.subclass[0], subclassSpells: ['Shield'] },
      { ...content.subclass[0], additionalSpells: undefined },
    ]) {
      const unverified = prepareHomebrewPack(
        JSON.stringify({ ...content, subclass: [listed] }),
        base,
        [],
        undefined,
        true,
      )
      expect(unverified.ok && unverified.counts.subclasses).toBeFalsy()
    }
  })

  it('imports text from book chapters only when their book ID and declared source resolve together', () => {
    const input = {
      _meta: pack._meta,
      book: [
        { id: 'TownGuide', source, name: 'Oakfield Gazetteer' },
        { id: 'Duplicate', source, name: 'Ambiguous Gazetteer' },
      ],
      bookData: [
        {
          id: 'townguide',
          source,
          data: [
            {
              type: 'section',
              name: 'Arrival',
              entries: [
                'The village lies beyond {@link {@subclassFeature Guide|Wizard|PHB|Scout|PHB|3|PHB|the ridge}|https://example.test/ridge}.',
              ],
            },
            { type: 'table', caption: 'Market Days', colLabels: ['Day'], rows: [['Solstice']] },
            {
              type: 'section',
              name: 'Map',
              entries: [{ type: 'image', href: { url: 'https://example.test/map.png' } }],
            },
            { type: 'image', entries: ['An unsupported chapter envelope.'] },
          ],
        },
        { id: 'TownGuide', source: 'XPHB', data: [{ entries: ['Foreign body.'] }] },
        { id: 'Duplicate', source, data: [{ entries: ['First competing version.'] }] },
        { id: 'Duplicate', source, data: [{ entries: ['Second competing version.'] }] },
      ],
    }
    const preview = prepareHomebrewPack(JSON.stringify(input), makeCatalog(), [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected readable book chapters')
    expect(preview.counts).toEqual({ spells: 0, items: 0 })
    expect(preview.partial.references).toMatchObject([
      {
        name: 'Arrival',
        category: 'Book chapter',
        source,
        context: 'Oakfield Gazetteer',
        entries: ['The village lies beyond the ridge.'],
      },
      { name: 'Market Days', category: 'Book chapter', source, context: 'Oakfield Gazetteer' },
    ])
    expect(preview.partial.skipped).toBe(4)
    expect(preview.partial.skippedBookChapters).toBe(2)
    expect(
      preview.data.sources.some(({ abbreviation }) => abbreviation === source.toUpperCase()),
    ).toBe(false)
  })

  it('displays authored spell-copy text without granting or inheriting the base spell', () => {
    const copy = { name: 'Cinder Signal', source: 'XPHB' }
    const raw = JSON.stringify({
      _meta: { ...pack._meta, dependencies: { spell: ['XPHB'] } },
      spell: [
        { name: 'Ice Signal', source, _copy: copy, entries: ['A frost signal appears.'] },
        { name: 'Missing Signal', source, _copy: copy },
        {
          name: 'Modified Signal',
          source,
          _copy: { ...copy, _mod: { entries: [] } },
          entries: ['An unresolved modification.'],
        },
      ],
    })
    const base = makeCatalog()
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected a local spell excerpt')
    expect(preview.data.spells).toEqual(base.spells)
    expect(preview.partial.references).toMatchObject([
      {
        name: 'Ice Signal',
        context: 'Local text for Cinder Signal (XPHB) variant',
        entries: ['A frost signal appears.'],
      },
    ])
    expect(preview.partial.skipped).toBe(2)
  })

  it('keeps the same source-count limit on import and reopen', () => {
    const sources = Array.from({ length: MAX_HOMEBREW_PACK_SOURCES }, (_, index) => ({
      json: `Workshop${index}`,
      full: `Workshop ${index}`,
      abbreviation: `W${index}`,
      version: '1',
    }))
    const document = JSON.stringify({
      _meta: { ...pack._meta, sources },
      feat: [
        {
          name: 'Workshop Lore',
          source: sources[sources.length - 1].json,
          prerequisite: [{ other: 'Workshop initiation' }],
          entries: ['A workshop rule.'],
        },
      ],
    })
    const base = makeCatalog()
    const preview = prepareHomebrewPack(document, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected a pack with many sources')
    const library = {
      version: 1,
      revision: 'source-boundary',
      packs: [
        {
          id: 'source-boundary',
          filename: 'workshops.json',
          document,
          selection: preview.partial.selection,
          sources: sources.map(({ json, full, version }) => ({ id: json, name: full, version })),
        },
      ],
    }
    // Libraries from the standalone Playtest importer still reopen their Homebrew packs.
    const persisted = readHomebrewLibrary({ ...library, playtest: { outdated: true } })
    expect(
      projectInstalledHomebrew(base, persisted?.packs ?? []).data.homebrewReferences,
    ).toMatchObject([{ name: 'Workshop Lore', source: sources[sources.length - 1].json }])
    const excessive = [...sources, { ...sources[0], json: 'SurplusWorkshop' }]
    expect(
      prepareHomebrewPack(
        JSON.stringify({ _meta: { ...pack._meta, sources: excessive } }),
        base,
        [],
        undefined,
        true,
      ),
    ).toMatchObject({ ok: false, issues: [{ kind: 'invalid', path: '_meta.sources' }] })
  })
  it('uses the same UTF-8 byte boundary for import and saved packs', () => {
    const raw = JSON.stringify({
      ...pack,
      spell: [{ ...pack.spell[0], entries: ['A traveler carries the mark 旅.'] }],
    })
    const atLimit = raw + ' '.repeat(MAX_HOMEBREW_PACK_BYTES - new TextEncoder().encode(raw).length)
    const tooLarge = `${atLimit} `
    const library = {
      version: 1,
      revision: 'size-boundary',
      packs: [
        {
          id: 'size-boundary',
          filename: 'size-boundary.json',
          document: atLimit,
          sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
        },
      ],
    }

    expect(tooLarge.length).toBeLessThan(MAX_HOMEBREW_PACK_BYTES)
    expect(prepareHomebrewPack(atLimit, makeCatalog())).toMatchObject({ ok: true })
    expect(readHomebrewLibrary(library)?.packs).toHaveLength(1)
    expect(prepareHomebrewPack(tooLarge, makeCatalog())).toEqual({
      ok: false,
      issues: [
        { kind: 'invalid', path: '', message: `Pack exceeds ${MAX_HOMEBREW_PACK_MIB} MiB.` },
      ],
    })
    expect(
      readHomebrewLibrary({
        ...library,
        packs: [{ ...library.packs[0], document: tooLarge }],
      }),
    ).toBeNull()
  })
  it('retains exact mixed-pack approval when already installed game data changes', () => {
    const classOnlyInLaterCatalog = { name: 'Sorcerer', source: 'XPHB' }
    const deferredSpell = {
      ...pack.spell[0],
      name: 'Delayed Ember',
      classes: { fromClassList: [classOnlyInLaterCatalog] },
    }
    const raw = JSON.stringify({
      ...pack,
      spell: [pack.spell[0], deferredSpell],
      feat: [
        {
          name: 'Workshop Lore',
          source,
          prerequisite: [{ other: 'Initiation into the workshop' }],
          entries: ['A passage from the workshop.'],
        },
      ],
      monster: [
        { name: 'Foreign record', source: 'XPHB', entries: ['Do not publish this.'] },
        {
          name: 'Copied record',
          source,
          _copy: { name: 'Wolf' },
          entries: ['Unresolved overlay.'],
        },
      ],
    })
    const base = makeCatalog()
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected a mixed pack preview')
    expect(preview.counts).toEqual({ spells: 1, items: 1 })
    expect(preview.partial.skipped).toBe(2)
    expect(preview.partial.references.map(({ name }) => name)).toEqual([
      'Delayed Ember',
      'Workshop Lore',
    ])
    expect(preview.data.feats).toBe(base.feats)
    expect(preview.data.lookups?.spellsByKey[`Delayed Ember|${source}`]).toBeUndefined()

    const installed = {
      id: 'mixed',
      filename: 'mixed.json',
      document: raw,
      selection: preview.partial.selection,
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
    }
    const updatedBase = {
      ...base,
      classes: [...base.classes, makeClassFixture(classOnlyInLaterCatalog)],
    }
    const reopened = projectInstalledHomebrew(updatedBase, [installed])
    expect(reopened.data.spells.map(({ name }) => name)).not.toContain('Delayed Ember')
    expect(reopened.data.homebrewReferences?.map(({ name }) => name)).toContain('Delayed Ember')
    const missing = projectInstalledHomebrew({ ...updatedBase, classes: [] }, [installed])
    expect(missing.blocked.mixed).toContainEqual(
      expect.objectContaining({ path: 'spell.0.classes.fromClassList.0' }),
    )
    expect(missing.data.homebrewReferences?.map(({ name }) => name)).toEqual([
      'Delayed Ember',
      'Workshop Lore',
    ])
  })

  it('keeps previously installed feat excerpts as references until reapproved', () => {
    const raw = JSON.stringify({
      _meta: pack._meta,
      feat: [
        {
          name: 'Workshop Lore',
          source,
          category: 'G',
          prerequisite: [{ level: 4, ability: [{ int: 13 }] }],
          entries: ['Your workshop training broadens your mind.'],
        },
        {
          name: 'Workshop Aptitude',
          source,
          ability: [{ choose: { from: ['int', 'wis'], amount: 1 } }],
          entries: ['Increase your Intelligence or Wisdom by 1.'],
        },
        {
          name: 'Workshop Mastery',
          source,
          ability: [{ choose: { from: ['int', 'wis', 'cha'], count: 2 } }],
          entries: ['Increase two ability scores by 1.'],
        },
      ],
    })
    const base = makeCatalog()
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected a playable feat')
    expect(preview.counts.feats).toBe(2)
    const legacy = {
      id: 'lore',
      filename: 'workshop-lore.json',
      document: raw,
      selection: { spell: [], item: [] },
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
    }
    const old = projectInstalledHomebrew(base, [legacy])
    expect(old.data.feats).toBe(base.feats)
    expect(old.data.homebrewReferences).toMatchObject([
      { name: 'Workshop Lore' },
      { name: 'Workshop Aptitude' },
      { name: 'Workshop Mastery' },
    ])
    const approved = { ...legacy, selection: preview.partial.selection }
    const saved = readHomebrewLibrary({ version: 1, revision: 'feat', packs: [approved] })
    expect(saved).not.toBeNull()
    const reopened = projectInstalledHomebrew(base, saved?.packs ?? [])
    const filtered = filterCharacterGameData(reopened.data, {
      originSystem: '2024',
      allowedSources: [source],
    })
    expect(filtered.feats).toMatchObject([
      {
        name: 'Workshop Lore',
        prerequisite: [{ level: 4, ability: [{ int: 13 }] }],
      },
      { name: 'Workshop Aptitude', installedHomebrew: true },
    ])
    expect(reopened.data.homebrewReferences).toMatchObject([{ name: 'Workshop Mastery' }])
    const snapshot = makePrereqCharacterSnapshotFixture({
      progression: [{ name: 'Wizard', source: 'XPHB', levels: 4 }],
      abilityScores: { intelligence: 13 },
    })
    expect(checkAllPrerequisites(filtered.feats[0], snapshot).met).toBe(true)
    expect(
      checkAllPrerequisites(filtered.feats[0], { ...snapshot, abilityScores: { intelligence: 12 } })
        .met,
    ).toBe(false)
  })

  it('suspends exact-owned ordinary feat setup grants without erasing saved intent or independent skill owners', () => {
    const base = makeCatalog()
    const tools = [
      { name: 'Flute', source: 'XPHB', type: 'INS|XPHB', rarity: 'none' },
      { name: 'Drum', source: 'XPHB', type: 'INS|XPHB', rarity: 'none' },
    ]
    base.itemsBase = prepareToolProficiencySources(tools, tools)
    const native = {
      name: 'Archive Training',
      source,
      entries: ['Practice an ability and two skills.'],
      ability: [{ choose: { from: ['str', 'dex'] } }],
      skillProficiencies: [{ choose: { from: ['arcana', 'history'], count: 2 } }],
      toolProficiencies: [{ anyMusicalInstrument: 1 }],
    }
    const feats = parseFeats({ feat: [native] })
    expect(feats[0].declaredFeatMechanics).toBe(true)
    const catalog = {
      ...base,
      feats,
      sources: [
        ...base.sources,
        { abbreviation: source, name: 'Archive', group: 'homebrew' as const },
      ],
    }
    const opening = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['XPHB', source],
      proficiencies: { ...makeCharacterFixture().proficiencies, skills: ['arcana'] },
    })
    const target = { name: native.name, source, selectionKind: 'bonus' as const }
    const acquired = applyCharacterCommandResult(
      opening,
      replaceBonusFeatSelectionsCommand(opening, opening.provenance, [target]),
    )
    const saved = characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        acquired,
        commitFeatOptionsCommand(acquired, acquired.provenance, target, {
          abilityScore: 'str',
          skills: ['arcana', 'history'],
          tools: ['Flute'],
        }),
      ),
    )
    const savedJson = JSON.stringify(saved)
    const read = (actor = saved, data = catalog) =>
      getCachedCharacterCalculationContext(
        actor,
        filterCharacterGameData(data, actor),
        buildGameDataLookups(data),
      )
    expect(read().abilityScores.total.strength).toBe(11)
    expect(read().effectiveCharacter.proficiencies.skills).toEqual(['arcana', 'history'])
    const changedAbility = read(saved, {
      ...catalog,
      feats: parseFeats({ feat: [{ ...native, ability: [{ choose: { from: ['dex'] } }] }] }),
    })
    expect(changedAbility.abilityScores.total.strength).toBe(10)
    expect(changedAbility.classChoices.prerequisites.effectiveAbilityScores?.strength).toBe(10)
    expect(changedAbility.effectiveCharacter.proficiencies.skills).toEqual(['arcana', 'history'])
    expect(changedAbility.effectiveCharacter.proficiencies.tools).toEqual(['Flute'])
    const changedAmount = read(saved, {
      ...catalog,
      feats: parseFeats({
        feat: [{ ...native, ability: [{ choose: { from: ['str', 'dex'], amount: 2 } }] }],
      }),
    })
    expect(changedAmount.abilityScores.total.strength).toBe(10)
    expect(
      read(saved, {
        ...catalog,
        feats: parseFeats({
          feat: [{ ...native, ability: [{ max: 24.5, choose: { from: ['str', 'dex'] } }] }],
        }),
      }).abilityScores.total.strength,
    ).toBe(10)
    const changedSkills = read(saved, {
      ...catalog,
      feats: parseFeats({
        feat: [
          { ...native, skillProficiencies: [{ choose: { from: ['arcana', 'nature'], count: 2 } }] },
        ],
      }),
    })
    expect(changedSkills.abilityScores.total.strength).toBe(11)
    expect(changedSkills.effectiveCharacter.proficiencies.skills).toEqual(['arcana'])
    expect(changedSkills.effectiveCharacter.provenance.proficiencies.skills.history).toBeUndefined()
    const changedTools = read(saved, {
      ...catalog,
      itemsBase: base.itemsBase.filter(({ name }) => name !== 'Flute'),
    })
    expect(changedTools.abilityScores.total.strength).toBe(11)
    expect(changedTools.effectiveCharacter.proficiencies.skills).toEqual(['arcana', 'history'])
    expect(changedTools.effectiveCharacter.proficiencies.tools).toEqual([])
    expect(changedTools.effectiveCharacter.provenance.proficiencies.tools.flute).toBeUndefined()
    for (const context of [
      read({ ...saved, allowedSources: ['XPHB'] }),
      read(saved, { ...catalog, feats: [] }),
      read(saved, { ...catalog, feats: [feats[0], feats[0]] }),
      read(saved, { ...catalog, feats: [{ ...feats[0], sourceIdentityConflict: true }] }),
    ]) {
      expect(context.abilityScores.total.strength).toBe(10)
      expect(context.classChoices.prerequisites.effectiveAbilityScores?.strength).toBe(10)
      expect(context.effectiveCharacter.proficiencies.skills).toEqual(['arcana'])
      expect(context.effectiveCharacter.proficiencies.tools).toEqual([])
      expect(context.effectiveCharacter.provenance.proficiencies.skills.history).toBeUndefined()
      expect(context.character.provenance.abilityBonuses).toEqual(saved.provenance.abilityBonuses)
    }
    expect(read().abilityScores.total.strength).toBe(11)
    expect(read().effectiveCharacter.proficiencies.skills).toEqual(['arcana', 'history'])
    expect(JSON.stringify(saved)).toBe(savedJson)
  })

  it('derives authored feat bonuses from the installed and enabled printing without persisting a grant', async () => {
    const base = makeCatalog()
    base.items = [{ name: 'Longbow', source: 'XPHB', type: 'R', weaponCategory: 'martial' }]
    const name = 'Workshop Aptitude'
    const fixedName = 'Workshop Endurance'
    const document = JSON.stringify({
      _meta: pack._meta,
      feat: [
        {
          name,
          source,
          ability: [{ max: 22, choose: { from: ['int', 'wis'], amount: 2 } }],
          entries: ['Increase Intelligence or Wisdom by 2, to a maximum of 22.'],
        },
        {
          name: fixedName,
          source,
          weaponProficiencies: [{ Longbow: true }],
          ability: [{ con: 1 }],
          entries: ['Increase Constitution by 1.'],
        },
      ],
    })
    const preview = prepareHomebrewPack(document, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected playable feat preview')
    const prepared = await prepareHomebrewChange(
      base,
      base,
      {
        homebrewLibrary: { revision: null, packs: [] },
        homebrewBlocked: {},
        change: { kind: 'install', filename: 'aptitude.json', document, allowMixed: true },
      },
      new AbortController().signal,
    )
    const bundled = await prepareHomebrewChange(
      base,
      prepared.data,
      {
        homebrewLibrary: prepared.library,
        homebrewBlocked: prepared.blocked,
        change: {
          kind: 'collection',
          change: {
            kind: 'create-bundle',
            bundle: {
              id: 'aptitude',
              name: 'Workshop Aptitude',
              description: '',
              referenceOriginIds: [],
              entryIds: homebrewCollection(prepared.library)
                .entries.filter((entry) => entry.approved && entry.family === 'feat')
                .map((entry) => entry.id),
            },
          },
        },
      },
      new AbortController().signal,
    )
    const savedLibrary = readHomebrewLibrary(serializeHomebrewLibrary(bundled.library))
    if (!savedLibrary) throw Error('Expected managed library to reopen')
    const { data: catalog } = await projectHomebrewOnBase(base, savedLibrary)
    const selectors = catalog.sources
      .filter((row) => row.homebrewSourceIds?.includes(source.toUpperCase()))
      .map((row) => row.abbreviation)
    expect(selectors.length).toBeGreaterThan(0)
    const baseCharacter = makeCharacterFixture()
    const opening = makeCharacterFixture({
      originSystem: '2024',
      allowedSources: selectors,
      abilityScores: { ...baseCharacter.abilityScores, intelligence: 19 },
    })
    const character = applyCharacterCommandResult(
      opening,
      replaceBonusFeatSelectionsCommand(opening, opening.provenance, [
        { name, source },
        { name: fixedName, source },
      ]),
    )
    function current(actor: typeof character, data = catalog) {
      const filtered = filterCharacterGameData(data, {
        originSystem: actor.originSystem,
        allowedSources: actor.allowedSources,
      })
      const context = getCachedCharacterCalculationContext(
        actor,
        filtered,
        buildGameDataLookups(data),
      )
      return {
        effectiveCharacter: context.effectiveCharacter,
        feats: filtered.feats,
        lookups: context.lookups.primary,
        rawLookups: context.lookups.raw,
        scores: context.abilityScores.total,
      }
    }
    const target = { name, source, selectionKind: 'bonus' as const }
    expect(current(character).scores).toMatchObject({ intelligence: 19, constitution: 11 })
    expect(() =>
      confirmFeatOptionsCommand(character, target, {}, { abilityScore: 'str' }, current(character)),
    ).toThrow(/choose an ability/i)
    const draft = applyCharacterCommandResult(
      character,
      confirmFeatOptionsCommand(character, target, {}, { abilityScore: 'int' }, current(character)),
    )
    const reopenedCharacter = parseCharacterData(JSON.parse(JSON.stringify(draft)))
    if (!reopenedCharacter.data)
      throw new Error(reopenedCharacter.error ?? 'Expected a saved feat choice')
    const selected = reopenedCharacter.data
    expect(selected.provenance.abilityBonuses).toEqual([])
    const savedChoice = { abilityScore: 'int', deriveAbilityFromHomebrew: true as const }
    expect(selected.specialFeats?.[0].options).toEqual(savedChoice)
    expect(current(selected).scores).toMatchObject({ intelligence: 21, constitution: 11 })
    expect(current(selected).effectiveCharacter.proficiencies.weapons).toContain('Longbow')
    const nativeFeats = parseFeats(JSON.parse(document))
    const nativeCatalog = { ...catalog, feats: nativeFeats }
    expect(current(selected, nativeCatalog).effectiveCharacter.proficiencies.weapons).toContain(
      'Longbow',
    )
    for (const weapons of [
      { 'Missing weapon': true },
      { 'Longbow|XPHB': true },
      { '{@item Longbow|XPHB}': true },
    ]) {
      const invalidDocument = JSON.parse(document)
      invalidDocument.feat[1].weaponProficiencies = [weapons]
      const rejected = prepareHomebrewPack(
        JSON.stringify(invalidDocument),
        base,
        [],
        undefined,
        true,
      )
      expect(rejected.ok && rejected.partial?.selection.feat).toEqual([0])
    }
    const official = {
      name: 'Advanced Study',
      source: 'XPHB',
      ability: [{ int: 1, max: 30 }],
    }
    const mixed = {
      ...selected,
      abilityScores: { ...selected.abilityScores, intelligence: 20 },
      provenance: {
        ...selected.provenance,
        abilityBonuses: [
          {
            ability: 'intelligence',
            value: 1,
            sourceTag: {
              sourceType: 'feat' as const,
              sourceName: official.name,
              sourceRef: official.source,
              grantType: 'fixed' as const,
              label: official.name,
            },
          },
        ],
      },
    }
    const mixedCatalog = { ...catalog, feats: [...catalog.feats, official] }
    expect(current(mixed, mixedCatalog).scores.intelligence).toBe(23)
    expect(current({ ...mixed, allowedSources: [] }, mixedCatalog).scores.intelligence).toBe(21)
    const disabled = { ...selected, allowedSources: [] }
    expect(current(disabled).effectiveCharacter.proficiencies.weapons).not.toContain('Longbow')
    expect(current(disabled).scores).toMatchObject({ intelligence: 19, constitution: 10 })
    expect(() =>
      confirmFeatOptionsCommand(
        disabled,
        target,
        savedChoice,
        { abilityScore: 'wis' },
        current(disabled),
      ),
    ).toThrow(/restore the current feat/i)
    const otherPrinting = { ...base, feats: [{ name, source: 'XPHB', ability: [{ int: 2 }] }] }
    expect(current(selected, otherPrinting).scores).toMatchObject({
      intelligence: 19,
      constitution: 10,
    })
    expect(() =>
      confirmFeatOptionsCommand(
        selected,
        target,
        savedChoice,
        { abilityScore: 'wis' },
        current(selected, otherPrinting),
      ),
    ).toThrow(/restore the current feat/i)
    const { data: restored } = await projectHomebrewOnBase(otherPrinting, savedLibrary)
    expect(current(selected, restored).scores).toMatchObject({ intelligence: 21, constitution: 11 })
    expect(current(selected, restored).effectiveCharacter.proficiencies.weapons).toContain(
      'Longbow',
    )
    const updatedDocument = JSON.parse(document)
    delete updatedDocument.feat[0].ability
    const { data: updatedCatalog } = await prepareHomebrewChange(
      base,
      catalog,
      {
        homebrewLibrary: savedLibrary,
        homebrewBlocked: {},
        change: {
          kind: 'replace',
          id: savedLibrary.packs[0].id,
          filename: 'aptitude.json',
          document: JSON.stringify(updatedDocument),
          allowMixed: true,
        },
      },
      new AbortController().signal,
    )
    expect(current(selected, updatedCatalog).scores).toMatchObject({
      intelligence: 19,
      constitution: 11,
    })
    expect(() =>
      confirmFeatOptionsCommand(
        selected,
        target,
        savedChoice,
        { abilityScore: 'wis' },
        current(selected, updatedCatalog),
      ),
    ).toThrow(/choose an ability/i)
    const cleared = applyCharacterCommandResult(
      selected,
      confirmFeatOptionsCommand(selected, target, savedChoice, {}, current(selected, restored)),
    )
    expect(current(cleared, restored).scores).toMatchObject({ intelligence: 19, constitution: 11 })
  })

  it('activates a direct subclass and its own spell route only under the exact parent printing', () => {
    const base = makeCatalog()
    const parent = base.classes[0]
    parent.classFeatureRefs = [
      {
        ref: 'Wizard Subclass|Wizard|XPHB|3',
        name: 'Wizard Subclass',
        className: 'Wizard',
        gainSubclassFeature: true,
      },
    ]
    const option = {
      name: 'Gallery of Mirrors',
      shortName: 'Mirrors',
      source,
      className: 'Wizard',
      classSource: 'XPHB',
      subclassFeatures: [`Mirror Gate|Wizard|XPHB|Mirrors|${source}|3`],
    }
    const feature = {
      name: 'Mirror Gate',
      source,
      className: 'Wizard',
      classSource: 'XPHB',
      subclassShortName: 'Mirrors',
      subclassSource: source,
      level: 3,
      entries: ['You may open a portal through a mirror.'],
    }
    const raw = JSON.stringify({
      _meta: pack._meta,
      subclass: [option],
      subclassFeature: [feature],
      spell: [
        {
          ...pack.spell[0],
          classes: {
            fromSubclass: [
              {
                class: { name: 'Wizard', source: 'XPHB' },
                subclass: { name: option.name, shortName: option.shortName, source },
              },
            ],
          },
        },
      ],
    })
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected a playable subclass')
    expect(preview.counts).toEqual({ spells: 1, items: 0, subclasses: 1 })
    expect(parent.subclasses ?? []).toEqual([])
    const packRecord = {
      id: 'mirrors',
      filename: 'mirrors.json',
      document: raw,
      selection: preview.partial.selection,
      sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
    }
    const reopened = projectInstalledHomebrew(base, [packRecord])
    const consumer = prepareHomebrewPack(
      JSON.stringify({
        _meta: { ...pack._meta, sources: [{ ...pack._meta.sources[0], json: 'OtherWorkshop' }] },
        spell: [{ ...JSON.parse(raw).spell[0], source: 'OtherWorkshop' }],
      }),
      reopened.data,
      [packRecord],
      undefined,
      true,
    )
    expect(consumer.ok && consumer.counts.spells).toBe(0)
    expect(consumer.ok && consumer.partial?.unresolved[0]).toMatchObject({
      path: 'spell.0.classes.fromSubclass.0',
      message: expect.stringContaining('declared in this pack'),
    })
    const params = { originSystem: '2024' as const, preferNewerPrintings: true }
    expect(
      filterCharacterGameData(reopened.data, { ...params, allowedSources: [] }).classes[0]
        .subclasses,
    ).toEqual([])
    expect(
      filterCharacterGameData(reopened.data, { ...params, allowedSources: [source] }).classes[0]
        .subclasses,
    ).toMatchObject([{ name: option.name, levelFeatures: [{ level: 3, features: [feature] }] }])
    const wrongPrinting = projectInstalledHomebrew({ ...base, classes: [makeClassFixture()] }, [
      packRecord,
    ])
    expect(wrongPrinting.blocked.mirrors).toContainEqual(
      expect.objectContaining({ path: 'subclass.0' }),
    )
    expect(wrongPrinting.data.classes[0].subclasses ?? []).toEqual([])
    const ambiguous = prepareHomebrewPack(
      JSON.stringify({
        _meta: pack._meta,
        subclass: [option],
        subclassFeature: [feature, { ...feature, entries: ['A conflicting body.'] }],
      }),
      base,
      [],
      undefined,
      true,
    )
    expect(ambiguous.ok && ambiguous.counts.subclasses).toBeFalsy()
  })

  it('rejects reserved identities even when the file contains only reference text', () => {
    const input = {
      _meta: { ...pack._meta, sources: [{ ...pack._meta.sources[0], json: 'PHB' }] },
      feat: [{ name: 'Reserved record', source: 'PHB', entries: ['An excerpt.'] }],
    }
    expect(
      prepareHomebrewPack(JSON.stringify(input), makeCatalog(), [], undefined, true),
    ).toMatchObject({ ok: false, issues: [{ kind: 'conflict', path: '_meta.sources.0.json' }] })
  })

  it('keeps names that collide with provenance keys out of playable previews and saved approvals', () => {
    const title = '{@b __proto__}'
    const raw = JSON.stringify({
      ...pack,
      item: [{ ...pack.item[0], name: 'Constructor' }, pack.item[0]],
      feat: [{ name: title, source, entries: ['A reference description.'] }],
    })
    const base = makeCatalog()
    expect(prepareHomebrewPack(raw, base)).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([expect.objectContaining({ path: 'item.0.name' })]),
    })
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected the mixed pack preview')
    expect(preview.data.items.map(({ name }) => name)).toEqual(['Canvas Wrap'])
    expect(preview.data.feats).toEqual([])
    expect(preview.partial.references).toHaveLength(2)

    const restored = projectInstalledHomebrew(base, [
      {
        id: 'previously-approved',
        filename: 'older-pack.json',
        document: raw,
        selection: { ...preview.partial.selection, item: [0, 1], feat: [0] },
        sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
      },
    ])
    expect(restored.data.items.map(({ name }) => name)).toEqual(['Canvas Wrap'])
    expect(restored.data.feats).toEqual([])
  })

  it('replaces or clears a legacy ability grant without removing a separately owned feat increase', () => {
    const name = 'Workshop Aptitude'
    const base = makeCatalog()
    const raw = JSON.stringify({
      _meta: pack._meta,
      feat: [
        {
          name,
          source,
          ability: [{ choose: { from: ['int', 'wis'], amount: 2 } }],
          entries: ['Increase Intelligence or Wisdom by 2.'],
        },
      ],
    })
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok) throw new Error('Expected the installed feat printing')
    const sameNamedBonus = { name, source: 'XPHB' }
    const ordinaryTarget = { name, source, selectionKind: 'ordinary' as const }
    const bonusTarget = { ...sameNamedBonus, selectionKind: 'bonus' as const }
    const initial = makeCharacterFixture({ originSystem: '2024', allowedSources: [source] })
    const selected = applyCharacterCommandResult(
      initial,
      replaceFeatSelectionsCommand(initial, initial.provenance, [ordinaryTarget]),
    )
    const withBonus = applyCharacterCommandResult(
      selected,
      replaceBonusFeatSelectionsCommand(selected, selected.provenance, [sameNamedBonus]),
    )
    const previous = { abilityScore: 'int' }
    const configured = applyCharacterCommandResult(
      withBonus,
      commitFeatOptionsCommand(withBonus, withBonus.provenance, bonusTarget, previous),
    )
    const legacy = applyCharacterCommandResult(
      configured,
      commitFeatOptionsCommand(configured, configured.provenance, ordinaryTarget, previous),
    )
    expect(parseCharacterData(JSON.parse(JSON.stringify(legacy))).data).toBeDefined()
    expect(legacy.provenance.abilityBonuses).toHaveLength(2)

    for (const options of [{ abilityScore: 'wis' }, {}]) {
      const next = applyCharacterCommandResult(
        legacy,
        confirmFeatOptionsCommand(legacy, ordinaryTarget, previous, options, {
          effectiveCharacter: legacy,
          feats: preview.data.feats,
        }),
      )
      const reopened = parseCharacterData(JSON.parse(JSON.stringify(next))).data
      expect(reopened?.feats[0].options).toEqual(
        options.abilityScore ? { ...options, deriveAbilityFromHomebrew: true } : {},
      )
      expect(reopened?.provenance.abilityBonuses).toEqual(configured.provenance.abilityBonuses)
    }
  })

  it('reserves the same source IDs used by character filters and storage', () => {
    const unicode = 'Straße'
    const sourceBook = { ...pack._meta.sources[0], json: unicode }
    const base = makeCatalog()
    const raw = JSON.stringify({
      _meta: { ...pack._meta, sources: [sourceBook] },
      spell: [{ ...pack.spell[0], source: unicode }],
    })
    const preview = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected a reference-only source')
    expect(preview.counts.spells).toBe(0)
    expect(preview.partial.references).toHaveLength(1)
    base.sources.push({ abbreviation: 'STRASSE', name: 'Same source identity', group: 'other' })
    expect(prepareHomebrewPack(raw, base, [], undefined, true)).toMatchObject({
      ok: false,
      issues: [{ kind: 'conflict', path: '_meta.sources.0.json' }],
    })
  })
  it('accepts repository-generated timestamp metadata alongside a supported spell', () => {
    const input = {
      _meta: { ...pack._meta, _dateLastModifiedHash: '0123456789' },
      spell: pack.spell,
    }
    const preview = prepareHomebrewPack(JSON.stringify(input), makeCatalog())
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.data.lookups?.spellsByKey[`Cinder Signal|${source}`]?.name).toBe('Cinder Signal')
    expect(preview.metadata._dateLastModifiedHash).toBe('0123456789')
  })

  it('reopens standalone rows from packs with independent copies and VTT metadata', () => {
    const base = makeCatalog()
    base.itemTypes.push({ abbreviation: 'RG', source: 'XDMG', name: 'Ring' })
    const document = JSON.stringify({
      _meta: {
        ...pack._meta,
        dependencies: { item: ['UnavailablePack'] },
        internalCopies: ['item'],
      },
      spell: [
        {
          ...pack.spell[0],
          range: { type: 'emanation', distance: { type: 'feet', amount: 10 } },
          duration: [{ type: 'special' }],
          entriesHigherLevel: ['Add a die at the next spell rank.'],
          foundryActivities: [{ type: 'cast' }],
        },
      ],
      item: [
        {
          ...pack.item[0],
          name: 'Workshop Ring',
          type: 'RG|XDMG',
          reqAttune: true,
          tier: 'minor',
          foundryEffects: [{ name: 'VTT effect' }],
        },
        {
          name: 'Copied Ring',
          source,
          entries: ['A copy with an unavailable parent.'],
          _copy: { name: 'Original Ring', source: 'UnavailablePack' },
        },
      ],
    })
    const preview = prepareHomebrewPack(document, base, [], undefined, true)
    if (!preview.ok || !preview.partial) throw new Error('Expected independent character options')
    expect(preview.partial.selection).toEqual({ spell: [0], item: [0] })
    expect(preview.partial.skipped).toBe(1)
    const reopened = projectInstalledHomebrew(base, [
      {
        id: 'workshop-mixed',
        filename: 'workshop-mixed.json',
        sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
        document,
        selection: preview.partial.selection,
      },
    ])
    const imported = reopened.data.spells.find((row) => row.source === source)!
    expect(formatRange(imported.range, { showAreaDistance: true })).toBe('10 feet')
    expect(formatDuration(imported.duration)).toBe('Special')
    expect(imported.entriesHigherLevel).toEqual(['Add a die at the next spell rank.'])
    expect(imported).not.toHaveProperty('foundryActivities')
    const [ring] = reopened.data.items
    expect(ring.primaryItemTypeText).toMatchObject({ name: 'Ring', source: 'XDMG' })
    expect(ring).not.toHaveProperty('foundryEffects')
    expect(equipmentFromItem(ring, 'ring')).toMatchObject({
      name: 'Workshop Ring',
      reqAttune: true,
    })
    expect(reopened.blocked).toEqual({})
    const invalid = prepareHomebrewPack(
      document.replace('"internalCopies":["item"]', '"internalCopies":5'),
      base,
      [],
      undefined,
      true,
    )
    expect(invalid.ok && Object.values(invalid.counts).some(Boolean)).toBeFalsy()
  })

  it('admits every catalog-verified direct row beyond the old 200 limit', () => {
    const valid = Array.from({ length: 201 }, (_, index) => ({
      ...pack.spell[0],
      name: `Workshop spell ${index}`,
    }))
    const preview = prepareHomebrewPack(
      JSON.stringify({
        _meta: pack._meta,
        spell: [
          {
            ...pack.spell[0],
            classes: { fromClassList: [{ name: 'Missing Class', source: 'OtherSource' }] },
          },
          ...valid,
        ],
      }),
      makeCatalog(),
      [],
      undefined,
      true,
    )
    if (!preview.ok || !preview.partial) throw new Error('Expected verified spells')
    expect(preview.counts.spells).toBe(201)
    expect(preview.partial.selection.spell).toEqual(
      Array.from({ length: 201 }, (_, index) => index + 1),
    )
  })

  it('adds the pair to the reopened bundled catalog without regenerating base content', async () => {
    const included = await loadDataFromSource(
      {
        type: 'bundled',
        path: 'srd/core',
        packId: 'tavern-born-srd-core',
        packVersion: '1.0.1',
        isValid: true,
      },
      undefined,
      {
        type: 'bundled',
        readJson: async (file) =>
          JSON.parse(await readFile(resolve('resources/srd/data', file), 'utf8')),
      },
    )
    const reopened = JSON.parse(JSON.stringify(included)) as typeof included
    const preview = prepareHomebrewPack(JSON.stringify(pack), reopened)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.data.races).toBe(reopened.races)
    expect(preview.data.classes).toBe(reopened.classes)
    expect(preview.data.itemsBase).toBe(reopened.itemsBase)
    expect(preview.data.spells.slice(0, -1)).toEqual(reopened.spells)
    expect(
      preview.data.items.find((item) => item.source === source)?.primaryItemTypeText?.source,
    ).toBe('XPHB')
    expect(preview.metadata.sources[0]).toMatchObject({ json: source, version: '1.0.0' })
    expect(
      preview.data.sources.find((book) => book.name === 'Oakfield Workshop')?.abbreviation,
    ).toBe(source.toUpperCase())
  })

  it('projects a revised spell and gear into qualified character selection without replacing the same-name printing', () => {
    const base = makeCatalog()
    const preview = prepareHomebrewPack(JSON.stringify(pack), base)
    expect(preview.ok).toBe(true)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))

    const chosen = preview.data.lookups!.spellsByKey[`Cinder Signal|${source}`]
    expect(preview.data.lookups!.spellsByKey['Cinder Signal|XPHB']).toBe(base.spells[0])
    expect(base.items).toEqual([])
    const character = makeCharacterFixture({ originSystem: '2024', allowedSources: [source] })
    expect(hasCurrentClassSpellListRoute(character, wizard, chosen, {}, { directOnly: true })).toBe(
      true,
    )
    expect(
      hasCurrentClassSpellListRoute(
        character,
        { ...wizard, source: 'PHB' },
        chosen,
        {},
        { directOnly: true },
      ),
    ).toBe(false)

    const filtered = filterCharacterGameData(preview.data, {
      originSystem: '2024',
      allowedSources: [source],
    })
    expect(filtered.spells).toContainEqual(chosen)
    expect(filtered.items).toHaveLength(1)
    expect(equipmentFromItem(filtered.items[0], 'wrap')).toMatchObject({
      name: 'Canvas Wrap',
      source,
      value: 20,
      weight: 1,
    })
    expect(
      filterCharacterGameData(preview.data, { originSystem: '2014', allowedSources: [source] })
        .items,
    ).toEqual([])
  })

  it('requires the exact class printing even if another one has the same name', () => {
    const catalog = { ...makeCatalog(), classes: [makeClassFixture({ source: 'PHB' })] }
    expect(prepareHomebrewPack(JSON.stringify(pack), catalog)).toMatchObject({
      ok: false,
      issues: [{ kind: 'missing', path: 'spell.0.classes.fromClassList.0' }],
    })
  })

  it('rejects canonical source collisions before producing an effective catalog', () => {
    const first = prepareHomebrewPack(JSON.stringify(pack), makeCatalog())
    if (!first.ok) throw new Error(JSON.stringify(first.issues))
    const second = structuredClone(pack)
    second._meta.sources[0].json = source.toUpperCase()
    expect(prepareHomebrewPack(JSON.stringify(second), first.data)).toMatchObject({
      ok: false,
      issues: [{ kind: 'conflict', path: '_meta.sources.0.json' }],
    })
  })

  it('reserves a source owned only by a creature without a sourcebook descriptor', () => {
    const base = makeCatalog()
    base.creatures = [
      { name: 'Oakfield Fox', source } as NonNullable<typeof base.creatures>[number],
    ]
    expect(prepareHomebrewPack(JSON.stringify(pack), base)).toMatchObject({
      ok: false,
      issues: [{ kind: 'conflict', path: '_meta.sources.0.json' }],
    })
  })

  it('rejects a schema-valid gear mechanic the app cannot safely maintain for homebrew', () => {
    const input = { ...pack, item: [{ ...pack.item[0], bonusAc: '+1' }] }
    expect(prepareHomebrewPack(JSON.stringify(input), makeCatalog())).toMatchObject({
      ok: false,
      issues: [{ kind: 'invalid', path: 'item.0.bonusAc' }],
    })
  })

  it('reserves official sources even when Additional Content is absent', () => {
    const reserved = 'ScreenWildernessKit'
    const input = structuredClone(pack)
    input._meta.sources[0].json = reserved
    input.spell[0].source = reserved
    input.item[0].source = reserved
    expect(prepareHomebrewPack(JSON.stringify(input), makeCatalog())).toMatchObject({
      ok: false,
      issues: [{ kind: 'conflict', path: '_meta.sources.0.json' }],
    })
  })

  it('retains ordinary saved weapon dice and shield AC and derives exact installed equipment bonuses', () => {
    const base = makeCatalog()
    base.itemTypes.push(
      { abbreviation: 'M', source: 'XPHB', name: 'Melee weapon' },
      { abbreviation: 'S', source: 'XPHB', name: 'Shield' },
    )
    base.itemProperties.push({ abbreviation: 'V', source: 'XPHB', name: 'Versatile' })
    const item = [
      {
        name: 'Workshop Sword',
        source,
        type: 'M|XPHB',
        rarity: 'uncommon',
        reqAttune: true,
        weaponCategory: 'martial',
        dmg1: '1d8',
        dmg2: '1d10',
        dmgType: 'S',
        property: ['V|XPHB'],
        bonusWeapon: '+2',
      },
      { name: 'Workshop Shield', source, type: 'S|XPHB', rarity: 'rare', ac: 2, bonusAc: '+3' },
    ]
    const packDocument = JSON.stringify({ _meta: pack._meta, item })
    const preview = prepareHomebrewPack(packDocument, base)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    const initial = makeCharacterFixture({ allowedSources: [source] })
    const inventory = applyCharacterCommandResult(
      initial,
      addManualEquipmentBatchCommand(initial, initial.provenance, preview.data.items),
    )
    const equipped = {
      ...inventory,
      equipment: inventory.equipment.map((row) => ({ ...row, equipped: true, attuned: true })),
    }
    const parsed = parseCharacterData(JSON.parse(JSON.stringify(equipped)))
    if (!parsed.data) throw new Error(parsed.error ?? 'Could not reopen equipment')
    const [sword, shield] = parsed.data.equipment
    expect(sword).toMatchObject({
      source,
      dmg1: '1d8',
      dmg2: '1d10',
      properties: ['V|XPHB'],
    })
    expect(shield).toMatchObject({ source, armorType: 'shield', ac: 2 })
    const fallback = buildItemLookup(preview.data.items)
    const effects = deriveStructuredItemEffects(parsed.data.equipment, fallback, fallback, [source])
    for (const kind of ['attack-roll', 'damage']) {
      expect(effects).toContainEqual(
        expect.objectContaining({
          target: { kind, attackId: sword.id },
          operation: { kind: 'add', value: 2 },
        }),
      )
    }
    expect(computeEffectiveCharacterArmorClass(parsed.data, undefined, effects)).toBe(15)
    expect(deriveStructuredItemEffects(parsed.data.equipment, undefined, fallback, [])).toEqual([])
    expect(deriveStructuredItemEffects(parsed.data.equipment, fallback, fallback, [])).toEqual([])
    expect(
      deriveStructuredItemEffects(parsed.data.equipment, undefined, undefined, [source]),
    ).toEqual([])
    expect(computeEffectiveCharacterArmorClass(parsed.data, undefined)).toBe(12)
    expect(prepareHomebrewPack(packDocument, { ...base, itemProperties: [] })).toMatchObject({
      ok: false,
      issues: [{ path: 'item.0.property' }],
    })
  })
  it('omits an unspecified price from equipment while still accepting the source document', () => {
    const input = { ...pack, item: [{ ...pack.item[0], value: null }] }
    const preview = prepareHomebrewPack(JSON.stringify(input), makeCatalog())
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(equipmentFromItem(preview.data.items[0], 'wrap').value).toBeUndefined()
  })

  it('rejects an item whose type text refers to a missing shared entry', () => {
    const base = makeCatalog()
    base.itemTypes[0].entries = ['{#itemEntry Missing Gear Rules|XPHB}']
    expect(prepareHomebrewPack(JSON.stringify(pack), base)).toMatchObject({
      ok: false,
      issues: [{ kind: 'conflict', path: 'item.0.type' }],
    })
  })

  it('rejects alternate casting times that normal spell presentation would omit', () => {
    const input = {
      ...pack,
      spell: [{ ...pack.spell[0], time: [...pack.spell[0].time, { number: 1, unit: 'bonus' }] }],
    }
    expect(prepareHomebrewPack(JSON.stringify(input), makeCatalog())).toMatchObject({
      ok: false,
      issues: [{ path: 'spell.0.time' }],
    })
  })

  it('presents reaction triggers, duration limits and structured material requirements', () => {
    const input = {
      ...pack,
      spell: [
        {
          ...pack.spell[0],
          time: [{ number: 1, unit: 'reaction', condition: 'when a creature moves' }],
          duration: [{ type: 'timed', duration: { type: 'minute', amount: 1, upTo: true } }],
          components: { m: { text: 'a pearl', cost: 10000, consume: true } },
          damageInflict: ['fire'],
          spellAttack: ['R'],
        },
      ],
    }
    const preview = prepareHomebrewPack(JSON.stringify(input), makeCatalog())
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    const imported = preview.data.spells.find((spell) => spell.source === source)
    expect(imported).toMatchObject({ damageInflict: ['fire'], spellAttack: ['R'] })
    expect(formatCastingTime(imported?.time, { showCondition: true })).toBe(
      'Reaction, when a creature moves',
    )
    expect(formatDuration(imported?.duration)).toBe('Up to 1 minute')
    expect(formatComponents(imported?.components)).toBe('M (a pearl, Cost: 100 gp, Consumed)')
  })

  it('admits named callouts and roll cells and preserves optional spell material consumption', () => {
    const authored = {
      ...pack.spell[0],
      components: { m: { text: 'a pearl', consume: 'optional' } },
      damageResist: ['fire'],
      conditionImmune: { unusedIndex: true },
      foundryAdvice: { unused: true },
      fluff: { entries: [{ type: 'image', href: {} }] },
      entries: [
        {
          type: 'section',
          name: 'Storm signs',
          entries: [{ type: 'insetReadaloud', name: 'Warning', entries: ['The sky darkens.'] }],
        },
        {
          type: 'table',
          colLabels: ['Roll', 'Result'],
          rows: [
            [
              { type: 'cell', roll: { min: 1, max: 2, pad: true } },
              { type: 'image', href: {} },
            ],
          ],
        },
      ],
    }
    const preview = prepareHomebrewPack(
      JSON.stringify({ _meta: pack._meta, spell: [authored] }),
      makeCatalog(),
    )
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    const imported = preview.data.spells.find((spell) => spell.source === source)
    expect(imported).not.toHaveProperty('damageResist')
    expect(imported).not.toHaveProperty('conditionImmune')
    expect(imported).not.toHaveProperty('fluff')
    expect(formatComponents(imported?.components)).toBe('M (a pearl, Optionally consumed)')
    expect(imported?.entries).toEqual([
      authored.entries[0],
      {
        ...authored.entries[1],
        rows: [[{ type: 'cell', roll: { min: 1, max: 2, pad: true } }, '']],
      },
    ])
    for (const entries of [
      Array.from({ length: 33 }, () => ({ type: 'image', href: {} })),
      [{ type: 'image', href: {}, additionalSpells: ['light'] }],
      [
        {
          type: 'image',
          href: {},
          data: { additionalSpells: ['light'], entries: ['Unclassified rules.'] },
        },
      ],
      [{ type: 'gallery', images: [], data: { entries: ['Unclassified rules.'] } }],
      [{ type: 'gallery', images: [{ type: 'entries', entries: ['Unrecognized rules.'] }] }],
      [
        {
          type: 'entries',
          entries: [
            {
              type: 'entries',
              entries: [
                { type: 'entries', entries: [{ type: 'entries', entries: ['Too deep.'] }] },
              ],
            },
          ],
        },
      ],
    ]) {
      const rejected = prepareHomebrewPack(
        JSON.stringify({ _meta: pack._meta, spell: [{ ...authored, entries }] }),
        makeCatalog(),
        [],
        undefined,
        true,
      )
      expect(rejected.ok && rejected.counts.spells).toBeFalsy()
    }
  })

  it('retries saved and archived option approvals through the ordinary importer when dependencies arrive', () => {
    const stored = {
      id: 'old',
      filename: 'old.json',
      sources: [{ id: source, name: 'Test', version: '1' }],
      document: JSON.stringify(pack),
      installed: false as const,
      selection: {
        spell: [],
        item: [],
        magicvariant: [],
        feat: [],
        class: [],
        subclass: [],
        race: [],
        subrace: [],
        background: [],
        optionalfeature: [],
      },
    }
    const missing = makeCatalog()
    missing.classes = []
    expect(reviewStoredHomebrewOptions(stored, missing)?.spell).toEqual([])
    const reviewed = reviewStoredHomebrewOptions(stored, makeCatalog())!
    expect(reviewed.spell).toEqual([0])
    expect(reviewed.item).toEqual([0])
    expect(reviewed.feat).toEqual([])
  })

  it('preserves Antiquity descriptors, week durations and untitled tables without granting ritual casting', () => {
    const authored = {
      ...pack.spell[0],
      subschools: ['ritual'],
      duration: [{ type: 'timed', duration: { type: 'week', amount: 1 } }],
      entries: [{ type: 'table', caption: '', colLabels: ['Result'], rows: [['A sign appears.']] }],
    }
    const preview = prepareHomebrewPack(
      JSON.stringify({ _meta: pack._meta, spell: [authored] }),
      makeCatalog(),
    )
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    const imported = preview.data.spells.find((spell) => spell.source === source)!
    expect(imported.subschools).toEqual(['ritual'])
    expect(imported.entries).toEqual(authored.entries)
    expect(formatDuration(imported.duration)).toBe('1 week')
    expect(isRitualSpell(imported)).toBe(false)
    expect(isRitualSpell({ ...imported, meta: { ritual: true } })).toBe(true)
  })

  it('preserves a cantrip’s scaling, subschool, flavor text and named list entries', () => {
    const authored = {
      ...pack.spell[0],
      level: 0,
      damageInflict: ['fire'],
      savingThrow: ['dexterity'],
      scalingLevelDice: {
        label: 'fire damage',
        scaling: { 1: '1d6', 5: '2d6', 11: '3d6', 17: '4d6' },
      },
      subschools: ['primal'],
      fluff: { entries: ['Travelers are fond of this trick.'] },
      entries: [
        {
          type: 'list',
          style: 'list-hang-notitle',
          items: [{ type: 'item', name: 'Flames', entries: ['The target takes fire damage.'] }],
        },
      ],
    }
    const raw = JSON.stringify({ _meta: pack._meta, spell: [authored] })
    const preview = prepareHomebrewPack(raw, makeCatalog())
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    expect(preview.data.spells.find((row) => row.source === source)).toMatchObject({
      scalingLevelDice: authored.scalingLevelDice,
      subschools: authored.subschools,
      fluff: authored.fluff,
      entries: authored.entries,
    })
    const leveled = JSON.stringify({ _meta: pack._meta, spell: [{ ...authored, level: 1 }] })
    expect(prepareHomebrewPack(leveled, makeCatalog())).toMatchObject({
      ok: false,
      issues: [{ kind: 'invalid', path: 'spell.0.scalingLevelDice' }],
    })
  })

  it('keeps a subclass-only spell restricted to the exact selected subclass printing', () => {
    const base = makeCatalog()
    const subclass = {
      name: 'Gallery of Mirrors',
      shortName: 'Mirrors',
      source: 'XPHB',
      className: wizard.name,
      classSource: wizard.source,
    }
    base.classes[0].subclasses = [subclass]
    base.classes[0].classFeatureRefs = [
      {
        ref: 'Wizard Subclass|Wizard|XPHB|3',
        name: 'Wizard Subclass',
        className: wizard.name,
        gainSubclassFeature: true,
      },
    ]
    const input = {
      _meta: pack._meta,
      spell: [
        {
          ...pack.spell[0],
          classes: {
            fromSubclass: [
              {
                class: { name: wizard.name, source: wizard.source },
                subclass: {
                  name: subclass.name,
                  shortName: subclass.shortName,
                  source: subclass.source,
                },
              },
            ],
          },
          duration: [{ type: 'permanent', ends: ['dispel', 'trigger'] }],
        },
      ],
    }
    const preview = prepareHomebrewPack(JSON.stringify(input), base)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    const imported = preview.data.spells.find((row) => row.source === source)!
    const character = makeCharacterFixture({ originSystem: '2024', allowedSources: [source] })
    const context = {
      catalogs: {
        classes: base.classes,
        classFeatures: base.classFeatures,
        subclassFeatures: [],
      },
    }
    const selected = {
      ...wizard,
      levels: 3,
      subclass: subclass.name,
      subclassSource: subclass.source,
    }
    expect(hasCurrentClassSpellListRoute(character, selected, imported, context)).toBe(true)
    expect(
      hasCurrentClassSpellListRoute(character, selected, imported, context, {
        acquisitionLevel: 1,
      }),
    ).toBe(false)
    expect(hasCurrentClassSpellListRoute(character, wizard, imported, context)).toBe(false)
    expect(formatDuration(imported.duration)).toBe('Until dispelled or triggered')

    input.spell[0].classes.fromSubclass[0].subclass.source = 'PHB'
    expect(prepareHomebrewPack(JSON.stringify(input), base)).toMatchObject({
      ok: false,
      issues: [{ kind: 'missing', path: 'spell.0.classes.fromSubclass.0' }],
    })
  })

  it('keeps a magic item with a short source ID and structured rules text', () => {
    const input = {
      _meta: {
        ...pack._meta,
        status: 'ready',
        sources: [{ ...pack._meta.sources[0], json: 'OaW', color: 'abc', targetSchema: '1.0.0' }],
      },
      item: [
        {
          name: 'Dewdrop Box',
          source: 'OaW',
          wondrous: true,
          rarity: 'uncommon',
          entries: [{ type: 'list', items: ['Its contents stay dry.'] }],
        },
      ],
    }
    const preview = prepareHomebrewPack(JSON.stringify(input), makeCatalog())
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    const item = preview.data.items[0]
    expect(equipmentFromItem(item, 'box')).toMatchObject({
      source: 'OaW',
      rarity: 'uncommon',
      wondrous: true,
    })
    expect(item.entries).toEqual(input.item[0].entries)
  })

  it('resolves and retains exact ammunition and potion types in owned equipment', () => {
    const base = makeCatalog()
    base.itemTypes.push(
      { abbreviation: 'A', source: 'PHB', name: 'Ammunition' },
      { abbreviation: 'P', source: 'XPHB', name: 'Potion' },
    )
    const input = {
      _meta: pack._meta,
      item: [
        { name: 'Archery Practice Arrow', source, type: 'A|PHB', rarity: 'none' },
        { name: 'Green Tea Tonic', source, type: 'P|XPHB', rarity: 'common' },
      ],
    }
    const preview = prepareHomebrewPack(JSON.stringify(input), base)
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    const [arrow, potion] = preview.data.items
    expect(arrow.primaryItemTypeText?.source).toBe('PHB')
    expect(potion.primaryItemTypeText?.source).toBe('XPHB')
    expect(equipmentFromItem(arrow, 'arrow').type).toBe('A|PHB')
    expect(equipmentFromItem(potion, 'potion').type).toBe('P|XPHB')
  })
})

it('flat Homebrew defenses and fixed bonuses reach source-owned, attunement-gated character effects', () => {
  const base = makeCatalog()
  const text = JSON.stringify({
    _meta: pack._meta,
    feat: [
      {
        name: 'Frost Ward',
        source,
        entries: ['A ward.'],
        resist: ['cold'],
        immune: ['poison'],
        conditionImmune: ['frightened'],
      },
    ],
    item: [
      {
        name: 'Scholar Focus',
        source,
        wondrous: true,
        rarity: 'rare',
        reqAttune: 'by a spellcaster',
        bonusSpellAttack: '+2',
        bonusSpellSaveDc: 1,
        bonusSavingThrow: '+1',
        bonusAbilityCheck: -1,
        resist: ['fire'],
        immune: ['acid'],
        conditionImmune: ['charmed'],
      },
    ],
    spell: [{ ...pack.spell[0], subschools: ['Antiquity', 'ritual'] }],
  })
  const preview = prepareHomebrewPack(text, base, [], undefined, true)
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  expect(preview.partial?.skipped ?? 0).toBe(0)
  expect(preview.data.spells.find((row) => row.source === source)?.subschools).toEqual([
    'Antiquity',
    'ritual',
  ])
  const feat = preview.data.feats.find((row) => row.source === source)!
  expect(deriveStructuredFeatEffects([feat]).map(({ target }) => target)).toEqual([
    { kind: 'damage-resistance', damageType: 'cold' },
    { kind: 'damage-immunity', damageType: 'poison' },
    { kind: 'condition-immunity', condition: 'frightened' },
  ])
  const item = preview.data.items.find((row) => row.source === source)!
  expect(item.reqAttune).toBe('by a spellcaster')
  const equipment = { ...equipmentFromItem(item, 'focus'), equipped: true, attuned: true }
  const lookup = buildItemLookup([item])
  const effects = deriveStructuredItemEffects([equipment], lookup, undefined, [source])
  for (const kind of [
    'spell-attack',
    'spell-save-dc',
    'saving-throw-modifier',
    'ability-check-modifier',
    'damage-resistance',
    'damage-immunity',
    'condition-immunity',
  ])
    expect(effects.some(({ target }) => target.kind === kind)).toBe(true)
  expect(
    effects.every(({ requirements }) =>
      requirements?.some(
        (rule) => rule.kind === 'equipment' && rule.state === 'equipped-and-attuned',
      ),
    ),
  ).toBe(true)
  expect(deriveStructuredItemEffects([equipment], lookup, undefined, [])).toEqual([])
  const unsupported = prepareHomebrewPack(
    text.replace('"resist":["fire"]', '"resist":[{"resist":["fire"],"note":"while outdoors"}]'),
    base,
    [],
    undefined,
    true,
  )
  expect(unsupported.ok && unsupported.partial?.selection.item).toEqual([])
  const formula = prepareHomebrewPack(
    text.replace('"bonusSpellAttack":"+2"', '"bonusSpellAttack":"+PB"'),
    base,
    [],
    undefined,
    true,
  )
  expect(formula.ok && formula.partial?.selection.item).toEqual([])
})

it('intermediate Homebrew reviews validate dependencies without building or exposing runtime indexes', () => {
  const build = vi.spyOn(lookupBuilders, 'buildGameDataLookups')
  try {
    const base = makeCatalog()
    const raw = JSON.stringify(pack)
    const reviewed = reviewHomebrewPack(raw, base, [], undefined, true)
    expect(reviewed).toMatchObject({ ok: true, counts: { spells: 1, items: 1 } })
    expect(reviewed).not.toHaveProperty('data')
    const stored = {
      id: 'review',
      filename: 'review.json',
      document: raw,
      sources: [{ id: source, name: 'Workshop', version: '1.0.0' }],
    }
    expect(reviewInstalledHomebrew(base, [stored])).toMatchObject({
      blocked: {},
      applied: new Set(['review']),
    })
    expect(build).not.toHaveBeenCalled()
    const full = prepareHomebrewPack(raw, base, [], undefined, true)
    if (!full.ok) throw new Error('Expected public projection')
    expect(full.data.lookups?.spellsByKey).toHaveProperty(`${pack.spell[0].name}|${source}`)
    expect(build).toHaveBeenCalledTimes(1)
    const missing = { ...base, classes: [] }
    const rejected = reviewHomebrewPack(raw, missing, [], undefined, true)
    expect(rejected).toMatchObject({
      ok: true,
      counts: { spells: 0, items: 1 },
      partial: { selection: { spell: [] } },
    })
    expect(build).toHaveBeenCalledTimes(1)
  } finally {
    build.mockRestore()
  }
})

it('preserves native descriptive associations and classless spells without inferring class rights', () => {
  const row = {
    ...pack.spell[0],
    classes: { fromClassList: [], fromClassListVariant: [], fromSubclass: [] },
    feats: [{ name: 'External feat', source: 'MissingReference' }],
    backgrounds: [{ name: 'External background', source: 'MissingReference' }],
    races: [{ name: 'Mark', source: 'MissingReference', baseName: 'Human', baseSource: 'PHB' }],
    optionalfeatures: [{ name: 'Invocation', source: 'PHB', featureType: ['EI'] }],
  }
  const preview = prepareHomebrewPack(
    JSON.stringify({ _meta: pack._meta, spell: [row] }),
    makeCatalog(),
    [],
  )
  expect(preview).toMatchObject({ ok: true, counts: { spells: 1 } })
  if (!preview.ok) throw Error(JSON.stringify(preview.issues))
  const spell = preview.data.spells.find((spell) => spell.source === source)!
  expect(spell).toMatchObject({
    feats: row.feats,
    backgrounds: row.backgrounds,
    races: row.races,
    optionalfeatures: row.optionalfeatures,
    classSpellRoutes: [],
  })
  expect(hasCurrentClassSpellListRoute(makeCharacterFixture(), wizard, spell, {})).toBe(false)
  expect(parseSpells({ spell: [{ ...row, installedHomebrew: true }] })[0]).not.toHaveProperty(
    'installedHomebrew',
  )
})

it('keeps variant alternatives distinct while rejecting duplicate predicates and missing exact dependencies', () => {
  const base = makeCatalog()
  base.sources.push({ abbreviation: 'VariantRules', name: 'Variant Rules', group: 'supplement' })
  const alternatives = [
    { name: 'Wizard', source: 'XPHB' },
    { name: 'Wizard', source: 'XPHB', definedInSource: 'VariantRules' },
  ]
  const input = {
    _meta: pack._meta,
    spell: [{ ...pack.spell[0], classes: { fromClassListVariant: alternatives } }],
  }
  const preview = prepareHomebrewPack(JSON.stringify(input), base, [])
  expect(preview).toMatchObject({ ok: true, counts: { spells: 1 } })
  if (!preview.ok) throw Error(JSON.stringify(preview.issues))
  expect(preview.data.spells.find((row) => row.source === source)?.classSpellRoutes).toEqual([
    [
      'classSpellRoute',
      'cinder signal',
      source.toLowerCase(),
      'wizard',
      'xphb',
      'classVariant',
      'variantrules',
    ],
    [
      'classSpellRoute',
      'cinder signal',
      source.toLowerCase(),
      'wizard',
      'xphb',
      'classVariant',
      null,
    ],
  ])
  input.spell[0].classes.fromClassListVariant.push(alternatives[0])
  expect(prepareHomebrewPack(JSON.stringify(input), base, [])).toMatchObject({
    ok: false,
    issues: [expect.objectContaining({ kind: 'conflict' })],
  })
  input.spell[0].classes.fromClassListVariant = [{ name: 'Wizard', source: 'PHB' }]
  expect(prepareHomebrewPack(JSON.stringify(input), base, [])).toMatchObject({
    ok: false,
    issues: [expect.objectContaining({ kind: 'missing' })],
  })
  input.spell[0].classes.fromClassListVariant = [
    { name: 'Wizard', source: 'XPHB', definedInSource: 'Unavailable' },
  ]
  expect(prepareHomebrewPack(JSON.stringify(input), base, [])).toMatchObject({
    ok: false,
    issues: [expect.objectContaining({ kind: 'missing' })],
  })
})

it('admits fixed creature stat blocks intact and leaves unsupported mechanics as references', () => {
  const creature = {
    ...homebrewCreatureFixture,
    type: 'custom beast',
    ac: [0],
    hp: { average: 0, formula: '1d4 + 2' },
    speed: { walk: 0 },
    str: 99,
  }
  const metadata = {
    foundryAdvice: { vendor: true },
    tokenHref: 'unused.webp',
    traitTags: ['Unknown upstream tag'],
    savingThrowForced: { ignored: true },
  }
  const document = { _meta: pack._meta, monster: [{ ...creature, ...metadata }] }
  const admitted = prepareHomebrewPack(JSON.stringify(document), makeCatalog(), [], undefined, true)
  expect(admitted.ok).toBe(true)
  if (!admitted.ok) throw new Error(JSON.stringify(admitted.issues))
  expect(admitted.counts.creatures).toBe(1)
  expect(admitted.data.creatures).toContainEqual({ ...creature, edition: 'one' })
  expect(admitted.partial?.selection.monster).toEqual([0])
  // These declarations carry semantics absent from the first fixed-stat projection.
  const unsupported = [
    { speed: { fly: 40, canHover: true } },
    { ac: [{ ac: 15, condition: 'while armored' }] },
    {
      spellcasting: [
        { name: 'Spellcasting', headerEntries: ['Uses magic.'], will: ['light|xphb'] },
      ],
    },
    { str: { special: 'owner Strength' } },
    { alignment: ['NX'] },
    { type: { type: 'beast', tags: ['bull'] } },
    { action: [{ ...creature.action[0], type: 'options' }] },
    { hp: { average: 1, formula: '1d4', isTemporary: true } },
  ]
  for (const patch of unsupported) {
    const result = prepareHomebrewPack(
      JSON.stringify({ ...document, monster: [{ ...creature, ...patch }] }),
      makeCatalog(),
      [],
      undefined,
      true,
    )
    expect(result.ok, JSON.stringify(patch)).toBe(true)
    if (!result.ok) throw new Error(JSON.stringify(result.issues))
    expect(result.counts.creatures ?? 0, JSON.stringify(patch)).toBe(0)
    expect(result.data.homebrewReferences).toHaveLength(1)
  }
  const copy = prepareHomebrewPack(
    JSON.stringify({
      ...document,
      monster: [{ ...creature, _copy: { name: creature.name, source } }],
    }),
    makeCatalog(),
    [],
    undefined,
    true,
  )
  expect(copy.ok).toBe(false)
})

it('admits ordinary psionic talents with scoped label metadata and retains foreign power systems as references', () => {
  const labels = { GD: { full: 'Greater Discipline', short: 'G. Discipline', hasOrder: true } }
  const document = {
    _meta: { ...pack._meta, psionicTypes: labels },
    psionic: [
      { ...homebrewPsionicFixture, foundryEffects: [{ ignored: true }], soundClip: 'unused.ogg' },
    ],
    feat: [{ name: 'Other Focus', source, entries: ['Practice focus.'] }],
  }
  const result = prepareHomebrewPack(JSON.stringify(document), makeCatalog(), [], undefined, true)
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  expect(result.counts.psionics).toBe(1)
  expect(result.counts.feats ?? 0).toBe(0) // The new metadata policy is scoped to psionics.
  expect(result.partial?.selection.psionic).toEqual([0])
  expect(result.data.psionics).toContainEqual(homebrewPsionicFixture)
  expect(result.data.homebrewReferences?.map(({ name }) => name)).toEqual(['Other Focus'])
  for (const row of [
    { ...homebrewPsionicFixture, order: 'Raw' },
    { ...homebrewPsionicFixture, type: 'MM' },
    {
      ...homebrewPsionicFixture,
      type: 'D',
      order: 'Awakened',
      focus: 'Choose another discipline.',
    },
  ]) {
    const unsupported = prepareHomebrewPack(
      JSON.stringify({ ...document, psionic: [row], feat: undefined }),
      makeCatalog(),
      [],
      undefined,
      true,
    )
    expect(unsupported.ok).toBe(true)
    if (!unsupported.ok) throw new Error(JSON.stringify(unsupported.issues))
    expect(unsupported.counts.psionics ?? 0).toBe(0)
    expect(unsupported.partial?.references).toHaveLength(1)
  }
  for (const psionicTypes of [
    { T: { full: 'Foreign power', short: 'Power' } },
    { GD: { full: 'Greater Discipline', short: 'G. Discipline', hasOrder: 'yes' } },
  ]) {
    const redefined = prepareHomebrewPack(
      JSON.stringify({ _meta: { ...pack._meta, psionicTypes }, psionic: [homebrewPsionicFixture] }),
      makeCatalog(),
      [],
      undefined,
      true,
    )
    expect(redefined.ok).toBe(true)
    if (!redefined.ok) throw new Error(JSON.stringify(redefined.issues))
    expect(redefined.counts.psionics ?? 0).toBe(0)
    expect(redefined.partial?.references).toHaveLength(1)
  }
})

it('uses structured class tool choices and grouped prerequisites with current owner authority', () => {
  const base = makeCatalog()
  const tools = [
    { name: 'Drum', source: 'XPHB', type: 'INS|XPHB', rarity: 'none' },
    { name: 'Flute', source: 'XPHB', type: 'INS|XPHB', rarity: 'none' },
    { name: 'Dice Set', source: 'XPHB', type: 'GS|XPHB', rarity: 'none' },
    { name: "Smith's Tools", source: 'XPHB', type: 'AT|XPHB', rarity: 'none' },
    { name: "Thieves' Tools", source: 'XPHB', type: 'T|XPHB', rarity: 'none' },
  ]
  base.itemsBase = prepareToolProficiencySources(tools, tools)
  const owner = { name: 'Workshop Guide', source }
  const row = {
    ...owner,
    hd: { number: 1, faces: 8 },
    proficiency: ['int', 'wis'],
    startingProficiencies: {
      tools: ['Native description is preserved.'],
      toolProficiencies: [
        {
          "smith's tools": true,
          anyMusicalInstrument: 1,
          choose: { from: ['Drum', 'Dice Set'], count: 1 },
        },
      ],
    },
    multiclassing: {
      requirements: {
        con: 13,
        or: [
          { str: 13, wis: 13 },
          { dex: 13, wis: 13 },
        ],
      },
      proficienciesGained: { toolProficiencies: [{ anyGamingSet: 1 }] },
    },
    classFeatures: [`Training|${owner.name}|${source}|1|${source}`],
  }
  const input = {
    _meta: pack._meta,
    class: [row],
    classFeature: [
      {
        name: 'Training',
        className: owner.name,
        classSource: source,
        source,
        level: 1,
        entries: ['Workshop training.'],
      },
    ],
  }
  const flatInput = {
    ...input,
    class: [
      {
        ...row,
        startingProficiencies: {
          tools: ['None', "Smith's Tools", 'two musical instruments of your choice'],
        },
      },
    ],
  }
  const flatPrepared = prepareHomebrewPack(JSON.stringify(flatInput), base, [], undefined, true)
  expect(flatPrepared).toMatchObject({ ok: true, counts: { classes: 1 } })
  if (!flatPrepared.ok) throw new Error('Expected flat class tool choices')
  const flatClass = flatPrepared.data.classes.find(({ name }) => name === owner.name)!
  const flatSeed = makeCharacterFixture({ originSystem: '2024', allowedSources: ['XPHB', source] })
  const flatActor = applyCharacterCommandResult(
    flatSeed,
    applyClassSelectionCommand(
      flatSeed,
      flatSeed.provenance,
      flatClass,
      undefined,
      buildItemLookup(base.itemsBase),
    ),
  )
  expect(flatActor.proficiencies.tools).toEqual(["Smith's Tools"])
  expect(flatActor.provenance.choices.filter(({ domain }) => domain === 'tools')).toMatchObject([
    { chooseCount: 2, optionPool: ['musical instrument'] },
  ])
  const unionInput = {
    ...flatInput,
    class: [
      {
        ...row,
        startingProficiencies: {
          tools: [
            "Smith's Tools",
            "your choice of one artisan's tools, gaming set, or thieves' tools",
          ],
        },
      },
    ],
  }
  const unionPrepared = prepareHomebrewPack(JSON.stringify(unionInput), base, [], undefined, true)
  if (!unionPrepared.ok) throw new Error(JSON.stringify(unionPrepared.issues))
  expect(unionPrepared.counts.classes).toBe(1)
  const normalUnion = parseClassDocument(unionInput).classes[0] as Class5e
  for (const current of [
    normalUnion,
    unionPrepared.data.classes.find(({ name }) => name === owner.name)!,
  ]) {
    const character = applyCharacterCommandResult(
      flatSeed,
      applyClassSelectionCommand(
        flatSeed,
        flatSeed.provenance,
        current,
        undefined,
        buildItemLookup(base.itemsBase),
      ),
    )
    const choice = character.provenance.choices.find(({ domain }) => domain === 'tools')!
    expect(choice).toMatchObject({
      chooseCount: 1,
      optionPool: ["artisan's tools", 'gaming set', "thieves' tools"],
    })
    const chosen = applyCharacterCommandResult(
      character,
      resolveConcreteToolChoiceCommand(
        character,
        choice,
        "Thieves' Tools",
        true,
        buildToolSubtypeOptionsByKind({ itemsBase: base.itemsBase }),
        {
          classes: [current],
          classFeatures: [],
          subclassFeatures: [],
          sourceCatalog: unionPrepared.data.sources,
        },
      ),
    )
    const reopened = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(chosen)))
    expect(reopened.proficiencies.tools).toContain("Thieves' Tools")
    expect(reopened.proficiencies.tools).toContain("Smith's Tools")
    expect(
      applyCharacterCommandResult(
        reopened,
        resolveConcreteToolChoiceCommand(reopened, choice, "Thieves' Tools", false),
      ).proficiencies.tools,
    ).not.toContain("Thieves' Tools")
  }
  const missingArm = prepareHomebrewPack(
    JSON.stringify({
      ...unionInput,
      class: [
        {
          ...unionInput.class[0],
          startingProficiencies: { tools: ["one artisan's tools or Missing Tool"] },
        },
      ],
    }),
    base,
    [],
    undefined,
    true,
  )
  expect(missingArm.ok && missingArm.counts.classes).toBeFalsy()
  for (const text of [
    'all musical instruments',
    'one musical instrument|gain expertise',
    'none|or two musical instruments',
    'one {@item musical instrument|PHB|label|gain expertise} of your choice',
    'two musical instruments or gaming sets of your choice',
    "one artisan's tool, in which you gain expertise.",
  ]) {
    const rejected = prepareHomebrewPack(
      JSON.stringify({
        ...flatInput,
        class: [{ ...flatInput.class[0], startingProficiencies: { tools: [text] } }],
      }),
      base,
      [],
      undefined,
      true,
    )
    expect(rejected.ok && rejected.counts.classes).toBeFalsy()
  }
  const unavailableTools = prepareHomebrewPack(
    JSON.stringify(flatInput),
    { ...base, itemsBase: base.itemsBase.filter(({ name }) => name !== 'Flute') },
    [],
    undefined,
    true,
  )
  expect(unavailableTools.ok && unavailableTools.counts.classes).toBeFalsy()
  const prepared = prepareHomebrewPack(JSON.stringify(input), base, [], undefined, true)
  expect(prepared).toMatchObject({ ok: true, counts: { classes: 1 } })
  if (!prepared.ok) throw new Error('Expected class')
  const data = projectInstalledHomebrew(base, [
    {
      id: 'workshop',
      filename: 'workshop.json',
      document: JSON.stringify(input),
      sources: [{ id: source, name: 'Workshop', version: '1.0.0' }],
      selection: prepared.partial?.selection,
    },
  ]).data
  const cls = data.classes.find(({ name }) => name === owner.name)!
  expect(cls.startingProficiencies?.tools).toEqual(row.startingProficiencies.tools)
  const seed = makeCharacterFixture({
    originSystem: '2024',
    initialClass: wizard,
    classProgression: [wizard],
    allowedSources: ['XPHB', source],
  })
  let actor = applyCharacterCommandResult(
    seed,
    applyClassSelectionCommand(
      seed,
      seed.provenance,
      cls,
      undefined,
      buildItemLookup(base.itemsBase),
    ),
  )
  const pools = buildToolSubtypeOptionsByKind({ itemsBase: base.itemsBase })
  expect(pools['musical instrument']).toContain('Flute')
  expect(actor.initialClass).toEqual(owner)
  expect(actor.classProgression).toContainEqual({ ...owner, levels: 1 })
  const catalogs = {
    classes: [cls],
    classFeatures: [],
    subclassFeatures: [],
    sourceCatalog: data.sources,
  }
  const slots = actor.provenance.choices.filter(({ domain }) => domain === 'tools')
  expect(isCurrentClassProficiencyChoice(actor, slots[0], catalogs)).toBe(true)
  expect(slots.map(({ chooseCount, optionPool }) => ({ chooseCount, optionPool }))).toEqual([
    { chooseCount: 1, optionPool: ['musical instrument'] },
    { chooseCount: 1, optionPool: ['Drum', 'Dice Set'] },
  ])
  expect(actor.proficiencies.tools).toEqual(["smith's tools"])
  const expectDirectToolAddsRejected = (character: typeof actor, choices: typeof slots) => {
    for (const choice of choices) {
      for (const name of [
        'Missing Tool',
        choice.optionPool.includes('gaming set') ? 'Dice Set' : 'Drum',
      ]) {
        expect(
          resolveProficiencyChoiceCommand(
            character,
            character.provenance,
            'tools',
            name,
            true,
            choice.id,
            catalogs,
          ),
        ).toEqual({ characterPatch: {}, provenanceUpdate: character.provenance })
      }
    }
  }
  expectDirectToolAddsRejected(actor, slots)
  expect(
    resolveProficiencyChoiceCommand(
      actor,
      actor.provenance,
      'tools',
      'Drum',
      true,
      undefined,
      catalogs,
    ),
  ).toEqual({ characterPatch: {}, provenanceUpdate: actor.provenance })
  for (const classes of [
    [],
    [{ ...cls, source: 'Other' }],
    [{ ...cls, startingProficiencies: { toolProficiencies: [{ anyGamingSet: 1 }] } }],
    [cls, cls],
    [{ ...cls, name: 'Other' }],
  ]) {
    expect(
      resolveConcreteToolChoiceCommand(actor, slots[0], 'Flute', true, pools, {
        ...catalogs,
        classes,
      }).provenanceUpdate,
    ).toBe(actor.provenance)
  }
  expect(
    resolveConcreteToolChoiceCommand(
      { ...actor, allowedSources: ['XPHB'] },
      slots[0],
      'Flute',
      true,
      pools,
      catalogs,
    ).provenanceUpdate,
  ).toBe(actor.provenance)
  actor = applyCharacterCommandResult(
    actor,
    resolveConcreteToolChoiceCommand(actor, slots[0], 'Flute', true, pools, catalogs),
  )
  expect(resolveConcreteToolChoiceCommand(actor, slots[1], 'Flute', true, pools, catalogs)).toEqual(
    { characterPatch: {}, provenanceUpdate: actor.provenance },
  )
  actor = applyCharacterCommandResult(
    actor,
    resolveConcreteToolChoiceCommand(actor, slots[1], 'Dice Set', true, pools, catalogs),
  )
  actor = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(actor)))
  expect(actor.proficiencies.tools).toEqual(expect.arrayContaining(['Flute', 'Dice Set']))
  const manual = {
    sourceType: 'manual' as const,
    sourceName: 'User Choice',
    grantType: 'fixed' as const,
    label: 'User Choice',
  }
  actor = { ...actor, provenance: addGrant(actor.provenance, 'tools', 'Flute', manual) }
  actor = applyCharacterCommandResult(
    actor,
    resolveConcreteToolChoiceCommand(actor, slots[0], 'Flute', false),
  )
  expect(actor.proficiencies.tools).toContain('Flute')
  expect(actor.provenance.choices.find(({ id }) => id === slots[0].id)?.selected).toEqual([])
  const multi = applyCharacterCommandResult(
    seed,
    addMulticlass(seed, seed.provenance, cls.name, cls),
  )
  const multiSlot = multi.provenance.choices.find(({ domain }) => domain === 'tools')!
  expect(multiSlot.optionPool).toEqual(['gaming set'])
  expectDirectToolAddsRejected(multi, [multiSlot])
  const picked = applyCharacterCommandResult(
    multi,
    resolveConcreteToolChoiceCommand(multi, multiSlot, 'Dice Set', true, pools, catalogs),
  )
  expect(picked.proficiencies.tools).toEqual(['Dice Set'])
  expect(
    applyCharacterCommandResult(
      picked,
      removeMulticlass(picked, picked.provenance, cls.name, cls.source),
    ).proficiencies.tools,
  ).toEqual(seed.proficiencies.tools)
  const scores = { ...seed.abilityScores, constitution: 13, strength: 13, wisdom: 13 }
  expect(checkMulticlassRequirements(cls, scores)).toEqual({
    meetsRequirements: true,
    requirementText:
      'Constitution 13 and ((Strength 13 and Wisdom 13) or (Dexterity 13 and Wisdom 13))',
  })
  expect(checkMulticlassRequirements(cls, { ...scores, wisdom: 12 }).meetsRequirements).toBe(false)
  expect(
    checkMulticlassRequirements(cls, { ...scores, strength: 10, dexterity: 13 }).meetsRequirements,
  ).toBe(true)
  for (const blocks of [
    [{ anyMusicalInstrument: 3 }],
    [{ anyMusicalInstrument: 2, choose: { from: ['Drum', 'Flute'], count: 1 } }],
    [{ choose: { from: ['Missing Tool'], count: 1 } }],
    [{ choose: { from: ['musical instrument', 'gaming set'], count: 2 } }],
    [{ anyGamingSet: 2 }, { anyMusicalInstrument: 1 }],
  ]) {
    const invalid = { ...row, startingProficiencies: { toolProficiencies: blocks } }
    const rejected = prepareHomebrewPack(
      JSON.stringify({ ...input, class: [invalid] }),
      base,
      [],
      undefined,
      true,
    )
    expect(rejected.ok && rejected.counts.classes).toBeFalsy()
  }
})

it('imports native class training and fixed package alternatives through initial and multiclass ownership', () => {
  const base = makeCatalog()
  base.itemsBase = [
    {
      name: 'Longbow',
      source: 'XPHB',
      type: 'R|XPHB',
      weapon: true,
      weaponCategory: 'martial',
      startingEquipmentCategory: 'Basic',
    },
    {
      name: 'Longbow',
      source: 'PHB',
      type: 'R|PHB',
      weapon: true,
      weaponCategory: 'martial',
      startingEquipmentCategory: 'Basic',
    },
    {
      name: 'Dagger',
      source: 'XPHB',
      type: 'M|XPHB',
      weapon: true,
      weaponCategory: 'simple',
      startingEquipmentCategory: 'Basic',
    },
  ]
  const groupItems: Item5e[] = [
    { name: 'Arcane Focus', source: 'XPHB', type: 'SCF', items: ['Crystal|XPHB', 'Wand|XPHB'] },
    { name: 'Crystal', source: 'XPHB', type: 'SCF', rarity: 'none' },
    { name: 'Wand', source: 'XPHB', type: 'SCF', rarity: 'none' },
  ]
  base.items.push(...groupItems)
  base.itemTypes.push({ abbreviation: 'M', source: 'XPHB', name: 'Melee Weapon' })
  const owner = {
    name: 'Harbor Guard',
    source,
    hd: { number: 1, faces: 10 },
    proficiency: ['str', 'con'],
    primaryAbility: [{ str: true, con: true }],
    subclassTitle: 'Harbor specialty',
    startingProficiencies: {
      armor: ['Light armor', 'Medium armor', '{@item Shield|XPHB|Shields}'],
      armorProficiencies: [{ light: true, medium: true, shield: true }],
      weapons: ['Simple Weapons', 'Longbow|XPHB', 'Dagger', 'martial melee weapons'],
      tools: ["{@item Smith's Tools|XPHB}"],
      toolProficiencies: [{ "smith's tools": true }],
      skills: [
        { arcana: true, choose: { from: ['athletics', 'perception', 'survival'], count: 2 } },
      ],
    },
    multiclassing: {
      requirements: { str: 13 },
      proficienciesGained: {
        armor: ['light'],
        armorProficiencies: [{ light: true }],
        weapons: ['{@item Longbow|XPHB}'],
        weaponProficiencies: [{ 'Longbow|XPHB': true }],
        skills: [{ medicine: true, any: 1 }],
      },
    },
    startingEquipment: {
      additionalFromBackground: true,
      entries: ['Choose a wrap and two gold pieces, or fifty gold pieces.'],
      default: [
        `(a) {@item Canvas Wrap|${source}} and two gold pieces or (b) fifty gold pieces or (c) two {@filter martial weapons|items|source=XPHB|category=basic|type=martial weapon} or (d) {@item Arcane Focus|XPHB}`,
      ],
      defaultData: [
        {
          A: [`Canvas Wrap|${source}`, { value: 200 }],
          B: [{ value: 5000 }],
          C: [{ equipmentType: 'weaponMartial', quantity: 2 }],
          D: ['Arcane Focus|XPHB'],
        },
      ],
    },
    classTableGroups: [
      { colLabels: ['Guard rank'], rows: Array.from({ length: 20 }, () => ['Novice']) },
    ],
    classFeatures: [
      { classFeature: `Watch|Harbor Guard|${source}|1`, gainSubclassFeature: false },
      { classFeature: `Specialty|Harbor Guard|${source}|2`, gainSubclassFeature: true },
    ],
  }
  const features = ['Watch', 'Specialty'].map((name, index) => ({
    name,
    source,
    className: owner.name,
    classSource: source,
    level: index + 1,
    page: index === 0 ? 0 : 'Appendix',
    entries: [
      { type: 'entries', name: 'Harbor rules', entries: ['You watch over the harbor.'] },
      ...(index === 0
        ? [
            {
              type: 'options',
              count: 1,
              entries: [
                { type: 'refOptionalfeature', optionalfeature: 'Archery' },
                { type: 'refOptionalfeature', optionalfeature: `Harbor Practice|${source}` },
              ],
            },
          ]
        : []),
    ],
  }))
  const input = {
    ...pack,
    class: [owner],
    classFeature: features,
    optionalfeature: [
      {
        name: 'Harbor Practice',
        source,
        featureType: ['FS:F'],
        prerequisite: [{ ability: [{ str: 10 }] }],
        entries: ['You practice the harbor forms.'],
      },
    ],
    subclass: [
      {
        name: 'Lookout',
        shortName: 'Lookout',
        source,
        className: owner.name,
        classSource: source,
        subclassFeatures: [`Lookout|Harbor Guard|${source}|Lookout|${source}|2`],
      },
    ],
    subclassFeature: [
      {
        name: 'Lookout',
        source,
        className: owner.name,
        classSource: source,
        subclassShortName: 'Lookout',
        subclassSource: source,
        level: 2,
        entries: ['You keep watch from the harbor tower.'],
      },
    ],
  }
  const missingAdvancement = prepareHomebrewPack(
    JSON.stringify({
      ...input,
      class: [
        {
          ...owner,
          featProgression: [{ name: 'Epic Boon', category: ['EB'], progression: { '19': 1 } }],
        },
      ],
    }),
    base,
    [],
    undefined,
    true,
  )
  expect(missingAdvancement.ok && missingAdvancement.counts.classes).toBeFalsy()
  const manualEquipment = {
    additionalFromBackground: true,
    default: ['Choose equipment from the harbor store.'],
    entries: ['You may bring a family heirloom.'],
    goldAlternative: '{@dice 4d4} gold pieces',
  }
  const manualInput = { ...input, class: [{ ...owner, startingEquipment: manualEquipment }] }
  const manualPreview = prepareHomebrewPack(JSON.stringify(manualInput), base, [], undefined, true)
  expect(manualPreview).toMatchObject({ ok: true, counts: { classes: 1 } })
  if (!manualPreview.ok) throw new Error('Expected manual equipment class')
  expect(
    manualPreview.data.classes.find(({ name }) => name === owner.name)?.startingEquipment,
  ).toEqual(manualEquipment)
  expect(asObject(parseClassDocument(manualInput).classes[0]).startingEquipment).toEqual(
    manualEquipment,
  )
  for (const defaultData of [null, 'invalid', [{}]]) {
    const rejected = prepareHomebrewPack(
      JSON.stringify({
        ...manualInput,
        class: [{ ...owner, startingEquipment: { ...manualEquipment, defaultData } }],
      }),
      base,
      [],
      undefined,
      true,
    )
    expect(rejected.ok && rejected.counts.classes).toBeFalsy()
  }
  for (const defaultData of [[], [{ A: [] }], [{ A: [], B: [] }]])
    expect(
      prepareHomebrewPack(
        JSON.stringify({
          ...manualInput,
          class: [{ ...owner, startingEquipment: { defaultData } }],
        }),
        base,
        [],
        undefined,
        true,
      ),
    ).toMatchObject({ ok: true, counts: { classes: 1 } })
  expect(homebrewBackgroundFields.startingEquipment.safeParse([{ A: [] }]).success).toBe(false)
  const preview = prepareHomebrewPack(JSON.stringify(input), base, [], undefined, true)
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  expect(preview.counts, JSON.stringify(preview.partial)).toMatchObject({
    classes: 1,
    subclasses: 1,
  })
  const cls = preview.data.classes.find(({ name }) => name === owner.name)!
  expect(cls.classFeatureRefs?.map(({ gainSubclassFeature }) => gainSubclassFeature)).toEqual([
    false,
    true,
  ])
  expect(cls.classFeatureRefs?.[0].feature?.entries).toEqual(features[0].entries)
  expect(cls.classFeatureRefs?.[0].feature?.page).toBe(0)
  expect(cls.subclasses?.[0].subclassFeatureRefs?.[0].level).toBe(2)
  expect(cls.normalizedRules?.resources).toEqual([])
  const items = buildItemLookup([...preview.data.items, ...preview.data.itemsBase])
  const actor = makeCharacterFixture({
    originSystem: '2024',
    equipment: [],
    currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
    allowedSources: ['XPHB', source],
  })
  const manualClass = manualPreview.data.classes.find(({ name }) => name === owner.name)!
  const manualActor = characterPersistenceSchema.parse(
    JSON.parse(
      JSON.stringify(
        applyCharacterCommandResult(
          actor,
          applyClassSelectionCommand(actor, actor.provenance, manualClass, undefined, items),
        ),
      ),
    ),
  )
  expect(manualActor.equipment).toEqual(actor.equipment)
  expect(manualActor.currency).toEqual(actor.currency)
  let primary = applyCharacterCommandResult(
    actor,
    applyClassSelectionCommand(actor, actor.provenance, cls, undefined, items),
  )
  expect(primary.proficiencies.tools).toContain("Smith's Tools")
  expect(primary.proficiencies.skills).toContain('arcana')
  expect(primary.provenance.proficiencies.skills.arcana).toMatchObject([
    { sourceType: 'class', sourceName: owner.name, sourceRef: source, grantType: 'fixed' },
  ])
  const normalClass = parseClassDocument(input).classes.find(
    (row) => asObject(row).name === owner.name,
  ) as Class5e
  const normalActor = applyCharacterCommandResult(
    actor,
    applyClassSelectionCommand(actor, actor.provenance, normalClass, undefined, items),
  )
  expect(normalActor.proficiencies.skills).toEqual(primary.proficiencies.skills)
  expect(normalClass.classFeatureRefs?.[0].feature?.page).toBe(0)
  expect(normalClass.startingProficiencies?.skills).toEqual(owner.startingProficiencies.skills)
  for (const currentClass of [cls, normalClass]) {
    const data = {
      ...preview.data,
      classes: [currentClass],
      sources:
        currentClass === normalClass
          ? preview.data.sources.map((book) => ({
              ...book,
              homebrewInternal: undefined,
              group: 'supplement' as const,
            }))
          : preview.data.sources,
    }
    const catalogs = buildClassChoiceFeatureCatalogs(data)
    const prerequisites = (actor = primary) => ({
      effectiveAbilityScores: deriveEffectiveAbilityScores(actor).total,
    })
    const authority = (current = catalogs, actor = primary) => ({
      classes: [currentClass],
      catalogs: current,
      prerequisites: prerequisites(actor),
    })
    const routes = (actor = primary, current = catalogs) =>
      getEffectiveClassChoiceFeatureRoutes(actor, current, prerequisites(actor))

    const choice = getCharacterClassChoices(
      currentClass,
      undefined,
      createOptionalClassFeatureActivity(primary, catalogs),
      catalogs,
    ).find(({ label }) => label === 'Watch')!
    expect(choice.options).toEqual([
      { entityType: 'optionalFeature', name: 'Archery', source: 'PHB' },
      { entityType: 'optionalFeature', name: 'Harbor Practice', source },
    ])
    const views = (actor = primary, current = catalogs, definition = choice) =>
      resolveClassChoiceOptions(definition, createClassChoiceCatalogs(current), [], 1, actor)
    expect(
      views().find(({ reference }) => reference.name === 'Harbor Practice')?.availability,
    ).toBe('eligible')
    const picked = characterPersistenceSchema.parse(
      JSON.parse(
        JSON.stringify(
          applyCharacterCommandResult(
            primary,
            applyClassChoiceSelectionWithGrantsCommand(
              primary,
              primary.provenance,
              choice,
              [choice.options[1]],
              authority(),
            ),
          ),
        ),
      ),
    )
    expect(
      picked.classChoiceSelections?.find(({ choiceId }) => choiceId === choice.id)?.selected,
    ).toMatchObject([{ entityType: 'optionalFeature', name: 'Harbor Practice', source }])
    expect(routes(picked).contributions.map(({ name }) => name)).toContain('Harbor Practice')
    if (currentClass === normalClass)
      for (const current of [
        { ...catalogs, classes: [] },
        { ...catalogs, classes: [currentClass, currentClass] },
        { ...catalogs, classFeatureCandidates: new Map() },
        { ...catalogs, optionalFeatureCandidates: new Map() },
        buildClassChoiceFeatureCatalogs({
          ...data,
          optionalfeatures: [
            ...data.optionalfeatures,
            data.optionalfeatures.find((row) => asObject(row).name === 'Harbor Practice')!,
          ],
        }),
        buildClassChoiceFeatureCatalogs({
          ...data,
          optionalfeatures: data.optionalfeatures.map((row) =>
            asObject(row).name === 'Harbor Practice'
              ? { ...asObject(row), source: 'WrongPrinting' }
              : row,
          ),
        }),
      ]) {
        expect(
          views(primary, current).find(({ reference }) => reference.name === 'Harbor Practice')
            ?.availability,
        ).toBe('retained')
        expect(routes(picked, current).contributions.map(({ name }) => name)).not.toContain(
          'Harbor Practice',
        )
        expect(() =>
          applyClassChoiceSelectionWithGrantsCommand(
            primary,
            primary.provenance,
            choice,
            [choice.options[1]],
            authority(current),
          ),
        ).toThrow()
      }
    expect(
      views(primary, catalogs, { ...choice, maximumSelections: 2 }).every(
        ({ availability }) => availability === 'retained',
      ),
    ).toBe(true)
    const disabled = { ...picked, allowedSources: ['XPHB'] }
    if (currentClass === normalClass) {
      for (const forged of [
        { ...choice, optionFilter: { entityType: 'optionalFeature' as const } },
        {
          ...choice,
          optionFilter: { entityType: 'optionalFeature' as const },
          source: { ...choice.source, kind: 'optional-feature-progression' as const },
        },
      ])
        expect(() =>
          applyClassChoiceSelectionWithGrantsCommand(
            primary,
            primary.provenance,
            forged,
            [{ entityType: 'optionalFeature', name: 'Undeclared', source }],
            authority(),
          ),
        ).toThrow()
      const ineligible = { ...primary, abilityScores: { ...primary.abilityScores, strength: 8 } }
      expect(() =>
        applyClassChoiceSelectionWithGrantsCommand(
          ineligible,
          ineligible.provenance,
          choice,
          [choice.options[1]],
          authority(catalogs, ineligible),
        ),
      ).toThrow()
      expect(
        routes({ ...picked, abilityScores: ineligible.abilityScores }).contributions.map(
          ({ name }) => name,
        ),
      ).not.toContain('Harbor Practice')
    }
    expect(views(disabled).every(({ availability }) => availability === 'retained')).toBe(true)
    expect(routes(disabled).contributions.map(({ name }) => name)).not.toContain('Harbor Practice')
    expect(routes(picked).contributions.map(({ name }) => name)).toContain('Harbor Practice')
    const cleared = applyCharacterCommandResult(
      picked,
      applyClassChoiceSelectionWithGrantsCommand(picked, picked.provenance, choice, []),
    )
    expect(routes(cleared).contributions.map(({ name }) => name)).not.toContain('Harbor Practice')
  }
  const skillChoice = primary.provenance.choices.find(({ domain }) => domain === 'skills')!
  const skillCatalogs = buildClassChoiceFeatureCatalogs(preview.data)
  expect(isCurrentClassProficiencyChoice(primary, skillChoice, skillCatalogs)).toBe(true)
  for (const classes of [
    [],
    [cls, cls],
    [{ ...cls, source: 'Other' }],
    [{ ...cls, sourceIdentityConflict: true as const }],
    [{ ...cls, startingProficiencies: { skills: [{ any: 1 }] } }],
    [
      {
        ...cls,
        startingProficiencies: { skills: [{ choose: { from: ['history', 'nature'], count: 2 } }] },
      },
    ],
  ]) {
    const unavailable = resolveProficiencyChoiceCommand(
      primary,
      primary.provenance,
      'skills',
      'athletics',
      true,
      skillChoice.id,
      { ...skillCatalogs, classes },
    )
    expect(unavailable.provenanceUpdate).toBe(primary.provenance)
  }
  expect(
    resolveProficiencyChoiceCommand(
      primary,
      primary.provenance,
      'skills',
      'athletics',
      true,
      skillChoice.id,
    ).provenanceUpdate,
  ).toBe(primary.provenance)
  expect(
    resolveProficiencyChoiceCommand(
      { ...primary, allowedSources: ['XPHB'] },
      primary.provenance,
      'skills',
      'athletics',
      true,
      skillChoice.id,
      skillCatalogs,
    ).provenanceUpdate,
  ).toBe(primary.provenance)
  for (const name of ['arcana', 'history'])
    expect(
      resolveProficiencyChoiceCommand(
        primary,
        primary.provenance,
        'skills',
        name,
        true,
        skillChoice.id,
        skillCatalogs,
      ).provenanceUpdate,
    ).toBe(primary.provenance)
  const pickedSkill = applyCharacterCommandResult(
    primary,
    resolveProficiencyChoiceCommand(
      primary,
      primary.provenance,
      'skills',
      'athletics',
      true,
      skillChoice.id,
      skillCatalogs,
    ),
  )
  const clearedSkill = applyCharacterCommandResult(
    pickedSkill,
    resolveProficiencyChoiceCommand(
      pickedSkill,
      pickedSkill.provenance,
      'skills',
      'athletics',
      false,
      skillChoice.id,
    ),
  )
  expect(clearedSkill.proficiencies.skills).toContain('arcana')
  expect(clearedSkill.proficiencies.skills).not.toContain('athletics')
  const currentWeapons = getCurrentWeaponProficiencies(primary, preview.data.classes)
  expect(isProficientWithWeapon(currentWeapons, { name: 'Longbow', source: 'XPHB' })).toBe(true)
  expect(isProficientWithWeapon(currentWeapons, { name: 'Longbow', source: 'PHB' })).toBe(false)
  expect(isProficientWithWeapon(currentWeapons, { name: 'Dagger', source: 'PHB' })).toBe(true)
  expect(
    isProficientWithWeapon(currentWeapons, {
      name: 'Battleaxe',
      source: 'XPHB',
      weaponCategory: 'martial',
      type: 'M|XPHB',
    }),
  ).toBe(true)
  expect(
    isProficientWithWeapon(currentWeapons, {
      name: 'Battleaxe',
      source: 'XPHB',
      weaponCategory: 'martial',
      type: 'R|XPHB',
    }),
  ).toBe(false)
  expect(
    getProficiencyPrerequisiteEvidence(
      primary,
      buildClassChoiceFeatureCatalogs(preview.data),
    ).weaponProficiencyCategories.has('martial'),
  ).toBe(true)
  expect(getCurrentWeaponProficiencies(primary, base.classes)).toEqual([])
  expect(
    getCurrentWeaponProficiencies(primary, [...base.classes, { ...cls, source: 'PHB' }]),
  ).toEqual([])
  expect(primary.proficiencies.tools.some((name) => name.includes('{@'))).toBe(false)
  expect(primary.provenance.choices.find(({ domain }) => domain === 'skills')).toMatchObject({
    chooseCount: 2,
    optionPool: ['athletics', 'perception', 'survival'],
  })
  expect(primary.equipment.map(({ name }) => name)).toContain('Canvas Wrap')
  expect(primary.currency?.gp).toBe(2)
  primary = applyCharacterCommandResult(
    primary,
    applyClassEquipmentChoiceCommand(primary, primary.provenance, cls, 0, 'B', items),
  )
  expect(primary.equipment.map(({ name }) => name)).not.toContain('Canvas Wrap')
  expect(primary.currency?.gp).toBe(50)
  primary = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(primary)))
  primary = applyCharacterCommandResult(
    primary,
    applyClassEquipmentChoiceCommand(primary, primary.provenance, cls, 0, 'A', items),
  )
  expect(primary.currency?.gp).toBe(2)
  expect(primary.equipment.filter(({ name }) => name === 'Canvas Wrap')).toHaveLength(1)
  expect(getCurrentWeaponProficiencies(primary, preview.data.classes)).toEqual(currentWeapons)
  // The normal parser and Homebrew publish the same group declaration, but only the
  // exact selected member becomes owned equipment. A group grants no proficiency.
  const groupChoice = { '0:d:0': [{ name: 'Crystal', source: 'XPHB' }] }
  for (const currentClass of [cls, normalClass]) {
    const selected = characterPersistenceSchema.parse(
      JSON.parse(
        JSON.stringify(
          applyCharacterCommandResult(
            primary,
            applyClassEquipmentChoiceCommand(
              primary,
              primary.provenance,
              currentClass,
              0,
              'D',
              items,
              groupChoice,
            ),
          ),
        ),
      ),
    )
    expect(selected.classEquipmentItemChoices?.[`${cls.name}|${cls.source}`]).toMatchObject(
      groupChoice,
    )
    expect(selected.equipment.map(({ name }) => name)).toContain('Crystal')
    expect(selected.equipment.map(({ name }) => name)).not.toContain('Arcane Focus')
    expect(selected.proficiencies).toEqual(primary.proficiencies)
    const cleared = applyCharacterCommandResult(
      selected,
      applyClassEquipmentChoiceCommand(selected, selected.provenance, currentClass, 0, 'B', items),
    )
    expect(cleared.equipment.map(({ name }) => name)).not.toContain('Crystal')
    expect(cleared.currency?.gp).toBe(50)
  }
  const groupPool = (raw: Item5e[]) => {
    const policy = createStartingEquipmentPolicy(
      primary,
      { ...cls, kind: 'class' },
      cls.startingEquipment,
      raw,
    )
    return resolveClassEquipmentBlocks(
      cls.startingEquipment,
      buildItemLookup(raw),
      groupChoice,
      policy,
    )[0].options.d.genericChoices![0]
  }
  const rawItems = [...preview.data.items, ...preview.data.itemsBase]
  expect(groupPool(rawItems).candidates).toEqual(
    groupItems.slice(1).map(({ name, source }) => ({ name, source })),
  )
  const noCrystal = rawItems.filter(({ name }) => name !== 'Crystal')
  expect(groupPool(noCrystal).candidates).toEqual([{ name: 'Wand', source: 'XPHB' }])
  expect(groupPool(rawItems).candidates).toContainEqual(groupChoice['0:d:0'][0])
  // Shared runtime authority keeps multiplicity and conflict evidence, including
  // member loss without broadening to a different printing or a metadata row.
  for (const invalidGroup of [
    [...rawItems, groupItems[0]],
    rawItems.map((item) =>
      item.name === 'Arcane Focus' ? { ...item, sourceIdentityConflict: true as const } : item,
    ),
    rawItems.map((item) =>
      item.name === 'Arcane Focus' ? { ...item, items: ['Crystal|XPHB|extra'] } : item,
    ),
  ])
    expect(groupPool(invalidGroup).candidates).toEqual([])
  const conflictedCrystal = rawItems.map((item) =>
    item.name === 'Crystal' ? { ...item, sourceIdentityConflict: true as const } : item,
  )
  expect(groupPool(conflictedCrystal).candidates).toEqual([{ name: 'Wand', source: 'XPHB' }])
  for (const group of [
    { ...groupItems[0], sourceIdentityConflict: true as const },
    { ...groupItems[0], items: [] },
    { ...groupItems[0], items: ['Missing|XPHB'] },
    { ...groupItems[0], items: ['Crystal|XPHB|extra'] },
    { ...groupItems[0], items: ['Crystal|Foreign'] },
  ]) {
    const rejected = prepareHomebrewPack(
      JSON.stringify(input),
      { ...base, items: base.items.map((item) => (item.name === 'Arcane Focus' ? group : item)) },
      [],
      undefined,
      true,
    )
    expect(rejected.ok && rejected.counts.classes).toBeFalsy()
  }
  const refs = {
    '0:c:0': [
      { name: 'Longbow', source: 'XPHB' },
      { name: 'Longbow', source: 'XPHB' },
    ],
  }
  let genericActor = applyCharacterCommandResult(
    primary,
    applyClassEquipmentChoiceCommand(primary, primary.provenance, cls, 0, 'C', items, refs),
  )
  expect(
    genericActor.equipment
      .filter(({ name }) => name === 'Longbow')
      .reduce((sum, item) => sum + item.quantity, 0),
  ).toBe(2)
  expect(genericActor.currency?.gp).toBe(0)
  genericActor = applyCharacterCommandResult(
    genericActor,
    addManualEquipmentBatchCommand(genericActor, genericActor.provenance, [base.itemsBase[0]]),
  )
  genericActor = characterPersistenceSchema.parse(JSON.parse(JSON.stringify(genericActor)))
  const dormantChoices = structuredClone(genericActor.classEquipmentItemChoices)
  genericActor = applyCharacterCommandResult(
    genericActor,
    applyClassEquipmentChoiceCommand(genericActor, genericActor.provenance, cls, 0, 'B', items),
  )
  expect(
    genericActor.equipment
      .filter(({ name }) => name === 'Longbow')
      .reduce((sum, item) => sum + item.quantity, 0),
  ).toBe(1)
  expect(genericActor.classEquipmentItemChoices).toEqual(dormantChoices)
  genericActor = applyCharacterCommandResult(
    genericActor,
    applyClassEquipmentChoiceCommand(genericActor, genericActor.provenance, cls, 0, 'C', items),
  )
  expect(
    genericActor.equipment
      .filter(({ name }) => name === 'Longbow')
      .reduce((sum, item) => sum + item.quantity, 0),
  ).toBe(3)
  const unavailablePolicy = createStartingEquipmentPolicy(
    { originSystem: '2024', allowedSources: ['XPHB'] },
    { ...cls, kind: 'class' },
    cls.startingEquipment,
    [...items.values()],
  )
  expect(() =>
    applyClassEquipmentChoiceCommand(
      genericActor,
      genericActor.provenance,
      cls,
      0,
      'C',
      items,
      refs,
      unavailablePolicy,
    ),
  ).toThrow()
  expect(
    homebrewBackgroundFields.startingEquipment.safeParse([
      { _: [{ equipmentType: 'weaponMartial' }] },
    ]).success,
  ).toBe(false)
  const multiclass = applyCharacterCommandResult(
    actor,
    addMulticlass(actor, actor.provenance, cls.name, cls),
  )
  expect(multiclass.proficiencies.armor).toEqual(['light'])
  expect(multiclass.proficiencies.weapons).toEqual(['Longbow'])
  expect(multiclass.proficiencies.skills).toContain('medicine')
  expect(multiclass.proficiencies.skills).not.toContain('arcana')
  const multiSkill = multiclass.provenance.choices.find(({ domain }) => domain === 'skills')!
  expect(isCurrentClassProficiencyChoice(multiclass, multiSkill, skillCatalogs)).toBe(true)
  expect(isCurrentClassProficiencyChoice(multiclass, skillChoice, skillCatalogs)).toBe(false)
  expect(multiclass.proficiencies.savingThrows).toEqual(actor.proficiencies.savingThrows)
  expect(multiclass.provenance.choices.find(({ domain }) => domain === 'skills')).toMatchObject({
    chooseCount: 1,
  })
  expect(multiclass.equipment).toEqual(actor.equipment)
  expect(multiclass.currency).toEqual(actor.currency)
  const removed = applyCharacterCommandResult(
    multiclass,
    removeMulticlass(multiclass, multiclass.provenance, cls.name, cls.source),
  )
  expect(removed.proficiencies).toEqual(actor.proficiencies)
  expect(characterPersistenceSchema.safeParse(removed).success).toBe(true)
  const independent = structuredClone(multiclass)
  independent.provenance = addGrant(independent.provenance, 'skills', 'medicine', {
    sourceType: 'manual',
    sourceName: 'User Choice',
    grantType: 'fixed',
    label: 'User Choice',
  })
  independent.provenance.proficiencies.weapons.longbow.push({
    sourceType: 'manual',
    sourceName: 'User Choice',
    grantType: 'fixed',
    label: 'User Choice',
  })
  const removedWithManual = applyCharacterCommandResult(
    independent,
    removeMulticlass(independent, independent.provenance, cls.name, cls.source),
  )
  expect(removedWithManual.proficiencies.weapons).toEqual(['Longbow'])
  expect(removedWithManual.proficiencies.skills).toContain('medicine')
  expect(
    isProficientWithWeapon(getCurrentWeaponProficiencies(removedWithManual, base.classes), {
      name: 'Longbow',
      source: 'PHB',
    }),
  ).toBe(true)
  const localWeapon = {
    name: 'Harbor Blade',
    source,
    type: 'M|XPHB',
    rarity: 'none',
    weaponCategory: 'martial',
    dmg1: '1d6',
    dmgType: 'S',
    entries: ['A harbor blade.'],
  }
  const trainingOnly = {
    ...owner,
    startingEquipment: undefined,
    startingProficiencies: { weapons: [`{@item Harbor Blade|${source}}`] },
  }
  expect(
    prepareHomebrewPack(
      JSON.stringify({ ...input, item: [...input.item, localWeapon], class: [trainingOnly] }),
      base,
      [],
      undefined,
      true,
    ),
  ).toMatchObject({ ok: true, counts: { classes: 1 } })
  for (const invalidItems of [
    base.itemsBase.filter(({ source }) => source !== 'XPHB'),
    [...base.itemsBase, base.itemsBase[0]],
    [{ ...base.itemsBase[0], sourceIdentityConflict: true }, ...base.itemsBase.slice(1)],
    [
      { ...base.itemsBase[0], weapon: false, weaponCategory: undefined, type: 'G' },
      ...base.itemsBase.slice(1),
    ],
  ]) {
    const rejected = prepareHomebrewPack(
      JSON.stringify(input),
      { ...base, itemsBase: invalidItems },
      [],
      undefined,
      true,
    )
    expect(rejected.ok && rejected.counts.classes).toBeFalsy()
  }
  const blankRules = prepareHomebrewPack(
    JSON.stringify({
      ...input,
      classFeature: [{ ...features[0], entries: ['   '] }, features[1]],
    }),
    base,
    [],
    undefined,
    true,
  )
  expect(blankRules.ok && blankRules.partial?.selection.class?.length).toBeFalsy()
  const invalidPage = prepareHomebrewPack(
    JSON.stringify({ ...input, classFeature: [{ ...features[0], page: -1 }, features[1]] }),
    base,
    [],
    undefined,
    true,
  )
  expect(invalidPage.ok && invalidPage.counts.classes).toBeFalsy()
  for (const invalid of [
    ...['you are proficient with', '(same as above)'].map((qualifier) => ({
      ...owner,
      startingEquipment: {
        ...owner.startingEquipment,
        default: [`(c) {@filter weapons|items|source=XPHB|type=martial weapon} ${qualifier}`],
      },
    })),
    { ...owner, startingEquipment: { ...owner.startingEquipment, default: undefined } },
    {
      ...owner,
      startingEquipment: {
        ...owner.startingEquipment,
        default: ['(c) {@filter weapons|items|source=Missing|type=martial weapon}'],
      },
    },
    {
      ...owner,
      startingEquipment: {
        ...owner.startingEquipment,
        default: [
          '(c) {@filter weapons|items|source=XPHB|type=martial weapon} or {@filter weapons|items|source=PHB|type=martial weapon}',
        ],
      },
    },
    {
      ...owner,
      startingEquipment: {
        ...owner.startingEquipment,
        default: ['(c) {@filter weapons|items|source=XPHB|type=martial weapon} (only Longbows)'],
      },
    },
    {
      ...owner,
      startingEquipment: {
        ...owner.startingEquipment,
        defaultData: [{ _: [{ equipmentType: 'weaponSpecial' }] }],
      },
    },
    {
      ...owner,
      startingEquipment: {
        ...owner.startingEquipment,
        defaultData: [{ _: [{ equipmentType: 'weaponMartial', item: 'Longbow|XPHB' }] }],
      },
    },
    {
      ...owner,
      startingProficiencies: { weapons: ['{@item Longbow|XPHB}', '{@item longbow|xphb|Bow}'] },
    },
    {
      ...owner,
      startingProficiencies: {
        weapons: ['{@item Longbow|XPHB}'],
        weaponProficiencies: [{ 'Longbow|PHB': true }],
      },
    },
    {
      ...owner,
      startingProficiencies: {
        weapons: ['{@item Longbow|XPHB}'],
        weaponProficiencies: [{ longbow: true }],
      },
    },
    { ...owner, startingProficiencies: { weapons: ['{@item Longbow| }'] } },
    { ...owner, startingProficiencies: { weapons: ['{@item constructor|XPHB}'] } },
    { ...owner, startingProficiencies: { weapons: ['{@filter a weapon|items}'] } },
    { ...owner, startingProficiencies: { weapons: ['martial melee weapons except swords'] } },
    { ...owner, startingProficiencies: { armor: ['{@item Shield|Other}'] } },
    { ...owner, startingProficiencies: { armor: ['{@item Shield}'] } },
    { ...owner, startingProficiencies: { armor: ['{@item Breastplate|XPHB}'] } },
    { ...owner, startingProficiencies: { armor: ['{@item Shield|XPHB|x\u0000}'] } },
    { ...owner, startingProficiencies: { armor: ['light', 'Light armor'] } },
    {
      ...owner,
      startingProficiencies: {
        ...owner.startingProficiencies,
        armorProficiencies: [{ heavy: true }],
      },
    },
    {
      ...owner,
      startingProficiencies: {
        ...owner.startingProficiencies,
        toolProficiencies: [{ choose: { fromFilter: 'tool=all', count: 1 } }],
      },
    },
    { ...owner, startingProficiencies: { tools: ['__proto__'] } },
    { ...owner, startingProficiencies: { tools: ['{@item  |XPHB}'] } },
    { ...owner, startingProficiencies: { tools: ["{@item Smith's Tools| }"] } },
    {
      ...owner,
      startingProficiencies: { tools: ['anyTool'], toolProficiencies: [{ anyTool: true }] },
    },
    { ...owner, startingProficiencies: { skills: [{ 'psionics|Custom': true }] } },
    { ...owner, startingProficiencies: { skills: [{ arcana: false }] } },
    { ...owner, startingProficiencies: { skills: [{ arcana: true }, { medicine: true }] } },
    {
      ...owner,
      startingProficiencies: {
        skills: [{ arcana: true, choose: { from: ['arcana', 'history'], count: 2 } }],
      },
    },
    { ...owner, startingProficiencies: { skills: [{ arcana: true, any: 18 }] } },
    {
      ...owner,
      startingProficiencies: { skills: [{ any: 1, choose: { from: ['arcana'], count: 1 } }] },
    },
    { ...owner, multiclassing: { requirementsSpecial: 'Choose two abilities' } },
    { ...owner, multiclassing: { requirements: { or: [{}] } } },
    {
      ...owner,
      startingEquipment: { defaultData: [{ A: [`Canvas Wrap|${source}`], B: ['Missing|XPHB'] }] },
    },
    {
      ...owner,
      classTableGroups: [{ rowsSpellProgression: Array.from({ length: 20 }, () => [2]) }],
    },
  ]) {
    const rejected = prepareHomebrewPack(
      JSON.stringify({ ...input, class: [invalid] }),
      base,
      [],
      undefined,
      true,
    )
    expect(rejected.ok && rejected.partial?.selection.class?.length).toBeFalsy()
  }
})
