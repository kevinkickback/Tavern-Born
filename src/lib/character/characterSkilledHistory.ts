import { isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import {
  isFeatSetupHistoryOwner,
  isOriginFeatHistoryOwner,
} from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character, FeatOptionSelections } from '@/types/character'
import type {
  PendingPlayerHistoryEntry,
  PendingSkilledSkillHistoryEntry,
  SkilledSkillChange,
} from '@/types/characterHistory'
import { type FeatOptionTarget, getFeatOptionOwnerKey } from './commands/featCommandIdentity'
import { getFeatSetupOwners } from './featSetupOwners'

type SkilledSetupAddress = Pick<SkilledSkillChange, 'feat' | 'owner' | 'origin'>

function skilledSetupAddress(
  character: Character,
  target: FeatOptionTarget,
): SkilledSetupAddress | undefined {
  if (!isSkilledFeatTarget(target)) return undefined
  const key = getFeatOptionOwnerKey(target)
  if (!key) return undefined
  const owner = key.startsWith('fixed:') ? normalizeOwnerIdentity(key) : key
  if (!isFeatSetupHistoryOwner(owner)) return undefined
  const address: SkilledSetupAddress = {
    feat: {
      name: 'Skilled',
      source: normalizeOwnerIdentity(target.source) === 'phb' ? 'PHB' : 'XPHB',
    },
    owner,
  }
  if (!target.provenanceChoiceId) return address
  const tag = character.provenance.choices.find(
    ({ id, domain }) => domain === 'feats' && id === target.provenanceChoiceId,
  )?.sourceTag
  if (
    tag?.sourceName.trim() &&
    tag.sourceRef?.trim() &&
    (tag.sourceType === 'race' || tag.sourceType === 'subrace' || tag.sourceType === 'background')
  ) {
    const origin = { type: tag.sourceType, name: tag.sourceName, source: tag.sourceRef }
    if (isOriginFeatHistoryOwner(owner, origin)) return { ...address, origin }
  }
}

function canonicalSkills(options?: FeatOptionSelections): string[] | undefined {
  const skills = [...new Set(options?.skills?.map(normalizeKey))].sort()
  if (skills.length <= 3 && skills.every((skill) => ALL_SKILLS.includes(skill))) return skills
}

export function describeSkilledSkillChange(
  character: Character,
  target: FeatOptionTarget,
  ownerLabel: string,
  previous: FeatOptionSelections | undefined,
  next: FeatOptionSelections,
): SkilledSkillChange | undefined {
  const address = skilledSetupAddress(character, target)
  const before = canonicalSkills(previous)
  const after = canonicalSkills(next)
  if (address && before && after && JSON.stringify(before) !== JSON.stringify(after))
    return { ...address, ownerLabel, before, after }
}

export function captureSkilledSkillHistory(
  changes: readonly SkilledSkillChange[],
): PendingSkilledSkillHistoryEntry[] {
  if (!changes.length) return []
  const at = new Date().toISOString()
  const operationId = crypto.randomUUID()
  return changes.map((change) => ({
    ...change,
    id: crypto.randomUUID(),
    operationId,
    at,
    actor: 'player',
    kind: 'skilled-skills',
  }))
}

export function skilledHistoryAddressKey({ feat, owner, origin }: SkilledSetupAddress) {
  return JSON.stringify([
    feat.source,
    owner,
    origin?.type,
    normalizeOwnerIdentity(origin?.name),
    normalizeOwnerIdentity(origin?.source),
  ])
}

/** Creation can abandon an origin or its chosen feat before the character exists. */
export function retainActiveSkilledHistory(
  history: readonly PendingPlayerHistoryEntry[],
  character: Character,
) {
  if (!history.some((event) => event.kind === 'skilled-skills')) return history
  const active = new Set(
    getFeatSetupOwners(character, []).flatMap(({ target }) => {
      const address = skilledSetupAddress(character, target)
      return address ? [skilledHistoryAddressKey(address)] : []
    }),
  )
  return history.filter(
    (event) => event.kind !== 'skilled-skills' || active.has(skilledHistoryAddressKey(event)),
  )
}
