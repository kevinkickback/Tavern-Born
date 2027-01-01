import { expect, test } from 'vitest'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { projectHomebrewBundles } from '@/lib/homebrew/bundleActivation'
import { createHomebrewExport } from '@/lib/homebrew/collectionExport'
import {
  applyHomebrewCollectionChange,
  createHomebrewDependencyResolver,
  finalizeHomebrewCollection,
  homebrewCollection,
  reconcileHomebrewEntries,
} from '@/lib/homebrew/collectionModel'
import {
  materializeHomebrewEntry,
  resumeHomebrewEntry,
  startHomebrewEntry,
} from '@/lib/homebrew/entryWorkflow'
import { getHomebrewEntries, homebrewPackDocument } from '@/lib/homebrew/libraryEntries'
import { prepareHomebrewChange } from '@/lib/homebrew/prepareHomebrewChange'
import { readHomebrewLibrary, serializeHomebrewLibrary } from '@/lib/storage/homebrewLibrary'
import type { HomebrewLibrary, InstalledHomebrewPack } from '@/types/homebrew'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeSpellFixture,
} from '../fixtures/gameDataFixtures'
import {
  homebrewCreatureFixture,
  homebrewPackFixture,
  homebrewPsionicFixture,
  homebrewSource,
} from '../fixtures/homebrewPackFixture'

const pack: InstalledHomebrewPack = {
  id: 'original',
  filename: 'original.json',
  document: JSON.stringify(homebrewPackFixture, null, 2),
  sources: [{ id: homebrewSource, name: 'Workshop', version: '1.0.0' }],
}
const legacy: HomebrewLibrary = { revision: 'old', packs: [pack] }

const dependencyBase = () =>
  makeGameDataFixture({
    classes: [makeClassFixture({ source: 'XPHB' })],
    sources: [{ abbreviation: 'XPHB', name: 'Core', group: 'core' }],
    itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }],
  })

async function installDependencyDocument(document: unknown) {
  const base = dependencyBase()
  const installed = await prepareHomebrewChange(
    base,
    base,
    {
      homebrewLibrary: { revision: null, packs: [] },
      homebrewBlocked: {},
      change: {
        kind: 'install',
        filename: 'dependencies.json',
        document: JSON.stringify(document),
        allowMixed: true,
      },
    },
    new AbortController().signal,
  )
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(installed.library))
  expect(reopened).not.toBeNull()
  return homebrewCollection(reopened!)
}

test('species semantic fixed and explicit spell pools survive selected-child export and strict reimport', async () => {
  const spell = {
    ...homebrewPackFixture.spell[0],
    level: 0,
    entries: [`See {@item Canvas Wrap|${homebrewSource}}.`],
  }
  const race = {
    name: 'Signalfolk',
    source: homebrewSource,
    size: ['M'],
    speed: 30,
    entries: ['Signal traits.'],
    additionalSpells: [{ ability: 'int', known: { 1: [`${spell.name}|${homebrewSource}#c`] } }],
  }
  const child = {
    name: 'Signal Child',
    source: homebrewSource,
    raceName: race.name,
    raceSource: homebrewSource,
    entries: ['Signal child traits.'],
    additionalSpells: [
      {
        ability: 'wis',
        known: { 1: [{ choose: { from: [`${spell.name}#c|${homebrewSource}`], count: 1 } }] },
      },
    ],
  }
  const collection = await installDependencyDocument({
    ...homebrewPackFixture,
    spell: [spell],
    race: [race],
    subrace: [child],
  })
  const root = collection.entries.find(({ family }) => family === 'subrace')!
  const output = createHomebrewExport(collection, [root.id, root.id], {
    id: 'child',
    name: 'Child',
    description: '',
  })
  expect(output).toMatchObject({
    spell: [spell],
    race: [race],
    subrace: [child],
    item: homebrewPackFixture.item,
  })
  const plan = planHomebrewImport(
    JSON.stringify(output),
    'child.json',
    { revision: null, packs: [] },
    false,
  )
  expect(plan.bundleIdentities).toHaveLength(1)
  const base = dependencyBase()
  const imported = await prepareHomebrewChange(
    base,
    base,
    {
      homebrewLibrary: { revision: null, packs: [] },
      homebrewBlocked: {},
      change: { kind: 'import', ...plan },
    },
    new AbortController().signal,
  )
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(imported.library))!
  expect(reopened).not.toBeNull()
  const entries = homebrewCollection(reopened).entries
  expect(
    entries
      .filter(({ approved }) => approved)
      .map(({ family }) => family)
      .sort(),
  ).toEqual(['item', 'race', 'spell', 'subrace'])
  expect(reopened.bundles?.find(({ id }) => id === 'child')?.entryIds).toEqual([
    entries.find(({ family }) => family === 'subrace')!.id,
  ])
})

test('species filter dependencies preserve all eligible local choices and release only after clearing the declaration', async () => {
  const spell = { ...homebrewPackFixture.spell[0], level: 0 }
  const spells = [
    spell,
    { ...spell, name: 'Other Spark' },
    { ...spell, name: 'Higher Spark', level: 1 },
    {
      ...spell,
      name: 'Wrong Class',
      classes: { fromClassList: [{ name: 'Cleric', source: 'XPHB' }] },
    },
    { ...spell, name: 'Reference Spark' },
  ]
  const race = {
    name: 'Signalfolk',
    source: homebrewSource,
    size: ['M'],
    speed: 30,
    entries: ['Signal traits.'],
    additionalSpells: [{ ability: 'int', known: { 1: [{ choose: 'level=0|class=Wizard' }] } }],
  }
  let collection = await installDependencyDocument({
    ...homebrewPackFixture,
    spell: spells,
    race: [race],
  })
  collection = finalizeHomebrewCollection({
    ...collection,
    entries: collection.entries.map((entry) =>
      (entry.row as { name: string }).name === 'Reference Spark'
        ? { ...entry, approved: false }
        : entry,
    ),
  })
  const root = collection.entries.find(({ family }) => family === 'race')!
  const providers = collection.entries.filter(({ row }) =>
    [spell.name, 'Other Spark'].includes((row as { name: string }).name),
  )
  expect(createHomebrewDependencyResolver(collection)(root)).toEqual(providers.map(({ id }) => id))
  const output = createHomebrewExport(collection, [root.id]) as { spell: unknown[] }
  expect(output.spell).toEqual(spells.slice(0, 2))
  const preview = prepareHomebrewPack(JSON.stringify(output), dependencyBase(), [], undefined, true)
  expect(preview.ok).toBe(true)
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  expect(preview.partial?.selection.race).toEqual([0])
  expect(() =>
    applyHomebrewCollectionChange(collection, { kind: 'delete-entry', id: providers[0].id }),
  ).toThrow(/dependent entries first: Signalfolk/)
  const batch = applyHomebrewCollectionChange(collection, {
    kind: 'create-bundle',
    bundle: {
      id: 'all',
      name: 'All',
      description: '',
      entryIds: [root.id, ...providers.map(({ id }) => id)],
      referenceOriginIds: [],
    },
  })
  expect(
    applyHomebrewCollectionChange(batch, {
      kind: 'delete-bundle',
      id: 'all',
      deleteEntries: true,
    }).entries.some(({ id }) => id === root.id),
  ).toBe(false)
  const cleared = finalizeHomebrewCollection({
    ...collection,
    entries: collection.entries.map((entry) =>
      entry.id === root.id ? { ...entry, row: { ...race, additionalSpells: [] } } : entry,
    ),
  })
  expect(
    createHomebrewDependencyResolver(cleared)(cleared.entries.find(({ id }) => id === root.id)!),
  ).toEqual([])
  const removed = applyHomebrewCollectionChange(cleared, {
    kind: 'delete-entry',
    id: providers[0].id,
  })
  expect(readHomebrewLibrary(serializeHomebrewLibrary(removed))).not.toBeNull()
  expect(removed.entries.some(({ id }) => id === providers[1].id)).toBe(true)
})

