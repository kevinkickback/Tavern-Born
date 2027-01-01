// @vitest-environment jsdom
import { PDFDocument } from '@cantoo/pdf-lib'
import { describe, expect, test, vi } from 'vitest'
import { buildRaceLookup } from '@/lib/5etools/lookups'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { applyClassProgressionUpdate } from '@/lib/character/commands/classCommands'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { setRacialCastingAbility } from '@/lib/character/commands/spellCommands'
import { createEmptyCharacter } from '@/lib/character/createCharacter'
import {
  createPdfAssetLoader,
  getCharacterSheetAssetPlan,
  PDF_PAGE_ASSETS,
} from '@/lib/pdf/characterSheetAssets'
import { getOptionalCharacterSheetPages } from '@/lib/pdf/characterSheetPages'
import { getPdfExportPreflight } from '@/lib/pdf/exportPreflight'
import type { CharacterSheetPageOptions, CharacterSheetTemplateId } from '@/lib/pdf/types'
import type { Race5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeManagedClassSpellFixtures } from '../fixtures/managedClassSpellFixtures'
import { makeNativeRacialCharacter, nativeRaceResolution } from '../fixtures/nativeRacialCharacter'
import {
  createCurrentCharacterSheetViewModel,
  generateTestCharacterSheet,
} from '../fixtures/pdfTemplates'

const blank = () =>
  createCurrentCharacterSheetViewModel(createEmptyCharacter({ name: 'Optional Pages' }), {})

async function generate(
  id: CharacterSheetTemplateId,
  pages?: CharacterSheetPageOptions,
  vm = blank(),
) {
  return PDFDocument.load(await generateTestCharacterSheet(vm, id, { pages }))
}

