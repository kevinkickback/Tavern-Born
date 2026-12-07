import { readDeclaredPactWeaponUpgrade } from '@/lib/5etools/declaredPactWeaponUpgrade'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { exactStartingItemUid, startingItemKey } from '@/lib/5etools/startingEquipmentIdentity'
import { isMundaneStartingItem } from '@/lib/5etools/startingItemCategory'
import { isRevisedInvocationSelection } from '@/lib/5etools/warlockInvocationCantripSource'
import {
  getNormalizedItemTraits,
  isMagicWeaponPrinting,
  isSelectableEquipmentItem,
} from '@/lib/calculations/itemClassification'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Item5e } from '@/types/5etools'
import type {
  Character,
  CharacterClassChoiceOption,
  CharacterClassChoiceSelection,
  PactWeaponSelection,
} from '@/types/character'
import type { FeatOptionReplacement } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getClassChoiceFeatureId } from './classChoiceIdentity'
import { getEffectiveClassChoiceFeatureRoutes } from './effectiveClassChoiceFeatures'
import { getCurrentEldritchAdepts } from './eldritchAdept'
import { equipmentFromItem } from './equipmentFromItem'
import { getFeatSetupOwners } from './featSetupOwners'
import {
  CLASSIC_PACT_BOON_POOL,
  getCurrentPactBladeState,
  getCurrentPactBladeWeaponRule,
  isPactBladeOption,
  PACT_BLADE_NAME,
} from './warlockInvocationSource'

function nativePactOwnerId(
  selection: CharacterClassChoiceSelection,
  option: CharacterClassChoiceOption,
) {
  return `${getClassChoiceFeatureId(selection, option)}:${option.slotLevel}`
}

function featPactOwnerId(focusKey: string, gain?: FeatOptionReplacement) {
  const occurrence = gain
    ? JSON.stringify([gain.className, gain.classSource, gain.classLevel])
    : 'initial'
  return `feat:${focusKey}:${occurrence}`
}

function getSavedPactWeaponOwners(character: Character) {
  const native = (character.classChoiceSelections ?? []).flatMap((selection) => {
    const revised = isRevisedInvocationSelection(selection)
    if (!revised && selection.choiceId !== CLASSIC_PACT_BOON_POOL) return []
    return selection.selected.flatMap((option) =>
      isPactBladeOption(option, revised ? 'xphb' : 'phb') &&
      character.classProgression.some(
        (entry) =>
          norm(entry.name) === norm(selection.className) &&
          norm(entry.source) === norm(selection.classSource) &&
          entry.levels >= option.slotLevel,
      )
        ? [nativePactOwnerId(selection, option)]
        : [],
    )
  })
  const key = getSpellReferenceKey(PACT_BLADE_NAME, 'XPHB')
  const feat = getFeatSetupOwners(character, []).flatMap(({ focusKey, options }) => [
    ...(options?.optionalFeatures?.some((reference) => getSpellReferenceKey(reference) === key)
      ? [featPactOwnerId(focusKey)]
      : []),
    ...(options?.optionalFeatureReplacements ?? []).flatMap((gain) =>
      getSpellReferenceKey(gain.to) === key ? [featPactOwnerId(focusKey, gain)] : [],
    ),
  ])
  return new Set([...native, ...feat])
}

export function retainEarnedPactWeapons(before: Character, next: Character) {
  if (!next.pactWeapons?.length) return next.pactWeapons
  const previous = getSavedPactWeaponOwners(before)
  const current = getSavedPactWeaponOwners(next)
  const retained = next.pactWeapons.filter(
    ({ owner }) => !previous.has(owner) || current.has(owner),
  )
  return retained.length === next.pactWeapons.length ? next.pactWeapons : retained
}

export function getCurrentPactWeaponOwners(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (!catalogs) return []
  const featOwners = getCurrentEldritchAdepts(character, catalogs)
  const native = (character.classChoiceSelections ?? []).flatMap((selection) => {
    const revised = isRevisedInvocationSelection(selection)
    if (!revised && selection.choiceId !== CLASSIC_PACT_BOON_POOL) return []
    const pact = getCurrentPactBladeState(character, catalogs, revised ? 'xphb' : 'phb', {
      name: selection.className,
      source: selection.classSource,
    })
    if (!pact?.option || pact.selection !== selection) return []
    const upgrade = !revised
      ? getPactWeaponUpgrade(
          character,
          catalogs,
          selection.className,
          selection.classSource,
          featOwners,
        )
      : undefined
    return [
      {
        id: nativePactOwnerId(selection, pact.option),
        label: `${PACT_BLADE_NAME} · ${selection.className} (${selection.classSource})`,
        rule: pact.weaponRule,
        upgrade,
      },
    ]
  })
  const feat = featOwners.flatMap(({ owner, setup }) => {
    const [option] = setup?.picks ?? []
    if (
      !option ||
      !setup?.complete ||
      !isPactBladeOption({ ...option, entityType: 'optionalFeature' }, 'xphb')
    )
      return []
    const rule = getCurrentPactBladeWeaponRule(catalogs, 'xphb')
    if (!rule || !permitsClassRuleSource(character, 'xphb')) return []
    const gain = setup.appliedReplacements[setup.appliedReplacements.length - 1]
    return [
      {
        id: featPactOwnerId(owner.focusKey, gain),
        label: `${PACT_BLADE_NAME} · ${owner.label}`,
        rule,
        upgrade: undefined,
      },
    ]
  })
  return [...native, ...feat]
}

