import { expect, test, vi } from 'vitest'
import { asObject } from '@/lib/5etools/parsers/shared'
import { classDraftFeatures } from '@/lib/homebrew/classDraftModel'
import { createHomebrewExport } from '@/lib/homebrew/collectionExport'
import {
  applyHomebrewCollectionChange,
  finalizeHomebrewCollection,
  homebrewCollection,
  reconcileHomebrewEntries,
} from '@/lib/homebrew/collectionModel'
import {
  discardEditorDraft,
  type EditorDraft,
  editInstalledPack,
  editorEntryWork,
  editorRows,
  readEditorDrafts,
  removeNewEditorRow,
  saveEditorDraft,
  updateDraftSource,
  validateEditorDraft,
  writeClassDraft,
  writeEditorRow,
} from '@/lib/homebrew/editorDraft'
import {
  acknowledgeHomebrewDraft,
  applyHomebrewEntryJson,
  entryPendingChanges,
  homebrewEntryWorkFingerprint,
  materializeHomebrewEntry,
  relocateUnaddedEntry,
  remainingHomebrewWork,
  resumeHomebrewEntry,
  serializeHomebrewEntry,
  startHomebrewEntry,
  writeHomebrewEntryJson,
} from '@/lib/homebrew/entryWorkflow'
import { getHomebrewEntries } from '@/lib/homebrew/libraryEntries'
import { getHomebrewSourceCredits, withHomebrewSourceCredits } from '@/lib/homebrew/sourceCredits'
import { flushHomebrewWork, hasPendingHomebrewWork } from '@/lib/storage/pendingHomebrewWork'
import type { InstalledHomebrewPack } from '@/types/homebrew'
import { MAX_HOMEBREW_PACK_BYTES } from '@/types/homebrew'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { homebrewPackFixture, homebrewSource } from '../fixtures/homebrewPackFixture'
import { shieldTemplate } from '../fixtures/magicVariantFixtures'

test('incomplete class JSON remains recoverable after refused feature edits and edition moves', async () => {
  const empty = { revision: null, packs: [] }
  let draft: EditorDraft = startHomebrewEntry(
    'class',
    { name: 'Harbor', hd: { number: 1, faces: 8 }, proficiency: ['str', 'con'], classFeatures: [] },
    'one',
    empty,
    [],
  )
  const document = JSON.parse(serializeHomebrewEntry(draft, 'class', 0))
  const source = document.class[0].source
  const feature = {
    name: 'Watch',
    className: 'Harbor',
    classSource: source,
    source,
    level: 1,
    page: 5,
    entries: ['Watch carefully.'],
  }
  const known = `Watch|Harbor|${source}|1|${source}`
  const missing = `Lost reference|Harbor|${source}|2|${source}`
  document.class[0].classFeatures = [known, missing]
  document.classFeature = [feature]
  const raw = JSON.stringify(document, null, 2)
  draft = writeHomebrewEntryJson(draft, 'class', 0, raw)
  const row = asObject(editorRows(draft.document, 'class')[0])
  expect(editorEntryWork(draft, 'class', 0)?.json).toEqual({ text: raw, unapplied: false })
  expect(writeClassDraft(draft, 0, row, [{ ...feature, name: 'Renamed Watch' }])).toBeUndefined()
  expect(writeClassDraft(draft, 0, { ...row, name: 'New Harbor' })).toBeUndefined()
  expect(() => updateDraftSource(draft, 'Moved', 'M', 'MovedHarbor', '1', 'classic')).toThrow(
    /Review class feature references in JSON/,
  )
  const destination = startHomebrewEntry(
    'class',
    { name: 'Destination', classFeatures: [] },
    'classic',
    empty,
    [],
  )
  expect(() => relocateUnaddedEntry(draft, 'class', 0, destination)).toThrow(
    /Review class feature references in JSON/,
  )
  expect(editorEntryWork(draft, 'class', 0)?.json?.text).toBe(raw)
  try {
    await saveEditorDraft(draft)
    const reopened = (await readEditorDrafts()).find(({ id }) => id === draft.id)!
    expect(reopened.document).toEqual(draft.document)
    expect(editorEntryWork(reopened, 'class', 0)?.json).toEqual({ text: raw, unapplied: false })
    // Removing the unresolved declaration in JSON restores the supported structural path.
    const repairedDocument = JSON.parse(raw)
    repairedDocument.class[0].classFeatures = [known]
    const exact = writeHomebrewEntryJson(reopened, 'class', 0, JSON.stringify(repairedDocument))
    const exactRow = asObject(editorRows(exact.document, 'class')[0])
    const edited = writeClassDraft(exact, 0, exactRow, [{ ...feature, name: 'Renamed Watch' }])!
    expect(
      classDraftFeatures(edited.document, asObject(editorRows(edited.document, 'class')[0]))[0].row,
    ).toMatchObject({ name: 'Renamed Watch', page: 5 })
    expect(removeNewEditorRow(reopened, 'class', 0).document.class).toEqual([])
  } finally {
    await discardEditorDraft(draft.id)
  }
})

const base = makeGameDataFixture({
  classes: [makeClassFixture({ source: 'XPHB' })],
  sources: [{ abbreviation: 'XPHB', group: 'core', name: 'Player’s Handbook' }],
  itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }],
})

