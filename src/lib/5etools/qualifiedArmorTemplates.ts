import { getFeatureSourceDigest } from './featureSourceAudit'

type Row = Record<string, unknown>

// Exact printings audited for concrete inventory. Eligibility and names come from their data.
const classicMarker: Readonly<Record<string, readonly string[]>> = {
  BMT: [
    'Antimagic Armor',
    'Armor of Fungal Spores',
    'Armor of the Fallen',
    'Armor of Weightlessness',
    'Clockwork Armor',
    'Feywrought Armor',
    'Gloomwrought Armor',
  ],
  BGG: ['Armor of Safeguarding', 'Zephyr Armor'],
  DitLCoT: ['Demon Skin'],
  MM: ['Drow +1 Armor', 'Drow +2 Armor', 'Drow +3 Armor'],
  EGW: ['Last Stand Armor'],
  ERLW: ['Living Armor'],
  VGM: ['Mind Carapace Armor'],
  GGR: ['Mizzium Armor'],
}
const revisedMarker: Readonly<Record<string, readonly string[]>> = {
  XDMG: [
    ...['Bludgeoning', 'Piercing', 'Slashing'].map((type) => `Armor of Vulnerability (${type})`),
    'Demon Armor',
    'Dwarven Plate',
    'Efreeti Chain',
    'Elven Chain',
    'Plate Armor of Etherealness (*)',
    'Enspelled Armor (Cantrip)',
    ...Array.from({ length: 8 }, (_, level) => `Enspelled Armor (Level ${level + 1})`),
  ],
  AU: [
    'Regal Breastplate of the Tyrant (*)',
    'Subjugating Breastplate of the Tyrant (*)',
    'Tramontane Armor',
  ],
  AUD: ['Spell-Fueling Armor'],
}

const fields = new Set([
  'reqAttune',
  'reqAttuneTags',
  'attachedSpells',
  'charges',
  'recharge',
  'rechargeAmount',
  'spellScrollLevel',
  'curse',
  'resist',
  'immune',
  'vulnerable',
  'grantsLanguage',
  'grantsProficiency',
  'bonusWeapon',
  'hasRefs',
  'propertyAdd',
  'modifySpeed',
])
const swimFields = new Set(['modifySpeed', 'reqAttune'])
const ruidiumSwimFields = new Set([...swimFields, 'resist'])
const object = (value: unknown): Row | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : undefined
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string' && !!entry.trim())
const affix = (value: unknown) =>
  value === undefined || (typeof value === 'string' && !!value.trim() && !value.includes('|'))
const fixedBonus = (value: unknown) =>
  value === undefined || (typeof value === 'string' && /^\+[123]$/.test(value))

function hasArmorOnlyRequirements(requires: unknown): boolean {
  return (
    Array.isArray(requires) &&
    requires.length > 0 &&
    requires.every((value) => {
      const row = object(value)
      return (
        row !== undefined &&
        (row.armor === true ||
          (typeof row.type === 'string' && /^(?:LA|MA|HA)(?:\|XPHB)?$/.test(row.type)))
      )
    })
  )
}

function hasStructuredSwimRule(inherited: Row): boolean {
  const speed = object(inherited.modifySpeed)
  const equal = object(speed?.equal)
  return (
    speed !== undefined &&
    Object.keys(speed).length === 1 &&
    equal !== undefined &&
    Object.keys(equal).length === 1 &&
    equal.swim === 'walk'
  )
}

// Speed metadata describes the relation. The entry must establish that wearing enables it.
function hasPassiveSwimRule(entries: unknown): boolean {
  if (!Array.isArray(entries)) return false
  const [intro, benefits] = entries
  if (typeof intro !== 'string') return false
  if (entries.length === 1) {
    const rule =
      /^While wearing this armor, you (?:have|gain) a swim(?:ming)? speed equal to your walking speed\.(.*)$/.exec(
        intro,
      )
    if (!rule) return false
    // 2014 Mariner's prints its independent surface-rise benefit in the same paragraph.
    return (
      rule[1] === '' ||
      /^ In addition, whenever you start your turn underwater with 0 hit points, the armor causes you to rise \d+ feet toward the surface\. The armor is decorated with fish and shell motifs\.$/.test(
        rule[1],
      )
    )
  }
  const list = object(benefits)
  return (
    entries.length === 2 &&
    intro === 'While you wear this armor, you gain the following benefits:' &&
    list?.type === 'list' &&
    Object.keys(list).length === 2 &&
    Array.isArray(list.items) &&
    list.items.length === 1 &&
    list.items[0] === 'You gain a swimming speed equal to your walking speed.'
  )
}

