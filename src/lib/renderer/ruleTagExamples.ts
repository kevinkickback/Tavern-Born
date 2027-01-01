import { type RecursiveLookup, resolveRecursiveEntity } from '@/lib/renderer/recursiveTooltip'
import type { OriginSystem } from '@/types/character'

const ruleTagExamples = [
  ['Attack type', '{@atk mw}'],
  ['Attack bonus', '{@hit 5}'],
  ['Hit label', '{@h}'],
  ['Damage', '{@damage 1d6 + 2}'],
  ['Dice', '{@dice 1d4}'],
  ['Save DC', '{@dc 13}'],
  ['Recharge', '{@recharge 5}'],
] as const

const referenceExamples = [
  ['Condition', 'condition', 'conditions', 'prone', 'PHB', 'XPHB'],
  ['Spell', 'spell', 'spells', 'Guidance', 'PHB', 'XPHB'],
  ['Skill', 'skill', 'skills', 'Perception', 'PHB', 'XPHB'],
  ['Item', 'item', 'items', 'Potion of Healing', 'DMG', 'XDMG'],
  ['Creature', 'creature', 'creatures', 'Wolf', 'MM', 'XMM'],
] as const

export function getRuleTagExamples(originSystem: OriginSystem, lookup: RecursiveLookup) {
  const references = referenceExamples.map(([label, tag, collection, name, legacy, current]) => {
    const sources = originSystem === '2024' ? [current, legacy] : [legacy, current]
    const source = sources.find((id) =>
      resolveRecursiveEntity<unknown>(lookup[collection], name, id),
    )
    return [label, `{@${tag} ${name}|${source ?? sources[0]}}`] as const
  })
  return [
    ...ruleTagExamples,
    ...references,
    ['Bold', '{@b Important}'],
    ['Italic', '{@i Optional}'],
  ] as const
}
