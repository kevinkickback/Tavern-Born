import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { asObject } from '@/lib/5etools/parsers/shared'
import type { HomebrewLibrary, InstalledHomebrewPack } from '@/types/homebrew'
import { classDraftFeatures } from './classDraftModel'
import { entryIdentity, homebrewCollection } from './collectionModel'
import {
  draftSource,
  type EditorDraft,
  type EditorFamily,
  editInstalledPack,
  editorEntryWork,
  editorRows,
  newEditorDraft,
  updateDraftSource,
  withEditorEntryWork,
  writeEditorRow,
} from './editorDraft'
import { hasUnsafeJsonNumber } from './jsonNumbers'
import {
  getHomebrewSourceCredits,
  homebrewSourceCreditSchema,
  homebrewSourceCreditsChanged,
  isHomebrewCreditsOnlyChange,
  withHomebrewSourceCredits,
  withoutHomebrewSourceCredits,
} from './sourceCredits'
import { directSubclassDraftFeatures } from './subclassDraftModel'

type Row = Record<string, unknown>
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Existing editor identities keep their exact representation; imports match separately. */
function requireExistingIdentity(before: Row, row: Row) {
  if (
    ['name', 'source', 'className', 'classSource', 'shortName', 'raceName', 'raceSource'].some(
      (key) => before[key] !== row[key],
    ) ||
    (before.source ?? asObject(before.inherits).source) !==
      (row.source ?? asObject(row.inherits).source)
  )
    throw new Error(
      'Existing entry identity is fixed. Create a new entry for a different identity.',
    )
}
/** JSON preview is scoped to the selected row; sibling entries remain in the saved work. */
export function serializeHomebrewEntry(draft: EditorDraft, family: EditorFamily, index: number) {
  const row = editorRows(draft.document, family)[index]
  if (row === undefined) return ''
  const document: Row = { _meta: draft.document._meta, [family]: [row] }
  const owned = features(draft.document, family, asObject(row))
  if ((family === 'class' || family === 'subclass') && owned?.length)
    document[family === 'class' ? 'classFeature' : 'subclassFeature'] = owned.map(({ row }) => row)
  return JSON.stringify(document, null, 2)
}

/** Keep exact editor bytes separate from the last applicable structured entry. */
export function writeHomebrewEntryJson(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
  text: string,
) {
  let next = draft
  let unapplied = false
  try {
    next = applyHomebrewEntryJson(draft, family, index, text)
  } catch {
    unapplied = true
  }
  next = {
    ...next,
    changed: { ...next.changed, [family]: [...new Set([...next.changed[family], index])] },
  }
  return withEditorEntryWork(next, family, index, {
    ...editorEntryWork(draft, family, index),
    json: { text, unapplied },
  })
}

export function homebrewEntryWorkFingerprint(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
) {
  return bytesToHex(
    sha256(
      utf8ToBytes(
        JSON.stringify([
          serializeHomebrewEntry(draft, family, index),
          editorEntryWork(draft, family, index)?.json,
          draft.bundleIds ?? [],
        ]),
      ),
    ),
  )
}

export function acknowledgeHomebrewDraft(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
  status: 'Draft' | 'Needs review',
) {
  return withEditorEntryWork(draft, family, index, {
    ...editorEntryWork(draft, family, index),
    saved: { fingerprint: homebrewEntryWorkFingerprint(draft, family, index), status },
  })
}

