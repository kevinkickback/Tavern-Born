import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { get, update } from 'idb-keyval'
import { z } from 'zod'
import { parseFilterTags } from '@/lib/5etools/choiceFilterTags'
import {
  getClassFeatureIdentity,
  getDeclaredSubclassSelectionLevel,
} from '@/lib/5etools/classFeatureIdentity'
import {
  getClassFeatureOptionBlocks,
  rebaseClassFeatureOptionReferences,
} from '@/lib/5etools/classFeatureOptions'
import {
  getHomebrewRowIssues,
  getHomebrewSubclassEditorCatalog,
  getHomebrewSubclassFeatureRowIssues,
  type PackIssue,
  reviewHomebrewPack,
  reviewInstalledHomebrew,
} from '@/lib/5etools/homebrewPack'
import { asObject } from '@/lib/5etools/parsers/shared'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { writeHomebrewWork } from '@/lib/storage/pendingHomebrewWork'
import type { GameData } from '@/types/5etools'
import {
  type HomebrewLibrary,
  type HomebrewSelection,
  type InstalledHomebrewPack,
  isHomebrewDocumentWithinLimit,
  MAX_HOMEBREW_DOCUMENT_ROWS,
} from '@/types/homebrew'
import {
  canRewriteClassDraftFeatures,
  classDraftFeatures,
  replaceClassDraftFeatures,
} from './classDraftModel'
import { isFormRecord } from './formProjection'
import { hasUnsafeJsonNumber } from './jsonNumbers'
import { getHomebrewSourceCredits, isHomebrewCreditsOnlyChange } from './sourceCredits'

import {
  directSubclassDraftFeatures,
  editSubclassFeatureDocument,
  rebaseSubclassDraftSources,
  removeSubclassDraftFeatures,
  renameSubclassDraftParent,
  resolveSubclassDraftParent,
} from './subclassDraftModel'

const editorFamilies = [
  'monster',
  'psionic',
  'spell',
  'item',
  'feat',
  'background',
  'race',
  'class',
  'subclass',
  'subrace',
  'optionalfeature',
  'magicvariant',
] as const
export type EditorFamily = (typeof editorFamilies)[number]

function isEditorFamily(family: keyof HomebrewSelection): family is EditorFamily {
  return editorFamilies.some((editable) => editable === family)
}
const draftKey = 'tb:homebrew-editor-drafts'
const families = [
  'monster',
  'psionic',
  'spell',
  'item',
  'feat',
  'class',
  'subclass',
  'race',
  'subrace',
  'background',
  'optionalfeature',
  'magicvariant',
] as const satisfies readonly (keyof HomebrewSelection)[]
const rowIndices = z.array(z.number().int().nonnegative()).max(MAX_HOMEBREW_DOCUMENT_ROWS)
const draftSchema = z.object({
  id: z.uuid(),
  document: z.record(z.string(), z.unknown()),
  entryId: z.string().min(1).max(512).optional(),
  bundleIds: z.array(z.string().min(1).max(512)).max(128).optional(),
  entryWork: z
    .array(
      z.object({
        family: z.enum(editorFamilies),
        index: z.number().int().nonnegative(),
        json: z.object({ text: z.string(), unapplied: z.boolean() }).optional(),
        saved: z
          .object({ fingerprint: z.string(), status: z.enum(['Draft', 'Needs review']) })
          .optional(),
      }),
    )
    .max(MAX_HOMEBREW_DOCUMENT_ROWS)
    .optional(),
  target: z.object({ id: z.string(), fingerprint: z.string() }).optional(),
  entry: z
    .object({ family: z.enum(editorFamilies), index: z.number().int().nonnegative() })
    .optional(),
  baseDocument: z.record(z.string(), z.unknown()).optional(),
  baseSelection: z.record(z.string(), rowIndices).nullable().optional(),
  changed: z.object({
    monster: rowIndices.default(() => []),
    psionic: rowIndices.default(() => []),
    spell: rowIndices,
    item: rowIndices,
    feat: rowIndices.default(() => []),
    background: rowIndices.default(() => []),
    race: rowIndices.default(() => []),
    class: rowIndices.default(() => []),
    subclass: rowIndices.default(() => []),
    subrace: rowIndices.default(() => []),
    optionalfeature: rowIndices.default(() => []),
    magicvariant: rowIndices.default(() => []),
  }),
})
export type EditorDraft = z.infer<typeof draftSchema>

