import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type {
  CompanionCreatureReference,
  CompanionSpellSetup,
  ManualCompanionSheet,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { CharacterCustomCompanion } from '@/types/character'

export function companionCreatureKey({ name, source }: CompanionCreatureReference) {
  return JSON.stringify([normalizeOwnerIdentity(name), normalizeOwnerIdentity(source)])
}

const indexes = new WeakMap<readonly Creature5e[], ReadonlyMap<string, Creature5e | undefined>>()

function indexBestiary(creatures: readonly Creature5e[]) {
  const cached = indexes.get(creatures)
  if (cached) return cached
  const index = new Map<string, Creature5e | undefined>()
  for (const creature of creatures) {
    const key = companionCreatureKey(creature)
    index.set(
      key,
      index.has(key) || creature.sourceIdentityConflict || '_copy' in creature
        ? undefined
        : creature,
    )
  }
  indexes.set(creatures, index)
  return index
}

export function resolveCompanionCreature(
  reference: CompanionCreatureReference | undefined,
  creatures: readonly Creature5e[] | undefined,
) {
  return reference && creatures && indexBestiary(creatures).get(companionCreatureKey(reference))
}

export function getCompanionBestiaryOptions(creatures: readonly Creature5e[] | undefined) {
  return creatures
    ? [...indexBestiary(creatures).values()]
        .filter((creature): creature is Creature5e => !!creature)
        .sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source))
    : []
}

export function manualCompanionFormKey(
  preset?: string,
  bestiary?: CompanionCreatureReference,
  spellSetup?: CompanionSpellSetup,
  snapshotCharacterId?: string,
) {
  const base = snapshotCharacterId
    ? `character:${snapshotCharacterId}`
    : bestiary
      ? `bestiary:${companionCreatureKey(bestiary)}`
      : preset
        ? `preset:${preset}`
        : 'manual'
  return spellSetup
    ? JSON.stringify([
        'spell',
        companionCreatureKey(spellSetup.spell),
        spellSetup.profileId,
        spellSetup.spirit ?? '',
        base,
      ])
    : base
}

export function getManualCompanionSheet(companion: CharacterCustomCompanion): ManualCompanionSheet {
  return {
    size: companion.size,
    creatureType: companion.creatureType,
    armorClass: companion.armorClass,
    maxHp: companion.maxHp,
    walkingSpeed: companion.walkingSpeed,
    statistics: companion.statistics,
    actions: companion.actions,
    traits: companion.traits,
    presetRuleEdits: companion.presetRuleEdits,
    rules: companion.rules,
  }
}
