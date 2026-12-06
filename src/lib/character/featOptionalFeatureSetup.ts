import { getFeatOptionalFeatureKind } from '@/lib/5etools/featOptionalFeatureRules'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { FeatOptionSelections } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getMartialAdeptOptions, getMartialAdeptSelections } from './martialAdept'
import { getMetamagicAdeptOptions, getMetamagicAdeptSelections } from './metamagicAdept'

export function getFeatOptionalFeaturePool(
  character: Character,
  feat: Feat5e,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  switch (getFeatOptionalFeatureKind(feat)) {
    case 'maneuvers':
      return getMartialAdeptOptions(character, feat, catalogs)
    case 'metamagic':
      return getMetamagicAdeptOptions(character, feat, catalogs)
    default:
      return []
  }
}

export function getFeatOptionalFeatureSetup(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  switch (getFeatOptionalFeatureKind(feat)) {
    case 'maneuvers':
      return getMartialAdeptSelections(character, feat, options, catalogs)
    case 'metamagic':
      return getMetamagicAdeptSelections(character, feat, options, catalogs)
  }
}
