import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import { asArray, asObject } from './parsers/shared'

export function isRevisedWeaponMaster(feat: { name: string; source?: string }) {
  return norm(feat.name) === 'weapon master' && norm(feat.source) === 'xphb'
}

export function getRevisedWeaponMasterRule(feat: Feat5e) {
  if (!isRevisedWeaponMaster(feat) || feat.sourceIdentityConflict || feat.category !== 'G') return
  const abilities = asArray(feat.ability).map(asObject)
  const increase = asObject(abilities[0]?.choose)
  const prereqs = asArray(feat.prerequisite).map(asObject)
  const from = asArray(increase.from)
  if (
    abilities.length !== 1 ||
    Object.keys(abilities[0]).length !== 1 ||
    Object.keys(increase).some((key) => key !== 'from' && key !== 'amount') ||
    (increase.amount ?? 1) !== 1 ||
    from.length !== 2 ||
    !from.includes('str') ||
    !from.includes('dex') ||
    prereqs.length !== 1 ||
    Object.keys(prereqs[0]).length !== 1 ||
    prereqs[0].level !== 4
  )
    return
  const entries = asArray(feat.entries)
    .map(asObject)
    .filter(({ type, name }) => type === 'entries' && name === 'Mastery Property')
  const declaration = asArray(entries[0]?.entries)
  if (
    entries.length !== 1 ||
    declaration.length !== 1 ||
    declaration[0] !==
      'Your training with weapons allows you to use the mastery property of one kind of Simple or Martial weapon of your choice, provided you have proficiency with it. Whenever you finish a {@variantrule Long Rest|XPHB}, you can change the kind of weapon to another eligible kind.'
  )
    return
  return { from: ['str', 'dex'], level: 4 }
}
