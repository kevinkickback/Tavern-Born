import type { ProficiencyChoiceAddress, ProficiencyHistoryOwner } from '@/types/characterHistory'
import { normalizeOwnerIdentity } from './normalization'
import type { ChoiceRecord, SourceTag } from './types'

type Parent = { name: string; source?: string }
type Domain = ProficiencyChoiceAddress['domain']

export function isOrdinaryProficiencyDomain(domain: ChoiceRecord['domain']): domain is Domain {
  return domain === 'skills' || domain === 'tools' || domain === 'armor' || domain === 'weapons'
}

export function getProficiencyChoiceOwner(
  { sourceType, sourceName, sourceRef, grantSource, grantVariant }: SourceTag,
  parent?: Parent,
): ProficiencyHistoryOwner | undefined {
  if (grantSource || grantVariant) return
  const printing = { name: sourceName, source: sourceRef ?? '' }
  if (sourceType === 'subrace' && parent) {
    return {
      ...printing,
      type: sourceType,
      parent: { name: parent.name, source: parent.source ?? '' },
    }
  }
  if (sourceType === 'race' || sourceType === 'class' || sourceType === 'background')
    return { ...printing, type: sourceType }
}

export function proficiencyChoiceId(domain: Domain, owner: ProficiencyHistoryOwner, slot: string) {
  return JSON.stringify([
    owner.type,
    normalizeOwnerIdentity(owner.name),
    normalizeOwnerIdentity(owner.source),
    'parent' in owner
      ? [normalizeOwnerIdentity(owner.parent.name), normalizeOwnerIdentity(owner.parent.source)]
      : null,
    domain,
    slot,
  ])
}

export function readProficiencyChoiceSlot(id: string): string | undefined {
  if (!id.startsWith('[')) return
  try {
    const parts: unknown = JSON.parse(id)
    if (Array.isArray(parts) && parts.length === 6 && typeof parts[5] === 'string') return parts[5]
  } catch {
    return undefined
  }
}

export function matchesProficiencyChoiceAddress({
  choiceId,
  domain,
  owner,
}: ProficiencyChoiceAddress) {
  const slot = readProficiencyChoiceSlot(choiceId)
  if (!slot || choiceId !== proficiencyChoiceId(domain, owner, slot)) return false
  if (owner.type === 'class' && domain === 'skills') return slot === 'choose'
  if (owner.type === 'class' && domain !== 'tools') return false
  if (owner.type === 'background' && domain !== 'tools' && domain !== 'skills') return false
  return (
    /^(any|choose):(?:0|[1-9]\d*)$/.test(slot) ||
    (domain === 'tools' && /^generic:(?:0|[1-9]\d*)$/.test(slot))
  )
}

export function getProficiencyChoiceAddress(
  { domain, sourceTag, id: choiceId }: ChoiceRecord,
  parent: Parent,
): ProficiencyChoiceAddress | undefined {
  if (!isOrdinaryProficiencyDomain(domain)) return
  const owner = getProficiencyChoiceOwner(sourceTag, parent)
  if (!owner?.name.trim() || !owner.source.trim()) return
  if ('parent' in owner && (!owner.parent.name.trim() || !owner.parent.source.trim())) return
  const address = { domain, owner, choiceId }
  if (matchesProficiencyChoiceAddress(address)) return address
}
