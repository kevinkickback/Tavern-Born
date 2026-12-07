import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import {
  getFeatToolChoiceRule,
  getResilientFeatRule,
  getWeaponMasterFeatRule,
  isResilientFeat,
} from '@/lib/5etools/featProficiencyRules'
import { exactStartingItemUid, startingItemKey } from '@/lib/5etools/startingEquipmentIdentity'
import { isMundaneStartingItem } from '@/lib/5etools/startingItemCategory'
import { toAbilityName } from '@/lib/calculations/abilityNames'
import { getItemTypeCodes, isSelectableEquipmentItem } from '@/lib/calculations/itemClassification'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import {
  type FeatOptionTarget,
  getFeatOptionSourceTag,
  isSameFeatOptionSource,
} from './commands/featCommandIdentity'
import { getSkilledToolPool } from './featSkillSelections'
import { buildToolSubtypeOptionsByKind, type ToolProficiencyPools } from './toolProficiencyChoices'

function weaponReferenceKey(value: string) {
  const item = exactStartingItemUid(value)
  return item && startingItemKey(item)
}

export function getResilientSaveGrant(
  character: Character,
  target: FeatOptionTarget,
  abilityScore?: string,
) {
  const ability = abilityScore && toAbilityName(abilityScore)
  return (
    !!ability &&
    isResilientFeat(target) &&
    character.provenance.proficiencies.savingThrows[ability]?.some(
      (tag) =>
        tag.grantType === 'choice' && isSameFeatOptionSource(tag, getFeatOptionSourceTag(target)),
    )
  )
}

export function getFeatProficiencyPickerPools(
  feat: Feat5e,
  effective?: Character | null,
  target?: FeatOptionTarget,
  previous?: FeatOptionSelections,
  lookups?: EntityLookupSet,
  concreteTools?: ToolProficiencyPools,
) {
  const toolRule = getFeatToolChoiceRule(feat)
  const weaponRule = getWeaponMasterFeatRule(feat)
  const saveRule = getResilientFeatRule(feat)
  const items = lookups?.startingEquipmentItems ?? []
  let tools: string[] | undefined
  if (toolRule) {
    const catalog =
      concreteTools ??
      buildToolSubtypeOptionsByKind({
        items: items.filter((item) => !item.sourceIdentityConflict),
      })
    const known = new Set(effective?.proficiencies.tools.map(normalizeKey) ?? [])
    const retained = previous?.tools ?? []
    const names = toolRule.names && new Set(toolRule.names.map(normalizeKey))
    const legal = catalog[toolRule.kind].filter((name) => !names || names.has(normalizeKey(name)))
    const candidates =
      toolRule.kind === 'tool' && effective?.originSystem === '2014'
        ? getSkilledToolPool('PHB', legal)
        : legal
    tools = [
      ...new Map(
        [...candidates.filter((name) => !known.has(normalizeKey(name))), ...retained].map(
          (name) => [normalizeKey(name), name],
        ),
      ).values(),
    ]
  }
  let weapons: string[] | undefined
  if (weaponRule) {
    const candidates = items.flatMap((item) =>
      !item.sourceIdentityConflict &&
      item.weapon &&
      isSelectableEquipmentItem(item) &&
      isMundaneStartingItem(item) &&
      ['simple', 'martial'].includes(normalizeOwnerIdentity(item.weaponCategory)) &&
      getItemTypeCodes(item.type).some((code) => code === 'M' || code === 'R')
        ? [`${item.name}|${item.source}`]
        : [],
    )
    weapons = [
      ...new Map(
        [...candidates, ...(previous?.weapons ?? [])].flatMap((reference) => {
          const key = weaponReferenceKey(reference)
          return key ? [[key, reference] as const] : []
        }),
      ).values(),
    ].sort((a, b) => a.localeCompare(b))
  }
  const proficientSaves = new Set(effective?.proficiencies.savingThrows.map(toAbilityName))
  const abilities =
    saveRule?.from.filter(
      (abbr) =>
        !saveRule.requiresNewSave ||
        !proficientSaves.has(toAbilityName(abbr)) ||
        !!(
          effective &&
          target &&
          toAbilityName(previous?.abilityScore ?? '') === toAbilityName(abbr) &&
          getResilientSaveGrant(effective, target, previous?.abilityScore)
        ),
    ) ?? weaponRule?.from
  return { toolRule, weaponRule, saveRule, tools, weapons, abilities }
}

export function validateFeatProficiencySelections(
  pools: ReturnType<typeof getFeatProficiencyPickerPools>,
  selections: FeatOptionSelections,
) {
  const { toolRule, weaponRule, saveRule, tools, weapons, abilities } = pools
  if (toolRule) {
    const eligible = new Set(tools?.map(normalizeKey))
    const selected = (selections.tools ?? []).map(normalizeKey)
    if (
      selected.length !== toolRule.count ||
      new Set(selected).size !== toolRule.count ||
      selected.some((name) => !name || !eligible.has(name))
    )
      return false
  }
  if (weaponRule) {
    const eligible = new Set(weapons?.map(weaponReferenceKey))
    const selected = selections.weapons ?? []
    if (
      selected.length !== weaponRule.count ||
      new Set(selected.map(normalizeKey)).size !== weaponRule.count ||
      selected.some(
        (name) => !exactStartingItemUid(name) || !eligible.has(weaponReferenceKey(name)),
      )
    )
      return false
  }
  return (
    (!saveRule && !weaponRule) ||
    !!(
      selections.abilityScore &&
      abilities?.some(
        (choice) => toAbilityName(choice) === toAbilityName(selections.abilityScore ?? ''),
      )
    )
  )
}