export function editorEntryWork(draft: EditorDraft, family: EditorFamily, index: number) {
  return draft.entryWork?.find((work) => work.family === family && work.index === index)
}

export function withEditorEntryWork(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
  value: Omit<NonNullable<EditorDraft['entryWork']>[number], 'family' | 'index'>,
): EditorDraft {
  return {
    ...draft,
    entryWork: [
      ...(draft.entryWork ?? []).filter((work) => work.family !== family || work.index !== index),
      { family, index, ...value },
    ],
  }
}

function fingerprint(pack: InstalledHomebrewPack) {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify([pack.document, pack.selection]))))
}

export function editorRows(document: EditorDraft['document'], family: keyof HomebrewSelection) {
  const rows = document[family]
  return Array.isArray(rows) ? rows : []
}

export function draftSource(draft: EditorDraft) {
  const metadata = asObject(draft.document._meta)
  return asObject(Array.isArray(metadata.sources) ? metadata.sources[0] : undefined)
}

export function newEditorDraft(
  title: string,
  abbreviation: string,
  source: string,
  version: string,
  edition: 'classic' | 'one',
): EditorDraft {
  const now = Math.floor(Date.now() / 1000)
  const id = crypto.randomUUID()
  return {
    id,
    changed: {
      monster: [],
      psionic: [],
      spell: [],
      item: [],
      feat: [],
      background: [],
      race: [],
      class: [],
      subclass: [],
      subrace: [],
      optionalfeature: [],
      magicvariant: [],
    },
    document: {
      _tavernBorn: { collectionId: id },
      _meta: {
        edition,
        dateAdded: now,
        dateLastModified: now,
        sources: [{ full: title, abbreviation, json: source, version }],
      },
    },
  }
}

function rebaseReference(previous: string, source: string) {
  return (uid: string) => {
    const [name, printing, ...rest] = uid.split('|')
    return printing && !rest.length && normalizeOwnerIdentity(printing) === previous
      ? `${name}|${source}`
      : uid
  }
}

function rebaseEquipment(blocks: unknown, rewriteUid: (uid: string) => string) {
  if (!Array.isArray(blocks)) return blocks
  return blocks.map((block) =>
    !isFormRecord(block)
      ? block
      : Object.fromEntries(
          Object.entries(block).map(([key, equipment]) => [
            key,
            Array.isArray(equipment) && /^(?:_|[a-zA-Z])$/.test(key)
              ? equipment.map((entry) => {
                  if (typeof entry === 'string') return rewriteUid(entry)
                  const item = asObject(entry)
                  return typeof item.item === 'string'
                    ? { ...item, item: rewriteUid(item.item) }
                    : entry
                })
              : equipment,
          ]),
        ),
  )
}

function rebaseItemTags(text: string, rewriteUid: (uid: string) => string) {
  return text.replace(
    /\{@item ([^{}|]+)\|([^{}|]+)(\|[^{}|]*)?\}/giu,
    (original, name: string, source: string, display: string = '') => {
      const uid = `${name}|${source}`
      const rebased = rewriteUid(uid)
      return rebased === uid ? original : `{@item ${rebased}${display}}`
    },
  )
}

