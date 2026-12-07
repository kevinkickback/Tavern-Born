import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import {
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import { getArcaneWarriorReplacementOptions } from '@/lib/character/arcanaFeatCasting'
import type { Character, HitPointGain } from '@/types/character'
import type { ArcaneWarriorCantripReplacement } from '@/types/feat'
import { getFeatOptionOwnerKey } from './featCommandIdentity'
import { storeFeatOptionSelections } from './featOptionState'

export interface ArcaneWarriorReplacementRequest {
  ownerKey: string
  from: string
  to: string
}

export function verifyArcaneWarriorReplacement(
  character: Character,
  lookups: EntityLookupSet,
  requested: ArcaneWarriorReplacementRequest,
  gain: Pick<HitPointGain, 'className' | 'classSource' | 'classLevel'>,
) {
  if (
    !isSourceQualifiedSpellReference(requested.from) ||
    !isSourceQualifiedSpellReference(requested.to)
  )
    throw new RangeError('Choose exact spell printings for the Arcane Warrior replacement.')
  const owner = getArcaneWarriorReplacementOptions(character, lookups).find(
    ({ target }) => getFeatOptionOwnerKey(target) === requested.ownerKey,
  )
  const from = owner?.cantrips.find(
    (reference) => getSpellReferenceKey(reference) === getSpellReferenceKey(requested.from),
  )
  const to = owner?.incoming.find(
    (reference) => getSpellReferenceKey(reference) === getSpellReferenceKey(requested.to),
  )
  if (!owner || !from || !to)
    throw new RangeError('Choose a current Arcane Warrior cantrip and a different Wizard cantrip.')
  const { className, classSource, classLevel } = gain
  const change: ArcaneWarriorCantripReplacement = {
    className,
    classSource,
    classLevel,
    from,
    to,
  }
  if (
    owner.options.arcaneWarriorReplacements?.some(
      (row) =>
        row.className === className &&
        row.classSource === classSource &&
        row.classLevel === classLevel,
    )
  )
    throw new RangeError('Arcane Warrior already replaced a cantrip at this level.')
  return {
    target: owner.target,
    options: {
      ...owner.options,
      arcaneWarriorReplacements: [...(owner.options.arcaneWarriorReplacements ?? []), change],
    },
  }
}

export function storeArcaneWarriorReplacement(
  character: Character,
  replacement: ReturnType<typeof verifyArcaneWarriorReplacement>,
) {
  return storeFeatOptionSelections(
    character,
    character.provenance,
    replacement.target,
    replacement.options,
  )
}
