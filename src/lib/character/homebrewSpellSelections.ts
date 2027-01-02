import { getSelectedHomebrewFeatSpellDeclaration } from '@/lib/5etools/homebrewFeatSpells'
import {
  getSpellNameKey,
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import type { Feat5e } from '@/types/5etools'
import type { FeatOptionSelections } from '@/types/character'

/** Adapt only the exact current selected declaration into the existing core casting contract. */
export function getHomebrewSpellSetup(
  feat: Feat5e,
  selections: FeatOptionSelections,
  characterLevel = 20,
) {
  const declaration = getSelectedHomebrewFeatSpellDeclaration(feat, selections)
  if (!declaration) return
  const scheduled = declaration.rule.kind === 'scheduled'
  const stored = selections.homebrewSpellSelections
  if (!stored) return { declaration, options: selections }
  if (
    Object.keys(selections).some(
      (key) =>
        ![
          'homebrewSpellSelections',
          'deriveGrantsFromHomebrew',
          'deriveAbilityFromHomebrew',
        ].includes(key),
    )
  )
    return
  const block = stored.blocks.find(({ id }) => id === declaration.id)
  if (
    !block ||
    stored.blocks.filter(({ id }) => id === declaration.id).length !== 1 ||
    (!scheduled && block.choices.length !== declaration.choices.length)
  )
    return
  const selected = declaration.choices.flatMap(({ id }) =>
    block.choices.filter((choice) => choice.id === id),
  )
  if (
    selected.length !== block.choices.length ||
    selected.some(
      ({ id, spells }) =>
        spells.length !==
          (scheduled
            ? declaration.choices.find((choice) => choice.id === id)?.descriptor?.count
            : 1) || !spells.every(isSourceQualifiedSpellReference),
    ) ||
    new Set(
      selected.flatMap(({ spells }) =>
        spells.map((reference) =>
          scheduled ? getSpellNameKey(reference) : getSpellReferenceKey(reference),
        ),
      ),
    ).size !== selected.flatMap((choice) => choice.spells).length
  )
    return
  const linked =
    declaration.rule.kind === 'increased-ability' || declaration.rule.castingFromAbilityIncrease
  if (
    (linked && block.spellcastingAbility !== undefined) ||
    (!linked && block.abilityScore !== undefined)
  )
    return
  return {
    declaration,
    options: {
      ...(linked
        ? { abilityScore: block.abilityScore }
        : { spellcastingAbility: block.spellcastingAbility }),
      ...(selected.length && {
        spells: selected
          .filter(
            (choice) =>
              !scheduled ||
              (declaration.choices.find((row) => row.id === choice.id)?.descriptor?.level ?? 0) <=
                characterLevel,
          )
          .flatMap(({ spells }) => spells),
      }),
      deriveGrantsFromHomebrew: selections.deriveGrantsFromHomebrew,
      deriveAbilityFromHomebrew: selections.deriveAbilityFromHomebrew,
    } satisfies FeatOptionSelections,
  }
}

/** Finishing one alternative keeps the exact dormant declarations; no cross-block reassignment. */
export function retainHomebrewSpellSetup(
  previous: FeatOptionSelections | undefined,
  next: FeatOptionSelections,
) {
  const selected = next.homebrewSpellSelections
  if (!selected) return next
  const block = selected.blocks.find(({ id }) => id === selected.activeBlock)
  if (!block) return next
  const old = previous?.homebrewSpellSelections?.blocks ?? []
  const blocks = new Map(old.map((block) => [block.id, block]))
  for (const block of selected.blocks) blocks.set(block.id, block)
  return {
    ...next,
    homebrewSpellSelections: {
      activeBlock: selected.activeBlock,
      blocks: [...blocks.values()],
    },
  }
}
