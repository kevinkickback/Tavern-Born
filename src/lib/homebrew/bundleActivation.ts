import {
  getClassFeatureIdentity,
  getSubclassFeatureIdentity,
} from '@/lib/5etools/classFeatureIdentity'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { asObject } from '@/lib/5etools/parsers/shared'
import { homebrewCollection } from '@/lib/homebrew/collectionModel'
import { entryIdentity } from '@/lib/homebrew/entryIdentity'
import { getSourceCompatibility, normalizeAllowedSources } from '@/lib/sourceCompatibility'
import type { GameData } from '@/types/5etools'
import type { HomebrewEntryFamily, HomebrewLibrary } from '@/types/homebrew'

const bundleSelector = (id: string) => `HB-BUNDLE:${id}`.toUpperCase()
const featureKey = (row: unknown) => {
  const value = asObject(row)
  return String(
    value.subclassShortName ? getSubclassFeatureIdentity(value) : getClassFeatureIdentity(value),
  )
}

/** Derived catalog policy; original entity.source is never rewritten to a bundle. */
export function projectHomebrewBundles(
  data: GameData,
  library: HomebrewLibrary,
  appliedOrigins: ReadonlySet<string> = new Set(),
): GameData {
  const collection = homebrewCollection(library)
  const owners: Record<string, string[]> = {}
  const add = (key: string, id: string) => {
    owners[key] ??= []
    owners[key].push(id)
  }
  for (const entry of collection.entries) {
    if (!entry.approved) continue
    add(entryIdentity(entry.family, entry.row), entry.id)
    for (const feature of entry.features ?? []) add(`feature:${featureKey(feature)}`, entry.id)
    const row = asObject(entry.row)
    for (const subrace of Array.isArray(row.subraces) ? row.subraces : [])
      add(entryIdentity('subrace', subrace), entry.id)
  }
  const liveIds = new Set(
    collection.origins.flatMap(({ sources }) => sources.map(({ id }) => id.toUpperCase())),
  )
  for (const source of collection.retiredSources ?? []) {
    if (
      !liveIds.has(source.id.toUpperCase()) &&
      data.sources.some((row) => row.abbreviation.toUpperCase() === source.id.toUpperCase())
    )
      throw new Error(
        `The catalog conflicts with retained homebrew source ${source.id}. Your current game data was kept.`,
      )
  }
  const sourceIds = [
    ...new Set([
      ...liveIds,
      ...(collection.retiredSources ?? []).map(({ id }) => id.toUpperCase()),
    ]),
  ]
  const bundles = Object.fromEntries(
    collection.bundles
      .filter(({ archived }) => !archived)
      .map((bundle) => [bundleSelector(bundle.id), bundle.entryIds]),
  )
  const sources = data.sources.map((source) =>
    sourceIds.includes(source.abbreviation.toUpperCase())
      ? {
          ...source,
          homebrewInternal: true as const,
          hasCharacterOptions: false,
          ...(collection.legacySourceBundles?.[source.abbreviation.toUpperCase()] && {
            legacyBundleSelector: bundleSelector(
              collection.legacySourceBundles[source.abbreviation.toUpperCase()],
            ),
          }),
        }
      : source,
  )
  for (const origin of collection.origins) {
    for (const source of origin.sources) {
      if (sources.some((row) => row.abbreviation.toUpperCase() === source.id.toUpperCase()))
        continue
      sources.push({
        abbreviation: source.id.toUpperCase(),
        name: source.name,
        group: 'homebrew',
        homebrewInternal: true,
        hasCharacterOptions: false,
        ...(asObject(asObject(JSON.parse(origin.document))._meta).edition === 'one' && {
          minimumRuleset: '2024' as const,
        }),
        ...(collection.legacySourceBundles?.[source.id.toUpperCase()] && {
          legacyBundleSelector: bundleSelector(
            collection.legacySourceBundles[source.id.toUpperCase()],
          ),
        }),
      })
    }
  }
  for (const source of collection.retiredSources ?? []) {
    if (sources.some((row) => row.abbreviation.toUpperCase() === source.id.toUpperCase())) continue
    sources.push({
      abbreviation: source.id.toUpperCase(),
      name: source.name,
      group: 'homebrew',
      homebrewInternal: true,
      hasCharacterOptions: false,
      ...(source.edition === 'one' && { minimumRuleset: '2024' as const }),
    })
  }
  const selectors = new Set<string>()
  for (const bundle of collection.bundles) {
    const selector = bundleSelector(bundle.id)
    if (
      selectors.has(selector) ||
      data.sources.some((source) => source.abbreviation.toUpperCase() === selector)
    )
      throw new Error(
        'A content pack has a conflicting identity. Rename its internal ID before importing.',
      )
    selectors.add(selector)
    if (bundle.archived) continue
    const entries = collection.entries.filter(({ id }) => bundle.entryIds.includes(id))
    sources.push({
      abbreviation: bundleSelector(bundle.id),
      name: bundle.name,
      group: 'homebrew',
      hasCharacterOptions: entries.some(({ approved }) => approved),
      bundleDescription: bundle.description,
      bundleEntryCount: entries.length,
      homebrewSourceIds: [
        ...new Set(
          entries
            .filter(({ approved }) => approved)
            .map(({ row }) => {
              const value = asObject(row)
              return String(value.source ?? asObject(value.inherits).source).toUpperCase()
            }),
        ),
      ],
    })
  }
  const approvedSpells = new Set(
    collection.entries
      .filter(
        (entry) => entry.family === 'spell' && entry.approved && appliedOrigins.has(entry.originId),
      )
      .map((entry) => entryIdentity('spell', entry.row)),
  )
  const spells = data.spells.map((spell) => {
    const { installedHomebrew: _priorOwnership, ...native } = spell
    return approvedSpells.has(entryIdentity('spell', spell))
      ? { ...native, installedHomebrew: true as const }
      : native
  })
  return { ...data, spells, sources, homebrewActivation: { owners, bundles, sourceIds } }
}

