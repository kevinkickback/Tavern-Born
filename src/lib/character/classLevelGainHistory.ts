import type { Character, CharacterClassEntry, HitPointGain } from '@/types/character'

type ClassLevel = Pick<HitPointGain, 'className' | 'classSource' | 'classLevel'>
type Step = ClassLevel & { gain?: HitPointGain; deadline: number; earliest: number }

export function classLevelGainKey({ className, classSource, classLevel }: ClassLevel) {
  return JSON.stringify([className, classSource, classLevel])
}

/** Fill gaps in an older level history without moving any recorded gains. */
export function getClassLevelTimeline(
  character: Character,
  deadlines?: ReadonlyMap<string, number>,
  earliestLevels?: ReadonlyMap<string, number>,
) {
  const totalLevel = character.classProgression.reduce((sum, entry) => sum + entry.levels, 0)
  const byClassLevel = new Map<string, HitPointGain>()
  const byCharacterLevel = new Map<number, HitPointGain>()
  const gains = character.hitPointGains ?? []
  for (const gain of gains) {
    const key = classLevelGainKey(gain)
    const matches = character.classProgression.filter(
      ({ name, source }) => name === gain.className && source === gain.classSource,
    )
    if (
      matches.length !== 1 ||
      gain.classLevel > matches[0].levels ||
      gain.characterLevel > totalLevel ||
      byClassLevel.has(key) ||
      byCharacterLevel.has(gain.characterLevel)
    )
      return undefined
    byClassLevel.set(key, gain)
    byCharacterLevel.set(gain.characterLevel, gain)
  }
  const pending = character.classProgression.map(({ name, source, levels }) => {
    const steps: Step[] = []
    let deadline = totalLevel
    for (let classLevel = levels; classLevel > 0; classLevel--) {
      const step = { className: name, classSource: source, classLevel }
      const key = classLevelGainKey(step)
      const gain = byClassLevel.get(key)
      deadline = Math.min(
        deadline,
        deadlines?.get(key) ?? totalLevel,
        gain?.characterLevel ?? totalLevel,
      )
      steps.unshift({ ...step, gain, deadline, earliest: earliestLevels?.get(key) ?? 1 })
      deadline--
    }
    return steps
  })
  const primary = character.initialClass
  const timeline: Step[] = []
  for (let level = 1; level <= totalLevel; level++) {
    const fixed = byCharacterLevel.get(level)
    const next = fixed
      ? pending.find((steps) => steps[0]?.gain === fixed)
      : pending
          .filter(([step]) => step && !step.gain && step.earliest <= level)
          .sort(([left], [right]) => left.deadline - right.deadline)[0]
    const starting =
      level === 1 &&
      primary &&
      pending.find(
        ([step]) => step?.className === primary.name && step.classSource === primary.source,
      )
    const step = (starting || next)?.shift()
    if (
      !step ||
      step.earliest > level ||
      step.deadline < level ||
      (step.gain && step.gain.characterLevel !== level)
    )
      return undefined
    timeline.push(step)
  }
  return timeline
}

/** A sparse save can establish that two class slots could only occur in one order. */
export function canClassLevelPrecede(
  character: Character,
  before: ClassLevel,
  after: ClassLevel,
  deadlines: ReadonlyMap<string, number>,
) {
  if (before.className === after.className && before.classSource === after.classSource)
    return before.classLevel < after.classLevel
  const beforeKey = classLevelGainKey(before)
  const afterKey = classLevelGainKey(after)
  const gains = character.hitPointGains ?? []
  const first = gains.find((row) => classLevelGainKey(row) === beforeKey)?.characterLevel
  const second = gains.find((row) => classLevelGainKey(row) === afterKey)?.characterLevel
  if (first !== undefined && second !== undefined) return first < second
  const total = character.classProgression.reduce((sum, entry) => sum + entry.levels, 0)
  const firstPossible = first ?? (second !== undefined ? second - 1 : before.classLevel)
  const lastPossible = first ?? (second !== undefined ? second - 1 : total - 1)
  const trial = new Map(deadlines)
  for (let boundary = firstPossible; boundary <= lastPossible; boundary++) {
    trial.set(beforeKey, Math.min(boundary, deadlines.get(beforeKey) ?? total))
    if (getClassLevelTimeline(character, trial, new Map([[afterKey, boundary + 1]]))) return true
  }
  return false
}

export function retainClassLevelGains(
  character: Character,
  progression: readonly CharacterClassEntry[],
  deadlines?: ReadonlyMap<string, number>,
) {
  const hasLevel = ({ className, classSource, classLevel }: ClassLevel) =>
    progression.some(
      ({ name, source, levels }) =>
        name === className && source === classSource && classLevel <= levels,
    )
  const retained = (character.hitPointGains ?? []).filter(hasLevel)
  const total = progression.reduce((sum, entry) => sum + entry.levels, 0)
  const previous = character.classProgression.reduce((sum, entry) => sum + entry.levels, 0)
  if (total >= previous || !retained.length) return retained
  const timeline = getClassLevelTimeline(character, deadlines)
  return timeline
    ? timeline
        .filter(hasLevel)
        .flatMap(({ gain }, index) => (gain ? [{ ...gain, characterLevel: index + 1 }] : []))
    : retained
        .sort((left, right) => left.characterLevel - right.characterLevel)
        .map((gain, index) => ({ ...gain, characterLevel: total - retained.length + index + 1 }))
}
