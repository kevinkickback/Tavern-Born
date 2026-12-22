import { asArray, asObject } from '@/lib/5etools/parsers/shared'
import type { Class5e, GameData, Subclass5e } from '@/types/5etools'
import {
  MAX_PLAYTEST_DOCUMENT_BYTES,
  PLAYTEST_RELEASES,
  type PlaytestLocation,
  type PlaytestSnapshot,
} from '@/types/playtest'
import includedPackUrl from '../../../resources/playtest/prerelease.pack?url'
import { describeCatalogReference } from './catalogCheckError'
import { assertLayerDependencies, composeGameDataLayers } from './contentLayers'
import { createEmptyGameData } from './emptyGameData'
import { featureOptionRulesSignature } from './featureRulesSignature'
import { type LocalFolderSelection, readSelectedPlaytestFolder } from './localCatalogAccess'
import { buildSourcesList } from './parsers/basic'
import { createIndexedClassDocumentParser, parseClassDocument } from './parsers/classes'
import { buildRemoteResourceUrl, ResourceHttpError, readRemotePlaytestText } from './resourceReader'
import { resolveSourceRevision } from './sourceRevision'
import { getMissingSubclassSpells } from './subclassSpellDependencies'

const [artificerId, eberronId, horrorId] = PLAYTEST_RELEASES
const key = (name: string, source: string) =>
  `${name.trim().toUpperCase()}|${source.trim().toUpperCase()}`
const ownerKey = ({ name, source }: Pick<Class5e, 'name' | 'source'>) => key(name, source)

async function readPlaytestDocuments(
  read: (path: string, limit: number) => Promise<string>,
  index: Record<string, unknown>,
) {
  const documents = {} as PlaytestSnapshot['documents']
  for (const id of PLAYTEST_RELEASES) {
    const path = index[id]
    if (typeof path !== 'string' || !/^(?:class|collection|subclass)\/[^/\\]+\.json$/.test(path))
      throw new Error(`The Prerelease folder is missing a supported source: ${id}.`)
    documents[id] = await read(path, MAX_PLAYTEST_DOCUMENT_BYTES)
  }
  return documents
}

async function readPlaytestSnapshot(
  source: PlaytestLocation,
  read: (path: string, limit: number) => Promise<string>,
  verify?: () => Promise<void>,
) {
  let index: Record<string, unknown>
  try {
    index = asObject(JSON.parse(await read('_generated/index-sources.json', 128 * 1024)))
  } catch (error) {
    if (
      source.remote &&
      !(error instanceof SyntaxError) &&
      !(error instanceof ResourceHttpError && (error.status === 404 || error.status === 410))
    )
      throw error
    throw new Error(
      source.remote
        ? 'Use the HTTPS root of a 5etools Prerelease repository containing _generated/index-sources.json.'
        : 'Choose the extracted 5etools Prerelease folder containing _generated/index-sources.json.',
    )
  }
  const documents = await readPlaytestDocuments(read, index)
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(documents)),
  )
  const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  await verify?.()
  const metadata = { fingerprint, documents, updatedAt: new Date().toISOString() }
  return { ...source, ...metadata } satisfies PlaytestSnapshot
}

export async function previewPlaytestFolder(selection: LocalFolderSelection) {
  return readSelectedPlaytestFolder(selection, (read) =>
    readPlaytestSnapshot({ folder: selection.path }, read),
  )
}

export async function previewRemotePlaytest(url: string, signal: AbortSignal) {
  if (url.trim().length > 2048) throw new Error('The web address is too long.')
  const resolved = await resolveSourceRevision(
    { type: 'remote', path: url, isValid: true },
    signal,
    undefined,
    'root',
  )
  if (resolved.config.path.length > 2048) throw new Error('The web address is too long.')
  const root = new URL(resolved.readConfig.path)
  root.search = ''
  root.hash = ''
  const observed = new Map<string, { text: string; limit: number }>()
  const read = (path: string, limit: number) =>
    readRemotePlaytestText(buildRemoteResourceUrl(root.href, path, 'root'), limit, signal)
  return readPlaytestSnapshot(
    { remote: { url: resolved.config.path, revision: resolved.revision } },
    async (path, limit) => {
      const text = await read(path, limit)
      if (!resolved.revision) observed.set(path, { text, limit })
      return text
    },
    async () => {
      for (const [path, { text, limit }] of observed) {
        if ((await read(path, limit)) !== text)
          throw new Error(
            'The remote playtest files changed during the check. Check the source again.',
          )
      }
    },
  )
}

type PlaytestDocuments = PlaytestSnapshot['documents']

let includedDocuments: Promise<PlaytestDocuments> | undefined

