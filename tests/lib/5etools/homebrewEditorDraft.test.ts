import { del, set } from 'idb-keyval'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import {
  getClassFeatureOptionBlocks,
  replaceClassFeatureOptionBlock,
} from '@/lib/5etools/classFeatureOptions'
import {
  createHomebrewClassEquipmentValidator,
  homebrewClassEquipment,
} from '@/lib/5etools/homebrewOrigins'
import { prepareHomebrewPack, projectInstalledHomebrew } from '@/lib/5etools/homebrewPack'
import { asObject } from '@/lib/5etools/parsers/shared'
import { canRewriteClassDraftFeatures } from '@/lib/homebrew/classDraftModel'
import {
  editInstalledPack,
  editorRows,
  newEditorDraft,
  readEditorDrafts,
  removeNewEditorRow,
  saveEditorDraft,
  updateDraftSource,
  validateEditorDraft,
  writeClassDraft,
  writeEditorRow,
  writeSubclassDraftFeature,
} from '@/lib/homebrew/editorDraft'
import { ClassEquipmentFields } from '@/pages/homebrew/ClassEquipmentFields'
import { DraftBackgroundPreview } from '@/pages/homebrew/DraftBackgroundPreview'
import type { InstalledHomebrewPack } from '@/types/homebrew'
import { makeClassFixture, makeGameDataFixture } from '../../fixtures/gameDataFixtures'
import { homebrewPackFixture, homebrewSource } from '../../fixtures/homebrewPackFixture'

it('requires a complete owned class-feature projection while retaining valid UID defaults', () => {
  const feature = {
    name: 'Watch',
    className: 'Harbor',
    classSource: 'PHB',
    source: 'PHB',
    level: 1,
    entries: ['Watch.'],
  }
  const reference = 'Watch|Harbor||1'
  const owner = { name: 'Harbor', source: 'PHB', classFeatures: [reference] }
  const document = { classFeature: [feature] }
  expect(canRewriteClassDraftFeatures({}, {})).toBe(true)
  expect(canRewriteClassDraftFeatures(document, owner)).toBe(true)
  expect(
    canRewriteClassDraftFeatures(document, {
      ...owner,
      classFeatures: [{ classFeature: reference, gainSubclassFeature: true }],
    }),
  ).toBe(true)
  const boundaries = [
    ['unresolved', document, { ...owner, classFeatures: [reference, 'Missing|Harbor||2'] }],
    [
      'reference metadata',
      document,
      {
        ...owner,
        classFeatures: [
          { classFeature: reference, gainSubclassFeature: true, retained: { custom: true } },
        ],
      },
    ],
    ['duplicate reference', document, { ...owner, classFeatures: [reference, reference] }],
    ['ambiguous record', { classFeature: [feature, { ...feature }] }, owner],
    [
      'synthetic marker collision',
      { classFeature: [{ ...feature, gainSubclassFeature: { retained: true } }] },
      owner,
    ],
    ['foreign owner', document, { ...owner, name: 'Other' }],
    [
      'conflicting feature source',
      { classFeature: [{ ...feature, source: 'DMG' }] },
      { ...owner, classFeatures: ['Watch|Harbor|PHB|1|DMG'] },
    ],
    [
      'opaque feature storage',
      { classFeature: { retained: true } },
      { ...owner, classFeatures: [] },
    ],
  ] as const
  for (const [boundary, candidate, row] of boundaries)
    expect(canRewriteClassDraftFeatures(candidate, row), boundary).toBe(false)
})

const base = makeGameDataFixture({
  classes: [
    makeClassFixture({
      source: 'XPHB',
      classFeatureRefs: [
        {
          ref: 'Wizard Subclass|Wizard|XPHB|3',
          name: 'Wizard Subclass',
          className: 'Wizard',
          gainSubclassFeature: true,
        },
      ],
    }),
  ],
  sources: [{ abbreviation: 'XPHB', group: 'core', name: 'Player’s Handbook' }],
  itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }],
})

