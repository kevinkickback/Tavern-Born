import {
  getAstralDrifterSpellRule,
  isClassicMagicInitiate,
} from '@/lib/5etools/astralDrifterSpellRules'
import {
  getClassicFixedBackgroundFeat,
  getStrixhavenStudentCollege,
  hasAuthoredBackgroundVariantGrant,
  isAstralDrifterBackground,
  isBackgroundVariantSetupOwner,
  isClassicBackgroundSetupOwner,
  isSupportedClassicFixedBackgroundFeat,
} from '@/lib/5etools/classicBackgroundFeatRules'
import { getClassicBackgroundSetupRule } from '@/lib/5etools/classicBackgroundSetupRules'
import { type EntityLookupSet, resolveBackgroundReference } from '@/lib/5etools/entityResolvers'
import { getStrixhavenSpellRule, isStrixhavenInitiate } from '@/lib/5etools/strixhavenSpellRules'
import { addGrant } from '@/lib/provenance/ledger'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { SourceTag } from '@/lib/provenance/types'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { isSameGrantSource } from './commands/featCommandIdentity'
import { getCurrentOriginFeatGrants } from './featPrerequisiteEvidence'

const classicToughRule =
  'Your hit point maximum increases by an amount equal to twice your level when you gain this feat. Whenever you gain a level thereafter, your hit point maximum increases by an additional 2 hit points.'

export function isClassicBackgroundFeatGrant(character: Character, name: string, tag: SourceTag) {
  return (
    tag.sourceType === 'background' &&
    tag.grantType === 'fixed' &&
    (character.originSystem === '2014' ||
      (!tag.grantVariant &&
        isBackgroundVariantSetupOwner(name, tag.grantSource, tag.sourceName, tag.sourceRef)))
  )
}

export function resolveCurrentClassicBackgroundFeat(
  character: Character,
  name: string,
  tag: SourceTag,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
): Feat5e | undefined {
  if (
    !isClassicBackgroundFeatGrant(character, name, tag) ||
    !isSupportedClassicFixedBackgroundFeat(name, tag.grantSource)
  )
    return undefined
  const target = normalizeOwnerIdentity(name)
  const source = normalizeOwnerIdentity(tag.grantSource)
  const matches = feats.filter(
    (feat) =>
      normalizeOwnerIdentity(feat.name) === target &&
      normalizeOwnerIdentity(feat.source) === source,
  )
  const [feat] = matches
  if (matches.length !== 1 || feat.sourceIdentityConflict) return undefined
  if (
    character.originSystem === '2024' &&
    !hasAuthoredBackgroundVariantGrant(
      feat.name,
      feat.source,
      resolveBackgroundReference(
        { name: character.background, source: character.backgroundSource },
        lookups,
      ),
    )
  )
    return undefined
  if (
    isClassicBackgroundSetupOwner(name, tag.grantSource, tag.sourceName, tag.sourceRef) &&
    !getClassicBackgroundSetupRule(feat)
  )
    return undefined
  if (isClassicMagicInitiate(name, tag.grantSource) && !getAstralDrifterSpellRule(feat))
    return undefined
  if (
    isStrixhavenInitiate(name, tag.grantSource) &&
    !getStrixhavenSpellRule(feat, tag.grantVariant)
  )
    return undefined
  if (
    target === 'tough' &&
    source === 'phb' &&
    (feat.entries?.length !== 1 || feat.entries[0] !== classicToughRule)
  )
    return undefined
  const grants = getCurrentOriginFeatGrants(character, lookups).feats[normalizeKey(name)]
  return grants?.some(
    (grant) =>
      grant.grantType === 'fixed' &&
      normalizeOwnerIdentity(grant.grantSource) === source &&
      isSameGrantSource(grant, tag),
  )
    ? feat
    : undefined
}

/** Earlier producers could select the background before registering its fixed grant. */
export function projectCurrentClassicBackgroundFeat(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
): Character {
  if (character.originSystem !== '2014' || !character.backgroundSource) return character
  if (
    Object.values(character.provenance.feats).some((tags) =>
      tags.some((tag) => tag.grantType === 'fixed' && tag.sourceType === 'background'),
    )
  )
    return character
  const background = resolveBackgroundReference(
    { name: character.background, source: character.backgroundSource },
    lookups,
  )
  if (!background || !getClassicFixedBackgroundFeat(background)) return character
  const grants = getCurrentOriginFeatGrants(character, lookups).feats
  for (const [name, tags] of Object.entries(grants)) {
    const grant = tags.find((tag) =>
      resolveCurrentClassicBackgroundFeat(character, name, tag, feats, lookups),
    )
    if (grant)
      return { ...character, provenance: addGrant(character.provenance, 'feats', name, grant) }
  }
  return character
}

export function isClassicBackgroundSpellFeatGrant(
  character: Character,
  name: string,
  tag: SourceTag,
) {
  const feat = normalizeOwnerIdentity(name)
  return (
    isClassicBackgroundFeatGrant(character, name, tag) &&
    ((feat === 'magic initiate' && isAstralDrifterBackground(tag.sourceName, tag.sourceRef)) ||
      (feat === 'strixhaven initiate' &&
        getStrixhavenStudentCollege(tag.sourceName, tag.sourceRef)) ||
      isClassicBackgroundSetupOwner(name, tag.grantSource, tag.sourceName, tag.sourceRef))
  )
}
