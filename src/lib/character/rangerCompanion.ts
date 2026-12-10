import { optionalDeclarationObject as record } from '@/lib/5etools/optionalClassDeclarationStructure'
import { getCurrentRangerFeatures } from '@/lib/5etools/rangerFeatureSource'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Creature5e } from '@/types/5etools'
import type { Character, CharacterCompanionDetails } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'

/** A Drakewarden has a declared companion stat block. Its essence is chosen each time it is summoned. */
export function getRangerCompanion(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
) {
  const current = getCurrentRangerFeatures(character, catalogs)
  const specialization = current?.specialization
  if (!current || specialization?.subclass.shortName !== 'Drakewarden') return undefined
  const feature = specialization.earned('Drake Companion')
  if (!feature) return undefined
  const references = feature.entries.flatMap((entry) =>
    typeof entry === 'string'
      ? [
          ...entry.matchAll(
            /See its game statistics in the accompanying \{@creature ([^{}|]+)\|([^{}|]+)\} stat block/g,
          ),
        ]
      : [],
  )
  if (references.length !== 1) return undefined
  const [, name, source] = references[0]
  if (norm(source) !== norm(feature.source)) return undefined
  const creatures = catalogs?.creatures?.filter(
    (creature) => norm(creature.name) === norm(name) && norm(creature.source) === norm(source),
  )
  const base = creatures?.length === 1 ? creatures[0] : undefined
  const grant = {
    target: feature.target,
    name,
    source,
    featureName: feature.name,
    className: current.owner.name,
    classSource: current.owner.source,
    subclassName: specialization.subclass.name,
    subclassSource: specialization.subclass.source,
    kind: 'feature' as const,
  }
  if (!base || base.sourceIdentityConflict || '_copy' in base)
    return { ...grant, creature: undefined }
  const bond = specialization.earned('Bond of Fang and Scale')
  const perfected = specialization.earned('Perfected Bond')
  const items = (entries: readonly unknown[] | undefined) =>
    (entries ?? [])
      .map(record)
      .flatMap((entry) =>
        entry.type === 'list' && Array.isArray(entry.items) ? entry.items.map(record) : [],
      )
  const medium = items(bond?.entries).some(
    (item) =>
      item.name === 'Drake Mount' &&
      Array.isArray(item.entries) &&
      item.entries.some(
        (entry) => typeof entry === 'string' && entry.startsWith('The drake grows to Medium size.'),
      ),
  )
  const large =
    medium &&
    items(perfected?.entries).some(
      (item) =>
        item.name === 'Large Drake' &&
        Array.isArray(item.entries) &&
        item.entries.some(
          (entry) =>
            typeof entry === 'string' && entry.startsWith('The drake grows to Large size.'),
        ),
    )
  const fly =
    typeof base.speed?.walk === 'number' &&
    bond?.entries.some(
      (entry) =>
        typeof entry === 'string' &&
        entry.endsWith(
          'When you summon your drake, it grows wings on its back and gains a flying speed equal to its walking speed.',
        ),
    )
  const hasBondBite = items(bond?.entries).some((item) => item.name === 'Magic Fang')
  const hasPerfectedBite = items(perfected?.entries).some((item) => item.name === 'Empowered Bite')
  const biteDice = hasBondBite ? (hasPerfectedBite ? 2 : 1) : 0
  const mountRule = items((large ? perfected : bond)?.entries).find(
    (item) => item.name === (large ? 'Large Drake' : 'Drake Mount'),
  )
  const resistance = items(bond?.entries).find((item) => item.name === 'Resistance')
  const reflexiveResistance = items(perfected?.entries).find(
    (item) => item.name === 'Reflexive Resistance',
  )
  const drakeRules: DrakeSheetRules = {
    biteDice,
    riding: Array.isArray(mountRule?.entries) ? mountRule.entries : undefined,
    ownerRules: [resistance, reflexiveResistance].flatMap((rule) =>
      typeof rule?.name === 'string' && Array.isArray(rule.entries)
        ? [{ name: rule.name, entries: rule.entries }]
        : [],
    ),
  }
  return {
    ...grant,
    flyMatchesWalk: !!fly,
    drakeRules,
    creature: {
      ...base,
      ...(medium && { size: [large ? 'L' : 'M'] }),
      ...(fly && { speed: { ...base.speed, fly: base.speed?.walk } }),
    },
  }
}

interface DrakeSheetRules {
  biteDice: number
  riding?: unknown[]
  ownerRules: { name: string; entries: unknown[] }[]
}

/** Apply the form's authored defaults before applying player overrides. */
export function applyDrakeSheetRules(
  creature: Creature5e,
  rules: DrakeSheetRules,
  essence: CharacterCompanionDetails['drakeEssence'],
): Creature5e {
  const type = essence ?? 'of the chosen essence'
  return {
    ...creature,
    immune: essence ? [essence] : creature.immune,
    action: creature.action?.map((rule) =>
      rule.name === 'Bite' && rules.biteDice
        ? {
            ...rule,
            entries: (rule.entries ?? []).map((entry) =>
              typeof entry === 'string' && /piercing damage\.$/iu.test(entry)
                ? entry.replace(/\.$/u, ` plus {@damage ${rules.biteDice}d6} ${type} damage.`)
                : entry,
            ),
          }
        : rule,
    ),
    reaction: creature.reaction?.map((rule) =>
      rule.name === 'Infused Strikes' && essence
        ? {
            ...rule,
            entries: rule.entries?.map((entry) =>
              typeof entry === 'string'
                ? entry.replace(
                    /damage of the type determined by its Draconic Essence/iu,
                    `${essence} damage`,
                  )
                : entry,
            ),
          }
        : rule,
    ),
    trait: [
      ...(creature.trait ?? []),
      ...(rules.riding ? [{ name: 'Riding the Drake', entries: rules.riding }] : []),
      ...rules.ownerRules.map(({ name, entries }) => ({
        name: `Ranger Feature – ${name}`,
        entries,
      })),
    ],
  }
}
