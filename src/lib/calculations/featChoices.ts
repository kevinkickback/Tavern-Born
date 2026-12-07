import { getBackgroundFeatChoice } from '@/lib/5etools/backgroundRuleNormalization'
import { getRevisedHumanFeatGrant } from '@/lib/5etools/revisedHumanFeatRules'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import {
  getExactFeatOptionKey,
  getFeatSelectionKey,
  hasExactFeatOptions,
  isExactOriginFeatChoice,
  isMixedOriginFeatChoice,
  isSourceDerivedBackgroundFeatSlot,
} from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import {
  getSavedRevisedHumanFeat,
  isRevisedHumanFeatAddress,
  isRevisedHumanFeatChoice,
} from '@/lib/provenance/revisedHumanFeatIdentity'
import type { ChoiceRecord } from '@/lib/provenance/types'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Background5e, Feat5e, Race5e } from '@/types/5etools'
import type { Character } from '@/types/character'

/** Keep saved exact selections available for confirmation when their catalog is missing. */
export function buildFeatModalFeats<T extends { name: string; source?: string }>({
  availableFeats,
  selectedFeats,
  createFallback,
}: {
  availableFeats: T[]
  selectedFeats: Array<{ name: string; source?: string }>
  createFallback: (selected: { name: string; source?: string }) => T
}): T[] {
  const availableIds = new Set(availableFeats.map(getFeatSelectionKey))
  const selectedNotInList = selectedFeats
    .filter((feat) => !availableIds.has(getFeatSelectionKey(feat)))
    .map(createFallback)
  return [...availableFeats, ...selectedNotInList]
}

export interface FeatChoicePoolResolution {
  eligibleFeats: Feat5e[]
  initialFilters?: Record<string, Set<string>>
  exactOptionPool?: string[]
}

function excludeTakenHumanFeat(
  resolution: FeatChoicePoolResolution,
  choice: ChoiceRecord,
  character: Pick<Character, 'originSystem' | 'provenance'>,
): FeatChoicePoolResolution {
  if (character.originSystem !== '2024' || choice.sourceTag.sourceType !== 'background')
    return resolution
  const human = getSavedRevisedHumanFeat(character.provenance)
  if (!human) return resolution
  const retained = new Set(choice.selectedRefs?.map(getFeatSelectionKey))
  const eligibleFeats = resolution.eligibleFeats.filter(
    (feat) =>
      feat.repeatable === true ||
      retained.has(getFeatSelectionKey(feat)) ||
      normalizeOwnerIdentity(feat.name) !== normalizeOwnerIdentity(human.name),
  )
  return { ...resolution, eligibleFeats, exactOptionPool: eligibleFeats.map(getExactFeatOptionKey) }
}

