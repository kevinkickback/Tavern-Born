import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import {
  getRevisedWeaponMasterRule,
  isRevisedWeaponMaster,
} from '@/lib/5etools/revisedWeaponMasterRules'
import { exactStartingItemUid, startingItemKey } from '@/lib/5etools/startingEquipmentIdentity'
import { isMundaneStartingItem } from '@/lib/5etools/startingItemCategory'
import { getItemTypeCodes, isSelectableEquipmentItem } from '@/lib/calculations/itemClassification'
import {
  getCurrentWeaponProficiencies,
  isProficientWithWeapon,
} from '@/lib/calculations/weaponProficiency'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Feat5e, Item5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getClassChoiceOptionKey } from './classChoiceIdentity'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatSetupOwners } from './featSetupOwners'
import { getPactWeaponProjections } from './pactWeapons'

export function getRevisedWeaponMasterPool(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (character.originSystem !== '2024' || !catalogs?.itemsBase?.length) return []
  const proficiencies = getCurrentWeaponProficiencies(character, catalogs.classes)
  const pactForms = new Set(
    getPactWeaponProjections(character, catalogs).flatMap(({ printing, proficient }) => {
      if (!proficient) return []
      const base =
        printing.magicVariantGenerated?.base ??
        findRevisedWeaponMasterChoice(
          typeof printing.baseItem === 'string' ? printing.baseItem : undefined,
          catalogs.itemsBase ?? [],
        ) ??
        printing
      return [startingItemKey(base)]
    }),
  )
  const counts = new Map<string, number>()
  for (const item of catalogs.itemsBase) {
    const key = startingItemKey(item)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return catalogs.itemsBase
    .filter(
      (item) =>
        !item.sourceIdentityConflict &&
        permitsClassRuleSource(character, item.source) &&
        counts.get(startingItemKey(item)) === 1 &&
        !!exactStartingItemUid(`${item.name}|${item.source}`) &&
        item.weapon &&
        isSelectableEquipmentItem(item) &&
        isMundaneStartingItem(item) &&
        ['simple', 'martial'].includes(norm(item.weaponCategory)) &&
        getItemTypeCodes(item.type).some((code) => code === 'M' || code === 'R') &&
        item.mastery?.length === 1 &&
        (isProficientWithWeapon(proficiencies, item) || pactForms.has(startingItemKey(item))),
    )
    .sort(
      (left, right) =>
        left.name.localeCompare(right.name) || left.source.localeCompare(right.source),
    )
}

export function findRevisedWeaponMasterChoice(
  reference: string | undefined,
  items: readonly Item5e[],
) {
  const weapon = reference && exactStartingItemUid(reference)
  if (!weapon) return
  const key = startingItemKey(weapon)
  const matches = items.filter((item) => startingItemKey(item) === key)
  return matches.length === 1 && !matches[0].sourceIdentityConflict ? matches[0] : undefined
}

export function getRevisedFeatWeaponMasteries(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const feats = catalogs?.featExpertiseFeats?.filter(isRevisedWeaponMaster) ?? []
  if (character.originSystem !== '2024' || feats.length !== 1) return new Set<string>()
  const [feat] = feats
  const rule = getRevisedWeaponMasterRule(feat)
  if (!rule || getTotalCharacterLevel(character) < rule.level) return new Set<string>()
  const choices = getRevisedWeaponMasterPool(character, catalogs)
  return new Set(
    getFeatSetupOwners(character, feats).flatMap((owner) => {
      const item = findRevisedWeaponMasterChoice(owner.options?.weaponMastery, choices)
      return item &&
        rule.from.includes(owner.options?.abilityScore ?? '') &&
        hasCurrentFeatCastingOwner(character, owner, {
          ...catalogs?.featOriginLookups,
          classChoiceFeatureCatalogs: catalogs,
        })
        ? [getClassChoiceOptionKey({ entityType: 'item', name: item.name, source: item.source })]
        : []
    }),
  )
}

export function validateRevisedWeaponMasterOption(
  feat: Feat5e,
  character: Character,
  reference: string | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getRevisedWeaponMasterRule(feat)
  return (
    !!rule &&
    getTotalCharacterLevel(character) >= rule.level &&
    !!findRevisedWeaponMasterChoice(reference, getRevisedWeaponMasterPool(character, catalogs))
  )
}
