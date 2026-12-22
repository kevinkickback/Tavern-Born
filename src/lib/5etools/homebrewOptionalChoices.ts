import type { Class5e } from '@/types/5etools'
import { getNormalizedClassChoiceId } from './classChoiceId'
import { getClassFeatureIdentity, getSubclassFeatureIdentity } from './classFeatureIdentity'
import { getDeclaredSubclassGains } from './ownedSubclassFeature'

export function getHomebrewOptionalChoiceId(
  classes: readonly Class5e[],
  featureType: 'MV:B' | 'EI',
  source: 'PHB' | 'XPHB',
) {
  const maneuver = featureType === 'MV:B'
  const name = maneuver ? 'Fighter' : 'Warlock'
  const label = maneuver ? 'Maneuvers' : 'Eldritch Invocations'
  const level = !maneuver && source === 'XPHB' ? 1 : maneuver ? 3 : 2
  const owner = maneuver
    ? {
        type: 'subclass' as const,
        name,
        source,
        subclassName: 'Battle Master',
        subclassSource: source,
      }
    : { type: 'class' as const, name, source }
  const matching = classes.filter((row) => row.name === name && row.source === source)
  const [cls] = matching
  if (matching.length !== 1 || cls.sourceIdentityConflict || cls._copy) return undefined
  const subclasses = cls.subclasses?.filter(
    (row) =>
      row.name === 'Battle Master' &&
      row.source === source &&
      row.className === name &&
      row.classSource === source,
  )
  const subclass = subclasses?.length === 1 ? subclasses[0] : undefined
  if (maneuver) {
    if (
      !subclass ||
      subclass.sourceIdentityConflict ||
      subclass._copy ||
      !getDeclaredSubclassGains(cls).includes(level)
    )
      return undefined
    const intro = subclass.subclassFeatureRefs?.find((ref) => ref.ref === subclass.introFeatureRef)
    if (
      !intro?.feature ||
      intro.sourceIdentityConflict ||
      intro.level !== level ||
      getSubclassFeatureIdentity(intro.feature) !== getSubclassFeatureIdentity(intro)
    )
      return undefined
  } else {
    const target = `class-feature|eldritch invocations|warlock|${source.toLowerCase()}|${level}|${source.toLowerCase()}`
    const declarations = cls.classFeatureRefs?.filter(
      (ref) => getClassFeatureIdentity(ref) === target,
    )
    if (
      declarations?.length !== 1 ||
      !declarations[0].feature ||
      declarations[0].feature.sourceIdentityConflict ||
      getClassFeatureIdentity(declarations[0].feature) !== target
    )
      return undefined
  }
  const rules = maneuver ? subclass?.normalizedRules : cls.normalizedRules
  const id = getNormalizedClassChoiceId(owner, label, level)
  const choices = rules?.choices.filter(
    (choice) =>
      choice.id === id &&
      choice.owner.type === owner.type &&
      choice.owner.name === name &&
      choice.owner.source === source &&
      (!maneuver ||
        (choice.owner.subclassName === 'Battle Master' &&
          choice.owner.subclassSource === source)) &&
      choice.source.kind === 'optional-feature-progression' &&
      choice.optionFilter?.entityType === 'optionalFeature' &&
      choice.optionFilter.featureTypes?.length === 1 &&
      choice.optionFilter.featureTypes[0] === featureType,
  )
  return choices?.length === 1 ? id : undefined
}
