import type { Class5e, GameData, Subclass5e } from '@/types/5etools'
import includedPackUrl from '../../../resources/playtest/prerelease.pack?url'
import { type CatalogDependencyOwner, describeCatalogReference } from './catalogCheckError'
import { mergeClassCastingSources } from './classCastingSource'
import { getClassFeatureIdentity } from './classFeatureIdentity'
import { composeGameDataLayers, findLayerDependencyIssues } from './contentLayers'
import { getLoadedRaceData, setLoadedRaceData } from './dataLoader'
import { createEmptyGameData } from './emptyGameData'
import { collectHomebrewReferences } from './homebrewReferences'
import { magicVariantIdentity, parseMagicVariantTemplates } from './magicVariants'
import { mergeOptionalClassFeatureSources } from './optionalClassFeatureSource'
import {
  parseBackgrounds,
  parseCreatures,
  parseFeats,
  parseItems,
  parseOptionalFeatures,
} from './parsers/basic'
import { createIndexedClassDocumentParser, parseClassDocument } from './parsers/classes'
import { parseRaces } from './parsers/races'
import { asArray, asObject, type ParsedObject } from './parsers/shared'
import { parseSpells } from './parsers/spells'
import { getSubclassCopyIdentity } from './subclassProficiencyCertificates'
import { getMissingSubclassSpells } from './subclassSpellDependencies'

const sourceKey = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : '')
const identity = (name: unknown, source: unknown) =>
  JSON.stringify([sourceKey(name), sourceKey(source)])
const ownerKey = ({ name, source }: Pick<Class5e, 'name' | 'source'>) => identity(name, source)
const subclassKey = (
  parent: CatalogDependencyOwner['parent'],
  subclass: CatalogDependencyOwner['subclass'],
) => JSON.stringify([ownerKey(parent), subclass && identity(subclass.name, subclass.source)])

interface IndexedRelease {
  id: string
  path: string
  name: string
  date: string
  document: ParsedObject
}

interface ReleaseReport {
  id: string
  path: string
  playable: number
  references: number
  issues: string[]
}

let includedReleases: Promise<IndexedRelease[]> | undefined

function loadIncludedReleases() {
  includedReleases ??= (async () => {
    const response = await fetch(includedPackUrl, { signal: AbortSignal.timeout(5000) })
    if (!response.ok || !response.body) throw new Error('Missing playtest archive')
    const pack = asObject(
      await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json(),
    )
    const files = asObject(pack.documents)
    const index = asObject(JSON.parse(String(files['_generated/index-sources.json'])))
    return Object.entries(index).map(([id, path]): IndexedRelease => {
      const text = typeof path === 'string' ? files[path] : undefined
      if (typeof text !== 'string' || typeof path !== 'string')
        throw new Error('Missing indexed playtest document')
      const document = asObject(JSON.parse(text))
      const source = asArray(asObject(document._meta).sources)
        .map(asObject)
        .find((entry) => entry.json === id)
      if (!source || typeof source.full !== 'string' || typeof source.dateReleased !== 'string')
        throw new Error('Invalid indexed playtest source')
      return { id, path, document, name: source.full, date: source.dateReleased }
    })
  })().catch(() => {
    throw new Error('Included Playtest Data could not be read. Reopen Tavern Born to try again.')
  })
  return includedReleases
}

function ownRows(release: IndexedRelease, field: string) {
  return asArray(release.document[field])
    .map(asObject)
    .filter(({ source }) => source === release.id)
}

function named(row: ParsedObject): row is ParsedObject & { name: string; source: string } {
  return typeof row.name === 'string' && !!row.name.trim() && typeof row.source === 'string'
}

function classBlocker(row: ParsedObject) {
  if (row.requirements) return 'Unsupported prestige-class entry requirements'
  const { faces, number } = asObject(row.hd)
  if (typeof faces !== 'number') return 'No player-class hit die'
  if (number !== undefined && number !== 1) return 'Unsupported multiple hit dice per level'
  const features = asArray(row.classFeatures).map((feature) =>
    typeof feature === 'string' ? feature : String(asObject(feature).classFeature ?? ''),
  )
  if (!features.some((feature) => Number(feature.split('|')[3]) >= 19))
    return 'Incomplete player-class progression'
  if (
    (row.spellcastingAbility || (row.casterProgression && row.casterProgression !== 'none')) &&
    !features.some((feature) => /^(?:Spellcasting|Pact Magic)\|/i.test(feature))
  )
    return 'Spellcasting metadata has no matching class feature'
}