it('rebases same-pack spells and variant base printings while preserving external references', () => {
  const draft = newEditorDraft('Workshop', 'WS', 'Workshop', '1', 'one')
  const withClass = writeEditorRow(draft, 'class', 0, {
    name: 'Harbor Mage',
    source: 'Workshop',
    homebrewCasting: { spellList: ['Foghorn|Workshop', 'Shield|XPHB'] },
    startingEquipment: {
      defaultData: [{ A: [{ equipmentType: 'weaponSimple' }] }],
      default: [
        '(a) a {@filter simple weapon|items|source=Workshop|category=basic|type=simple weapon}',
      ],
      entries: [
        'Use {@item Harbor Blade|Workshop|our blade}; keep {@item Longbow|XPHB}.',
        '{@filter foreign|items|source=WorkshopOther|type=simple weapon}',
      ],
    },
    startingProficiencies: {
      weapons: ['{@item Harbor Blade|Workshop|our blades}', 'Dagger'],
      tools: [
        "{@item Smith's Tools| workshop |our tools}",
        "{@item Smith's Tools|PHB}",
        "Smith's Tools",
      ],
      toolProficiencies: [{ "smith's tools": true }],
    },
    multiclassing: {
      proficienciesGained: {
        weapons: ['{@item Harbor Blade|Workshop}', '{@item Longbow|XPHB}'],
        weaponProficiencies: [{ 'Harbor Blade|Workshop': true, 'Longbow|XPHB': true }],
        tools: ["{@item Smith's Tools|Workshop}"],
      },
    },
  })
  const withRecipe = writeEditorRow(withClass, 'magicvariant', 0, {
    name: 'Gleam',
    source: 'Workshop',
    requires: [
      { name: 'Buckler', source: 'Workshop' },
      { name: 'Shield', source: 'XPHB' },
    ],
    inherits: { source: 'Workshop' },
  })
  const native = writeEditorRow(withRecipe, 'class', 1, {
    name: 'Native Harbor Mage',
    source: 'Workshop',
    classSpells: ['Foghorn|Workshop', 'Shield|XPHB', 'Unseen Servant'],
  })
  const updated = updateDraftSource(native, 'Harbor', 'HP', 'Harbor', '1', 'one')
  expect(editorRows(updated.document, 'class')[0]).toMatchObject({
    homebrewCasting: { spellList: ['Foghorn|Harbor', 'Shield|XPHB'] },
    startingProficiencies: {
      weapons: ['{@item Harbor Blade|Harbor|our blades}', 'Dagger'],
      tools: [
        "{@item Smith's Tools|Harbor|our tools}",
        "{@item Smith's Tools|PHB}",
        "Smith's Tools",
      ],
      toolProficiencies: [{ "smith's tools": true }],
    },
    multiclassing: {
      proficienciesGained: {
        weapons: ['{@item Harbor Blade|Harbor}', '{@item Longbow|XPHB}'],
        weaponProficiencies: [{ 'Harbor Blade|Harbor': true, 'Longbow|XPHB': true }],
        tools: ["{@item Smith's Tools|Harbor}"],
      },
    },
  })
  expect(editorRows(updated.document, 'class')[1]).toMatchObject({
    classSpells: ['Foghorn|Harbor', 'Shield|XPHB', 'Unseen Servant'],
  })
  const equipment = asObject(editorRows(updated.document, 'class')[0]).startingEquipment
  expect(equipment).toEqual({
    defaultData: [{ A: [{ equipmentType: 'weaponSimple' }] }],
    default: [
      '(a) a {@filter simple weapon|items|source=Harbor|category=basic|type=simple weapon}',
    ],
    entries: [
      'Use {@item Harbor Blade|Harbor|our blade}; keep {@item Longbow|XPHB}.',
      '{@filter foreign|items|source=WorkshopOther|type=simple weapon}',
    ],
  })
  const catalog = makeGameDataFixture({
    itemsBase: [
      {
        name: 'Harbor Blade',
        source: 'Harbor',
        type: 'M|XPHB',
        weapon: true,
        weaponCategory: 'simple',
        startingEquipmentCategory: 'Basic',
      },
    ],
    itemTypes: [{ abbreviation: 'M', source: 'XPHB', name: 'Melee Weapon' }],
  })
  const validate = createHomebrewClassEquipmentValidator(catalog, new Set(['harbor']), 'one')
  expect(
    validate({ name: 'Harbor Mage', source: 'Harbor' }, homebrewClassEquipment.parse(equipment)),
  ).toBeUndefined()
  expect(
    validate(
      { name: 'Harbor Mage', source: 'Harbor' },
      homebrewClassEquipment.parse(
        asObject(editorRows(withClass.document, 'class')[0]).startingEquipment,
      ),
    ),
  ).toBeDefined()
  const inverse = updateDraftSource(updated, 'Workshop', 'WS', 'Workshop', '1', 'one')
  expect(asObject(editorRows(inverse.document, 'class')[0]).startingEquipment).toEqual(
    asObject(editorRows(withClass.document, 'class')[0]).startingEquipment,
  )
  expect(editorRows(updated.document, 'magicvariant')[0]).toMatchObject({
    source: 'Harbor',
    type: 'GV|XDMG',
    requires: [
      { name: 'Buckler', source: 'Harbor' },
      { name: 'Shield', source: 'XPHB' },
    ],
    inherits: { source: 'Harbor' },
  })
})

