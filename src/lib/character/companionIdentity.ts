import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character, CharacterClassChoiceSelection } from '@/types/character'
import { getClassChoiceOptionKey, getFeatureOwnerKey } from './classChoiceIdentity'

export function companionGrantKey({
  className,
  classSource,
  subclassName,
  subclassSource,
  target,
}: {
  className: string
  classSource: string
  subclassName: string
  subclassSource: string
  target: string
}) {
  return ['grant', getFeatureOwnerKey(className, classSource, subclassName, subclassSource), target]
}

export function companionGrantId(
  key: readonly string[],
  { name, source }: { name: string; source: string },
  formKey = getClassChoiceOptionKey({ entityType: 'creature', name, source }),
) {
  return JSON.stringify([...key, formKey])
}

export function getChoiceCompanionIds(selection: CharacterClassChoiceSelection) {
  const owner = [
    selection.className,
    selection.classSource,
    selection.subclassName,
    selection.subclassSource,
  ].map(normalizeOwnerIdentity)
  return {
    id: JSON.stringify([selection.choiceId, owner, getClassChoiceOptionKey(selection.selected[0])]),
    profileId: JSON.stringify(['profile', selection.choiceId, owner]),
    formPrefix: `${JSON.stringify([selection.choiceId, owner]).slice(0, -1)},`,
  }
}

export function clearChoiceCompanionFields(
  character: Character,
  selection: CharacterClassChoiceSelection,
) {
  const { profileId, formPrefix } = getChoiceCompanionIds(selection)
  const retain = <T>(values?: Record<string, T>) => {
    if (!values) return undefined
    const entries = Object.entries(values).filter(
      ([key]) => key !== profileId && !key.startsWith(formPrefix),
    )
    return entries.length ? Object.fromEntries(entries) : undefined
  }
  return {
    companionDetails: retain(character.companionDetails),
    companionCovers: retain(character.companionCovers),
  }
}

/** Only the exact saved selection can supply the new profile's initial cosmetics. */
export function migrateChoiceCompanionProfiles(character: Character) {
  // Released format 17 had no companion personalization to move.
  if (!character.companionDetails && !character.companionCovers) return character

  const companionDetails = { ...character.companionDetails }
  const companionCovers = { ...character.companionCovers }
  for (const selection of character.classChoiceSelections ?? []) {
    if (selection.kind !== 'creature' || selection.selected.length !== 1) continue
    const { id, profileId } = getChoiceCompanionIds(selection)
    const details = companionDetails[id]
    companionDetails[profileId] = { isProfile: true, name: details?.name, notes: details?.notes }
    if (details?.name || details?.notes) {
      const { name: _name, notes: _notes, ...form } = details
      if (form.overrides || form.drakeEssence) companionDetails[id] = form
      else delete companionDetails[id]
    }
    if (companionCovers[id] !== undefined) {
      companionCovers[profileId] = companionCovers[id]
      delete companionCovers[id]
    }
  }
  return {
    ...character,
    companionDetails: Object.keys(companionDetails).length ? companionDetails : undefined,
    companionCovers: Object.keys(companionCovers).length ? companionCovers : undefined,
  }
}
