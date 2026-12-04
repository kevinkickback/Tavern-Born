import { getSelectedSubclassData } from '@/lib/5etools/classData'
import {
  resolveBackgroundReference,
  resolveClassReference,
  resolveFeatReference,
  resolveRaceReference,
} from '@/lib/5etools/entityResolvers'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { ABILITY_NAMES } from '@/lib/calculations/abilityScores'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { GameData } from '@/types/5etools'
import type { Character, Proficiencies } from '@/types/character'
import type {
  CatalogBenefitChange,
  CatalogHistoryReference,
  PendingCatalogCharacterHistoryEntry,
  PendingCatalogSpellHistoryEntry,
} from '@/types/characterHistory'
import { characterizeSpellHistoryOwner } from './characterSpellHistory'
import { isManagedClassSpellProfile, managedClassSpellId } from './managedClassSpellIdentity'

interface AcceptedCatalog {
  data: GameData
  contentFingerprint: string
}

type CatalogMetadata = Pick<
  PendingCatalogSpellHistoryEntry,
  'actor' | 'at' | 'operationId' | 'catalogBefore' | 'catalogAfter'
>
type SpellStatusChange = Omit<PendingCatalogSpellHistoryEntry, keyof CatalogMetadata | 'id'>

/** Keep large library comparisons interruptible while preserving the serialized write. */
export function catalogWorkCheckpoint(signal: AbortSignal) {
  let deadline = performance.now() + 16
  return async () => {
    signal.throwIfAborted()
    if (performance.now() < deadline) return
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    signal.throwIfAborted()
    deadline = performance.now() + 16
  }
}

function makeCalculationReader(data: GameData) {
  let rawLookups = data.lookups
  return (character: Character) => {
    rawLookups ??= buildGameDataLookups(data)
    const { allowedSources, originSystem, variantRules } = character
    const filtered = filterCharacterGameData(data, {
      allowedSources,
      originSystem,
      preferNewerPrintings: variantRules?.preferNewerPrintings,
    })
    return {
      calculation: getCachedCharacterCalculationContext(character, filtered, rawLookups),
      references: resolvedReferences(character, rawLookups),
    }
  }
}

function spellStatuses(calculation: CharacterCalculationContext) {
  return new Map(
    calculation.managedClassSpellStatuses.map(({ choice, active }) => {
      const key = getSpellReferenceKey(choice.target.name, choice.target.source)
      const profile = calculation.character.spells.spellProfiles.find((candidate) =>
        isManagedClassSpellProfile(choice.slot, candidate),
      )
      const levelUpPrepared =
        choice.slot[1] === 'class-known' &&
        calculation.classCasting.details.some(
          ({ profileId, isLevelOnlyPreparedCaster }) =>
            profileId === profile?.id && isLevelOnlyPreparedCaster,
        )
      const prepared =
        active &&
        !!profile &&
        (levelUpPrepared ||
          profile.alwaysPrepared === true ||
          [...profile.preparedSpells, ...(profile.alwaysPreparedSpells ?? [])].some(
            (reference) => getSpellReferenceKey(reference) === key,
          ))
      return [managedClassSpellId(choice.slot), { available: active, prepared }]
    }),
  )
}

const unavailable = { available: false, prepared: false }

function spellChanges(
  character: Character,
  previous: CharacterCalculationContext,
  next: CharacterCalculationContext,
): SpellStatusChange[] {
  if (!character.managedClassSpellChoices?.length) return []
  const oldStatuses = spellStatuses(previous)
  const newStatuses = spellStatuses(next)
  return character.managedClassSpellChoices.flatMap(({ slot, target, policy }) => {
    const id = managedClassSpellId(slot)
    const before = oldStatuses.get(id) ?? unavailable
    const after = newStatuses.get(id) ?? unavailable
    if (before.available === after.available && before.prepared === after.prepared) return []
    return [
      {
        kind: 'catalog-spell-status',
        slot,
        ownerLabel: characterizeSpellHistoryOwner(character, slot),
        before: { ...target, policy, ...before },
        after: { ...target, policy, ...after },
      },
    ]
  })
}

function resolvedReferences(character: Character, lookups: NonNullable<GameData['lookups']>) {
  const statuses = new Map<string, { reference: CatalogHistoryReference; available: boolean }>()
  const record = (
    reference: CatalogHistoryReference,
    resolved: { name: string; source: string; sourceIdentityConflict?: unknown } | undefined,
  ) => {
    if (!reference.name.trim() || !reference.source.trim()) return
    const { kind, parent } = reference
    if (parent && (!parent.name.trim() || !parent.source.trim())) return
    const key = JSON.stringify([
      kind,
      normalizeOwnerIdentity(reference.name),
      normalizeOwnerIdentity(reference.source),
      normalizeOwnerIdentity(parent?.name),
      normalizeOwnerIdentity(parent?.source),
    ])
    statuses.set(key, {
      reference,
      available: !!resolved && resolved.sourceIdentityConflict !== true,
    })
  }
  const race = { name: character.race, source: character.raceSource ?? '' }
  // Source status reads physical printings. Effective calculations apply the character's filters.
  const raceResolution = resolveRaceReference(
    {
      ...race,
      subraceName: character.subrace,
      subraceSource: character.subraceSource,
    },
    lookups,
  )
  record({ kind: 'race', ...race }, raceResolution.parentRace)
  if (character.subrace && character.subraceSource)
    record(
      {
        kind: 'subrace',
        name: character.subrace,
        source: character.subraceSource,
        parent: race,
      },
      raceResolution.subraceIsNested && raceResolution.parentRace?.sourceIdentityConflict !== true
        ? raceResolution.subraceData
        : undefined,
    )
  record(
    {
      kind: 'background',
      name: character.background,
      source: character.backgroundSource ?? '',
    },
    resolveBackgroundReference(
      { name: character.background, source: character.backgroundSource },
      lookups,
    ),
  )
  for (const entry of character.classProgression) {
    const parent = { name: entry.name, source: entry.source }
    const cls = resolveClassReference(entry, lookups)
    record({ kind: 'class', ...parent }, cls)
    if (entry.subclass && entry.subclassSource)
      record(
        {
          kind: 'subclass',
          name: entry.subclass,
          source: entry.subclassSource,
          parent,
        },
        cls?.sourceIdentityConflict ? undefined : getSelectedSubclassData(cls, entry),
      )
  }
  for (const feat of [
    ...character.feats,
    ...(character.specialFeats ?? []),
    ...(character.classFeatChoices?.flatMap(({ feats }) => feats) ?? []),
  ]) {
    record(
      { kind: 'feat', name: feat.name, source: feat.source },
      resolveFeatReference(feat, lookups),
    )
  }
  return statuses
}