test('background category dependencies export the admitted Origin feat pool without unrelated rows', async () => {
  const feat = {
    name: 'Signal Origin',
    source: homebrewSource,
    category: 'O',
    entries: ['Signal origin.'],
  }
  const feats = [
    feat,
    { ...feat, name: 'Other Origin' },
    { ...feat, name: 'General Option', category: 'G' },
    { ...feat, name: 'Reference Origin' },
  ]
  const background = {
    name: 'Port Reporter',
    source: homebrewSource,
    ability: [{ choose: { weighted: { from: ['int', 'wis', 'cha'], weights: [2, 1] } } }],
    feats: [{ anyFromCategory: { category: ['O'], count: 1 } }],
    entries: ['Port reporter.'],
  }
  let collection = await installDependencyDocument({
    _meta: homebrewPackFixture._meta,
    feat: feats,
    background: [background],
  })
  collection = finalizeHomebrewCollection({
    ...collection,
    entries: collection.entries.map((entry) =>
      (entry.row as { name: string }).name === 'Reference Origin'
        ? { ...entry, approved: false }
        : entry,
    ),
  })
  const root = collection.entries.find(({ family }) => family === 'background')!
  const providers = collection.entries.filter(({ row }) =>
    [feat.name, 'Other Origin'].includes((row as { name: string }).name),
  )
  expect(createHomebrewDependencyResolver(collection)(root)).toEqual(providers.map(({ id }) => id))
  const output = createHomebrewExport(collection, [root.id]) as { feat: unknown[] }
  expect(output.feat).toEqual(feats.slice(0, 2))
  const preview = prepareHomebrewPack(JSON.stringify(output), dependencyBase(), [], undefined, true)
  expect(preview.ok).toBe(true)
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  expect(preview.partial?.selection.background).toEqual([0])
  expect(() =>
    applyHomebrewCollectionChange(collection, { kind: 'delete-entry', id: providers[0].id }),
  ).toThrow(/dependent entries first: Port Reporter/)
  const cleared = finalizeHomebrewCollection({
    ...collection,
    entries: collection.entries.map((entry) =>
      entry.id === root.id
        ? {
            ...entry,
            row: { ...background, feats: [{ [`${feat.name}|${homebrewSource}`]: true }] },
          }
        : entry,
    ),
  })
  expect(
    createHomebrewDependencyResolver(cleared)(cleared.entries.find(({ id }) => id === root.id)!),
  ).toEqual([providers[0].id])
  expect(
    applyHomebrewCollectionChange(cleared, {
      kind: 'delete-entry',
      id: providers[1].id,
    }).entries.some(({ id }) => id === providers[0].id),
  ).toBe(true)
})

test('wrapped imports reject unsafe numeric tokens before rounding while standalone imports retain bytes', () => {
  const document = JSON.stringify({
    _meta: homebrewPackFixture._meta,
    spell: homebrewPackFixture.spell,
    opaque: 'RAW_NUMBER',
  }).replace('"RAW_NUMBER"', '1000000000000000100')
  const empty = { revision: null, packs: [] }
  const wrapped = `{"_tavernBornBundle":{"version":1,"name":"Exact","description":""},"documents":[${document}]}`
  expect(() => planHomebrewImport(wrapped, 'wrapped.json', empty, false)).toThrow(/numeric/)
  expect(planHomebrewImport(document, 'original.json', empty, false).documents[0].document).toBe(
    document,
  )
  expect(
    planHomebrewImport(wrapped.replace('1000000000000000100', '42'), 'safe.json', empty, false)
      .documents[0].document,
  ).toContain('"opaque":42')
  expect(
    planHomebrewImport(
      wrapped.replace('1000000000000000100', '1e21'),
      'exact-large.json',
      empty,
      false,
    ).documents[0].document,
  ).toContain('"opaque":1e+21')
})

test.each([
  false,
  true,
])('unsafe managed-only legacy originals survive migration and owned writes (personal=%s)', (personal) => {
  const document = JSON.stringify(
    {
      _meta: homebrewPackFixture._meta,
      ...(personal && { _tavernBorn: { personal: true } }),
      spell: [{ ...homebrewPackFixture.spell[0], opaque: 'RAW_NUMBER' }],
    },
    null,
    2,
  ).replace('"RAW_NUMBER"', personal ? '1000000000000000100' : '9007199254740993')
  const migrated = finalizeHomebrewCollection({ ...legacy, packs: [{ ...pack, document }] })
  expect(migrated.entries).toEqual([])
  expect(migrated.origins).toHaveLength(1)
  expect(migrated.origins[0].originalDocument).toBe(document)
  expect(migrated.packs[0].document).toBe(document)
  const owner = migrated.bundles.find(({ referenceOriginIds }) =>
    referenceOriginIds.includes(pack.id),
  )!
  expect(owner).toBeDefined()
  const data = makeGameDataFixture({ spells: [makeSpellFixture({ source: homebrewSource })] })
  expect(
    filterCharacterGameData(projectHomebrewBundles(data, migrated), {
      allowedSources: [homebrewSource, `HB-BUNDLE:${owner.id}`],
    }).spells,
  ).toEqual([])
  if (!personal) {
    const archived = finalizeHomebrewCollection({
      ...legacy,
      packs: [{ ...pack, document, installed: false }],
    })
    expect(archived.bundles[0].archived).toBe(true)
    expect(readHomebrewLibrary(serializeHomebrewLibrary(archived))?.packs[0].document).toBe(
      document,
    )
    expect(projectHomebrewBundles(data, archived).homebrewActivation?.bundles).toEqual({})
    const restored = applyHomebrewCollectionChange(archived, {
      kind: 'restore-bundle',
      id: archived.bundles[0].id,
    })
    expect(restored.packs[0].document).toBe(document)
    expect(restored.entries).toEqual([])
    expect(
      filterCharacterGameData(projectHomebrewBundles(data, restored), {
        allowedSources: [homebrewSource, `HB-BUNDLE:${owner.id}`],
      }).spells,
    ).toEqual([])
  }
  const renamed = applyHomebrewCollectionChange(migrated, {
    kind: 'edit-bundle',
    id: owner.id,
    name: 'Read-only original',
    description: 'Kept exactly',
  })
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(renamed))!
  expect(reopened.origins?.[0].originalDocument).toBe(document)
  expect(reopened.packs[0].document).toBe(document)
  expect(() => createHomebrewExport(reopened, [], owner)).toThrow(/original import/)
  const copied = applyHomebrewCollectionChange(reopened, { kind: 'duplicate-bundle', id: owner.id })
  const firstDeleted = applyHomebrewCollectionChange(copied, {
    kind: 'delete-bundle',
    id: owner.id,
  })
  expect(firstDeleted.packs[0].document).toBe(document)
  const lastDeleted = applyHomebrewCollectionChange(firstDeleted, {
    kind: 'delete-bundle',
    id: firstDeleted.bundles[0].id,
  })
  expect(lastDeleted.origins).toEqual([])
  expect(readHomebrewLibrary(serializeHomebrewLibrary(lastDeleted))?.packs).toEqual([])
})

