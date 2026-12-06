import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { classLevelGainKey } from '@/lib/character/classLevelGainHistory'
import { getMagicInitiateReplacementChoices } from '@/lib/character/coreFeatCasting'
import { getEldritchAdeptReplacementChoices } from '@/lib/character/eldritchAdept'
import type { FeatOptionClassGain } from '@/lib/character/featOptionProgression'
import { getFightingInitiateReplacementChoices } from '@/lib/character/fightingInitiate'
import { isPlainSpellReference } from '@/lib/character/managedClassSpellIdentity'
import { getMetamagicAdeptReplacementChoices } from '@/lib/character/metamagicAdept'
import {
  areOptionalFeatureRitualCopiesSelectable,
  getOptionalFeatureFollowUp,
  resolveOptionalFeatureFollowUp,
} from '@/lib/character/optionalFeatureChoices'
import type { Character } from '@/types/character'
import type { OptionalFeatureFollowUpSelection } from '@/types/feat'
import { applyCharacterCommandResult } from './featCommandSupport'
import { storeFeatOptionSelections } from './featOptionState'

export interface FeatLevelUpReplacementRequest {
  ownerKey: string
  from: string
  to: string
  followUp?: OptionalFeatureFollowUpSelection
}

export function getFeatLevelUpReplacementChoices(
  character: Character,
  lookups: EntityLookupSet,
  gain?: FeatOptionClassGain,
) {
  const optionalFeatureChoices = [
    {
      name: 'Metamagic Adept',
      placeholder: 'Choose a Metamagic option',
      owners: getMetamagicAdeptReplacementChoices(
        character,
        lookups.classChoiceFeatureCatalogs,
        gain,
      ),
    },
    {
      name: 'Fighting Initiate',
      placeholder: 'Choose a Fighting Style',
      distinctOptions: true,
      owners: getFightingInitiateReplacementChoices(
        character,
        lookups.classChoiceFeatureCatalogs,
        gain,
      ),
    },
    {
      name: 'Eldritch Adept',
      placeholder: 'Choose an Eldritch Invocation',
      owners: getEldritchAdeptReplacementChoices(
        character,
        lookups.classChoiceFeatureCatalogs,
        gain,
      ),
    },
  ]
  return [
    ...getMagicInitiateReplacementChoices(character, lookups).map(
      ({ list, optionsByLevel, ...owner }) => ({
        ...owner,
        label: `Magic Initiate (${list})`,
        noun: 'spell' as const,
        distinctOptions: false,
        groups: optionsByLevel.map(({ spellLevel, ...group }) => ({
          ...group,
          spellLevel,
          followUps: undefined,
          placeholder: spellLevel === 0 ? 'Choose a cantrip' : 'Choose a level 1 spell',
        })),
      }),
    ),
    ...optionalFeatureChoices.flatMap(({ name, placeholder, owners, distinctOptions }) =>
      owners.map(({ label, outgoing, incoming, eligibilityCharacter, ...owner }) => ({
        ...owner,
        label: `${name} (${label})`,
        noun: 'option' as const,
        distinctOptions,
        groups: [
          {
            outgoing,
            incoming,
            spellLevel: undefined,
            placeholder,
            followUps: new Map(
              incoming.flatMap((reference) => {
                const followUp = getOptionalFeatureFollowUp(
                  eligibilityCharacter,
                  reference,
                  lookups.classChoiceFeatureCatalogs,
                )
                return followUp ? [[getSpellReferenceKey(reference), followUp] as const] : []
              }),
            ),
          },
        ],
      })),
    ),
  ]
}

export function isFeatLevelUpReplacementComplete(
  request: FeatLevelUpReplacementRequest,
  choices: ReturnType<typeof getFeatLevelUpReplacementChoices>,
) {
  const group = choices
    .find(({ focusKey }) => focusKey === request.ownerKey)
    ?.groups.find(
      ({ outgoing, incoming }) => outgoing.includes(request.from) && incoming.includes(request.to),
    )
  if (!group) return false
  const followUp = group.followUps?.get(getSpellReferenceKey(request.to))
  return followUp
    ? resolveOptionalFeatureFollowUp(followUp, request.followUp)?.complete === true &&
        areOptionalFeatureRitualCopiesSelectable(followUp, request.followUp)
    : request.followUp === undefined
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
  const assigned = new Set<string>()
  return requested.map(({ ownerKey, from, to, followUp }) => {
    const owner = choices.find(({ focusKey }) => focusKey === ownerKey)
    const match = (refs: readonly string[], reference: string) =>
      isPlainSpellReference(reference) &&
      refs.find((ref) => getSpellReferenceKey(ref) === getSpellReferenceKey(reference))
    const approved = owner?.groups.flatMap(({ outgoing, incoming, spellLevel, followUps }) => {
      const current = match(outgoing, from)
      const replacement = match(incoming, to)
      return current && replacement ? [{ current, replacement, spellLevel, followUps }] : []
    })[0]
    if (!owner || !approved)
      throw new RangeError(
        owner?.noun === 'spell'
          ? 'Choose a different Magic Initiate spell of the same level from the original spell list.'
          : 'Choose a current feat option that can be replaced at this class gain.',
      )
    const { current, replacement, spellLevel, followUps } = approved
    if (owner.distinctOptions) {
      const key = getSpellNameKey(replacement)
      if (assigned.has(key))
        throw new RangeError('Choose a different Fighting Style for each feat copy.')
      assigned.add(key)
    }
    const requiredSetup = followUps?.get(getSpellReferenceKey(replacement))
    if (
      requiredSetup
        ? !resolveOptionalFeatureFollowUp(requiredSetup, followUp)?.complete ||
          !areOptionalFeatureRitualCopiesSelectable(requiredSetup, followUp)
        : followUp !== undefined
    )
      throw new RangeError('Complete the follow-up for the selected optional feature.')
    const key =
      spellLevel === undefined ? 'optionalFeatureReplacements' : 'magicInitiateReplacements'
    const previous = owner.options[key] ?? []
    if (previous.some((row) => classLevelGainKey(row) === classLevelGainKey(gain)))
      throw new RangeError('This feat copy already made a replacement at that level.')
    const event = { ...gain, from: current, to: replacement, ...(followUp && { followUp }) }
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