it('rebases the exact parent of an authored subclass and orders its marked gains by level', () => {
  const empty = newEditorDraft('Tide Paths', 'TP', 'TidePaths', '1', 'classic')
  const row = {
    name: 'Tidewalker',
    source: 'TidePaths',
    hd: { number: 1, faces: 8 },
    proficiency: ['dex', 'wis'],
  }
  let draft = writeClassDraft(empty, 0, row, [
    {
      name: 'Specialty improvement',
      level: 4,
      entries: ['Gain a specialty feature.'],
      gainSubclassFeature: true,
    },
    { name: 'Specialty', level: 2, entries: ['Choose a specialty.'], gainSubclassFeature: true },
    { name: 'Tide sense', level: 1, entries: ['You know the hour of the tide.'] },
  ])!
  draft = writeEditorRow(draft, 'subclass', 0, {
    name: 'Channel Guide',
    shortName: 'Channel',
    source: 'TidePaths',
    className: 'Tidewalker',
    classSource: 'TidePaths',
    subclassFeatures: [],
  })
  draft = writeSubclassDraftFeature(draft, 0, undefined, {
    name: 'Water route',
    level: 2,
    entries: ['You remember the path through shallow water.'],
  })!
  const parent = asObject(editorRows(draft.document, 'class')[0])
  expect(writeClassDraft(draft, 0, { ...parent, name: '' })).toBeUndefined()
  expect(writeClassDraft(draft, 0, { ...parent, name: 'Tide|Warden' })).toBeUndefined()
  draft = writeClassDraft(draft, 0, { ...parent, name: 'Tide Warden' })!
  draft = writeEditorRow(draft, 'item', 0, {
    ...homebrewPackFixture.item[0],
    source: 'TidePaths',
    type: 'G|XPHB',
  })
  draft = writeClassDraft(draft, 0, {
    ...asObject(editorRows(draft.document, 'class')[0]),
    startingEquipment: { defaultData: [{ _: ['Canvas Wrap|TidePaths'] }] },
  })!
  draft = updateDraftSource(draft, 'Harbor Paths', 'HP', 'HarborPaths', '1', 'classic')
  const result = validateEditorDraft(draft, base, base, { revision: null, packs: [] })
  expect(result).toMatchObject({
    preview: {
      counts: { classes: 1, subclasses: 1 },
      partial: { selection: { class: [0], subclass: [0] } },
    },
  })
  if (!('preview' in result) || !result.preview)
    throw new Error('Expected the class and subclass to be approved')
  expect(result.preview).not.toHaveProperty('data')
  const applied = prepareHomebrewPack(result.document!, base, [], undefined, true)
  if (!applied.ok) throw new Error('Expected a usable class projection after review')
  const cls = applied.data.classes.find(({ name }) => name === 'Tide Warden')
  expect(cls?.startingEquipment).toMatchObject({
    defaultData: [{ _: ['Canvas Wrap|HarborPaths'] }],
  })
  expect(
    cls?.classFeatureRefs
      ?.filter(({ gainSubclassFeature }) => gainSubclassFeature)
      .map(({ level }) => level),
  ).toEqual([2, 4])
  expect(cls?.subclasses?.[0]).toMatchObject({
    name: 'Channel Guide',
    className: 'Tide Warden',
    classSource: 'HarborPaths',
    subclassFeatureRefs: [
      { feature: { className: 'Tide Warden', classSource: 'HarborPaths', source: 'HarborPaths' } },
    ],
  })
})