test('migration preserves exact content bytes and stable IDs across membership-only writes and reopen', () => {
  const initial = homebrewCollection(legacy)
  const spell = initial.entries.find(({ family }) => family === 'spell')!
  const duplicate = applyHomebrewCollectionChange(initial, {
    kind: 'duplicate-bundle',
    id: 'original',
  })
  const second = duplicate.bundles.find(({ id }) => id !== 'original')!
  const removed = applyHomebrewCollectionChange(duplicate, {
    kind: 'members',
    id: 'original',
    entryIds: [spell.id],
    remove: true,
  })
  expect(removed.entries).toEqual(initial.entries)
  expect(removed.packs[0].document).toBe(pack.document)
  expect(removed.bundles.find(({ id }) => id === second.id)?.entryIds).toContain(spell.id)
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(removed))!
  expect(reopened).not.toBeNull()
  const undo = applyHomebrewCollectionChange(reopened, {
    kind: 'members',
    id: 'original',
    entryIds: [spell.id],
  })
  expect(undo.packs[0].document).toBe(pack.document)
  expect(undo.entries).toEqual(initial.entries)
  const deletedGroup = applyHomebrewCollectionChange(undo, {
    kind: 'delete-bundle',
    id: 'original',
  })
  expect(deletedGroup.entries).toEqual(initial.entries)
})

test('deleting an entry remaps approved indices and stale bound work cannot resurrect it', () => {
  const row = homebrewPackFixture.spell[0]
  const partial = {
    ...pack,
    selection: { spell: [1], item: [] },
    document: JSON.stringify({
      ...homebrewPackFixture,
      spell: [{ ...row, name: 'Unapproved' }, row],
    }),
  }
  const initial = homebrewCollection({ revision: 'old', packs: [partial] })
  const unused = initial.entries.find(({ family, approved }) => family === 'spell' && !approved)!
  const selected = initial.entries.find(({ family, approved }) => family === 'spell' && approved)!
  const draft = resumeHomebrewEntry(partial, 'spell', 1, [], initial)
  const pruned = applyHomebrewCollectionChange(initial, { kind: 'delete-entry', id: unused.id })
  expect(pruned.packs[0].selection?.spell).toEqual([0])
  expect(materializeHomebrewEntry(draft, 'spell', 1, pruned).index).toBe(0)
  const deleted = applyHomebrewCollectionChange(pruned, { kind: 'delete-entry', id: selected.id })
  expect(JSON.parse(deleted.packs[0].document).spell).toBeUndefined()
  expect(() => materializeHomebrewEntry(draft, 'spell', 1, deleted)).toThrow('deleted')
  expect(readHomebrewLibrary(serializeHomebrewLibrary(deleted))?.deletedEntries).toHaveLength(0)
})

test('editing a shared entry retains one identity and every membership', () => {
  const initial = homebrewCollection(legacy)
  const duplicate = applyHomebrewCollectionChange(initial, {
    kind: 'duplicate-bundle',
    id: 'original',
  })
  const spell = initial.entries.find(({ family }) => family === 'spell')!
  const document = JSON.parse(pack.document)
  document.spell[0].entries = ['Updated rules.']
  const edited = reconcileHomebrewEntries(
    duplicate,
    [{ ...pack, document: JSON.stringify(document) }],
    { originId: pack.id, family: 'spell', index: 0, id: spell.id },
  )
  expect(edited.bundles.every(({ entryIds }) => entryIds.includes(spell.id))).toBe(true)
  expect(edited.entries.find(({ id }) => id === spell.id)?.row).toMatchObject({
    entries: ['Updated rules.'],
  })
})

test.each([
  {
    name: 'reordered duplicate identities prefer equal bodies before the unique remaining edit',
    before: ['one', 'two', 'one'],
    after: ['two', 'one', 'edited'],
    owners: [1, 0, 2],
  },
  {
    name: 'an ambiguous changed body gets a new ID without consuming either original',
    before: ['one', 'two'],
    after: ['edited', 'two', 'one'],
    owners: [null, 1, 0],
  },
  {
    name: 'identical duplicate bodies consume each previous ID only once in order',
    before: ['one', 'one'],
    after: ['one', 'one'],
    owners: [0, 1],
  },
])('entry reconciliation: $name', ({ before, after, owners }) => {
  const document = (rules: string[], status: string) =>
    JSON.stringify({
      _meta: { ...homebrewPackFixture._meta, status },
      spell: rules.map((text) => ({ ...homebrewPackFixture.spell[0], entries: [text] })),
    })
  const original = { ...pack, document: document(before, 'ready') }
  const initial = homebrewCollection({ revision: 'before', packs: [original] })
  const priorIds = initial.entries.map(({ id }) => id)
  const edited = reconcileHomebrewEntries(initial, [
    { ...original, document: document(after, 'wip') },
  ])
  expect(edited.entries.map(({ row }) => (row as { entries: string[] }).entries[0])).toEqual(after)
  for (const [index, owner] of owners.entries()) {
    if (owner === null) expect(priorIds).not.toContain(edited.entries[index].id)
    else expect(edited.entries[index].id).toBe(priorIds[owner])
  }
  expect(new Set(edited.entries.map(({ id }) => id)).size).toBe(after.length)
  expect(initial.entries.map(({ id }) => id)).toEqual(priorIds)
})

test('entry export excludes unrelated rows and group export deduplicates shared members', () => {
  const initial = homebrewCollection(legacy)
  const spell = initial.entries.find(({ family }) => family === 'spell')!
  const output = createHomebrewExport(initial, [spell.id]) as Record<string, unknown>
  expect(output.spell).toEqual([spell.row])
  expect(output.item).toBeUndefined()
  const bundle = createHomebrewExport(initial, [spell.id, spell.id], {
    id: 'shared',
    name: 'Shared',
    description: 'A group',
  }) as { spell: unknown[] }
  expect(bundle.spell).toHaveLength(1)
})