function rebaseTraining(value: unknown, rewriteUid: (uid: string) => string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const training = asObject(value)
  return {
    ...training,
    ...Object.fromEntries(
      ['weapons', 'tools'].flatMap((field) =>
        Array.isArray(training[field])
          ? [
              [
                field,
                training[field].map((entry) =>
                  typeof entry === 'string' ? rebaseItemTags(entry, rewriteUid) : entry,
                ),
              ],
            ]
          : [],
      ),
    ),
    ...(Array.isArray(training.weaponProficiencies) && {
      weaponProficiencies: training.weaponProficiencies.map((block) =>
        block && typeof block === 'object' && !Array.isArray(block)
          ? Object.fromEntries(
              Object.entries(block).map(([name, flag]) => [rewriteUid(name), flag]),
            )
          : block,
      ),
    }),
  }
}

function rebaseClassEquipmentRules(
  value: unknown,
  previous: string,
  source: string,
  rewriteUid: (uid: string) => string,
) {
  if (!isFormRecord(value)) return value
  const rewrite = (entry: unknown) => {
    if (typeof entry !== 'string') return entry
    return rebaseItemTags(entry, rewriteUid).replace(/\{@filter\s+[^{}]+\}/giu, (original) => {
      const [tag] = parseFilterTags(original)
      if (tag?.entityType !== 'item' || normalizeOwnerIdentity(tag.filter.source) !== previous)
        return original
      if (tag.unsupportedClauses?.length)
        throw new Error('Review this starting equipment filter in JSON before moving its source.')
      return original.replace(
        /((?:[|;])\s*source\s*=)([^|;={}]+)/giu,
        (clause, prefix: string, printing: string) =>
          normalizeOwnerIdentity(printing) === previous
            ? `${prefix}${printing.replace(printing.trim(), source)}`
            : clause,
      )
    })
  }
  return {
    ...value,
    ...Object.fromEntries(
      ['default', 'entries'].flatMap((field) =>
        Array.isArray(value[field]) ? [[field, value[field].map(rewrite)]] : [],
      ),
    ),
    ...(Array.isArray(value.defaultData) && {
      defaultData: rebaseEquipment(value.defaultData, rewriteUid),
    }),
  }
}

function rebaseBackgroundReferences(
  row: Record<string, unknown>,
  previous: string,
  source: string,
) {
  const rewriteUid = rebaseReference(previous, source)
  const feats = Array.isArray(row.feats)
    ? row.feats.map((block) => {
        if (!isFormRecord(block)) return block
        const keys = new Set<string>()
        const entries = Object.entries(block).map(([key, value]) => {
          const rewritten = value === true ? rewriteUid(key) : key
          if (keys.has(rewritten))
            throw new Error(
              'Review conflicting background feat references in JSON before moving this source.',
            )
          keys.add(rewritten)
          return [rewritten, value]
        })
        return Object.fromEntries(entries)
      })
    : row.feats
  const startingEquipment = rebaseEquipment(row.startingEquipment, rewriteUid)
  return { ...row, feats, startingEquipment }
}