it('keeps authored class features attached through a class rename, pack source change, and reload', () => {
  const empty = newEditorDraft('Harbor', 'HC', 'HarborClasses', '1', 'one')
  const row = {
    name: 'Harbor Sentinel',
    source: 'HarborClasses',
    hd: { number: 1, faces: 10 },
    proficiency: ['str', 'con'],
    classTableGroups: [
      {
        colLabels: ['Practice die'],
        rows: Array.from({ length: 20 }, () => [
          { type: 'dice', toRoll: [{ number: 1, faces: 6 }] },
        ]),
      },
    ],
  }
  const first = writeClassDraft(empty, 0, row, [
    {
      name: 'Tide Watch',
      level: 1,
      page: 0,
      entries: [
        'You watch over the harbor.',
        { type: 'table', rows: [[{ type: 'bonus', value: 2 }, 'Safe waters']] },
        {
          type: 'entries',
          name: 'Practice choices',
          entries: [
            {
              type: 'list',
              items: [
                'Keep this list note.',
                {
                  type: 'options',
                  count: 1,
                  style: 'list-hang-notitle',
                  entries: [
                    {
                      type: 'refOptionalfeature',
                      optionalfeature: 'Harbor Practice|HarborClasses',
                    },
                    { type: 'refOptionalfeature', optionalfeature: 'Archery' },
                    { type: 'refOptionalfeature', optionalfeature: 'Foreign Practice|Other' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ])!
  const renamed = writeClassDraft(first, 0, {
    ...asObject(editorRows(first.document, 'class')[0]),
    name: 'Tide Sentinel',
  })!
  const draft = updateDraftSource(renamed, 'Tide', 'TC', 'TideClasses', '1', 'one')
  const reviewed = validateEditorDraft(draft, base, base, { revision: null, packs: [] })
  expect(reviewed).toMatchObject({ preview: { counts: { classes: 1 } } })
  if (!('preview' in reviewed) || !reviewed.preview) throw new Error('Class review failed')
  const installed: InstalledHomebrewPack = {
    id: 'tide',
    filename: reviewed.filename,
    document: reviewed.document,
    sources: [{ id: 'TideClasses', name: 'Tide', version: '1' }],
    selection: reviewed.preview.partial?.selection,
  }
  const data = projectInstalledHomebrew(base, [installed]).data
  expect(data.classes[1]).toMatchObject({
    name: 'Tide Sentinel',
    source: 'TideClasses',
    classTableGroups: row.classTableGroups,
    classFeatureRefs: [
      { ref: 'Tide Watch|Tide Sentinel|TideClasses|1|TideClasses', feature: data.classFeatures[0] },
    ],
  })
  expect(data.classFeatures).toMatchObject([
    {
      name: 'Tide Watch',
      className: 'Tide Sentinel',
      classSource: 'TideClasses',
      level: 1,
      page: 0,
    },
  ])
  const block = getClassFeatureOptionBlocks(data.classFeatures[0].entries)[0]
  expect(block.block.entries).toEqual([
    { type: 'refOptionalfeature', optionalfeature: 'Harbor Practice|TideClasses' },
    { type: 'refOptionalfeature', optionalfeature: 'Archery' },
    { type: 'refOptionalfeature', optionalfeature: 'Foreign Practice|Other' },
  ])
  const edited = replaceClassFeatureOptionBlock(data.classFeatures[0].entries, block.path, {
    ...block.block,
    count: 2,
  })
  expect(getClassFeatureOptionBlocks(edited)[0].block).toMatchObject({
    count: 2,
    style: 'list-hang-notitle',
  })
  const removed = replaceClassFeatureOptionBlock(edited, block.path, undefined)
  expect(removed).toEqual([
    ...(data.classFeatures[0].entries?.slice(0, 2) ?? []),
    {
      type: 'entries',
      name: 'Practice choices',
      entries: [{ type: 'list', items: ['Keep this list note.'] }],
    },
  ])
  const onlyChoice = [{ type: 'list', items: [block.block] }]
  expect(
    replaceClassFeatureOptionBlock(
      onlyChoice,
      getClassFeatureOptionBlocks(onlyChoice)[0].path,
      undefined,
    ),
  ).toEqual([])
  const installedDraft = editInstalledPack(installed)
  const structuralEdit = writeClassDraft(
    installedDraft,
    0,
    asObject(editorRows(installedDraft.document, 'class')[0]),
    [{ ...data.classFeatures[0], entries: edited }],
  )!
  expect(
    validateEditorDraft(structuralEdit, data, base, { revision: 'installed', packs: [installed] }),
  ).toMatchObject({ issues: [expect.objectContaining({ path: 'class.0', kind: 'conflict' })] })

  const proseEdit = writeClassDraft(
    installedDraft,
    0,
    asObject(editorRows(installedDraft.document, 'class')[0]),
    [
      {
        ...data.classFeatures[0],
        entries: [
          'The harbor has a yearly ritual involving dancing.',
          ...(data.classFeatures[0].entries?.slice(1) ?? []),
        ],
      },
    ],
  )!
  const reviewedEdit = validateEditorDraft(proseEdit, data, base, {
    revision: 'installed',
    packs: [installed],
  })
  if (!('document' in reviewedEdit) || !reviewedEdit.document)
    throw new Error('Expected reviewed prose edit')
  const appliedEdit = prepareHomebrewPack(reviewedEdit.document, base, [installed], installed, true)
  if (!appliedEdit.ok) throw new Error('Expected approved prose edit to project')
  expect(appliedEdit.data.classFeatures.find(({ name }) => name === 'Tide Watch')?.page).toBe(0)
  expect(appliedEdit.data.classes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'Tide Sentinel',
        normalizedRules: expect.objectContaining({ ritualCasting: false, choiceDiagnostics: [] }),
      }),
    ]),
  )

  const oldInstall = { ...installed, selection: { spell: [], item: [] } }
  const oldData = projectInstalledHomebrew(base, [oldInstall]).data
  expect(oldData.classes).toEqual(base.classes)
  expect(oldData.homebrewReferences).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'Tide Watch', category: 'Class feature' }),
    ]),
  )

  const otherDraft = updateDraftSource(draft, 'Deep Tide', 'DT', 'DeepTide', '1', 'one')
  const other: InstalledHomebrewPack = {
    ...installed,
    id: 'deep-tide',
    document: JSON.stringify(otherDraft.document),
    sources: [{ id: 'DeepTide', name: 'Deep Tide', version: '1' }],
  }
  const listed = projectInstalledHomebrew(base, [{ ...installed, installed: false }, other])
  expect(listed.data.classes.slice(1).map(({ source }) => source)).toEqual(['DeepTide'])
  const restored = projectInstalledHomebrew(base, [installed, other])
  expect(restored.blocked).toEqual({})
  expect(
    restored.data.classes.slice(1).map(({ source, classFeatureRefs }) => ({
      source,
      featureSource: classFeatureRefs?.[0].feature?.source,
    })),
  ).toEqual([
    { source: 'TideClasses', featureSource: 'TideClasses' },
    { source: 'DeepTide', featureSource: 'DeepTide' },
  ])
})