/** Apply selected-entry JSON plus explicit source credits; other metadata and siblings stay intact. */
export function applyHomebrewEntryJson(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
  text: string,
): EditorDraft {
  if (hasUnsafeJsonNumber(text))
    throw new Error('Use quoted text for numbers outside JavaScript’s safe range.')
  const value: unknown = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Enter an entry JSON object.')
  const document = asObject(value)
  const featureKey =
    family === 'class' ? 'classFeature' : family === 'subclass' ? 'subclassFeature' : undefined
  const allowed = new Set(['_meta', family, ...(featureKey ? [featureKey] : [])])
  if (Object.keys(document).some((key) => !allowed.has(key)))
    throw new Error(
      'Edit only this entry and its owned features here. Import other content from My homebrew.',
    )
  const selectedRow = asObject(editorRows(draft.document, family)[index])
  if (
    JSON.stringify(withoutHomebrewSourceCredits(document, selectedRow)) !==
    JSON.stringify(withoutHomebrewSourceCredits(draft.document, selectedRow))
  )
    throw new Error('Keep the entry metadata unchanged except for its source credits.')
  const rows = editorRows(document, family)
  if (rows.length !== 1 || !rows[0] || typeof rows[0] !== 'object' || Array.isArray(rows[0]))
    throw new Error(`Provide exactly one ${family} object.`)
  const previous = asObject(editorRows(draft.document, family)[index])
  const row = asObject(rows[0])
  if (row.source !== previous.source) throw new Error('Keep the entry’s source identity unchanged.')
  const baseline = editorRows(draft.baseDocument ?? {}, family)[index]
  if (baseline !== undefined) requireExistingIdentity(asObject(baseline), row)
  let next = writeEditorRow(draft, family, index, row)
  next = {
    ...next,
    document: withHomebrewSourceCredits(
      next.document,
      row,
      homebrewSourceCreditSchema.parse(getHomebrewSourceCredits(document, row)),
    ),
  }
  if (featureKey) {
    if (document[featureKey] !== undefined && !Array.isArray(document[featureKey]))
      throw new Error(`${featureKey} must be an array.`)
    const owned = features(draft.document, family, previous)
    if (!owned) throw new Error('The entry’s existing feature ownership cannot be resolved safely.')
    const before = new Set(owned.map(({ row }) => JSON.stringify(row)))
    const retained = Array.isArray(draft.document[featureKey])
      ? draft.document[featureKey].filter((row) => !before.has(JSON.stringify(row)))
      : []
    next = {
      ...next,
      document: {
        ...next.document,
        [featureKey]: [
          ...retained,
          ...(Array.isArray(document[featureKey]) ? document[featureKey] : []),
        ],
      },
    }
  }
  return next
}

export const personalDocument = (document: Row) => asObject(document._tavernBorn).personal === true
export const homebrewCollectionId = (document: Row) => asObject(document._tavernBorn).collectionId
export const documentEdition = (document: Row) =>
  asObject(document._meta).edition === 'classic' ? 'classic' : 'one'

export function scopeEditorDraft(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
): EditorDraft {
  const changedScope = draft.entry && (draft.entry.family !== family || draft.entry.index !== index)
  return { ...draft, ...(changedScope && { entryId: undefined }), entry: { family, index } }
}

export function startHomebrewEntry(
  family: EditorFamily,
  defaults: Row,
  edition: 'classic' | 'one',
  library: HomebrewLibrary,
  drafts: readonly EditorDraft[],
  bundleId?: string,
) {
  const collection = homebrewCollection(library)
  if (bundleId && !collection.bundles.some(({ id }) => id === bundleId))
    throw new Error('This bundle is no longer available.')
  const personalMatches = library.packs.filter((pack) => {
    const doc = asObject(JSON.parse(pack.document))
    return personalDocument(doc) && documentEdition(doc) === edition
  })
  const activePersonal = personalMatches.filter(({ installed }) => installed !== false)
  if (activePersonal.length > 1)
    throw new Error(
      'Choose a bundle: more than one personal collection is available for this edition.',
    )
  const personal = activePersonal[0] ?? personalMatches[0]
  if (personal?.installed === false)
    throw new Error('Import your homebrew again before adding an entry.')
  const target = personal || undefined
  const pending = !target
    ? drafts.find(
        ({ document }) => personalDocument(document) && documentEdition(document) === edition,
      )
    : undefined
  let draft = target
    ? editInstalledPack(target)
    : newEditorDraft(
        'My Homebrew',
        'MHB',
        `MyHomebrew-${edition === 'one' ? '2024' : '2014'}-${crypto.randomUUID().slice(0, 8)}`,
        '1.0.0',
        edition,
      )
  if (!target)
    draft = {
      ...draft,
      document: {
        _meta: pending ? pending.document._meta : draft.document._meta,
        _tavernBorn: pending
          ? pending.document._tavernBorn
          : { ...asObject(draft.document._tavernBorn), personal: true },
      },
      baseDocument: {
        _meta: pending ? pending.document._meta : draft.document._meta,
        _tavernBorn: pending
          ? pending.document._tavernBorn
          : { ...asObject(draft.document._tavernBorn), personal: true },
      },
    }
  const index = editorRows(draft.document, family).length
  const source = draftSource(draft).json
  const row = {
    ...defaults,
    source,
    ...(family === 'magicvariant' && {
      type: documentEdition(draft.document) === 'one' ? 'GV|XDMG' : 'GV|DMG',
      inherits: { ...asObject(defaults.inherits), source },
    }),
  }
  return {
    ...scopeEditorDraft(writeEditorRow(draft, family, index, row), family, index),
    entryId: crypto.randomUUID(),
    bundleIds: bundleId ? [bundleId] : [],
  }
}