export function updateDraftSource(
  draft: EditorDraft,
  title: string,
  abbreviation: string,
  source: string,
  version: string,
  edition: 'classic' | 'one',
): EditorDraft {
  const previous = draftSource(draft).json
  if (
    previous !== source &&
    editorRows(draft.document, 'class').some(
      (value) => !canRewriteClassDraftFeatures(draft.document, asObject(value)),
    )
  )
    throw new Error(
      'Review class feature references in JSON before changing the rules edition or source.',
    )
  const previousSource = typeof previous === 'string' ? normalizeOwnerIdentity(previous) : ''
  const next = newEditorDraft(title, abbreviation, source, version, edition)
  const { edition: nextEdition, sources } = asObject(next.document._meta)
  const document: EditorDraft['document'] = {
    ...draft.document,
    _meta: { ...asObject(draft.document._meta), edition: nextEdition, sources },
  }
  for (const family of editorFamilies) {
    if (family !== 'subclass' && family !== 'class' && family in draft.document)
      document[family] = editorRows(draft.document, family).map((value) => {
        const row = asObject(value)
        const updated =
          family === 'background' && previousSource && previous !== source
            ? rebaseBackgroundReferences(row, previousSource, source)
            : row
        return {
          ...updated,
          source,
          ...(family === 'magicvariant' && {
            inherits: { ...asObject(row.inherits), source },
            type: edition === 'one' ? 'GV|XDMG' : 'GV|DMG',
            requires: Array.isArray(row.requires)
              ? row.requires.map((value) => {
                  const base = asObject(value)
                  return typeof base.source === 'string' &&
                    normalizeOwnerIdentity(base.source) === previousSource
                    ? { ...base, source }
                    : value
                })
              : row.requires,
          }),
          ...(family === 'subrace' &&
            normalizeOwnerIdentity(
              typeof row.raceSource === 'string' ? row.raceSource : undefined,
            ) === previousSource && { raceSource: source }),
        }
      })
  }
  if (Array.isArray(draft.document.class)) {
    document.class = draft.document.class.map((value) => {
      const row = asObject(value)
      const next = { ...row, source }
      if (previous === source) return next
      const rebased = replaceClassDraftFeatures(document, row, next)
      const rewriteUid = rebaseReference(previousSource, source)
      const owned = new Set(
        classDraftFeatures(
          { ...document, classFeature: rebased.featureRows },
          { ...next, classFeatures: rebased.classFeatures },
        ).map(({ index }) => index),
      )
      document.classFeature = rebased.featureRows.map((feature, index) =>
        owned.has(index)
          ? { ...feature, entries: rebaseClassFeatureOptionReferences(feature.entries, rewriteUid) }
          : feature,
      )
      const casting = asObject(row.homebrewCasting)
      return {
        ...next,
        ...(row.startingProficiencies !== undefined && {
          startingProficiencies: rebaseTraining(row.startingProficiencies, rewriteUid),
        }),
        ...(asObject(row.multiclassing).proficienciesGained !== undefined && {
          multiclassing: {
            ...asObject(row.multiclassing),
            proficienciesGained: rebaseTraining(
              asObject(row.multiclassing).proficienciesGained,
              rewriteUid,
            ),
          },
        }),
        ...(Array.isArray(row.classSpells) && {
          classSpells: row.classSpells.map((entry) => {
            if (typeof entry === 'string') return rewriteUid(entry)
            const list = asObject(entry)
            return normalizeOwnerIdentity(
              typeof list.classSource === 'string' ? list.classSource : undefined,
            ) === previousSource
              ? { ...list, classSource: source }
              : entry
          }),
        }),
        ...(Array.isArray(casting.spellList) && {
          homebrewCasting: {
            ...casting,
            spellList: casting.spellList.map((entry) =>
              typeof entry === 'string' ? rewriteUid(entry) : entry,
            ),
          },
        }),
        ...(row.startingEquipment !== undefined && {
          startingEquipment: rebaseClassEquipmentRules(
            row.startingEquipment,
            previousSource,
            source,
            rewriteUid,
          ),
        }),
        classFeatures: rebased.classFeatures,
      }
    })
  }
  if (
    typeof previous === 'string' &&
    previous !== source &&
    Array.isArray(draft.document.subclass)
  ) {
    const rebased = rebaseSubclassDraftSources(draft.document, previous, source)
    document.subclass = rebased.subclasses
    if (Array.isArray(draft.document.subclassFeature)) document.subclassFeature = rebased.features
  }
  return { ...draft, document }
}

export function editInstalledPack(pack: InstalledHomebrewPack): EditorDraft {
  return {
    id: crypto.randomUUID(),
    document: asObject(JSON.parse(pack.document)),
    baseDocument: asObject(JSON.parse(pack.document)),
    baseSelection: pack.selection ? { ...pack.selection } : null,
    target: { id: pack.id, fingerprint: fingerprint(pack) },
    changed: {
      monster: [],
      psionic: [],
      spell: [],
      item: [],
      feat: [],
      background: [],
      race: [],
      class: [],
      subclass: [],
      subrace: [],
      optionalfeature: [],
      magicvariant: [],
    },
  }
}

