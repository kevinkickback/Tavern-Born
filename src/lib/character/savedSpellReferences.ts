import type { Character } from '@/types/character'
import { getFeatSetupOwners } from './featSetupOwners'

export function getSavedSpellReferences(character: Character) {
  return [
    ...character.spells.spellProfiles.flatMap((profile) => [
      ...profile.cantrips,
      ...profile.spellsKnown,
      ...profile.preparedSpells,
      ...(profile.fixedSpells ?? []),
      ...(profile.alwaysPreparedSpells ?? []),
      ...(profile.choices ?? []).flatMap((choice) => choice.selected),
    ]),
    ...getFeatSetupOwners(character, []).flatMap(({ options }) => [
      ...(options?.spells ?? []),
      ...(options?.homebrewSpellSelections?.blocks ?? []).flatMap((block) =>
        block.choices.flatMap(({ spells }) => spells),
      ),
    ]),
  ]
}