test('source moves rebase recognized background references while preserving opaque blocks and metadata', () => {
  let draft: EditorDraft = startHomebrewEntry(
    'background',
    { name: 'Opaque origin', entries: ['Rules'] },
    'one',
    { revision: null, packs: [] },
    [],
  )
  const document = JSON.parse(serializeHomebrewEntry(draft, 'background', 0))
  const source = document.background[0].source
  const feats = [
    'opaque feat',
    null,
    { [`Alert|${source}`]: true, 'Lucky|XPHB': true, [`Metadata|${source}`]: { custom: true } },
  ]
  const equipment = [
    false,
    'opaque equipment',
    {
      _: [`Rope|${source}`, 'Torch|XPHB', { item: `Token|${source}`, quantity: 2 }],
      metadata: [`Unknown|${source}`],
    },
  ]
  Object.assign(document.background[0], { feats, startingEquipment: equipment })
  const raw = JSON.stringify(document)
  draft = writeHomebrewEntryJson(draft, 'background', 0, raw)
  expect(editorEntryWork(draft, 'background', 0)?.json).toEqual({ text: raw, unapplied: false })
  const moved = updateDraftSource(draft, 'Moved', 'M', 'MovedOrigin', '1', 'one')
  const expectedFeats = [
    'opaque feat',
    null,
    { 'Alert|MovedOrigin': true, 'Lucky|XPHB': true, [`Metadata|${source}`]: { custom: true } },
  ]
  const expectedEquipment = [
    false,
    'opaque equipment',
    {
      _: ['Rope|MovedOrigin', 'Torch|XPHB', { item: 'Token|MovedOrigin', quantity: 2 }],
      metadata: [`Unknown|${source}`],
    },
  ]
  expect(editorRows(moved.document, 'background')[0]).toMatchObject({
    feats: expectedFeats,
    startingEquipment: expectedEquipment,
  })
  const destination = updateDraftSource(
    startHomebrewEntry(
      'background',
      { name: 'Destination' },
      'one',
      { revision: null, packs: [] },
      [],
    ),
    'Moved',
    'M',
    'MovedOrigin',
    '1',
    'one',
  )
  const relocated = relocateUnaddedEntry(draft, 'background', 0, destination)
  expect(editorRows(relocated.document, 'background')[0]).toMatchObject({
    feats: expectedFeats,
    startingEquipment: expectedEquipment,
  })
  expect(editorRows(draft.document, 'background')[0]).toMatchObject({
    feats,
    startingEquipment: equipment,
  })
})

test('applied incomplete collection JSON survives form edits and draft persistence before explicit repair', async () => {
  let draft: EditorDraft = startHomebrewEntry(
    'feat',
    { name: 'Alternative focus', entries: ['Rules'] },
    'classic',
    { revision: null, packs: [] },
    [],
  )
  const document = JSON.parse(serializeHomebrewEntry(draft, 'feat', 0))
  document.feat[0].ability = [{ str: 1 }, { dex: 1 }]
  const raw = JSON.stringify(document)
  draft = writeHomebrewEntryJson(draft, 'feat', 0, raw)
  expect(editorEntryWork(draft, 'feat', 0)?.json).toEqual({ text: raw, unapplied: false })
  draft = writeEditorRow(draft, 'feat', 0, {
    ...asObject(editorRows(draft.document, 'feat')[0]),
    name: 'Renamed focus',
  })
  expect(editorEntryWork(draft, 'feat', 0)?.json).toBeUndefined()
  try {
    await saveEditorDraft(draft)
    const reopened = (await readEditorDrafts()).find(({ id }) => id === draft.id)!
    expect(reopened.document).toEqual(draft.document)
    const repaired = JSON.parse(serializeHomebrewEntry(reopened, 'feat', 0))
    expect(repaired.feat[0].ability).toEqual([{ str: 1 }, { dex: 1 }])
    repaired.feat[0].ability = [{ str: 1 }]
    const exact = writeHomebrewEntryJson(reopened, 'feat', 0, JSON.stringify(repaired))
    const edited = writeEditorRow(exact, 'feat', 0, {
      ...asObject(editorRows(exact.document, 'feat')[0]),
      ability: [{ str: 1, max: 22 }],
    })
    expect(editorRows(edited.document, 'feat')[0]).toMatchObject({
      name: 'Renamed focus',
      ability: [{ str: 1, max: 22 }],
    })
  } finally {
    await discardEditorDraft(draft.id)
  }
})

test('source and edition moves refuse background feat key collisions without changing retained work', () => {
  let draft: EditorDraft = startHomebrewEntry(
    'background',
    { name: 'Conflicting origin' },
    'one',
    { revision: null, packs: [] },
    [],
  )
  const document = JSON.parse(serializeHomebrewEntry(draft, 'background', 0))
  const source = document.background[0].source
  document.background[0].feats = [
    {
      [`Alert|${source}`]: true,
      'Alert|DestinationHB': { custom: 'independent retained declaration' },
    },
  ]
  const raw = JSON.stringify(document)
  draft = writeHomebrewEntryJson(draft, 'background', 0, raw)
  expect(editorEntryWork(draft, 'background', 0)?.json).toEqual({ text: raw, unapplied: false })
  const original = structuredClone(draft)
  expect(() => updateDraftSource(draft, 'Destination', 'D', 'DestinationHB', '1', 'one')).toThrow(
    /conflicting background feat references in JSON/,
  )
  const destination = updateDraftSource(
    startHomebrewEntry(
      'background',
      { name: 'Destination' },
      'classic',
      { revision: null, packs: [] },
      [],
    ),
    'Destination',
    'D',
    'DestinationHB',
    '1',
    'classic',
  )
  expect(() => relocateUnaddedEntry(draft, 'background', 0, destination)).toThrow(
    /conflicting background feat references in JSON/,
  )
  expect(draft).toEqual(original)
  expect(editorEntryWork(draft, 'background', 0)?.json?.text).toBe(raw)
})
const pack = (document = homebrewPackFixture): InstalledHomebrewPack => ({
  id: 'workshop',
  filename: 'workshop.json',
  document: JSON.stringify(document),
  sources: [{ id: homebrewSource, name: 'Oakfield Workshop', version: '1.0.0' }],
})

