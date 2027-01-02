import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import { toAbilityName } from '@/lib/calculations/abilityNames'
import {
  getFeatOptionOwnerKey,
  getFeatOptionSourceTag,
  isSameFeatOptionSource,
} from '@/lib/character/commands/featCommandIdentity'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { SELECTED_FEAT_ABILITY_BONUS } from '@/lib/featGrants'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getEffectiveSources } from '@/lib/sourceCompatibility'
import type { Feat5e, SourceBook } from '@/types/5etools'
import type { AbilityName, Character, FeatOptionSelections } from '@/types/character'
import { getHomebrewSpellSetup } from './homebrewSpellSelections'

export function isHomebrewFeatEnabled(
  character: Character,
  source: string,
  sourceCatalog?: readonly SourceBook[],
) {
  const key = normalizeOwnerIdentity(source)
  return getEffectiveSources(
    character.allowedSources ?? [],
    character.originSystem,
    sourceCatalog,
  ).some((allowed) => normalizeOwnerIdentity(allowed) === key)
}

export function getHomebrewFeatAbilityChoice(feat: Feat5e, selection: string | undefined) {
  const ability = selection ? toAbilityName(selection) : null
  const choice = feat.ability?.[0]?.choose
  return ability && choice?.from.some((option) => toAbilityName(option) === ability)
    ? { ability, value: choice.amount ?? SELECTED_FEAT_ABILITY_BONUS }
    : undefined
}

/** A retained exact-owned materialization cannot outlive its current ability declaration. */
export function isCurrentFeatAbilityBonus(
  feat: Feat5e | undefined,
  options: FeatOptionSelections | undefined,
  record: { ability: string; value: number },
) {
  const ability = toAbilityName(record.ability)
  const block = feat?.ability?.[0]
  if (
    !ability ||
    !block ||
    feat?.ability?.length !== 1 ||
    !Number.isInteger(record.value) ||
    (block.max !== undefined && (!Number.isInteger(block.max) || block.max <= 0))
  )
    return false
  if (block.choose) {
    const choice = block.choose
    if (
      !Array.isArray(choice.from) ||
      !choice.from.every((name) => typeof name === 'string') ||
      (choice.count !== undefined && choice.count !== 1) ||
      (choice.amount !== undefined && (!Number.isInteger(choice.amount) || choice.amount <= 0))
    )
      return false
    const current = getHomebrewFeatAbilityChoice(feat, options?.abilityScore)
    return current?.ability === ability && current.value === record.value
  }
  return Object.entries(block).some(
    ([name, value]) =>
      toAbilityName(name) === ability && typeof value === 'number' && value === record.value,
  )
}

export function getHomebrewFeatAbilityBonuses(
  character: Character,
  currentFeats: readonly Feat5e[],
  sourceCatalog?: readonly SourceBook[],
  ownerAvailable?: (owner: ReturnType<typeof getFeatSetupOwners>[number]) => boolean,
) {
  if (!currentFeats.some((feat) => hasDeclaredFeatMechanics(feat) && feat.ability?.length))
    return []
  const bonuses: { ability: AbilityName; value: number; maximum?: number }[] = []
  const seen = new Set<string>()
  for (const ownerRecord of getFeatSetupOwners(character, currentFeats)) {
    const { data, target, options } = ownerRecord
    const block = data?.ability?.[0]
    if (
      !hasDeclaredFeatMechanics(data) ||
      !block ||
      data.sourceIdentityConflict ||
      !isHomebrewFeatEnabled(character, data.source, sourceCatalog)
    )
      continue
    if (!data.installedHomebrew && !ownerAvailable?.(ownerRecord)) continue
    const spellIntent =
      !!options?.homebrewSpellSelections ||
      (!!data.additionalSpells && !!options?.deriveGrantsFromHomebrew)
    const spellSetup = spellIntent && options ? getHomebrewSpellSetup(data, options) : undefined
    if (spellIntent && (!spellSetup || !ownerAvailable?.(ownerRecord))) continue
    const abilitySelection =
      spellSetup?.options.abilityScore ??
      (!options?.homebrewSpellSelections ? options?.abilityScore : undefined)
    const owner = JSON.stringify([getFeatSelectionKey(target), getFeatOptionOwnerKey(target)])
    if (seen.has(owner)) continue
    seen.add(owner)
    if (block.choose) {
      const choice = options?.deriveAbilityFromHomebrew
        ? getHomebrewFeatAbilityChoice(data, abilitySelection)
        : undefined
      if (choice) bonuses.push({ ...choice, maximum: block.max })
    } else {
      for (const [key, value] of Object.entries(block)) {
        const ability = toAbilityName(key)
        if (ability && typeof value === 'number') {
          const alreadyMaterialized =
            !data.installedHomebrew &&
            character.provenance.abilityBonuses.some(
              (record) =>
                record.ability === ability &&
                isSameFeatOptionSource(record.sourceTag, getFeatOptionSourceTag(target)),
            )
          if (!alreadyMaterialized) bonuses.push({ ability, value, maximum: block.max })
        }
      }
    }
  }
  return bonuses
}
