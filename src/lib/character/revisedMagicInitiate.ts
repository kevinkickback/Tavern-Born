import { getCoreFeatSpellRule } from '@/lib/5etools/coreFeatSpellRules'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { asArray, asObject } from '@/lib/5etools/parsers/shared'
import { getFixedSpellcastingClass } from '@/lib/featGrants'
import { isRevisedMagicInitiate } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { type FeatOptionTarget, getFeatOptionOwnerKey } from './commands/featCommandIdentity'
import { getFeatSetupOwners } from './featSetupOwners'

export const revisedMagicInitiateListCount = 3

export function getSavedRevisedMagicInitiateOwners(character: Character) {
  return [
    ...new Map(
      getFeatSetupOwners(character, [])
        .filter(({ target }) => isRevisedMagicInitiate(target))
        .map((owner) => [norm(getFeatOptionOwnerKey(owner.target)), owner]),
    ).values(),
  ]
}

export function hasMagicInitiateSpellChange(feat: Feat5e) {
  if (getCoreFeatSpellRule(feat)?.kind !== 'revised-initiate') return false
  return hasAuthoredSameRankSpellChange(feat)
}

export function hasAuthoredSameRankSpellChange(feat: Feat5e) {
  const declarations = asArray(feat.entries)
    .map(asObject)
    .filter(({ type, name }) => type === 'entries' && name === 'Spell Change')
  if (declarations.length !== 1) return false
  const entries = asArray(declarations[0].entries)
  return (
    entries.length === 1 &&
    entries[0] ===
      'Whenever you gain a new level, you can replace one of the spells you chose for this feat with a different spell of the same level from the chosen spell list.'
  )
}

function hasAuthoredRepeat(feat: Feat5e) {
  if (feat.repeatable !== true) return false
  const declaration = asArray(feat.entries)
    .map(asObject)
    .filter(({ type, name }) => type === 'entries' && name === 'Repeatable')
  if (declaration.length !== 1) return false
  const entries = asArray(declaration[0].entries)
  return (
    entries.length === 1 &&
    entries[0] ===
      'You can take this feat more than once, but you must choose a different spell list each time.'
  )
}

/** The fixed Sage list reserves Wizard even when that owner has no saved spell picks. */
export function getRevisedMagicInitiateLists(
  character: Character,
  feat: Feat5e,
  lookups?: EntityLookupSet,
  target?: FeatOptionTarget,
) {
  const rule = getCoreFeatSpellRule(feat)
  if (rule?.kind !== 'revised-initiate' || !lookups || character.originSystem !== '2024') return []
  const wanted = target && norm(getFeatOptionOwnerKey(target))
  const owners = getSavedRevisedMagicInitiateOwners(character)
  const current = owners.find((owner) => norm(getFeatOptionOwnerKey(owner.target)) === wanted)
  const otherOwners = owners.filter((owner) => norm(getFeatOptionOwnerKey(owner.target)) !== wanted)
  const reserved = new Map(
    otherOwners.map(({ target: other, options }) => [
      norm(getFeatOptionOwnerKey(other)),
      norm(
        (other.fixedGrant && getFixedSpellcastingClass(feat, other.grantVariant)) ||
          options?.spellcastingClass,
      ),
    ]),
  )
  if (
    (reserved.size && !hasAuthoredRepeat(feat)) ||
    (!current && reserved.size >= rule.lists.length)
  )
    return []
  const taken = new Set(reserved.values())
  if (current?.target.fixedGrant)
    taken.delete(norm(getFixedSpellcastingClass(feat, current.target.grantVariant)))
  return rule.lists.filter(({ label }) => !taken.has(norm(label))).map(({ label }) => label)
}

/** A new fixed background claim cannot evict an already selected spell list. */
export function assertRevisedMagicInitiateBackgroundClaim(character: Character) {
  if (character.originSystem !== '2024') return
  const owners = getSavedRevisedMagicInitiateOwners(character)
  const fixed = owners.find(
    ({ provider, target }) => provider?.sourceType === 'background' && target.fixedGrant,
  )
  if (!fixed) return
  const otherOwners = owners.filter(
    ({ target }) => getFeatOptionOwnerKey(target) !== getFeatOptionOwnerKey(fixed.target),
  )
  const fixedList = norm(fixed.target.grantVariant)
  if (
    new Set(otherOwners.map(({ target }) => getFeatOptionOwnerKey(target))).size >=
      revisedMagicInitiateListCount ||
    (fixedList &&
      otherOwners.some(({ target, options }) =>
        target.fixedGrant
          ? norm(target.grantVariant) === fixedList
          : norm(options?.spellcastingClass) === `${fixedList} spells`,
      ))
  )
    throw new RangeError(
      'This background grants a Magic Initiate list that conflicts with an existing copy. Change or remove a Magic Initiate choice first.',
    )
}
