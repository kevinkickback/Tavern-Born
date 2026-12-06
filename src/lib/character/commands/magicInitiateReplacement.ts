import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { classLevelGainKey } from '@/lib/character/classLevelGainHistory'
import { getMagicInitiateReplacementChoices } from '@/lib/character/coreFeatCasting'
import { isPlainSpellReference } from '@/lib/character/managedClassSpellIdentity'
import type { Character, HitPointGain } from '@/types/character'
import { applyCharacterCommandResult } from './featCommandSupport'
import { storeFeatOptionSelections } from './featOptionState'

export interface MagicInitiateReplacementRequest {
  ownerKey: string
  from: string
  to: string
}

export function verifyMagicInitiateReplacements(
  character: Character,
  lookups: EntityLookupSet,
  requested: readonly MagicInitiateReplacementRequest[],
  {
    className,
    classSource,
    classLevel,
  }: Pick<HitPointGain, 'className' | 'classSource' | 'classLevel'>,
) {
  const gain = { className, classSource, classLevel }
  if (new Set(requested.map(({ ownerKey }) => ownerKey)).size !== requested.length)
    throw new RangeError('Replace at most one spell for each Magic Initiate copy per level.')
  if (!requested.length) return []
  const choices = getMagicInitiateReplacementChoices(character, lookups)
  return requested.map(({ ownerKey, from, to }) => {
    const owner = choices.find(({ focusKey }) => focusKey === ownerKey)
    const match = (refs: readonly string[], reference: string) =>
      isPlainSpellReference(reference) &&
      refs.find((ref) => getSpellReferenceKey(ref) === getSpellReferenceKey(reference))
    const rank = owner?.optionsByLevel.find(
      ({ outgoing, incoming }) => match(outgoing, from) && match(incoming, to),
    )
    if (!owner || !rank)
      throw new RangeError(
        'Choose a different Magic Initiate spell of the same level from the original spell list.',
      )
    const previous = owner.options.magicInitiateReplacements ?? []
    if (previous.some((row) => classLevelGainKey(row) === classLevelGainKey(gain)))
      throw new RangeError('This Magic Initiate copy already replaced a spell at that level.')
    const spellFrom = match(rank.outgoing, from)
    const spellTo = match(rank.incoming, to)
    if (!spellFrom || !spellTo) throw new RangeError('Choose current spell printings.')
    return {
      target: owner.target,
      options: {
        ...owner.options,
        magicInitiateReplacements: [
          ...previous,
          { ...gain, spellLevel: rank.spellLevel, from: spellFrom, to: spellTo },
        ],
      },
    }
  })
}

export function storeMagicInitiateReplacements(
  character: Character,
  verified: ReturnType<typeof verifyMagicInitiateReplacements>,
) {
  let result = character
  for (const { target, options } of verified)
    result = applyCharacterCommandResult(
      result,
      storeFeatOptionSelections(result, result.provenance, target, options),
    )
  return result
}
