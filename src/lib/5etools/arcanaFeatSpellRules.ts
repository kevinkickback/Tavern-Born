import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import { asArray, asObject } from './parsers/shared'

export const ARCANA_CASTING_ABILITIES = ['int', 'wis', 'cha'] as const

function hasDailyPreparedSpell(preparedRules: unknown, reference: string) {
  const prepared = asObject(preparedRules)
  const always = asObject(prepared._)
  const daily = asObject(always.daily)
  const spells = asArray(daily['1'])
  return (
    Object.keys(prepared).length === 1 &&
    Object.keys(always).length === 1 &&
    Object.keys(daily).length === 1 &&
    spells.length === 1 &&
    spells[0] === reference
  )
}

const fixedCantrips = new Map([
  ['arcane artist', 'minor illusion'],
  ['arcane eloquence', 'vicious mockery'],
  ['arcane infiltrator', 'friends'],
  ['arcane omens', 'guidance'],
  ['arcane overload', 'fire bolt'],
  ['arcane safeguard', 'resistance'],
])
const chosenCantrips = new Map([
  ['arcane undertaker', { count: 1, filter: 'level=0|class=Cleric;Wizard|school=N' }],
  ['arcane warrior', { count: 2, filter: 'level=0|class=Wizard' }],
])

export function isArcanaCastingFeat(name?: string, source?: string) {
  const key = norm(name)
  return (
    norm(source) === 'au' &&
    (fixedCantrips.has(key) || chosenCantrips.has(key) || key === 'familiar friend')
  )
}

/** The authored AU setup routes, with no fallback to other same-named printings. */
export function getArcanaCastingFeatRule(feat: Feat5e) {
  if (!isArcanaCastingFeat(feat.name, feat.source) || feat.sourceIdentityConflict) return
  const [block, ...extra] = asArray(feat.additionalSpells).map(asObject)
  const ability = asObject(block?.ability)
  const abilities = asArray(ability.choose)
  if (
    !block ||
    extra.length ||
    Object.keys(block).length !== 2 ||
    Object.keys(ability).length !== 1 ||
    abilities.length !== 3 ||
    !ARCANA_CASTING_ABILITIES.every((value) => abilities.includes(value))
  )
    return
  const name = norm(feat.name)
  const chosen = chosenCantrips.get(name)
  const known = asObject(block.known)
  const [pick, ...more] = asArray(known._)
  if (chosen) {
    const choice = asObject(pick)
    if (
      Object.keys(known).length === 1 &&
      !more.length &&
      Object.keys(choice).length === 2 &&
      choice.choose === chosen.filter &&
      choice.count === chosen.count
    )
      return { kind: 'choice' as const, ...chosen }
    return
  }
  const fixed = fixedCantrips.get(name)
  if (fixed) {
    if (Object.keys(known).length === 1 && !more.length && pick === `${fixed}|xphb#c`)
      return { kind: 'cantrip' as const, reference: `${fixed}|xphb` }
    return
  }
  const prose = asArray(feat.entries)
    .map(asObject)
    .filter(({ name }) => name === 'Faithful Companion')
  if (
    hasDailyPreparedSpell(block.prepared, 'find familiar|xphb') &&
    prose.length === 1 &&
    asArray(prose[0].entries).some(
      (entry) =>
        typeof entry === 'string' &&
        entry.includes('once without a spell slot or Material components') &&
        entry.includes('finish a {@variantrule Long Rest|XPHB}') &&
        entry.includes('using any spell slots you have'),
    )
  )
    return { kind: 'prepared' as const, reference: 'find familiar|xphb' }
}

export function isWarlikeFamiliar(name?: string, source?: string) {
  return norm(name) === 'warlike familiar' && norm(source) === 'au'
}

export function isArcaneWarrior(name?: string, source?: string) {
  return norm(name) === 'arcane warrior' && norm(source) === 'au'
}

export function hasArcaneWarriorReplacementRule(feat: Feat5e) {
  return (
    isArcaneWarrior(feat.name, feat.source) &&
    getArcanaCastingFeatRule(feat)?.kind === 'choice' &&
    asArray(feat.entries).includes(
      'Whenever you gain a level, you can replace one of these cantrips with another Wizard cantrip.',
    )
  )
}

export function getWarlikeFamiliarSpellRule(feat: Feat5e) {
  if (!isWarlikeFamiliar(feat.name, feat.source) || feat.sourceIdentityConflict) return
  const [block, ...extra] = asArray(feat.additionalSpells).map(asObject)
  const [prerequisite, ...otherPrerequisites] = asArray(feat.prerequisite).map(asObject)
  const provider = asArray(prerequisite?.feat)
  const reference = 'battle familiar|au'
  const feature = asArray(feat.entries)
    .map(asObject)
    .filter(({ name }) => name === 'Battle Familiar')
  if (
    block &&
    !extra.length &&
    Object.keys(block).length === 2 &&
    block.ability === 'inherit' &&
    hasDailyPreparedSpell(block.prepared, reference) &&
    prerequisite &&
    !otherPrerequisites.length &&
    Object.keys(prerequisite).length === 2 &&
    prerequisite.level === 4 &&
    provider.length === 1 &&
    provider[0] === 'familiar friend|au' &&
    feature.length === 1 &&
    asArray(feature[0].entries).some(
      (entry) =>
        typeof entry === 'string' &&
        entry.includes('always have the {@spell Battle Familiar|AU}') &&
        entry.includes('cast it once without a spell slot') &&
        entry.includes('finish a {@variantrule Long Rest|XPHB}') &&
        entry.includes('using any spell slots you have of the appropriate level') &&
        entry.includes(
          'the one chosen for the Faithful Companion benefit of your Familiar Friend feat',
        ),
    )
  )
    return { reference, level: 2 }
}
