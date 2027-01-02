// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDict, PDFDocument, PDFName, TextAlignment } from '@cantoo/pdf-lib'
import { describe, expect, test, vi } from 'vitest'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import {
  buildBackgroundLookup,
  buildClassLookup,
  buildFeatLookup,
  buildGameDataLookups,
  buildRaceLookup,
  buildSpellLookup,
} from '@/lib/5etools/lookups'
import { parseClasses } from '@/lib/5etools/parsers'
import { buildItemLookup } from '@/lib/5etools/startingEquipment'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import {
  createClassChoiceCatalogs,
  getCharacterClassChoices,
  resolveClassChoiceOptions,
} from '@/lib/character/classChoiceOptions'
import { applyClassChoiceSelectionWithGrantsCommand } from '@/lib/character/commands/classChoiceCommands'
import { saveCompanionCommand } from '@/lib/character/commands/companionCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  removeFeatChoiceCommand,
  resolveFeatChoiceCommand,
} from '@/lib/character/commands/featCommands'
import { setOptionalClassAdoptionCommand } from '@/lib/character/commands/optionalClassFeatureCommands'
import { getCompanionRows, updateCompanionDetails } from '@/lib/character/companionDetails'
import { getCompanionPreset } from '@/lib/character/companionPresets'
import { createEmptyCharacter } from '@/lib/character/createCharacter'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import { renderEntriesToText } from '@/lib/entryText'
import { OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL } from '@/lib/pdf/characterSheetMapping2014Official'
import {
  type CharacterSheetTemplateId,
  buildCharacterSheetFieldMap as mapCharacterSheetViewModel,
} from '@/lib/pdf/characterSheetPdf'
import { createCharacterSheetViewModel } from '@/lib/pdf/characterSheetViewModel'
import { buildCompanionSheetData } from '@/lib/pdf/companionSheet'
import { getPdfExportPreflight, getPdfPreviewNotes } from '@/lib/pdf/exportPreflight'
import { OFFICIAL_2014_SECTION_LIMITS } from '@/lib/pdf/official2014Text'
import { getOfficial2024FontBounds } from '@/lib/pdf/official2024Text'
import { asFieldWithInternals, findAttachedWidgetLocation } from '@/lib/pdf/pdfFieldInternals'
import { fillCharacterSheetPdf } from '@/lib/pdf/pdfFormAdapter'
import { planSheetContent } from '@/lib/pdf/sheetContent'
import type { SheetExportReport } from '@/lib/pdf/types'
import { emptyProvenance, makeSourceTag } from '@/lib/provenance'
import type { Background5e, Class5e, Creature5e, Race5e, Spell5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { selectBonusSpellFixture } from '../fixtures/bonusSpellSelection'
import { makeCharacterFixture, makeProficienciesFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import {
  homebrewCreatureFixture,
  homebrewPackFixture,
  homebrewSource,
} from '../fixtures/homebrewPackFixture'
import {
  authorManagedClassSpellFixture,
  makeManagedClassSpellFixtures,
} from '../fixtures/managedClassSpellFixtures'
import { createManagedHomebrewFixture } from '../fixtures/managedHomebrew'
import {
  addRangerArchetypeGain,
  makeOptionalDeclarationCatalog,
} from '../fixtures/optionalClassDeclarationFixtures'
import {
  createCurrentCharacterSheetViewModel,
  generateTestCharacterSheet,
  sourceTemplateBytes,
} from '../fixtures/pdfTemplates'

function prepareViewModel(
  character: Character,
  classesData: Class5e[] = [],
  racesData: Race5e[] = [],
  backgroundsData: Background5e[] = [],
  spellsData: Spell5e[] = [],
  itemPropertyByAbbr: Record<string, string> = {},
  currentAuthority?: Parameters<typeof createCharacterSheetViewModel>[2],
) {
  const currentLookups = {
    classesByKey: buildClassLookup(classesData),
    racesByKey: buildRaceLookup(racesData),
    backgroundsByKey: buildBackgroundLookup(backgroundsData),
    spellsByKey: buildSpellLookup(spellsData),
    itemPropertyByAbbr,
  }
  return createCharacterSheetViewModel(
    character,
    currentLookups,
    currentAuthority ?? currentLookups,
  )
}

function buildCharacterSheetFieldMap(
  character: Character,
  templateId: CharacterSheetTemplateId = '2024-custom',
  classesData: Class5e[] = [],
  racesData: Race5e[] = [],
  backgroundsData: Background5e[] = [],
) {
  return mapCharacterSheetViewModel(
    prepareViewModel(character, classesData, racesData, backgroundsData),
    templateId,
  )
}

describe('characterSheetPdf', () => {
  test('prints combined spear attack labels from both editions of the Guard preset', () => {
    expect(
      renderEntriesToText(getCompanionPreset('2014:guard').creature.action?.[0]?.entries),
    ).toContain('Melee or Ranged Weapon Attack:')
    expect(
      renderEntriesToText(getCompanionPreset('2024:guard').creature.action?.[0]?.entries),
    ).toContain('Melee or Ranged Attack Roll:')
  })

  test.each([
    '2024-official',
    '2024-custom',
  ] as const)('prints Heavy penalties and weapon properties on the %s form', async (template) => {
    const character = makeCharacterFixture({
      raceSize: 'S',
      equipment: [
        {
          id: 'glaive',
          name: 'Glaive',
          source: 'XPHB',
          equipped: true,
          quantity: 1,
          type: 'M|XPHB',
          properties: ['H|XPHB', 'R|XPHB', '2H|XPHB'],
          dmg1: '1d10',
        },
        {
          id: 'heavy-crossbow',
          name: 'Heavy Crossbow',
          source: 'XPHB',
          equipped: true,
          quantity: 1,
          type: 'R|XPHB',
          properties: ['A|XPHB', 'H|XPHB', 'L|XPHB', '2H|XPHB'],
          dmg1: '1d10',
        },
        {
          id: 'classic-glaive',
          name: 'Classic Glaive',
          source: 'PHB',
          equipped: true,
          quantity: 1,
          type: 'M',
          properties: ['H', 'R', '2H'],
          dmg1: '1d10',
        },
        {
          id: 'custom-heavy',
          name: 'Custom Heavy Weapon',
          source: 'XPHB',
          equipped: true,
          quantity: 1,
          type: 'M|XPHB',
          properties: ['H|XPHB', '2H|XPHB', { uid: 'R|XPHB', note: '10 extra feet when braced' }],
          dmg1: '1d10',
        },
      ],
    })
    const lookup = { H: 'Heavy', R: 'Reach', A: 'Ammunition', L: 'Loading', '2H': 'Two-Handed' }
    const onReport = vi.fn<(report: SheetExportReport) => void>()
    const model = prepareViewModel(character, [], [], [], [], lookup)
    const pdf = await PDFDocument.load(
      await generateTestCharacterSheet(model, template, { onReport }),
    )
    const weaponNotes = (document: PDFDocument) => {
      const form = document.getForm()
      return new Map(
        [0, 1, 2, 3].map((index) => [
          form.getTextField(`Text_${61 + index}`).getText(),
          form.getTextField(`Text_${79 + index}`).getText(),
        ]),
      )
    }
    const notes = weaponNotes(pdf)
    expect(notes.get('Glaive')).toBe('Heavy disadv. Str<13; Reach/2H')
    expect(notes.get('Heavy Crossbow')).toBe('Heavy disadv. Dex<13; A/L/2H')
    expect(notes.get('Classic Glaive')).toBe('Heavy disadv. Small; Reach/2H')
    expect(notes.get('Custom Heavy Weapon')).toContain('Heavy disadv. Str<13')
    const overflow = expect.objectContaining({
      title: 'Custom Heavy Weapon weapon notes',
      text: expect.stringContaining('Reach (10 extra feet when braced)'),
    })
    expect(onReport.mock.calls[0][0].preserved).toContainEqual(overflow)
    const pages = { notes: false }
    await generateTestCharacterSheet(model, template, { onReport, pages })
    const report = onReport.mock.calls[1][0]
    expect(report.omitted).toContainEqual(overflow)
    expect(
      getPdfPreviewNotes(getPdfExportPreflight(template, model, null, [], {}, [], pages, report)),
    ).toContainEqual(
      expect.objectContaining({
        title: 'Custom Heavy Weapon weapon notes were shortened',
        detail: expect.stringContaining('Enable Notes'),
      }),
    )

    const waived = prepareViewModel(
      { ...character, variantRules: { ignoreHeavyWeaponRequirements: true } },
      [],
      [],
      [],
      [],
      lookup,
    )
    const waivedPdf = await PDFDocument.load(await generateTestCharacterSheet(waived, template))
    expect(weaponNotes(waivedPdf).get('Glaive')).toBe('Heavy, Reach, Two-Handed')
  }, 20_000)

  test.each([
    '2024-official',
    '2024-custom',
  ] as const)('prints scores of 99 and their full modifiers on the %s form', async (template) => {
    const character = makeCharacterFixture({
      abilityScores: {
        strength: 99,
        dexterity: 99,
        constitution: 99,
        intelligence: 99,
        wisdom: 99,
        charisma: 99,
      },
      variantRules: { allowAbilityScoresAbove20: true },
    })
    const bytes = await generateTestCharacterSheet(prepareViewModel(character), template)
    const form = (await PDFDocument.load(bytes)).getForm()
    for (const id of [25, 26, 27, 28, 29, 30]) {
      expect(form.getTextField(`Text_${id}`).getText()).toBe('99')
    }
    for (const id of [15, 20, 21, 22, 23, 24]) {
      expect(form.getTextField(`Text_${id}`).getText()).toBe('+44')
    }
  }, 20_000)

  test.each([
    ['2014-official', ''],
    ['2014-custom', 'WotC__'],
    ['2024-official', ''],
    ['2024-custom', ''],
  ] as const)(
    '%s combines all casting sources with the highest-level caster’s numbers',
    async (id, prefix) => {
      const revised = id.startsWith('2024')
      const source = revised ? 'XPHB' : 'PHB'
      const wizard = { name: 'Wizard', source, levels: 3 }
      const sorcerer = { name: 'Sorcerer', source, levels: 6 }
      const fixture = makeManagedClassSpellFixtures()
      const selected = authorManagedClassSpellFixture(
        createEmptyCharacter({
          name: 'Multiclass PDF Test',
          originSystem: revised ? '2024' : '2014',
          initialClass: { name: 'Wizard', source },
          classProgression: [wizard, sorcerer],
          abilityScores: {
            strength: 10,
            dexterity: 10,
            constitution: 10,
            intelligence: 14,
            wisdom: 10,
            charisma: 18,
          },
        }),
        fixture,
        [
          {
            owner: wizard,
            domain: 'class-spellbook',
            gain: 1,
            targets: [
              { name: 'Magic Missile', source },
              { name: 'Shield', source },
              { name: 'Identify', source },
            ],
          },
          {
            owner: sorcerer,
            domain: 'class-known',
            gain: 1,
            targets: [{ name: 'Magic Missile', source }],
          },
        ],
      )
      const bonus = selectBonusSpellFixture(
        selected,
        `Bless|${source}`,
        'spell',
        fixture.lookups.spellsByKey,
      )
      const character = { ...selected, ...bonus.characterPatch, provenance: bonus.provenanceUpdate }
      const before = JSON.stringify(character)
      const vm = createCurrentCharacterSheetViewModel(character, fixture.lookups)
      const unavailable = planSheetContent(
        vm,
        id,
        {},
        {},
        {
          spellLayout: 'combined',
          combinedSpellcastingAbility: 'wisdom',
        },
      ).viewModel
      expect(unavailable.spellcastingSources[0]?.spellcastingAbility).toBe('charisma')
      const standardWithPreference = planSheetContent(
        vm,
        id,
        {},
        {},
        {
          spellLayout: 'standard',
          combinedSpellcastingAbility: 'charisma',
        },
      ).viewModel
      expect(standardWithPreference.spellcastingSources[0]?.spellcastingAbility).toBe(
        'intelligence',
      )
      const pages = { companion: false, notes: false }
      const standard = await PDFDocument.load(await generateTestCharacterSheet(vm, id, { pages }))
      const combined = await PDFDocument.load(
        await generateTestCharacterSheet(vm, id, { pages, text: { spellLayout: 'combined' } }),
      )
      const selectedAbility = await PDFDocument.load(
        await generateTestCharacterSheet(vm, id, {
          pages,
          text: { spellLayout: 'combined', combinedSpellcastingAbility: 'intelligence' },
        }),
      )
      const fieldNames = revised
        ? ['Text_230', 'Text_86', 'Text_87']
        : ['SpellcastingAbility 2', 'SpellSaveDC  2', 'SpellAtkBonus 2']
      const readNumbers = (pdf: PDFDocument) =>
        fieldNames.map((field) =>
          pdf
            .getForm()
            .getTextField(prefix + field)
            .getText(),
        )
      expect(readNumbers(standard)).toEqual(['Intelligence', '14', '+6'])
      expect(readNumbers(combined)).toEqual(['Charisma', '16', '+8'])
      expect(readNumbers(selectedAbility)).toEqual(['Intelligence', '14', '+6'])
      expect(selectedAbility.getPageCount()).toBe(combined.getPageCount())
      if (!revised) {
        expect(combined.getPageCount()).toBe(standard.getPageCount() - 1)
        const form = combined.getForm()
        expect(form.getTextField(prefix + 'Spellcasting Class 2').getText()).toBe('Sorcerer')
        const names = OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[1].map((name) =>
          form.getTextField(prefix + name).getText(),
        )
        expect(names.filter(Boolean).sort()).toEqual([
          'Bless',
          'Identify',
          'Magic Missile',
          'Shield',
        ])
        expect(form.getCheckBox(prefix + 'Check Box 251').isChecked()).toBe(true)
      } else {
        const form = combined.getForm()
        const entries = Array.from({ length: 30 }, (_, index) =>
          form.getTextField(`Text_${122 + index}`).getText(),
        )
        for (const name of ['Bless', 'Identify', 'Magic Missile', 'Shield'])
          expect(entries.filter((value) => value === name)).toHaveLength(1)
        expect(form.getTextField(`Text_${182 + entries.indexOf('Shield')}`).getText()).toContain(
          'Unprepared',
        )
        expect(form.getTextField(`Text_${182 + entries.indexOf('Identify')}`).getText()).toMatch(
          /^Unprepared\b/,
        )
        expect(combined.getPageCount()).toBe(standard.getPageCount())
      }
      expect(JSON.stringify(character)).toBe(before)
    },
    30_000,
  )

  test.each([
    ['2014-official', 3, 12],
    ['2024-official', 2, 30],
  ] as const)(
    '%s keeps one combined spell section and reports extra spells',
    async (template, pages, capacity) => {
      const model = prepareViewModel(createEmptyCharacter())
      model.spellRows = Array.from({ length: capacity + 1 }, (_, index) => ({
        id: index < 2 ? `alarm|${index === 0 ? 'phb' : 'xphb'}` : `spell ${index}|phb`,
        name: index < 2 ? 'Alarm' : `Spell ${index}`,
        level: '1',
        prepared: true,
        castingTime: '',
        castingTimeAndDuration: '',
        duration: '',
        range: '',
        components: '',
        notes: '',
        concentration: false,
        ritual: false,
        material: false,
      }))
      const overflow = `Spell ${capacity}; Level 1; Ready`
      for (const notes of [true, false]) {
        const matchingReport: string[] = []
        const pdf = await PDFDocument.load(
          await generateTestCharacterSheet(model, template, {
            pages: { companion: false, notes },
            text: { spellLayout: 'combined' },
            onReport: (report) => {
              matchingReport.push(
                ...(notes ? report.preserved : report.omitted).map((section) => section.text),
              )
            },
          }),
        )
        expect(pdf.getPageCount()).toBe(pages + Number(notes))
        expect(matchingReport).toContain(overflow)
        const spellFields =
          template === '2014-official'
            ? OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[1]
            : ['Text_122', 'Text_123']
        const form = pdf.getForm()
        expect(spellFields.slice(0, 2).map((field) => form.getTextField(field).getText())).toEqual([
          'Alarm (PHB)',
          'Alarm (XPHB)',
        ])
        if (notes)
          expect(pdf.getForm().getTextField('P5.ASnotes.Notes.Left').getText()).toContain(overflow)
      }
    },
    30_000,
  )

  test('preserves only the clipped inherited counter in required Notes for a shared label', async () => {
    const viewModel = prepareViewModel(makeCharacterFixture())
    const label = 'A very long feature name for the resource counter '.repeat(4).trim()
    const counter = { label, max: 2, used: 1, recovery: 'Long Rest', restType: 'long' as const }
    viewModel.classResourceRows = [
      { ...counter, id: 'native', owner: { name: 'Fighter', source: 'XPHB' } },
      {
        ...counter,
        id: 'inherited',
        owner: { name: 'Tactician', source: 'EXAMPLE' },
        inherited: true,
      },
    ]
    const preserved: string[] = []
    const bytes = await generateTestCharacterSheet(viewModel, '2014-custom', {
      pages: { spells: false },
      text: { descriptions: 'names', overflow: 'ellipsis' },
      onReport: (report) => preserved.push(...report.preserved.map((section) => section.id)),
    })
    const form = (await PDFDocument.load(bytes)).getForm()
    expect(form.getTextField('Limited Feature 1').getText()).not.toBe(`${label} (Fighter)`)
    expect(preserved).toContain('text-limit:Limited Feature 2')
    expect(preserved).not.toContain('text-limit:Limited Feature 1')
  })

  test('should map key identity and stat fields for 2024 template', () => {
    const character = makeCharacterFixture({
      name: 'Aria Stormborn',
      race: 'Elf',
      subrace: 'Wood',
      classProgression: [
        { name: 'Ranger', source: 'PHB', levels: 3 },
        { name: 'Fighter', source: 'PHB', levels: 1 },
      ],
      background: 'Outlander',
      details: {
        alignment: 'Chaotic Good',
      },
      abilityScores: {
        strength: 12,
        dexterity: 16,
        constitution: 14,
        intelligence: 10,
        wisdom: 15,
        charisma: 8,
      },
      armorClassOverride: 16,
      movement: { speeds: { walk: 35 }, source: { kind: 'manual', name: 'Test' } },
      hitPoints: {
        current: 24,
        temporary: 5,
      },
      hitDiceUsed: { 'fighter|phb': 1 },
      proficiencies: makeProficienciesFixture({ languages: ['Common', 'Elvish'] }),
      feats: [
        {
          id: 'alert',
          name: 'Alert',
          source: 'PHB',
          description: 'You gain a +5 bonus to initiative.',
        },
      ],
    })

    const map = buildCharacterSheetFieldMap(character, '2024-custom')

    expect(map.textFields.Text_1).toBe('Aria Stormborn')
    expect(map.textFields.Text_2).toBe('Outlander')
    expect(map.textFields.Text_3).toBe('Elf (Wood)')
    expect(map.textFields.Text_4).toBe('Ranger 3 / Fighter 1')
    expect(map.textFields.Text_5).toBe('')
    expect(map.textFields.Text_6).toBe('4')
    expect(map.textFields.Text_229).toBe('Chaotic Good')

    expect(map.textFields.Text_25).toBe('12')
    expect(map.textFields.Text_26).toBe('16')
    expect(map.textFields.Text_8).toBe('16')
    expect(map.textFields.Text_17).toBe('35 ft')
    expect(map.textFields.Text_11).toBe('31')
    expect(map.textFields.Text_9).toBe('24')
    expect(map.textFields.Text_10).toBe('5')
    expect(map.textFields.Text_12).toBe('1')
    expect(map.textFields.Text_13).toBe('4')
    expect(map.textFields.Text_91).toBe('Common, Elvish')
    expect(map.textFields.Text_60).toBe('Alert: You gain a +5 bonus to initiative.')
  })

  test('should map inspiration and death saves for 2024 template', () => {
    const character = makeCharacterFixture({
      inspiration: true,
      deathSaves: {
        successes: 2,
        failures: 1,
      },
    })

    const map = buildCharacterSheetFieldMap(character, '2024-custom')

    expect(map.checkboxFields.Checkbox_32).toBe(true)
    expect(map.checkboxFields.Checkbox_1).toBe(false)
    expect(map.checkboxFields.Checkbox_2).toBe(true)
    expect(map.checkboxFields.Checkbox_3).toBe(true)
    expect(map.checkboxFields.Checkbox_4).toBe(false)
    expect(map.checkboxFields.Checkbox_5).toBe(true)
    expect(map.checkboxFields.Checkbox_6).toBe(false)
    expect(map.checkboxFields.Checkbox_7).toBe(false)
  })

  test('should map saving throw and skill proficiency checkboxes', () => {
    const character = makeCharacterFixture({
      proficiencies: {
        armor: ['Light Armor'],
        weapons: ['Simple Weapons'],
        tools: [],
        languages: ['Common'],
        skills: ['stealth', 'perception'],
        expertise: ['stealth'],
        savingThrows: ['dexterity', 'wisdom'],
      },
      abilityScores: {
        strength: 10,
        dexterity: 16,
        constitution: 10,
        intelligence: 10,
        wisdom: 14,
        charisma: 10,
      },
      classProgression: [{ name: 'Rogue', source: 'PHB', levels: 5 }],
    })

    const map = buildCharacterSheetFieldMap(character, '2024-custom')

    expect(map.checkboxFields.Checkbox_10).toBe(true)
    expect(map.checkboxFields.Checkbox_30).toBe(true)
    expect(map.checkboxFields.Checkbox_8).toBe(false)

    expect(map.checkboxFields.Checkbox_13).toBe(true)
    expect(map.checkboxFields.Checkbox_17).toBe(true)
    expect(map.checkboxFields.Checkbox_19).toBe(false)

    expect(map.textFields.Text_50).toBe('+9')
  })

  test('should map key identity and proficiency fields for 2014 template', () => {
    const character = makeCharacterFixture({
      name: 'Bren Ironhand',
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 5 }],
      race: 'Human',
      background: 'Soldier',
      abilityScores: {
        strength: 16,
        dexterity: 14,
        constitution: 14,
        intelligence: 10,
        wisdom: 12,
        charisma: 8,
      },
      proficiencies: {
        armor: ['Light Armor', 'Medium Armor'],
        weapons: ['Simple Weapons', 'Martial Weapons'],
        tools: [],
        languages: ['Common'],
        skills: ['athletics', 'perception'],
        expertise: [],
        savingThrows: ['strength', 'constitution'],
      },
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields['PC Name']).toBe('Bren Ironhand')
    expect(map.textFields['Class and Levels']).toBe('Fighter 5')
    expect(map.textFields.Race).toBe('Human')
    expect(map.textFields.Str).toBe('16')
    expect(map.textFields['Str Mod']).toBe('+3')

    expect(map.checkboxFields['Str ST Prof']).toBe(true)
    expect(map.checkboxFields['Con ST Prof']).toBe(true)
    expect(map.checkboxFields['Dex ST Prof']).toBe(false)

    expect(map.checkboxFields['Ath Prof']).toBe(true)
    expect(map.checkboxFields['Perc Prof']).toBe(true)
    expect(map.checkboxFields['Arc Prof']).toBe(false)
    expect(map.textFields.Ath).toBe('+6')
  })

  test('prints a long subclass name without losing a multiclass entry in the official 2014 sheet', async () => {
    const character = makeCharacterFixture({
      originSystem: '2014',
      movement: { speeds: { walk: 35, swim: 35 }, source: { kind: 'manual', name: 'Test' } },
      classProgression: [
        {
          name: 'Barbarian',
          source: 'PHB',
          levels: 3,
          subclass: 'Path of the Ancestral Guardian',
          subclassSource: 'XGE',
        },
        { name: 'Fighter', source: 'PHB', levels: 1 },
      ],
    })
    const bytes = await generateTestCharacterSheet(prepareViewModel(character), '2014-official')
    const form = (await PDFDocument.load(bytes)).getForm()
    expect(form.getTextField('ClassLevel').getText()).toBe('Barbarian 3, Fighter 1')
    const features = form.getTextField('Features and Traits').getText()?.replace(/\s+/gu, ' ')
    expect(features).toContain('Barbarian — Path of the Ancestral Guardian')
    expect(features).toContain('Additional movement: Swim 35 ft.')
  })

  test('2014 languages populate dedicated Language fields', () => {
    const character = makeCharacterFixture({
      proficiencies: makeProficienciesFixture({ languages: ['Common', 'Elvish', 'Dwarvish'] }),
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields['Language 1']).toBe('Common')
    expect(map.textFields['Language 2']).toBe('Elvish')
    expect(map.textFields['Language 3']).toBe('Dwarvish')
    expect(map.textFields['Language 4']).toBe('')
  })

  test('2014 tools populate dedicated Tool fields', () => {
    const character = makeCharacterFixture({
      proficiencies: makeProficienciesFixture({ tools: ["Thieves' Tools", 'Dice Set'] }),
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields['Tool 1']).toBe("Thieves' Tools")
    expect(map.textFields['Tool 2']).toBe('Dice Set')
    expect(map.textFields['Tool 3']).toBe('')
  })

  test('2014 armor and weapon proficiency checkboxes', () => {
    const character = makeCharacterFixture({
      proficiencies: makeProficienciesFixture({
        armor: ['Light Armor', 'Medium Armor', 'Heavy Armor', 'Shields'],
        weapons: ['Simple Weapons', 'Martial Weapons', 'Hand Crossbows'],
      }),
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.checkboxFields['Proficiency Armor Light']).toBe(true)
    expect(map.checkboxFields['Proficiency Armor Medium']).toBe(true)
    expect(map.checkboxFields['Proficiency Armor Heavy']).toBe(true)
    expect(map.checkboxFields['Proficiency Shields']).toBe(true)
    expect(map.checkboxFields['Proficiency Weapon Simple']).toBe(true)
    expect(map.checkboxFields['Proficiency Weapon Martial']).toBe(true)
    expect(map.checkboxFields['Proficiency Weapon Other']).toBe(true)
    expect(map.textFields['Proficiency Weapon Other Description']).toBe('Hand Crossbows')
  })

  test('2014 armor proficiency checkboxes false when not proficient', () => {
    const character = makeCharacterFixture({
      proficiencies: makeProficienciesFixture({ weapons: ['Simple Weapons'] }),
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.checkboxFields['Proficiency Armor Light']).toBe(false)
    expect(map.checkboxFields['Proficiency Armor Heavy']).toBe(false)
    expect(map.checkboxFields['Proficiency Weapon Martial']).toBe(false)
    expect(map.checkboxFields['Proficiency Weapon Other']).toBe(false)
  })

  test('2014 AC armor circles reflect worn armor, not armor proficiency', () => {
    const character = makeCharacterFixture({
      proficiencies: makeProficienciesFixture({ armor: ['Heavy Armor'] }),
      equipment: [
        {
          id: 'half-plate',
          name: 'Half Plate Armor',
          type: 'MA',
          quantity: 1,
          equipped: true,
          armorType: 'medium',
          ac: 15,
        },
      ],
    })
    const map = buildCharacterSheetFieldMap(character, '2014-custom')
    expect(map.checkboxFields['Medium Armor']).toBe(true)
    expect(map.checkboxFields['Heavy Armor']).toBe(false)
    expect(map.checkboxFields['Proficiency Armor Heavy']).toBe(true)
    expect(map.checkboxFields['Proficiency Armor Medium']).toBe(false)
  })

  test('2014 groups ammunition packs in the two display boxes', () => {
    const character = makeCharacterFixture({
      equipment: [
        { id: 'arrow', name: 'Arrow', type: 'A', quantity: 1, equipped: false },
        { id: 'arrows', name: 'Arrows (20)', type: 'A', quantity: 2, equipped: false },
        { id: 'bolts', name: 'Crossbow Bolts (20)', type: 'A', quantity: 1, equipped: false },
      ],
    })
    const map = buildCharacterSheetFieldMap(character, '2014-custom')
    expect(map.textFields['AmmoLeftDisplay.Name']).toBe('Arrows')
    expect(map.textFields['AmmoLeftDisplay.Amount']).toBe('41')
    expect(map.textFields['AmmoRightDisplay.Name']).toBe('Crossbow Bolts')
    expect(map.textFields['AmmoRightDisplay.Amount']).toBe('20')
  })

  test('2014 carries long ruled sections onto the notes page', () => {
    const viewModel = prepareViewModel(makeCharacterFixture())
    viewModel.racialTraitsSummary = 'Ancestry detail. '.repeat(35)
    viewModel.organizationDetailsSummary = [
      'Faction: The Harpers',
      'Rank: Watcher',
      'Faction notes: Detailed account. '.repeat(9),
    ].join('\n\n')
    const map = mapCharacterSheetViewModel(viewModel, '2014-custom')
    expect(map.textFields['Racial Traits'].length).toBeLessThanOrEqual(310)
    expect(map.textFields['Background_Organisation.Right']).toBe(
      'Faction: The Harpers\nRank: Watcher',
    )
    expect(map.textFields['P5.ASnotes.Notes.Left']).toContain('RACIAL TRAITS (CONTINUED)')
    expect(map.textFields['P5.ASnotes.Notes.Left']).toContain('ORGANIZATION (CONTINUED)')
  })

  test('2014 prints exact fixed and chosen origin feats and retracts a cleared choice', () => {
    const choiceId = 'subrace:variant:feats:any:0'
    const character = makeCharacterFixture({
      subrace: 'Variant',
      subraceSource: 'PHB',
      feats: [{ id: 'alert', name: 'Alert', source: 'PHB', description: '' }],
      provenance: {
        ...emptyProvenance(),
        choices: [
          {
            id: choiceId,
            domain: 'feats',
            sourceTag: makeSourceTag('subrace', 'Variant', 'choice', 'PHB'),
            chooseCount: 1,
            optionPool: [],
            selected: [],
            status: 'pending',
          },
        ],
        feats: {
          alert: [
            { ...makeSourceTag('race', 'Human', 'fixed', 'PHB'), grantSource: 'phb' },
            { ...makeSourceTag('background', 'Guard', 'fixed', 'XPHB'), grantSource: 'xphb' },
          ],
        },
      },
      equipment: [
        {
          id: 'staff',
          name: 'Staff of Power',
          source: 'DMG',
          type: 'ST',
          quantity: 1,
          equipped: true,
          rarity: 'very rare',
          description: '',
        },
      ],
    })
    const chosen = applyCharacterCommandResult(
      character,
      resolveFeatChoiceCommand(character, character.provenance, choiceId, {
        name: ' Skilled ',
        source: ' phb ',
      }),
    )
    const lookups = {
      racesByKey: buildRaceLookup([
        {
          name: 'Human',
          source: 'PHB',
          subraces: [{ name: 'Variant', source: 'PHB', feats: [{ any: 1 }] }],
        },
      ]),
      featsByKey: buildFeatLookup([
        { name: 'Alert', source: 'PHB', entries: ['Always ready.'] },
        { name: 'Alert', source: 'XPHB', entries: ['Initiative proficiency.'] },
        { name: 'Skilled', source: 'PHB', entries: ['Three skills or tools.'] },
      ]),
      itemLookup: buildItemLookup([
        { name: 'Staff of Power', source: 'DMG', type: 'ST', entries: ['A powerful staff.'] },
      ]),
    }
    const viewModel = createCurrentCharacterSheetViewModel(chosen, lookups)
    const map = mapCharacterSheetViewModel(viewModel, '2014-custom')
    expect(map.textFields['Feat Description 1']).toBe('Always ready.')
    expect(map.textFields['Feat Name 2']).toBe('Alert')
    expect(map.textFields['Feat Description 2']).toBe('')
    expect(map.textFields['Feat Name 3']).toBe('Skilled')
    expect(map.textFields['Feat Description 3']).toBe('Three skills or tools.')
    expect(map.textFields['Extra.Magic Item Description 1']).toBe('A powerful staff.')

    const withdrawn = createCharacterSheetViewModel(chosen, lookups, {
      ...lookups,
      racesByKey: buildRaceLookup([{ name: 'Human', source: 'PHB' }]),
    })
    expect(withdrawn.feats.find(({ name }) => name === 'Skilled')).toMatchObject({
      source: 'phb',
      description: '',
    })
    expect(
      mapCharacterSheetViewModel(withdrawn, '2014-official').textFields['Feat+Traits'],
    ).not.toContain('Three skills or tools.')
    expect(
      mapCharacterSheetViewModel(viewModel, '2014-official').textFields['Feat+Traits'],
    ).toContain('Three skills or tools.')

    const unavailable = createCharacterSheetViewModel(chosen, lookups, {
      ...lookups,
      featsByKey: buildFeatLookup([
        { name: 'Skilled', source: 'XPHB', entries: ['Revised rules.'] },
      ]),
    })
    expect(unavailable.feats.find(({ name }) => name === 'Skilled')).toMatchObject({
      source: 'phb',
      description: '',
    })

    const cleared = applyCharacterCommandResult(
      chosen,
      removeFeatChoiceCommand(chosen, chosen.provenance, choiceId, 'Skilled', 'PHB'),
    )
    expect(createCurrentCharacterSheetViewModel(cleared, lookups).feats).toEqual(
      viewModel.feats.slice(0, 2),
    )
  })

  test('2014 fills the active creature companion but ignores an inactive choice', async () => {
    const { data, catalogs } = makeOptionalDeclarationCatalog(
      'class/class-ranger.json',
      ['subclass', 'ranger', 'phb', 'beast master', 'phb'],
      addRangerArchetypeGain,
    )
    const land: Creature5e = {
      name: 'Beast of the Land',
      source: 'TCE',
      size: ['M'],
      type: 'beast',
      ac: [{ special: '13 + PB (natural armor)' }],
      hp: { special: '5 + five times your ranger level' },
      speed: { walk: 40 },
      str: 14,
      action: [{ name: 'Maul', entries: ['{@atk mw} {@hitYourSpellAttack} to hit.'] }],
    }
    const wolf: Creature5e = {
      name: 'Wolf',
      source: 'MM',
      size: ['M'],
      type: 'beast',
      cr: '1/4',
      ac: [{ ac: 13, from: ['natural armor'] }],
      hp: { average: 11, formula: '2d8 + 2' },
      str: 12,
      dex: 15,
      wis: 12,
      skill: { perception: '+3', stealth: '+4' },
      passive: 13,
      action: [
        {
          name: 'Bite',
          entries: [
            '{@atk mw} {@hit 4} to hit. {@h}7 ({@damage 2d4 + 2}) piercing damage. The target must succeed on a {@dc 11} Strength saving throw.',
          ],
        },
      ],
    }
    const currentCatalogs = { ...createClassChoiceCatalogs(catalogs), creatures: [land, wolf] }
    let character: Character = makeCharacterFixture({
      allowedSources: ['PHB', 'TCE', 'MM'],
      variantRules: { optionalClassFeatures: true },
      classProgression: [
        {
          name: 'Ranger',
          source: 'PHB',
          levels: 3,
          subclass: 'Beast Master',
          subclassSource: 'PHB',
        },
      ],
    })
    const cls = data.classes.find((row) => row.name === 'Ranger' && row.source === 'PHB')!
    const subclass = cls.subclasses!.find(
      (row) => row.name === 'Beast Master' && row.source === 'PHB',
    )!
    const choose = (label: string, name: string) => {
      const choice = getCharacterClassChoices(
        cls,
        subclass,
        createOptionalClassFeatureActivity(character, currentCatalogs),
        currentCatalogs,
      ).find((row) => row.label === label)!
      const option = resolveClassChoiceOptions(choice, currentCatalogs, [], 3, character).find(
        (row) => row.reference.name === name && row.availability === 'eligible',
      )!
      expect(() =>
        applyClassChoiceSelectionWithGrantsCommand(
          character,
          character.provenance,
          choice,
          [option.reference],
          { classes: data.classes, catalogs: { ...currentCatalogs, creatures: [] } },
        ),
      ).toThrow('The companion source changed')
      const result = applyClassChoiceSelectionWithGrantsCommand(
        character,
        character.provenance,
        choice,
        [option.reference],
        { classes: data.classes, catalogs: currentCatalogs },
      )
      character = characterPersistenceSchema.parse({
        ...character,
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    }
    choose("Ranger's Companion", 'Wolf')
    const wolfChoice = getCompanionRows(character, data.classes, currentCatalogs)[0]!
    expect(wolfChoice.featureName).toBe("Ranger's Companion")
    character = characterPersistenceSchema.parse({
      ...character,
      companionDetails: updateCompanionDetails(character.companionDetails, wolfChoice.id, {
        name: 'Rowan',
        notes: 'Never strays far from the trail.',
      }),
    })
    const inputs = {
      classesByKey: buildClassLookup(data.classes),
      classChoiceClasses: data.classes,
      classChoiceFeatureCatalogs: currentCatalogs,
      creaturesByKey: { 'Beast of the Land|TCE': land, 'Wolf|MM': wolf },
    }
    const classic = (rangerLevel: number, fighterLevels = 0) =>
      createCurrentCharacterSheetViewModel(
        {
          ...character,
          classProgression: [
            { ...character.classProgression[0], levels: rangerLevel },
            ...(fighterLevels ? [{ name: 'Fighter', source: 'PHB', levels: fighterLevels }] : []),
          ],
        },
        inputs,
      )
    const low = classic(3)
    const mixed = classic(3, 2)
    const high = classic(20)
    expect(low.companions[0]?.classicRangerLevel).toBe(3)
    expect(buildCompanionSheetData(low, low.companions[0])).toMatchObject({
      name: 'Rowan',
      creature: 'Wolf',
      notes: 'Never strays far from the trail.',
      armorClass: '15',
      maxHp: '12',
      hitDice: '2d8 + 2',
      passive: '15',
      actions: [{ name: 'Bite', bonus: '+6', damage: '2d4 + 4 piercing' }],
    })
    expect(buildCompanionSheetData(mixed, mixed.companions[0])).toMatchObject({
      armorClass: '16',
      maxHp: '12',
      actions: [{ name: 'Bite', bonus: '+7', damage: '2d4 + 5 piercing' }],
    })
    const modified = buildCompanionSheetData(mixed, {
      ...mixed.companions[0],
      overrides: {
        rules: {
          actions: {
            edits: [
              {
                originalName: 'Bite',
                replacement: { description: `${wolf.action?.[0]?.entries?.[0]} Rowan barks.` },
              },
            ],
            added: [{ name: 'Pounce', description: '{@atk mw} {@hit 4} to hit.' }],
          },
        },
      },
    })
    expect(modified.actions).toMatchObject([
      { name: 'Bite', bonus: '+7', damage: '2d4 + 5 piercing' },
      { name: 'Pounce', bonus: '+4' },
    ])
    expect(modified.attacks).toContain('Rowan barks.')
    const highStats = buildCompanionSheetData(high, high.companions[0])
    expect(highStats.abilities.find((ability) => ability.key === 'str')?.save).toBe('+1')
    expect(highStats.skills.find((skill) => skill.name === 'perception')?.modifier).toBe('+9')
    expect(highStats.skills.find((skill) => skill.name === 'stealth')?.modifier).toBe('+10')
    expect(highStats.skills.find((skill) => skill.name === 'athletics')?.modifier).toBe('+1')
    const edgeCompanion = {
      ...low.companions[0],
      creature: {
        ...wolf,
        hp: { average: 13 },
        save: { dex: '+4' },
        trait: [{ entries: ['Add your proficiency bonus to any ability check or saving throw.'] }],
        action: [
          { name: 'Scratch', entries: ['{@atk mw} {@hit 0} to hit. {@h}1 slashing damage.'] },
          {
            name: 'Sting',
            entries: [
              '{@atkr m} {@hit 4}, reach 5 ft. {@h}4 ({@damage 1d4 + 2}) piercing damage plus 3 ({@damage 1d6}) poison damage. The target must make a {@dc 11} Constitution saving throw or take 7 ({@damage 2d6}) acid damage.',
            ],
          },
          {
            name: 'Flying Snake bite',
            entries: [
              '{@atk mw} {@hit 6} to hit. {@h}1 piercing damage plus 7 ({@damage 3d4}) poison damage.',
            ],
          },
          {
            name: 'Venomous bite',
            entries: [
              '{@atk mw} {@hit 0} to hit. {@h}1 piercing damage. The target must make a {@dc 11} Constitution saving throw or take 3 ({@damage 1d6}) poison damage.',
            ],
          },
        ],
      },
    }
    const printedBase = buildCompanionSheetData(low, edgeCompanion)
    expect(printedBase.maxHp).toBe('13')
    expect(printedBase.abilities.find((ability) => ability.key === 'dex')?.save).toBe('+6')
    expect(printedBase.skills.find((skill) => skill.name === 'perception')?.modifier).toBe('+5')
    expect(printedBase.passive).toBe('15')
    expect(printedBase.actions[0]).toEqual({ name: 'Scratch', bonus: '+2', damage: '1 slashing' })
    expect(printedBase.attacks).toMatch(
      /6 \(\s*1d4 \+ 4\s*\) piercing damage plus 3 \(\s*1d6\s*\) poison damage/,
    )
    expect(printedBase.attacks).toContain('DC 11')
    expect(printedBase.attacks).toMatch(/9 \(\s*2d6 \+ 2\s*\) acid damage/)
    expect(printedBase.actions[2]).toEqual({
      name: 'Flying Snake bite',
      bonus: '+8',
      damage: '1 pier + 3d4+2 pois',
    })
    expect(printedBase.actions[3].damage).toBe('1 piercing')
    expect(printedBase.attacks).toMatch(/5 \(\s*1d6 \+ 2\s*\) poison damage/)
    const compact = (
      await PDFDocument.load(
        await generateTestCharacterSheet({ ...low, companions: [edgeCompanion] }, '2014-official'),
      )
    ).getForm()
    expect(compact.getTextField('Companion1__Attacks.0.2.2').getText()).toBe('1 pier + 3d4+2 pois')
    const official = (
      await PDFDocument.load(await generateTestCharacterSheet(high, '2014-official'))
    ).getForm()
    expect(official.getTextField('Companion1__AC').getText()).toBe('19')
    expect(official.getTextField('Companion1__MAX HP').getText()).toBe('80')
    expect(official.getTextField('Companion1__Attacks.0.2.1.2.0').getText()).toBe('+10')
    expect(official.getTextField('Companion1__Attacks.0.0.2').getText()).toBe('2d4 + 8 piercing')
    const classicMpmb = mapCharacterSheetViewModel(high, '2014-custom')
    expect(classicMpmb.textFields['P4.AScomp.Comp.Use.AC']).toBe('19')
    expect(classicMpmb.textFields['P4.AScomp.Comp.Use.HP.Max']).toBe('80')
    expect(classicMpmb.textFields['P4.AScomp.Comp.Use.Attack.1.Description']).toContain(
      'Melee Weapon Attack: +10 to hit.',
    )
    expect(classicMpmb.textFields['P4.AScomp.Comp.Use.Attack.1.Description']).toContain('DC 11')
    expect(wolf.hp?.average).toBe(11)
    const adopted = setOptionalClassAdoptionCommand(
      character,
      character.provenance,
      currentCatalogs,
      {
        owner: ['subclass', 'ranger', 'phb', 'beast master', 'phb'],
        target: 'subclass-feature|primal companion|ranger|phb|beast master|phb|3|tce',
        earnedLevel: 3,
      },
      true,
      [],
    )
    character = characterPersistenceSchema.parse({
      ...character,
      ...adopted.characterPatch,
      provenance: adopted.provenanceUpdate,
    })
    choose('Primal Companion', 'Beast of the Land')
    expect(
      character.classChoiceSelections?.find((row) => row.label === "Ranger's Companion")?.inactive,
    ).toBe(true)
    const viewModel = createCurrentCharacterSheetViewModel(character, inputs)
    expect(viewModel.companions[0]?.classicRangerLevel).toBeUndefined()
    expect(viewModel.companions[0]?.name).toBe('Beast of the Land')
    expect(viewModel.companions[0]?.notes).toBeUndefined()
    const landChoice = getCompanionRows(character, data.classes, currentCatalogs)[0]!
    const named = characterPersistenceSchema.parse({
      ...character,
      companionDetails: updateCompanionDetails(character.companionDetails, landChoice.id, {
        name: 'Sable',
      }),
    })
    const unavailableCatalog = { ...currentCatalogs, optionalClassFeatureSources: [] }
    const earlierLabel = characterPersistenceSchema.parse({
      ...named,
      classChoiceSelections: named.classChoiceSelections?.map((selection) =>
        selection.choiceId === landChoice.selection.choiceId
          ? { ...selection, label: 'Beast Master · TCE' }
          : selection,
      ),
    })
    expect(
      getCompanionRows(earlierLabel, data.classes, unavailableCatalog, {
        includeUnavailableAdoptions: true,
      }),
    ).toMatchObject([
      { id: landChoice.id, name: 'Sable', featureName: 'Primal Companion', creature: undefined },
    ])
    expect(getCompanionRows(named, data.classes, currentCatalogs)[0]).toMatchObject({
      id: landChoice.id,
      name: 'Sable',
      creature: { name: 'Beast of the Land' },
    })
    const suspended = createCurrentCharacterSheetViewModel(character, {
      ...inputs,
      classChoiceFeatureCatalogs: { ...currentCatalogs, optionalClassFeatureSources: [] },
    })
    expect(suspended.companions ?? []).toEqual([])
    const withCreatureCatalog = (creatures: typeof currentCatalogs.creatures) =>
      createCurrentCharacterSheetViewModel(character, {
        ...inputs,
        classChoiceFeatureCatalogs: { ...currentCatalogs, creatures },
      })
    // A retained lookup or a different printing may still have the same name.
    expect(withCreatureCatalog([]).companions).toEqual([])
    expect(withCreatureCatalog([{ ...land, source: 'XPHB' }, wolf]).companions).toEqual([])
    expect(withCreatureCatalog([land, { ...land }]).companions).toEqual([])
    expect(withCreatureCatalog([land, wolf]).companions).toEqual(viewModel.companions)
    const primal = character.classChoiceSelections?.find((row) => row.label === 'Primal Companion')
    if (!primal) throw new Error('Expected the saved Primal Companion choice')
    const collision = characterPersistenceSchema.parse({
      ...character,
      classChoiceSelections: [
        ...(character.classChoiceSelections ?? []),
        {
          ...primal,
          kind: 'item',
          selected: [{ entityType: 'item', name: 'Handaxe', source: 'PHB', slotLevel: 3 }],
        },
      ],
    })
    expect(createCurrentCharacterSheetViewModel(collision, inputs).companions).toEqual([])
    const map = mapCharacterSheetViewModel(viewModel, '2014-custom')
    expect(map.textFields['P4.AScomp.Comp.Desc.Name']).toBe('Beast of the Land')
    expect(map.textFields['P4.AScomp.Comp.Use.Ability.Str.Score']).toBe('14')
    expect(map.textFields['P4.AScomp.Comp.Use.HP.Max']).toBe('20')
    expect(map.textFields['P4.AScomp.Comp.Use.AC']).toBe('15')
    expect(map.textFields['P4.AScomp.Comp.Use.Attack.1.Weapon Selection']).toBe('Maul')
    expect(map.textFields['P4.AScomp.Comp.Use.Attack.1.Description']).toBe(
      'Melee Weapon Attack: your spell attack modifier to hit.',
    )
    const template = readFileSync(
      join(process.cwd(), 'scripts/pdf-sources/2014_MPMB_Character_Sheet.pdf'),
    )
    const output = await fillCharacterSheetPdf(template, map, { templateId: '2014-custom' })
    const form = (await PDFDocument.load(output)).getForm()
    expect(form.getTextField('P4.AScomp.Comp.Desc.Name').getText()).toBe('Beast of the Land')
    expect(form.getTextField('P4.AScomp.Comp.Use.Ability.Str.Score').getText()).toBe('14')
  }, 90_000)

  test.each([
    '2014-official',
    '2014-custom',
  ] as const)('%s keeps long companion text in a small number of Notes pages by default', async (template) => {
    const notes = `Follows the trail. ${'x'.repeat(1800)} Meet by the ford.`
    const name = `${'W'.repeat(77)}END`
    const vm = createCurrentCharacterSheetViewModel(makeCharacterFixture(), {})
    vm.companions = [
      {
        name,
        baseName: 'Wolf',
        source: 'MM',
        creature: { name: 'Wolf', source: 'MM', ac: [13], hp: { average: 11 } },
        notes,
      },
    ]
    const onReport = vi.fn<(report: SheetExportReport) => void>()
    const form = (
      await PDFDocument.load(await generateTestCharacterSheet(vm, template, { onReport }))
    ).getForm()
    const noteColumns = ['P5.ASnotes.Notes.Left', 'P5.ASnotes.Notes.Right']
    expect(noteColumns.map((field) => form.getTextField(field).getText()).join('\n')).toContain(
      'Meet by the ford.',
    )
    const report = onReport.mock.calls[0][0]
    expect(report.notesPageCount).toBeLessThanOrEqual(2)
    expect(report.preserved).toContainEqual(
      expect.objectContaining({ title: `${name}: Companion name`, text: name }),
    )
    expect(report.preserved).toContainEqual(
      expect.objectContaining({
        title: `${name}: Companion notes`,
        text: expect.stringContaining(notes),
      }),
    )
  })

  test('keeps imported Homebrew creature stats, Unicode names and notes in editable unified PDF fields', async () => {
    const { data, selector } = await createManagedHomebrewFixture(
      {
        _meta: { ...homebrewPackFixture._meta, edition: 'classic' },
        monster: [homebrewCreatureFixture],
      },
      makeGameDataFixture(),
    )
    const opening = makeCharacterFixture({
      originSystem: '2014',
      allowedSources: ['PHB', selector],
    })
    const available = filterCharacterGameData(data, {
      originSystem: opening.originSystem,
      allowedSources: opening.allowedSources,
    })
    const calculation = getCachedCharacterCalculationContext(
      opening,
      available,
      buildGameDataLookups(data),
    )
    const actor = characterPersistenceSchema.parse({
      ...opening,
      ...saveCompanionCommand(opening, calculation, {
        draft: {
          kind: 'manual',
          record: {
            id: '00000000-0000-4000-8000-000000000001',
            name: 'Sable \u96ea',
            notes: 'Waits at the ford. \u96ea',
            companionType: 'pet',
            size: 'L',
            bestiary: { name: homebrewCreatureFixture.name, source: homebrewSource },
            maxHp: 41,
          },
        },
      }).characterPatch,
    })
    const current = (creatures: Creature5e[]) =>
      createCurrentCharacterSheetViewModel(actor, {
        classChoiceFeatureCatalogs: { creatures, classFeatures: [], subclassFeatures: [] },
      })
    const vm = current(available.creatures ?? [])
    expect(vm.companions[0].creature?.hp?.average).toBe(41)
    expect(vm.companions[0].creature?.action).toEqual(homebrewCreatureFixture.action)
    expect(current([]).companions).toEqual([])
    const disabled = filterCharacterGameData(data, {
      originSystem: actor.originSystem,
      allowedSources: ['PHB'],
    })
    expect(current(disabled.creatures ?? []).companions).toEqual([])
    expect(current([{ ...homebrewCreatureFixture, source: 'Wrong' }]).companions).toEqual([])
    expect(current([homebrewCreatureFixture, homebrewCreatureFixture]).companions).toEqual([])
    expect(current(available.creatures ?? []).companions).toEqual(vm.companions)
    const doc = await PDFDocument.load(await generateTestCharacterSheet(vm, '2014-official'))
    const form = doc.getForm()
    expect(form.getTextField('Companion1__companion name').getText()).toBe('Sable 雪')
    expect(form.getTextField('Companion1__personality').getText()).toBe(
      'Companion type: Pet\n\nWaits at the ford. \u96ea',
    )
    expect(form.getTextField('Companion1__MAX HP').getText()).toBe('41')
    expect(form.getTextField('Companion1__AC').getText()).toBe('11')
    expect(form.getTextField('Companion1__stat.0').getText()).toBe('18')
    expect(form.getTextField('Companion1__Attacks.3').getText()).toContain('Horns')
  })

  test('2014 custom companion continuation uses the effective actions', async () => {
    const viewModel = createCurrentCharacterSheetViewModel(makeCharacterFixture(), {})
    viewModel.companions = [
      {
        name: 'Bramble',
        source: 'MM',
        baseName: 'Wolf',
        creature: {
          name: 'Wolf',
          source: 'MM',
          action: [{ name: 'Bite', entries: ['{@atk mw} {@hit 4} to hit.'] }],
        },
        overrides: {
          rules: {
            actions: {
              added: [
                { name: 'Trip', description: 'Trips a target.' },
                { name: 'Bark', description: 'Alerts its owner.' },
                { name: 'Guard', description: 'Guards the approach.' },
              ],
            },
          },
        },
      },
    ]
    const onReport = vi.fn<(report: SheetExportReport) => void>()
    const bytes = await generateTestCharacterSheet(viewModel, '2014-custom', {
      pages: { companion: true },
      text: { overflow: 'notes' },
      onReport,
    })
    const form = (await PDFDocument.load(bytes)).getForm()
    expect(form.getTextField('P4.AScomp.Comp.Use.Attack.3.Description').getText()).toBe(
      'Alerts its owner.',
    )
    expect(form.getTextField('P5.ASnotes.Notes.Left').getText()).toContain(
      'Guard: Guards the approach.',
    )
    expect(onReport.mock.calls[0][0].preserved).toContainEqual({
      id: 'companion-attacks:0',
      title: 'Bramble: attacks',
      text: 'Guard: Guards the approach.',
    })
  })

  test('2014 Vision field from character visions', () => {
    const character = makeCharacterFixture({
      visions: [
        { type: 'Darkvision', range: 60 },
        { type: 'Blindsight', range: 10 },
      ],
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields.Vision).toBe('Darkvision 60 ft., Blindsight 10 ft.')
  })

  test('2014 Vision field empty when no visions', () => {
    const character = makeCharacterFixture({ visions: [] })
    const map = buildCharacterSheetFieldMap(character, '2014-custom')
    expect(map.textFields.Vision).toBe('')
  })

  test('2014 Background Feature and Description from provenance features', () => {
    const character = makeCharacterFixture({
      features: [
        {
          id: 'feat-criminal-contact',
          name: 'Criminal Contact',
          source: 'PHB',
          description: 'You have a reliable contact in the criminal underworld.',
        },
      ],
      provenance: {
        proficiencies: {
          armor: {},
          weapons: {},
          tools: {},
          languages: {},
          skills: {},
          savingThrows: {},
        },
        abilityBonuses: [],
        features: {
          'Criminal Contact': [
            {
              sourceType: 'background',
              sourceName: 'Criminal',
              grantType: 'fixed',
              label: 'Criminal',
            },
          ],
        },
        feats: {},
        spells: {},
        equipment: {},
        choices: [],
      },
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields['Background Feature']).toBe('Criminal Contact')
    expect(map.textFields['Background Feature Description']).toBe(
      'You have a reliable contact in the criminal underworld.',
    )
  })

  test('2014 Spell save DC populated for spellcasting class', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 5 }],
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 18,
        wisdom: 10,
        charisma: 10,
      },
    })
    // Wizard: spell save DC = 8 + prof(3) + INT mod(4) = 15
    const fixture = makeManagedClassSpellFixtures()
    const map = mapCharacterSheetViewModel(
      prepareViewModel(character, fixture.data.classes, [], [], [], {}, fixture.lookups),
      '2014-custom',
    )

    expect(map.textFields['Spell save DC 1']).toBe('15')
    expect(map.textFields['Spell save DC 2']).toBe('')
  })

  test('the 2024 official attack table scales cantrips by total level and keeps each casting check', () => {
    const fixture = makeManagedClassSpellFixtures()
    const source = 'XPHB'
    const wizard = { name: 'Wizard', source, levels: 4 }
    const sorcerer = { name: 'Sorcerer', source, levels: 1 }
    const bolt = { name: 'Fire Bolt', source }
    const character = authorManagedClassSpellFixture(
      makeCharacterFixture({
        originSystem: '2024',
        classProgression: [wizard, sorcerer],
        abilityScores: {
          strength: 10,
          dexterity: 10,
          constitution: 10,
          intelligence: 18,
          wisdom: 10,
          charisma: 14,
        },
      }),
      fixture,
      [
        { owner: wizard, domain: 'class-cantrip', gain: 1, targets: [bolt] },
        { owner: sorcerer, domain: 'class-cantrip', gain: 1, targets: [bolt] },
      ],
    )
    const vm = createCurrentCharacterSheetViewModel(character, fixture.lookups)
    const plan = planSheetContent(vm, '2024-official', {})
    const selected = plan.groups.find(({ id }) => id === 'weapons')
    expect(selected?.selected).toHaveLength(2)
    expect(new Set(selected?.selected).size).toBe(2)
    expect(selected?.entries.map(({ detail }) => detail)).toEqual(['Wizard · +7', 'Sorcerer · +5'])
    const official = mapCharacterSheetViewModel(plan.viewModel, '2024-official').textFields
    expect(official).toMatchObject({
      Text_61: 'Fire Bolt',
      Text_62: 'Fire Bolt',
      Text_67: '+7',
      Text_68: '+5',
      Text_73: '2d10 Fire',
      Text_74: '2d10 Fire',
      Text_79: expect.stringContaining('Wizard'),
      Text_80: expect.stringContaining('Sorcerer'),
    })
    const wizardCantrip = selected?.selected[0]
    if (!wizardCantrip) throw new Error('Expected the Wizard cantrip in the attack chooser')
    const reselected = planSheetContent(
      createCurrentCharacterSheetViewModel(
        { ...character, classProgression: [wizard] },
        fixture.lookups,
      ),
      '2024-official',
      { weapons: [wizardCantrip] },
    )
    expect(reselected.groups.find(({ id }) => id === 'weapons')?.selected).toEqual([wizardCantrip])
    expect(mapCharacterSheetViewModel(vm, '2024-custom').textFields.Text_61).toBe('')
    const removed = createCharacterSheetViewModel(character, fixture.lookups, {
      ...fixture.lookups,
      spellsByKey: buildSpellLookup(fixture.spells.filter((spell) => spell.source !== source)),
    })
    expect(mapCharacterSheetViewModel(removed, '2024-official').textFields.Text_61).toBe('')
  })

  test('an imported triggered cantrip stays on the 2024 spell list without an automatic attack row', () => {
    const fixture = makeManagedClassSpellFixtures()
    const cantrip = {
      ...homebrewPackFixture.spell[0],
      level: 0,
      damageInflict: ['fire'],
      savingThrow: ['dexterity'],
      duration: [{ type: 'timed', duration: { type: 'round', amount: 1 } }],
      entries: [
        'If the target moves before the end of its next turn, it must make a Dexterity saving throw. It takes 1d6 fire damage on a failed save.',
      ],
      scalingLevelDice: {
        label: 'fire damage',
        scaling: { 1: '1d6', 5: '2d6', 11: '3d6', 17: '4d6' },
      },
    }
    const preview = prepareHomebrewPack(
      JSON.stringify({ _meta: homebrewPackFixture._meta, spell: [cantrip] }),
      { ...fixture.data, spells: fixture.spells },
    )
    if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
    const spellsByKey = buildSpellLookup(preview.data.spells)
    const wizard = { name: 'Wizard', source: 'XPHB', levels: 5 }
    const character = authorManagedClassSpellFixture(
      makeCharacterFixture({
        originSystem: '2024',
        allowedSources: [homebrewSource],
        classProgression: [wizard],
        abilityScores: {
          strength: 10,
          dexterity: 10,
          constitution: 10,
          intelligence: 18,
          wisdom: 10,
          charisma: 10,
        },
      }),
      { ...fixture, context: { ...fixture.context, spellsByKey } },
      [
        {
          owner: wizard,
          domain: 'class-cantrip',
          gain: 1,
          targets: [{ name: cantrip.name, source: cantrip.source }],
        },
      ],
    )
    const vm = createCurrentCharacterSheetViewModel(character, { ...fixture.lookups, spellsByKey })
    const plan = planSheetContent(vm, '2024-official', {})
    expect(mapCharacterSheetViewModel(plan.viewModel, '2024-official').textFields).toMatchObject({
      Text_61: '',
      Text_67: '',
      Text_73: '',
      Text_122: cantrip.name,
    })
  })

  test('2014 Spell save DC empty for non-spellcasting class', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 3 }],
    })
    const classesData = [{ name: 'Fighter', source: 'PHB', hd: { faces: 10 } } as never]

    const map = buildCharacterSheetFieldMap(character, '2014-custom', classesData)

    expect(map.textFields['Spell save DC 1']).toBe('')
  })

  test('2014 Class Features populated from provenance class features', () => {
    const character = makeCharacterFixture({
      features: [
        {
          id: 'f1',
          name: 'Second Wind',
          source: 'PHB',
          description: 'Regain hit points as a bonus action.',
        },
        { id: 'f2', name: 'Darkvision', source: 'PHB', description: 'See in darkness 60 ft.' },
      ],
      provenance: {
        proficiencies: {
          armor: {},
          weapons: {},
          tools: {},
          languages: {},
          skills: {},
          savingThrows: {},
        },
        abilityBonuses: [],
        features: {
          'Second Wind': [
            { sourceType: 'class', sourceName: 'Fighter', grantType: 'fixed', label: 'Fighter' },
          ],
          Darkvision: [
            { sourceType: 'race', sourceName: 'Dwarf', grantType: 'fixed', label: 'Dwarf' },
          ],
        },
        feats: {},
        spells: {},
        equipment: {},
        choices: [],
      },
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    // Only class feature appears in Class Features
    expect(map.textFields['Class Features']).toContain('Second Wind')
    expect(map.textFields['Class Features']).not.toContain('Darkvision')
    // Racial feature appears in Racial Traits
    expect(map.textFields['Racial Traits']).toContain('Darkvision')
    expect(map.textFields['Racial Traits']).not.toContain('Second Wind')
  })

  test('2014 HP Max uses the calculated class and Constitution value', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 3 }],
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 14,
        intelligence: 10,
        wisdom: 10,
        charisma: 10,
      },
      hitPoints: { current: 30, temporary: 0 },
    })
    const map = buildCharacterSheetFieldMap(character, '2014-custom')
    expect(map.textFields['HP Max']).toBe('24')
  })

  test('2014 feats populate Feat Name/Description/Note fields', () => {
    const character = makeCharacterFixture({
      feats: [
        {
          id: 'f1',
          name: 'Alert',
          source: 'PHB',
          description: '+5 to initiative.',
          prerequisites: '',
        },
        {
          id: 'f2',
          name: 'War Caster',
          source: 'PHB',
          description: 'Advantage on concentration saves.',
          prerequisites: 'Spellcasting ability',
        },
      ],
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields['Feat Name 1']).toBe('Alert')
    expect(map.textFields['Feat Description 1']).toBe('+5 to initiative.')
    expect(map.textFields['Feat Note 1']).toBe('')
    expect(map.textFields['Feat Name 2']).toBe('War Caster')
    expect(map.textFields['Feat Description 2']).toBe('Advantage on concentration saves.')
    expect(map.textFields['Feat Note 2']).toBe('Spellcasting ability')
    expect(map.textFields['Feat Name 3']).toBe('')
    expect(map.textFields['Feat Name 4']).toBe('')
  })

  test('2014 Size Category mapped from race data', () => {
    const character = makeCharacterFixture({ race: 'Halfling', raceSource: 'PHB' })
    const racesData = [{ name: 'Halfling', source: 'PHB', size: ['S'] } as never]

    const map = buildCharacterSheetFieldMap(character, '2014-custom', undefined, racesData)

    expect(map.textFields['Size Category']).toBe('Small')
  })

  test('2014 Size Category medium when race has M code', () => {
    const character = makeCharacterFixture({ race: 'Human', raceSource: 'PHB' })
    const racesData = [{ name: 'Human', source: 'PHB', size: ['M'] } as never]

    const map = buildCharacterSheetFieldMap(character, '2014-custom', undefined, racesData)

    expect(map.textFields['Size Category']).toBe('Medium')
  })

  test('2014 Size Category empty when no race data provided', () => {
    const character = makeCharacterFixture({ race: 'Human' })
    const map = buildCharacterSheetFieldMap(character, '2014-custom')
    expect(map.textFields['Size Category']).toBe('')
  })

  test('2014 Background_Appearance uses appearance field', () => {
    const character = makeCharacterFixture({
      details: { appearance: 'Tall with silver hair' },
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields.Background_Appearance).toBe('Tall with silver hair')
  })

  test('2014 Background_Appearance falls back to physicalDescription', () => {
    const character = makeCharacterFixture({
      details: { physicalDescription: 'Stocky and scarred' },
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields.Background_Appearance).toBe('Stocky and scarred')
  })

  test('2014 Background_Enemies uses nemesis field', () => {
    const character = makeCharacterFixture({
      details: { nemesis: 'The Iron Circle' },
    })

    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields.Background_Enemies).toBe('The Iron Circle')
  })

  test('2014 Racial Traits falls back to game data when provenance has no race features', () => {
    const character = makeCharacterFixture({ race: 'Dwarf', raceSource: 'PHB' })
    const racesData = [
      {
        name: 'Dwarf',
        source: 'PHB',
        entries: [
          {
            type: 'entries',
            name: 'Dwarven Resilience',
            entries: ['You have advantage on saving throws against poison.'],
          },
          {
            type: 'entries',
            name: 'Stonecunning',
            entries: [
              'Whenever you make a History check related to stonework, add double proficiency bonus.',
            ],
          },
        ],
      } as never,
    ]

    const map = buildCharacterSheetFieldMap(character, '2014-custom', undefined, racesData)

    expect(map.textFields['Racial Traits']).toContain('Dwarven Resilience')
    expect(map.textFields['Racial Traits']).toContain('Stonecunning')
    expect(map.textFields['Racial Traits']).not.toBe('Dwarf')
  })

  test('2014 Racial Traits prefers provenance features over game data', () => {
    const character = makeCharacterFixture({
      race: 'Dwarf',
      raceSource: 'PHB',
      features: [
        {
          id: 'f1',
          name: 'Dwarven Resilience',
          source: 'PHB',
          description: 'Advantage on poison saves.',
        },
      ],
      provenance: {
        proficiencies: {
          armor: {},
          weapons: {},
          tools: {},
          languages: {},
          skills: {},
          savingThrows: {},
        },
        abilityBonuses: [],
        features: {
          'Dwarven Resilience': [
            { sourceType: 'race', sourceName: 'Dwarf', grantType: 'fixed', label: 'Dwarf' },
          ],
        },
        feats: {},
        spells: {},
        equipment: {},
        choices: [],
      },
    })
    const racesData = [
      {
        name: 'Dwarf',
        source: 'PHB',
        entries: [
          {
            type: 'entries',
            name: 'Dwarven Resilience',
            entries: ['From game data — should not appear.'],
          },
        ],
      } as never,
    ]

    const map = buildCharacterSheetFieldMap(character, '2014-custom', undefined, racesData)

    expect(map.textFields['Racial Traits']).toContain('Dwarven Resilience')
    expect(map.textFields['Racial Traits']).not.toContain('From game data')
  })

  test('2014 Background Feature and Description from background game data (2014 style)', () => {
    const character = makeCharacterFixture({
      background: 'Soldier',
      backgroundSource: 'PHB',
    })
    const backgroundsData = [
      {
        name: 'Soldier',
        source: 'PHB',
        entries: [
          'You were a soldier.',
          {
            type: 'entries',
            name: 'Feature: Military Rank',
            entries: ['You have a military rank from your career as a soldier.'],
          },
        ],
      } as never,
    ]

    const map = buildCharacterSheetFieldMap(
      character,
      '2014-custom',
      undefined,
      undefined,
      backgroundsData,
    )

    expect(map.textFields['Background Feature']).toBe('Military Rank')
    expect(map.textFields['Background Feature Description']).toContain('military rank')
  })

  test('2014 Background Feature provenance takes priority over game data', () => {
    const character = makeCharacterFixture({
      background: 'Soldier',
      backgroundSource: 'PHB',
      features: [
        {
          id: 'f-rank',
          name: 'Military Rank',
          source: 'PHB',
          description: 'Provenance description.',
        },
      ],
      provenance: {
        proficiencies: {
          armor: {},
          weapons: {},
          tools: {},
          languages: {},
          skills: {},
          savingThrows: {},
        },
        abilityBonuses: [],
        features: {
          'Military Rank': [
            {
              sourceType: 'background',
              sourceName: 'Soldier',
              grantType: 'fixed',
              label: 'Soldier',
            },
          ],
        },
        feats: {},
        spells: {},
        equipment: {},
        choices: [],
      },
    })
    const backgroundsData = [
      {
        name: 'Soldier',
        source: 'PHB',
        entries: [
          {
            type: 'entries',
            name: 'Feature: Military Rank',
            entries: ['Game data description — should not appear.'],
          },
        ],
      } as never,
    ]

    const map = buildCharacterSheetFieldMap(
      character,
      '2014-custom',
      undefined,
      undefined,
      backgroundsData,
    )

    expect(map.textFields['Background Feature']).toBe('Military Rank')
    expect(map.textFields['Background Feature Description']).toBe('Provenance description.')
    expect(map.textFields['Background Feature Description']).not.toContain('Game data description')
  })

  test('2014 Background Feature empty when no background data and no provenance', () => {
    const character = makeCharacterFixture({ background: 'Unknown' })
    const map = buildCharacterSheetFieldMap(character, '2014-custom', undefined, undefined, [])
    expect(map.textFields['Background Feature']).toBe('')
    expect(map.textFields['Background Feature Description']).toBe('')
  })

  test('2014 Vision falls back to race darkvision when character has no visions', () => {
    const character = makeCharacterFixture({ race: 'Half-Elf', raceSource: 'PHB' })
    const racesData = [{ name: 'Half-Elf', source: 'PHB', darkvision: 60 } as never]

    const map = buildCharacterSheetFieldMap(character, '2014-custom', undefined, racesData)

    expect(map.textFields.Vision).toBe('Darkvision 60 ft.')
  })

  test('2014 Vision uses stored visions over race fallback', () => {
    const character = makeCharacterFixture({
      race: 'Half-Elf',
      raceSource: 'PHB',
      visions: [{ type: 'darkvision', range: 120 }],
    })
    const racesData = [{ name: 'Half-Elf', source: 'PHB', darkvision: 60 } as never]

    const map = buildCharacterSheetFieldMap(character, '2014-custom', undefined, racesData)

    expect(map.textFields.Vision).toBe('Darkvision 120 ft.')
  })

  test('2014 HP Max falls back to calculated value when stored max is 0', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 1 }],
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 14,
        intelligence: 10,
        wisdom: 10,
        charisma: 10,
      },
      hitPoints: { current: 0, temporary: 0 },
    })
    // Fighter d10, CON +2, level 1 average = 12
    const classesData = [{ name: 'Fighter', source: 'PHB', hd: { faces: 10 } } as never]
    const map = buildCharacterSheetFieldMap(character, '2014-custom', classesData)
    expect(map.textFields['HP Max']).toBe('12')
  })

  test('should hide interactive 2014 chrome widgets while keeping portrait field', async () => {
    const templateDoc = await PDFDocument.create()
    const page = templateDoc.addPage([600, 800])
    const form = templateDoc.getForm()

    const pcName = form.createTextField('PC Name')
    pcName.addToPage(page, { x: 20, y: 760, width: 180, height: 24 })

    const attackMod = form.createDropdown('Attack.1.Mod')
    attackMod.addOptions(['empty', '+1'])
    attackMod.select('empty')
    attackMod.addToPage(page, { x: 20, y: 720, width: 120, height: 20 })

    const hiddenButton = form.createButton('Print Button')
    hiddenButton.addToPage('Print', page, {
      x: 20,
      y: 680,
      width: 120,
      height: 20,
    })

    const portraitButton = form.createButton('Portrait')
    portraitButton.addToPage('Portrait', page, {
      x: 20,
      y: 640,
      width: 120,
      height: 20,
    })

    const ammo = form.createCheckBox('AmmoLeft.Top.1')
    ammo.addToPage(page, { x: 20, y: 600, width: 18, height: 18 })

    const templateBytes = await templateDoc.save()

    const filledBytes = await fillCharacterSheetPdf(
      templateBytes,
      { textFields: { 'PC Name': 'Hidden UI Test' }, checkboxFields: {} },
      { cleanupProfile: 'mpmb-2014' },
    )

    const outputDoc = await PDFDocument.load(filledBytes)
    const outputForm = outputDoc.getForm()

    const outputAttackMod = outputForm.getDropdown('Attack.1.Mod')
    expect(outputAttackMod.getSelected()).toEqual([])

    const outputHiddenButton = asFieldWithInternals(outputForm.getButton('Print Button'))
    const outputPortraitButton = outputForm.getButton('Portrait') as unknown as {
      acroField: {
        getWidgets: () => Array<{ getRectangle: () => { width: number } }>
      }
    }
    const outputAmmo = outputForm.getCheckBox('AmmoLeft.Top.1') as unknown as {
      acroField: {
        getWidgets: () => Array<{ getRectangle: () => { width: number } }>
      }
    }

    expect(outputHiddenButton?.acroField.getWidgets()[0].getRectangle().width).toBe(0)
    expect(outputHiddenButton?.acroField.getWidgets()[0].dict.has(PDFName.of('AP'))).toBe(false)
    expect(outputAmmo.acroField.getWidgets()[0].getRectangle().width).toBe(0)
    expect(outputPortraitButton.acroField.getWidgets()[0].getRectangle().width).toBe(120)
  })

  test('locates an image widget from its page annotation when its page reference is stale', async () => {
    const document = await PDFDocument.create()
    const wrongPage = document.addPage([600, 800])
    const attachedPage = document.addPage([600, 800])
    const portrait = document.getForm().createButton('Portrait')
    portrait.addToPage('Portrait', attachedPage, {
      x: 20,
      y: 640,
      width: 120,
      height: 100,
    })
    const widget = asFieldWithInternals(portrait)?.acroField.getWidgets()[0]
    expect(widget).toBeDefined()
    widget?.dict.set(PDFName.of('P'), wrongPage.ref)

    const location = widget ? findAttachedWidgetLocation(document, [widget]) : null
    expect(location?.pageIndex).toBe(1)
    expect(location?.widget).toBe(widget)
  })

  test.each([
    { hasPageReference: true, targetPageIndex: 1 },
    { hasPageReference: false, targetPageIndex: 0 },
  ])('embeds a portrait without a page annotation on page index $targetPageIndex', async ({
    hasPageReference,
    targetPageIndex,
  }) => {
    const template = await PDFDocument.create()
    template.addPage([600, 800])
    const secondPage = template.addPage([600, 800])
    const portrait = template.getForm().createButton('Portrait')
    portrait.addToPage('Portrait', secondPage, { x: 20, y: 640, width: 120, height: 100 })
    const [widget] = portrait.acroField.getWidgets()
    secondPage.node.Annots()?.remove(0)
    if (!hasPageReference) widget.dict.delete(PDFName.of('P'))
    expect(findAttachedWidgetLocation(template, [widget])).toBeNull()

    const image = readFileSync(join(process.cwd(), 'public/assets/images/ui/logo.png'))
    const output = await PDFDocument.load(
      await fillCharacterSheetPdf(
        await template.save(),
        { textFields: {}, checkboxFields: {} },
        {
          portrait: `data:image/png;base64,${image.toString('base64')}`,
          portraitFieldName: 'Portrait',
        },
      ),
    )

    const imagePages = output
      .getPages()
      .map(
        (page) =>
          page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)?.keys().length ?? 0,
      )
    expect(imagePages).toEqual(targetPageIndex === 1 ? [0, 1] : [1, 0])
    expect(
      output.getForm().getButton('Portrait').acroField.getWidgets()[0].getRectangle().width,
    ).toBe(0)
  })

  test('skips over-limit saved images before decoding and still fills the PDF', async () => {
    const template = await PDFDocument.create()
    const page = template.addPage([600, 800])
    const form = template.getForm()
    form.createButton('Portrait').addToPage('Portrait', page)
    form.createButton('Symbol').addToPage('Symbol', page)
    form.createTextField('Character Name').addToPage(page)
    const templateBytes = await template.save()
    // This length can encode a valid 5 MiB image with one padding character.
    // Without the padding it represents one extra byte.
    const source = `data:image/png;base64,${'A'.repeat(4 * Math.ceil((5 * 1024 * 1024) / 3))}`
    const decode = vi.spyOn(globalThis, 'atob')
    try {
      const filled = await fillCharacterSheetPdf(
        templateBytes,
        { textFields: { 'Character Name': 'Test character' }, checkboxFields: {} },
        {
          portrait: source,
          portraitFieldName: 'Portrait',
          organizationImage: source,
          organizationImageFieldName: 'Symbol',
        },
      )
      expect(decode).not.toHaveBeenCalled()
      const result = await PDFDocument.load(filled)
      expect(result.getForm().getTextField('Character Name').getText()).toBe('Test character')
      const images = result.getPage(0).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)
      expect(images?.keys() ?? []).toEqual([])
    } finally {
      decode.mockRestore()
    }
  })

  test('2014 equipment populates Adventuring Gear row fields', () => {
    const character = makeCharacterFixture({
      equipment: [
        { id: 'e1', name: 'Longsword', type: 'M', quantity: 1, equipped: true, weight: 3 },
        { id: 'e2', name: 'Torch', type: 'G', quantity: 5, equipped: false, weight: 1 },
        { id: 'e3', name: 'Backpack', type: 'G', quantity: 1, equipped: false },
      ],
    })
    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields['Adventuring Gear Row 1']).toBe('Longsword')
    expect(map.textFields['Adventuring Gear Amount 1']).toBe('1')
    expect(map.textFields['Adventuring Gear Weight 1']).toBe('3')

    expect(map.textFields['Adventuring Gear Row 2']).toBe('Torch')
    expect(map.textFields['Adventuring Gear Amount 2']).toBe('5')
    expect(map.textFields['Adventuring Gear Weight 2']).toBe('1')

    expect(map.textFields['Adventuring Gear Row 3']).toBe('Backpack')
    expect(map.textFields['Adventuring Gear Amount 3']).toBe('1')
    expect(map.textFields['Adventuring Gear Weight 3']).toBe('')

    expect(map.textFields['Adventuring Gear Row 4']).toBeUndefined()
  })

  test('2014 equipment continues onto the 36-row extra gear page', () => {
    const equipment = Array.from({ length: 95 }, (_, i) => ({
      id: `e${i}`,
      name: `Item ${i + 1}`,
      type: 'G',
      quantity: 1,
      equipped: false,
    }))
    const character = makeCharacterFixture({ equipment })
    const map = buildCharacterSheetFieldMap(character, '2014-custom')

    expect(map.textFields['Adventuring Gear Row 54']).toBe('Item 54')
    expect(map.textFields['Adventuring Gear Row 55']).toBeUndefined()
    expect(map.textFields['Extra.Gear Row 1']).toBe('Item 55')
    expect(map.textFields['Extra.Gear Row 36']).toBe('Item 90')
    expect(map.textFields['Extra.Gear Row 37']).toBeUndefined()
  })

  test.runIf(existsSync('data/class/class-wizard.json'))(
    '2024 maps weapons, spellcasting, spell slots, spells, history, and inventory',
    () => {
      let character = makeCharacterFixture({
        classProgression: [{ name: 'Wizard', source: 'PHB', levels: 5 }],
        abilityScores: {
          strength: 8,
          dexterity: 16,
          constitution: 14,
          intelligence: 18,
          wisdom: 12,
          charisma: 10,
        },
        proficiencies: {
          armor: ['Light Armor'],
          weapons: ['Martial Weapons'],
          tools: ["Calligrapher's Supplies"],
          languages: ['Common', 'Draconic'],
          skills: ['arcana'],
          expertise: [],
          savingThrows: ['intelligence', 'wisdom'],
        },
        equipment: [
          {
            id: 'longbow',
            name: 'Longbow',
            type: 'R',
            quantity: 1,
            equipped: true,
            weaponCategory: 'martial',
            dmg1: '1d8',
            dmgType: 'P',
            properties: ['A'],
            range: '150/600 ft.',
          },
          {
            id: 'wand',
            name: 'Wand of Web',
            type: 'WD',
            quantity: 1,
            equipped: true,
            attuned: true,
            rarity: 'Uncommon',
          },
        ],
        currency: { cp: 1, sp: 2, ep: 3, gp: 42, pp: 5 },
        details: {
          alignment: 'Neutral Good',
          appearance: 'Ink-stained fingers and blue robes.',
          personalityTraits: 'Always asks one more question.',
          backstory: 'Studied a map written in starlight.',
        },
        spells: {
          spellProfiles: makeCharacterFixture().spells.spellProfiles.filter(
            (profile) => profile.type === 'special',
          ),
          spellSlots: { 1: { max: 4, used: 2 } },
        },
      })
      const fixture = makeManagedClassSpellFixtures()
      const owner = character.classProgression[0]
      character = authorManagedClassSpellFixture(character, fixture, [
        {
          owner,
          domain: 'class-cantrip',
          gain: 1,
          targets: [{ name: 'Fire Bolt', source: 'PHB' }],
        },
        {
          owner,
          domain: 'class-spellbook',
          gain: 1,
          targets: [{ name: 'Magic Missile', source: 'PHB', prepare: true }],
        },
      ])
      const classesData = parseClasses(
        JSON.parse(readFileSync(join(process.cwd(), 'data/class/class-wizard.json'), 'utf8')),
      ) as Class5e[]
      const spellsData: Spell5e[] = [
        {
          name: 'Fire Bolt',
          source: 'PHB',
          level: 0,
          school: 'V',
          time: [{ number: 1, unit: 'action' }],
          range: { type: 'point', distance: { type: 'feet', amount: 120 } },
          components: { v: true, s: true },
          duration: [{ type: 'instant' }],
        },
        {
          name: 'Magic Missile',
          source: 'PHB',
          level: 1,
          school: 'V',
          time: [{ number: 1, unit: 'action' }],
          range: { type: 'point', distance: { type: 'feet', amount: 120 } },
          components: { v: true, s: true },
          duration: [{ type: 'instant' }],
          meta: { ritual: true },
        },
      ]
      const viewModel = prepareViewModel(
        character,
        classesData,
        [],
        [],
        spellsData,
        {
          A: 'Ammunition',
        },
        fixture.lookups,
      )
      const map = mapCharacterSheetViewModel(viewModel, '2024-custom')

      expect(map.textFields.Text_61).toBe('Longbow')
      expect(map.textFields.Text_67).toBe('+6')
      expect(map.textFields.Text_73).toBe('1d8 + 3 Piercing')
      expect(map.textFields.Text_79).toBe('Ammunition')
      expect(map.textFields.Text_230).toBe('Intelligence')
      expect(map.textFields.Text_85).toBe('+4')
      expect(map.textFields.Text_86).toBe('15')
      expect(map.textFields.Text_87).toBe('+7')
      expect(map.textFields.Text_220).toBe('4')
      expect(map.checkboxFields.Checkbox_37).toBe(true)
      expect(map.checkboxFields.Checkbox_38).toBe(true)
      expect(map.checkboxFields.Checkbox_39).toBe(false)
      expect(map.textFields.Text_92).toBe('C')
      expect(map.textFields.Text_122).toBe('Fire Bolt')
      expect(map.textFields.Text_93).toBe('1')
      expect(map.textFields.Text_123).toBe('Magic Missile')
      expect(map.checkboxFields.Checkbox_63).toBe(true)
      expect(map.textFields.Text_88).toContain('Ink-stained fingers')
      expect(map.textFields.Text_89).toContain('Studied a map')
      expect(map.textFields.Text_90).toContain('Longbow')
      expect(map.textFields.Text_212).toBe('Wand of Web')
      expect(map.checkboxFields.Checkbox_151).toBe(true)
      expect(map.textFields.Text_218).toBe('42')
    },
  )

  test('2014 maps attacks, hit dice, defenses, armor details, and character history', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 5 }],
      hitDiceUsed: { 'fighter|phb': 2 },
      abilityScores: {
        strength: 16,
        dexterity: 14,
        constitution: 14,
        intelligence: 10,
        wisdom: 12,
        charisma: 8,
      },
      proficiencies: makeProficienciesFixture({
        armor: ['Heavy Armor', 'Shields'],
        weapons: ['Martial Weapons'],
        languages: ['Common'],
        savingThrows: ['strength', 'constitution'],
      }),
      equipment: [
        {
          id: 'sword',
          name: 'Longsword',
          type: 'M',
          quantity: 1,
          equipped: true,
          weaponCategory: 'martial',
          dmg1: '1d8',
          dmg2: '1d10',
          dmgType: 'S',
          properties: ['V', 'V|XPHB', 'L', 'H', 'LD'],
          weight: 3,
        },
        {
          id: 'plate',
          name: 'Plate Armor',
          type: 'HA',
          quantity: 1,
          equipped: true,
          armorType: 'heavy',
          ac: 18,
          weight: 65,
        },
        {
          id: 'shield',
          name: 'Shield',
          type: 'S',
          quantity: 1,
          equipped: true,
          armorType: 'shield',
          ac: 2,
          weight: 6,
        },
      ],
      manualEffects: [
        {
          id: 'manual-fire',
          label: 'Fire',
          source: { kind: 'manual', name: 'Manual defense' },
          target: { kind: 'damage-resistance', damageType: 'Fire' },
          operation: { kind: 'grant' },
        },
        {
          id: 'manual-poison',
          label: 'Poison',
          source: { kind: 'manual', name: 'Manual defense' },
          target: { kind: 'damage-immunity', damageType: 'Poison' },
          operation: { kind: 'grant' },
        },
        {
          id: 'manual-charmed',
          label: 'Charmed',
          source: { kind: 'manual', name: 'Manual defense' },
          target: { kind: 'condition-immunity', condition: 'Charmed' },
          operation: { kind: 'grant' },
        },
      ],
      details: {
        faith: 'Torm',
        lifestyle: 'Comfortable',
        appearance: 'A veteran with a broken nose.',
        backstory: 'Held the bridge at dawn.',
        faction: 'The Harpers',
        rank: 'Watcher',
      },
    })
    const classesData = [{ name: 'Fighter', source: 'PHB', hd: { faces: 10 } } as Class5e]
    const map = mapCharacterSheetViewModel(
      prepareViewModel(character, classesData, [], [], [], {
        V: 'Versatile',
        L: 'Light',
        H: 'Heavy',
        LD: 'Loading',
      }),
      '2014-custom',
    )

    expect(map.textFields['Attack.1.Weapon Selection']).toBe('Longsword')
    expect(map.textFields['Attack.1.To Hit']).toBe('+6')
    expect(map.textFields['Attack.1.Damage']).toBe('1d8 + 3')
    expect(map.textFields['Attack.1.Damage Type']).toBe('Slashing')
    expect(map.textFields['Attack.1.Description']).toBe('Versatile 1d10, Light, Heavy, Loading')
    expect(map.textFields['HD1 Level']).toBe('5')
    expect(map.textFields['HD1 Die']).toBe('d10')
    expect(map.textFields['HD1 Used']).toBe('2')
    expect(map.textFields['Resistance Damage Type 1']).toBe('Fire resistance')
    expect(map.textFields['Resistance Damage Type 2']).toBe('Poison immunity')
    expect(map.textFields['Resistance Damage Type 3']).toBe('Charmed condition immunity')
    expect(map.textFields['AC Armor Description']).toBe('Plate Armor')
    expect(map.textFields['AC Shield Bonus Description']).toBe('Shield')
    expect(map.textFields['Faith/Deity']).toBe('Torm')
    expect(map.textFields.Lifestyle).toBe('Comfortable')
    expect(map.textFields.Background_History).toContain('Held the bridge at dawn')
    expect(map.textFields['Background_Faction.Text']).toBe('The Harpers')
    expect(map.textFields['Background_FactionRank.Text']).toBe('Watcher')
  })

  test('projects active typed defensive effects without duplicating independent grants', () => {
    const character = makeCharacterFixture({
      manualEffects: [
        {
          id: 'effect-independent',
          label: 'Independent defense',
          source: { kind: 'manual', name: 'Independent adjustment' },
          target: { kind: 'damage-resistance', damageType: 'test damage' },
          operation: { kind: 'grant' },
        },
        {
          id: 'effect-active-duplicate',
          label: 'Duplicate defense',
          source: { kind: 'manual', name: 'Test adjustment' },
          target: { kind: 'damage-resistance', damageType: 'test damage' },
          operation: { kind: 'grant' },
        },
        {
          id: 'effect-active-immunity',
          label: 'Additional defense',
          source: { kind: 'manual', name: 'Test adjustment' },
          target: { kind: 'condition-immunity', condition: 'test condition' },
          operation: { kind: 'grant' },
        },
        {
          id: 'effect-suppressed',
          label: 'Suppressed defense',
          source: { kind: 'manual', name: 'Test adjustment' },
          target: { kind: 'damage-immunity', damageType: 'suppressed damage' },
          operation: { kind: 'grant' },
        },
      ],
      suppressedEffectIds: ['effect-suppressed'],
    })

    const viewModel = prepareViewModel(character)

    expect(viewModel.defensiveTraits).toEqual([
      'test damage resistance',
      'test condition condition immunity',
    ])
  })

  test('projects regular, bonus, and class-owned feats through one ordered PDF list', () => {
    const regularFeat = {
      id: 'feat-regular',
      name: 'Regular Test Feat',
      source: 'TEST',
      description: 'Regular selection.',
    }
    const bonusFeat = {
      id: 'feat-bonus',
      name: 'Bonus Test Feat',
      source: 'TEST',
      description: 'Bonus selection.',
    }
    const classFeat = {
      id: 'feat-class',
      name: 'Class Test Feat',
      source: 'TEST',
      description: 'Class-owned selection.',
    }
    const viewModel = prepareViewModel(
      makeCharacterFixture({
        feats: [regularFeat],
        specialFeats: [bonusFeat],
        classFeatChoices: [
          {
            id: 'class-choice',
            className: 'Test Class',
            classSource: 'TEST',
            progressionName: 'Test Progression',
            categories: [],
            feats: [classFeat],
          },
        ],
      }),
    )
    const map = mapCharacterSheetViewModel(viewModel, '2014-custom')

    expect(viewModel.feats.map((feat) => feat.id)).toEqual([
      'feat-regular',
      'feat-bonus',
      'feat-class',
    ])
    expect(map.textFields['Feat Name 1']).toBe('Regular Test Feat')
    expect(map.textFields['Feat Name 2']).toBe('Bonus Test Feat')
    expect(map.textFields['Feat Name 3']).toBe('Class Test Feat')
  })

  test('2014 official limits long sections and writes readable, bounded text appearances', async () => {
    const viewModel = prepareViewModel(makeCharacterFixture())
    viewModel.equipmentSummary = Array.from(
      { length: 50 },
      (_, index) => `Equipment item ${index + 1}`,
    ).join('\n')
    viewModel.featuresSummary = 'A detailed class feature. '.repeat(50)
    viewModel.featsSummary = 'Alert: Always ready.'
    viewModel.racialTraitsSummary = 'A detailed ancestry trait. '.repeat(60)
    viewModel.magicItems = Array.from({ length: 60 }, (_, index) => ({
      name: `Treasure ${index + 1}`,
    })) as typeof viewModel.magicItems

    const map = mapCharacterSheetViewModel(viewModel, '2014-official')
    for (const [name, limit] of Object.entries(OFFICIAL_2014_SECTION_LIMITS)) {
      expect(map.textFields[name].length).toBeLessThanOrEqual(limit)
      expect(map.textFields[name]).toMatch(/\.\.\.$/)
    }
    expect(map.textFields['Feat+Traits']).toContain('Alert: Always ready.')
    expect(
      map.textFields.Equipment.split('\n')
        .slice(-1)[0]
        ?.replace(/\.\.\.$/, ''),
    ).toMatch(/^Equipment item \d+$/)

    const templateBytes = new Uint8Array(
      readFileSync(join(process.cwd(), 'scripts/pdf-sources/2014_Official_Character_Sheet.pdf')),
    )
    const filledBytes = await fillCharacterSheetPdf(templateBytes, map, {
      templateId: '2014-official',
    })
    const filledForm = (await PDFDocument.load(filledBytes)).getForm()
    for (const name of Object.keys(OFFICIAL_2014_SECTION_LIMITS)) {
      const field = filledForm.getTextField(name)
      expect(field.getText()).toBe(map.textFields[name])
      expect(field.getMaxLength()).toBeUndefined()
    }
    for (const [name, min, max] of [
      ['ST Strength', 7, 7],
      ['Acrobatics', 7, 7],
      ['HPMax', 9, 9],
      ['Equipment', 7.5, 9],
      ['Features and Traits', 8, 10],
      ['Feat+Traits', 8, 10],
      ['Treasure', 9, 11],
    ] as const) {
      const field = filledForm.getTextField(name)
      const appearance = field.acroField.dict.get(PDFName.of('DA')) as unknown as {
        decodeText: () => string
      }
      const fontSize = Number(appearance.decodeText().match(/([\d.]+)\s+Tf/)?.[1])
      expect(fontSize).toBeGreaterThanOrEqual(min)
      expect(fontSize).toBeLessThanOrEqual(max)
    }
  }, 90_000)

  test('2024 official aligns printed controls and keeps small numeric fields legible', async () => {
    const templateBytes = new Uint8Array(
      readFileSync(join(process.cwd(), 'public/pdf/official-2024.pdf')),
    )
    const template = await PDFDocument.load(templateBytes)
    const armor = template.getForm().getCheckBox('Checkbox_33').acroField.getWidgets()[0]
    expect(armor.getRectangle().x + armor.getRectangle().width / 2).toBeCloseTo(62.9, 1)
    const death = template.getForm().getCheckBox('Checkbox_2').acroField.getWidgets()[0]
    expect(death.getRectangle().y).toBeGreaterThan(726)
    const form = template.getForm()
    expect(form.getTextField('Text_9').getAlignment()).toBe(TextAlignment.Center)
    expect(form.getTextField('Text_8').acroField.getWidgets()[0].getRectangle().y).toBeLessThan(723)
    expect(form.getTextField('Text_16').acroField.getWidgets()[0].getRectangle().y).toBeGreaterThan(
      626,
    )
    expect(
      form.getTextField('Text_215').acroField.getWidgets()[0].getRectangle().height,
    ).toBeGreaterThan(14)
    expect(
      form.getCheckBox('Checkbox_8').acroField.getWidgets()[0].getRectangle().y,
    ).toBeGreaterThan(505)
    expect(form.getCheckBox('Checkbox_10').acroField.getWidgets()[0].getRectangle().y).toBeLessThan(
      388,
    )
    expect(form.getCheckBox('Checkbox_32').acroField.getWidgets()[0].getRectangle().x).toBeLessThan(
      54,
    )
    expect(form.getCheckBox('Checkbox_57').acroField.getWidgets()[0].getRectangle().x).toBeLessThan(
      367,
    )
    expect(form.getCheckBox('Checkbox_62').acroField.getWidgets()[0].getRectangle().y).toBeLessThan(
      567,
    )
    const checkboxY = (id: number) =>
      form.getCheckBox(`Checkbox_${id}`).acroField.getWidgets()[0].getRectangle().y
    expect(checkboxY(11)).toBeLessThan(369) // Dexterity skills
    expect(checkboxY(14)).toBeLessThan(390) // Wisdom skills
    expect(checkboxY(25)).toBeLessThan(217) // Charisma skills
    expect(checkboxY(32)).toBeLessThan(179.5) // Heroic Inspiration
    expect(checkboxY(36)).toBeGreaterThan(122) // Shield training
    expect(checkboxY(62)).toBeGreaterThan(565.8) // Top third of spells
    expect(checkboxY(104)).toBeCloseTo(294.1, 1) // Middle third remains centered
    expect(checkboxY(148)).toBeLessThan(23) // Bottom third of spells
    for (let row = 0; row < 30; row += 1) {
      // Centers measured from the evenly spaced diamonds in the official artwork.
      const printedDiamondY = 588.96 - row * 19.44
      for (let column = 0; column < 3; column += 1) {
        const widget = form
          .getCheckBox(`Checkbox_${59 + row * 3 + column}`)
          .acroField.getWidgets()[0]
          .getRectangle()
        expect(Math.abs(widget.y + widget.height / 2 - printedDiamondY)).toBeLessThan(0.75)
      }
    }
    for (const [name, minimumHeight] of [
      ['Text_1', 16], // Name
      ['Text_6', 16], // Level
      ['Text_8', 16], // Armor Class
      ['Text_9', 16], // Current HP
      ['Text_12', 16], // Spent Hit Dice
      ['Text_25', 18], // Ability score
    ] as const) {
      const widget = template.getForm().getTextField(name).acroField.getWidgets()[0]
      expect(widget.getRectangle().height).toBeGreaterThan(minimumHeight)
      expect(widget.getAppearanceCharacteristics()?.getBackgroundColor()).toBeUndefined()
    }

    const fields = buildCharacterSheetFieldMap(makeCharacterFixture(), '2024-official')
    fields.textFields.Text_1 = 'Full-Coverage Test Character (2024)'
    fields.textFields.Text_7 = '355000'
    fields.textFields.Text_8 = '24'
    fields.textFields.Text_9 = '121'
    fields.textFields.Text_31 = '+17'
    fields.textFields.Text_90 = Array.from({ length: 80 }, (_, index) => `Item ${index + 1}`).join(
      '\n',
    )
    fields.textFields.Text_218 = '12450'
    fields.checkboxFields.Checkbox_2 = true
    fields.checkboxFields.Checkbox_33 = true
    const filled = (
      await PDFDocument.load(
        await fillCharacterSheetPdf(templateBytes, fields, { templateId: '2024-official' }),
      )
    ).getForm()

    for (const name of ['Text_1', 'Text_7', 'Text_8', 'Text_9', 'Text_31', 'Text_218', 'Text_90']) {
      const field = filled.getTextField(name)
      const bounds = getOfficial2024FontBounds(name)
      expect(bounds).not.toBeNull()
      const appearance = field.acroField.dict.get(PDFName.of('DA')) as unknown as {
        decodeText: () => string
      }
      const fontSize = Number(appearance.decodeText().match(/([\d.]+)\s+Tf/)?.[1])
      expect(fontSize).toBeGreaterThanOrEqual(bounds!.min)
      expect(fontSize).toBeLessThanOrEqual(bounds!.max)
    }
    expect(filled.getTextField('Text_7').getText()).toBe('355000')
    expect(filled.getTextField('Text_31').getText()).toBe('+17')
    expect(filled.getTextField('Text_218').getText()).toBe('12450')
    expect(filled.getTextField('Text_90').getText()).toMatch(/\.\.\.$/)
    expect(filled.getCheckBox('Checkbox_2').isChecked()).toBe(true)
    expect(filled.getCheckBox('Checkbox_33').isChecked()).toBe(true)
  }, 90_000)

  test.each([
    '2014-official',
    '2014-custom',
    '2024-official',
    '2024-custom',
  ] as const)('%s mapping only targets fields present in the shipped template', async (templateId) => {
    const equipment = Array.from({ length: 90 }, (_, index) => ({
      id: `item-${index}`,
      name: `Item ${index + 1}`,
      type: index < 5 ? 'WO' : 'G',
      quantity: 1,
      equipped: false,
      attuned: index < 3,
      rarity: index < 5 ? 'Uncommon' : undefined,
    }))
    const map = buildCharacterSheetFieldMap(makeCharacterFixture({ equipment }), templateId)
    const templateBytes = new Uint8Array(sourceTemplateBytes(templateId))
    const template = await PDFDocument.load(templateBytes)
    const fieldNames = new Set(
      template
        .getForm()
        .getFields()
        .map((field) => field.getName()),
    )

    expect(Object.keys(map.textFields).filter((name) => !fieldNames.has(name))).toEqual([])
    expect(Object.keys(map.checkboxFields).filter((name) => !fieldNames.has(name))).toEqual([])
    if (templateId.startsWith('2024')) {
      expect(Object.keys(map.textFields)).toHaveLength(templateId === '2024-official' ? 260 : 230)
      expect(Object.keys(map.checkboxFields)).toHaveLength(151)
    }
  }, 90_000)
})
