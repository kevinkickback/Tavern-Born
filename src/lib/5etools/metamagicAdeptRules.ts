import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import { getFixedFeatOptionalFeatureProgression } from './featOptionalFeatureProgression'
import { asArray, asObject } from './parsers/shared'

export function isMetamagicAdept(feat: { name: string; source?: string }) {
  return (
    normalizeOwnerIdentity(feat.name) === 'metamagic adept' &&
    normalizeOwnerIdentity(feat.source) === 'tce'
  )
}

export function getMetamagicAdeptRule(feat: Feat5e) {
  if (!isMetamagicAdept(feat)) return
  const progression = getFixedFeatOptionalFeatureProgression(feat, 'Metamagic', 'MM', 2)
  if (!progression) return
  const prerequisites = asArray(feat.prerequisite).map(asObject)
  if (
    prerequisites.length !== 1 ||
    Object.keys(prerequisites[0]).length !== 1 ||
    prerequisites[0].spellcasting2020 !== true
  )
    return
  const lists = asArray(feat.entries)
    .map(asObject)
    .filter(({ type }) => type === 'list')
  const [choices, resource] = asArray(lists[0]?.items)
  const points =
    typeof resource === 'string' &&
    /^You gain (\d+) sorcery points to spend on Metamagic/.exec(resource)?.[1]
  if (
    lists.length !== 1 ||
    asArray(lists[0]?.items).length !== 2 ||
    typeof choices !== 'string' ||
    !choices.includes('{@filter Metamagic|optionalfeatures|Feature Type=MM}') ||
    typeof resource !== 'string' ||
    !points ||
    !resource.includes('can be used only on Metamagic') ||
    !resource.includes('regain all spent sorcery points when you finish a long rest')
  )
    return
  return {
    ...progression,
    exchangeAtAsi: choices.includes(
      'Whenever you reach a level that grants the Ability Score Improvement feature, you can replace one of these Metamagic options with another one from the sorcerer class.',
    ),
    points: Number(points),
    resource,
  }
}
