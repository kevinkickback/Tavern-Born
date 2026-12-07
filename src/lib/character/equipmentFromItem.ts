import { resolveArmorType } from '@/lib/calculations/armorClass'
import type { Item5e } from '@/types/5etools'
import type { Equipment } from '@/types/character'

export function equipmentFromItem(item: Item5e, id: string): Equipment {
  const armorType = resolveArmorType(item.type ?? '')
  return {
    id,
    name: item.name,
    type: item.type ?? 'G',
    quantity: 1,
    equipped: false,
    attuned: false,
    description: '',
    weight: item.weight,
    value: item.value,
    rarity: item.rarity,
    reqAttune: Boolean(item.reqAttune),
    ac: item.ac,
    armorType: armorType === 'none' ? undefined : armorType,
    weaponCategory: item.weaponCategory,
    dmg1: item.dmg1,
    dmg2: item.dmg2,
    dmgType: item.dmgType,
    properties: item.property,
    range: item.range,
    source: item.source,
    wondrous: item.wondrous,
    tattoo: item.tattoo,
    focus: item.focus,
  }
}