test('personal entries share a durable edition source and add independently through the real importer', async () => {
  const first = startHomebrewEntry(
    'spell',
    homebrewPackFixture.spell[0],
    'one',
    { revision: null, packs: [] },
    [],
  )
  const second = startHomebrewEntry(
    'item',
    homebrewPackFixture.item[0],
    'one',
    { revision: null, packs: [] },
    [first],
  )
  await saveEditorDraft(first)
  const reopened = (await readEditorDrafts()).find(({ id }) => id === first.id)!
  expect(asObject(reopened.document._meta).sources).toEqual(asObject(second.document._meta).sources)
  const firstCandidate = materializeHomebrewEntry(reopened, 'spell', 0, {
    revision: null,
    packs: [],
  })
  const result = validateEditorDraft(firstCandidate.draft, base, base, {
    revision: null,
    packs: [],
  })
  expect(result).toHaveProperty('document')
  if (!('document' in result) || !result.document) throw new Error('Personal spell was rejected')
  const document = asObject(JSON.parse(result.document))
  expect(document.item).toBeUndefined()
  const source = asObject((asObject(document._meta).sources as unknown[])[0])
  const installed: InstalledHomebrewPack = {
    id: 'personal',
    filename: 'personal.json',
    document: result.document,
    selection: result.preview.partial?.selection,
    sources: [{ id: String(source.json), name: String(source.full), version: '1.0.0' }],
  }
  const archivedCopy: InstalledHomebrewPack = {
    ...installed,
    id: 'archived-duplicate',
    installed: false,
    displayName: 'My Homebrew (copy)',
  }
  const secondCandidate = materializeHomebrewEntry(second, 'item', 0, {
    revision: 'saved',
    packs: [archivedCopy, installed],
  })
  expect(secondCandidate.target?.id).toBe('personal')
  expect(
    getHomebrewEntries([archivedCopy, installed], [second]).find(
      ({ draft }) => draft?.id === second.id,
    )?.bundleId,
  ).toBe('personal')
  expect(() =>
    materializeHomebrewEntry(second, 'item', 0, { revision: 'archived', packs: [archivedCopy] }),
  ).toThrow('Import')
  expect(() =>
    materializeHomebrewEntry(second, 'item', 0, {
      revision: 'conflict',
      packs: [installed, { ...installed, id: 'other-active' }],
    }),
  ).toThrow('conflicts')
  expect(editorRows(secondCandidate.draft.document, 'spell')).toHaveLength(1)
  expect(editorRows(secondCandidate.draft.document, 'item')).toHaveLength(1)
  const secondResult = validateEditorDraft(secondCandidate.draft, base, base, {
    revision: 'saved',
    packs: [installed],
  })
  expect(secondResult, JSON.stringify(secondResult)).toHaveProperty('document')
  const classic = startHomebrewEntry('spell', {}, 'classic', { revision: null, packs: [] }, [
    first,
    second,
  ])
  expect(asObject(classic.document._meta).sources).not.toEqual(
    asObject(first.document._meta).sources,
  )
})

test('saving one entry preserves unrelated library additions and keeps unfinished sibling edits pending', () => {
  const original = pack()
  let work: ReturnType<typeof editInstalledPack> = resumeHomebrewEntry(original, 'spell', 0, [], {
    revision: 'editing',
    packs: [original],
  })
  work = writeEditorRow(work, 'spell', 0, {
    ...homebrewPackFixture.spell[0],
    entries: ['Updated spark.'],
  })
  work = writeEditorRow(work, 'item', 0, {
    ...homebrewPackFixture.item[0],
    entries: ['Unfinished canvas edit.'],
  })
  const latest = pack({
    ...homebrewPackFixture,
    spell: [
      ...homebrewPackFixture.spell,
      { ...homebrewPackFixture.spell[0], name: 'Other author’s spell' },
    ],
  })
  const library = { revision: 'other-write', packs: [latest] }
  const candidate = materializeHomebrewEntry(work, 'spell', 0, library)
  expect(candidate.draft.document).toMatchObject({
    spell: [{ entries: ['Updated spark.'] }, { name: 'Other author’s spell' }],
    item: [{ entries: ['A square of heavy canvas.'] }],
  })
  const installed = { ...latest, document: JSON.stringify(candidate.draft.document) }
  const remaining = remainingHomebrewWork(work, 'spell', 0, {
    revision: 'applied',
    packs: [installed],
  })
  expect(remaining).toHaveLength(1)
  expect(remaining[0].entry).toEqual({ family: 'item', index: 0 })
  expect(remaining[0].document.item).toMatchObject([{ entries: ['Unfinished canvas edit.'] }])
  const entries = getHomebrewEntries([installed], remaining)
  expect(entries.filter(({ name }) => name === 'Cinder Signal')).toMatchObject([
    { status: 'In library' },
  ])
  expect(entries.filter(({ name }) => name === 'Canvas Wrap')).toMatchObject([
    { status: 'Changes pending' },
  ])
})

