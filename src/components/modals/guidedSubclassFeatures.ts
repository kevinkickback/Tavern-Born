import {
  decodeSubclassFeatureReference,
  getSubclassFeatureIdentity,
} from '@/lib/5etools/classFeatureIdentity'
import { getEarnedSubclassFeatureSource } from '@/lib/5etools/ownedSubclassFeature'
import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { getInheritedSubclassStaticFeatures } from '@/lib/pdf/declaredSubclassStaticFeatures'
import type { Class5e, Subclass5e } from '@/types/5etools'
import type { Character, CharacterClassEntry } from '@/types/character'

export function getGuidedSubclassFeatures(
  character: Character,
  entry: CharacterClassEntry,
  level: number,
  rules: Class5e | undefined,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  subclass?: Subclass5e,
) {
  const intro = subclass?.introFeatureRef
    ? getSubclassFeatureIdentity(decodeSubclassFeatureReference(subclass.introFeatureRef))
    : undefined
  const direct = getEarnedSubclassFeatureSource(character, entry, catalogs)
  const inherited =
    rules && catalogs ? getInheritedSubclassStaticFeatures(character, rules, entry, catalogs) : []

  return [
    ...(direct?.features ?? [])
      .filter(({ level: gainLevel, target }) => gainLevel === level && target !== intro)
      .map(({ feature }) => feature),
    ...inherited.filter(
      (feature) => feature.level === level && getSubclassFeatureIdentity(feature) !== intro,
    ),
  ]
}
