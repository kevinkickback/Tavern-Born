import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { classLevelGainKey } from '@/lib/character/classLevelGainHistory'
import { getMagicInitiateReplacementChoices } from '@/lib/character/coreFeatCasting'
import type { FeatOptionClassGain } from '@/lib/character/featOptionProgression'
import { isPlainSpellReference } from '@/lib/character/managedClassSpellIdentity'
import { getMetamagicAdeptReplacementChoices } from '@/lib/character/metamagicAdept'
import type { Character } from '@/types/character'
import { applyCharacterCommandResult } from './featCommandSupport'
import { storeFeatOptionSelections } from './featOptionState'

export interface FeatLevelUpReplacementRequest {
  ownerKey: string
  from: string
  to: string
}

export function getFeatLevelUpReplacementChoices(
  character: Character,
  lookups: EntityLookupSet,
  gain?: FeatOptionClassGain,
) {
  return [
    ...getMagicInitiateReplacementChoices(character, lookups).map(
      ({ list, optionsByLevel, ...owner }) => ({
        ...owner,
        label: `Magic Initiate (${list})`,
        noun: 'spell' as const,
        groups: optionsByLevel.map(({ spellLevel, ...group }) => ({
          ...group,
          spellLevel,
          placeholder: spellLevel === 0 ? 'Choose a cantrip' : 'Choose a level 1 spell',
        })),
      }),
    ),
    ...getMetamagicAdeptReplacementChoices(character, lookups.classChoiceFeatureCatalogs, gain).map(
      ({ label, outgoing, incoming, ...owner }) => ({
        ...owner,
        label: `Metamagic Adept (${label})`,
        noun: 'option' as const,
        groups: [
          { outgoing, incoming, spellLevel: undefined, placeholder: 'Choose a Metamagic option' },
        ],
      }),
    ),
  ]
}

export function verifyFeatLevelUpReplacements(
  character: Character,
  lookups: EntityLookupSet,
  requested: readonly FeatLevelUpReplacementRequest[],
  { className, classSource, classLevel }: FeatOptionClassGain,
) {
  const gain = { className, classSource, classLevel }
  if (new Set(requested.map(({ ownerKey }) => ownerKey)).size !== requested.length)
    throw new RangeError('Replace at most one spell or option for each feat copy per level.')
  if (!requested.length) return []
  const choices = getFeatLevelUpReplacementChoices(character, lookups, gain)
  return requested.map(({ ownerKey, from, to }) => {
    const owner = choices.find(({ focusKey }) => focusKey === ownerKey)
    const match = (refs: readonly string[], reference: string) =>
      isPlainSpellReference(reference) &&
      refs.find((ref) => getSpellReferenceKey(ref) === getSpellReferenceKey(reference))
    const approved = owner?.groups.flatMap(({ outgoing, incoming, spellLevel }) => {
      const current = match(outgoing, from)
      const replacement = match(incoming, to)
      return current && replacement ? [{ current, replacement, spellLevel }] : []
    })[0]
    if (!owner || !approved)
      throw new RangeError(
        owner?.noun === 'spell'
          ? 'Choose a different Magic Initiate spell of the same level from the original spell list.'
          : 'Choose a current feat option that can be replaced at this class gain.',
      )
    const { current, replacement, spellLevel } = approved
    const key =
      spellLevel === undefined ? 'optionalFeatureReplacements' : 'magicInitiateReplacements'
    const previous = owner.options[key] ?? []
    if (previous.some((row) => classLevelGainKey(row) === classLevelGainKey(gain)))
      throw new RangeError('This feat copy already made a replacement at that level.')
    const event = { ...gain, from: current, to: replacement }
    return {
      target: owner.target,
      options: {
        ...owner.options,
        [key]: [...previous, ...(spellLevel === undefined ? [event] : [{ ...event, spellLevel }])],
      },
    }
  })
}

export function storeFeatLevelUpReplacements(
  character: Character,
  verified: ReturnType<typeof verifyFeatLevelUpReplacements>,
) {
  let result = character
  for (const { target, options } of verified)
    result = applyCharacterCommandResult(
      result,
      storeFeatOptionSelections(result, result.provenance, target, options),
    )
  return result
}