test('version 3 rejects dangling memberships and duplicate stable entry IDs', () => {
  const value = serializeHomebrewLibrary(legacy)
  expect(
    readHomebrewLibrary({ ...value, entries: [...value.entries, value.entries[0]] }),
  ).toBeNull()
  expect(
    readHomebrewLibrary({ ...value, bundles: [{ ...value.bundles[0], entryIds: ['missing'] }] }),
  ).toBeNull()
})

import { planHomebrewImport } from '@/lib/homebrew/collectionImport'

test('same-source import skips or explicitly updates matching identities without replacing unrelated content', () => {
  const initial = homebrewCollection(legacy)
  const incoming = {
    _meta: homebrewPackFixture._meta,
    spell: [{ ...homebrewPackFixture.spell[0], entries: ['New rules.'] }],
  }
  const skipped = planHomebrewImport(JSON.stringify(incoming), 'renamed.json', initial, false)
  expect(skipped.skipped).toBe(1)
  expect(JSON.parse(skipped.documents[0].document).spell).toEqual(homebrewPackFixture.spell)
  expect(JSON.parse(skipped.documents[0].document).item).toEqual(homebrewPackFixture.item)
  const updated = planHomebrewImport(JSON.stringify(incoming), 'renamed.json', initial, true)
  expect(updated.updated).toBe(1)
  expect(JSON.parse(updated.documents[0].document).spell[0].entries).toEqual(['New rules.'])
  expect(updated.documents[0].identities).toHaveLength(1)
})

test('bundle roundtrip distinguishes member roots from dependency closure and refuses conflicting source editions', () => {
  const first = homebrewPackFixture.spell[0]
  const document = {
    ...homebrewPackFixture,
    spell: [
      first,
      { ...first, name: 'Companion', entries: [`See {@spell ${first.name}|${homebrewSource}}.`] },
    ],
  }
  const collection = homebrewCollection({
    revision: 'ready',
    packs: [{ ...pack, document: JSON.stringify(document) }],
  })
  const entry = collection.entries.find(
    ({ row }) => (row as { name?: string }).name === 'Companion',
  )!
  const exported = createHomebrewExport(collection, [entry.id], {
    id: 'companion',
    name: 'Only companion',
    description: '',
  })
  const plan = planHomebrewImport(
    JSON.stringify(exported),
    'group.json',
    { revision: null, packs: [] },
    false,
  )
  expect(plan.bundleIdentities).toHaveLength(1)
  expect(JSON.parse(plan.documents[0].document).spell).toHaveLength(2)
  expect(() =>
    planHomebrewImport(
      JSON.stringify({ ...document, _meta: { ...document._meta, edition: 'classic' } }),
      'conflict.json',
      collection,
      true,
    ),
  ).toThrow('different rules edition')
})

test('feature-only imports update the owned entry and deletion remains permanent through a sibling edit', () => {
  const source = homebrewSource
  const owner = {
    name: 'Test Class',
    source,
    classFeatures: [`Feature|Test Class|${source}|1|${source}`],
  }
  const feature = {
    name: 'Feature',
    source,
    className: 'Test Class',
    classSource: source,
    level: 1,
    entries: ['Old text'],
  }
  const document = {
    _meta: homebrewPackFixture._meta,
    class: [owner],
    classFeature: [feature],
    item: homebrewPackFixture.item,
  }
  const initial = homebrewCollection({
    revision: 'r',
    packs: [{ ...pack, document: JSON.stringify(document) }],
  })
  const incoming = { ...document, classFeature: [{ ...feature, entries: ['New text'] }] }
  const skipped = planHomebrewImport(JSON.stringify(incoming), 'new.json', initial, false)
  expect(JSON.parse(skipped.documents[0].document).classFeature[0].entries).toEqual(['Old text'])
  const changed = planHomebrewImport(JSON.stringify(incoming), 'new.json', initial, true)
  expect(changed.updated).toBe(1)
  expect(JSON.parse(changed.documents[0].document).classFeature[0].entries).toEqual(['New text'])
  expect(changed.bundle?.id).toBe(initial.bundles[0].id)
  expect(skipped.bundle?.id).toBe(initial.bundles[0].id)
  const klass = initial.entries.find(({ family }) => family === 'class')!
  const deleted = applyHomebrewCollectionChange(initial, { kind: 'delete-entry', id: klass.id })
  const sibling = JSON.parse(deleted.packs[0].document)
  sibling.item[0].entries = ['Changed sibling.']
  const reconciled = reconcileHomebrewEntries(deleted, [
    { ...deleted.packs[0], document: JSON.stringify(sibling) },
  ])
  expect(JSON.parse(reconciled.packs[0].document).classFeature).toBeUndefined()
  expect(reconciled.deletedEntries).toEqual([])
  expect(
    readHomebrewLibrary(serializeHomebrewLibrary(reconciled))?.entries?.some(
      ({ id }) => id === klass.id,
    ),
  ).toBe(false)
})

test('structured variant bases and copy references resolve only the intended family and exact source', () => {
  const item = { name: 'Blade', source: homebrewSource, entries: ['Base item.'] }
  const document = {
    _meta: homebrewPackFixture._meta,
    item: [item],
    feat: [{ ...item, entries: ['Unrelated feat.'] }],
    magicvariant: [
      {
        name: 'Glow',
        source: homebrewSource,
        requires: [{ name: 'Blade', source: homebrewSource }],
        inherits: { source: homebrewSource },
      },
    ],
  }
  const collection = homebrewCollection({
    revision: 'r',
    packs: [{ ...pack, document: JSON.stringify(document) }],
  })
  const variant = collection.entries.find(({ family }) => family === 'magicvariant')!
  const output = createHomebrewExport(collection, [variant.id]) as {
    item: unknown[]
    feat?: unknown[]
  }
  expect(output.item).toEqual([item])
  expect(output.feat).toBeUndefined()
  const base = collection.entries.find(({ family }) => family === 'item')!
  expect(() =>
    applyHomebrewCollectionChange(collection, { kind: 'delete-entry', id: base.id }),
  ).toThrow('dependent entries')
  const persisted = serializeHomebrewLibrary(collection)
  expect(
    readHomebrewLibrary({
      ...persisted,
      entries: persisted.entries.map((entry) =>
        entry.id === base.id ? { ...entry, row: { ...item, source: 'UnrelatedSource' } } : entry,
      ),
    }),
  ).toBeNull()
  const unapproved = readHomebrewLibrary({
    ...persisted,
    entries: persisted.entries.map((entry) =>
      entry.id === base.id ? { ...entry, approved: false } : entry,
    ),
  })!
  expect(unapproved.packs[0].selection?.item).toEqual([])
})

