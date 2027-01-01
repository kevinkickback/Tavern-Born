// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import { beforeAll, expect, test } from 'vitest'
import { composeGameDataLayers } from '@/lib/5etools/contentLayers'
import { FiveEToolsDataLoader } from '@/lib/5etools/dataLoader'
import { DataFilter } from '@/lib/5etools/filters'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import {
  applyLevelDown,
  applyLevelUp,
  selectSubclass,
} from '@/lib/character/commands/classCommands'
import type { CharacterCommandResult } from '@/lib/character/commands/commandResult'
import { createEmptyCharacter } from '@/lib/character/createCharacter'
import {
  type CharacterSheetViewModel,
  createCharacterSheetViewModel,
  withoutSheetDescriptions,
} from '@/lib/pdf/characterSheetViewModel'
import type { CharacterSheetTemplateId } from '@/lib/pdf/types'
import type { Class5e, ClassFeature, GameData, Subclass5e, SubclassFeature } from '@/types/5etools'
import type { CharacterAction } from '@/types/actions'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { generateTestCharacterSheet } from '../fixtures/pdfTemplates'

async function readSheet(
  layout: CharacterSheetTemplateId,
  input: CharacterSheetViewModel,
  options: Parameters<typeof generateTestCharacterSheet>[2] = {},
) {
  const bytes = await generateTestCharacterSheet(input, layout, {
    ...options,
    pages: { ...options.pages, spells: false, companion: false },
  })
  const fields = (await PDFDocument.load(bytes)).getForm().getFields()
  const text = (rows: PDFTextField[]) =>
    rows
      .map((row) => row.getText() ?? '')
      .join(' ')
      .replace(/\s+/g, ' ')
  const rows = fields.filter((field) => field instanceof PDFTextField)
  return {
    full: text(rows),
    notes: text(rows.filter((row) => /Notes\.(Left|Right)$/.test(row.getName()))),
    core: text(rows.filter((row) => !/Notes\.(Left|Right)$/.test(row.getName()))),
  }
}

const target = 'subclass-feature|dragon companion|sorcerer|xphb|draconic|xphb|18|xphb'
const gain = 'class-feature|subclass feature|sorcerer|xphb|18|xphb'
const firstGain = 'class-feature|sorcerer subclass|sorcerer|xphb|3|xphb'
const spellKey = getSpellReferenceKey('Summon Dragon', 'XPHB')
const revisedOwner = {
  name: 'Sorcerer',
  source: 'XPHB',
  subclass: 'Draconic Sorcery',
  subclassSource: 'XPHB',
}
const rules = [
  /Summon Dragon\s+without a Material component/i,
  /once without a spell slot.*finish a Long Rest/i,
  /doesn't require Concentration.*duration becomes 1 minute/i,
]

const stacks = ['bundled', ...(existsSync('data/class/class-sorcerer.json') ? ['composed'] : [])]

function loadLayer(type: 'bundled' | 'local') {
  const root = type === 'bundled' ? 'resources/srd/data' : 'data'
  return new FiveEToolsDataLoader(
    type === 'bundled'
      ? {
          type,
          path: 'srd/core',
          packId: 'tavern-born-srd-core',
          packVersion: '1.0.1',
          isValid: true,
        }
      : { type, path: resolve(root), isValid: true },
    { type, readJson: async (file) => JSON.parse(await readFile(resolve(root, file), 'utf8')) },
  ).loadAllData()
}

const catalogs = new Map<string, GameData>()
beforeAll(async () => {
  const bundled = await loadLayer('bundled')
  catalogs.set('bundled', composeGameDataLayers([bundled]))
  if (stacks.includes('composed')) {
    catalogs.set('composed', composeGameDataLayers([bundled, await loadLayer('local')]))
  }
}, 120_000)

function catalogFor(stack: string) {
  const data = catalogs.get(stack)
  if (!data) throw new Error(`Missing loaded catalog: ${stack}`)
  return data
}

