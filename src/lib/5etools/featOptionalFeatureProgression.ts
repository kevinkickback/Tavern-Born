import { asArray, asObject } from './parsers/shared'

export function requiresSpellcastingFeature(source: { prerequisite?: unknown }) {
  const entries = asArray(source.prerequisite)
  const requirement = asObject(entries[0])
  return (
    entries.length === 1 &&
    Object.keys(requirement).length === 1 &&
    requirement.spellcasting2020 === true
  )
}

/** A fixed quantity from one authored optional-feature pool. */
export function getFixedFeatOptionalFeatureProgression(
  declarationSource: { optionalfeatureProgression?: unknown; sourceIdentityConflict?: boolean },
  name: string,
  featureType: string,
  expectedCount: number,
) {
  if (declarationSource.sourceIdentityConflict) return
  const declarations = asArray(declarationSource.optionalfeatureProgression)
  if (declarations.length !== 1) return
  const declaration = asObject(declarations[0])
  const types = asArray(declaration.featureType)
  const progression = asObject(declaration.progression)
  const count = progression['*']
  if (
    declaration.name === name &&
    types.length === 1 &&
    types[0] === featureType &&
    Object.keys(progression).length === 1 &&
    count === expectedCount
  )
    return { featureType, count }
}