export function writeEditorRow(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
  row: Record<string, unknown>,
): EditorDraft {
  const rows = editorRows(draft.document, family)
  const changed = draft.changed[family]
  const old = asObject(rows[index])
  const children =
    family === 'race' && old.name !== row.name && Array.isArray(draft.document.subrace)
      ? {
          subrace: draft.document.subrace.map((value) => {
            const child = asObject(value)
            return child.raceName === old.name && child.raceSource === old.source
              ? { ...child, raceName: row.name }
              : value
          }),
        }
      : {}
  return {
    ...draft,
    entryWork: draft.entryWork?.map((work) =>
      work.family === family && work.index === index ? { ...work, json: undefined } : work,
    ),
    document: {
      ...draft.document,
      ...children,
      [family]:
        index === rows.length
          ? [...rows, row]
          : rows.map((value, i) => (i === index ? row : value)),
    },
    changed: changed.includes(index)
      ? draft.changed
      : { ...draft.changed, [family]: [...changed, index] },
  }
}

export function writeSubclassDraftFeature(
  draft: EditorDraft,
  subclassIndex: number,
  selected: number | undefined,
  change: Record<string, unknown> | null,
) {
  const row = asObject(editorRows(draft.document, 'subclass')[subclassIndex])
  const result = editSubclassFeatureDocument(draft.document, row, selected, change)
  if (!result) return undefined
  const updated = writeEditorRow(draft, 'subclass', subclassIndex, {
    ...row,
    subclassFeatures: result.references,
  })
  return { ...updated, document: { ...updated.document, subclassFeature: result.featureRows } }
}

export function writeClassDraft(
  draft: EditorDraft,
  index: number,
  row: Record<string, unknown>,
  features?: Record<string, unknown>[],
) {
  const previous = asObject(editorRows(draft.document, 'class')[index])
  const before = classDraftFeatures(draft.document, previous)
  const hasSubclass = editorRows(draft.document, 'subclass').some((value) => {
    const child = asObject(value)
    return (
      typeof child.className === 'string' &&
      typeof previous.name === 'string' &&
      normalizeOwnerIdentity(child.className) === normalizeOwnerIdentity(previous.name) &&
      child.classSource === previous.source
    )
  })
  if (
    row.name !== previous.name &&
    (before.length || hasSubclass) &&
    (typeof row.name !== 'string' || !row.name.trim() || row.name.includes('|'))
  )
    return undefined
  if (
    typeof row.name === 'string' &&
    row.name !== previous.name &&
    row.name.trim() &&
    editorRows(draft.document, 'class').some((value, position) => {
      const name = asObject(value).name
      return (
        position !== index &&
        typeof name === 'string' &&
        normalizeOwnerIdentity(name) === normalizeOwnerIdentity(row.name as string)
      )
    })
  )
    return undefined
  if (!features && previous.name === row.name) return writeEditorRow(draft, 'class', index, row)
  if (!canRewriteClassDraftFeatures(draft.document, previous)) return undefined
  const sameFeatures =
    previous.name === row.name &&
    features &&
    features.length === before.length &&
    before.every(
      ({ row, gainSubclassFeature }, position) =>
        row.name === features[position].name &&
        row.level === features[position].level &&
        gainSubclassFeature === !!features[position].gainSubclassFeature,
    )
  const result = replaceClassDraftFeatures(draft.document, previous, row, features)
  const updated = writeEditorRow(draft, 'class', index, {
    ...row,
    classFeatures: sameFeatures ? previous.classFeatures : result.classFeatures,
  })
  const subclasses =
    previous.name !== row.name && Array.isArray(draft.document.subclass)
      ? renameSubclassDraftParent(draft.document, previous, row.name)
      : {}
  return {
    ...updated,
    document: { ...updated.document, ...subclasses, classFeature: result.featureRows },
  }
}

const savedDraftsSchema = z.array(draftSchema)
const pendingDrafts = new Map<string, EditorDraft>()
const removedDrafts = new Set<string>()

