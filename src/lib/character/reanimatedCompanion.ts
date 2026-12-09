import { optionalDeclarationObject as record } from '@/lib/5etools/optionalClassDeclarationStructure'
import { getOwnedSubclassFeature } from '@/lib/5etools/ownedSubclassFeature'
import type { Class5e, Creature5e, Subclass5e } from '@/types/5etools'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'

export function getReanimatedCompanionRules(
  cls: Class5e,
  subclass: Subclass5e,
  catalogs: ClassChoiceFeatureCatalogs,
  level: number,
) {
  function earned(name: string, at: number) {
    const feature = getOwnedSubclassFeature(
      cls,
      subclass,
      `subclass-feature|${name.toLowerCase()}|artificer|efa|reanimator|rhw|${at}|rhw`,
      catalogs,
    )
    return feature && feature.level <= level ? feature.feature : undefined
  }

  const strange = earned('Strange Modifications', 5)
  const improved = earned('Improved Reanimation', 9)
  const macabre = earned('Macabre Modifications', 9)
  const refined = earned('Refined Reanimation', 15)
  function named(entries: unknown[] | undefined) {
    return (entries ?? [])
      .map(record)
      .flatMap(({ name, entries: content }) =>
        typeof name === 'string' && Array.isArray(content) ? [{ name, entries: content }] : [],
      )
  }
  const refinement = named(refined?.entries)
  return {
    options: [...named(strange?.entries), ...named(macabre?.entries)],
    max: !strange
      ? 0
      : refinement.some(({ name }) => name === 'Superior Modifications')
        ? 3
        : macabre
          ? 2
          : 1,
    improved,
    lifeTransfer: refinement.find(({ name }) => name === 'Life Transfer'),
  }
}

export function applyReanimatedCompanionRules(
  base: Creature5e,
  rules: ReturnType<typeof getReanimatedCompanionRules>,
  choices: readonly string[],
): Creature5e {
  const options = choices
    .flatMap((name) => rules.options.filter((option) => option.name === name))
    .slice(0, rules.max)
  const selected = new Set(options.map(({ name }) => name))
  const gaunt = selected.has('Gaunt')
  const moist = selected.has('Moist')
  const bloated = selected.has('Bloated')
  const improved = rules.improved
  const deathBurstDie = improved?.entries?.flatMap((entry) =>
    typeof entry === 'string'
      ? (/Death Burst increases to (\{@damage [^}]+\})/u.exec(entry)?.[1] ?? [])
      : [],
  )[0]
  const swipeDie = options
    .find(({ name }) => name === 'Ferocity')
    ?.entries.flatMap((entry) =>
      typeof entry === 'string' ? (/increases to (\{@damage [^}]+\})/u.exec(entry)?.[1] ?? []) : [],
    )[0]
  const walk = gaunt ? 45 : base.speed?.walk
  return {
    ...base,
    ...(bloated && { size: ['L'] }),
    ...((gaunt || moist) && {
      speed: { ...base.speed, walk, ...(gaunt && { climb: walk }), ...(moist && { swim: walk }) },
    }),
    trait: [
      ...(base.trait ?? []).map((trait) =>
        trait.name === 'Death Burst' && deathBurstDie
          ? {
              ...trait,
              entries: trait.entries?.map((entry) =>
                typeof entry === 'string'
                  ? entry.replace(/\{@damage [^}]+\}/u, deathBurstDie)
                  : entry,
              ),
            }
          : trait,
      ),
      ...options,
      ...(improved ? [{ name: improved.name, entries: improved.entries }] : []),
      ...(rules.lifeTransfer ? [rules.lifeTransfer] : []),
    ],
    ...(swipeDie && {
      action: base.action?.map((action) =>
        action.name === 'Dreadful Swipe'
          ? {
              ...action,
              entries: action.entries?.map((entry) =>
                typeof entry === 'string' ? entry.replace(/\{@damage [^}]+\}/u, swipeDie) : entry,
              ),
            }
          : action,
      ),
    }),
  }
}