function lookups(data: GameData) {
  return {
    ...buildGameDataLookups(data),
    classChoiceClasses: data.classes,
    classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(data),
  }
}

function reopen(character: Character, result?: CharacterCommandResult) {
  const saved = result
    ? { ...character, ...result.characterPatch, provenance: result.provenanceUpdate }
    : character
  return characterPersistenceSchema.parse(JSON.parse(JSON.stringify(saved)))
}

test.each(stacks)('the exact earned Dragon Companion reaches the sheet (%s)', async (stack) => {
  const data = catalogFor(stack)
  const raw = lookups(data)
  const filtered = (...keys: string[]) => {
    const filter = { sources: ['XPHB'], suppressedKeys: new Set(keys) }
    return lookups({
      ...data,
      classes: DataFilter.filterClasses(data.classes, filter),
      classFeatures: DataFilter.filterClassFeatures(data.classFeatures, filter),
    })
  }
  const current = filtered()
  const withoutCompanion = filtered(target)
  const withoutGain = filtered(gain)
  const sheet = (actor: Character, primary = current) =>
    createCharacterSheetViewModel(actor, raw, primary)
  const calc = (actor: Character) => createCharacterCalculationContext(actor, current, raw)
  const owner = { ...revisedOwner, levels: 17 }
  const before = reopen(
    createEmptyCharacter({
      name: 'Revised Draconic verification',
      originSystem: '2024',
      allowedSources: ['XPHB'],
      classProgression: [owner],
    }),
  )

  const advance = (actor: Character) =>
    reopen(
      actor,
      applyLevelUp(
        actor,
        actor.provenance,
        [{ ...owner, levels: 18 }],
        {
          className: owner.name,
          classSource: owner.source,
          classLevel: 18,
          hitDie: 6,
          dieResult: 4,
          method: 'average',
        },
        calc(actor),
      ),
    )
  const earned = advance(before)
  const dropped = reopen(earned, applyLevelDown(earned, earned.provenance, calc(earned)))
  const view = sheet(earned)
  expect(view.classFeaturesSummary2014.match(/Dragon Companion:/g)).toHaveLength(1)
  for (const rule of rules) expect(view.classFeaturesSummary2014).toMatch(rule)
  expect(sheet(advance(dropped)).classFeaturesSummary2014).toBe(view.classFeaturesSummary2014)
  expect(earned.features).toEqual(before.features)

  for (const variant of [
    sheet(before),
    sheet(dropped),
    sheet(earned, withoutCompanion),
    sheet(earned, withoutGain),
    sheet(earned, filtered(firstGain)),
    sheet({
      ...earned,
      classProgression: [
        { ...owner, levels: 17 },
        { name: 'Fighter', source: 'XPHB', levels: 3 },
      ],
    }),
    sheet({ ...earned, classProgression: [{ ...owner, levels: 18, subclassSource: 'PHB' }] }),
  ]) {
    expect(variant.classFeaturesSummary2014).not.toContain('Dragon Companion')
  }
  for (const actor of [before, earned, dropped]) {
    for (const primary of [current, withoutCompanion, withoutGain]) {
      expect(
        sheet(actor, primary).spellRows.some((row) => row.id === spellKey && row.prepared),
      ).toBe(true)
    }
  }
  expect(
    sheet(earned, filtered('class-feature|innate sorcery|sorcerer|xphb|1|xphb'))
      .classFeaturesSummary2014,
  ).toContain('Dragon Companion')
  const manual = sheet({
    ...earned,
    features: [
      {
        id: 'manual',
        name: 'Dragon Companion',
        source: 'Manual',
        description: 'Personal field note.',
      },
    ],
  })
  expect(manual.classFeaturesSummary2014).toContain('Dragon Companion: Personal field note.')
  expect(manual.classFeaturesSummary2014).toMatch(rules[0])

  const catalog = current.classChoiceFeatureCatalogs
  const conflicted = new Map(catalog.subclassTargets.candidatesByOwner)
  const key = JSON.stringify(['sorcerer|xphb', 'draconic sorcery|xphb'])
  const byTarget = new Map(conflicted.get(key))
  const candidates = byTarget.get(target) ?? []
  expect(candidates.length).toBeGreaterThan(0)
  byTarget.set(target, [...candidates, { ...candidates[0], entries: ['Conflicting rules.'] }])
  conflicted.set(key, byTarget)
  expect(
    sheet(earned, {
      ...current,
      classChoiceFeatureCatalogs: {
        ...catalog,
        subclassTargets: { ...catalog.subclassTargets, candidatesByOwner: conflicted },
      },
    }).classFeaturesSummary2014,
  ).not.toContain('Dragon Companion')

  const compact = withoutSheetDescriptions(view).classFeaturesSummary2014
  expect(compact.match(/Dragon Companion/g)).toHaveLength(1)
  for (const rule of rules) expect(compact).not.toMatch(rule)
  // The catalog affects projection. The two PDF layouts consume the same projected fields.
  if (stack === 'composed') return

  // At level 18 the same actor also has Dragon Wings; share each physical settings state.
  const wings = draconicActionPrintings.find((row) => row.source === 'XPHB')!
  const printableRules = [...rules, ...wings.rules]
  for (const layout of ['2024-official', '2024-custom'] as const) {
    const read = (input = view, descriptions: 'full' | 'names' = 'full') =>
      readSheet(layout, input, { text: { descriptions, overflow: 'notes' } })
    const full = (await read()).full
    expect(full.match(/Dragon Companion:/g)).toHaveLength(1)
    for (const rule of printableRules) expect(full).toMatch(rule)
    const names = (await read(view, 'names')).full
    for (const name of ['Dragon Companion', wings.name]) expect(names).toContain(name)
    for (const rule of printableRules) expect(names).not.toMatch(rule)
    const crowded = [
      'Long field journal. '.repeat(340),
      'Long travel journal. '.repeat(230),
      view.classFeaturesSummary2014,
    ].join('\n\n')
    const overflow = await read({
      ...view,
      classFeaturesSummary2014: crowded,
      featuresSummary: crowded,
    })
    const notes = overflow.notes
    expect(notes.match(/Dragon Companion:/g)).toHaveLength(1)
    for (const rule of printableRules) expect(notes).toMatch(rule)
  }
}, 120_000)