export function qualifyArmorTemplate(definition: Row) {
  const name = String(definition.name)
  const source = String(definition.source)
  const inherited = object(definition.inherits) ?? {}
  const classic = Array.isArray(classicMarker[source]) && classicMarker[source].includes(name)
  const revisedMariner = source === 'XDMG' && name === "Mariner's Armor"
  const ruidium = source === 'CRCotN' && name === 'Ruidium Armor'
  const revised =
    revisedMariner || (Array.isArray(revisedMarker[source]) && revisedMarker[source].includes(name))
  const requiresArmor = hasArmorOnlyRequirements(definition.requires)
  // This printing mixes passive speed with independently audited AC and resistance.
  const ruidiumRules =
    ruidium &&
    getFeatureSourceDigest(
      [inherited.entries, inherited.reqAttune, inherited.resist, inherited.bonusAc],
      false,
    ) === 'e35f6d36d3f9b1c566f5dbbe24f912c61cb8cfc16d1d663d85c11085949f8666'
  const structuredSwim =
    requiresArmor &&
    hasStructuredSwimRule(inherited) &&
    (ruidium ? ruidiumRules : hasPassiveSwimRule(inherited.entries))
  const type = classic || ruidium ? 'GV|DMG' : revised ? 'GV|XDMG' : definition.type
  if (!classic && !revised && !ruidium && !structuredSwim) return undefined
  if (type !== 'GV|DMG' && type !== 'GV|XDMG') return undefined
  // Revised Mariner's expresses the speed relation exclusively in its rule text.
  const swimFromProse =
    revisedMariner &&
    requiresArmor &&
    inherited.modifySpeed === undefined &&
    Array.isArray(inherited.entries) &&
    getFeatureSourceDigest(inherited.entries, false) ===
      'cee7b4a9c6121992f2d4d9a30fe3951f16de8cf87e6467ffe78f69cc82863a84'
  const swim = structuredSwim || swimFromProse
  const swimOnly = swim && !ruidium
  const properties = inherited.propertyAdd
  const valid =
    definition.type === type &&
    (source === 'DMG'
      ? definition.edition === 'classic'
      : classic || revised || ruidium
        ? definition.edition === undefined
        : type !== 'GV|XDMG' || definition.edition !== 'classic') &&
    affix(inherited.namePrefix) &&
    affix(inherited.nameSuffix) &&
    !!(inherited.namePrefix || inherited.nameSuffix) &&
    fixedBonus(inherited.bonusAc) &&
    (!swimOnly || inherited.bonusAc === undefined) &&
    fixedBonus(inherited.bonusWeapon) &&
    inherited.strength === undefined &&
    (inherited.stealth === undefined || inherited.stealth === false) &&
    (inherited.reqAttune === undefined ||
      inherited.reqAttune === true ||
      (!swimOnly && typeof inherited.reqAttune === 'string' && !!inherited.reqAttune.trim())) &&
    (inherited.grantsProficiency === undefined || inherited.grantsProficiency === true) &&
    ['resist', 'immune'].every(
      (field) => inherited[field] === undefined || strings(inherited[field]),
    ) &&
    (properties === undefined || strings(properties)) &&
    (swim || (!revisedMariner && !ruidium && inherited.modifySpeed === undefined))
  return {
    valid,
    fields: ruidium ? ruidiumSwimFields : swimOnly ? swimFields : fields,
    swim,
    swimFromProse,
    manualAc: classic && source === 'MM',
    properties: strings(properties) ? properties : undefined,
  }
}
