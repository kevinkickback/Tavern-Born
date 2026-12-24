import sourceIds from '@/lib/5etools/playtestSourceIds.json' with { type: 'json' }
import type { GameData, SourceBook } from '@/types/5etools'
import type { Character } from '@/types/character'

const recognized = new Set(sourceIds)
const legacySources: Readonly<Record<string, { name: string; year: number }>> = {
  XUA2024ARTIFICER: { name: 'Unearthed Arcana 2024: The Artificer', year: 2024 },
  XUA2025EBERRONUPDATES: { name: 'Unearthed Arcana 2025: Eberron Updates', year: 2025 },
  XUA2025HORRORSUBCLASSES: { name: 'Unearthed Arcana 2025: Horror Subclasses', year: 2025 },
}

export function knownPlaytestSources(sources: readonly string[]) {
  return sources
    .map((source) => source.trim().toUpperCase())
    .filter((source) => recognized.has(source))
}

export function findWithdrawnPlaytestOptions(previous: GameData, next: GameData) {
  const normalize = (value: string) => value.trim().toUpperCase()
  const identity = (parts: string[]) => JSON.stringify(parts.map(normalize))
  const options = (data: GameData) => {
    const playtest = new Set(
      data.sources
        .filter(
          ({ group, hasCharacterOptions }) => group === 'playtest' && hasCharacterOptions !== false,
        )
        .map(({ abbreviation }) => normalize(abbreviation)),
    )
    const entries = new Map<string, string>()
    for (const owner of data.classes) {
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
    for (const [family, records] of [
      ['spell', data.spells],
      ['item', data.items],
      ['base item', data.itemsBase],
      ['feat', data.feats],
      ['background', data.backgrounds],
      ['species', data.races],
    ] as const) {
      for (const row of records) {
        if (playtest.has(normalize(row.source)))
          entries.set(identity([family, row.name, row.source]), `${row.name} (${row.source})`)
      }
    }
    for (const race of data.races) {
      for (const subrace of race.subraces ?? []) {
        if (playtest.has(normalize(subrace.source)))
          entries.set(
            identity(['subspecies', race.name, race.source, subrace.name, subrace.source]),
            `${subrace.name} (${subrace.source})`,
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

  const seen = new Set(
    [
      ...data.classes.flatMap((owner) => [owner, ...(owner.subclasses ?? [])]),
      ...data.races.flatMap((race) => [race, ...(race.subraces ?? [])]),
      ...data.spells,
      ...data.feats,
      ...data.backgrounds,
      ...data.items,
      ...data.itemsBase,
    ].map((option) => option.source?.toUpperCase()),
  )
  let changed = false
  const sources = data.sources.map((source): SourceBook => {
    const id = source.abbreviation
    if (!recognized.has(id) && source.group !== 'prerelease' && source.group !== 'playtest')
      return source
    const hasCharacterOptions = seen.has(id)
    const revised = id.startsWith('XUA')
    const name = legacySources[id]?.name ?? source.name
    if (
      source.group === 'playtest' &&
      source.hasCharacterOptions === hasCharacterOptions &&
      source.name === name &&
      (!revised || source.minimumRuleset === '2024')
    )
      return source
    changed = true
    return {
      ...source,
      name,
      group: 'playtest',
      hasCharacterOptions,
      ...(revised && { minimumRuleset: '2024' as const }),
    }
  })
  for (const [abbreviation, details] of Object.entries(legacySources)) {
    if (!seen.has(abbreviation) || sources.some((source) => source.abbreviation === abbreviation))
      continue
    sources.push({
      abbreviation,
      ...details,
      group: 'playtest',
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
    // Only these exact printings were available before explicit approvals.
    for (const entry of character.classProgression) {
      const source = entry.source?.toUpperCase()
      if (
        entry.name !== 'Artificer' ||
        (source !== 'XUA2024ARTIFICER' && source !== 'XUA2025EBERRONUPDATES')
      )
        continue
      if (playtest.includes(source)) approvals.add(source)
      if (
        source === 'XUA2025EBERRONUPDATES' &&
        entry.subclass === 'Reanimator' &&
        entry.subclassSource?.toUpperCase() === 'XUA2025HORRORSUBCLASSES' &&
        playtest.includes('XUA2025HORRORSUBCLASSES')
      )
        approvals.add('XUA2025HORRORSUBCLASSES')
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
  XUA2025PSIONUPDATE: ['XUA2025PSION'],
  XUA2025ARCANEUPDATES: ['XUA2025ARCANESUBCLASSES'],
  XUA2025EBERRONUPDATES: ['XUA2024ARTIFICER'],
  XUA2025HORRORSUBCLASSES: ['XUA2024ARTIFICER', 'XUA2025EBERRONUPDATES'],
}

/** Exact earlier UA releases referenced by the authored feature packages. */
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