test.each([
  'row',
  'approval',
  'source',
  'archived',
  'deleted',
] as const)('rejects changed %s basis while retaining original local work', (boundary) => {
  const original = pack()
  const work = writeEditorRow(
    resumeHomebrewEntry(original, 'spell', 0, [], { revision: 'editing', packs: [original] }),
    'spell',
    0,
    {
      ...homebrewPackFixture.spell[0],
      entries: ['Pending.'],
    },
  )
  const latest = { ...original }
  if (boundary === 'row')
    latest.document = JSON.stringify({
      ...homebrewPackFixture,
      spell: [{ ...homebrewPackFixture.spell[0], entries: ['Another edit.'] }],
    })
  if (boundary === 'source')
    latest.document = JSON.stringify({
      ...homebrewPackFixture,
      _meta: {
        ...homebrewPackFixture._meta,
        sources: [{ ...homebrewPackFixture._meta.sources[0], version: '2' }],
      },
    })
  if (boundary === 'approval') latest.selection = { spell: [], item: [0] }
  if (boundary === 'archived') latest.installed = false
  expect(() =>
    materializeHomebrewEntry(work, 'spell', 0, {
      revision: 'new',
      packs: boundary === 'deleted' ? [] : [latest],
    }),
  ).toThrow()
  expect(work.document.spell).toMatchObject([{ entries: ['Pending.'] }])
})

test('class feature text applies only to its exact owner and leaves other feature records untouched', () => {
  const owner = {
    name: 'Harbor Mage',
    source: homebrewSource,
    classFeatures: [`Training|Harbor Mage|${homebrewSource}|1|${homebrewSource}`],
  }
  const features = [
    {
      name: 'Training',
      className: 'Harbor Mage',
      classSource: homebrewSource,
      source: homebrewSource,
      level: 1,
      entries: ['Original.'],
    },
    {
      name: 'Training',
      className: 'Other Mage',
      classSource: homebrewSource,
      source: homebrewSource,
      level: 1,
      entries: ['Other owner.'],
    },
  ]
  const document = { ...homebrewPackFixture, class: [owner], classFeature: features }
  const original = { ...pack(), document: JSON.stringify(document) }
  const work = writeEditorRow(
    resumeHomebrewEntry(original, 'class', 0, [], { revision: 'editing', packs: [original] }),
    'class',
    0,
    owner,
  )
  work.document = {
    ...work.document,
    classFeature: [{ ...features[0], entries: ['Updated owner.'] }, features[1]],
  }
  const candidate = materializeHomebrewEntry(work, 'class', 0, {
    revision: 'same',
    packs: [original],
  })
  expect(candidate.draft.document.classFeature).toEqual([
    features[1],
    { ...features[0], entries: ['Updated owner.'] },
  ])
})

test('oversized failed work stays reachable, blocks exit, and can be discarded without saving it first', async () => {
  const work = startHomebrewEntry(
    'spell',
    { ...homebrewPackFixture.spell[0], entries: ['x'.repeat(MAX_HOMEBREW_PACK_BYTES)] },
    'one',
    { revision: null, packs: [] },
    [],
  )
  await expect(saveEditorDraft(work)).rejects.toThrow('size limit')
  expect((await readEditorDrafts()).find(({ id }) => id === work.id)).toBe(work)
  expect(hasPendingHomebrewWork()).toBe(true)
  await expect(flushHomebrewWork()).rejects.toThrow('could not be saved')
  await discardEditorDraft(work.id)
  expect((await readEditorDrafts()).some(({ id }) => id === work.id)).toBe(false)
  expect(hasPendingHomebrewWork()).toBe(false)
})

test('a successful newer save after failed discard remains visible and supersedes cleanup on exit', async () => {
  const draft = startHomebrewEntry(
    'spell',
    homebrewPackFixture.spell[0],
    'one',
    { revision: null, packs: [] },
    [],
  )
  const sibling = startHomebrewEntry(
    'item',
    homebrewPackFixture.item[0],
    'one',
    { revision: null, packs: [] },
    [],
  )
  await saveEditorDraft(draft)
  await saveEditorDraft(sibling)
  const originalPut = IDBObjectStore.prototype.put
  const failDiscard = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    const request = originalPut.call(this, value, key)
    if (key === 'tb:homebrew-editor-drafts') this.transaction.abort()
    return request
  })
  try {
    await expect(discardEditorDraft(draft.id)).rejects.toThrow()
  } finally {
    failDiscard.mockRestore()
  }
  try {
    expect(hasPendingHomebrewWork()).toBe(true)
    const newer = writeEditorRow(draft, 'spell', 0, {
      ...asObject(editorRows(draft.document, 'spell')[0]),
      name: 'Newer recovery work',
    })
    await saveEditorDraft(newer)
    await flushHomebrewWork()
    expect(hasPendingHomebrewWork()).toBe(false)
    const { get } = await import('idb-keyval')
    expect(await get('tb:homebrew-editor-drafts')).toEqual(expect.arrayContaining([newer, sibling]))
    const visible = await readEditorDrafts()
    expect(visible.find(({ id }) => id === draft.id)).toEqual(newer)
    expect(visible.find(({ id }) => id === sibling.id)).toEqual(sibling)
  } finally {
    await discardEditorDraft(draft.id)
    await discardEditorDraft(sibling.id)
  }
})

test('an older save completion cannot reveal work after a newer discard fails', async () => {
  const draft = startHomebrewEntry(
    'spell',
    homebrewPackFixture.spell[0],
    'one',
    { revision: null, packs: [] },
    [],
  )
  const originalPut = IDBObjectStore.prototype.put
  let writes = 0
  const failDiscard = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    const request = originalPut.call(this, value, key)
    if (key === 'tb:homebrew-editor-drafts' && ++writes === 2) this.transaction.abort()
    return request
  })
  try {
    const saving = saveEditorDraft(draft)
    const discarding = discardEditorDraft(draft.id)
    await saving
    await expect(discarding).rejects.toThrow()
    expect((await readEditorDrafts()).some(({ id }) => id === draft.id)).toBe(false)
    expect(hasPendingHomebrewWork()).toBe(true)
  } finally {
    failDiscard.mockRestore()
    await flushHomebrewWork()
  }
  expect((await readEditorDrafts()).some(({ id }) => id === draft.id)).toBe(false)
})