function projectClassDocuments(
  releases: readonly IndexedRelease[],
  base: GameData,
  part: GameData,
  note: (source: unknown, issue: string) => void,
) {
  const index = Object.fromEntries(releases.map(({ id, path }) => [id, path]))
  const documents = new Map<string, ParsedObject>()
  const baseFeatures = new Set(base.classFeatures.map(getClassFeatureIdentity))
  const owners = new Map(base.classes.map((row) => [ownerKey(row), row]))
  const incomingOwners = new Set(
    releases.flatMap((release) =>
      ownRows(release, 'class')
        .filter(named)
        .filter((row) => !classBlocker(row) || !!row._copy)
        .map(ownerKey),
    ),
  )
  for (const release of releases) {
    const classes = ownRows(release, 'class').filter(named)
    const classRows = classes.filter((row) => {
      const blocker = classBlocker(row)
      if (!blocker || row._copy) return true
      note(release.id, `${row.name}: ${blocker}`)
      return false
    })
    const subclassRows = ownRows(release, 'subclass').filter(named)
    const stubs = new Map<string, ParsedObject>()
    const subclasses = subclassRows.filter(({ className, classSource, name }) => {
      const key = identity(className, classSource)
      if (!owners.has(key) && !incomingOwners.has(key)) {
        note(
          release.id,
          `Missing exact class ${String(className)} (${String(classSource)}) for ${name}`,
        )
        return false
      }
      if (!classRows.some((row) => row.name === className && row.source === classSource))
        stubs.set(JSON.stringify([className, classSource]), {
          name: className,
          source: classSource,
        })
      return true
    })
    documents.set(release.path, {
      ...release.document,
      class: [...classRows, ...stubs.values()],
      subclass: subclasses,
      classFeature: ownRows(release, 'classFeature').filter((row) => !row._copy),
      subclassFeature: ownRows(release, 'subclassFeature'),
    })
  }
  for (const release of releases) {
    const document = documents.get(release.path)
    if (!document) continue
    const meta = asObject(document._meta)
    const dependencies = asObject(meta.dependencies)
    const declared = asArray(dependencies.subclass)
    const available = declared.filter(
      (id): id is string => typeof id === 'string' && typeof index[id] === 'string',
    )
    if (available.length === declared.length) continue
    const parents = available
      .flatMap((id) => asArray(documents.get(index[id])?.subclass))
      .map(asObject)
    const subclasses = asArray(document.subclass)
      .map(asObject)
      .filter((row) => {
        if (!row._copy) return true
        const copy = getSubclassCopyIdentity(asObject(row._copy))
        if (
          copy &&
          parents.filter(
            (parent) => JSON.stringify(getSubclassCopyIdentity(parent)) === JSON.stringify(copy),
          ).length === 1
        )
          return true
        note(release.id, `Unavailable exact subclass copy parent for ${String(row.name)}`)
        return false
      })
    documents.set(release.path, {
      ...document,
      subclass: subclasses,
      _meta: { ...meta, dependencies: { ...dependencies, subclass: available } },
    })
  }
  const parse = createIndexedClassDocumentParser(index, documents)
  const parsedSubclasses = new Map<string, Subclass5e[]>()
  const owned = new Map<string, Class5e>()
  for (const release of releases) {
    const document = documents.get(release.path)
    if (!document || !(asArray(document.class).length || asArray(document.classFeature).length))
      continue
    let layer: ReturnType<typeof parseClassDocument>
    try {
      layer = parse(release.path)
    } catch (error) {
      note(release.id, error instanceof Error ? error.message : 'Unresolved class document copy')
      // A failed scoped copy must not take unrelated direct declarations with it.
      layer = parseClassDocument({
        ...document,
        class: asArray(document.class).filter((row) => !asObject(row)._copy),
        subclass: asArray(document.subclass).filter((row) => !asObject(row)._copy),
        subclassFeature: asArray(document.subclassFeature).filter((row) => !asObject(row)._copy),
      })
    }
    part.classFeatures.push(
      ...(layer.classFeatures as GameData['classFeatures']).filter(
        (feature) => !baseFeatures.has(getClassFeatureIdentity(feature)),
      ),
    )
    part.optionalClassFeatureSources?.push(...layer.optionalClassFeatureSources)
    part.classCastingSources?.push(...layer.classCastingSources)
    for (const owner of layer.classes as Class5e[]) {
      const key = ownerKey(owner)
      if (
        owner.source === release.id &&
        owner.classFeatureRefs?.length &&
        !classBlocker(asObject(owner))
      ) {
        if (!owners.has(key)) owned.set(key, owner)
      }
      const subclasses = (owner.subclasses ?? []).filter((subclass) => {
        if (subclass.subclassFeatureRefs?.length) return true
        note(release.id, `No supported feature progression for ${subclass.name}`)
        return false
      })
      if (subclasses.length)
        parsedSubclasses.set(key, [...(parsedSubclasses.get(key) ?? []), ...subclasses])
    }
  }

  for (const [key, owner] of new Map([...owners, ...owned])) {
    const added = parsedSubclasses.get(key) ?? []
    if (!owned.has(key) && !added.length) continue
    const existing = owners.get(key)?.subclasses ?? []
    const existingKeys = new Set(existing.map((row) => identity(row.name, row.source)))
    part.classes.push({
      ...owner,
      subclasses: [
        ...existing,
        ...added.filter((row) => !existingKeys.has(identity(row.name, row.source))),
      ],
    })
  }
}