test('exports resolve the active provider while archived roots keep their own source version and original import bytes', () => {
  const document = {
    ...homebrewPackFixture,
    spell: [
      {
        ...homebrewPackFixture.spell[0],
        entries: [`See {@item ${homebrewPackFixture.item[0].name}|${homebrewSource}}.`],
      },
    ],
  }
  const active = { ...pack, document: JSON.stringify(document, null, 2) }
  const initial = homebrewCollection({
    revision: 'r',
    packs: [active, { ...active, id: 'archived-copy', installed: false }],
  })
  const spell = initial.entries.find(
    ({ family, originId }) => family === 'spell' && originId === pack.id,
  )!
  const output = createHomebrewExport(initial, [spell.id]) as { spell: unknown[]; item: unknown[] }
  expect(output.spell).toHaveLength(1)
  expect(output.item).toHaveLength(1)
  expect(
    planHomebrewImport(JSON.stringify(output), 'entry.json', { revision: null, packs: [] }, false)
      .documents,
  ).toHaveLength(1)
  const archived = initial.entries.find(
    ({ family, originId }) => family === 'spell' && originId === 'archived-copy',
  )!
  expect(() => createHomebrewExport(initial, [archived.id])).not.toThrow()
  expect(() =>
    createHomebrewExport(initial, [spell.id, archived.id], {
      id: 'conflicting',
      name: 'Conflicting versions',
      description: '',
    }),
  ).toThrow('different versions')
  const changed = { ...document, spell: [{ ...document.spell[0], entries: ['Edited.'] }] }
  const edited = reconcileHomebrewEntries(initial, [
    { ...active, document: JSON.stringify(changed) },
    initial.packs[1],
  ])
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(edited))!
  expect(reopened.origins?.find(({ id }) => id === pack.id)?.originalDocument).toBe(active.document)
  expect(reopened.packs[0].document).toBe(JSON.stringify(changed))
})

test('optional bundle deletion removes shared entries globally in one validated batch while external dependants block it', () => {
  const item = homebrewPackFixture.item[0]
  const document = {
    ...homebrewPackFixture,
    feat: [
      {
        name: 'Wrap Expert',
        source: homebrewSource,
        entries: [`Use {@item ${item.name}|${homebrewSource}}.`],
      },
    ],
  }
  const initial = homebrewCollection({
    revision: 'r',
    packs: [{ ...pack, document: JSON.stringify(document) }],
  })
  const base = initial.entries.find(({ family }) => family === 'item')!
  const feat = initial.entries.find(({ family }) => family === 'feat')!
  const group = applyHomebrewCollectionChange(initial, {
    kind: 'create-bundle',
    bundle: {
      id: 'selected',
      name: 'Selected',
      description: '',
      entryIds: [base.id],
      referenceOriginIds: [],
    },
  })
  expect(() =>
    applyHomebrewCollectionChange(group, {
      kind: 'delete-bundle',
      id: 'selected',
      deleteEntries: true,
    }),
  ).toThrow('dependent entries')
  const edited = applyHomebrewCollectionChange(group, {
    kind: 'edit-bundle',
    id: 'selected',
    name: 'New name',
    description: 'New description',
    entryIds: [base.id, feat.id, base.id],
  })
  expect(edited.bundles.find(({ id }) => id === 'selected')?.entryIds).toEqual([base.id, feat.id])
  const deleted = applyHomebrewCollectionChange(edited, {
    kind: 'delete-bundle',
    id: 'selected',
    deleteEntries: true,
  })
  expect(deleted.entries.map(({ family }) => family)).toEqual(['spell'])
  expect(deleted.bundles.find(({ id }) => id === pack.id)?.entryIds).not.toContain(base.id)
  expect(deleted.deletedEntries).toHaveLength(0)
  expect(readHomebrewLibrary(serializeHomebrewLibrary(deleted))).not.toBeNull()
})

test('deleting a grouping keeps unfinished work saveable and preserves its other chosen memberships', () => {
  const empty = homebrewCollection({ revision: 'r', packs: [] })
  const first = applyHomebrewCollectionChange(empty, {
    kind: 'create-bundle',
    bundle: { id: 'first', name: 'First', description: '', entryIds: [], referenceOriginIds: [] },
  })
  const both = applyHomebrewCollectionChange(first, {
    kind: 'create-bundle',
    bundle: { id: 'second', name: 'Second', description: '', entryIds: [], referenceOriginIds: [] },
  })
  const draft = {
    ...startHomebrewEntry('spell', homebrewPackFixture.spell[0], 'one', both, [], 'first'),
    bundleIds: ['first', 'second'],
  }
  const removed = applyHomebrewCollectionChange(both, { kind: 'delete-bundle', id: 'first' })
  const candidate = materializeHomebrewEntry(draft, 'spell', 0, removed)
  const document = candidate.draft.document
  const metadata = document._meta as { sources: { json: string; full: string; version: string }[] }
  const saved = reconcileHomebrewEntries(
    removed,
    [
      {
        id: 'personal',
        filename: 'personal.json',
        document: JSON.stringify(document),
        sources: metadata.sources.map(({ json, full, version }) => ({
          id: json,
          name: full,
          version,
        })),
      },
    ],
    {
      originId: 'personal',
      family: 'spell',
      index: candidate.index,
      id: draft.entryId!,
      bundleIds: draft.bundleIds,
    },
  )
  expect(saved.bundles.map(({ id }) => id)).toEqual(['second'])
  expect(saved.bundles[0].entryIds).toEqual([draft.entryId])
  expect(saved.entries).toHaveLength(1)
})

test('same-source reference imports add and explicitly update readable records without discarding existing collections', () => {
  const original = {
    _meta: homebrewPackFixture._meta,
    monster: [
      {
        name: 'Old Sentinel',
        source: homebrewSource,
        trait: [{ name: 'Watch', entries: ['Original.'] }],
      },
    ],
  }
  const library = { revision: 'r', packs: [{ ...pack, document: JSON.stringify(original) }] }
  const incoming = {
    _meta: {
      ...homebrewPackFixture._meta,
      sources: [{ ...homebrewPackFixture._meta.sources[0], version: '2.0.0' }],
    },
    monster: [
      { ...original.monster[0], trait: [{ name: 'Watch', entries: ['Updated.'] }] },
      {
        name: 'New Sentinel',
        source: homebrewSource,
        trait: [{ name: 'Watch', entries: ['New.'] }],
      },
    ],
  }
  const skipped = planHomebrewImport(JSON.stringify(incoming), 'new.json', library, false)
  expect(JSON.parse(skipped.documents[0].document).monster).toEqual([
    original.monster[0],
    incoming.monster[1],
  ])
  const changed = planHomebrewImport(JSON.stringify(incoming), 'new.json', library, true)
  const merged = JSON.parse(changed.documents[0].document)
  expect(merged.monster).toEqual(incoming.monster)
  expect(merged._meta.sources[0].version).toBe('2.0.0')
  expect(changed).toMatchObject({ added: 1, updated: 1 })
})

