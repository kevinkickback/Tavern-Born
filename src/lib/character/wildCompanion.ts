import { getEarnedDirectClassFeature } from '@/lib/5etools/earnedClassFeatureSource'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { CompanionCreatureReference } from '@/lib/schema/customCompanionSchema'
import type { Character } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import {
  companionCreatureKey,
  getCompanionBestiaryOptions,
  resolveCompanionCreature,
} from './companionBestiary'
import { getCompanionPreset } from './companionPresets'
import { companionSourceRule } from './companionRules'
import { isDeclaredCompanionForm, withoutFamiliarAttacks } from './companionSpellSheets'
import { createOptionalClassFeatureActivity } from './optionalClassFeatureActivity'

const revisedTarget = 'class-feature|wild companion|druid|xphb|2|xphb'
const classicTarget = 'class-feature|wild companion|druid|phb|2|tce'

export function isWildCompanionFeature(target: string) {
  return target === revisedTarget || target === classicTarget
}

export function getWildCompanionReferences(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
) {
  return character.classProgression.flatMap((owner) => {
    if (normalizeOwnerIdentity(owner.name) !== 'druid' || owner.levels < 2) return []
    const ownerSource = normalizeOwnerIdentity(owner.source)
    if (ownerSource !== 'phb' && ownerSource !== 'xphb') return []
    const revised = ownerSource === 'xphb'
    const target = revised ? revisedTarget : classicTarget
    const source = revised ? ('XPHB' as const) : ('TCE' as const)
    const feature = revised
      ? getEarnedDirectClassFeature(character, owner, catalogs, target)?.feature
      : createOptionalClassFeatureActivity(character, catalogs).states.find(
          ({ root, state }) => state === 'active' && root.target === target,
        )?.current
    if (!feature?.entries?.length) return []

    const matches = catalogs?.spells?.filter(
      (spell) => getSpellReferenceKey(spell.name, spell.source) === `find familiar|${ownerSource}`,
    )
    const [spell] = matches?.length === 1 ? matches : []
    const declaration =
      spell && !spell.sourceIdentityConflict && !('_copy' in spell) ? spell : undefined
    const reference = character.wildCompanionForms?.[source]
    const defaultCreature = getCompanionPreset(revised ? '2024:owl' : '2014:owl').creature
    const selectedCreature = resolveCompanionCreature(reference, catalogs?.creatures)
    const base = reference
      ? selectedCreature && declaration && isDeclaredCompanionForm(declaration, selectedCreature)
        ? selectedCreature
        : undefined
      : defaultCreature
    return [
      {
        target,
        source,
        classSource: revised ? 'XPHB' : 'PHB',
        reference,
        defaultCreature,
        declaration,
        creature: base && {
          ...base,
          type: 'fey',
          action: withoutFamiliarAttacks(base.action),
          bonus: withoutFamiliarAttacks(base.bonus),
          reaction: withoutFamiliarAttacks(base.reaction),
          trait: [...(base.trait ?? []), companionSourceRule('Wild Companion', feature.entries)],
        },
      },
    ]
  })
}

export function getWildCompanionFormId(reference: CompanionCreatureReference | undefined) {
  return reference ? companionCreatureKey(reference) : 'bundled-owl'
}

export function getWildCompanionFormOptions(
  row: ReturnType<typeof getWildCompanionReferences>[number],
  catalogs: ClassChoiceFeatureCatalogs | undefined,
) {
  const { declaration } = row
  return declaration
    ? getCompanionBestiaryOptions(catalogs?.creatures).filter((creature) =>
        isDeclaredCompanionForm(declaration, creature),
      )
    : []
}

export function setWildCompanionForm(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  source: 'TCE' | 'XPHB',
  reference: CompanionCreatureReference | undefined,
) {
  const row = getWildCompanionReferences(character, catalogs).find((row) => row.source === source)
  const creature = resolveCompanionCreature(reference, catalogs?.creatures)
  if (
    !row ||
    (reference &&
      (!creature || !row.declaration || !isDeclaredCompanionForm(row.declaration, creature)))
  )
    throw new RangeError('Choose a form allowed by this Wild Companion feature and its source.')

  const next = { ...character.wildCompanionForms }
  if (creature) next[source] = { name: creature.name, source: creature.source }
  else delete next[source]
  return Object.keys(next).length ? next : undefined
}