function getPactWeaponUpgrade(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs,
  className: string,
  classSource: string,
  featOwners: ReturnType<typeof getCurrentEldritchAdepts>,
) {
  const selected = new Set(
    getEffectiveClassChoiceFeatureRoutes(character, catalogs).selectedOptions.flatMap(
      ({ selection, option }) =>
        option.entityType === 'optionalFeature' &&
        option.source &&
        norm(selection.className) === norm(className) &&
        norm(selection.classSource) === norm(classSource)
          ? [startingItemKey({ name: option.name, source: option.source })]
          : [],
    ),
  )
  for (const { setup } of featOwners)
    for (const pick of setup?.picks ?? []) selected.add(startingItemKey(pick))
  const printed = (catalogs.optionalFeatures ?? [])
    .filter(
      (feature) =>
        feature.source &&
        selected.has(startingItemKey({ name: feature.name, source: feature.source })) &&
        permitsClassRuleSource(character, feature.source),
    )
    .flatMap((feature) => {
      const rule = readDeclaredPactWeaponUpgrade(feature)
      return rule ? [rule] : []
    })
  return printed.length === 1 ? printed[0] : undefined
}

type PactWeaponOwner = ReturnType<typeof getCurrentPactWeaponOwners>[number]

function currentWeapons(character: Character, items: readonly Item5e[]) {
  const candidates = new Map<string, Item5e | undefined>()
  for (const item of items) {
    const key = startingItemKey(item)
    if (!key) continue
    candidates.set(key, candidates.has(key) ? undefined : item)
  }
  return [...candidates.values()].filter(
    (item): item is Item5e =>
      !!item &&
      !item.sourceIdentityConflict &&
      !!item.dmg1 &&
      isSelectableEquipmentItem(item) &&
      getNormalizedItemTraits(item).isWeapon &&
      permitsClassRuleSource(character, item.source) &&
      getSourceCompatibility(item.source, character.originSystem).compatible,
  )
}

function getEligiblePactWeapons(
  character: Character,
  owner: PactWeaponOwner,
  catalogs: ClassChoiceFeatureCatalogs,
) {
  const { rule } = owner
  const extraForms = new Set(owner.upgrade?.weaponForms.map(startingItemKey))
  const forms = currentWeapons(character, catalogs.itemsBase ?? []).filter(
    (item) =>
      isMundaneStartingItem(item) &&
      (extraForms.has(startingItemKey(item)) ||
        (getNormalizedItemTraits(item).weaponRanges.includes('melee') &&
          (rule.martialOrSimple
            ? ['simple', 'martial'].includes(norm(item.weaponCategory))
            : norm(item.source) === norm(rule.source)))),
  )
  const enchantments = new Map(
    currentWeapons(character, catalogs.items ?? [])
      .filter((item) => {
        const rarity = norm(item.rarity)
        return (
          isMagicWeaponPrinting(item) &&
          (!rule.excludesArtifact || rarity !== 'artifact') &&
          (!rule.excludesSentient || !('sentient' in item && item.sentient === true))
        )
      })
      .map((item) => [startingItemKey(item), item]),
  )
  const bonds = character.equipment.flatMap((equipment) => {
    const printing =
      equipment.source &&
      enchantments.get(
        startingItemKey({
          name: equipment.name,
          source: equipment.source,
        }),
      )
    return printing &&
      equipment.quantity === 1 &&
      !equipment._unresolved &&
      character.equipment.filter(({ id }) => id === equipment.id).length === 1
      ? [{ equipment, printing }]
      : []
  })
  return { forms, bonds }
}

export function getPactWeaponOptions(
  character: Character,
  owner: PactWeaponOwner,
  catalogs: ClassChoiceFeatureCatalogs,
) {
  const { forms, bonds } = getEligiblePactWeapons(character, owner, catalogs)
  const reserved = new Set(
    getPactWeaponProjections(character, catalogs).flatMap(({ selection }) =>
      selection.kind === 'bonded' && selection.owner !== owner.id ? [selection.equipmentId] : [],
    ),
  )
  return { forms, bonds: bonds.filter(({ equipment }) => !reserved.has(equipment.id)) }
}