test('a malformed parsed subclass short name leaves the sheet exportable', async () => {
  const path = 'class/class-sorcerer.json'
  const raw = JSON.parse(await readFile(`resources/srd/data/${path}`, 'utf8'))
  const parsed = parseClassDocument(
    {
      ...raw,
      subclass: raw.subclass.map((row: Subclass5e) =>
        row.name === 'Draconic Sorcery' && row.classSource === 'XPHB' && row.source === 'XPHB'
          ? { ...row, shortName: 3 }
          : row,
      ),
    },
    path,
  )
  const current = lookups(
    makeGameDataFixture({
      classes: DataFilter.filterClasses(parsed.classes as Class5e[], { sources: ['XPHB'] }),
      classFeatures: DataFilter.filterClassFeatures(parsed.classFeatures as ClassFeature[], {
        sources: ['XPHB'],
      }),
    }),
  )
  const actor = reopen(
    createEmptyCharacter({
      name: 'Malformed source verification',
      originSystem: '2024',
      allowedSources: ['XPHB'],
      classProgression: [{ ...revisedOwner, levels: 18 }],
    }),
  )
  const sheet = createCharacterSheetViewModel(actor, current, current)
  expect(sheet.classFeaturesSummary2014).not.toContain('Dragon Companion')
  expect(sheet.classFeaturesSummary2014).toContain('Innate Sorcery')
})