/** A selector policy is resolved once, before route/source expansion. */
function createAdmission(
  data: GameData,
  allowedSources: readonly string[],
  edition: '2014' | '2024' | undefined,
) {
  const policy = data.homebrewActivation
  const selectors = normalizeAllowedSources(allowedSources, edition, data.sources)
  const enabled = new Set(selectors.flatMap((id) => policy?.bundles[id] ?? []))
  const homebrew = new Set(policy?.sourceIds ?? [])
  const sourceCatalog = new Map(
    data.sources.map((source) => [source.abbreviation.toUpperCase(), source]),
  )
  const ownerAllowed = (key: string) => policy?.owners[key]?.some((id) => enabled.has(id)) === true
  const compatible = (row: unknown) => {
    if (!edition) return true
    const value = asObject(row)
    const source = String(value.source ?? asObject(value.inherits).source).toUpperCase()
    return (
      getSourceCompatibility(sourceCatalog.get(source) ?? source, edition).compatible &&
      !(
        edition === '2014' &&
        (value.edition === 'one' || value.srd52 === true || value.basicRules2024 === true)
      )
    )
  }
  const isHomebrew = (row: unknown) => {
    const value = asObject(row)
    return homebrew.has(String(value.source ?? asObject(value.inherits).source).toUpperCase())
  }
  return {
    isHomebrew,
    compatible,
    ownerAllowed,
    permit(family: HomebrewEntryFamily, row: unknown, inherited = false) {
      if (!isHomebrew(row)) return true
      const key = entryIdentity(family, row)
      return compatible(row) && (policy?.owners[key] ? ownerAllowed(key) : inherited)
    },
    reference(family: HomebrewEntryFamily, row: unknown): boolean | undefined {
      if (!isHomebrew(row)) return undefined
      if (!compatible(row)) return false
      // Saved subclass references have full name/source/parent but no shortName; resolve that
      // target against approved canonical identities rather than inventing a shortName.
      const requested = JSON.parse(entryIdentity(family, row)) as string[]
      const required = [
        0,
        1,
        2,
        ...(family === 'subclass' ? [3, 4] : family === 'subrace' ? [6, 7] : []),
      ]
      if (required.some((index) => !requested[index])) return false
      const candidates = Object.keys(policy?.owners ?? {}).filter((key) => {
        if (!key.startsWith('[')) return false
        const identity = JSON.parse(key) as string[]
        return requested.every(
          (part, index) =>
            (index === 5 && family === 'subclass' && !part) || identity[index] === part,
        )
      })
      return candidates.length === 1 && ownerAllowed(candidates[0])
    },
  }
}

export function homebrewEntryAvailability(
  data: GameData,
  allowedSources: readonly string[],
  edition: '2014' | '2024' = '2014',
) {
  return createAdmission(data, allowedSources, edition).reference
}

/** Omitted sources mean a descriptive catalog; explicit selections always gate Homebrew. */
export function admitHomebrewEntries(
  data: GameData,
  allowedSources: string[] | undefined,
  edition?: '2014' | '2024',
): GameData {
  if (!data.homebrewActivation || allowedSources === undefined) return data
  const { permit, isHomebrew, compatible, ownerAllowed } = createAdmission(
    data,
    allowedSources,
    edition,
  )
  const races = data.races
    .filter((row) => permit('race', row))
    .map((row) => ({
      ...row,
      subraces: row.subraces?.filter((subrace) =>
        permit('subrace', subrace, subrace._isVersion === true),
      ),
    }))
  const classes = data.classes
    .filter((row) => permit('class', row))
    .map((row) => ({
      ...row,
      subclasses: row.subclasses?.filter((subclass) => permit('subclass', subclass)),
    }))
  const items = (rows: GameData['items']) =>
    rows.filter((row) =>
      row.magicVariantGenerated
        ? permit('magicvariant', row.magicVariantGenerated.template) &&
          permit('item', row.magicVariantGenerated.base)
        : permit('item', row),
    )
  const result: GameData = {
    ...data,
    races,
    classes,
    spells: data.spells.filter((row) => permit('spell', row)),
    feats: data.feats.filter((row) => permit('feat', row)),
    creatures: data.creatures?.filter((row) => permit('monster', row)),
    psionics: data.psionics?.filter((row) => permit('psionic', row)),
    backgrounds: data.backgrounds.filter((row) => permit('background', row)),
    items: items(data.items),
    itemsBase: items(data.itemsBase),
    classFeatures: data.classFeatures.filter(
      (row) => !isHomebrew(row) || (compatible(row) && ownerAllowed(`feature:${featureKey(row)}`)),
    ),
    optionalfeatures: data.optionalfeatures.filter((row) => permit('optionalfeature', row)),
  }
  result.lookups = buildGameDataLookups(result)
  result.homebrewMechanicalLookups = result.lookups
  return result
}
