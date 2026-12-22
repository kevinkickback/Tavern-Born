import type { GameData, SourceBook } from '@/types/5etools'
import type { Character } from '@/types/character'
import { PLAYTEST_RELEASES } from '@/types/playtest'

const recognized = new Set(PLAYTEST_RELEASES.map((id) => id.toUpperCase()))
const names = [
  'Unearthed Arcana 2024: The Artificer',
  'Unearthed Arcana 2025: Eberron Updates',
  'Unearthed Arcana 2025: Horror Subclasses',
] as const

export function knownPlaytestSources(sources: readonly string[]) {
  return sources.map((source) => source.toUpperCase()).filter((source) => recognized.has(source))
}

export function findWithdrawnPlaytestOptions(previous: GameData, next: GameData) {
  const normalize = (value: string) => value.trim().toUpperCase()
  const identity = (parts: string[]) => JSON.stringify(parts.map(normalize))
  const options = ({ classes, sources }: GameData) => {
    const playtest = new Set(
      sources
        .filter(
          ({ group, hasCharacterOptions }) => group === 'playtest' && hasCharacterOptions !== false,
        )
        .map(({ abbreviation }) => normalize(abbreviation)),
    )
    const entries = new Map<string, string>()
    for (const owner of classes) {
      const parent = [owner.name, owner.source]
      if (playtest.has(normalize(owner.source)))
        entries.set(identity(parent), `${owner.name} (${owner.source})`)
      for (const subclass of owner.subclasses ?? []) {
        if (playtest.has(normalize(subclass.source)))
          entries.set(
            identity([...parent, subclass.name, subclass.source]),
            `${subclass.name} (${subclass.source})`,
          )
      }
    }
    return entries
  }
  const available = options(next)
  return [...options(previous)].filter(([id]) => !available.has(id)).map(([, name]) => name)
}

/** Rebuild source visibility from an accepted older catalog without refetching it. */
export function qualifyPlaytestSourceCatalog(data: GameData): GameData {
  if (
    !data.sources.some(
      ({ abbreviation, group }) =>
        group === 'prerelease' || group === 'playtest' || recognized.has(abbreviation),
    ) &&
    !data.classes.some(
      (owner) =>
        recognized.has(owner.source.toUpperCase()) ||
        owner.subclasses?.some((subclass) => recognized.has(subclass.source.toUpperCase())),
    )
  )
    return data

  const [earlier, eberron, horror] = PLAYTEST_RELEASES
  const seen = new Set<string>()
  for (const owner of data.classes) {
    if (owner.name !== 'Artificer') continue
    if (owner.source === earlier || owner.source === eberron) seen.add(owner.source.toUpperCase())
    if (
      owner.source === eberron &&
      owner.subclasses?.some(
        (subclass) =>
          subclass.name === 'Reanimator' &&
          subclass.source === horror &&
          subclass.className === owner.name &&
          subclass.classSource === owner.source,
      )
    )
      seen.add(horror.toUpperCase())
  }
  let changed = false
  const sources = data.sources.map((source): SourceBook => {
    const id = source.abbreviation
    const index = PLAYTEST_RELEASES.findIndex((release) => release.toUpperCase() === id)
    if (index < 0 && source.group !== 'prerelease' && source.group !== 'playtest') return source
    const hasCharacterOptions = seen.has(id)
    const name = index < 0 ? source.name : names[index]
    if (
      source.group === 'playtest' &&
      source.hasCharacterOptions === hasCharacterOptions &&
      source.name === name &&
      (index < 0 || source.minimumRuleset === '2024')
    )
      return source
    changed = true
    return {
      ...source,
      name,
      group: 'playtest',
      hasCharacterOptions,
      ...(index >= 0 && { minimumRuleset: '2024' as const }),
    }
  })
  for (const [index, id] of PLAYTEST_RELEASES.entries()) {
    const abbreviation = id.toUpperCase()
    if (!seen.has(abbreviation) || sources.some((source) => source.abbreviation === abbreviation))
      continue
    sources.push({
      abbreviation,
      name: names[index],
      group: 'playtest',
      year: index === 0 ? 2024 : 2025,
      minimumRuleset: '2024',
      hasCharacterOptions: true,
    })
    changed = true
  }
  return changed ? { ...data, sources } : data
}

/** Older combined catalogs could save a raw UA ID without offering a Playtest opt-in. */
export function admitSavedPlaytestSources<
  T extends Pick<Character, 'classProgression' | 'allowedSources' | 'playtestSourceApprovals'>,
>(character: T): T {
  const allowed = character.allowedSources ?? []
  const playtest = knownPlaytestSources(allowed)
  if (!playtest.length) return character
  const approvals = new Set(character.playtestSourceApprovals ?? [])
  if (!character.playtestSourceApprovals) {
    const [earlier, eberron, horror] = PLAYTEST_RELEASES.map((id) => id.toUpperCase())
    const selected = character.classProgression.flatMap((entry) => {
      const source = entry.source?.toUpperCase()
      if (entry.name !== 'Artificer' || (source !== earlier && source !== eberron)) return []
      return source === eberron &&
        entry.subclass === 'Reanimator' &&
        entry.subclassSource?.toUpperCase() === horror
        ? [source, horror]
        : [source]
    })
    for (const source of knownPlaytestSources(selected)) {
      if (!playtest.includes(source)) continue
      approvals.add(source)
    }
  }
  const authorized = new Set(
    [...approvals].flatMap((source) => [source, ...getPlaytestPrerequisites(source)]),
  )
  return {
    ...character,
    allowedSources: allowed.filter(
      (source) => !recognized.has(source.toUpperCase()) || authorized.has(source.toUpperCase()),
    ),
    playtestSourceApprovals: [...approvals],
  }
}

const dependencies: Readonly<Record<string, readonly string[]>> = {
  XUA2025EBERRONUPDATES: ['XUA2024ARTIFICER'],
  XUA2025HORRORSUBCLASSES: ['XUA2024ARTIFICER', 'XUA2025EBERRONUPDATES'],
}

/** The first qualified Artificer package needs its inherited feature sources at runtime. */
export function getPlaytestPrerequisites(source: string) {
  return dependencies[source.toUpperCase()] ?? []
}

export function filterPlaytestSourceDependencies(
  enabled: readonly string[],
  catalog: readonly SourceBook[],
) {
  const installed = new Set(
    catalog
      .filter((source) => source.group === 'playtest' && source.hasCharacterOptions !== false)
      .map((source) => source.abbreviation),
  )
  const allowed = new Set(enabled.map((source) => source.toUpperCase()))
  const playtest = new Set([
    ...recognized,
    ...catalog.filter(({ group }) => group === 'playtest').map(({ abbreviation }) => abbreviation),
  ])
  return enabled.filter(
    (source) =>
      !playtest.has(source) ||
      (installed.has(source) &&
        getPlaytestPrerequisites(source).every(
          (parent) => installed.has(parent) && allowed.has(parent),
        )),
  )
}