export async function readEditorDrafts() {
  const stored = savedDraftsSchema.parse((await get<unknown>(draftKey)) ?? [])
  return [
    ...pendingDrafts.values(),
    ...stored.filter(({ id }) => !pendingDrafts.has(id) && !removedDrafts.has(id)),
  ]
}

function assertDraftWithinLimit(draft: EditorDraft) {
  if (
    !isHomebrewDocumentWithinLimit(JSON.stringify(draft.document)) ||
    !isHomebrewDocumentWithinLimit(
      (draft.entryWork ?? []).map(({ json }) => json?.text ?? '').join(''),
    )
  )
    throw new Error(
      'This work exceeds the homebrew document size limit. Reduce its text before leaving.',
    )
}

export async function saveEditorDraft(draft: EditorDraft) {
  pendingDrafts.set(draft.id, draft)
  return await writeHomebrewWork(draft.id, async () => {
    assertDraftWithinLimit(draft)
    let drafts: EditorDraft[] = []
    await update<unknown>(draftKey, (stored) => {
      const previous = savedDraftsSchema.parse(stored ?? [])
      drafts = [draft, ...previous.filter(({ id }) => id !== draft.id)]
      return drafts
    })
    if (pendingDrafts.get(draft.id) === draft) {
      pendingDrafts.delete(draft.id)
      removedDrafts.delete(draft.id)
    }
    return drafts
  })
}

export async function discardEditorDraft(id: string) {
  return await replaceEditorDraftWork(id, [])
}

export async function replaceEditorDraftWork(id: string, replacements: EditorDraft[]) {
  removedDrafts.add(id)
  pendingDrafts.delete(id)
  for (const replacement of replacements) pendingDrafts.set(replacement.id, replacement)
  return await writeHomebrewWork(id, async () => {
    for (const replacement of replacements) assertDraftWithinLimit(replacement)
    let drafts: EditorDraft[] = []
    await update<unknown>(draftKey, (stored) => {
      drafts = [
        ...replacements,
        ...savedDraftsSchema
          .parse(stored ?? [])
          .filter((draft) => draft.id !== id && !replacements.some(({ id }) => id === draft.id)),
      ]
      return drafts
    })
    removedDrafts.delete(id)
    for (const replacement of replacements)
      if (pendingDrafts.get(replacement.id) === replacement) pendingDrafts.delete(replacement.id)
    return drafts
  })
}

export function removeNewEditorRow(
  draft: EditorDraft,
  family: EditorFamily,
  index: number,
): EditorDraft {
  return {
    ...draft,
    entryWork: draft.entryWork
      ?.filter((work) => work.family !== family || work.index !== index)
      .map((work) =>
        work.family === family && work.index > index ? { ...work, index: work.index - 1 } : work,
      ),
    document: {
      ...draft.document,
      [family]: editorRows(draft.document, family).filter((_, position) => position !== index),
      ...(family === 'class' &&
        Array.isArray(draft.document.classFeature) && {
          classFeature: replaceClassDraftFeatures(
            draft.document,
            asObject(editorRows(draft.document, family)[index]),
            {},
            [],
          ).featureRows,
        }),
      ...(family === 'subclass' &&
        Array.isArray(draft.document.subclassFeature) && {
          subclassFeature: removeSubclassDraftFeatures(
            draft.document,
            asObject(editorRows(draft.document, family)[index]),
          ),
        }),
    },
    changed: {
      ...draft.changed,
      [family]: draft.changed[family]
        .filter((position) => position !== index)
        .map((position) => (position > index ? position - 1 : position)),
    },
  }
}

function admitted(
  document: EditorDraft['document'],
  selection: HomebrewSelection | undefined,
  family: keyof HomebrewSelection,
) {
  return selection
    ? (selection[family] ?? [])
    : editorRows(document, family).map((_, index) => index)
}

function serializeEditorDraft(draft: EditorDraft, pretty = false) {
  return JSON.stringify(draft.document, null, pretty ? 2 : undefined)
}

