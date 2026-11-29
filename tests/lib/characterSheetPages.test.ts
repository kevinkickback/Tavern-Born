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
  PDF_2014_ASSETS,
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
  test('loads only selected modules and shares spell and notes assets between layouts', () => {
    const vm = blank()
    expect(getCharacterSheetAssetPlan(vm, '2014-official').map((part) => part.id)).toEqual(['main'])
    const choices = { companion: true, spells: true, notes: true }
    for (const id of ['2014-official', '2014-custom'] as const) {
      const plan = getCharacterSheetAssetPlan(vm, id, choices)
      expect(plan.map((part) => part.id)).toEqual(['main', 'companion', 'spells', 'notes'])
      expect(plan[2].path).toBe(PDF_2014_ASSETS.spells)
      expect(plan[3].path).toBe(PDF_2014_ASSETS.notes)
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

  test.each([
    '2014-official',
    '2014-custom',
  ] as const)('%s assembles core, companion, spells, then editable MPMB notes', async (id) => {
    const doc = await generate(id, { companion: true, spells: true, notes: true })
    const coreCount = id === '2014-official' ? 2 : 4
    expect(doc.getPageCount()).toBe(coreCount + 3)
    const pageIndex = (name: string) => {
      const widget = doc.getForm().getField(name).acroField.getWidgets()[0]
      return doc.getPages().findIndex((page) => page.ref === widget.P())
    }
    expect(
      pageIndex(id === '2014-official' ? 'Companion1__companion name' : 'P4.AScomp.Comp.Desc.Name'),
    ).toBe(coreCount)
    expect(
      pageIndex(id === '2014-official' ? 'Spellcasting Class 2' : 'WotC__Spellcasting Class 2'),
    ).toBe(coreCount + 1)
    expect(pageIndex('P5.ASnotes.Notes.Left')).toBe(coreCount + 2)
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

  test('MPMB can include a blank official spell page, then omit it entirely', async () => {
    const included = await generate('2014-custom', { spells: true, notes: false })
    expect(included.getPageCount()).toBe(5)
    expect(included.getForm().getFieldMaybe('WotC__Spellcasting Class 2')).toBeDefined()
    const omitted = await generate('2014-custom', { spells: false, notes: false })
    expect(omitted.getPageCount()).toBe(4)
    expect(
      omitted
        .getForm()
        .getFields()
        .some((field) => field.getName().startsWith('WotC__')),
    ).toBe(false)
  }, 90_000)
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
    [undefined, 5, false, true],
    [{ companion: false, notes: false }, 4, false, false],
    [{ companion: true, notes: false }, 5, true, false],
    [{ companion: true, notes: true }, 6, true, true],
  ] as const)(
    'MPMB removes only omitted pages and their fields (%j)',
    async (pages, count, companion, notes) => {
      const output = await generate('2014-custom', pages)
      expect(output.getPageCount()).toBe(count)
      const form = output.getForm()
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
      expect(
        (await PDFDocument.load(await output.save())).getForm().getTextField('PC Name').getText(),
      ).toBe('Still editable')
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

  test('omitted spell and companion pages do not cause export warnings', () => {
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
    vm.companions = [{ name: 'Wolf' }, { name: 'Bear' }]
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
    expect(
      getPdfExportPreflight('2014-custom', vm, null, [], {}, [], { companion: false }).issues.some(
        (issue) => issue.id === 'capacity:companions',
      ),
    ).toBe(false)
  })
})
