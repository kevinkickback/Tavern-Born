import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import { getGenericToolKind, type ToolGenericKind } from '@/lib/character/toolProficiencyChoices'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import { asArray, asObject } from './parsers/shared'

const saves = ['str', 'dex', 'con', 'int', 'wis', 'cha']
const crafterTools = [
  "carpenter's tools",
  "leatherworker's tools",
  "mason's tools",
  "potter's tools",
  "smith's tools",
  "tinker's tools",
  "weaver's tools",
  "woodcarver's tools",
]
const toolChoices = new Map<string, { field: string; count: number; kind: ToolGenericKind }>([
  ['artificer initiate|tce', { field: 'anyArtisansTool', count: 1, kind: "artisan's tools" }],
  ['harper agent|frhof', { field: 'anyMusicalInstrument', count: 1, kind: 'musical instrument' }],
  ['musician|xphb', { field: 'anyMusicalInstrument', count: 3, kind: 'musical instrument' }],
  ['prodigy|xge', { field: 'any', count: 1, kind: 'tool' }],
])

function featKey(name?: string, source?: string) {
  return `${normalizeOwnerIdentity(name)}|${normalizeOwnerIdentity(source)}`
}

export function hasAuditedFeatProficiencyTarget({
  name,
  source,
}: {
  name: string
  source?: string
}) {
  const key = featKey(name, source)
  return (
    toolChoices.has(key) ||
    ['crafter|xphb', 'resilient|phb', 'resilient|xphb', 'weapon master|phb'].includes(key)
  )
}

function matchesNames(value: unknown, expected: readonly string[]) {
  const names = asArray(value)
  return names.length === expected.length && expected.every((name) => names.includes(name))
}

export function getFeatToolChoiceRule(feat: Feat5e) {
  if (feat.sourceIdentityConflict) return
  const key = featKey(feat.name, feat.source)
  const [block, ...other] = asArray(feat.toolProficiencies).map(asObject)
  if (!block || other.length) return
  if (hasDeclaredFeatMechanics(feat)) {
    const choices = Object.entries(block).flatMap(([field, value]) => {
      const kind = getGenericToolKind(field)
      const count = value === true ? 1 : value
      return kind &&
        typeof count === 'number' &&
        Number.isSafeInteger(count) &&
        count > 0 &&
        count <= 6
        ? [{ kind, count, names: undefined }]
        : []
    })
    if (choices.length === 1) return choices[0]
  }
  if (Object.keys(block).length !== 1) return
  const rule = toolChoices.get(key)
  if (rule && block[rule.field] === rule.count)
    return { count: rule.count, kind: rule.kind, names: undefined }
  const choose = asObject(block.choose)
  if (
    key === 'crafter|xphb' &&
    Object.keys(choose).length === 2 &&
    choose.count === 3 &&
    matchesNames(choose.from, crafterTools)
  )
    return { count: 3, kind: "artisan's tools" as const, names: crafterTools }
}

export function isResilientFeat({ name, source }: { name: string; source?: string }) {
  const key = featKey(name, source)
  return key === 'resilient|phb' || key === 'resilient|xphb'
}

export function getResilientFeatRule(feat: Feat5e) {
  if (!isResilientFeat(feat) || feat.sourceIdentityConflict) return
  const [ability, ...otherAbilities] = asArray(feat.ability).map(asObject)
  const [proficiency, ...otherSaves] = asArray(feat.savingThrowProficiencies).map(asObject)
  const increase = asObject(ability?.choose)
  const save = asObject(proficiency?.choose)
  if (
    !ability ||
    !proficiency ||
    otherAbilities.length ||
    otherSaves.length ||
    Object.keys(ability).length !== 1 ||
    Object.keys(proficiency).length !== 1 ||
    Object.keys(save).length !== 1 ||
    (increase.amount ?? 1) !== 1 ||
    Object.keys(increase).some((key) => !['from', 'amount', 'entry'].includes(key)) ||
    !matchesNames(increase.from, saves) ||
    !matchesNames(save.from, saves)
  )
    return
  return { from: saves, requiresNewSave: featKey(feat.name, feat.source) === 'resilient|xphb' }
}

export function getWeaponMasterFeatRule(feat: Feat5e) {
  if (!isClassicWeaponMaster(feat) || feat.sourceIdentityConflict) return
  const [block, ...other] = asArray(feat.weaponProficiencies).map(asObject)
  const choose = asObject(block?.choose)
  const [ability, ...extraAbilities] = asArray(feat.ability).map(asObject)
  const increase = asObject(ability?.choose)
  const from = ['str', 'dex']
  if (
    block &&
    Object.keys(block).length === 1 &&
    !other.length &&
    Object.keys(choose).length === 2 &&
    choose.count === 4 &&
    choose.fromFilter === 'type=martial weapon;mundane weapon|miscellaneous=mundane' &&
    ability &&
    Object.keys(ability).length === 1 &&
    !extraAbilities.length &&
    Object.keys(increase).length === 2 &&
    increase.amount === 1 &&
    matchesNames(increase.from, from)
  )
    return { count: 4, from }
}

export function isClassicWeaponMaster({ name, source }: { name: string; source?: string }) {
  return featKey(name, source) === 'weapon master|phb'
}