const draconicActionPrintings = [
  {
    name: 'Dragon Wings',
    level: 14,
    kind: 'bonus-action',
    source: 'PHB',
    originSystem: '2014',
    subclass: 'Draconic Bloodline',
    first: 'class-feature|sorcerous origin|sorcerer|phb|1|phb',
    gain: 'class-feature|sorcerous origin feature|sorcerer|phb|14|phb',
    leaf: 'subclass-feature|dragon wings|sorcerer|phb|draconic|phb|14|phb',
    layouts: ['2014-official', '2014-custom'],
    rules: [
      /flying speed equal to your current speed/i,
      /create these wings as a bonus action.*dismiss them as a bonus action/i,
      /while wearing armor unless the armor is made to accommodate them.*clothing.*might be destroyed/i,
    ],
  },
  {
    name: 'Dragon Wings',
    level: 14,
    kind: 'bonus-action',
    source: 'XPHB',
    originSystem: '2024',
    subclass: 'Draconic Sorcery',
    first: 'class-feature|sorcerer subclass|sorcerer|xphb|3|xphb',
    gain: 'class-feature|subclass feature|sorcerer|xphb|14|xphb',
    leaf: 'subclass-feature|dragon wings|sorcerer|xphb|draconic|xphb|14|xphb',
    layouts: ['2024-official', '2024-custom'],
    rules: [
      /as a Bonus Action.*wings last for 1 hour.*dismiss them \(no action required\)/i,
      /Fly Speed of 60 feet/i,
      /finish a Long Rest unless you spend 3 Sorcery Points \(no action required\)/i,
    ],
  },
  {
    name: 'Draconic Presence',
    level: 18,
    kind: 'action',
    source: 'PHB',
    originSystem: '2014',
    subclass: 'Draconic Bloodline',
    first: 'class-feature|sorcerous origin|sorcerer|phb|1|phb',
    gain: 'class-feature|sorcerous origin feature|sorcerer|phb|18|phb',
    leaf: 'subclass-feature|draconic presence|sorcerer|phb|draconic|phb|18|phb',
    layouts: ['2014-official', '2014-custom'],
    rules: [
      /immune to your aura for 24 hours/i,
      /as an action.*spend 5 sorcery points.*aura of awe or fear.*60 feet/i,
      /for 1 minute or until you lose your concentration/i,
      /hostile creature that starts its turn.*Wisdom saving throw.*charmed.*frightened/i,
    ],
  },
] as const

const nativeSourcePrintings = [
  ...draconicActionPrintings,
  {
    source: 'XPHB',
    originSystem: '2024',
    subclass: 'Draconic Sorcery',
    name: 'Dragon Companion',
    level: 18,
    rules,
  },
] as const