function retainBaseProofs<T extends { kind: string; target: string }>(
  base: readonly T[] = [],
  composed: readonly T[] = [],
): T[] {
  const key = ({ kind, target }: T) => JSON.stringify([kind, target])
  const inherited = new Set(base.map(key))
  return [...base, ...composed.filter((proof) => !inherited.has(key(proof)))]
}

function composePlaytestLayers(base: GameData, part: GameData) {
  const data = composeGameDataLayers([base, part])
  // The UA layer copies existing class rows to attach subclasses. It never replaces
  // their original definitions, so keep the proofs from the catalog that supplied them.
  data.classCastingSources = retainBaseProofs(
    mergeClassCastingSources([base]),
    data.classCastingSources,
  )
  data.optionalClassFeatureSources = retainBaseProofs(
    mergeOptionalClassFeatureSources([base]),
    data.optionalClassFeatureSources,
  )
  return data
}

function admitClasses(
  base: GameData,
  part: GameData,
  note: (source: unknown, issue: string) => void,
) {
  const baseClasses = new Map(base.classes.map((owner) => [ownerKey(owner), owner]))
  const baseSubclasses = new Set(
    base.classes.flatMap((owner) =>
      (owner.subclasses ?? []).map((subclass) => subclassKey(owner, subclass)),
    ),
  )
  let composed = composePlaytestLayers(base, part)
  while (part.classes.length) {
    const blocked = new Set<string>()
    const report = ({ parent, subclass }: CatalogDependencyOwner, reference: string) => {
      const key = subclass ? subclassKey(parent, subclass) : ownerKey(parent)
      if (subclass ? baseSubclasses.has(key) : baseClasses.has(key)) return
      blocked.add(key)
      note(
        subclass?.source ?? parent.source,
        `${subclass?.name ?? parent.name} requires ${describeCatalogReference(reference)}`,
      )
    }
    findLayerDependencyIssues(composed, part, (issue, owner) => {
      if (issue.required !== false) report(owner, issue.reference)
    })
    for (const issue of getMissingSubclassSpells(composed, part)) report(issue, issue.reference)
    if (!blocked.size) break
    part.classes = part.classes.flatMap((owner) => {
      if (blocked.has(ownerKey(owner))) return []
      const subclasses = (owner.subclasses ?? []).filter(
        (subclass) => !blocked.has(subclassKey(owner, subclass)),
      )
      if (
        baseClasses.has(ownerKey(owner)) &&
        subclasses.every((subclass) => baseSubclasses.has(subclassKey(owner, subclass)))
      )
        return []
      return [{ ...owner, subclasses }]
    })
    composed = composePlaytestLayers(base, part)
  }
  return composed
}