it('rejects a class-only pack when a feature has two competing bodies', () => {
  const draft = newEditorDraft('Harbor', 'HC', 'HarborClasses', '1', 'classic')
  const feature = {
    name: 'Tide Watch',
    className: 'Harbor Sentinel',
    source: 'HarborClasses',
    classSource: 'HarborClasses',
    level: 1,
    entries: ['Watch the tide.'],
  }
  const raw = JSON.stringify({
    ...draft.document,
    class: [
      {
        name: feature.className,
        source: feature.source,
        hd: { number: 1, faces: 8 },
        proficiency: ['str', 'con'],
        classFeatures: ['Tide Watch|Harbor Sentinel|HarborClasses|1'],
      },
    ],
    classFeature: [feature, { ...feature, entries: ['A competing body.'] }],
  })
  const preview = prepareHomebrewPack(raw, base, [], undefined, true)
  expect(preview).toMatchObject({
    ok: false,
    issues: [expect.objectContaining({ path: 'class.0.classFeatures', kind: 'missing' })],
  })
  const unique = prepareHomebrewPack(
    JSON.stringify({ ...JSON.parse(raw), classFeature: [feature] }),
    base,
    [],
    undefined,
    true,
  )
  expect(unique).toMatchObject({
    ok: true,
    counts: { classes: 1 },
    partial: { selection: { class: [0] } },
  })
  const features = Array.from({ length: 64 }, (_, index) => ({
    ...feature,
    name: `Training ${index + 1}`,
    level: (index % 20) + 1,
    entries: [`Training rules ${index + 1}.`] as unknown[],
  }))
  const nestedRules = (depth: number): unknown =>
    depth === 0 ? 'Deep training rules.' : { type: 'entries', entries: [nestedRules(depth - 1)] }
  features[0].entries = [nestedRules(6)]
  const owner = {
    ...JSON.parse(raw).class[0],
    page: 0,
    proficiency: ['str', 'dex', 'con', 'int', 'wis', 'cha'],
    entries: ['A complete training tradition.'],
    fluff: { entries: ['An inline class history.'] },
    alias: ['Harbor Elder'],
    otherSources: [{ source: 'OldHarbor', page: 'intro' }],
    additionalSources: [{ source: 'HarborNotes', page: 0 }],
    referenceSources: ['HarborNotes'],
    reprintedAs: [{ uid: 'New Harbor Sentinel|NewHarbor', edition: 'one' }],
    classFeatures: features.map(
      (row) => `${row.name}|${row.className}|${row.classSource}|${row.level}|${row.source}`,
    ),
  }
  const document = { ...JSON.parse(raw), class: [owner], classFeature: features }
  const complete = prepareHomebrewPack(JSON.stringify(document), base, [], undefined, true)
  expect(complete.ok).toBe(true)
  if (!complete.ok) throw new Error('Expected a complete 64-feature class')
  const cls = complete.data.classes.find((row) => row.name === owner.name)!
  expect(cls.classFeatureRefs).toHaveLength(64)
  expect(cls.classFeatureRefs!.map(({ name }) => name)).toEqual(features.map(({ name }) => name))
  expect(complete.data.classFeatures.find((row) => row.name === features[0].name)?.entries).toEqual(
    features[0].entries,
  )
  expect(cls.reprintedAs).toEqual(owner.reprintedAs)
  expect(cls).toMatchObject({
    page: 0,
    proficiency: owner.proficiency,
    entries: owner.entries,
    fluff: owner.fluff,
    alias: owner.alias,
    otherSources: owner.otherSources,
    additionalSources: owner.additionalSources,
    referenceSources: owner.referenceSources,
  })
  const installed: InstalledHomebrewPack = {
    id: 'large-class',
    filename: 'large-class.json',
    document: JSON.stringify(document),
    sources: [{ id: feature.source, name: 'Harbor', version: '1' }],
    selection: complete.partial?.selection,
  }
  const reopened = editInstalledPack(installed)
  expect(editorRows(reopened.document, 'class')[0]).toMatchObject({
    classFeatures: owner.classFeatures,
    reprintedAs: owner.reprintedAs,
  })
  const lockedRename = writeClassDraft(reopened, 0, { ...owner, name: 'Renamed Harbor' })!
  expect(
    validateEditorDraft(lockedRename, complete.data, base, {
      revision: 'installed',
      packs: [installed],
    }),
  ).toMatchObject({ issues: [expect.objectContaining({ path: 'class.0', kind: 'conflict' })] })
  const fresh = writeClassDraft(draft, 0, owner, features)!
  const renamed = writeClassDraft(fresh, 0, { ...owner, name: 'Renamed Harbor' })!
  const renamedFeatures = Array.isArray(renamed.document.classFeature)
    ? renamed.document.classFeature.map(asObject)
    : []
  expect(renamedFeatures).toHaveLength(64)
  expect(renamedFeatures.every((row) => row.className === 'Renamed Harbor')).toBe(true)
  const renamedReview = validateEditorDraft(renamed, base, base, { revision: null, packs: [] })
  expect(renamedReview).toMatchObject({ preview: { counts: { classes: 1 } } })
  for (const invalid of [
    {
      ...document,
      classFeature: features.map((row, index) =>
        index === 0 ? { ...row, entries: [nestedRules(7)] } : row,
      ),
    },
    { ...document, classFeature: features.slice(0, -1) },
    {
      ...document,
      classFeature: [...features, { ...features[63], entries: ['Competing last feature.'] }],
    },
    {
      ...document,
      classFeature: features.map((row, index) =>
        index === 63 ? { ...row, classSource: 'Foreign' } : row,
      ),
    },
    {
      ...document,
      classFeature: features.map((row) => ({ ...row, level: 2 })),
      class: [
        {
          ...owner,
          classFeatures: features.map(
            (row) => `${row.name}|${row.className}|${row.classSource}|2|${row.source}`,
          ),
        },
      ],
    },
    {
      ...document,
      classFeature: [...features, { ...feature, name: 'Training 65' }],
      class: [
        {
          ...owner,
          classFeatures: [
            ...owner.classFeatures,
            `Training 65|${feature.className}|${feature.classSource}|1|${feature.source}`,
          ],
        },
      ],
    },
  ]) {
    const rejected = prepareHomebrewPack(JSON.stringify(invalid), base, [], undefined, true)
    expect(rejected.ok && rejected.counts.classes).not.toBe(1)
  }
})

