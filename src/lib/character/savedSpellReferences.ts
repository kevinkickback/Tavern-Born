import type { Character } from '@/types/character'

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
    ...Object.values(character.fixedFeatOptions ?? {}).flatMap((options) => options.spells ?? []),
  ]
}
