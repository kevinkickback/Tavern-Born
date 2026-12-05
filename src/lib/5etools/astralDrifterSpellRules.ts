import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import { parseAdditionalSpellBlocks } from './additionalSpells'

export function isClassicMagicInitiate(name?: string, source?: string) {
  return (
    normalizeOwnerIdentity(name) === 'magic initiate' && normalizeOwnerIdentity(source) === 'phb'
  )
}

export function getAstralDrifterSpellRule(feat: Feat5e) {
  if (!isClassicMagicInitiate(feat.name, feat.source) || feat.sourceIdentityConflict) return
  if (!Array.isArray(feat.additionalSpells)) return
  const cleric = (feat.additionalSpells as AdditionalSpellBlock[]).filter(
    (block) => block?.name === 'Cleric Spells',
  )
  if (cleric.length !== 1) return
  try {
    const [block] = parseAdditionalSpellBlocks(cleric)
    const cantrips = block.choices.find((choice) => choice.source === 'known')
    const limited = block.choices.find((choice) => choice.source === 'innate')
    if (
      !block.name ||
      block.grants.length ||
      block.expanded?.length ||
      block.choices.length !== 2 ||
      block.ability !== 'wis' ||
      cantrips?.filter?.level !== 0 ||
      cantrips.count !== 2 ||
      cantrips.usage !== 'direct' ||
      limited?.filter?.level !== 1 ||
      limited.count !== 1 ||
      limited.usage !== 'daily:1' ||
      [cantrips, limited].some(
        ({ level, filter }) =>
          level !== 0 || filter?.classes.length !== 1 || filter.classes[0] !== 'Cleric',
      ) ||
      !feat.entries?.includes(
        'In addition, choose one 1st-level spell to learn from that same list. Using this feat, you can cast the spell once at its lowest level, and you must finish a long rest before you can cast it in this way again.',
      )
    )
      return
    return { className: block.name, ability: block.ability, cantrips, limited }
  } catch {
    return
  }
}
