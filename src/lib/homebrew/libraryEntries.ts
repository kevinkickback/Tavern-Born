import { asObject } from '@/lib/5etools/parsers/shared'
import { homebrewPackFamilies } from '@/lib/homebrewPackPresentation'
import type { HomebrewLibrary, InstalledHomebrewPack } from '@/types/homebrew'
import { homebrewCollection } from './collectionModel'
import { type EditorDraft, type EditorFamily, editorRows } from './editorDraft'
import {
  documentEdition,
  entryPendingChanges,
  homebrewCollectionId,
  homebrewDraftEntryId,
  legacyDraftBundle,
} from './entryWorkflow'

export interface HomebrewEntry {
  id: string
  family: EditorFamily
  index: number
  name: string
  source: string
  edition: '2014' | '2024'
  memberships: { id: string; name: string }[]
  bundleId: string
  bundleName: string
  pack?: InstalledHomebrewPack
  draft?: EditorDraft
  status: 'In library' | 'Changes pending' | 'In progress' | 'Archived' | 'Reference only'
}

const parsedDocuments = new WeakMap<
  InstalledHomebrewPack,
  { text: string; document: Record<string, unknown> }
>()

export function homebrewPackDocument(pack: InstalledHomebrewPack) {
  const cached = parsedDocuments.get(pack)
  if (cached?.text === pack.document) return cached.document
  const document = asObject(JSON.parse(pack.document))
  parsedDocuments.set(pack, { text: pack.document, document })
  return document
}

export function getHomebrewEntries(
  packs: readonly InstalledHomebrewPack[],
  drafts: readonly EditorDraft[],
  library?: HomebrewLibrary,
) {
  const collection = homebrewCollection(library ?? { revision: null, packs: [...packs] })
  const savedIds = new Set(collection.entries.map(({ id }) => id))
  const membershipsById = new Map<string, { id: string; name: string }[]>()
  for (const bundle of collection.bundles) {
    for (const id of bundle.entryIds) {
      const list = membershipsById.get(id) ?? []
      list.push({ id: bundle.id, name: bundle.name })
      membershipsById.set(id, list)
    }
  }
  const recordsByFamily = new Map<string, typeof collection.entries>()
  for (const entry of collection.entries) {
    const key = JSON.stringify([entry.originId, entry.family])
    const list = recordsByFamily.get(key) ?? []
    list.push(entry)
    recordsByFamily.set(key, list)
  }
  const memberships = (id: string, requested?: string[]) =>
    savedIds.has(id)
      ? (membershipsById.get(id) ?? [])
      : collection.bundles
          .filter((bundle) => requested?.includes(bundle.id))
          .map(({ id, name }) => ({ id, name }))
  const entries = new Map<string, HomebrewEntry>()
  for (const pack of packs) {
    const document = homebrewPackDocument(pack)
    for (const [family, label] of homebrewPackFamilies) {
      editorRows(document, family).forEach((value, index) => {
        const row = asObject(value)
        const records = recordsByFamily.get(JSON.stringify([pack.id, family]))
        if (!records?.length) return
        const id = records[index]?.id ?? `${pack.id}:${family}:${index}`
        entries.set(id, {
          id,
          family,
          index,
          name:
            typeof row.name === 'string' && row.name.trim()
              ? row.name
              : `Untitled ${label.toLowerCase()}`,
          source: String(row.source ?? asObject(row.inherits).source ?? ''),
          edition: documentEdition(document) === 'classic' ? '2014' : '2024',
          memberships: memberships(id),
          bundleId: memberships(id)[0]?.id ?? '',
          bundleName: memberships(id)
            .map(({ name }) => name)
            .join(', '),
          pack,
          status:
            pack.installed === false
              ? 'Archived'
              : pack.selection && !pack.selection[family]?.includes(index)
                ? 'Reference only'
                : 'In library',
        })
      })
    }
  }
  // Storage is newest-first. A pending edit replaces its installed row, rather than duplicating it.
  const represented = new Set<string>()
  for (const draft of drafts) {
    const collectionId = homebrewCollectionId(draft.document)
    const pack =
      packs.find(({ id }) => id === draft.target?.id) ??
      (collectionId
        ? [...packs]
            .sort((a, b) => Number(a.installed === false) - Number(b.installed === false))
            .find(
              (pack) => homebrewCollectionId(asObject(JSON.parse(pack.document))) === collectionId,
            )
        : undefined)
    for (const [family, label] of homebrewPackFamilies) {
      const changed = draft.entry
        ? draft.entry.family === family
          ? [draft.entry.index]
          : []
        : draft.changed[family]
      for (const index of changed) {
        if (!entryPendingChanges(draft, family, index)) continue
        const row = asObject(editorRows(draft.document, family)[index])
        if (!Object.keys(row).length) continue
        const original =
          !!draft.target &&
          editorRows(
            draft.baseDocument ?? (pack ? asObject(JSON.parse(pack.document)) : {}),
            family,
          )[index] !== undefined
        let id: string
        try {
          id = homebrewDraftEntryId(draft, family, index, collection)
        } catch {
          id = draft.entryId ?? `${draft.id}:${family}:${index}`
        }
        if (collection.deletedEntries.some((entry) => entry.id === id) || represented.has(id))
          continue
        represented.add(id)
        entries.set(id, {
          id,
          family,
          index,
          name:
            typeof row.name === 'string' && row.name.trim()
              ? row.name
              : `Untitled ${label.toLowerCase()}`,
          source: String(row.source ?? asObject(row.inherits).source ?? ''),
          edition: documentEdition(draft.document) === 'classic' ? '2014' : '2024',
          memberships: memberships(
            id,
            draft.bundleIds ??
              (legacyDraftBundle(draft, collection)
                ? [legacyDraftBundle(draft, collection)?.id ?? '']
                : undefined),
          ),
          bundleId:
            memberships(
              id,
              draft.bundleIds ??
                (legacyDraftBundle(draft, collection)
                  ? [legacyDraftBundle(draft, collection)?.id ?? '']
                  : undefined),
            )[0]?.id ??
            pack?.id ??
            `draft:${collectionId ?? draft.id}`,
          bundleName: String(
            asObject((asObject(draft.document._meta).sources as unknown[])?.[0]).full ??
              'My Homebrew',
          ),
          pack,
          draft,
          status:
            pack?.installed === false ? 'Archived' : original ? 'Changes pending' : 'In progress',
        })
      }
    }
  }
  return [...entries.values()]
}