test.each(
  nativeSourcePrintings,
)('$name ($source) uses its own direct producer across parsed layers', async ({
  source,
  originSystem,
  subclass,
  name,
  level,
  rules,
}) => {
  const path = 'class/class-sorcerer.json'
  const raw: { class: Class5e[]; subclass: Subclass5e[]; subclassFeature: SubclassFeature[] } =
    JSON.parse(await readFile(`resources/srd/data/${path}`, 'utf8'))
  const parse = (document: typeof raw, layer: string) => {
    const parsed = parseClassDocument(document, `${layer}/${path}`)
    return makeGameDataFixture({
      classes: parsed.classes as Class5e[],
      classFeatures: parsed.classFeatures as ClassFeature[],
    })
  }
  const direct = parse(raw, 'direct')
  const cls = raw.class.find((row) => row.name === 'Sorcerer' && row.source === source)
  const owner = raw.subclass.find((row) => row.name === subclass && row.classSource === source)
  const feature = raw.subclassFeature.find(
    (row) => row.name === name && row.classSource === source && row.source === source,
  )
  const uid = owner?.subclassFeatures?.find(
    (row) => typeof row === 'string' && row.startsWith(`${name}|`),
  )
  if (!cls || !owner || !feature || typeof uid !== 'string')
    throw new Error(`Missing native ${name}`)
  const replace = (row?: SubclassFeature) => ({
    ...raw,
    subclassFeature: raw.subclassFeature.flatMap((entry) =>
      entry !== feature ? [entry] : row ? [row] : [],
    ),
  })
  const missing = parse(replace(), 'missing-body')
  const changed = parse(replace({ ...feature, entries: ['Replacement rules.'] }), 'changed')
  const { entries: _entries, ...identity } = feature
  const copyParent = { ...feature, name: 'Alternate Copy Parent' }
  const copyFrom = { ...identity, name: copyParent.name }
  const parseCopy = (copy: SubclassFeature, layer: string) =>
    parse({ ...raw, subclassFeature: [...replace().subclassFeature, copyParent, copy] }, layer)
  const copied = parseCopy({ ...identity, _copy: copyFrom } as SubclassFeature, 'copied')
  const { classSource: _classSource, ...withoutClassSource } = identity
  const inherited = parseCopy(
    { ...withoutClassSource, _copy: copyFrom } as SubclassFeature,
    'copy-with-inherited-class-source',
  )
  const renamed = parseCopy(
    {
      ...identity,
      name: 'Alternate Copy Destination',
      _copy: { ...copyFrom, _mod: { _: { mode: 'setProp', prop: 'name', value: name } } },
    } as SubclassFeature,
    'copy-with-renamed-target',
  )
  const duplicate = parse(
    {
      ...raw,
      subclass: raw.subclass.map((row) =>
        row === owner
          ? {
              ...row,
              subclassFeatures: [
                ...(row.subclassFeatures ?? []),
                { subclassFeature: uid },
              ] as Subclass5e['subclassFeatures'],
            }
          : row,
      ),
    },
    'duplicate-declaration',
  )
  const foreignDocument = {
    ...raw,
    class: [{ ...cls, name: 'Foreign Class', source: 'TCE' }],
    subclass: [
      {
        ...owner,
        name: 'Foreign Subclass',
        source: 'TCE',
        className: 'Foreign Class',
        classSource: 'TCE',
        subclassFeatures: [uid],
      },
    ],
    subclassFeature: [feature],
  }
  const foreign = parse(foreignDocument, 'foreign')
  const foreignChanged = parse(
    {
      ...foreignDocument,
      subclassFeature: [{ ...feature, entries: ['Foreign replacement rules.'] }],
    },
    'foreign-changed',
  )
  const withdrawn = parse(
    {
      ...raw,
      subclass: raw.subclass.map((row) =>
        row === owner
          ? {
              ...row,
              subclassFeatures: row.subclassFeatures?.filter(
                (entry): entry is string => typeof entry === 'string' && entry !== uid,
              ),
            }
          : row,
      ),
    },
    'withdrawn-declaration',
  )
  const actor = reopen(
    createEmptyCharacter({
      name: 'Existing Draconic Sorcerer',
      originSystem,
      allowedSources: [source, 'TCE'],
      classProgression: [
        { name: cls.name, source, subclass, subclassSource: source, levels: level },
      ],
    }),
  )
  const sheet = (...layers: GameData[]) => {
    const data = composeGameDataLayers(layers)
    const filter = { sources: [source, 'TCE'] }
    const filtered = lookups({
      ...data,
      classes: DataFilter.filterClasses(data.classes, filter),
      classFeatures: DataFilter.filterClassFeatures(data.classFeatures, filter),
    })
    return createCharacterSheetViewModel(actor, lookups(data), filtered)
  }
  for (const view of [
    sheet(direct),
    sheet(direct, missing),
    sheet(direct, foreignChanged),
    sheet(direct, missing, foreignChanged),
    sheet(copied, direct),
    sheet(renamed, direct),
    sheet(direct, withdrawn, direct),
  ]) {
    for (const rule of rules) expect(view.classFeaturesSummary2014).toMatch(rule)
  }
  for (const view of [
    sheet(copied),
    sheet(inherited),
    sheet(renamed),
    sheet(direct, copied, missing),
    sheet(direct, inherited, missing),
    sheet(direct, renamed, missing),
    sheet(direct, duplicate, missing),
    sheet(direct, withdrawn, missing),
    sheet(direct, changed, foreign),
    sheet(missing, foreign),
  ]) {
    expect(view.classFeaturesSummary2014).not.toContain(name)
  }
  if (name !== 'Dragon Companion') {
    const copiedAction = sheet(copied).actions.find((action) => action.name === name)
    for (const rule of rules) expect(copiedAction?.description).toMatch(rule)
  }
})

