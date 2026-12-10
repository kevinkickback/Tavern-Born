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
    return feature && feature.level <= level ? feature : undefined
  }

  const strange = earned('Strange Modifications', 5)
  const improved = earned('Improved Reanimation', 9)?.feature
  const macabre = earned('Macabre Modifications', 9)
  const refined = earned('Refined Reanimation', 15)
  function named(entries: unknown[] | undefined) {
    return (entries ?? [])
      .map(record)
      .flatMap(({ name, entries: content }) =>
        typeof name === 'string' && Array.isArray(content) ? [{ name, entries: content }] : [],
      )
  }
  const refinement = named(refined?.feature.entries)
  const superior = refinement.some(({ name }) => name === 'Superior Modifications')
  return {
    options: [...named(strange?.feature.entries), ...named(macabre?.feature.entries)],
    max: !strange ? 0 : superior ? 3 : macabre ? 2 : 1,
    setupTarget: (superior ? refined : (macabre ?? strange))?.target,
    improved,
    lifeTransfer: refinement.find(({ name }) => name === 'Life Transfer'),
  }
}

export function getCompanionModificationProgress(
  { options, max }: ReturnType<typeof getReanimatedCompanionRules>,
  choices: readonly string[] = [],
) {
  const required = Math.min(options.length, max)
  const selected = [...new Set(choices)]
    .filter((choice) => options.some(({ name }) => choice === name))
    .slice(0, required)
  return { required, selected }
}

export function changeCompanionModification(
  rules: ReturnType<typeof getReanimatedCompanionRules>,
  choices: readonly string[],
  name: string,
  checked: boolean,
) {
  const { selected } = getCompanionModificationProgress(rules, choices)
  const next = checked ? [...selected, name] : selected.filter((choice) => choice !== name)
  // A deliberate edit replaces the current selection. Keep choices exclusive to a higher level.
  return [
    ...next,
    ...choices.filter((choice) => !rules.options.some((option) => option.name === choice)),
  ]
}

export function applyReanimatedCompanionRules(
  base: Creature5e,
  rules: ReturnType<typeof getReanimatedCompanionRules>,
  choices: readonly string[],
): Creature5e {
  const { selected: active } = getCompanionModificationProgress(rules, choices)
  const options = active.flatMap((name) => rules.options.filter((option) => option.name === name))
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
