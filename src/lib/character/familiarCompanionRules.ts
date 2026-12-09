import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { optionalDeclarationObject as record } from '@/lib/5etools/optionalClassDeclarationStructure'
import { getStrixhavenSpellRule, isStrixhavenInitiate } from '@/lib/5etools/strixhavenSpellRules'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import type {
  CompanionCreatureReference,
  CompanionSpellSetup,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { companionCreatureKey } from './companionBestiary'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatSetupOwners } from './featSetupOwners'
import { creatureReferences, getNecromancerFamiliar } from './necromancerFamiliarSource'

const revisedFindFamiliar = 'find familiar|xphb'
const ruleNames = [
  'Familiar Friend',
  'Elemental Familiar',
  'Otherworldly Familiar',
  'Soothing Familiar',
  'Warlike Familiar',
] as const

function isReference(creature: Creature5e, ref: CompanionCreatureReference) {
  return companionCreatureKey(creature) === companionCreatureKey(ref)
}

export function getFamiliarBenefits(character: Character, lookups: EntityLookupSet) {
  const feats = Object.values(lookups.featsByKey ?? {}).filter(
    ({ name, source }) =>
      (source === 'AU' && ruleNames.some((rule) => rule === name)) ||
      (source === 'SCC' && ['Strixhaven Initiate', 'Strixhaven Mascot'].includes(name)),
  )
  const owners = getFeatSetupOwners(character, feats).filter(
    (owner) =>
      owner.data &&
      !owner.data.sourceIdentityConflict &&
      !('_copy' in owner.data) &&
      hasCurrentFeatCastingOwner(character, owner, lookups),
  )
  const arcana = owners.flatMap(({ data }) => {
    const name = ruleNames.find((rule) => data?.name === rule && data.source === 'AU')
    return name && data ? [{ name, entries: data.entries ?? [] }] : []
  })
  const uniqueRules = arcana.filter(
    ({ name }, index) => arcana.findIndex((rule) => rule.name === name) === index,
  )
  const colleges = new Set(
    owners.flatMap(({ data, target, options }) => {
      const variant = target.grantVariant ?? options?.featVariant
      return data &&
        isStrixhavenInitiate(data.name, data.source) &&
        variant &&
        getStrixhavenSpellRule(data, variant)
        ? [variant.trim().toLowerCase()]
        : []
    }),
  )
  const mascots = owners.flatMap(({ data, focusKey }) => {
    if (data?.name !== 'Strixhaven Mascot' || data.source !== 'SCC') return []
    const entries = data.entries ?? []
    const rules = entries.flatMap((entry) => {
      const list = record(entry)
      return Array.isArray(list.items)
        ? list.items.filter((item): item is string => typeof item === 'string')
        : []
    })
    const declaration = rules.find((rule) =>
      rule.includes('{@spell find familiar} spell as a ritual'),
    )
    if (!declaration) return []
    const options = [...declaration.matchAll(/(\{@creature [^{}]+\}) \(([^()]+)\)/giu)]
    const forms =
      colleges.size === 1
        ? options.flatMap(([, tag, college]) =>
            colleges.has(college.toLowerCase()) ? creatureReferences(tag) : [],
          )
        : []
    return [{ profileId: `familiar-ritual:${focusKey}`, forms, rule: { name: data.name, entries } }]
  })
  return {
    arcana: uniqueRules,
    necromancer: getNecromancerFamiliar(character, lookups.classChoiceFeatureCatalogs),
    mascots,
  }
}

export function withFamiliarAttackRule(entry: unknown, empowered = false): unknown {
  if (typeof entry === 'string')
    return entry.replace(
      "A familiar can't attack, but it can take other actions as normal.",
      empowered
        ? 'The empowered familiar can attack and take its other actions.'
        : 'The familiar can take its normal actions and can attack when its granting feature permits it.',
    )
  if (Array.isArray(entry)) return entry.map((value) => withFamiliarAttackRule(value, empowered))
  if (entry && typeof entry === 'object')
    return Object.fromEntries(
      Object.entries(entry).map(([key, value]) => [key, withFamiliarAttackRule(value, empowered)]),
    )
  return entry
}

export function matchesFamiliarForm(
  creature: Creature5e,
  forms: readonly CompanionCreatureReference[],
) {
  return forms.some((reference) => isReference(creature, reference))
}