test('splitting work after saving one entry retains a conflicting sibling base without blocking cleanup', () => {
  const original = pack()
  let work = writeEditorRow(
    resumeHomebrewEntry(original, 'spell', 0, [], { revision: 'editing', packs: [original] }),
    'spell',
    0,
    {
      ...homebrewPackFixture.spell[0],
      entries: ['My spell.'],
    },
  )
  work = writeEditorRow(work, 'item', 0, { ...homebrewPackFixture.item[0], entries: ['My item.'] })
  const latest = pack({
    ...homebrewPackFixture,
    item: [{ ...homebrewPackFixture.item[0], entries: ['External item edit.'] }],
  })
  const candidate = materializeHomebrewEntry(work, 'spell', 0, {
    revision: 'external',
    packs: [latest],
  })
  const committed = { ...latest, document: JSON.stringify(candidate.draft.document) }
  const library = { revision: 'committed', packs: [committed] }
  const remaining = remainingHomebrewWork(work, 'spell', 0, library)
  expect(remaining).toHaveLength(1)
  expect(remaining[0].baseDocument).toEqual(work.baseDocument)
  expect(remaining[0].changed.spell).toEqual([])
  expect(() => materializeHomebrewEntry(remaining[0], 'item', 0, library)).toThrow('older work')
  expect(remainingHomebrewWork(remaining[0], 'item', 0, library)).toEqual([])
})

test('new entries in a bundle keep their independent source and edition when other member sources change', () => {
  const original = pack()
  const work = startHomebrewEntry(
    'spell',
    homebrewPackFixture.spell[0],
    'one',
    { revision: 'base', packs: [original] },
    [],
    original.id,
  )
  const changed = pack({
    ...homebrewPackFixture,
    _meta: { ...homebrewPackFixture._meta, edition: 'classic' },
  })
  expect(() =>
    materializeHomebrewEntry(work, 'spell', work.entry!.index, {
      revision: 'changed',
      packs: [changed],
    }),
  ).not.toThrow()
  expect(work.bundleIds).toEqual([original.id])
  expect(work.target).toBeUndefined()
})

test('editor JSON contains only the selected current entry, leaving imported siblings intact', () => {
  const document = {
    ...homebrewPackFixture,
    spell: [
      homebrewPackFixture.spell[0],
      { ...homebrewPackFixture.spell[0], name: 'Sibling Signal' },
    ],
  }
  const draft = editInstalledPack({
    id: 'import',
    filename: 'bundle.json',
    sources: [{ id: homebrewSource, name: 'Bundle', version: '1' }],
    document: JSON.stringify(document),
  })
  const json = JSON.parse(serializeHomebrewEntry(draft, 'spell', 1))
  expect(json).toEqual({ _meta: document._meta, spell: [document.spell[1]] })
  expect(draft.document.spell).toHaveLength(2)
  expect(serializeHomebrewEntry(draft, 'spell', 9)).toBe('')
})

test('entry JSON edits update only the selected row and preserve sibling data and source metadata', () => {
  const document = {
    ...homebrewPackFixture,
    spell: [...homebrewPackFixture.spell, { ...homebrewPackFixture.spell[0], name: 'Sibling' }],
  }
  const draft = editInstalledPack({
    id: 'json',
    filename: 'entry.json',
    document: JSON.stringify(document),
    sources: [{ id: homebrewSource, name: 'Workshop', version: '1' }],
  })
  const text = JSON.parse(serializeHomebrewEntry(draft, 'spell', 0))
  text.spell[0].entries = ['Revised rules for Cinder Signal.']
  const next = applyHomebrewEntryJson(draft, 'spell', 0, JSON.stringify(text))
  expect(editorRows(next.document, 'spell')[0]).toMatchObject({ entries: text.spell[0].entries })
  expect(editorRows(next.document, 'spell')[1]).toEqual(document.spell[1])
  expect(next.document._meta).toEqual(draft.document._meta)
  expect(() =>
    applyHomebrewEntryJson(
      draft,
      'spell',
      0,
      JSON.stringify({
        ...text,
        spell: [{ ...text.spell[0], name: 'Revised Cinder' }],
      }),
    ),
  ).toThrow(/identity/)
  expect(() => applyHomebrewEntryJson(draft, 'spell', 0, '{')).toThrow()
  expect(() =>
    applyHomebrewEntryJson(
      draft,
      'spell',
      0,
      JSON.stringify({ ...text, spell: [...text.spell, document.spell[1]] }),
    ),
  ).toThrow('exactly one')
  expect(() =>
    applyHomebrewEntryJson(draft, 'spell', 0, JSON.stringify({ ...text, _meta: {} })),
  ).toThrow('metadata unchanged')
  expect(() =>
    applyHomebrewEntryJson(
      draft,
      'spell',
      0,
      JSON.stringify({ ...text, spell: [{ ...text.spell[0], source: 'Other' }] }),
    ),
  ).toThrow('source identity')
})

