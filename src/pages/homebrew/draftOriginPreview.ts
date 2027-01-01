import { formatProficiencyLabel } from '@/lib/displayLabels'
import {
  iterateProficiencyBlocks,
  type ProficiencyBlockDomain,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'

export const draftProficiencyDescription = (
  domain: ProficiencyBlockDomain,
  rows: unknown[] | undefined,
) =>
  Array.from(iterateProficiencyBlocks(toProficiencyBlocks(rows), domain), (rule) => {
    if (rule.kind === 'fixed') return formatProficiencyLabel(rule.key)
    if (rule.kind === 'choose')
      return `Choose ${rule.count} from ${rule.from.map(formatProficiencyLabel).join(', ')}`
    if (rule.kind === 'generic-tool')
      return `Choose ${rule.count} · ${formatProficiencyLabel(rule.genericKey)}`
    if (rule.kind === 'any-standard' && rule.standardOnly)
      return `Choose ${rule.count} standard languages`
    return `Choose ${rule.count}`
  }).join(' · ')