const proficiencyDomains: readonly (keyof Proficiencies)[] = [
  'armor',
  'weapons',
  'tools',
  'skills',
  'expertise',
  'languages',
  'savingThrows',
]
const normalizeProficiencies = (names: readonly string[]) =>
  new Set(names.map(normalizeKey).filter(Boolean))

type Evaluation = ReturnType<ReturnType<typeof makeCalculationReader>>

function benefitChanges(prior: Evaluation, current: Evaluation) {
  const previous = prior.calculation
  const next = current.calculation
  const changes: CatalogBenefitChange[] = []
  for (const [key, { reference, available }] of current.references) {
    const before = prior.references.get(key)?.available ?? false
    if (before !== available)
      changes.push({
        kind: 'catalog-reference-status',
        ownerLabel: reference.name,
        reference,
        before,
        after: available,
      })
  }

  for (const ability of ABILITY_NAMES) {
    const before = previous.abilityScores.total[ability]
    const after = next.abilityScores.total[ability]
    if (before !== after)
      changes.push({
        kind: 'catalog-ability',
        ownerLabel: formatProficiencyLabel(ability),
        ability,
        before,
        after,
      })
  }
  for (const domain of proficiencyDomains) {
    const before = normalizeProficiencies(previous.character.proficiencies[domain])
    const after = normalizeProficiencies(next.character.proficiencies[domain])
    for (const name of new Set([...before, ...after])) {
      if (before.has(name) !== after.has(name))
        changes.push({
          kind: 'catalog-proficiency',
          ownerLabel: formatProficiencyLabel(name),
          domain,
          name,
          before: before.has(name),
          after: after.has(name),
        })
    }
  }
  if (previous.initiativeModifier !== next.initiativeModifier)
    changes.push({
      kind: 'catalog-initiative',
      ownerLabel: 'Initiative',
      before: previous.initiativeModifier,
      after: next.initiativeModifier,
    })
  const beforeMovement = previous.movement.speeds
  const afterMovement = next.movement.speeds
  for (const mode of new Set([...Object.keys(beforeMovement), ...Object.keys(afterMovement)])) {
    const before = beforeMovement[mode] ?? null
    const after = afterMovement[mode] ?? null
    if (before !== after)
      changes.push({
        kind: 'catalog-movement',
        ownerLabel: formatProficiencyLabel(mode),
        mode,
        before,
        after,
      })
  }
  const senseRanges = ({ senses }: CharacterCalculationContext) =>
    new Map(senses.map(({ type, range }) => [normalizeOwnerIdentity(type), range ?? true] as const))
  const beforeSenses = senseRanges(previous)
  const afterSenses = senseRanges(next)
  for (const sense of new Set([...beforeSenses.keys(), ...afterSenses.keys()])) {
    const before = beforeSenses.get(sense) ?? null
    const after = afterSenses.get(sense) ?? null
    if (sense && before !== after)
      changes.push({
        kind: 'catalog-sense',
        ownerLabel: formatProficiencyLabel(sense),
        sense,
        before,
        after,
      })
  }
  return changes
}

/** Compare saved intent against the same rule calculation the app uses for both catalogs. */
export async function captureCatalogCharacterHistory(
  prior: AcceptedCatalog,
  next: AcceptedCatalog,
  characters: readonly Character[],
  checkpoint: () => Promise<void>,
) {
  const affected = new Map<Character, PendingCatalogCharacterHistoryEntry[]>()
  if (prior.contentFingerprint === next.contentFingerprint) return affected
  const metadata: CatalogMetadata = {
    actor: 'catalog',
    at: new Date().toISOString(),
    operationId: crypto.randomUUID(),
    catalogBefore: prior.contentFingerprint,
    catalogAfter: next.contentFingerprint,
  }
  const readOld = makeCalculationReader(prior.data)
  const readNew = makeCalculationReader(next.data)
  for (const character of characters) {
    await checkpoint()
    const previous = readOld(character)
    await checkpoint()
    const current = readNew(character)
    const changes = [
      ...spellChanges(character, previous.calculation, current.calculation),
      ...benefitChanges(previous, current),
    ]
    if (changes.length)
      affected.set(
        character,
        changes.map((change) => ({ ...change, ...metadata, id: crypto.randomUUID() })),
      )
  }
  return affected
}