describe('optional PDF pages', () => {
  test('Beyond writes editable feature and profile pages and paginates a large spell level', async () => {
    const vm = blank()
    vm.character.details.backstory = 'A quiet history.'
    vm.backstorySummary = 'A quiet history.'
    vm.proficienciesSummary = 'Languages: Common'
    vm.racialTraitsSummary = 'Shared trait text.'
    vm.actions = [
      {
        id: 'example-bonus-action',
        name: 'Step Aside',
        kind: 'bonus-action',
        description: 'Move five feet.',
        source: { kind: 'manual', name: 'Step Aside' },
        active: true,
      },
      {
        id: 'example-reaction',
        name: 'Stand Fast',
        kind: 'reaction',
        description: 'Stay where you are.',
        source: { kind: 'manual', name: 'Stand Fast' },
        active: true,
      },
    ]
    vm.spellRows = Array.from({ length: 48 }, (_, index) => ({
      id: `spell-${index}`,
      name: `Test Spell ${index + 1}`,
      level: '1',
      prepared: true,
      castingTime: '1 Action',
      castingTimeAndDuration: '1 Action; Instantaneous',
      duration: 'Instantaneous',
      range: '60 ft.',
      components: 'V',
      notes: '',
      concentration: false,
      ritual: false,
      material: false,
      pageReference: 'PHB 100',
    }))
    vm.spellSlots.mergedSharedWithUsage[1] = { max: 4, used: 1 }
    vm.spellSlots.mergedPactWithUsage[2] = { max: 2, used: 1 }
    vm.spellcastingSources = [
      {
        profileId: 'wizard',
        sourceName: 'Wizard',
        source: 'PHB',
        sourceType: 'class',
        spellcastingAbility: 'intelligence',
        spellSaveDC: 17,
        spellAttackBonus: 9,
      },
      {
        profileId: 'warlock',
        sourceName: 'Warlock',
        source: 'PHB',
        sourceType: 'class',
        spellcastingAbility: 'charisma',
        spellSaveDC: 15,
        spellAttackBonus: 7,
      },
    ]
    vm.spellRows[0].castingOwners = [{ profileId: 'wizard', name: 'Wizard' }]
    vm.spellRows[0].requiresAttackRoll = true
    vm.spellRows[0].castingTime = 'Bonus Action'
    vm.spellRows[0].components = 'V, S, M (rare incense worth 10 GP)'
    vm.spellRows[1].castingOwners = [
      { profileId: 'wizard', name: 'Wizard' },
      { profileId: 'warlock', name: 'Warlock' },
    ]
    vm.spellRows[1].savingThrows = ['INT']
    const doc = await PDFDocument.load(
      await generateTestCharacterSheet(vm, 'dnd-beyond', {
        pages: { notes: false },
        text: { spellLayout: 'combined', combinedSpellcastingAbility: 'charisma' },
      }),
    )
    const form = doc.getForm()
    expect(doc.getPageCount()).toBe(5)
    expect(form.getTextField('ProficienciesLang').getText()).toBe('Languages: Common')
    expect(form.getTextField('Actions1').getText()).toBe(
      'Step Aside (Bonus Action): Move five feet',
    )
    expect(form.getTextField('Actions2').getText()).toBe(
      'Stand Fast (Reaction): Stay where you are',
    )
    expect(form.getTextField('CharacterName2').getText()).toBe('Optional Pages')
    expect(form.getTextField('FeaturesTraits1').getText()).toBe('Shared trait text.')
    expect(form.getTextField('Backstory').getText()).toBe('A quiet history.')
    expect(form.getTextField('spellName0').getText()).toBe('Level 1')
    expect(form.getTextField('spellSource0').getText()).toBe('1/4 slots expended')
    expect(form.getTextField('spellPrepared1').getText()).toBe('X')
    expect(form.getTextField('spellCastingTime1').getText()).toBe('1BA')
    expect(form.getTextField('spellComponents1').getText()).toBe('V,S,M')
    expect(form.getTextField('spellNotes1').getText()).toBe('M: rare incense worth 10 GP')
    expect(form.getTextField('spellSaveDC0').getText()).toBe('15')
    expect(form.getTextField('spellSaveHit1').getText()).toBe('+9')
    expect(form.getTextField('spellSaveHit2').getText()).toBe('INT')
    expect(form.getTextField('spellNotes2').getText()).toBe('Wizard: INT 17, Warlock: INT 15')
    expect(form.getTextField('spellPage1').getText()).toBe('PHB 100')
    expect(form.getTextField('SpellPage2__spellName0').getText()).toBe('Level 1 (continued)')
    expect(form.getTextField('SpellPage2__spellName2').getText()).toBe('Test Spell 48')
    expect(form.getTextField('Pact Magic Level 2 Expended').getText()).toBe('1')
    expect(form.getTextField('Pact Magic Level 2 Expended').acroField.getWidgets()[0].P()).toBe(
      doc.getPage(3).ref,
    )
    form.getTextField('SpellPage2__spellName2').setText('Renamed spell')
    expect(
      (await PDFDocument.load(await doc.save()))
        .getForm()
        .getTextField('SpellPage2__spellName2')
        .getText(),
    ).toBe('Renamed spell')
  }, 30_000)

  test('a standalone spell style replaces embedded 2024 spell entries and can be omitted', async () => {
    const vm = blank()
    vm.spellRows = [
      {
        name: 'Light',
        level: 'C',
        prepared: true,
        castingTime: '1 Action',
        duration: '1 hour',
        castingTimeAndDuration: '1 Action; 1 hour',
        range: 'Touch',
        components: 'V, M',
        notes: '',
        concentration: false,
        ritual: false,
        material: true,
      },
    ]
    const build = async (spells: boolean) =>
      PDFDocument.load(
        await generateTestCharacterSheet(vm, '2024-official', {
          pages: { spells, notes: false },
          text: { spellSheetStyle: 'dnd-beyond' },
        }),
      )
    const withSpells = await build(true)
    expect(withSpells.getPageCount()).toBe(3)
    expect(withSpells.getForm().getTextField('Text_122').getText()).toBeFalsy()
    expect(withSpells.getForm().getTextField('spellName1').getText()).toBe('Light')
    const omitted = await build(false)
    expect(omitted.getPageCount()).toBe(2)
    expect(omitted.getForm().getFieldMaybe('spellName1')).toBeUndefined()
    expect(omitted.getForm().getTextField('Text_122').getText()).toBeFalsy()
  }, 30_000)

  test('loads only selected modules and shares spell and notes assets between layouts', () => {
    const vm = blank()
    expect(getCharacterSheetAssetPlan(vm, '2014-official').map((part) => part.id)).toEqual(['main'])
    const choices = { companion: true, spells: true, notes: true }
    for (const id of ['2014-official', '2014-custom'] as const) {
      const plan = getCharacterSheetAssetPlan(vm, id, choices)
      expect(plan.map((part) => part.id)).toEqual(['main', 'companion', 'spells', 'notes'])
      expect(plan[2].path).toBe(PDF_PAGE_ASSETS.spells)
      expect(plan[3].path).toBe(PDF_PAGE_ASSETS.notes)
      expect(
        getCharacterSheetAssetPlan(vm, id, { companion: false, spells: false, notes: false }),
      ).toHaveLength(1)
    }
  })

  test('caches concurrent asset loads without sharing mutable bytes, and retries failures', async () => {
    const fetchBytes = vi.fn(async () => new Uint8Array([1, 2, 3]))
    const load = createPdfAssetLoader(fetchBytes)
    const [first, second] = await Promise.all([load('spells'), load('spells')])
    expect(fetchBytes).toHaveBeenCalledTimes(1)
    first[0] = 9
    expect(second[0]).toBe(1)
    expect((await load('spells'))[0]).toBe(1)
    fetchBytes.mockRejectedValueOnce(new Error('temporary failure'))
    await expect(load('notes')).rejects.toThrow('temporary failure')
    await expect(load('notes')).resolves.toEqual(new Uint8Array([1, 2, 3]))
    expect(fetchBytes).toHaveBeenCalledTimes(3)
  })

  test('official 2014 assembles core, companion, spells, then editable MPMB notes', async () => {
    const doc = await generate('2014-official', { companion: true, spells: true, notes: true })
    expect(doc.getPageCount()).toBe(5)
    const pageIndex = (name: string) => {
      const widget = doc.getForm().getField(name).acroField.getWidgets()[0]
      return doc.getPages().findIndex((page) => page.ref === widget.P())
    }
    expect(pageIndex('Companion1__companion name')).toBe(2)
    expect(pageIndex('Spellcasting Class 2')).toBe(3)
    expect(pageIndex('P5.ASnotes.Notes.Left')).toBe(4)
    expect(
      doc
        .getForm()
        .getFields()
        .some((field) => field.getName().startsWith('TB_')),
    ).toBe(false)
    doc.getForm().getTextField('P5.ASnotes.Notes.Left').setText('Session notes')
    doc.getForm().getTextField('P5.ASnotes.Notes.Right').setText('Next adventure')
    const saved = await PDFDocument.load(await doc.save())
    expect(saved.getForm().getTextField('P5.ASnotes.Notes.Left').getText()).toBe('Session notes')
    expect(saved.getForm().getTextField('P5.ASnotes.Notes.Right').getText()).toBe('Next adventure')
  }, 30_000)

  test('does not add spell pages before a class gains casting', () => {
    const character = createEmptyCharacter({
      classProgression: [{ name: 'Ranger', source: 'PHB', levels: 1 }],
    })
    character.spells.spellProfiles.push({
      id: 'class:Ranger|PHB',
      type: 'class',
      className: 'Ranger',
      classSource: 'PHB',
      label: 'Ranger',
      cantrips: [],
      spellsKnown: [],
      preparedSpells: [],
    })
    const lookups = makeManagedClassSpellFixtures().lookups
    expect(
      getOptionalCharacterSheetPages(
        createCurrentCharacterSheetViewModel(character, lookups),
        '2014-official',
      )[0].included,
    ).toBe(false)
    character.classProgression[0].levels = 2
    expect(
      getOptionalCharacterSheetPages(
        createCurrentCharacterSheetViewModel(character, lookups),
        '2014-official',
      )[0].included,
    ).toBe(true)
  })

  test('adds a native spell page only once its first level-gated spell is earned', async () => {
    const race = parseRaces({
      race: [
        {
          name: 'Aarakocra',
          source: 'MPMM',
          additionalSpells: [
            { innate: { 3: ['gust of wind'] }, ability: { choose: ['int', 'wis', 'cha'] } },
          ],
        },
      ],
    })[0] as Race5e
    const { lookups: castingLookups } = makeManagedClassSpellFixtures()
    const lookups = {
      ...castingLookups,
      racesByKey: buildRaceLookup([race]),
    }
    const resolution = nativeRaceResolution(race)
    const character = makeNativeRacialCharacter(race, undefined, 2)
    const profile = character.spells.spellProfiles.find((entry) => entry.type === 'racial')!
    const choice = setRacialCastingAbility(
      character,
      character.provenance,
      profile.id,
      'wis',
      resolution,
    )
    const draft = { ...character, ...choice.characterPatch, provenance: choice.provenanceUpdate }
    const view = (fighterLevel: number, wizard = false) => {
      const progression = [{ name: 'Fighter', source: 'PHB', levels: fighterLevel }]
      if (wizard) progression.push({ name: 'Wizard', source: 'PHB', levels: 1 })
      const advanced = applyClassProgressionUpdate(draft, draft.provenance, progression, resolution)
      const saved = characterPersistenceSchema.parse({
        ...draft,
        ...advanced.characterPatch,
        provenance: advanced.provenanceUpdate,
      })
      return createCurrentCharacterSheetViewModel(saved, lookups)
    }
    const early = view(2)
    const ready = view(3)
    expect(early.character.spells.spellProfiles.some((profile) => profile.racial?.suite)).toBe(true)
    expect(early.spellcastingPages).toEqual([])
    expect(ready.spellcastingPages).toMatchObject([
      {
        detail: { sourceName: 'Aarakocra', spellcastingAbility: 'wisdom' },
        spellRows: [{ name: 'Gust of Wind', level: '2' }],
      },
    ])
    expect(view(1, true).spellcastingPages.map(({ detail }) => detail.sourceName)).toEqual([
      'Wizard',
    ])
    expect(view(2, true).spellcastingPages.map(({ detail }) => detail.sourceName)).toEqual([
      'Wizard',
      'Aarakocra',
    ])
    const [before, after] = await Promise.all([
      generate('2014-official', { notes: false }, early),
      generate('2014-official', { notes: false }, ready),
    ])
    expect(before.getPageCount()).toBe(2)
    expect(after.getPageCount()).toBe(3)
    expect(before.getForm().getFieldMaybe('Spellcasting Class 2')).toBeUndefined()
    expect(after.getForm().getTextField('Spellcasting Class 2').getText()).toBe('Aarakocra')
  }, 30_000)

  test('keeps racial magic and unresolved casting profiles, and allows blank spell pages', () => {
    const vm = blank()
    expect(getOptionalCharacterSheetPages(vm, '2014-official')[0].included).toBe(false)
    expect(getOptionalCharacterSheetPages(vm, '2014-official', { spells: true })[0].included).toBe(
      true,
    )
    const caster = buildInitialCharacter(
      {
        initial: vm.character,
        race: parseRaces({
          race: [
            {
              name: 'Caster',
              source: 'TEST',
              additionalSpells: [{ known: { _: ['light|PHB#c'] } }],
            },
          ],
        })[0] as Race5e,
      },
      new Map(),
      () => [],
    )
    characterPersistenceSchema.parse(caster)
    const racial = createCurrentCharacterSheetViewModel(caster, {})
    expect(getOptionalCharacterSheetPages(racial, '2014-official')[0].included).toBe(true)
    const unresolved = createEmptyCharacter({
      name: 'Unresolved caster',
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 1 }],
    })
    unresolved.spells.spellProfiles.push({
      id: 'class:Wizard|PHB',
      type: 'class',
      label: 'Wizard',
      className: 'Wizard',
      classSource: 'PHB',
      cantrips: [],
      spellsKnown: [],
      preparedSpells: [],
    })
    characterPersistenceSchema.parse(unresolved)
    expect(
      getOptionalCharacterSheetPages(
        createCurrentCharacterSheetViewModel(unresolved, {}),
        '2014-official',
      )[0].included,
    ).toBe(true)
  })

  test.each([
    [undefined, 2],
    [{ spells: true }, 3],
    [{ spells: false }, 2],
  ] as const)(
    'official 2014 exports the selected pages (%j)',
    async (pages, count) => {
      const output = await generate('2014-official', pages)
      expect(output.getPageCount()).toBe(count)
      expect(output.getForm().getFieldMaybe('Spellcasting Class 2') !== undefined).toBe(count === 3)
      expect(output.getForm().getTextField('CharacterName').getText()).toBe('Optional Pages')
      output.getForm().getTextField('CharacterName').setText('Edited after export')
      const reopened = await PDFDocument.load(await output.save())
      expect(reopened.getForm().getTextField('CharacterName').getText()).toBe('Edited after export')
      expect(reopened.getPageCount()).toBe(count)
    },
    30_000,
  )

  test.each([
    [undefined, 5, false, true, false],
    [{ companion: false, notes: false }, 4, false, false, false],
    [{ companion: true, notes: false }, 5, true, false, false],
    [{ companion: true, notes: true }, 6, true, true, false],
    [{ spells: true, notes: false }, 5, false, false, true],
    [{ companion: true, spells: true, notes: true }, 7, true, true, true],
  ] as const)(
    'MPMB removes only omitted pages and their fields (%j)',
    async (pages, count, companion, notes, spells) => {
      const output = await generate('2014-custom', pages)
      expect(output.getPageCount()).toBe(count)
      const form = output.getForm()
      expect(form.getFieldMaybe('WotC__Spellcasting Class 2') !== undefined).toBe(spells)
      expect(form.getFields().some((field) => field.getName().startsWith('WotC__'))).toBe(spells)
      expect(form.getFields().some((field) => field.getName().startsWith('TB_'))).toBe(false)
      if (companion && spells && notes) {
        const pageIndex = (name: string) => {
          const widget = form.getField(name).acroField.getWidgets()[0]
          return output.getPages().findIndex((page) => page.ref === widget.P())
        }
        expect(pageIndex('P4.AScomp.Comp.Desc.Name')).toBe(4)
        expect(pageIndex('WotC__Spellcasting Class 2')).toBe(5)
        expect(pageIndex('P5.ASnotes.Notes.Left')).toBe(6)
      }
      expect(form.getFields().some((field) => field.getName().startsWith('P4.AScomp.'))).toBe(
        companion,
      )
      expect(form.getFields().some((field) => field.getName().startsWith('P5.ASnotes.'))).toBe(
        notes,
      )
      expect(form.getTextField('PC Name').getText()).toBe('Optional Pages')
      for (const field of form.getFields()) {
        for (const widget of field.acroField.getWidgets()) {
          const page = output.getPages().find((candidate) => candidate.ref === widget.P())
          expect(page, field.getName()).toBeDefined()
          expect(
            page?.node
              .Annots()
              ?.asArray()
              .some((ref) => output.context.lookup(ref) === widget.dict),
            field.getName(),
          ).toBe(true)
        }
      }
      form.getTextField('PC Name').setText('Still editable')
      if (notes) {
        form.getTextField('P5.ASnotes.Notes.Left').setText('Session notes')
        form.getTextField('P5.ASnotes.Notes.Right').setText('Next adventure')
      }
      const reopened = await PDFDocument.load(await output.save())
      expect(reopened.getForm().getTextField('PC Name').getText()).toBe('Still editable')
      expect(reopened.getPageCount()).toBe(count)
      if (notes) {
        expect(reopened.getForm().getTextField('P5.ASnotes.Notes.Left').getText()).toBe(
          'Session notes',
        )
        expect(reopened.getForm().getTextField('P5.ASnotes.Notes.Right').getText()).toBe(
          'Next adventure',
        )
      }
    },
    30_000,
  )

  test('includes an unresolved selected companion by default but permits omitting it', async () => {
    const vm = blank()
    vm.companions = [{ name: 'Wolf', source: 'MM' }]
    expect(
      getOptionalCharacterSheetPages(vm, '2014-custom').find((page) => page.id === 'companion')
        ?.included,
    ).toBe(true)
    expect((await generate('2014-custom', undefined, vm)).getPageCount()).toBe(6)
    expect(
      (await generate('2014-custom', { companion: false, notes: false }, vm)).getPageCount(),
    ).toBe(4)
  }, 90_000)

  test('omitted spell pages do not cause export warnings', () => {
    const vm = blank()
    vm.spellRows = Array.from({ length: 20 }, (_, index) => ({
      name: `Spell ${index}`,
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
    }))
    const readiness = {
      status: 'incomplete' as const,
      blockingIssues: [],
      recommendations: [],
      issues: [
        {
          id: 'spell-choice',
          section: 'spells' as const,
          severity: 'blocking' as const,
          title: 'Choose spells',
          explanation: 'Select spells.',
          navigationTarget: '/spells',
        },
      ],
    }
    expect(
      getPdfExportPreflight('2014-official', vm, readiness, []).issues.some((issue) =>
        issue.id.startsWith('capacity:spells'),
      ),
    ).toBe(true)
    expect(
      getPdfExportPreflight('2014-official', vm, readiness, [], {}, ['Spells 1014'], {
        spells: false,
      }).issues,
    ).toEqual([])
  })
})
