import { normalizeOwnerIdentity as norm, normalizeKey } from './normalization'
import type { ChoiceRecord, ProvenanceLedger, SourceTag } from './types'

export const revisedHumanFeatChoiceId = 'race:human:feats:category:0'

export function isRevisedHumanPrinting(name?: string, source?: string) {
  return norm(name) === 'human' && ['xphb', 'wow'].includes(norm(source))
}

export function isRevisedHumanFeatAddress({
  domain,
  id,
  sourceTag,
}: Pick<ChoiceRecord, 'domain' | 'id' | 'sourceTag'>) {
  return (
    domain === 'feats' &&
    id === revisedHumanFeatChoiceId &&
    sourceTag.sourceType === 'race' &&
    isRevisedHumanPrinting(sourceTag.sourceName, sourceTag.sourceRef)
  )
}

export function isRevisedHumanFeatChoice(choice: ChoiceRecord) {
  const reference = choice.selectedRefs?.[0]
  return (
    isRevisedHumanFeatAddress(choice) &&
    choice.sourceTag.grantType === 'placeholder' &&
    !choice.sourceTag.grantSource &&
    !choice.sourceTag.grantVariant &&
    choice.chooseCount === 1 &&
    choice.optionPool.length === 1 &&
    choice.optionPool[0] === 'category:O' &&
    (choice.selected.length === 0
      ? choice.status === 'pending' && !choice.selectedRefs?.length
      : choice.selected.length === 1 &&
        choice.status === 'resolved' &&
        choice.selectedRefs?.length === 1 &&
        !!reference?.name.trim() &&
        !!reference.source?.trim() &&
        norm(reference.name) === norm(choice.selected[0]))
  )
}

export function getSavedRevisedHumanFeat(ledger: Pick<ProvenanceLedger, 'choices'>) {
  return ledger.choices.find(isRevisedHumanFeatChoice)?.selectedRefs?.[0]
}

function isRacialFeatTag({ sourceType }: SourceTag) {
  return sourceType === 'race' || sourceType === 'subrace'
}

/** Catalog-independent boundary for the one native racial choice in the revised origin system. */
export function hasInvalidRevisedRacialFeatGrants(
  ledger: Pick<ProvenanceLedger, 'choices' | 'feats'>,
) {
  const choices = ledger.choices.filter(
    ({ domain, sourceTag }) => domain === 'feats' && isRacialFeatTag(sourceTag),
  )
  const markers = Object.entries(ledger.feats).flatMap(([key, tags]) =>
    tags.filter(isRacialFeatTag).map((tag) => ({ key, tag })),
  )
  if (!choices.length) return markers.length > 0
  if (choices.length !== 1 || !isRevisedHumanFeatChoice(choices[0])) return true
  const [{ selected, sourceTag }] = choices
  if (!selected.length) return markers.length > 0
  if (markers.length !== 1) return true
  const [{ key, tag }] = markers
  return (
    key !== normalizeKey(selected[0]) ||
    tag.grantType !== 'choice' ||
    tag.sourceType !== 'race' ||
    norm(tag.sourceName) !== norm(sourceTag.sourceName) ||
    norm(tag.sourceRef) !== norm(sourceTag.sourceRef) ||
    !!tag.grantSource ||
    !!tag.grantVariant
  )
}
