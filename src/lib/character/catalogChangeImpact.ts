import { getEffectiveSources } from '@/lib/sourceCompatibility'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'

/** Conservative source-level impact. Unknown/global data changes deliberately check everyone. */
export function catalogChangedSources(before: GameData, after: GameData): string[] | undefined {
  const changed = new Set<string>()
  const source = (row: unknown) => {
    if (!row || typeof row !== 'object') return false
    const value = row as Record<string, unknown>
    const id = value.source ?? value.abbreviation
    if (typeof id !== 'string' || !id.trim()) return false
    changed.add(id.trim().toUpperCase())
    return true
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (
      ['lookups', 'homebrewReferences', 'homebrewMechanicalLookups', 'homebrewActivation'].includes(
        key,
      )
    )
      continue
    const a = (before as unknown as Record<string, unknown>)[key]
    const b = (after as unknown as Record<string, unknown>)[key]
    if (a === b) continue
    if (!Array.isArray(a) || !Array.isArray(b)) {
      if (JSON.stringify(a) !== JSON.stringify(b)) return undefined
      continue
    }
    for (let index = 0; index < Math.max(a.length, b.length); index++) {
      if (a[index] === b[index] || JSON.stringify(a[index]) === JSON.stringify(b[index])) continue
      if (
        (a[index] !== undefined && !source(a[index])) ||
        (b[index] !== undefined && !source(b[index]))
      )
        return undefined
    }
  }
  const oldPolicy = before.homebrewActivation
  const newPolicy = after.homebrewActivation
  if (JSON.stringify(oldPolicy) !== JSON.stringify(newPolicy)) {
    // Membership and ownership may change without changing any physical printing.
    for (const policy of [oldPolicy, newPolicy]) {
      for (const id of policy?.sourceIds ?? []) changed.add(id.toUpperCase())
      for (const id of Object.keys(policy?.bundles ?? {})) changed.add(id.toUpperCase())
    }
  }
  return [...changed]
}

const savedIntent = new WeakMap<Character, string>()

export function characterMayUseChangedSources(
  character: Character,
  sources?: readonly string[],
  catalogs: readonly GameData[] = [],
) {
  if (sources === undefined) return true
  if (!sources.length) return false
  // Unusual legal standard-source IDs can be escaped in nested saved UIDs. Keep the full check.
  if (sources.some((source) => JSON.stringify(source).slice(1, -1) !== source)) return true
  if (character.allowedSources === undefined) return true
  const effectiveSources = [
    ...getEffectiveSources(character.allowedSources, character.originSystem),
    ...catalogs.flatMap((data) =>
      getEffectiveSources(character.allowedSources ?? [], character.originSystem, data.sources),
    ),
  ].map((source) => source.toUpperCase())
  if (sources.some((source) => effectiveSources.includes(source.toUpperCase()))) return true
  // Check all saved intent, not just enabled packs: disabled retained references, feature UIDs,
  // provenance and spell profiles still require physical availability history. Substring matching
  // intentionally admits false positives (including labels) rather than missing an encoded UID.
  let intent = savedIntent.get(character)
  if (intent === undefined) {
    const { portrait: _portrait, history: _history, ...current } = character
    intent = JSON.stringify(current, (key, value) =>
      key === 'portrait' ? undefined : value,
    ).toUpperCase()
    savedIntent.set(character, intent)
  }
  return sources.some((source) => intent.includes(source.toUpperCase()))
}