test('reference-only class export retains its owned feature bodies in standard 5etools JSON', () => {
  const feature = {
    name: 'Watch',
    source: homebrewSource,
    className: 'Unfinished Mage',
    classSource: homebrewSource,
    level: 1,
    entries: ['Keep watch.'],
  }
  const owner = {
    name: 'Unfinished Mage',
    source: homebrewSource,
    classFeatures: [`Watch|Unfinished Mage|${homebrewSource}|1|${homebrewSource}`],
  }
  const initial = homebrewCollection({
    revision: 'r',
    packs: [
      {
        ...pack,
        document: JSON.stringify({
          _meta: homebrewPackFixture._meta,
          class: [owner],
          classFeature: [feature],
        }),
        selection: { spell: [], item: [], class: [] },
      },
    ],
  })
  const output = createHomebrewExport(initial, initial.bundles[0].entryIds, initial.bundles[0]) as {
    class: unknown[]
    classFeature: unknown[]
    documents?: unknown
  }
  expect(output.class).toEqual([owner])
  expect(output.classFeature).toEqual([feature])
  expect(output.documents).toBeUndefined()
})

test('v3 libraries migrate named reference-only entries into membership without changing character approval or repeating removed memberships', () => {
  const document = {
    _meta: homebrewPackFixture._meta,
    feat: [
      { name: 'Playable Focus', source: homebrewSource, entries: ['Keep focus.'] },
      {
        name: 'Whip Practice',
        source: homebrewSource,
        prerequisite: [{ other: 'Proficiency with whips' }],
        entries: ['Practice with a whip.'],
      },
    ],
  }
  const library = homebrewCollection({
    revision: 'r',
    packs: [
      {
        ...pack,
        document: JSON.stringify(document),
        selection: { spell: [], item: [], feat: [0] },
      },
    ],
  })
  const value = serializeHomebrewLibrary(library)
  const approved = library.entries.find(({ approved }) => approved)!
  const reference = library.entries.find(({ approved }) => !approved)!
  const migrated = readHomebrewLibrary({
    ...value,
    version: 3,
    bundles: value.bundles.map((bundle) => ({
      ...bundle,
      entryIds: [approved.id],
      referenceOriginIds: [pack.id],
    })),
  })!
  expect(migrated.schemaVersion).toBe(7)
  expect(migrated.bundles?.[0].entryIds).toEqual([approved.id, reference.id])
  expect(migrated.packs[0].selection?.feat).toEqual([0])
  expect(migrated.packs[0].document).toBe(JSON.stringify(document))
  const entries = getHomebrewEntries(migrated.packs, [], migrated)
  expect(entries.map(({ name, status }) => [name, status])).toEqual([
    ['Playable Focus', 'In library'],
    ['Whip Practice', 'Reference only'],
  ])
  const removed = applyHomebrewCollectionChange(migrated, {
    kind: 'members',
    id: library.bundles[0].id,
    entryIds: [reference.id],
    remove: true,
  })
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(removed))!
  expect(reopened.bundles?.[0].entryIds).toEqual([approved.id])
  expect(getHomebrewEntries(reopened.packs, [], reopened)).toHaveLength(2)
  const removedExport = createHomebrewExport(
    reopened,
    reopened.bundles![0].entryIds,
    reopened.bundles![0],
  ) as { feat: unknown[] }
  expect(removedExport.feat).toEqual([document.feat[0]])
  const groupExport = createHomebrewExport(
    migrated,
    migrated.bundles![0].entryIds,
    migrated.bundles![0],
  ) as { feat: unknown[] }
  expect(groupExport.feat).toHaveLength(2)
  const entryExport = createHomebrewExport(migrated, [reference.id]) as { feat: unknown[] }
  expect(entryExport.feat).toEqual([document.feat[1]])
})

test('retained raw entries can exceed playable-derived bounds while approvals and source bytes remain bounded', () => {
  const rows = Array.from({ length: 32001 }, (_, index) => ({
    name: `Reference ${index}`,
    source: homebrewSource,
  }))
  const document = JSON.stringify({ _meta: homebrewPackFixture._meta, feat: rows })
  const collection = homebrewCollection({
    revision: 'large',
    packs: [{ ...pack, document, selection: { spell: [], item: [], feat: [0] } }],
  })
  const saved = serializeHomebrewLibrary(collection)
  const reopened = readHomebrewLibrary(saved)!
  expect(reopened).not.toBeNull()
  expect(reopened.entries).toHaveLength(32001)
  expect(reopened.bundles![0].entryIds).toHaveLength(32001)
  expect(reopened.packs[0].document).toBe(document)
  expect(reopened.packs[0].selection?.feat).toEqual([0])
  expect(
    readHomebrewLibrary({
      ...saved,
      entries: saved.entries.map((entry, index) => ({ ...entry, approved: index <= 200 })),
    })?.entries?.filter(({ approved }) => approved),
  ).toHaveLength(201)
  expect(
    readHomebrewLibrary({
      ...saved,
      entries: saved.entries.map((entry, index) =>
        index
          ? entry
          : {
              ...entry,
              row: {
                name: 'Oversized',
                source: homebrewSource,
                entries: ['x'.repeat(5 * 1024 * 1024)],
              },
            },
      ),
    }),
  ).toBeNull()
})

test('shared preview document follows source replacement without changing archived source content', () => {
  const active = { ...pack }
  const archived = { ...pack }
  expect(homebrewPackDocument(active).spell).toEqual(homebrewPackFixture.spell)
  active.document = JSON.stringify({
    ...homebrewPackFixture,
    spell: [{ ...homebrewPackFixture.spell[0], name: 'Updated Signal' }],
  })
  expect((homebrewPackDocument(active).spell as { name: string }[])[0].name).toBe('Updated Signal')
  expect((homebrewPackDocument(archived).spell as { name: string }[])[0].name).toBe('Cinder Signal')
})

test('deleting the final entry frees its origin while retaining classification without a recoverable copy', () => {
  const initial = homebrewCollection({
    revision: 'deleted',
    packs: [
      {
        ...pack,
        document: JSON.stringify({
          _meta: homebrewPackFixture._meta,
          spell: homebrewPackFixture.spell,
        }),
      },
    ],
  })
  const deleted = applyHomebrewCollectionChange(initial, {
    kind: 'delete-entry',
    id: initial.entries[0].id,
  })
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(deleted))!
  expect(reopened.origins).toEqual([])
  expect(reopened.deletedEntries).toEqual([])
  expect(reopened.retiredSources).toEqual([expect.objectContaining({ id: homebrewSource })])
})

