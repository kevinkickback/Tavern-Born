import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import type { Character, CharacterClassEntry } from '@/types/character'
import { getEarnedSubclassFeatureSource } from './ownedSubclassFeature'

export const classicUndeadThrallsTarget =
  'subclass-feature|undead thralls|wizard|phb|necromancy|phb|6|phb'
export const revisedUndeadThrallsTarget =
  'subclass-feature|undead thralls|wizard|xphb|necromancer|au|6|au'

export function getEarnedUndeadThralls(
  character: Character,
  wizard: CharacterClassEntry,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  classLevel = wizard.levels,
) {
  if (classLevel < 6 || wizard.name !== 'Wizard') return
  const owned = getEarnedSubclassFeatureSource(character, wizard, catalogs)
  const matched = owned?.features.find(
    ({ target }) => target === classicUndeadThrallsTarget || target === revisedUndeadThrallsTarget,
  )
  if (!matched) return
  const { feature: rule, target } = matched
  const declaration = JSON.stringify(rule.entries ?? [])
  const revised = target === revisedUndeadThrallsTarget
  if (
    revised
      ? !declaration.includes('Animate Dead|XPHB') ||
        !declaration.includes('while holding your spellbook')
      : !declaration.includes('add the {@spell animate dead} spell to your spellbook') ||
        !declaration.includes('additional corpse') ||
        !declaration.includes('weapon damage rolls')
  )
    return
  return { rule, target, wizard, wizardLevel: classLevel, revised }
}
