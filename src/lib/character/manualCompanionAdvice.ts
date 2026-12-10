import { getCreatureChallengeRatingValue } from '@/lib/5etools/creatureStatBlock'
import { buildSuppressedKeys } from '@/lib/5etools/reprints'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getItemTypeCodes } from '@/lib/calculations/itemClassification'
import {
  getEffectiveRaceSize,
  getRaceSizeOptions,
  RACE_SIZE_LABELS,
} from '@/lib/calculations/raceUtils'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Creature5e } from '@/types/5etools'
import type { CharacterCustomCompanion, OriginSystem, RaceSize } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import {
  companionCreatureKey,
  type getManualCompanionStatBlockOptions,
  resolveCompanionCreature,
} from './companionBestiary'
import { getCompanionPreset } from './companionPresets'
import { isDeclaredCompanionForm, isPactOfTheChainFamiliarForm } from './companionSpellSheets'

type StatBlockOption = ReturnType<typeof getManualCompanionStatBlockOptions>[number]
const sizes: readonly RaceSize[] = ['T', 'S', 'M', 'L', 'H', 'G']
const coreMountSources = new Map([
  ['PHB', 'MM'],
  ['XPHB', 'XMM'],
])
const bundledMounts = new Set(
  (['2014', '2024'] as const).flatMap((edition) =>
    (['riding-horse', 'warhorse', 'pony', 'mule'] as const).map((kind) =>
      companionCreatureKey(getCompanionPreset(`${edition}:${kind}`).creature),
    ),
  ),
)
// The MM and XMM descriptions explicitly present these flyers as steeds.
const flyingMounts = ['MM', 'XMM'].flatMap((source) =>
  ['Griffon', 'Hippogriff', 'Pegasus'].map((name) => companionCreatureKey({ name, source })),
)

export function getManualCompanionRiderSize({
  character,
  raceResolution,
}: CharacterCalculationContext) {
  const { mergedRace, parentRace, subraceData } = raceResolution
  // A parent alone cannot speak for a missing subrace, but an explicit saved choice still can.
  const resolved = !!parentRace && (!character.subrace || !!subraceData)
  const effective = getEffectiveRaceSize(
    resolved ? mergedRace : undefined,
    character.raceSize,
    resolved,
  )
  return sizes.find((size) => size === effective)
}

export function getMountSizeFit(rider: RaceSize | undefined, mountSizes: readonly string[]) {
  const allowed = getRaceSizeOptions({ size: [...mountSizes] })
  if (!rider || !allowed.length) return 'unknown'
  const largerCount = allowed.filter((size) => sizes.indexOf(size) > sizes.indexOf(rider)).length
  return largerCount === allowed.length ? 'fits' : largerCount ? 'size-choice' : 'too-small'
}

export function getManualMountWarning(
  companion: Pick<CharacterCustomCompanion, 'companionType' | 'size' | 'spellSetup'>,
  rider: RaceSize | undefined,
) {
  if (
    companion.companionType !== 'mount' ||
    companion.spellSetup ||
    !rider ||
    getMountSizeFit(rider, [companion.size]) !== 'too-small'
  )
    return
  return `This mount is ${RACE_SIZE_LABELS[companion.size]} and the rider is ${RACE_SIZE_LABELS[rider]}. A mount must be at least one size larger than its rider.`
}

function isSingleBeast(creature: Creature5e) {
  return typeof creature.type === 'string'
    ? creature.type === 'beast'
    : creature.type?.type === 'beast' && !creature.type.swarmSize
}

export function getAdvisedCompanionStatBlocks(
  options: readonly StatBlockOption[],
  {
    type,
    rider,
    edition,
    catalogs,
    sizeOverrides,
  }: {
    type: CharacterCustomCompanion['companionType']
    rider: RaceSize | undefined
    edition: OriginSystem
    catalogs?: ClassChoiceFeatureCatalogs
    sizeOverrides?: CharacterCustomCompanion['formEdits']
  },
) {
  const coreSource = edition === '2014' ? 'phb' : 'xphb'
  const findFamiliar = catalogs?.spells?.filter(
    (spell) => getSpellReferenceKey(spell.name, spell.source) === `find familiar|${coreSource}`,
  )
  const [familiar] = findFamiliar?.length === 1 ? findFamiliar : []
  const familiarDeclaration =
    familiar &&
    !familiar.sourceIdentityConflict &&
    !('_copy' in familiar) &&
    familiar.entries?.some((entry) => typeof entry === 'string' && entry.includes('{@creature '))
      ? familiar
      : undefined
  const mountKeys = new Set([...bundledMounts, ...flyingMounts])
  const steedSpells =
    type === 'mount'
      ? (catalogs?.spells?.filter(
          (spell) =>
            ['find steed|phb', 'find greater steed|xge'].includes(
              getSpellReferenceKey(spell.name, spell.source),
            ) &&
            !spell.sourceIdentityConflict &&
            !('_copy' in spell),
        ) ?? [])
      : []
  if (type === 'mount') {
    for (const item of catalogs?.items ?? []) {
      const source = coreMountSources.get(item.source)
      if (
        source &&
        getItemTypeCodes(item.type).includes('MNT') &&
        !item.sourceIdentityConflict &&
        !('_copy' in item)
      )
        mountKeys.add(companionCreatureKey({ name: item.name, source }))
    }
  }

  const choices = options.map((option) => ({
    option,
    creature: option.preset
      ? getCompanionPreset(option.preset).creature
      : resolveCompanionCreature(option.bestiary, catalogs?.creatures),
  }))
  const replacedByRevisedManual =
    edition === '2024'
      ? buildSuppressedKeys(
          choices.flatMap(({ option, creature }) =>
            creature && (!option.preset || !resolveCompanionCreature(creature, catalogs?.creatures))
              ? [creature]
              : [],
          ),
          new Set(['XMM']),
        )
      : undefined

  return choices.map(({ option, creature }) => {
    if (!creature) return { ...option, recommended: true }
    const matchesEdition = option.preset
      ? option.preset.startsWith(`${edition}:`)
      : edition === '2014'
        ? getSourceCompatibility(creature.source, edition).compatible
        : !replacedByRevisedManual?.has(`${creature.name.trim()}|${creature.source.trim()}`)
    if (type === 'mount') {
      const savedSize = sizeOverrides?.[option.value]?.size
      const fit = getMountSizeFit(rider, savedSize ? [savedSize] : (creature.size ?? []))
      const conventional =
        mountKeys.has(companionCreatureKey(creature)) ||
        steedSpells.some((spell) => isDeclaredCompanionForm(spell, creature))
      return {
        ...option,
        recommended: matchesEdition && conventional && fit !== 'too-small',
        hint:
          fit === 'size-choice'
            ? 'Choose a larger size'
            : fit === 'too-small'
              ? 'Too small for this rider'
              : undefined,
      }
    }
    const creatureType = typeof creature.type === 'string' ? creature.type : creature.type?.type
    const recommended =
      type === 'familiar'
        ? isPactOfTheChainFamiliarForm(edition === '2024', creature) ||
          (familiarDeclaration
            ? isDeclaredCompanionForm(familiarDeclaration, creature)
            : isSingleBeast(creature) &&
              (edition === '2024' || creature.size?.includes('T')) &&
              getCreatureChallengeRatingValue(creature.cr) === 0)
        : type === 'pet'
          ? isSingleBeast(creature)
          : type === 'follower' || type === 'hireling'
            ? creatureType === 'humanoid'
            : true
    return { ...option, recommended: matchesEdition && recommended === true }
  })
}