test('archived content packs restore their members atomically without changing printing IDs or prior character approval', () => {
  const initial = homebrewCollection({
    revision: 'archived',
    packs: [{ ...pack, installed: false }],
  })
  expect(initial.legacySourceBundles?.[homebrewSource.toUpperCase()]).toBeUndefined()
  const restored = applyHomebrewCollectionChange(initial, {
    kind: 'restore-bundle',
    id: initial.bundles[0].id,
  })
  expect(restored.origins[0].installed).toBeUndefined()
  expect(restored.bundles[0].archived).toBeUndefined()
  expect(restored.entries).toEqual(initial.entries)
  expect(restored.legacySourceBundles).toEqual(initial.legacySourceBundles)
  expect(
    readHomebrewLibrary(serializeHomebrewLibrary(restored))!.bundles![0].archived,
  ).toBeUndefined()
  const other = { ...pack, id: 'other', filename: 'other.json' }
  const conflicting = homebrewCollection({
    revision: 'conflict',
    packs: [other, { ...pack, installed: false }],
  })
  expect(() =>
    applyHomebrewCollectionChange(conflicting, { kind: 'restore-bundle', id: pack.id }),
  ).toThrow('Another version')
  expect(conflicting.origins.find(({ id }) => id === pack.id)?.installed).toBe(false)
})

test('v2 content packs retain activation identity, exact roots and reference ownership on transfer', () => {
  const initial = homebrewCollection({
    ...legacy,
    packs: [
      {
        ...pack,
        document: JSON.stringify({
          ...homebrewPackFixture,
          vehicle: [{ name: 'Reference', source: homebrewSource, entries: ['Body.'] }],
        }),
      },
    ],
  })
  const root = initial.entries.find(({ family }) => family === 'spell')!
  const payload = createHomebrewExport(initial, [root.id], {
    id: 'portable-pack',
    name: 'Portable',
    description: 'Exact membership',
    referenceOriginIds: ['original'],
  }) as Record<string, unknown>
  expect((payload._tavernBorn as { bundle: unknown }).bundle).toMatchObject({
    version: 2,
    id: 'portable-pack',
    entries: [expect.any(String)],
    referenceSources: [[homebrewSource.toUpperCase()]],
  })
  const empty = { revision: null, packs: [] }
  const transfer = planHomebrewImport(JSON.stringify(payload), 'transfer.json', empty, false)
  expect(transfer.bundle?.id).toBe('portable-pack')
  expect(transfer.bundleIdentities).toHaveLength(1)
  expect(transfer.bundleReferenceSources).toEqual([[homebrewSource.toUpperCase()]])
  const existing = {
    ...initial,
    bundles: [
      {
        id: 'portable-pack',
        name: 'Renamed locally',
        description: '',
        entryIds: [root.id],
        referenceOriginIds: ['original'],
      },
    ],
  }
  expect(
    planHomebrewImport(JSON.stringify(payload), 'repeat.json', existing, false).bundle?.id,
  ).toBe('portable-pack')
  const changed = structuredClone(payload) as Record<string, unknown>
  ;(changed._tavernBorn as { bundle: { entries: string[] } }).bundle.entries = []
  expect(() =>
    planHomebrewImport(JSON.stringify(changed), 'conflict.json', existing, false),
  ).toThrow('different set')
  const referenceOnly = {
    ...initial,
    entries: [],
    bundles: [{ ...existing.bundles[0], entryIds: [] }],
  }
  const refs = {
    ...payload,
    _tavernBorn: {
      bundle: {
        version: 2,
        id: 'portable-pack',
        name: 'References',
        description: '',
        entries: [],
        referenceSources: [],
      },
    },
  }
  expect(() =>
    planHomebrewImport(JSON.stringify(refs), 'different-refs.json', referenceOnly, false),
  ).toThrow('reference ownership')
})

test('last reference-pack deletion releases ownerless content and permanent entry deletion frees origin capacity', () => {
  const raw = {
    ...homebrewPackFixture,
    vehicle: [{ name: 'Reference Sentinel', source: homebrewSource, entries: ['Reference body.'] }],
  }
  const initial = homebrewCollection({
    revision: 'reference-owner',
    packs: [{ ...pack, document: JSON.stringify(raw) }],
  })
  const copied = applyHomebrewCollectionChange(initial, {
    kind: 'duplicate-bundle',
    id: 'original',
  })
  const first = applyHomebrewCollectionChange(copied, { kind: 'delete-bundle', id: 'original' })
  expect(JSON.parse(first.packs[0].document).vehicle).toHaveLength(1)
  const last = applyHomebrewCollectionChange(first, {
    kind: 'delete-bundle',
    id: first.bundles[0].id,
  })
  expect(JSON.parse(last.packs[0].document).vehicle).toBeUndefined()
  let removed = last
  for (const entry of last.entries)
    removed = applyHomebrewCollectionChange(removed, { kind: 'delete-entry', id: entry.id })
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(removed))!
  expect(reopened.deletedEntries).toEqual([])
  expect(reopened.origins).toHaveLength(0)
  expect(reopened.packs).toHaveLength(0)
  expect(reopened.entries).toEqual([])
})

test('a pack exports and reimports after removing all members from one typed-only import', () => {
  const initial = homebrewCollection(legacy)
  const spell = initial.entries.find(({ family }) => family === 'spell')!
  const item = initial.entries.find(({ family }) => family === 'item')!
  const second = {
    ...pack,
    id: 'second',
    filename: 'second.json',
    sources: [{ id: 'Second', name: 'Second', version: '1' }],
    document: JSON.stringify({
      _meta: { sources: [{ json: 'Second', full: 'Second', version: '1' }] },
      spell: [{ ...homebrewPackFixture.spell[0], name: 'Second spell', source: 'Second' }],
    }),
  }
  const combined = homebrewCollection({
    ...initial,
    origins: [...initial.origins, second],
    packs: [...initial.packs, second],
    bundles: [
      {
        id: 'export',
        name: 'Export',
        description: '',
        entryIds: [spell.id, item.id],
        referenceOriginIds: [pack.id, second.id],
      },
    ],
  })
  const output = createHomebrewExport(combined, [spell.id, item.id], combined.bundles[0])
  expect(() =>
    planHomebrewImport(JSON.stringify(output), 'self.json', { revision: null, packs: [] }, false),
  ).not.toThrow()
  expect(planHomebrewImport(JSON.stringify(output), 'self.json', combined, false).bundle?.id).toBe(
    'export',
  )
})