function projectRaces(
  releases: readonly IndexedRelease[],
  base: GameData,
  part: GameData,
  note: (source: unknown, issue: string) => void,
) {
  const races: ParsedObject[] = []
  const subraces: ParsedObject[] = []
  const subraceKey = (row: ParsedObject, parentName: unknown, parentSource: unknown) =>
    JSON.stringify([
      identity(row.name ?? 'Default', row.source),
      identity(parentName, parentSource),
    ])
  const raw = getLoadedRaceData(base)
  const existingSubraces = new Set([
    ...raw.subrace
      .map(asObject)
      .map((row) => subraceKey(row, row.raceName, row.raceSource ?? row.source)),
    ...base.races.flatMap((race) =>
      (race.subraces ?? []).map((row) => subraceKey(row, race.name, race.source)),
    ),
  ])
  const parents = new Map(
    raw.race.map(asObject).map((row) => [identity(row.name, row.source), row]),
  )
  for (const release of releases) {
    for (const row of ownRows(release, 'race')) {
      try {
        if (!named(row) || row._copy) throw new Error('Species copy or missing identity')
        parseRaces({ race: [row] })
        const key = identity(row.name, row.source)
        if (parents.has(key)) continue
        parents.set(key, row)
        races.push(row)
      } catch (error) {
        note(release.id, error instanceof Error ? error.message : 'Unsupported species')
      }
    }
  }
  for (const release of releases) {
    for (const row of ownRows(release, 'subrace')) {
      const parentSource = row.raceSource ?? row.source
      if (existingSubraces.has(subraceKey(row, row.raceName, parentSource))) continue
      const parent = parents.get(identity(row.raceName, parentSource))
      try {
        if (!parent)
          throw new Error(
            `Missing exact species ${String(row.raceName)} (${String(row.raceSource)})`,
          )
        if (row._copy) throw new Error('Subspecies copy requires original source data')
        parseRaces({ race: [parent], subrace: [row] })
        subraces.push(row)
      } catch (error) {
        note(release.id, error instanceof Error ? error.message : 'Unsupported subspecies')
      }
    }
  }
  setLoadedRaceData(part, { race: races, subrace: subraces })
}