it('blocks an invalid edited row even when its draft also contains a playable spell', () => {
  let draft = newEditorDraft('Workshop', 'OW', homebrewSource, '1', 'one')
  draft = writeEditorRow(draft, 'spell', 0, homebrewPackFixture.spell[0])
  draft = writeEditorRow(draft, 'spell', 1, {
    ...homebrewPackFixture.spell[0],
    name: 'Invalid Spark',
    level: 11,
  })
  expect(validateEditorDraft(draft, base, base, { revision: null, packs: [] })).toMatchObject({
    issues: [expect.objectContaining({ path: 'spell.1.level' })],
  })
})

it('preserves untouched fields and approvals on mixed updates and rejects a stale target', () => {
  const content = {
    ...homebrewPackFixture,
    spell: [
      { ...homebrewPackFixture.spell[0], entries: ['  ', ...homebrewPackFixture.spell[0].entries] },
    ],
    monster: [
      {
        name: 'Workshop Owl',
        source: homebrewSource,
        entries: [{ type: 'entries', name: 'Echo', entries: ['It repeats a phrase.'] }],
      },
    ],
  }
  const document = JSON.stringify(content)
  const preview = prepareHomebrewPack(document, base, [], undefined, true)
  expect(preview.ok && preview.partial).toBeTruthy()
  if (!preview.ok || !preview.partial) throw new Error('Expected a mixed pack')
  const installed: InstalledHomebrewPack = {
    id: 'oakfield',
    document,
    filename: 'oakfield.json',
    sources: [{ id: homebrewSource, name: 'Oakfield Workshop', version: '1.0.0' }],
    selection: preview.partial.selection,
  }
  const draft = editInstalledPack(installed)
  const edited = writeEditorRow(draft, 'spell', 0, {
    ...asObject(editorRows(draft.document, 'spell')[0]),
    level: 2,
  })
  const result = validateEditorDraft(edited, preview.data, base, {
    revision: 'current',
    packs: [installed],
  })
  expect(result).toHaveProperty('document')
  if (!result.document) throw new Error(JSON.stringify(result.issues))
  expect(JSON.parse(result.document)).toEqual({
    ...content,
    spell: [{ ...content.spell[0], level: 2 }],
  })
  expect(result.preview.partial?.selection).toEqual(installed.selection)
  expect(
    validateEditorDraft(edited, preview.data, base, {
      revision: 'updated',
      packs: [{ ...installed, document: JSON.stringify({ ...content, item: [] }) }],
    }),
  ).toMatchObject({ issues: [expect.objectContaining({ kind: 'conflict' })] })
})