function features(document: Row, family: EditorFamily, row: Row) {
  return family === 'class'
    ? classDraftFeatures(document, row)
    : family === 'subclass'
      ? directSubclassDraftFeatures(document, row)
      : []
}

/** Bind pre-v3 saved work by its original identity, including tombstones, never by a shifted row. */
export function homebrewDraftEntryId(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
  library: HomebrewLibrary,
) {
  if (draft.entryId) return draft.entryId
  const baseline = draft.baseDocument ?? {}
  const row = editorRows(baseline, family)[index]
  if (!draft.target || row === undefined) return `${draft.id}:${family}:${index}`
  const collection = homebrewCollection(library)
  const matches = [...collection.entries, ...collection.deletedEntries].filter(
    (entry) =>
      entry.originId === draft.target?.id &&
      entry.family === family &&
      entryIdentity(family, entry.row) === entryIdentity(family, row),
  )
  if (matches.length !== 1)
    throw new Error(
      'This saved work no longer has a unique original entry. Open the current entry before editing.',
    )
  return matches[0].id
}

export function legacyDraftBundle(draft: EditorDraft, library: HomebrewLibrary) {
  if (
    draft.target ||
    personalDocument(draft.document) ||
    (homebrewCollectionId(draft.document) &&
      library.packs.some(
        (pack) =>
          homebrewCollectionId(asObject(JSON.parse(pack.document))) ===
          homebrewCollectionId(draft.document),
      ))
  )
    return undefined
  return {
    id: `draft:${homebrewCollectionId(draft.document) ?? draft.id}`,
    name: String(draftSource(draft).full || 'Untitled bundle').slice(0, 128),
    description: String(asObject(draft.document._tavernBorn).description ?? '').slice(0, 1000),
    entryIds: [],
    referenceOriginIds: [],
  }
}

