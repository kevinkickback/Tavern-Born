import {
  getAstralDrifterSpellRule,
  isClassicMagicInitiate,
} from '@/lib/5etools/astralDrifterSpellRules'
import {
  getClassicFixedBackgroundFeat,
  getStrixhavenStudentCollege,
  hasAuthoredBackgroundSetupGrant,
  isAstralDrifterBackground,
  isClassicBackgroundSetupOwner,
  isStrixhavenBackgroundFeatOwner,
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
import { applyCharacterCommandResult } from './commands/featCommandSupport'
import { retractFeatOptionsCommand } from './commands/featCommands'
import { getCurrentOriginFeatGrants } from './featPrerequisiteEvidence'

const classicToughRule =
  'Your hit point maximum increases by an amount equal to twice your level when you gain this feat. Whenever you gain a level thereafter, your hit point maximum increases by an additional 2 hit points.'

export function isClassicBackgroundFeatGrant(character: Character, name: string, tag: SourceTag) {
  return (
    tag.sourceType === 'background' &&
    tag.grantType === 'fixed' &&
    (character.originSystem === '2014' ||
      (!tag.grantVariant &&
        isClassicBackgroundSetupOwner(name, tag.grantSource, tag.sourceName, tag.sourceRef)) ||
      isStrixhavenBackgroundFeatOwner(
        name,
        tag.grantSource,
        tag.sourceName,
        tag.sourceRef,
        tag.grantVariant,
      ))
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
    !hasAuthoredBackgroundSetupGrant(
      feat.name,
      feat.source,
      resolveBackgroundReference(
        { name: character.background, source: character.backgroundSource },
        lookups,
      ),
      tag.grantVariant,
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

/** Project current grants for saves made before these background owners were registered. */
export function projectCurrentClassicBackgroundFeat(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
): Character {
  if (!character.backgroundSource) return character
  const revisedStrixhaven =
    character.originSystem === '2024' &&
    getStrixhavenStudentCollege(character.background, character.backgroundSource)
  if (character.originSystem === '2024' && !revisedStrixhaven) return character
  if (revisedStrixhaven) {
    const name = 'strixhaven initiate'
    const saved = character.provenance.feats[name] ?? []
    const noncanonical = saved.filter(
      (tag) =>
        tag.sourceType === 'background' &&
        tag.grantType === 'fixed' &&
        normalizeOwnerIdentity(tag.sourceName) === normalizeOwnerIdentity(character.background) &&
        normalizeOwnerIdentity(tag.sourceRef) ===
          normalizeOwnerIdentity(character.backgroundSource) &&
        isStrixhavenInitiate(name, tag.grantSource) &&
        tag.grantVariant !== revisedStrixhaven,
    )
    for (const tag of noncanonical) {
      if (normalizeOwnerIdentity(tag.grantVariant) === revisedStrixhaven) continue
      character = applyCharacterCommandResult(
        character,
        retractFeatOptionsCommand(
          character,
          character.provenance,
          { name, source: tag.grantSource, fixedGrant: true, grantVariant: tag.grantVariant },
          undefined,
        ),
      )
    }
    if (noncanonical.length) {
      let provenance: Character['provenance'] = {
        ...character.provenance,
        feats: {
          ...character.provenance.feats,
          [name]: saved.filter((tag) => !noncanonical.includes(tag)),
        },
      }
      for (const tag of noncanonical) {
        if (normalizeOwnerIdentity(tag.grantVariant) !== revisedStrixhaven) continue
        provenance = addGrant(provenance, 'feats', name, {
          ...tag,
          grantVariant: revisedStrixhaven,
        })
      }
      character = { ...character, provenance }
    }
  }
  if (
    !revisedStrixhaven &&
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
    if (!grant) continue
    if (revisedStrixhaven) {
      const saved = character.provenance.feats[name] ?? []
      const duplicates = saved.filter(
        (tag) =>
          tag.grantType === grant.grantType &&
          normalizeOwnerIdentity(tag.grantSource) === normalizeOwnerIdentity(grant.grantSource) &&
          isSameGrantSource(tag, grant),
      )
      if (duplicates.length === 1) return character
      if (duplicates.length > 1) {
        return {
          ...character,
          provenance: {
            ...character.provenance,
            feats: {
              ...character.provenance.feats,
              [name]: saved.filter((tag) => !duplicates.slice(1).includes(tag)),
            },
          },
        }
      }
    }
    const provenance = addGrant(character.provenance, 'feats', name, grant)
    return provenance === character.provenance ? character : { ...character, provenance }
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
