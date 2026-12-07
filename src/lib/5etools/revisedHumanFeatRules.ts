import { isRevisedHumanPrinting } from '@/lib/provenance/revisedHumanFeatIdentity'
import type { Race5e } from '@/types/5etools'
import { asArray, asObject } from './parsers/shared'

export function getRevisedHumanFeatGrant(race: Race5e | undefined) {
  if (!race || !isRevisedHumanPrinting(race.name, race.source) || race.sourceIdentityConflict)
    return
  const blocks = asArray(race.feats)
  const block = asObject(blocks[0])
  const choice = asObject(block.anyFromCategory)
  const categories = asArray(choice.category)
  if (
    blocks.length !== 1 ||
    Object.keys(block).length !== 1 ||
    Object.keys(choice).length !== 2 ||
    choice.count !== 1 ||
    categories.length !== 1 ||
    categories[0] !== 'O'
  )
    return
  const traits = asArray(race.entries)
    .map(asObject)
    .filter(({ type, name }) => type === 'entries' && name === 'Versatile')
  if (traits.length !== 1) return
  const entries = asArray(traits[0].entries)
  if (entries.length !== 1 || typeof entries[0] !== 'string') return
  if (
    !/^You gain an \{@filter Origin feat\|feats\|category=o\} of your choice(?: \(see \{@book chapter 5\|XPHB\|5\}\))?\.(?: \{@feat Skilled\|XPHB\} is recommended\.)?$/i.test(
      entries[0],
    )
  )
    return
  return blocks
}