function loadIncludedPlaytest() {
  includedDocuments ??= (async () => {
    const response = await fetch(includedPackUrl, {
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok || !response.body) throw new Error('Included Playtest Data could not be read.')
    const archive = response.body.pipeThrough(new DecompressionStream('gzip'))
    const pack = asObject(await new Response(archive).json())
    const files = asObject(pack.documents)
    const read = async (path: string, limit: number) => {
      const text = files[path]
      if (typeof text !== 'string' || new TextEncoder().encode(text).length > limit)
        throw new Error(`Included Playtest Data has an invalid file: ${path}.`)
      return text
    }
    const index = asObject(JSON.parse(await read('_generated/index-sources.json', 128 * 1024)))
    return readPlaytestDocuments(read, index)
  })().catch(() => {
    throw new Error('Included Playtest Data could not be read. Reopen Tavern Born to try again.')
  })
  return includedDocuments
}

function readRelease(documents: PlaytestDocuments, id: keyof PlaytestDocuments) {
  const document = asObject(JSON.parse(documents[id]))
  const metadata = asObject(document._meta)
  const sources = asArray(metadata.sources).map(asObject)
  const books = asArray(document.book).map(asObject)
  if (
    !sources.some((source) => source.json === id) ||
    books.filter((book) => book.source === id && book.group === 'prerelease').length !== 1
  )
    throw new Error(`The selected document does not declare the exact prerelease source ${id}.`)
  const subclasses = asArray(document.subclass).map(asObject)
  const features = asArray(document.subclassFeature).map(asObject)
  if (
    !subclasses.length ||
    !features.length ||
    [...subclasses, ...features].some(
      (row) =>
        row.source !== id ||
        typeof row.name !== 'string' ||
        typeof row.className !== 'string' ||
        typeof row.classSource !== 'string',
    ) ||
    (id !== horrorId &&
      !asArray(document.class).some((row) => {
        const owner = asObject(row)
        return owner.name === 'Artificer' && owner.source === id
      }))
  )
    throw new Error(
      `The playtest release ${id} is missing its qualified class or feature declarations.`,
    )
  if (
    id === horrorId &&
    !subclasses.some(
      (row) =>
        row.name === 'Reanimator' && row.className === 'Artificer' && row.classSource === eberronId,
    )
  )
    throw new Error('Horror Subclasses is missing its exact playtest Reanimator.')
  return document
}

function subclassRules({
  subclassProficiencySourceAudit: _audit,
  scopedSubclassFeatureDependencies: _scope,
  normalizedRules: _normalized,
  ...subclass
}: Subclass5e) {
  return featureOptionRulesSignature([subclass], false)
}

function mergeSubclasses(owner: Class5e, candidates: readonly Subclass5e[]) {
  const subclasses = [...(owner.subclasses ?? [])]
  for (const candidate of candidates) {
    const prior = subclasses.find(
      (row) => key(row.name, row.source) === key(candidate.name, candidate.source),
    )
    if (!prior) subclasses.push(candidate)
    else if (subclassRules(prior) !== subclassRules(candidate))
      throw new Error(
        `Conflicting playtest subclass ${candidate.name} (${candidate.source}) in both Game Data and Playtest Data.`,
      )
  }
  return { ...owner, subclasses }
}

/** First supported prerelease family: the two Artificer printings and Horror Subclasses. */
export function composePlaytestCatalog(base: GameData, snapshot: PlaytestSnapshot) {
  return projectPlaytestCatalog(base, snapshot.documents).data
}

export async function composeIncludedPlaytestCatalog(base: GameData) {
  return projectPlaytestCatalog(base, await loadIncludedPlaytest(), true)
}

function projectPlaytestCatalog(base: GameData, documents: PlaytestDocuments, included = false) {
  const earlier = readRelease(documents, artificerId)
  const eberron = readRelease(documents, eberronId)
  const horror = readRelease(documents, horrorId)
  const index = {
    [artificerId]: 'class-ua-artificer-2024.json',
    [eberronId]: 'class-ua-artificer-2025.json',
  }
  const horrorRows = asArray(horror.subclass).map(asObject)
  const horrorFeatures = asArray(horror.subclassFeature).map(asObject)
  const updatedClasses = asArray(eberron.class).map(asObject)
  const matchesClass = (row: Record<string, unknown>) =>
    updatedClasses.some(({ name, source }) => row.className === name && row.classSource === source)
  const parseIndexed = createIndexedClassDocumentParser(
    index,
    new Map<string, unknown>([
      [index[artificerId], earlier],
      [
        index[eberronId],
        {
          ...eberron,
          subclass: [...asArray(eberron.subclass), ...horrorRows.filter(matchesClass)],
          subclassFeature: [
            ...asArray(eberron.subclassFeature),
            ...horrorFeatures.filter(matchesClass),
          ],
        },
      ],
    ]),
  )
  const part = createEmptyGameData()
  for (const file of Object.values(index)) {
    const layer = parseIndexed(file)
    part.classes.push(...(layer.classes as Class5e[]))
    part.classFeatures.push(...(layer.classFeatures as GameData['classFeatures']))
    part.optionalClassFeatureSources?.push(...layer.optionalClassFeatureSources)
    part.classCastingSources?.push(...layer.classCastingSources)
  }
  const officialOwners = new Map(base.classes.map((owner) => [ownerKey(owner), owner]))
  for (const owner of base.classes) {
    const matchesOwner = (row: Record<string, unknown>) =>
      row.className === owner.name && row.classSource === owner.source
    const rows = horrorRows.filter((row) => !matchesClass(row) && matchesOwner(row))
    if (!rows.length) continue
    const layer = parseClassDocument({
      class: [{ name: owner.name, source: owner.source }],
      subclass: rows,
      subclassFeature: horrorFeatures.filter(matchesOwner),
    })
    const parsedOwner = (layer.classes as Class5e[])[0]
    part.classes.push(mergeSubclasses(owner, parsedOwner.subclasses ?? []))
    part.classFeatures.push(...(layer.classFeatures as GameData['classFeatures']))
  }
  const resolvedClasses = composeGameDataLayers([part]).classes
  let additions = resolvedClasses.map((owner) => {
    const existing = officialOwners.get(ownerKey(owner))
    if (!existing || !PLAYTEST_RELEASES.some((id) => id === owner.source)) return owner
    const classRules = ({
      subclasses: _subclasses,
      fluffEntries: _fluff,
      classFluffSections: _sections,
      classFluffImages: _images,
      ...row
    }: Class5e) => featureOptionRulesSignature([row], false)
    if (classRules(existing) !== classRules(owner))
      throw new Error(
        `Conflicting playtest class ${owner.name} (${owner.source}) in both Game Data and Playtest Data.`,
      )
    return mergeSubclasses(existing, owner.subclasses ?? [])
  })
  const books = {
    book: [...asArray(earlier.book), ...asArray(eberron.book), ...asArray(horror.book)],
  }
  const releaseIds = new Set(PLAYTEST_RELEASES.map((id) => id.toUpperCase()))
  part.sources = buildSourcesList([...PLAYTEST_RELEASES], books, undefined, releaseIds, releaseIds)
  for (const source of part.sources) {
    const existing = base.sources.find(({ abbreviation }) => abbreviation === source.abbreviation)
    if (existing?.year && source.year && existing.year !== source.year)
      throw new Error(`Conflicting playtest publication year for ${source.abbreviation}.`)
  }
  let warning: string | undefined
  if (included) {
    const missing = getMissingSubclassSpells(base, part).filter(({ subclass }) =>
      releaseIds.has(subclass.source.toUpperCase()),
    )
    if (missing.length) {
      const blocked = new Set(
        missing.map(({ parent, subclass }) => `${ownerKey(parent)}/${ownerKey(subclass)}`),
      )
      const omitBlockedSubclasses = (owner: Class5e) => ({
        ...owner,
        subclasses: owner.subclasses?.filter(
          (subclass) => !blocked.has(`${ownerKey(owner)}/${ownerKey(subclass)}`),
        ),
      })
      additions = additions.map(omitBlockedSubclasses)
      part.classes = part.classes.map(omitBlockedSubclasses)
      const available = new Set(
        additions.flatMap((owner) => [
          owner.source,
          ...(owner.subclasses ?? []).map((row) => row.source),
        ]),
      )
      part.sources = part.sources.map((source) =>
        PLAYTEST_RELEASES.some(
          (id) => available.has(id) && id.toUpperCase() === source.abbreviation,
        )
          ? source
          : { ...source, hasCharacterOptions: false },
      )
      const affected = [...new Set(missing.map(({ subclass }) => subclass.name))].join(', ')
      warning = `Some included playtest subclasses need spells from compatible Game Data: ${affected}.`
    }
  }
  const composed = composeGameDataLayers([base, { ...part, classes: additions }])
  assertLayerDependencies(composed, part)
  const missing = included ? [] : getMissingSubclassSpells(composed, part)
  if (missing.length) {
    const first = missing[0]
    throw new Error(
      `${first.subclass.name} requires ${describeCatalogReference(first.reference)}. Add a compatible Game Data catalog and check again.`,
    )
  }
  return { data: composed, warning }
}
