import { getSpellReferenceKey, parseSpellReference } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject } from './parsers/shared'

const adeptRules = {
  'adept of the black robes|dsotdq': {
    variant: 'Nuitari',
    schools: 'E;N',
    trait: 'Ambitious Magic',
  },
  'adept of the red robes|dsotdq': {
    variant: 'Lunitari',
    schools: 'I;T',
    trait: 'Insightful Magic',
  },
  'adept of the white robes|dsotdq': {
    variant: 'Solinari',
    schools: 'A;D',
    trait: 'Protective Magic',
  },
} as const
const envoyKey = 'outlands envoy|sato'

function featKey(name?: string, source?: string) {
  return `${norm(name)}|${norm(source)}`
}

export function isInheritedFeatSpellPrinting(name?: string, source?: string) {
  const key = featKey(name, source)
  return key === envoyKey || Object.getOwnPropertyDescriptor(adeptRules, key) !== undefined
}

/** These authored printings inherit an existing feat's ability, including when their spell data
 * describes a stand-alone ability choice. Validate the exact prose and structured spell grants. */
export function getInheritedFeatSpellRule(feat: Feat5e) {
  const key = featKey(feat.name, feat.source)
  if (feat.sourceIdentityConflict || !isInheritedFeatSpellPrinting(feat.name, feat.source)) return
  const adept = adeptRules[key as keyof typeof adeptRules]
  const trait = adept?.trait ?? 'Crossroads Emissary'
  const [parentName, parentSource, variant] = adept
    ? ['Initiate of High Sorcery', 'DSotDQ', adept.variant]
    : ['Scion of the Outer Planes', 'SatO', 'The Outlands']
  const expected = `${norm(parentName)}|${norm(parentSource)}|${norm(parentName)} (${norm(variant)})`
  const [requirement, ...extraRequirements] = feat.prerequisite ?? []
  if (
    extraRequirements.length ||
    !requirement ||
    Object.keys(requirement).length !== 2 ||
    requirement.level !== 4 ||
    requirement.feat?.length !== 1 ||
    norm(requirement.feat[0]) !== expected
  )
    return
  const paragraphs = asArray(feat.entries)
    .map(asObject)
    .filter((entry) => entry.type === 'list')
    .flatMap((entry) => asArray(entry.items).map(asObject))
    .filter(({ name, type }) => type === 'item' && name === trait)
    .flatMap(({ entries }) => asArray(entries))
  const [paragraph] = paragraphs
  if (
    paragraphs.length !== 1 ||
    typeof paragraph !== 'string' ||
    !paragraph.includes('spellcasting ability is the one chosen when you gained') ||
    !paragraph.includes('finish a long rest') ||
    !paragraph.includes('using spell slots')
  )
    return
  const tags = splitInlineTagSegments(paragraph).flatMap(({ tag }) => (tag ? [tag] : []))
  const [entry, ...otherBlocks] = asArray(feat.additionalSpells).map(asObject)
  if (!entry || otherBlocks.length) return
  const innate = asObject(entry.innate)
  const always = asObject(innate._)
  const daily = asObject(always.daily)
  const spells = asArray(daily['1e'])
  if (
    Object.keys(innate).length !== 1 ||
    Object.keys(always).length !== 1 ||
    Object.keys(daily).length !== 1
  )
    return
  const parent = { name: parentName, source: parentSource, variant }
  if (adept) {
    const filter = `level=2|school=${adept.schools}`
    const [spell] = spells.map(asObject)
    if (
      Object.keys(entry).length !== 2 ||
      !entry.ability ||
      spells.length !== 1 ||
      spell.choose !== filter ||
      Object.keys(spell).length !== 1 ||
      !tags.some(({ name, fields }) => name === 'filter' && fields.slice(2).join('|') === filter) ||
      !tags.some(
        ({ name, fields }) =>
          name === 'feat' && featKey(fields[0], fields[1]) === featKey(parentName, parentSource),
      )
    )
      return
    return { kind: 'adept' as const, filter, parent }
  }
  const fixed = [
    { reference: 'misty step|phb', level: 2, freeCastIgnoresMaterial: false },
    { reference: 'tongues|phb', level: 3, freeCastIgnoresMaterial: true },
  ]
  const [ability, ...otherAbilities] = asArray(feat.ability).map(asObject)
  const scores = asObject(ability?.choose)
  const options = asArray(scores.from)
  if (
    Object.keys(entry).length !== 1 ||
    !ability ||
    otherAbilities.length > 0 ||
    Object.keys(ability).length !== 1 ||
    scores.amount !== 1 ||
    options.length !== 6 ||
    !['str', 'dex', 'con', 'int', 'wis', 'cha'].every((score) => options.includes(score)) ||
    spells.length !== fixed.length ||
    !spells.every(
      (spell, index) =>
        typeof spell === 'string' &&
        getSpellReferenceKey(spell, parseSpellReference(spell).source ?? 'PHB') ===
          fixed[index].reference,
    ) ||
    !paragraph.includes('Scion of the Outer Planes feat') ||
    !paragraph.includes('require no material components')
  )
    return
  return { kind: 'envoy' as const, fixed, parent, scores: options as string[] }
}