function resolveWeapon(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs,
  owner: PactWeaponOwner,
  selection: PactWeaponSelection,
) {
  const { rule } = owner
  const identity = exactStartingItemUid(selection.weapon)
  if (
    !identity ||
    (selection.usePactAbility && !rule.ability) ||
    (selection.damageType && !rule.damageTypes.includes(selection.damageType))
  )
    return
  const key = startingItemKey(identity)
  const { forms, bonds } = getEligiblePactWeapons(character, owner, catalogs)
  if (selection.kind === 'bonded') {
    if (selection.dismissed && !rule.canDismissBondedWeapon) return
    return bonds.find(
      ({ equipment, printing }) =>
        equipment.id === selection.equipmentId && startingItemKey(printing) === key,
    )
  }
  const printing = forms.find((item) => startingItemKey(item) === key)
  const id = `pact-weapon:${encodeURIComponent(JSON.stringify([owner.id, key]))}`
  return printing && !character.equipment.some((equipment) => equipment.id === id)
    ? { printing, equipment: { ...equipmentFromItem(printing, id), equipped: true } }
    : undefined
}

export function getPactWeaponProjections(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (!catalogs || !character.pactWeapons?.length) return []
  const saved = character.pactWeapons
  const projections = getCurrentPactWeaponOwners(character, catalogs).flatMap((owner) => {
    const rows = character.pactWeapons?.filter((selection) => selection.owner === owner.id)
    if (rows?.length !== 1) return []
    const selection = rows[0]
    const resolved = resolveWeapon(character, catalogs, owner, selection)
    const dismissed = selection.kind === 'bonded' && !!selection.dismissed
    return resolved
      ? [
          {
            ...resolved,
            owner,
            selection,
            dismissed,
            proficient:
              !dismissed && (!owner.rule.proficiencyWhileWielded || resolved.equipment.equipped),
            ability: selection.usePactAbility ? owner.rule.ability : undefined,
            damageType: selection.damageType,
            bonus:
              owner.upgrade &&
              [
                resolved.printing.bonusWeapon,
                resolved.printing.bonusWeaponAttack,
                resolved.printing.bonusWeaponDamage,
              ].every((value) => value === undefined)
                ? owner.upgrade.bonus
                : 0,
          },
        ]
      : []
  })
  // If a suspended bond returns after another bond was made, the later valid claim keeps the item.
  const byEquipment = new Map(
    projections
      .sort((left, right) => saved.indexOf(left.selection) - saved.indexOf(right.selection))
      .map((projection) => [projection.equipment.id, projection]),
  )
  return [...byEquipment.values()]
}

export function getPresentPactEquipment(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (!character.pactWeapons?.some((row) => row.kind === 'bonded' && row.dismissed))
    return character.equipment
  const dismissed = new Set(
    getPactWeaponProjections(character, catalogs).flatMap((projection) =>
      projection.dismissed ? [projection.equipment.id] : [],
    ),
  )
  return dismissed.size
    ? character.equipment.filter(({ id }) => !dismissed.has(id))
    : character.equipment
}

export function setPactWeaponSelection(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs,
  ownerId: string,
  expected: PactWeaponSelection | undefined,
  next: PactWeaponSelection | undefined,
): Pick<Character, 'pactWeapons'> {
  const saved = character.pactWeapons?.filter(({ owner }) => owner === ownerId) ?? []
  const revision = (value: PactWeaponSelection | undefined) =>
    value &&
    JSON.stringify([
      value.owner,
      value.kind,
      value.weapon,
      value.usePactAbility,
      value.damageType,
      value.kind === 'bonded' && value.equipmentId,
      value.kind === 'bonded' && value.dismissed,
    ])
  if (saved.length > 1 || revision(saved[0]) !== revision(expected))
    throw new RangeError('The saved pact weapon changed. Open the choice again.')
  if (next) {
    const owner = getCurrentPactWeaponOwners(character, catalogs).find(({ id }) => id === ownerId)
    const conflict =
      next.kind === 'bonded' &&
      getPactWeaponProjections(character, catalogs).some(
        ({ selection }) =>
          selection.kind === 'bonded' &&
          selection.owner !== ownerId &&
          selection.equipmentId === next.equipmentId,
      )
    if (
      next.owner !== ownerId ||
      !owner ||
      conflict ||
      !resolveWeapon(character, catalogs, owner, next)
    )
      throw new RangeError('Choose a weapon permitted by the current Pact of the Blade.')
  }
  return {
    pactWeapons: [
      ...(character.pactWeapons ?? []).filter(
        (row) =>
          row.owner !== ownerId &&
          (next?.kind !== 'bonded' ||
            row.kind !== 'bonded' ||
            row.equipmentId !== next.equipmentId),
      ),
      ...(next ? [next] : []),
    ],
  }
}