export async function composeIncludedPlaytestCatalog(base: GameData) {
  const releases = await loadIncludedReleases()
  const report = new Map<string, ReleaseReport>(
    releases.map(({ id, path }) => [
      sourceKey(id),
      { id, path, playable: 0, references: 0, issues: [] },
    ]),
  )
  const note = (source: unknown, issue: string) => {
    const entry = report.get(sourceKey(source))
    if (entry && !entry.issues.includes(issue)) entry.issues.push(issue)
  }
  const part = createEmptyGameData()
  part.classCastingSources = []
  const catalogKeys = (rows: readonly { name: string; source: string }[]) =>
    new Set(rows.map(ownerKey))
  const existing = {
    spell: catalogKeys(base.spells),
    item: catalogKeys([...base.items, ...base.itemsBase]),
    baseitem: catalogKeys([...base.items, ...base.itemsBase]),
    feat: catalogKeys(base.feats),
    background: catalogKeys(base.backgrounds),
    monster: catalogKeys(base.creatures ?? []),
  }
  const existingVariants = new Set(base.magicVariants?.map(magicVariantIdentity))
  const existingOptionalFeatures = catalogKeys(base.optionalfeatures.map(asObject).filter(named))
  for (const release of releases) {
    const direct = (family: keyof typeof existing, validate: (row: ParsedObject) => boolean) =>
      ownRows(release, family).filter((row) => {
        if (named(row) && existing[family].has(ownerKey(row))) return false
        if (named(row) && !row._copy && validate(row)) return true
        note(
          release.id,
          row._copy
            ? `Unsupported ${family} copy: ${String(row.name)}`
            : `Unsupported ${family} record: ${String(row.name)}`,
        )
        return false
      })
    part.spells.push(
      ...(parseSpells(
        direct(
          'spell',
          (row) =>
            typeof row.level === 'number' &&
            typeof row.school === 'string' &&
            asArray(row.time).length > 0 &&
            asArray(row.duration).length > 0 &&
            !!row.range,
        ),
        { origin: release.path },
      ) as GameData['spells']),
    )
    part.items.push(
      ...(parseItems({
        item: direct('item', (row) => !!row.type || asArray(row.entries).length > 0),
      }) as GameData['items']),
    )
    part.itemsBase.push(
      ...(parseItems({
        baseitem: direct('baseitem', (row) => !!row.type),
      }) as GameData['itemsBase']),
    )
    part.magicVariants?.push(
      ...parseMagicVariantTemplates({
        magicvariant: asArray(release.document.magicvariant).filter(
          (row) => asObject(asObject(row).inherits).source === release.id,
        ),
      }).filter((row) => !existingVariants.has(magicVariantIdentity(row))),
    )
    part.feats.push(...parseFeats(direct('feat', (row) => asArray(row.entries).length > 0)))
    part.backgrounds.push(
      ...(parseBackgrounds(
        direct('background', (row) => asArray(row.entries).length > 0),
      ) as GameData['backgrounds']),
    )
    part.creatures.push(
      ...parseCreatures(
        direct('monster', (row) => !!row.type && !!row.hp && asArray(row.ac).length > 0),
      ),
    )
    part.optionalfeatures.push(
      ...parseOptionalFeatures(
        {
          optionalfeature: ownRows(release, 'optionalfeature').filter(
            (row) => named(row) && !row._copy && !existingOptionalFeatures.has(ownerKey(row)),
          ),
        },
        release.path,
      ),
    )
  }

  projectRaces(releases, base, part, note)
  projectClassDocuments(releases, base, part, note)
  const data = admitClasses(base, part, note)
  const playableRows = [
    ...data.classes.flatMap((owner) => [owner, ...(owner.subclasses ?? [])]),
    ...data.races.flatMap((race) => [race, ...(race.subraces ?? [])]),
    ...data.spells,
    ...data.items.filter((item) => !item.magicVariantReference),
    ...data.itemsBase,
    ...data.backgrounds,
    ...data.feats,
  ]
  for (const { source } of playableRows) {
    const entry = report.get(sourceKey(source))
    if (entry) entry.playable++
  }
  const bundledIds = new Set(report.keys())
  data.sources = data.sources.filter(({ abbreviation }) => !bundledIds.has(sourceKey(abbreviation)))
  const references: NonNullable<GameData['homebrewReferences']> = []
  const represented = new Map([
    ['spell', catalogKeys(data.spells)],
    ['item', catalogKeys(data.items)],
    ['baseitem', catalogKeys(data.itemsBase)],
    ['background', catalogKeys(data.backgrounds)],
    ['feat', catalogKeys(data.feats)],
    ['race', catalogKeys(data.races)],
    ['class', catalogKeys(data.classes)],
    ['monster', catalogKeys(data.creatures ?? [])],
  ])
  for (const release of releases) {
    const abbreviation = sourceKey(release.id)
    const entry = report.get(abbreviation)
    const approved = new Set<string>()
    for (const [kind, keys] of represented) {
      asArray(release.document[kind]).forEach((raw, index) => {
        const row = asObject(raw)
        if (keys.has(identity(row.name, row.source))) approved.add(`${kind}.${index}`)
      })
    }
    const reference = collectHomebrewReferences(
      release.document,
      [{ json: release.id, full: release.name }],
      release.id.startsWith('XUA') ? 'one' : 'classic',
      approved,
    )
    const items = data.items.filter(
      (item) => item.magicVariantReference && sourceKey(item.source) === abbreviation,
    )
    const creatures = (data.creatures ?? []).filter((row) => sourceKey(row.source) === abbreviation)
    if (entry) entry.references = reference.references.length + items.length + creatures.length
    references.push(...reference.references)
    data.sources.push({
      abbreviation,
      name: release.name,
      group: 'playtest',
      year: Number.parseInt(release.date, 10),
      hasCharacterOptions: !!entry?.playable,
      ...(release.id.startsWith('XUA') && { minimumRuleset: '2024' as const }),
    })
  }
  data.homebrewReferences = [...(base.homebrewReferences ?? []), ...references]
  const reanimatorAvailable = data.classes.some(
    (owner) =>
      owner.name === 'Artificer' &&
      owner.source === 'XUA2025EberronUpdates' &&
      owner.subclasses?.some(
        ({ name, source, className, classSource }) =>
          name === 'Reanimator' &&
          source === 'XUA2025HorrorSubclasses' &&
          className === owner.name &&
          classSource === owner.source,
      ),
  )
  const warning = reanimatorAvailable
    ? undefined
    : 'The UA Reanimator needs compatible Game Data for its required spells.'
  return { data, report: [...report.values()], warning }
}