test('source credits edit the selected source only, retain reference-only rows and reject stale metadata', () => {
  const document = {
    ...homebrewPackFixture,
    _meta: {
      ...homebrewPackFixture._meta,
      sources: [
        {
          json: 'OtherWorkshop',
          full: 'Other Workshop',
          abbreviation: 'OW2',
          version: '1.0.0',
          authors: ['Other author'],
        },
        { ...homebrewPackFixture._meta.sources[0], authors: ['Original author'] },
      ],
    },
    spell: [{ ...homebrewPackFixture.spell[0], unsupportedMechanic: { keep: true } }],
  }
  const original = {
    ...pack(document),
    sources: [{ id: 'OtherWorkshop', name: 'Other Workshop', version: '1.0.0' }, ...pack().sources],
    selection: { spell: [], item: [0] },
  }
  const library = finalizeHomebrewCollection(
    homebrewCollection({ revision: 'credits', packs: [original] }),
  )
  const work = resumeHomebrewEntry(original, 'spell', 0, [], library)
  const json = JSON.parse(serializeHomebrewEntry(work, 'spell', 0))
  json._meta.sources[1].authors = ['New author']
  json._meta.sources[1].convertedBy = ['A contributor']
  const edited = applyHomebrewEntryJson(work, 'spell', 0, JSON.stringify(json))
  const candidate = materializeHomebrewEntry(edited, 'spell', 0, library)
  const validation = validateEditorDraft(candidate.draft, base, base, library)
  expect(validation, JSON.stringify(validation)).toHaveProperty('sourceCreditsOnly')
  if (!('sourceCreditsOnly' in validation) || !validation.sourceCreditsOnly)
    throw new Error('Expected credits-only review')
  const entry = library.entries.find(({ family }) => family === 'spell')!
  const saved = applyHomebrewCollectionChange(library, {
    kind: 'source-credits',
    id: entry.id,
    credits: validation.sourceCreditsOnly,
  })
  expect(saved.entries).toEqual(library.entries)
  expect(saved.bundles).toEqual(library.bundles)
  expect(saved.packs[0].selection).toEqual(original.selection)
  const updated = JSON.parse(saved.packs[0].document)
  expect(updated.spell).toEqual(document.spell)
  expect(updated._meta.sources[0]).toEqual(document._meta.sources[0])
  expect(updated._meta.sources[1].authors).toEqual(['New author'])
  const cleared = withHomebrewSourceCredits(updated, document.spell[0], {})
  expect(getHomebrewSourceCredits(cleared, document.spell[0])).toEqual({})
  expect(() => materializeHomebrewEntry(edited, 'spell', 0, saved)).toThrow(
    'source or edition changed',
  )
  json._meta.sources[0].authors = ['Unrelated change']
  expect(() => applyHomebrewEntryJson(work, 'spell', 0, JSON.stringify(json))).toThrow(
    'metadata unchanged',
  )
  delete json._meta.sources[0].authors
  json._meta.sources[0].authors = ['Other author']
  json._meta.sources[1].dateReleased = 'not a date'
  expect(() => applyHomebrewEntryJson(work, 'spell', 0, JSON.stringify(json))).toThrow()
})

test('local draft save retains malformed JSON, exact valid whitespace and the last applicable model', async () => {
  const library = { revision: null, packs: [] }
  let draft: EditorDraft = startHomebrewEntry(
    'spell',
    { ...homebrewPackFixture.spell[0], name: '' },
    'one',
    library,
    [],
  )
  const raw = '  {\n  "spell": [  '
  draft = writeHomebrewEntryJson(draft, 'spell', 0, raw)
  draft = acknowledgeHomebrewDraft(draft, 'spell', 0, 'Draft')
  await saveEditorDraft(draft)
  const reopened = (await readEditorDrafts()).find(({ id }) => id === draft.id)!
  expect(editorEntryWork(reopened, 'spell', 0)?.json).toEqual({ text: raw, unapplied: true })
  expect(editorRows(reopened.document, 'spell')[0]).toMatchObject({ name: '' })
  expect(editorEntryWork(reopened, 'spell', 0)?.saved?.fingerprint).toBe(
    homebrewEntryWorkFingerprint(reopened, 'spell', 0),
  )
  const valid = `  ${serializeHomebrewEntry(reopened, 'spell', 0)}\n\n`
  const repaired = writeHomebrewEntryJson(reopened, 'spell', 0, valid)
  await saveEditorDraft(repaired)
  const exact = (await readEditorDrafts()).find(({ id }) => id === draft.id)!
  expect(editorEntryWork(exact, 'spell', 0)?.json).toEqual({ text: valid, unapplied: false })
  const numeric = JSON.parse(valid)
  numeric.spell[0].opaque = 'RAW_NUMBER'
  const rounded = JSON.stringify(numeric).replace('"RAW_NUMBER"', '1000000000000000100')
  const pending = writeHomebrewEntryJson(exact, 'spell', 0, rounded)
  await saveEditorDraft(pending)
  const retained = (await readEditorDrafts()).find(({ id }) => id === draft.id)!
  expect(editorEntryWork(retained, 'spell', 0)?.json).toEqual({ text: rounded, unapplied: true })
  expect(editorRows(retained.document, 'spell')[0]).toEqual(editorRows(exact.document, 'spell')[0])
  const recovered = writeHomebrewEntryJson(retained, 'spell', 0, valid)
  expect(editorEntryWork(recovered, 'spell', 0)?.json).toEqual({ text: valid, unapplied: false })
  const form = writeEditorRow(recovered, 'spell', 0, {
    ...homebrewPackFixture.spell[0],
    source: asObject(editorRows(exact.document, 'spell')[0]).source,
  })
  expect(editorEntryWork(form, 'spell', 0)?.json).toBeUndefined()
  expect(editorEntryWork(form, 'spell', 0)?.saved?.fingerprint).not.toBe(
    homebrewEntryWorkFingerprint(form, 'spell', 0),
  )
  const candidate = materializeHomebrewEntry(form, 'spell', 0, library)
  expect(validateEditorDraft(candidate.draft, base, base, library)).toHaveProperty('document')
  expect(candidate.draft.document).not.toHaveProperty('entryWork')
  await discardEditorDraft(draft.id)
})

