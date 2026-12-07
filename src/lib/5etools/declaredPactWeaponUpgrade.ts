import type { OptionalFeatureLike } from '@/types/5etools'
import { exactStartingItemUid } from './startingEquipmentIdentity'

export function readDeclaredPactWeaponUpgrade(feature: OptionalFeatureLike) {
  if (
    feature.sourceIdentityConflict ||
    feature.featureType?.length !== 1 ||
    feature.featureType[0] !== 'EI' ||
    feature.prerequisite?.length !== 1 ||
    feature.prerequisite[0].pact !== 'Blade' ||
    feature.entries?.length !== 3 ||
    !feature.entries.every((entry) => typeof entry === 'string')
  )
    return
  const [focus, bonus, forms] = feature.entries as string[]
  const attackDamageBonus = bonus.match(
    /^In addition, the weapon gains a \+(\d+) bonus to its attack and damage rolls, unless it is a magic weapon that already has a bonus to those rolls\.$/,
  )?.[1]
  const allowed = forms.match(
    /^Finally, the weapon you conjure can be a ((?:\{@item [^}]+\}(?:, (?:or )?)?)+)\.$/,
  )?.[1]
  if (
    !attackDamageBonus ||
    !allowed ||
    !focus.includes('summon with your Pact of the Blade feature as a spellcasting focus')
  )
    return
  const weaponForms = [...allowed.matchAll(/\{@item ([^}]+)\}/g)].map(([, reference]) =>
    exactStartingItemUid(reference),
  )
  if (!weaponForms.length || !weaponForms.every((form) => !!form)) return
  return { bonus: Number(attackDamageBonus), weaponForms, focus: true }
}