it('validates replacements against their real position in the installed library', () => {
  const early: InstalledHomebrewPack = {
    id: 'early',
    filename: 'early.json',
    document: JSON.stringify(homebrewPackFixture),
    sources: [{ id: homebrewSource, name: 'Oakfield Workshop', version: '1.0.0' }],
  }
  const lateSource = 'LatePrinting'
  const lateDocument = {
    _meta: {
      edition: 'one',
      sources: [{ json: lateSource, full: 'Late Printing', abbreviation: 'LP', version: '1' }],
    },
    subclass: [
      {
        name: 'Gallery of Mirrors',
        shortName: 'Mirrors',
        source: lateSource,
        className: 'Wizard',
        classSource: 'XPHB',
        subclassFeatures: [`Mirror Gate|Wizard|XPHB|Mirrors|${lateSource}|3`],
      },
    ],
    subclassFeature: [
      {
        name: 'Mirror Gate',
        source: lateSource,
        className: 'Wizard',
        classSource: 'XPHB',
        subclassShortName: 'Mirrors',
        subclassSource: lateSource,
        level: 3,
        entries: ['Open a mirror.'],
      },
    ],
  }
  const late: InstalledHomebrewPack = {
    id: 'late',
    filename: 'late.json',
    document: JSON.stringify(lateDocument),
    sources: [{ id: lateSource, name: 'Late Printing', version: '1' }],
    selection: { spell: [], item: [], subclass: [0] },
  }
  const candidate = JSON.stringify({
    ...homebrewPackFixture,
    spell: [
      {
        ...homebrewPackFixture.spell[0],
        classes: {
          fromSubclass: [
            {
              class: { name: 'Wizard', source: 'XPHB' },
              subclass: { name: 'Gallery of Mirrors', shortName: 'Mirrors', source: lateSource },
            },
          ],
        },
      },
    ],
  })
  // Cross-pack spell grants are intentionally unavailable. When the late source is
  // earlier in order, the diagnostic should distinguish this from a missing printing.
  const projected = projectInstalledHomebrew(base, [late])
  expect(projected.data.classes[0].subclasses?.map(({ name }) => name)).toContain(
    'Gallery of Mirrors',
  )
  expect(prepareHomebrewPack(candidate, base, [late, early], early)).toMatchObject({
    ok: false,
    issues: [
      expect.objectContaining({ path: 'spell.0.classes.fromSubclass.0', kind: 'unsupported' }),
    ],
  })
  expect(prepareHomebrewPack(candidate, base, [early, late], early)).toMatchObject({
    ok: false,
    issues: [expect.objectContaining({ path: 'spell.0.classes.fromSubclass.0', kind: 'missing' })],
  })
})

it('refuses to rewrite opaque imported numbers that cannot round-trip', () => {
  const document = JSON.stringify({ ...homebrewPackFixture, toolMetric: 'RAW_NUM' }).replace(
    '"RAW_NUM"',
    '0.1234567890123456789',
  )
  const installed: InstalledHomebrewPack = {
    id: 'oakfield',
    document,
    filename: 'oakfield.json',
    sources: [{ id: homebrewSource, name: 'Oakfield Workshop', version: '1.0.0' }],
    selection: { spell: [0], item: [0] },
  }
  const draft = writeEditorRow(editInstalledPack(installed), 'spell', 0, {
    ...homebrewPackFixture.spell[0],
    level: 2,
  })
  expect(
    validateEditorDraft(draft, base, base, { revision: 'current', packs: [installed] }),
  ).toMatchObject({
    issues: [
      expect.objectContaining({
        kind: 'unsupported',
        message: expect.stringContaining('round-trip'),
      }),
    ],
  })
})

it('opens pre-Feat saved drafts and validates new feat rows without silently dropping them', async () => {
  const storageKey = 'tb:homebrew-editor-drafts'
  const draft = newEditorDraft('Workshop', 'OW', homebrewSource, '1', 'one')
  const original = writeEditorRow(draft, 'item', 0, homebrewPackFixture.item[0])
  await set(storageKey, [{ ...original, changed: { item: [0], spell: [] } }])
  try {
    const [restored] = await readEditorDrafts()
    let edited = writeEditorRow(restored, 'feat', 0, {
      name: 'Workshop Discipline',
      source: homebrewSource,
      entries: ['Practice a steady stance.'],
      ability: [{ choose: { from: [], amount: 1 } }],
    })
    const library = { revision: null, packs: [] }
    expect(validateEditorDraft(edited, base, base, library)).toMatchObject({
      issues: [expect.objectContaining({ path: expect.stringMatching(/^feat\.0\.ability/) })],
    })
    edited = writeEditorRow(edited, 'feat', 0, {
      ...asObject(editorRows(edited.document, 'feat')[0]),
      ability: [{ str: 1 }],
    })
    await saveEditorDraft(edited)
    const [reopened] = await readEditorDrafts()
    expect(validateEditorDraft(reopened, base, base, library)).toMatchObject({
      preview: { counts: { feats: 1, items: 1 } },
    })
  } finally {
    await del(storageKey)
  }
})

it('updates exact local background dependencies when editing the source ID of a saved draft', () => {
  const initial = newEditorDraft('Workshop', 'OW', homebrewSource, '1', 'one')
  const feat = {
    name: 'Workshop Watch',
    category: 'O',
    source: homebrewSource,
    entries: ['Stay sharp.'],
  }
  const draft = writeEditorRow(
    writeEditorRow(
      writeEditorRow(initial, 'item', 0, homebrewPackFixture.item[0]),
      'feat',
      0,
      feat,
    ),
    'background',
    0,
    {
      name: 'Workshop Helper',
      source: homebrewSource,
      entries: ['Help in the workshop.'],
      ability: [{ choose: { weighted: { from: ['int', 'wis', 'cha'], weights: [2, 1] } } }],
      feats: [{ [`Workshop Watch|${homebrewSource}`]: true }],
      startingEquipment: [
        { _: [`${homebrewPackFixture.item[0].name}|${homebrewSource}`, 'Rope|XPHB'] },
      ],
    },
  )
  const edited = updateDraftSource(draft, 'Workshop', 'OW', 'UpdatedWorkshop', '1', 'one')
  const catalog = { ...base, items: [{ name: 'Rope', source: 'XPHB', type: 'G|XPHB' }] }
  expect(
    validateEditorDraft(edited, catalog, catalog, { revision: null, packs: [] }),
  ).toMatchObject({
    preview: { counts: { feats: 1, items: 1, backgrounds: 1 } },
  })
  expect(editorRows(edited.document, 'background')).toMatchObject([
    {
      source: 'UpdatedWorkshop',
      feats: [{ 'Workshop Watch|UpdatedWorkshop': true }],
      startingEquipment: [
        { _: [`${homebrewPackFixture.item[0].name}|UpdatedWorkshop`, 'Rope|XPHB'] },
      ],
    },
  ])
})