test('raw-only edits retain the active canonical version and new drafts have no pack membership', () => {
  const original = pack()
  const library = finalizeHomebrewCollection({ revision: 'saved', packs: [original] })
  const work = resumeHomebrewEntry(original, 'spell', 0, [], library)
  const raw = writeHomebrewEntryJson(work, 'spell', 0, '{')
  expect(entryPendingChanges(raw, 'spell', 0)).toBe(true)
  const shown = getHomebrewEntries(library.packs, [raw], library)
  const saved = shown.find(({ family }) => family === 'spell')!
  expect(saved.draft).toBe(raw)
  expect(saved.memberships).toHaveLength(1)
  const exported = createHomebrewExport(library, [saved.id])
  expect(JSON.stringify(exported)).toContain('Cinder Signal')
  expect(JSON.stringify(exported)).toContain('A spark travels to a point you can see.')
  expect(library.packs[0].document).toBe(original.document)
  const fresh = startHomebrewEntry('item', { name: '' }, 'one', library, [], library.bundles[0].id)
  const pending = getHomebrewEntries(library.packs, [raw, fresh], library).find(
    ({ draft }) => draft?.id === fresh.id,
  )!
  expect(pending.status).toBe('Draft')
  expect(pending.memberships).toEqual([])
  expect(() => createHomebrewExport(library, [pending.id])).toThrow('unavailable')
})

test('legacy sibling raw buffers survive splitting and shifted-row removal without crossing owners', async () => {
  let draft = editInstalledPack(
    pack({
      ...homebrewPackFixture,
      spell: [...homebrewPackFixture.spell, { ...homebrewPackFixture.spell[0], name: 'Sibling' }],
    }),
  )
  draft = writeHomebrewEntryJson(draft, 'spell', 0, '{ first')
  draft = writeHomebrewEntryJson(draft, 'spell', 1, '{ second')
  draft = writeHomebrewEntryJson(draft, 'item', 0, '{ item')
  const siblings = remainingHomebrewWork(draft, 'spell', 0, { revision: null, packs: [] })
  expect(siblings).toHaveLength(2)
  expect(siblings.find(({ entry }) => entry?.family === 'spell')?.entryWork).toMatchObject([
    { family: 'spell', index: 1, json: { text: '{ second' } },
  ])
  const shifted = removeNewEditorRow(draft, 'spell', 0)
  expect(editorEntryWork(shifted, 'spell', 0)?.json?.text).toBe('{ second')
  expect(editorEntryWork(shifted, 'item', 0)?.json?.text).toBe('{ item')
  await saveEditorDraft(shifted)
  const reopened = (await readEditorDrafts()).find(({ id }) => id === shifted.id)!
  expect(editorEntryWork(reopened, 'spell', 0)?.json?.text).toBe('{ second')
  await discardEditorDraft(draft.id)
})

function subclassIdentityDocument(className = 'Wizard', shortName = 'Harbor') {
  return {
    ...homebrewPackFixture,
    subclass: [
      {
        name: 'Harbor School',
        source: homebrewSource,
        shortName,
        className,
        classSource: 'XPHB',
        subclassFeatures: [
          `Harbor Ward|${className}|XPHB|${shortName}|${homebrewSource}|3|${homebrewSource}`,
        ],
      },
    ],
    subclassFeature: [
      {
        name: 'Harbor Ward',
        source: homebrewSource,
        className,
        classSource: 'XPHB',
        subclassShortName: shortName,
        subclassSource: homebrewSource,
        level: 3,
        entries: ['The original ward.'],
      },
    ],
  }
}

test('existing subclass reparent JSON stays recoverable while promotion and exports retain its identity', async () => {
  const original = { ...pack(), document: JSON.stringify(subclassIdentityDocument()) }
  const library = applyHomebrewCollectionChange(
    homebrewCollection({ revision: 'saved', packs: [original] }),
    {
      kind: 'duplicate-bundle',
      id: original.id,
    },
  )
  const draft = resumeHomebrewEntry(original, 'subclass', 0, [], library)
  const json = JSON.parse(serializeHomebrewEntry(draft, 'subclass', 0))
  const moved = subclassIdentityDocument('Cleric')
  const text = JSON.stringify({
    ...json,
    subclass: moved.subclass,
    subclassFeature: moved.subclassFeature,
  })
  const next = writeHomebrewEntryJson(draft, 'subclass', 0, text)
  expect(editorEntryWork(next, 'subclass', 0)?.json).toEqual({ text, unapplied: true })
  expect(next.document).toEqual(draft.document)
  try {
    await saveEditorDraft(next)
    const reopened = (await readEditorDrafts()).find(({ id }) => id === draft.id)!
    expect(editorEntryWork(reopened, 'subclass', 0)?.json?.text).toBe(text)
    expect(reopened.entryId).toBe(draft.entryId)
    expect(reopened.bundleIds).toHaveLength(2)
    const preFixWork = { ...draft, document: moved }
    expect(() => materializeHomebrewEntry(preFixWork, 'subclass', 0, library)).toThrow(/identity/)
    expect(() => applyHomebrewEntryJson(preFixWork, 'subclass', 0, text)).toThrow(/identity/)
    const restored = resumeHomebrewEntry(original, 'subclass', 0, [], library)
    const valid = JSON.parse(serializeHomebrewEntry(restored, 'subclass', 0))
    valid.subclassFeature[0].entries = ['A legitimate rules update.']
    const candidate = materializeHomebrewEntry(
      applyHomebrewEntryJson(restored, 'subclass', 0, JSON.stringify(valid)),
      'subclass',
      0,
      library,
    )
    expect(candidate.existing).toBe(true)
    const saved = finalizeHomebrewCollection(
      reconcileHomebrewEntries(
        library,
        [
          {
            ...original,
            document: JSON.stringify(candidate.draft.document),
          },
        ],
        { originId: original.id, family: 'subclass', index: candidate.index, id: draft.entryId! },
      ),
    )
    expect(saved.entries.find(({ family }) => family === 'subclass')?.id).toBe(draft.entryId)
    expect(saved.bundles.every(({ entryIds }) => entryIds.includes(draft.entryId!))).toBe(true)
    expect(candidate.draft.document.subclassFeature).toEqual(valid.subclassFeature)
    expect(createHomebrewExport(library, [draft.entryId!])).toMatchObject({
      subclass: subclassIdentityDocument().subclass,
      subclassFeature: subclassIdentityDocument().subclassFeature,
    })
    expect(library.bundles.every(({ entryIds }) => entryIds.includes(draft.entryId!))).toBe(true)
    expect(library.packs[0].document).toBe(original.document)
  } finally {
    await discardEditorDraft(draft.id)
  }
})