export function validateEditorDraft(
  draft: EditorDraft,
  catalog: GameData,
  base: GameData,
  library: HomebrewLibrary,
) {
  if (!Object.values(draft.changed).some((indices) => indices.length))
    return {
      issues: [
        { path: '', kind: 'invalid', message: 'Add or edit an entry before applying.' },
      ] satisfies PackIssue[],
    }
  const target = draft.target
  const existing = library.packs.find(({ id }) => id === target?.id)
  const problems: PackIssue[] = []
  if (existing?.installed === false)
    return {
      issues: [
        {
          path: '',
          kind: 'conflict',
          message: 'Restore this content in My homebrew before saving edits.',
        },
      ] satisfies PackIssue[],
    }
  if (target && (!existing || fingerprint(existing) !== target.fingerprint)) {
    problems.push({
      path: '_meta.sources',
      kind: 'conflict',
      message:
        'This pack changed after the draft began. Keep this draft and reopen the current pack before reapplying its edits.',
    })
    return { issues: problems }
  }
  if (existing && hasUnsafeJsonNumber(existing.document)) {
    return {
      issues: [
        {
          kind: 'unsupported',
          path: '',
          message:
            'This pack contains a number the editor cannot round-trip safely. Its original JSON is available in My homebrew.',
        },
      ] satisfies PackIssue[],
    }
  }
  const previous = existing && asObject(JSON.parse(existing.document))
  const selected =
    draft.entry && asObject(editorRows(draft.document, draft.entry.family)[draft.entry.index])
  if (
    existing &&
    previous &&
    selected &&
    isHomebrewCreditsOnlyChange(previous, draft.document, selected)
  ) {
    const document = serializeEditorDraft(draft)
    const preview = reviewHomebrewPack(document, base, library.packs, existing, true)
    if (!preview.ok) return { issues: preview.issues }
    return {
      document,
      revision: library.revision,
      basis: catalog,
      preview,
      targetId: existing.id,
      filename: existing.filename,
      sourceCreditsOnly: getHomebrewSourceCredits(draft.document, selected),
    }
  }
  const classRows = editorRows(draft.document, 'class')
  const oldClassRows = previous ? editorRows(previous, 'class') : []
  for (const index of draft.changed.class) {
    problems.push(
      ...getHomebrewRowIssues('class', index, classRows).filter(
        ({ kind }) => kind !== 'unsupported',
      ),
    )
    if (!previous || index >= oldClassRows.length) continue
    const oldClass = asObject(oldClassRows[index])
    const nextClass = asObject(classRows[index])
    const identities = (document: EditorDraft['document'], row: Record<string, unknown>) =>
      classDraftFeatures(document, row).map(({ row }) => [
        getClassFeatureIdentity(row),
        getClassFeatureOptionBlocks(row.entries).map(({ block }) => block),
      ])
    if (
      JSON.stringify(oldClass) !== JSON.stringify(nextClass) ||
      JSON.stringify(identities(previous, oldClass)) !==
        JSON.stringify(identities(draft.document, nextClass))
    )
      problems.push({
        path: `class.${index}`,
        kind: 'conflict',
        message: 'Only the rules text of installed class features can be edited.',
      })
  }
  const existingSpecies = previous ? editorRows(previous, 'race').length : 0
  for (const index of draft.changed.race) {
    if (index < existingSpecies) continue
    const { entries } = asObject(editorRows(draft.document, 'race')[index])
    if (!Array.isArray(entries)) continue
    for (const [position, value] of entries.entries()) {
      const trait = asObject(value)
      if (trait.type === 'entries' && (typeof trait.name !== 'string' || !trait.name.trim()))
        problems.push({
          path: `race.${index}.entries.${position}.name`,
          kind: 'missing',
          message: `Enter a name for trait ${position + 1}.`,
        })
    }
  }
  const existingSubclasses = previous ? editorRows(previous, 'subclass').length : 0
  const subclassCatalog = draft.changed.subclass.length
    ? getHomebrewSubclassEditorCatalog(draft.document, catalog)
    : catalog
  const subclassRows = editorRows(draft.document, 'subclass')
  for (const index of draft.changed.subclass) {
    const rowIssues = getHomebrewRowIssues('subclass', index, subclassRows).filter(
      ({ kind }) => kind !== 'unsupported',
    )
    if (rowIssues.length) {
      problems.push(...rowIssues)
      continue
    }
    const row = asObject(subclassRows[index])
    const features = directSubclassDraftFeatures(draft.document, row)
    if (!features) {
      problems.push({
        path: `subclass.${index}.subclassFeatures`,
        kind: 'invalid',
        message: 'The subclass feature references are unavailable or conflict.',
      })
      continue
    }
    for (const [position, { row: feature }] of features.entries()) {
      problems.push(...getHomebrewSubclassFeatureRowIssues(feature, index, position))
    }
    if (index < existingSubclasses) continue
    const parent = resolveSubclassDraftParent(subclassCatalog.classes, row)
    const level = getDeclaredSubclassSelectionLevel(parent?.classFeatureRefs)
    if (level && !features.some(({ row }) => row.level === level)) {
      problems.push({
        path: `subclass.${index}.subclassFeatures`,
        kind: 'missing',
        message: `Add a feature at the parent class’s subclass selection level (${level}).`,
      })
    }
    const [block] = Array.isArray(row.additionalSpells) ? row.additionalSpells : []
    if (!block) continue
    const spellLevels = ['prepared', 'known'].flatMap((mode) =>
      Object.keys(asObject(asObject(block)[mode])),
    )
    if (level && spellLevels.some((key) => Number(key) < level))
      problems.push({
        path: `subclass.${index}.additionalSpells`,
        kind: 'invalid',
        message: `Set each prepared or known spell to class level ${level} or later.`,
      })
  }
  if (problems.length) return { issues: problems }
  const document = serializeEditorDraft(draft)
  const preview = reviewHomebrewPack(
    document,
    existing ? base : catalog,
    library.packs,
    existing,
    true,
  )
  if (!preview.ok) return { issues: preview.issues }
  const selection = preview.partial?.selection
  for (const family of families) {
    const changed = isEditorFamily(family) ? draft.changed[family] : []
    const after = new Set(admitted(draft.document, selection, family))
    for (const index of changed) {
      if (!isEditorFamily(family) || after.has(index)) continue
      const path = `${family}.${index}`
      const diagnostics = preview.partial?.unresolved.filter(
        (issue) => issue.path === path || issue.path.startsWith(`${path}.`),
      )
      problems.push(
        ...(diagnostics?.length
          ? diagnostics
          : getHomebrewRowIssues(family, index, editorRows(draft.document, family))),
      )
    }
    if (!existing || !previous) continue
    const before = new Set(admitted(previous, existing.selection, family))
    if (
      [...before, ...after].some(
        (index) => !changed.includes(index) && before.has(index) !== after.has(index),
      )
    )
      problems.push({
        path: family,
        kind: 'conflict',
        message:
          'Applying this edit would change the approval of an untouched entry. Review the pack in My homebrew before editing it.',
      })
  }
  if (existing && !problems.length) {
    const packs = library.packs.map((pack) =>
      pack.id === existing.id ? { ...existing, document, selection } : pack,
    )
    const projection = reviewInstalledHomebrew(base, packs)
    const prior = reviewInstalledHomebrew(base, library.packs)
    for (const pack of packs) {
      if (JSON.stringify(projection.blocked[pack.id]) !== JSON.stringify(prior.blocked[pack.id]))
        problems.push({
          path: '',
          kind: 'conflict',
          message: `Applying this edit would change availability for ${pack.filename}.`,
        })
    }
  }
  if (problems.length) return { issues: problems }
  return {
    document,
    revision: library.revision,
    basis: catalog,
    preview,
    sourceCreditsOnly: undefined,
    targetId: existing?.id,
    filename:
      existing?.filename ??
      `${preview.metadata.sources[0].json.replace(/[^A-Za-z0-9_-]/g, '_')}.json`,
  }
}