export function resolveCurrentOriginFeatChoicePool(
  feats: Feat5e[],
  choice: ChoiceRecord,
  character: Pick<Character, 'background' | 'backgroundSource' | 'originSystem' | 'provenance'> &
    Partial<
      Pick<
        Character,
        | 'race'
        | 'raceSource'
        | 'subrace'
        | 'feats'
        | 'specialFeats'
        | 'classFeatChoices'
        | 'classProgression'
        | 'fixedFeatOptions'
      >
    >,
  backgrounds: readonly Background5e[],
  races: readonly Race5e[] = [],
): FeatChoicePoolResolution {
  if (isRevisedHumanFeatAddress(choice)) {
    const source = normalizeOwnerIdentity(choice.sourceTag.sourceRef)
    const currentRace = races.filter(
      ({ name, source: printing }) =>
        normalizeOwnerIdentity(name) === 'human' && normalizeOwnerIdentity(printing) === source,
    )
    if (
      character.originSystem !== '2024' ||
      character.subrace ||
      normalizeOwnerIdentity(character.race) !== 'human' ||
      normalizeOwnerIdentity(character.raceSource) !== source ||
      character.provenance.choices.filter(
        ({ id, domain }) => id === choice.id && domain === 'feats',
      ).length !== 1 ||
      !isRevisedHumanFeatChoice(choice) ||
      currentRace.length !== 1 ||
      !getRevisedHumanFeatGrant(currentRace[0])
    )
      return { eligibleFeats: [], exactOptionPool: [] }
    const retained = new Set(choice.selectedRefs?.map(getFeatSelectionKey))
    const owned = new Set(
      getFeatSetupOwners(
        {
          ...character,
          feats: character.feats ?? [],
          classProgression: character.classProgression ?? [],
        },
        [],
      )
        .filter(({ target }) => target.provenanceChoiceId !== choice.id)
        .map(({ target }) => normalizeOwnerIdentity(target.name)),
    )
    const pool = feats
      .filter(
        (feat) =>
          feat.category === 'O' &&
          !!feat.source?.trim() &&
          getSourceCompatibility(feat.source, character.originSystem).compatible &&
          (feat.repeatable === true ||
            retained.has(getFeatSelectionKey(feat)) ||
            !owned.has(normalizeOwnerIdentity(feat.name))),
      )
      .map(getExactFeatOptionKey)
    const { eligibleFeats } = pool.length
      ? resolveFeatChoicePool(feats, pool)
      : { eligibleFeats: [] }
    return { eligibleFeats, exactOptionPool: eligibleFeats.map(getExactFeatOptionKey) }
  }
  if (!isExactOriginFeatChoice(choice))
    return excludeTakenHumanFeat(resolveFeatChoicePool(feats, choice.optionPool), choice, character)

  const name = normalizeOwnerIdentity(choice.sourceTag.sourceName)
  const source = normalizeOwnerIdentity(choice.sourceTag.sourceRef)
  if (
    !isSourceDerivedBackgroundFeatSlot(choice) ||
    character.provenance.choices.filter(({ id, domain }) => id === choice.id && domain === 'feats')
      .length !== 1 ||
    name !== normalizeOwnerIdentity(character.background) ||
    source !== normalizeOwnerIdentity(character.backgroundSource)
  )
    return { eligibleFeats: [] }

  const matches = backgrounds.filter(
    (background) =>
      normalizeOwnerIdentity(background.name) === name &&
      normalizeOwnerIdentity(background.source) === source,
  )
  const declaration =
    matches.length === 1 && getBackgroundFeatChoice(matches[0], character.originSystem)
  if (!declaration || Boolean(declaration.orFromFeatCategory) !== isMixedOriginFeatChoice(choice))
    return { eligibleFeats: [], exactOptionPool: [] }

  const isCompatible = ({ source }: { source?: string }) =>
    !!source?.trim() && getSourceCompatibility(source, character.originSystem).compatible
  const pool = declaration.oneFromExactFeats.filter(isCompatible).map(getExactFeatOptionKey)
  if (declaration.orFromFeatCategory) {
    const categoryOptions = feats
      .filter((feat) => feat.category === declaration.orFromFeatCategory && isCompatible(feat))
      .map(getExactFeatOptionKey)
    const union = [...new Set([...pool, ...categoryOptions])]
    const { eligibleFeats } = union.length
      ? resolveFeatChoicePool(feats, union)
      : { eligibleFeats: [] }
    return excludeTakenHumanFeat(
      {
        eligibleFeats,
        exactOptionPool: eligibleFeats.map(getExactFeatOptionKey),
        // The selected background offers these campaign feats. Keep the campaign warning visible.
        initialFilters: { prereq: new Set(['showUnmet']) },
      },
      choice,
      character,
    )
  }
  return excludeTakenHumanFeat(
    pool.length
      ? { ...resolveFeatChoicePool(feats, pool), exactOptionPool: pool }
      : { eligibleFeats: [], exactOptionPool: [] },
    choice,
    character,
  )
}

export function resolveFeatChoicePool(
  feats: Feat5e[],
  optionPool: string[],
): FeatChoicePoolResolution {
  if (optionPool.length === 0) return { eligibleFeats: feats }

  if (hasExactFeatOptions(optionPool)) {
    const allowed = new Set(optionPool)
    const candidates = feats.filter((feat) => allowed.has(getExactFeatOptionKey(feat)))
    const counts = new Map<string, number>()
    for (const feat of candidates) {
      const key = getFeatSelectionKey(feat)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return {
      eligibleFeats: candidates.filter(
        (feat) => !feat.sourceIdentityConflict && counts.get(getFeatSelectionKey(feat)) === 1,
      ),
    }
  }

  const categories = optionPool
    .filter((entry) => entry.startsWith('category:'))
    .map((entry) => entry.slice('category:'.length))
  if (categories.length > 0) {
    const allowedCategories = new Set(categories)
    return {
      eligibleFeats: feats.filter(
        (feat) => Boolean(feat.category) && allowedCategories.has(feat.category ?? ''),
      ),
      initialFilters: { featCategory: allowedCategories },
    }
  }

  const allowedNames = new Set(optionPool.map((entry) => entry.toLowerCase()))
  return {
    eligibleFeats: feats.filter((feat) => allowedNames.has(feat.name.toLowerCase())),
  }
}