/** Apply one entry against its exact base; unrelated library edits and unfinished work stay intact. */
export function materializeHomebrewEntry(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
  library: HomebrewLibrary,
) {
  const row = asObject(editorRows(draft.document, family)[index])
  if (!Object.keys(row).length) throw new Error('This entry is no longer available.')
  let target = draft.target && library.packs.find(({ id }) => id === draft.target?.id)
  if (draft.target && !target)
    throw new Error('The original bundle was deleted. Your work is still saved locally.')
  if (!target && homebrewCollectionId(draft.document)) {
    const source = draftSource(draft).json
    const saved = library.packs.filter((pack) => pack.sources.some(({ id }) => id === source))
    const installed = saved.filter((pack) => pack.installed !== false)
    const matches = installed.length ? installed : saved
    if (matches.length) {
      if (
        matches.length !== 1 ||
        homebrewCollectionId(asObject(JSON.parse(matches[0].document))) !==
          homebrewCollectionId(draft.document)
      )
        throw new Error('This source conflicts with another bundle.')
      target = matches[0]
    }
  }
  if (target?.installed === false)
    throw new Error('Import this homebrew again before saving changes.')
  const baseline =
    draft.baseDocument ??
    (draft.target &&
    target &&
    editInstalledPack(target).target?.fingerprint === draft.target.fingerprint
      ? asObject(JSON.parse(target.document))
      : undefined)
  if (draft.target && !baseline)
    throw new Error(
      'This older work has a different bundle version. Reopen the current entry before saving.',
    )
  const before = asObject(editorRows(baseline ?? {}, family)[index])
  const existing = Object.keys(before).length > 0
  if (existing && !draft.entryId)
    throw new Error(
      'Reopen this entry from My homebrew before saving this older work. Its original entry identity cannot be verified.',
    )
  let next = target
    ? editInstalledPack(target)
    : {
        ...draft,
        document: { _meta: draft.document._meta, _tavernBorn: draft.document._tavernBorn },
        changed: newEditorDraft('', '', '', '', 'one').changed,
      }
  const collection = homebrewCollection(library)
  const entryId = homebrewDraftEntryId(draft, family, index, library)
  const bound = collection.entries.find(({ id }) => id === entryId)
  if (collection.deletedEntries.some(({ id }) => id === entryId) || (existing && !bound))
    throw new Error('This entry was deleted. Your saved work cannot recreate it.')
  const latestIndex = bound
    ? collection.entries
        .filter((entry) => entry.originId === bound.originId && entry.family === family)
        .findIndex(({ id }) => id === bound.id)
    : index
  const latest = asObject(editorRows(next.document, family)[latestIndex])
  if (
    target &&
    (!same(
      asObject((baseline ?? draft.document)._meta).sources,
      asObject(next.document._meta).sources,
    ) ||
      documentEdition(baseline ?? draft.document) !== documentEdition(next.document))
  )
    throw new Error('The bundle source or edition changed. Reopen the current entry before saving.')
  if (existing) {
    const wasApproved =
      draft.baseSelection === null ? true : draft.baseSelection?.[family]?.includes(index)
    const approved = !target?.selection || !!target.selection[family]?.includes(latestIndex)
    if (wasApproved !== undefined && wasApproved !== approved)
      throw new Error(
        'This entry’s approval changed. Reopen the current library before editing it.',
      )
    if (
      draft.baseSelection === undefined &&
      target &&
      draft.target?.fingerprint !== editInstalledPack(target).target?.fingerprint
    )
      throw new Error(
        'This older work needs its original bundle version. Reopen the current entry.',
      )
    if (
      !same(before, latest) ||
      !same(
        features(baseline ?? {}, family, before)?.map(({ row }) => row),
        features(next.document, family, latest)?.map(({ row }) => row),
      )
    )
      throw new Error(
        'This entry changed elsewhere. Your work is saved locally; reopen its current version before saving.',
      )
    requireExistingIdentity(before, row)
  }
  if (homebrewSourceCreditsChanged(baseline ?? {}, draft.document, row)) {
    next = {
      ...next,
      document: withHomebrewSourceCredits(
        next.document,
        row,
        getHomebrewSourceCredits(draft.document, row),
      ),
    }
  }
  if (target && isHomebrewCreditsOnlyChange(baseline ?? {}, draft.document, row)) {
    return {
      draft: scopeEditorDraft(writeEditorRow(next, family, latestIndex, row), family, latestIndex),
      target,
      index: latestIndex,
      existing,
    }
  }
  const selectedFeatures = features(draft.document, family, row)
  if (selectedFeatures === undefined)
    throw new Error('This entry has unavailable or conflicting feature references.')
  const destination = existing ? latestIndex : editorRows(next.document, family).length
  next = writeEditorRow(next, family, destination, row)
  if (family === 'class' || family === 'subclass') {
    const key = family === 'class' ? 'classFeature' : 'subclassFeature'
    const old = new Set(
      (existing ? (features(next.baseDocument ?? {}, family, before) ?? []) : []).map(
        ({ index }) => index,
      ),
    )
    const kept = (
      Array.isArray(next.document[key]) ? (next.document[key] as unknown[]) : []
    ).filter((_, position) => !old.has(position))
    next = {
      ...next,
      document: { ...next.document, [key]: [...kept, ...selectedFeatures.map(({ row }) => row)] },
    }
  }
  return {
    draft: scopeEditorDraft(next, family, destination),
    target,
    index: destination,
    existing,
  }
}