test.each(
  stacks,
)('earned Draconic actions reach the sheet with their native rules (%s)', async (stack) => {
  const data = catalogFor(stack)
  const raw = lookups(data)
  for (const {
    name,
    level,
    kind,
    source,
    originSystem,
    subclass,
    first,
    gain,
    leaf,
    layouts,
    rules,
  } of draconicActionPrintings) {
    const filtered = (...keys: string[]) => {
      const filter = { sources: [source], suppressedKeys: new Set(keys) }
      return lookups({
        ...data,
        classes: DataFilter.filterClasses(data.classes, filter),
        classFeatures: DataFilter.filterClassFeatures(data.classFeatures, filter),
      })
    }
    const current = filtered()
    const sheet = (actor: Character, primary = current) =>
      createCharacterSheetViewModel(actor, raw, primary)
    const calc = (actor: Character) => createCharacterCalculationContext(actor, current, raw)
    const owner = { name: 'Sorcerer', source, subclass, subclassSource: source, levels: level - 1 }
    const before = reopen(
      createEmptyCharacter({
        name: `${subclass} ${name} verification`,
        originSystem,
        allowedSources: [source],
        classProgression: [owner],
      }),
    )
    const advance = (actor: Character) =>
      reopen(
        actor,
        applyLevelUp(
          actor,
          actor.provenance,
          [{ ...owner, levels: level }],
          {
            className: owner.name,
            classSource: source,
            classLevel: level,
            hitDie: 6,
            dieResult: 4,
            method: 'average',
          },
          calc(actor),
        ),
      )
    const earned = advance(before)
    const dropped = reopen(earned, applyLevelDown(earned, earned.provenance, calc(earned)))
    const view = sheet(earned)
    for (const rule of rules) expect(view.classFeaturesSummary2014).toMatch(rule)
    expect(earned.features).toEqual(before.features)
    expect(sheet(advance(dropped)).classFeaturesSummary2014).toBe(view.classFeaturesSummary2014)
    for (const variant of [
      sheet(before),
      sheet(dropped),
      sheet(earned, filtered(first)),
      sheet(earned, filtered(gain)),
      sheet(earned, filtered(leaf)),
      sheet(earned, filtered(`${subclass}|${source}`)),
      sheet({ ...earned, classProgression: [owner, { name: 'Fighter', source, levels: 2 }] }),
      sheet({
        ...earned,
        classProgression: [
          { ...owner, levels: level, subclassSource: source === 'PHB' ? 'XPHB' : 'PHB' },
        ],
      }),
    ]) {
      expect(variant.classFeaturesSummary2014).not.toContain(name)
    }
    const manualFeature = sheet({
      ...earned,
      features: [
        {
          id: 'manual-feature',
          name,
          source: 'Manual',
          description: 'Personal class feature note.',
        },
      ],
    })
    expect(manualFeature.classFeaturesSummary2014).toContain(
      `${name}: Personal class feature note.`,
    )
    for (const rule of rules) expect(manualFeature.classFeaturesSummary2014).toMatch(rule)
    const native = view.actions.find((action) => action.name === name)
    expect(native).toMatchObject({ kind, source: { kind: 'subclass', source } })
    const compact = withoutSheetDescriptions(view).classFeaturesSummary2014
    expect(compact).toContain(name)
    for (const rule of rules) expect(compact).not.toMatch(rule)
    // Presence at level 18 also includes classic Wings. Revised Wings shares the Companion
    // exports above; keep every early-level and source-state projection check in this loop.
    if (stack === 'composed' || name !== 'Draconic Presence') continue
    const printings = draconicActionPrintings.filter((row) => row.source === source)
    const printableRules = printings.flatMap((row) => row.rules)

    const actions: CharacterAction[] = printings.map(({ name, kind }) => ({
      id: `manual-${name}`,
      name,
      kind,
      description: `Independent ${name} action note`,
      source: { kind: 'manual', name },
      active: true,
    }))
    for (const layout of layouts) {
      const full = await readSheet(layout, view, { text: { overflow: 'notes' } })
      for (const rule of printableRules) expect(full.full).toMatch(rule)
      const names = await readSheet(layout, view, {
        text: { descriptions: 'names', overflow: 'notes' },
      })
      for (const printing of printings) expect(names.full).toContain(printing.name)
      for (const rule of printableRules) expect(names.full).not.toMatch(rule)
      if (layout === '2014-official') {
        const defaultSheet = await readSheet(layout, view)
        for (const rule of rules) expect(defaultSheet.core).toMatch(rule)
      }
      if (layout !== '2014-custom') {
        const crowded = [
          'Long field journal. '.repeat(340),
          'Long travel journal. '.repeat(230),
          view.classFeaturesSummary2014,
        ].join('\n\n')
        const continuation = await readSheet(
          layout,
          { ...view, classFeaturesSummary2014: crowded, featuresSummary: crowded },
          { text: { overflow: 'notes' } },
        )
        for (const rule of printableRules) expect(continuation.notes).toMatch(rule)
        continue
      }
      const manual = sheet({ ...earned, manualActions: actions })
      const defaults = await readSheet(layout, manual)
      for (const action of actions) {
        expect(defaults.notes).toContain(action.description)
        expect(defaults.core).toContain(action.name)
      }
      const deselected = {
        action: actions.filter((row) => row.kind === 'action').map((row) => row.id),
        'bonus-action': actions.filter((row) => row.kind === 'bonus-action').map((row) => row.id),
      }
      const actionOverflow = await readSheet(layout, manual, {
        content: deselected,
        text: { overflow: 'notes' },
      })
      for (const action of actions) expect(actionOverflow.notes).toContain(action.description)
      for (const output of [full, defaults, actionOverflow]) {
        for (const rule of printableRules) expect(output.notes).toMatch(rule)
        for (const printing of printings)
          expect(output.full.match(new RegExp(printing.rules[0], 'gi'))).toHaveLength(1)
      }
      const withoutActionNotes = await readSheet(layout, manual, {
        content: deselected,
        pages: { notes: false },
      })
      for (const rule of printableRules) expect(withoutActionNotes.core).toMatch(rule)
      const ellipsis = await readSheet(layout, manual, { content: deselected })
      for (const rule of printableRules) expect(ellipsis.core).toMatch(rule)
      const collisions = actions.map((action) => {
        const native = view.actions.find((row) => row.name === action.name)
        if (!native) throw new Error(`Missing the earned ${action.name} action`)
        return { ...action, id: native.id }
      })
      const sameId = await readSheet(layout, sheet({ ...earned, manualActions: collisions }))
      for (const action of actions) expect(sameId.notes).toContain(action.description)
      for (const rule of printableRules) expect(sameId.core).toMatch(rule)
    }
  }
  if (stack === 'composed') {
    const revised = reopen(
      createEmptyCharacter({
        name: 'Configured Draconic subclass verification',
        originSystem: '2024',
        allowedSources: ['XPHB', 'PHB'],
        classProgression: [{ name: 'Sorcerer', source: 'XPHB', levels: 18 }],
      }),
    )
    const copiedOwner = reopen(
      revised,
      selectSubclass(revised, revised.provenance, 'Draconic Bloodline', 'PHB', undefined, {
        classChoiceFeatureCatalogs: raw.classChoiceFeatureCatalogs,
      }),
    )
    const copiedView = createCharacterSheetViewModel(copiedOwner, raw, raw)
    expect(copiedView.classFeaturesSummary2014).not.toContain('Draconic Presence')
    expect(copiedView.actions.find((action) => action.name === 'Draconic Presence')).toMatchObject({
      kind: 'action',
      source: { kind: 'subclass', source: 'PHB' },
    })
  }
}, 120_000)