it('keeps an invalid background draft inspectable when its ability declaration is malformed', () => {
  const view = renderToStaticMarkup(
    createElement(DraftBackgroundPreview, {
      edition: '2024',
      row: {
        name: 'Unfinished Archivist',
        ability: [null, { choose: { weighted: { from: {}, weights: [2, 1] } } }],
      },
    }),
  )
  expect(view).toContain('Unfinished Archivist')
  expect(view).not.toContain('Ability score increases')
})

it('edits and rebases exact subclass features without deleting a sibling subclass’s feature', () => {
  const initial = newEditorDraft('Workshop', 'OW', homebrewSource, '1', 'one')
  const subclass = (name: string, shortName: string) => ({
    name,
    shortName,
    source: homebrewSource,
    className: 'Wizard',
    classSource: 'XPHB',
    subclassFeatures: [],
  })
  let draft = writeEditorRow(initial, 'subclass', 0, subclass('North Workshop', 'North'))
  draft = writeEditorRow(draft, 'subclass', 1, subclass('South Workshop', 'South'))
  const first = writeSubclassDraftFeature(draft, 0, undefined, {
    name: 'Workshop Portal',
    level: 3,
    entries: ['Open a doorway north.'],
  })
  if (!first) throw new Error('Expected first feature to be authored')
  const second = writeSubclassDraftFeature(first, 1, undefined, {
    name: 'Workshop Portal',
    level: 3,
    entries: ['Open a doorway south.'],
  })
  if (!second) throw new Error('Expected separate feature owner')
  const renamed = writeSubclassDraftFeature(second, 0, 0, { name: 'Northern Portal' })
  if (!renamed) throw new Error('Expected first feature to be renamed')
  const renamedSource = updateDraftSource(renamed, 'Workshop', 'OW', 'Workshop2', '1', 'one')
  const retained = removeNewEditorRow(renamedSource, 'subclass', 1)
  expect(retained.document.subclass).toMatchObject([
    {
      className: 'Wizard',
      classSource: 'XPHB',
      source: 'Workshop2',
      subclassFeatures: ['Northern Portal|Wizard|XPHB|North|Workshop2|3|Workshop2'],
    },
  ])
  expect(retained.document.subclassFeature).toMatchObject([
    {
      name: 'Northern Portal',
      source: 'Workshop2',
      subclassSource: 'Workshop2',
      entries: ['Open a doorway north.'],
    },
  ])
  expect(validateEditorDraft(retained, base, base, { revision: null, packs: [] })).toMatchObject({
    preview: { counts: { subclasses: 1 } },
  })
})

it('authors a classless spell and preserves inverse references through validated JSON and reopen', () => {
  const draft = newEditorDraft('Workshop', 'OW', homebrewSource, '1', 'one')
  const spell = {
    ...homebrewPackFixture.spell[0],
    classes: {},
    foundryAdvice: { unused: true },
    conditionInflict: { unused: true },
    entries: [
      'First text.',
      { type: 'image', href: { type: 'external', url: 'ignored' } },
      'Last text.',
    ],
    fluff: { entries: ['Description survives.'], images: [{ unsupportedImageShape: true }] },
    feats: [{ name: 'A granting feat', source: 'Other' }],
  }
  const written = writeEditorRow(draft, 'spell', 0, spell)
  const reviewed = validateEditorDraft(written, base, base, { revision: 'none', packs: [] })
  expect(reviewed).toHaveProperty('document')
  if (!reviewed.document) throw Error(JSON.stringify(reviewed.issues))
  const reopened = editInstalledPack({
    id: 'classless',
    filename: 'classless.json',
    document: reviewed.document,
    sources: [{ id: homebrewSource, name: 'Workshop', version: '1' }],
  })
  expect(editorRows(reopened.document, 'spell')[0]).toEqual(spell)
})

it('keeps multiple fixed currency rows separately editable instead of flattening the package', () => {
  const markup = renderToStaticMarkup(
    createElement(ClassEquipmentFields, {
      row: {
        name: 'Harbor Guard',
        source: homebrewSource,
        startingEquipment: { defaultData: [{ _: ['Rope|PHB', { value: 100 }, { value: 200 }] }] },
      },
      patch: () => undefined,
    }),
  )
  expect(markup).toContain('Entry 1 item printing')
  expect(markup).toContain('Entry 2 money (cp)')
  expect(markup).toContain('Entry 3 money (cp)')
  expect(markup).not.toContain('Starting money (cp)')
})