export function entryPendingChanges(draft: EditorDraft, family: EditorFamily, index: number) {
  const before = asObject(editorRows(draft.baseDocument ?? {}, family)[index])
  const after = asObject(editorRows(draft.document, family)[index])
  return (
    !!editorEntryWork(draft, family, index)?.json ||
    Object.keys(before).length === 0 ||
    homebrewSourceCreditsChanged(draft.baseDocument ?? {}, draft.document, after) ||
    !same(before, after) ||
    !same(
      features(draft.baseDocument ?? {}, family, before)?.map(({ row }) => row),
      features(draft.document, family, after)?.map(({ row }) => row),
    )
  )
}

export function resumeHomebrewEntry(
  pack: InstalledHomebrewPack,
  family: EditorFamily,
  index: number,
  drafts: readonly EditorDraft[],
  library?: HomebrewLibrary,
) {
  const records = homebrewCollection(library ?? { revision: null, packs: [pack] }).entries.filter(
    (entry) => entry.originId === pack.id && entry.family === family,
  )
  const entryId = records[index]?.id
  const saved = drafts.find(
    (draft) =>
      draft.target?.id === pack.id &&
      (draft.entryId
        ? draft.entryId === entryId
        : draft.changed[family].some((position) => {
            try {
              return (
                homebrewDraftEntryId(
                  draft,
                  family,
                  position,
                  library ?? { revision: null, packs: [pack] },
                ) === entryId
              )
            } catch {
              return false
            }
          })) &&
      (!draft.entry || (draft.entry.family === family && draft.entry.index === index)),
  )
  return {
    ...scopeEditorDraft(saved ?? editInstalledPack(pack), family, saved?.entry?.index ?? index),
    entryId,
    bundleIds: entryId
      ? homebrewCollection(library ?? { revision: null, packs: [pack] })
          .bundles.filter((bundle) => bundle.entryIds.includes(entryId))
          .map(({ id }) => id)
      : [],
  }
}

export function remainingHomebrewWork(
  original: EditorDraft,
  family: EditorFamily,
  index: number,
  _library: HomebrewLibrary,
) {
  return Object.entries(original.changed).flatMap(([kind, indices]) =>
    indices.flatMap((position) => {
      if (kind === family && position === index) return []
      const scoped = scopeEditorDraft(original, kind as EditorFamily, position)
      return [
        {
          ...scoped,
          id: crypto.randomUUID(),
          entryWork: original.entryWork?.filter(
            (work) => work.family === kind && work.index === position,
          ),
          changed: Object.fromEntries(
            Object.keys(original.changed).map((key) => [key, key === kind ? [position] : []]),
          ) as EditorDraft['changed'],
        },
      ]
    }),
  )
}

export function relocateUnaddedEntry(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
  destination: EditorDraft,
) {
  if (editorEntryWork(draft, family, index)?.json?.unapplied)
    throw new Error('Fix or undo your unfinished JSON before changing the rules edition.')
  const source = draftSource(destination)
  const rebased = updateDraftSource(
    draft,
    String(source.full),
    String(source.abbreviation),
    String(source.json),
    String(source.version),
    documentEdition(destination.document),
  )
  const position = destination.entry?.index ?? editorRows(destination.document, family).length
  let next = writeEditorRow(
    destination,
    family,
    position,
    asObject(editorRows(rebased.document, family)[index]),
  )
  if (family === 'class' || family === 'subclass') {
    const owned = features(
      rebased.document,
      family,
      asObject(editorRows(rebased.document, family)[index]),
    )
    if (!owned) throw new Error('The entry has conflicting feature references.')
    const key = family === 'class' ? 'classFeature' : 'subclassFeature'
    next = {
      ...next,
      document: {
        ...next.document,
        [key]: [
          ...(Array.isArray(next.document[key]) ? (next.document[key] as unknown[]) : []),
          ...owned.map(({ row }) => row),
        ],
      },
    }
  }
  return {
    ...scopeEditorDraft(next, family, position),
    entryId: draft.entryId ?? destination.entryId,
    bundleIds: destination.bundleIds,
  }
}