test('permanent deletion removes original exports and legacy bodies while stale work cannot bind a fresh reimport', () => {
  const initial = homebrewCollection(legacy)
  const spell = initial.entries.find(({ family }) => family === 'spell')!
  const work = resumeHomebrewEntry(initial.packs[0], 'spell', 0, [], initial)
  const deleted = applyHomebrewCollectionChange(initial, { kind: 'delete-entry', id: spell.id })
  const payload = serializeHomebrewLibrary(deleted)
  expect(payload.origins[0].originalDocument).toBeUndefined()
  expect(JSON.parse(payload.origins[0].document).spell).toBeUndefined()
  expect(payload.deletedEntries).toEqual([])
  expect(payload.retiredEntries).toHaveLength(1)
  expect(payload.retiredEntries![0]).not.toHaveProperty('row')
  const reimported = finalizeHomebrewCollection(reconcileHomebrewEntries(deleted, [pack]))
  expect(reimported.entries.find(({ family }) => family === 'spell')!.id).not.toBe(spell.id)
  expect(reimported.retiredEntries).toEqual([])
  expect(() => materializeHomebrewEntry(work, 'spell', 0, reimported)).toThrow()
  const { entryId: _old, ...older } = work
  expect(() => materializeHomebrewEntry(older, 'spell', 0, reimported)).toThrow('older work')
  const legacyPayload = serializeHomebrewLibrary(initial)
  legacyPayload.entries = legacyPayload.entries.filter(({ id }) => id !== spell.id)
  legacyPayload.bundles = legacyPayload.bundles.map((bundle) => ({
    ...bundle,
    entryIds: bundle.entryIds.filter((id) => id !== spell.id),
  }))
  legacyPayload.deletedEntries = [{ ...spell, recovery: payload.retiredEntries![0].receipt }]
  const migrated = readHomebrewLibrary(legacyPayload)!
  expect(migrated).not.toBeNull()
  expect(migrated.pendingDeletionCleanup).toBe(true)
  const saved = serializeHomebrewLibrary(migrated)
  expect(saved.deletedEntries).toEqual([])
  expect(saved.origins[0].originalDocument).toBeUndefined()
  expect(JSON.stringify(saved)).not.toContain('A shower of harmless')
})

test('v5 creature references become unapproved managed members once, preserving archived ownership and unsafe originals', () => {
  const text = JSON.stringify({
    _meta: homebrewPackFixture._meta,
    monster: [homebrewCreatureFixture],
  })
  const origin = { ...pack, document: text }
  const bundle = {
    id: 'creatures',
    name: 'Creatures',
    description: '',
    entryIds: [],
    referenceOriginIds: [origin.id],
  }
  const previous: HomebrewLibrary = {
    schemaVersion: 5,
    revision: 'old',
    packs: [origin],
    origins: [origin],
    entries: [],
    deletedEntries: [],
    bundles: [bundle, { ...bundle, id: 'archived', archived: true }],
  }
  const migrated = homebrewCollection(previous)
  expect(migrated.schemaVersion).toBe(7)
  expect(migrated.pendingCollectionMigration).toBe(true)
  expect(migrated.entries).toEqual([
    {
      id: expect.any(String),
      originId: origin.id,
      family: 'monster',
      row: homebrewCreatureFixture,
      approved: false,
    },
  ])
  expect(homebrewCollection(previous).entries[0].id).toBe(migrated.entries[0].id)
  expect(migrated.bundles.map(({ entryIds, archived }) => ({ entryIds, archived }))).toEqual([
    { entryIds: [migrated.entries[0].id], archived: undefined },
    { entryIds: [migrated.entries[0].id], archived: true },
  ])
  const serialized = serializeHomebrewLibrary(migrated)
  expect(readHomebrewLibrary({ ...serialized, version: 5 })).toBeNull()
  const removed = applyHomebrewCollectionChange(migrated, {
    kind: 'delete-entry',
    id: migrated.entries[0].id,
  })
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(removed))!
  expect(reopened.entries).toEqual([])
  expect(homebrewCollection(reopened).entries).toEqual([])
  expect(reopened.origins).toEqual([])
  expect(reopened.retiredEntries?.[0]).toMatchObject({
    family: 'monster',
    name: homebrewCreatureFixture.name,
  })
  expect(reopened.retiredEntries?.[0]).not.toHaveProperty('row')

  const unsafe = text.replace('"str":18', '"str":9007199254740993')
  const raw = { ...origin, document: unsafe, originalDocument: unsafe }
  const preserved = finalizeHomebrewCollection(
    homebrewCollection({ ...previous, packs: [raw], origins: [raw] }),
  )
  expect(preserved.entries).toEqual([])
  expect(preserved.origins[0].document).toBe(unsafe)
  expect(preserved.bundles.map(({ referenceOriginIds }) => referenceOriginIds)).toEqual([
    [raw.id],
    [raw.id],
  ])
  expect(readHomebrewLibrary(serializeHomebrewLibrary(preserved))?.origins?.[0].document).toBe(
    unsafe,
  )
  const noOwner = applyHomebrewCollectionChange(
    applyHomebrewCollectionChange(preserved, { kind: 'delete-bundle', id: bundle.id }),
    { kind: 'delete-bundle', id: 'archived' },
  )
  expect(noOwner.origins).toEqual([])
})

test('v6 upgrades only current psionic references without rescanning creatures or original deleted bodies', () => {
  const existing = {
    id: 'existing-creature',
    originId: pack.id,
    family: 'monster' as const,
    row: homebrewCreatureFixture,
    approved: true,
  }
  const document = {
    _meta: homebrewPackFixture._meta,
    monster: [homebrewCreatureFixture],
    psionic: [homebrewPsionicFixture],
  }
  const origin = {
    ...pack,
    document: JSON.stringify(document),
    originalDocument: JSON.stringify({
      ...document,
      psionic: [homebrewPsionicFixture, { ...homebrewPsionicFixture, name: 'Deleted talent' }],
    }),
  }
  const bundle = {
    id: 'native',
    name: 'Native',
    description: '',
    entryIds: [existing.id],
    referenceOriginIds: [pack.id],
  }
  const previous: HomebrewLibrary = {
    schemaVersion: 6,
    revision: 'old-psionics',
    packs: [origin],
    origins: [origin],
    entries: [existing],
    bundles: [bundle, { ...bundle, id: 'archived', archived: true }],
    deletedEntries: [],
  }
  const migrated = homebrewCollection(previous)
  expect(migrated.schemaVersion).toBe(7)
  expect(migrated.entries).toEqual([
    existing,
    expect.objectContaining({ family: 'psionic', row: homebrewPsionicFixture, approved: false }),
  ])
  const talent = migrated.entries[1]
  expect(homebrewCollection(previous).entries[1].id).toBe(talent.id)
  expect(migrated.bundles.map(({ entryIds }) => entryIds)).toEqual([
    [existing.id, talent.id],
    [existing.id, talent.id],
  ])
  expect(readHomebrewLibrary({ ...serializeHomebrewLibrary(migrated), version: 6 })).toBeNull()
  const removed = applyHomebrewCollectionChange(migrated, { kind: 'delete-entry', id: talent.id })
  const reopened = readHomebrewLibrary(serializeHomebrewLibrary(removed))!
  expect(homebrewCollection(reopened).entries).toEqual([existing])
  expect(reopened.bundles?.map(({ entryIds }) => entryIds)).toEqual([[existing.id], [existing.id]])
  expect(JSON.stringify(reopened.origins)).not.toContain('Deleted talent')
})
