import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { type CompanionPresetId, isCompanionPresetId } from '@/lib/schema/companionPresetIds'
import {
  BATTLE_FAMILIAR_FORMS,
  COMPANION_SPELL_PROFILE_ID_MAX_LENGTH,
  COMPANION_SPIRIT_TYPES,
  COMPANION_SUMMON_FORM_MAX_LENGTH,
  type CompanionCreatureReference,
  type CompanionSpellSetup,
  companionCreatureReferenceSchema,
  type ManualCompanionSheet,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { CharacterCustomCompanion, OriginSystem } from '@/types/character'
import { getCompanionPreset, getCompanionPresetIds } from './companionPresets'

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
        ...(spellSetup.battleForm ? [spellSetup.battleForm] : []),
        ...(spellSetup.summonForm ? [spellSetup.summonForm] : []),
      ])
    : base
}

function readCreatureTuple(encoded: string): CompanionCreatureReference | undefined {
  try {
    const tuple: unknown = JSON.parse(encoded)
    if (
      !Array.isArray(tuple) ||
      tuple.length !== 2 ||
      !tuple.every((value) => typeof value === 'string' && value.trim())
    )
      return
    const reference = { name: tuple[0] as string, source: tuple[1] as string }
    // Reconstruct a legal producer input before enforcing its raw length bounds. Default
    // lowercasing expands dotted capital I, so normalized output may legitimately be longer.
    const producer = companionCreatureReferenceSchema.safeParse({
      name: reference.name.replace(/i\u0307/gu, '\u0130'),
      source: reference.source.replace(/i\u0307/gu, '\u0130'),
    })
    return producer.success && companionCreatureKey(producer.data) === encoded
      ? reference
      : undefined
  } catch {
    return
  }
}

/** Recognize only the canonical producer's creature base, never its separate spell target. */
function creatureFromFormKey(key: string): CompanionCreatureReference | undefined {
  let base = key
  if (!key.startsWith('bestiary:')) {
    try {
      const parts: unknown = JSON.parse(key)
      if (
        !Array.isArray(parts) ||
        parts.length < 5 ||
        parts.length > 7 ||
        parts[0] !== 'spell' ||
        typeof parts[1] !== 'string' ||
        !readCreatureTuple(parts[1]) ||
        typeof parts[2] !== 'string' ||
        !parts[2].trim() ||
        parts[2] !== parts[2].trim() ||
        parts[2].length > COMPANION_SPELL_PROFILE_ID_MAX_LENGTH ||
        typeof parts[3] !== 'string' ||
        !['', ...COMPANION_SPIRIT_TYPES, 'undead'].some((spirit) => spirit === parts[3]) ||
        typeof parts[4] !== 'string' ||
        JSON.stringify(parts) !== key
      )
        return
      const tail = parts.slice(5)
      if (
        !tail.every(
          (value) =>
            typeof value === 'string' &&
            value.trim() &&
            value === value.trim() &&
            value.length <= COMPANION_SUMMON_FORM_MAX_LENGTH,
        ) ||
        (tail.length === 2 && !BATTLE_FAMILIAR_FORMS.some((form) => form === tail[0]))
      )
        return
      base = parts[4]
    } catch {
      return
    }
  }
  return base.startsWith('bestiary:')
    ? readCreatureTuple(base.slice('bestiary:'.length))
    : undefined
}

/** Current and dormant source-dependent intent; snapshots already contain their own creature. */
export function getCustomCompanionCreatureReferences(
  companions: readonly CharacterCustomCompanion[] | undefined,
) {
  const references = new Map<string, CompanionCreatureReference>()
  for (const companion of companions ?? []) {
    if (!companion.snapshot && companion.bestiary)
      references.set(companionCreatureKey(companion.bestiary), companion.bestiary)
    for (const key of Object.keys(companion.formEdits ?? {})) {
      const reference = creatureFromFormKey(key)
      if (reference) references.set(companionCreatureKey(reference), reference)
    }
  }
  return [...references.values()]
}

export function getManualCompanionStatBlockOptions(
  creatures: readonly Creature5e[] | undefined,
  rulesBasis: OriginSystem,
  retainedPresets: readonly CompanionPresetId[],
  formEdits: CharacterCustomCompanion['formEdits'],
) {
  const options: {
    value: string
    label: string
    preset?: CompanionPresetId
    bestiary?: CompanionCreatureReference
  }[] = getCompanionBestiaryOptions(creatures).map(({ name, source }) => {
    const bestiary = { name, source }
    return {
      value: manualCompanionFormKey(undefined, bestiary),
      label: `${name} · ${source}`,
      bestiary,
    }
  })
  const savedPresets = new Set(retainedPresets)
  for (const key of Object.keys(formEdits ?? {})) {
    if (!key.startsWith('preset:')) continue
    const id = key.slice('preset:'.length)
    if (isCompanionPresetId(id)) savedPresets.add(id)
  }
  const bundled = new Set([...getCompanionPresetIds(rulesBasis), ...savedPresets])
  for (const id of bundled) {
    const { creature, sourceLabel } = getCompanionPreset(id)
    if (!savedPresets.has(id) && resolveCompanionCreature(creature, creatures)) continue
    options.push({
      value: manualCompanionFormKey(id),
      label: `${creature.name} · ${sourceLabel}`,
      preset: id,
    })
  }
  options.sort((left, right) => left.label.localeCompare(right.label))
  return [{ value: manualCompanionFormKey(), label: 'No preset' }, ...options]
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