const elemental = ['acid', 'cold', 'fire', 'lightning', 'thunder'] as const
const otherworldly = ['necrotic', 'poison', 'psychic', 'radiant', 'thunder'] as const

export function getFamiliarCastingChoices(
  benefits: ReturnType<typeof getFamiliarBenefits>,
  spell: CompanionCreatureReference,
) {
  const revised = getSpellReferenceKey(spell.name, spell.source) === revisedFindFamiliar
  const has = (name: (typeof ruleNames)[number]) =>
    benefits.arcana.some((feat) => feat.name === name)
  return {
    undead: revised && !!benefits.necromancer,
    elemental: revised && has('Elemental Familiar') ? elemental : undefined,
    otherworldly: revised && has('Otherworldly Familiar') ? otherworldly : undefined,
  }
}

export function getFamiliarResistanceValues(
  setup: CompanionSpellSetup,
  benefits: ReturnType<typeof getFamiliarBenefits>,
) {
  const { elemental: availableElemental, otherworldly: availableOtherworldly } =
    getFamiliarCastingChoices(benefits, setup.spell)
  return [
    availableElemental?.find((damage) => damage === setup.familiarOptions?.elemental),
    availableOtherworldly?.find((damage) => damage === setup.familiarOptions?.otherworldly),
  ].filter(
    (damage): damage is (typeof elemental)[number] | (typeof otherworldly)[number] =>
      damage !== undefined,
  )
}

export function applyFamiliarBenefits(
  creature: Creature5e,
  setup: CompanionSpellSetup,
  character: Character,
  benefits: ReturnType<typeof getFamiliarBenefits>,
  spellSaveDC: number | null | undefined,
) {
  const revised = getSpellReferenceKey(setup.spell.name, setup.spell.source) === revisedFindFamiliar
  const choices = getFamiliarCastingChoices(benefits, setup.spell)
  const resistance = getFamiliarResistanceValues(setup, benefits)
  const fortified = revised && benefits.arcana.some(({ name }) => name === 'Familiar Friend')
  const arcana = benefits.arcana.flatMap(({ name, entries }) =>
    entries.map(record).flatMap((entry) => {
      if (typeof entry.name !== 'string' || !Array.isArray(entry.entries)) return []
      const keep =
        (name === 'Familiar Friend' &&
          revised &&
          ['Fortified Familiar', 'Helpful Friend'].includes(entry.name)) ||
        (name === 'Elemental Familiar' &&
          choices.elemental &&
          setup.familiarOptions?.elemental &&
          ['Elemental Resistance', 'Energy Pulse'].includes(entry.name)) ||
        (name === 'Otherworldly Familiar' &&
          choices.otherworldly &&
          setup.familiarOptions?.otherworldly &&
          ['Energy Resistance', 'Phase Walk'].includes(entry.name)) ||
        (name === 'Soothing Familiar' && entry.name === 'Healing Beacon') ||
        (name === 'Warlike Familiar' && entry.name === 'Intercept Attack')
      if (!keep) return []
      const rules =
        entry.name === 'Energy Pulse' && spellSaveDC != null
          ? entry.entries.map((value) =>
              typeof value === 'string'
                ? value.replace(
                    /DC 8 plus your spellcasting ability modifier for the \{@spell Find Familiar\|XPHB\} spell and your \{@variantrule Proficiency\|XPHB\|Proficiency Bonus\}/u,
                    `{@dc ${spellSaveDC}}`,
                  )
                : value,
            )
          : entry.entries
      const damage =
        entry.name === 'Elemental Resistance'
          ? setup.familiarOptions?.elemental
          : entry.name === 'Energy Resistance'
            ? setup.familiarOptions?.otherworldly
            : undefined
      return [
        {
          name: entry.name,
          entries: damage ? [...rules, `Selected damage type: ${damage}.`] : rules,
        },
      ]
    }),
  )
  return {
    ...creature,
    ...(fortified &&
      creature.hp?.average !== undefined && {
        hp: {
          ...creature.hp,
          average: creature.hp.average + 2 * getTotalCharacterLevel(character),
        },
      }),
    ...(resistance.length > 0 && {
      resist: [
        ...(creature.resist ?? []),
        ...new Set(resistance.filter((damage) => !creature.resist?.includes(damage))),
      ],
    }),
    trait: [...(creature.trait ?? []), ...arcana],
  }
}
