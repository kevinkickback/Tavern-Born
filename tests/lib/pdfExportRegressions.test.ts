// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  decodePDFRawStream,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
  TextAlignment,
} from '@cantoo/pdf-lib'
import { describe, expect, test } from 'vitest'
import { buildClassLookup, buildRaceLookup, buildSpellLookup } from '@/lib/5etools/lookups'
import { parseClasses, parseSpells } from '@/lib/5etools/parsers'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { createEmptyCharacter } from '@/lib/character/createCharacter'
import {
  getOfficial2014SpellPages,
  OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL,
} from '@/lib/pdf/characterSheetMapping2014Official'
import { buildCharacterSheetFieldMap } from '@/lib/pdf/characterSheetPdf'
import { createCharacterSheetViewModel } from '@/lib/pdf/characterSheetViewModel'
import { getPdfExportPreflight, getPdfPreviewNotes } from '@/lib/pdf/exportPreflight'
import { fillCharacterSheetPdf } from '@/lib/pdf/pdfFormAdapter'
import { planSheetContent } from '@/lib/pdf/sheetContent'
import type { Class5e, Race5e, Spell5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import {
  authorManagedClassSpellFixture,
  makeManagedClassSpellFixtures,
} from '../fixtures/managedClassSpellFixtures'
import {
  createCurrentCharacterSheetViewModel,
  generateTestCharacterSheet,
  sourceTemplateBytes,
} from '../fixtures/pdfTemplates'

const json = (path: string) => JSON.parse(readFileSync(join(process.cwd(), path), 'utf8'))
const classPaths = ['wizard', 'warlock', 'fighter', 'cleric'].map(
  (name) => `data/class/class-${name}.json`,
)
const spellPaths = ['phb', 'xphb'].map((name) => `data/spells/spells-${name}.json`)
const hasCorpus = [...classPaths, ...spellPaths].every(existsSync)
const classes = hasCorpus ? classPaths.flatMap((path) => parseClasses(json(path))) : []
const spells = hasCorpus ? spellPaths.flatMap((path) => parseSpells(json(path))) : []
const managedFixture = makeManagedClassSpellFixtures()
const lookups = {
  ...managedFixture.lookups,
  classesByKey: buildClassLookup(classes as Class5e[]),
  spellsByKey: buildSpellLookup(spells as Spell5e[]),
}
const templateBytes = sourceTemplateBytes

describe.runIf(hasCorpus)('PDF export review regressions', () => {
  test.each([
    30, 120,
  ])('official 2014 preserves and visibly fits a walking speed of %s ft', async (speed) => {
    const vm = createCurrentCharacterSheetViewModel(
      createEmptyCharacter({
        movement: { speeds: { walk: speed }, source: { kind: 'manual', name: 'Speed regression' } },
      }),
      {},
    )
    const map = buildCharacterSheetFieldMap(vm, '2014-official')
    expect(map.textFields.Speed).toBe(`${speed} ft`)
    const saved = await PDFDocument.load(
      await fillCharacterSheetPdf(templateBytes('2014-official'), map, {
        templateId: '2014-official',
      }),
    )
    const field = saved.getForm().getTextField('Speed')
    expect(field.getText()).toBe(`${speed} ft`)
    const widget = field.acroField.getWidgets()[0]
    const stream = saved.context.lookup(widget.getAppearances()?.normal)
    expect(stream).toBeInstanceOf(PDFRawStream)
    const operators = new TextDecoder().decode(decodePDFRawStream(stream as PDFRawStream).decode())
    const fontSize = Number(/([\d.]+) Tf/u.exec(operators)?.[1])
    expect(fontSize).toBeGreaterThanOrEqual(9)
    expect(fontSize).toBeLessThanOrEqual(18)
    const font = await saved.embedFont(StandardFonts.Helvetica)
    expect(font.widthOfTextAtSize(`${speed} ft`, fontSize)).toBeLessThan(
      widget.getRectangle().width - 2,
    )
  }, 30_000)

  test.each([
    [undefined, 1],
    ['Eldritch Knight', 2],
  ] as const)('adds a page only when the second class can cast (%s)', (subclass, count) => {
    const character = createEmptyCharacter({
      classProgression: [
        { name: 'Wizard', source: 'PHB', levels: 3 },
        {
          name: 'Fighter',
          source: 'PHB',
          levels: 3,
          subclass,
          subclassSource: subclass ? 'PHB' : undefined,
        },
      ],
    })
    const vm = createCurrentCharacterSheetViewModel(character, lookups)
    expect(getOfficial2014SpellPages(vm)).toHaveLength(count)
    expect(getOfficial2014SpellPages(vm).map((page) => page.detail?.sourceName)).toEqual(
      count === 1 ? ['Wizard'] : ['Wizard', 'Fighter'],
    )
  })

  test('official 2014 saves independent editable pages for each caster, with separate preparation and slot pools', async () => {
    let character = createEmptyCharacter({
      name: 'Multiclass PDF Test',
      classProgression: [
        { name: 'Wizard', source: 'PHB', levels: 3 },
        { name: 'Cleric', source: 'PHB', levels: 3 },
        { name: 'Warlock', source: 'PHB', levels: 3 },
      ],
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 18,
        wisdom: 16,
        charisma: 14,
      },
    })
    character = authorManagedClassSpellFixture(
      character,
      managedFixture,
      [
        {
          owner: character.classProgression[0],
          domain: 'class-spellbook',
          gain: 1,
          targets: [
            { name: 'Detect Magic', source: 'PHB', prepare: true },
            { name: 'Shield', source: 'PHB' },
          ],
        },
        {
          owner: character.classProgression[2],
          domain: 'class-known',
          gain: 1,
          policy: 'ignore-class-list',
          targets: [{ name: 'Detect Magic', source: 'PHB' }],
        },
      ],
      [{ profileId: 'class:Cleric|PHB', reference: 'Detect Magic|PHB' }],
    )
    const race = parseRaces({
      race: [{ name: 'Elf', source: 'PHB', additionalSpells: [{ known: { _: ['light|PHB#c'] } }] }],
    })[0] as Race5e
    character = buildInitialCharacter(
      {
        initial: character,
        race,
      },
      new Map(),
      () => [],
    )
    characterPersistenceSchema.parse(character)
    character.spells.spellSlots = { 1: { max: 99, used: 1 } }
    character.spells.pactSpellSlots = { 2: { max: 99, used: 1 } }
    const before = structuredClone(character)
    const vm = createCharacterSheetViewModel(character, lookups, {
      ...managedFixture.lookups,
      racesByKey: buildRaceLookup([race]),
    })
    const saved = await PDFDocument.load(await generateTestCharacterSheet(vm, '2014-official'))
    expect(saved.getPageCount()).toBe(6)
    const form = saved.getForm()
    const prefixes = ['', 'SpellPage2__', 'SpellPage3__']
    const expectedHeaders = ['Wizard', 'Cleric', 'Warlock (Pact Magic)']
    for (const [index, prefix] of prefixes.entries()) {
      expect(form.getTextField(`${prefix}Spellcasting Class 2`).getText()).toBe(
        expectedHeaders[index],
      )
      expect(form.getTextField(`${prefix}SpellcastingAbility 2`).getText()).toBe(
        ['Intelligence', 'Wisdom', 'Charisma'][index],
      )
      expect(form.getTextField(`${prefix}SpellSaveDC  2`).getText()).toBe(['16', '15', '14'][index])
      expect(form.getTextField(`${prefix}SpellAtkBonus 2`).getText()).toBe(
        ['+8', '+7', '+6'][index],
      )
      const spell = form.getTextField(`${prefix}${OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[1][0]}`)
      expect(spell.getText()).toBe('Detect Magic')
      expect(form.getCheckBox(`${prefix}Check Box 251`).isChecked()).toBe(true)
      expect(spell.acroField.getWidgets()[0].P()).toEqual(saved.getPage(index + 2).ref)
      expect(
        saved
          .getPage(index + 2)
          .node.Annots()
          ?.asArray(),
      ).toContainEqual(spell.ref)
      expect(spell.isReadOnly()).toBe(false)
      expect(form.getTextField(`${prefix}SlotsTotal 19`).getText() ?? '').toBe(index < 2 ? '4' : '')
      expect(form.getTextField(`${prefix}SlotsRemaining 19`).getText() ?? '').toBe(
        index < 2 ? '1' : '',
      )
      expect(form.getTextField(`${prefix}SlotsTotal 20`).getText()).toBe(index < 2 ? '3' : '2')
      expect(form.getTextField(`${prefix}SlotsRemaining 20`).getText()).toBe(index < 2 ? '0' : '1')
      expect(
        form.getTextField(`${prefix}${OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[0][0]}`).getText() ?? '',
      ).toBe('')
    }
    expect(form.getCheckBox('Check Box 309').isChecked()).toBe(false)
    expect(form.getTextField('SpellPage4__Spellcasting Class 2').getText()).toBe('Elf')
    expect(
      form.getTextField('SpellPage4__' + OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[0][0]).getText(),
    ).toBe('Light')
    expect(form.getTextField('SpellPage4__SpellSaveDC  2').getText() ?? '').toBe('')
    expect(form.getTextField('SpellPage4__SlotsTotal 19').getText() ?? '').toBe('')
    expect(form.getTextField('SpellPage4__SlotsRemaining 19').getText() ?? '').toBe('')
    form
      .getTextField(`SpellPage2__${OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[1][0]}`)
      .setText('Edited Cleric spell')
    const reopened = (await PDFDocument.load(await saved.save())).getForm()
    expect(reopened.getTextField(OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[1][0]).getText()).toBe(
      'Detect Magic',
    )
    expect(
      reopened.getTextField(`SpellPage2__${OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[1][0]}`).getText(),
    ).toBe('Edited Cleric spell')
    expect(new Set(form.getFields().map((field) => field.getName())).size).toBe(
      form.getFields().length,
    )
    expect(
      getPdfExportPreflight('2014-official', vm, null, []).issues.some(
        (issue) => issue.id === 'unsupported:pact-slots',
      ),
    ).toBe(false)
    expect(character).toEqual(before)
  }, 30_000)

  test('official 2014 checks per-caster spell capacity instead of a combined list', () => {
    const vm = createCurrentCharacterSheetViewModel(
      createEmptyCharacter({
        classProgression: [
          { name: 'Wizard', source: 'PHB', levels: 3 },
          { name: 'Cleric', source: 'PHB', levels: 3 },
        ],
      }),
      lookups,
    )
    const row = {
      name: 'Spell',
      level: '1',
      prepared: true,
      castingTimeAndDuration: '',
      castingTime: '',
      duration: '',
      range: '',
      components: '',
      notes: '',
      concentration: false,
      ritual: false,
      material: false,
    }
    vm.spellcastingPages.forEach((page) => {
      page.spellRows = Array.from({ length: 10 }, () => ({ ...row }))
    })
    vm.spellRows = vm.spellcastingPages.flatMap((page) => page.spellRows)
    expect(
      getPdfExportPreflight('2014-official', vm, null, []).issues.some((issue) =>
        issue.id.startsWith('capacity:spells'),
      ),
    ).toBe(false)
    vm.spellcastingPages[1].spellRows.push(row, row, row)
    expect(getPdfExportPreflight('2014-official', vm, null, []).issues).toContainEqual(
      expect.objectContaining({
        id: 'capacity:spells-level-1-page-2',
        title: 'Cleric: Level 1 spells exceed this template',
      }),
    )
  })

  test('official 2014 uses portable dots for all checkbox states and retains inspiration X', async () => {
    const vm = createCurrentCharacterSheetViewModel(
      createEmptyCharacter({ inspiration: true }),
      lookups,
    )
    const saved = await PDFDocument.load(
      await generateTestCharacterSheet(vm, '2014-official', {
        pages: { spells: true },
      }),
    )
    expect(saved.getPageCount()).toBe(3)
    expect(saved.getForm().getTextField('Inspiration').getText()).toBe('X')
    for (const field of saved.getForm().getFields()) {
      if (!(field instanceof PDFCheckBox)) continue
      for (const widget of field.acroField.getWidgets()) {
        const normal = widget.getAppearances()?.normal
        expect(normal).toBeInstanceOf(PDFDict)
        const onValue = field.acroField.getOnValue()
        expect(onValue).toBeDefined()
        const on = saved.context.lookup((normal as PDFDict).get(onValue!)) as PDFRawStream
        const off = saved.context.lookup((normal as PDFDict).get(PDFName.of('Off'))) as PDFRawStream
        const operators = new TextDecoder().decode(decodePDFRawStream(on).decode())
        expect(operators).toContain(' c\n')
        expect(operators).toContain('f\n')
        expect(operators).not.toContain('BT')
        expect(decodePDFRawStream(off).decode()).toHaveLength(0)
      }
    }
  }, 30_000)

  test('official 2014 embeds the selected custom organization image inside its page-two box', async () => {
    const character = createEmptyCharacter()
    character.details.organizationSelectionKey = '__custom__'
    character.details.organizationCustomImage = `data:image/png;base64,${readFileSync(join(process.cwd(), 'public/assets/images/ui/logo.png')).toString('base64')}`
    const vm = createCurrentCharacterSheetViewModel(character, lookups)
    expect(vm.organizationImage).toBe(character.details.organizationCustomImage)
    const saved = await PDFDocument.load(await generateTestCharacterSheet(vm, '2014-official'))
    const widget = saved.getForm().getButton('Faction Symbol Image').acroField.getWidgets()[0]
    expect(widget.P()).toEqual(saved.getPage(1).ref)
    expect(widget.getRectangle().width).toBe(0)
    const objects = saved.getPage(1).node.Resources()?.lookup(PDFName.of('XObject'), PDFDict)
    expect(
      objects?.values().some((ref) => {
        const object = saved.context.lookup(ref)
        return (
          object instanceof PDFRawStream &&
          object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image'
        )
      }),
    ).toBe(true)
  }, 30_000)

  test.each([
    ['PHB', 5, 4, 3, 2],
    ['XPHB', 5, 4, 3, 2],
    ['PHB', 1, 2, 0, 0],
  ] as const)('derives %s level %i slots without persisting maxima', (source, levels, first, second, third) => {
    const character = createEmptyCharacter({
      classProgression: [{ name: 'Wizard', source, levels }],
    })
    character.spells.spellSlots = { 1: { max: 99, used: 1 }, 2: { max: 99, used: 99 } }
    const before = structuredClone(character)
    const vm = createCurrentCharacterSheetViewModel(character, lookups)
    for (const id of ['2014-official', '2024-official', '2024-custom'] as const) {
      const fields = buildCharacterSheetFieldMap(vm, id)
      const names =
        id === '2014-official'
          ? ['SlotsTotal 19', 'SlotsTotal 20', 'SlotsTotal 21']
          : ['Text_220', 'Text_221', 'Text_222']
      expect(names.map((name) => fields.textFields[name])).toEqual(
        [first, second, third].map((n) => (n ? String(n) : '')),
      )
      if (id === '2014-official') {
        expect(fields.textFields['SlotsRemaining 19']).toBe('1')
        expect(fields.textFields['SlotsRemaining 20']).toBe(second ? String(second) : '')
      } else {
        expect(fields.checkboxFields.Checkbox_37).toBe(true)
        expect(fields.checkboxFields.Checkbox_38).toBe(false)
      }
    }
    expect(character).toEqual(before)
  })

  test('fresh characters derive slots and mixed casters keep Pact Magic separate', async () => {
    const character = createEmptyCharacter({
      name: 'Combined Spell Slots',
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 5 }],
    })
    expect(
      buildCharacterSheetFieldMap(
        createCurrentCharacterSheetViewModel(character, lookups),
        '2014-official',
      ).textFields['SlotsTotal 21'],
    ).toBe('2')
    character.classProgression = [
      { name: 'Wizard', source: 'PHB', levels: 3 },
      { name: 'Warlock', source: 'PHB', levels: 3 },
    ]
    const caster = authorManagedClassSpellFixture(character, managedFixture, [
      {
        owner: character.classProgression[0],
        domain: 'class-spellbook',
        gain: 1,
        targets: [{ name: 'Magic Missile', source: 'PHB', prepare: true }],
      },
      {
        owner: character.classProgression[1],
        domain: 'class-known',
        gain: 1,
        targets: [{ name: 'Hellish Rebuke', source: 'PHB' }],
      },
    ])
    caster.spells.spellSlots = { 2: { max: 99, used: 2 } }
    caster.spells.pactSpellSlots = { 2: { max: 99, used: 1 } }
    const vm = createCharacterSheetViewModel(caster, lookups, managedFixture.lookups)
    expect(vm.spellRows.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['Hellish Rebuke', 'Magic Missile']),
    )
    expect(vm.spellSlots.mergedPactWithUsage[2]).toMatchObject({ max: 2, used: 1 })
    expect(getPdfExportPreflight('2024-official', vm, null, []).issues).toContainEqual(
      expect.objectContaining({
        id: 'unsupported:pact-slots',
        detail: expect.stringContaining('2 total, 1 expended'),
      }),
    )

    const text = { spellLayout: 'combined', combinedSpellcastingAbility: 'charisma' } as const
    const pages = { notes: false }
    await generateTestCharacterSheet(vm, '2024-official', {
      pages,
      onReport: (report) => {
        expect(report.omitted).toContainEqual(
          expect.objectContaining({ id: 'unsupported:pact-slots' }),
        )
        const preflight = getPdfExportPreflight(
          '2024-official',
          vm,
          null,
          [],
          {},
          [],
          pages,
          report,
        )
        expect(
          getPdfPreviewNotes(preflight).filter(({ id }) => id === 'unsupported:pact-slots'),
        ).toEqual([
          expect.objectContaining({
            title: 'Track Pact Magic slots separately',
            detail: expect.stringContaining('2 total, 1 expended'),
          }),
        ])
      },
    })
    for (const template of [
      '2014-official',
      '2014-custom',
      '2024-official',
      '2024-custom',
    ] as const) {
      const planned = planSheetContent(vm, template, {}, pages, text).viewModel
      const doc = await PDFDocument.load(
        await generateTestCharacterSheet(vm, template, {
          pages,
          text,
          onReport: (report) => {
            expect(report.notesPageCount).toBe(0)
            const preflight = getPdfExportPreflight(
              template,
              vm,
              null,
              [],
              {},
              [],
              pages,
              report,
              planned,
            )
            expect(getPdfPreviewNotes(preflight).map((issue) => issue.id)).not.toContain(
              'unsupported:pact-slots',
            )
          },
        }),
      )
      const is2014 = template.startsWith('2014')
      const prefix = template === '2014-custom' ? 'WotC__' : ''
      const spellPage = template === '2014-custom' ? 4 : is2014 ? 2 : 1
      expect(doc.getPageCount()).toBe(spellPage + 1)
      const form = doc.getForm()
      const pact = form.getTextField('Pact Magic Level 2 Expended')
      expect(pact.getText()).toBe('1')
      expect(pact.isReadOnly()).toBe(false)
      expect(pact.acroField.getWidgets()[0].P()).toEqual(doc.getPage(spellPage).ref)
      expect(pact.acroField.getWidgets()[0].getAppearances()?.normal).toBeTruthy()
      const appearance = pact.acroField.getDefaultAppearance() ?? ''
      const fontName = /\/(\S+)\s+[\d.]+\s+Tf/u.exec(appearance)?.[1]
      const formFonts = form.acroForm.dict
        .lookup(PDFName.of('DR'), PDFDict)
        .lookup(PDFName.of('Font'), PDFDict)
      expect(fontName).toBeTruthy()
      expect(formFonts.has(PDFName.of(fontName!))).toBe(true)

      const spells = is2014
        ? OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[1].map((field) =>
            form.getTextField(prefix + field).getText(),
          )
        : [form.getTextField('Text_122').getText(), form.getTextField('Text_123').getText()]
      expect(spells).toEqual(expect.arrayContaining(['Hellish Rebuke', 'Magic Missile']))
      if (is2014) {
        expect(form.getTextField(`${prefix}Spellcasting Class 2`).getText()).toBe('Warlock')
        expect(form.getTextField(`${prefix}SpellcastingAbility 2`).getText()).toBe('Charisma')
        expect(form.getTextField(`${prefix}SlotsTotal 19`).getText()).toBe('4')
        expect(form.getTextField(`${prefix}SlotsTotal 20`).getText()).toBe('2')
        expect(form.getTextField(`${prefix}SlotsRemaining 20`).getText()).toBe('2')
      } else {
        expect(form.getTextField('Text_230').getText()).toBe('Charisma')
        expect(form.getTextField('Text_221').getText()).toBe('2')
        expect(form.getCheckBox('Checkbox_41').isChecked()).toBe(true)
        expect(form.getCheckBox('Checkbox_42').isChecked()).toBe(true)
        expect(form.getCheckBox('Checkbox_43').isChecked()).toBe(false)
      }
    }
    const withoutSpells = await PDFDocument.load(
      await generateTestCharacterSheet(vm, '2014-official', {
        text,
        pages: { spells: false, notes: false },
      }),
    )
    expect(withoutSpells.getPageCount()).toBe(2)
    expect(withoutSpells.getForm().getFieldMaybe('Pact Magic Level 2 Expended')).toBeUndefined()
  }, 30_000)

  test('combined 2024 tracks all four expended Pact Magic slots for a high-level Warlock', async () => {
    const character = createEmptyCharacter({
      classProgression: [{ name: 'Warlock', source: 'PHB', levels: 17 }],
    })
    character.spells.pactSpellSlots = { 5: { max: 99, used: 4 } }
    const vm = createCurrentCharacterSheetViewModel(character, lookups)
    expect(vm.spellSlots.mergedPactWithUsage[5]).toMatchObject({ max: 4, used: 4 })
    const doc = await PDFDocument.load(
      await generateTestCharacterSheet(vm, '2024-official', {
        text: { spellLayout: 'combined' },
        pages: { notes: false },
      }),
    )
    const form = doc.getForm()
    expect(form.getTextField('Text_224').getText()).toBeFalsy()
    expect(form.getTextField('Pact Magic Level 5 Expended').getText()).toBe('4')
  })

  test('maps distinct printing rows and preparation flags and warns per level', () => {
    const known = [
      'Alarm',
      'Burning Hands',
      'Charm Person',
      'Color Spray',
      'Comprehend Languages',
      'Detect Magic',
      'Disguise Self',
      'Expeditious Retreat',
      'False Life',
      'Feather Fall',
      'Find Familiar',
      'Fog Cloud',
      'Grease',
    ].map((name) => `${name}|PHB`)
    const vm = createCurrentCharacterSheetViewModel(createEmptyCharacter(), lookups)
    // This is a mapper boundary: distinct printed rows need no fabricated character ownership.
    vm.spellRows = [known[0], 'Alarm|XPHB', ...known.slice(1)].map((reference) => ({
      id: reference,
      name: reference.split('|')[0],
      level: '1',
      prepared: reference === 'Alarm|PHB' || reference === 'Burning Hands|PHB',
      castingTimeAndDuration: '',
      castingTime: '',
      duration: '',
      range: '',
      components: '',
      notes: '',
      concentration: false,
      ritual: false,
      material: false,
    }))
    const map = buildCharacterSheetFieldMap(vm, '2014-official')
    expect(
      OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL[1].slice(0, 4).map((field) => map.textFields[field]),
    ).toEqual(['Alarm', 'Alarm', 'Burning Hands', 'Charm Person'])
    expect(map.checkboxFields['Check Box 251']).toBe(true)
    expect(map.checkboxFields['Check Box 309']).toBe(false)
    expect(map.checkboxFields['Check Box 3010']).toBe(true)
    expect(map.checkboxFields['Check Box 3011']).toBe(false)
    expect(getPdfExportPreflight('2014-official', vm, null, []).issues).toContainEqual(
      expect.objectContaining({
        id: 'capacity:spells-level-1',
        detail: expect.stringContaining('room for 12'),
      }),
    )
  })

  test('every prepared circle is checked beside its actual saved spell row', async () => {
    const vm = createCurrentCharacterSheetViewModel(createEmptyCharacter(), lookups)
    vm.spellRows = OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL.flatMap((fields, level) =>
      fields.map((_, index) => ({
        name: `Spell ${level}-${index}`,
        level: level ? String(level) : 'C',
        prepared: index % 2 === 0,
        castingTimeAndDuration: '',
        castingTime: '',
        duration: '',
        range: '',
        components: '',
        notes: '',
        concentration: false,
        ritual: false,
        material: false,
      })),
    )
    const saved = await PDFDocument.load(await generateTestCharacterSheet(vm, '2014-official'))
    const form = saved.getForm()
    const circles = form.getFields().filter((field) => field instanceof PDFCheckBox)
    OFFICIAL_2014_SPELL_FIELDS_BY_LEVEL.forEach((fields, level) => {
      fields.forEach((name, index) => {
        const field = form.getTextField(name)
        const expected = vm.spellRows
          .filter((row) => row.level === (level ? String(level) : 'C'))
          .sort((a, b) => Number(b.prepared) - Number(a.prepared))[index]
        expect(field.getText()).toBe(expected.name)
        if (!level) return
        const rect = field.acroField.getWidgets()[0].getRectangle()
        const circle = circles.find((checkbox) => {
          const box = checkbox.acroField.getWidgets()[0].getRectangle()
          return (
            Math.abs(box.y + box.height / 2 - rect.y - rect.height / 2) < 4 &&
            box.x < rect.x &&
            rect.x - box.x < 20
          )
        })
        expect(circle?.isChecked()).toBe(expected.prepared)
      })
    })
  }, 30_000)

  test.each([
    '2014-official',
    '2024-official',
  ] as const)('%s preserves visible weapon damage in the saved appearance', async (id) => {
    const vm = createCurrentCharacterSheetViewModel(createEmptyCharacter(), lookups)
    vm.weaponRows = [
      {
        name: 'Longsword',
        attackBonus: '+3',
        damage: '1d8 + 1',
        damageType: 'Slashing',
        range: '',
        notes: 'V, Versatile 1d10',
        description: '',
      },
    ]
    const map = buildCharacterSheetFieldMap(vm, id)
    const name = id === '2014-official' ? 'Wpn1 Damage' : 'Text_76'
    const expected = id === '2014-official' ? '1d8 + 1 Slash.' : '1d6 + 1 Bludgeoning'
    if (id === '2014-official')
      expect(map.textFields.AttacksSpellcasting).toBe('Longsword: V, Versatile 1d10')
    map.textFields[name] = expected
    const truncated: string[] = []
    const saved = await PDFDocument.load(
      await fillCharacterSheetPdf(templateBytes(id), map, {
        templateId: id,
        onTextTruncated: (field) => truncated.push(field),
      }),
    )
    const field = saved.getForm().getTextField(name)
    expect(field.getText()).toBe(expected)
    expect(truncated).not.toContain(name)
    const widget = field.acroField.getWidgets()[0]
    const stream = saved.context.lookup(widget.getAppearances()?.normal)
    expect(stream).toBeInstanceOf(PDFRawStream)
    const operators = new TextDecoder().decode(decodePDFRawStream(stream as PDFRawStream).decode())
    const sizes = [...operators.matchAll(/([\d.]+) Tf/g)].map((match) => Number(match[1]))
    const font = await saved.embedFont(StandardFonts.Helvetica)
    const rect = widget.getRectangle()
    expect(font.widthOfTextAtSize(expected, sizes[0])).toBeLessThan(
      rect.width - 2 * (1 + (widget.getBorderStyle()?.getWidth() ?? 0)),
    )
    const baselines = [...operators.matchAll(/1 0 0 1 [\d.-]+ ([\d.-]+) Tm/g)].map((match) =>
      Number(match[1]),
    )
    expect(baselines).toHaveLength(1)
    expect(baselines[0]).toBeGreaterThanOrEqual(0)
    expect(field.acroField.dict.has(PDFName.of('V'))).toBe(true)
  }, 30_000)

  test.each([
    ['2014-official', ['PersonalityTraits ', 'Ideals', 'Bonds', 'Flaws'], 'Backstory'],
    ['2014-custom', ['Personality Trait', 'Ideal', 'Bond', 'Flaw'], 'Background_History'],
  ] as const)(
    '%s keeps personality traits out of the saved backstory',
    async (id, fields, history) => {
      const character = createEmptyCharacter()
      character.details.personalityTraits = 'Patient and curious'
      character.details.ideals = 'Freedom'
      character.details.bonds = 'My family'
      character.details.flaws = 'Too trusting'
      character.details.backstory = 'Raised in Waterdeep'
      const vm = createCurrentCharacterSheetViewModel(character, lookups)
      const form = (await PDFDocument.load(await generateTestCharacterSheet(vm, id))).getForm()
      expect(fields.map((name) => form.getTextField(name).getText())).toEqual([
        'Patient and curious',
        'Freedom',
        'My family',
        'Too trusting',
      ])
      expect(form.getTextField(history).getText()).toBe('Backstory: Raised in Waterdeep')
      expect(buildCharacterSheetFieldMap(vm, '2024-official').textFields.Text_89).toContain(
        'Ideals: Freedom',
      )
    },
    30_000,
  )

  test('2014 WotC preserves missing weapon details and spaces short proficiency groups', async () => {
    const character = createEmptyCharacter()
    character.proficiencies.weapons = ['Martial weapons']
    character.proficiencies.tools = ['Herbalism Kit']
    character.proficiencies.languages = ['Common', 'Elvish']
    const vm = createCurrentCharacterSheetViewModel(character, lookups)
    const attacks = [
      { name: 'Longsword', range: '', notes: 'Versatile 1d10' },
      { name: 'Dagger', range: '20/60 ft.', notes: 'Finesse, Light, Thrown' },
      { name: 'Unarmed Strike', range: '', notes: '' },
      { name: 'Greataxe', range: '', notes: 'Heavy' },
    ]
    vm.weaponRows = attacks.map((attack) => ({
      ...attack,
      attackBonus: '+5',
      damage: '1d8 + 2',
      damageType: 'Slashing',
      description: '',
    }))
    const map = buildCharacterSheetFieldMap(vm, '2014-official')
    expect(map.textFields.AttacksSpellcasting.split('\n')).toEqual([
      'Longsword: Versatile 1d10',
      'Dagger: 20/60 ft.; Finesse, Light, Thrown',
      'Greataxe +5; 1d8 + 2 Slashing; Heavy',
    ])
    const form = (
      await PDFDocument.load(await generateTestCharacterSheet(vm, '2014-official'))
    ).getForm()
    expect(form.getTextField('Wpn1 AtkBonus').getText()).toBe('+5')
    expect(form.getTextField('AttacksSpellcasting').getText()).toBe(
      'Longsword: Versatile 1d10\nDagger: 20/60 ft.; Finesse, Light, Thrown',
    )
    expect(form.getTextField('ProficienciesLang').getText()).toBe(
      'Weapons: Martial weapons\n\nTools: Herbalism Kit\n\nLanguages: Common, Elvish',
    )
  }, 30_000)

  test('2024 WotC centers the six requested fields in the saved PDF', async () => {
    const vm = createCurrentCharacterSheetViewModel(createEmptyCharacter(), lookups)
    const form = (
      await PDFDocument.load(await generateTestCharacterSheet(vm, '2024-official'))
    ).getForm()
    for (const id of [6, 7, 10, 11, 12, 13]) {
      const field = form.getTextField(`Text_${id}`)
      expect(field.getText()).toBeTruthy()
      expect(field.getAlignment()).toBe(TextAlignment.Center)
    }
  }, 30_000)

  test('reports shortening when notes continuation is selected but notes are disabled', async () => {
    const vm = createCurrentCharacterSheetViewModel(createEmptyCharacter(), lookups)
    vm.historyAndPersonalitySummary = Array.from({ length: 20 }, (_, i) => `Journey ${i + 1}`).join(
      '\n',
    )
    const shortened: string[] = []
    const saved = await PDFDocument.load(
      await generateTestCharacterSheet(vm, '2024-official', {
        text: { overflow: 'notes' },
        pages: { notes: false },
        onTextTruncated: (field) => shortened.push(field),
      }),
    )
    expect(saved.getForm().getTextField('Text_89').getText()).toMatch(/\.\.\.$/)
    expect(shortened).toContain('Text_89')
    expect(
      getPdfExportPreflight('2024-official', vm, null, [], {}, shortened).issues,
    ).toContainEqual(expect.objectContaining({ id: 'text-limit:Text_89' }))
    vm.historyAndPersonalitySummary = 'A short journey.'
    expect(
      getPdfExportPreflight('2024-official', vm, null, []).issues.some(
        (issue) => issue.id === 'text-limit:Text_89',
      ),
    ).toBe(false)
  }, 30_000)
})