test.each([
  { boundary: 'feature-owner short name', document: subclassIdentityDocument('Wizard', 'Tide') },
  {
    boundary: 'exact spelling despite normalized matching',
    document: subclassIdentityDocument(' wizard '),
  },
])('existing subclass JSON preserves $boundary', ({ document }) => {
  const original = { ...pack(), document: JSON.stringify(subclassIdentityDocument()) }
  const library = homebrewCollection({ revision: 'saved', packs: [original] })
  const draft = resumeHomebrewEntry(original, 'subclass', 0, [], library)
  const json = JSON.parse(serializeHomebrewEntry(draft, 'subclass', 0))
  const text = JSON.stringify({
    ...json,
    subclass: document.subclass,
    subclassFeature: document.subclassFeature,
  })
  expect(() => applyHomebrewEntryJson(draft, 'subclass', 0, text)).toThrow(/identity/)
  expect(() => materializeHomebrewEntry({ ...draft, document }, 'subclass', 0, library)).toThrow(
    /identity/,
  )
})

test('existing subspecies cannot move to a different parent under the saved entry ID', () => {
  const row = {
    name: 'Tide Child',
    source: homebrewSource,
    raceName: 'Reedfolk',
    raceSource: homebrewSource,
    entries: ['Tidal senses.'],
  }
  const original = {
    ...pack(),
    document: JSON.stringify({ ...homebrewPackFixture, subrace: [row] }),
  }
  const library = homebrewCollection({ revision: 'saved', packs: [original] })
  const draft = resumeHomebrewEntry(original, 'subrace', 0, [], library)
  const json = JSON.parse(serializeHomebrewEntry(draft, 'subrace', 0))
  json.subrace[0].raceName = 'Otherfolk'
  expect(() => applyHomebrewEntryJson(draft, 'subrace', 0, JSON.stringify(json))).toThrow(
    /identity/,
  )
  expect(() =>
    materializeHomebrewEntry(
      writeEditorRow(draft, 'subrace', 0, json.subrace[0]),
      'subrace',
      0,
      library,
    ),
  ).toThrow(/identity/)
})

test('native recipe inherited source remains identity while inherited mechanics can be edited', () => {
  const original = {
    ...pack(),
    sources: [{ id: 'DMG', name: 'Native recipe', version: '1' }],
    document: JSON.stringify({
      _meta: { sources: [{ json: 'DMG', full: 'Native recipe', version: '1' }] },
      magicvariant: [shieldTemplate],
    }),
  }
  const library = homebrewCollection({ revision: 'saved', packs: [original] })
  const draft = resumeHomebrewEntry(original, 'magicvariant', 0, [], library)
  const json = JSON.parse(serializeHomebrewEntry(draft, 'magicvariant', 0))
  json.magicvariant[0].inherits.source = 'XDMG'
  expect(() => applyHomebrewEntryJson(draft, 'magicvariant', 0, JSON.stringify(json))).toThrow(
    /identity/,
  )
  expect(() =>
    materializeHomebrewEntry(
      writeEditorRow(draft, 'magicvariant', 0, json.magicvariant[0]),
      'magicvariant',
      0,
      library,
    ),
  ).toThrow(/identity/)
  json.magicvariant[0].inherits.source = 'DMG'
  json.magicvariant[0].inherits.bonusAc = '+2'
  expect(() =>
    materializeHomebrewEntry(
      applyHomebrewEntryJson(draft, 'magicvariant', 0, JSON.stringify(json)),
      'magicvariant',
      0,
      library,
    ),
  ).not.toThrow()
})

test('valid JSON that violates entry identity stays unapplied and cannot change the usable version', async () => {
  const original = pack()
  const library = { revision: 'saved', packs: [original] }
  const draft = resumeHomebrewEntry(original, 'spell', 0, [], library)
  const json = JSON.parse(serializeHomebrewEntry(draft, 'spell', 0))
  json.spell[0].source = 'Other'
  const text = JSON.stringify(json)
  const next = writeHomebrewEntryJson(draft, 'spell', 0, text)
  await saveEditorDraft(next)
  const reopened = (await readEditorDrafts()).find(({ id }) => id === draft.id)!
  expect(editorEntryWork(reopened, 'spell', 0)?.json).toEqual({ text, unapplied: true })
  expect(reopened.document).toEqual(draft.document)
  await discardEditorDraft(draft.id)
})

test('raw JSON respects the existing document byte limit through save and replacement', async () => {
  const { replaceEditorDraftWork } = await import('@/lib/homebrew/editorDraft')
  const draft = startHomebrewEntry('spell', { name: '' }, 'one', { revision: null, packs: [] }, [])
  const next = writeHomebrewEntryJson(draft, 'spell', 0, 'x'.repeat(MAX_HOMEBREW_PACK_BYTES + 1))
  await expect(saveEditorDraft(next)).rejects.toThrow('size limit')
  await expect(replaceEditorDraftWork(draft.id, [next])).rejects.toThrow('size limit')
  await discardEditorDraft(draft.id)
})
