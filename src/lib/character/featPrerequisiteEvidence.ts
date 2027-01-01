import {
  getClassFeatureIdentity,
  getClassFeatureReferenceLevel,
} from '@/lib/5etools/classFeatureIdentity'
import {
  hasAuthoredBackgroundSetupGrant,
  isBackgroundVariantFeat,
  isClassicBackgroundSetupOwner,
} from '@/lib/5etools/classicBackgroundFeatRules'
import {
  getClassicBackgroundSetupRule,
  getSelectedBackgroundSpellVariant,
  getSelectedGiantStrike,
} from '@/lib/5etools/classicBackgroundSetupRules'
import { findClassReference } from '@/lib/5etools/classReference'
import {
  getCurrentSelectedClass,
  getEarnedDirectClassFeature,
} from '@/lib/5etools/earnedClassFeatureSource'
import {
  type EntityLookupSet,
  resolveBackgroundReference,
  resolveRaceReference,
} from '@/lib/5etools/entityResolvers'
import { getEarnedSubclassFeatureSource } from '@/lib/5etools/ownedSubclassFeature'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { collectUnconditionalFeatureReferences } from '@/lib/5etools/unconditionalFeatureReferences'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import {
  normalizeBackgroundForOriginSystem,
  normalizeRaceSelectionForOriginSystem,
} from '@/lib/calculations/originSystem'
import type { PrereqCharacterSnapshot } from '@/lib/calculations/prerequisiteRules'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getWeaponProficiencyCategories } from '@/lib/calculations/weaponProficiency'
import { getTotalClassLevels } from '@/lib/characterUtils'
import { applyFeatGrantBlocks } from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'
import {
  getFeatSelectionKey,
  isExactOriginFeatChoice,
} from '@/lib/provenance/featSelectionIdentity'
import { emptyProvenance } from '@/lib/provenance/ledger'
import { normalizeOwnerIdentity as norm, normalizeKey } from '@/lib/provenance/normalization'
import type { Class5e, Feat5e } from '@/types/5etools'
import type { Character, CharacterClassEntry } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { isBackgroundFeatSpellListOption, sources } from './classSpellAuthority'
import { getFeatSetupOwners } from './featSetupOwners'
import { isOnExactFeatSpellPool } from './featSpellChoices'
import { getEarnedSpellcasting } from './revisedClassFeatSlot'

function getFightingStyle(
  character: Character,
  progression: readonly CharacterClassEntry[],
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  rawClasses: readonly Class5e[],
): boolean | undefined {
  let unverified = false
  for (const entry of progression) {
    // The current actor proves the selected owner; the narrower progression proves the gain.
    const cls = getCurrentSelectedClass(character, entry, catalogs)
    if (!cls) {
      unverified = true
      continue
    }
    const raw = findClassReference(entry, rawClasses)
    const direct = (cls.classFeatureRefs ?? []).filter(
      ({ name }) => norm(name) === 'fighting style',
    )
    for (const ref of direct) {
      const level = getClassFeatureReferenceLevel(ref)
      if (level && level > entry.levels) continue
      const target = getClassFeatureIdentity(ref)
      if (
        target &&
        getEarnedDirectClassFeature(character, entry, catalogs, target)?.feature.entries?.length
      )
        return true
      unverified = true
    }
    if (
      raw?.classFeatureRefs?.some(
        (ref) =>
          norm(ref.name) === 'fighting style' &&
          (getClassFeatureReferenceLevel(ref) ?? 1) <= entry.levels,
      )
    )
      unverified = true
    if (!entry.subclass) continue
    const selected = (cls.subclasses ?? []).filter((subclass) =>
      findClassReference({ name: entry.subclass, source: entry.subclassSource }, [subclass]),
    )
    if (selected.length !== 1 || selected[0].sourceIdentityConflict) {
      unverified = true
      continue
    }
    const earned = getEarnedSubclassFeatureSource(character, entry, catalogs)
    if (
      earned?.features.some(
        ({ feature, level }) =>
          norm(feature.name) === 'fighting style' &&
          level <= entry.levels &&
          !!feature.entries?.length,
      )
    )
      return true
    const rawSubclass = findClassReference(
      { name: entry.subclass, source: entry.subclassSource },
      raw?.subclasses,
    )
    if (
      collectUnconditionalFeatureReferences(
        rawSubclass?.subclassFeatureRefs ?? selected[0].subclassFeatureRefs ?? [],
        'subclassFeature',
      ).some(
        ({ reference, level }) =>
          norm(reference.name) === 'fighting style' && level <= entry.levels,
      )
    )
      unverified = true
  }
  return unverified ? undefined : false
}

type FeatEvidence = Pick<
  PrereqCharacterSnapshot,
  | 'earnedFeatures'
  | 'ownedFeats'
  | 'unverifiedFeats'
  | 'featVariantRequirements'
  | 'hasSpellcastingFeature'
  | 'weaponProficiencyCategories'
  | 'selectedBackground'
>

interface FeatEvidenceContext {
  progression?: readonly CharacterClassEntry[]
  maximumLevel?: number
  rawClasses?: Readonly<Record<string, Class5e | undefined>>
  originLookups?: Pick<EntityLookupSet, 'backgroundsByKey' | 'racesByKey' | 'spellsByKey'>
}

export function getCurrentOriginFeatGrants(character: Character, lookups: EntityLookupSet = {}) {
  const { parentRace, subraceData } = resolveRaceReference(
    {
      name: character.race,
      source: character.raceSource,
      subraceName: character.subrace,
      subraceSource: character.subraceSource,
    },
    lookups,
  )
  const subrace = subraceData && !subraceData.sourceIdentityConflict && subraceData
  const selectedRace =
    parentRace && !parentRace.sourceIdentityConflict && (!character.subrace || subrace)
      ? normalizeRaceSelectionForOriginSystem(
          parentRace,
          subrace || undefined,
          character.originSystem,
        )
      : undefined
  const rawBackground = resolveBackgroundReference(
    {
      name: character.background,
      source: character.backgroundSource,
    },
    lookups,
  )
  const background =
    rawBackground &&
    !rawBackground.sourceIdentityConflict &&
    normalizeBackgroundForOriginSystem(rawBackground, character.originSystem)
  let grants = emptyProvenance()
  if (selectedRace?.race) {
    const { race, subrace } = selectedRace
    grants = applyFeatGrantBlocks(grants, race.feats, 'race', race.name, race.source)
    if (subrace)
      grants = applyFeatGrantBlocks(grants, subrace.feats, 'subrace', subrace.name, subrace.source)
  }
  if (background)
    grants = applyFeatGrantBlocks(
      grants,
      background.feats,
      'background',
      background.name,
      background.source,
    )
  return grants
}

export function getFeatPrerequisiteEvidence(
  character: Character | null,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  feats: readonly Feat5e[],
  {
    progression = character?.classProgression ?? [],
    maximumLevel = getTotalClassLevels(progression),
    rawClasses,
    originLookups,
  }: FeatEvidenceContext = {},
): FeatEvidence {
  if (!character) return {}
  const allowed = sources(character, catalogs?.sourceCatalog)
  const rawClassRows = Object.values(rawClasses ?? {}).filter((cls): cls is Class5e => !!cls)
  const featureChecks = {
    'fighting style': (gains: readonly CharacterClassEntry[]) =>
      getFightingStyle(character, gains, catalogs, rawClassRows),
    spellcasting: (gains: readonly CharacterClassEntry[]) =>
      catalogs && getEarnedSpellcasting(gains, catalogs, allowed, 'spellcasting'),
    'pact magic': (gains: readonly CharacterClassEntry[]) =>
      catalogs && getEarnedSpellcasting(gains, catalogs, allowed, 'pact magic'),
  }
  const level = getTotalClassLevels(progression)
  const historical = level < getTotalClassLevels(character.classProgression)
  const incompleteHistory = level < maximumLevel
  const earnedFeatures = new Map(
    Object.entries(featureChecks).map(([name, check]) => {
      const current = check(progression)
      return [
        name,
        current === false && incompleteHistory && check(character.classProgression) !== false
          ? undefined
          : current,
      ] as const
    }),
  )
  const spellcasting = earnedFeatures.get('spellcasting')
  const pactMagic = earnedFeatures.get('pact magic')
  const ownedFeats = new Set<string>()
  const unverifiedFeats = new Set<string>()
  const setupFeats = feats.filter(({ name, source }) => isBackgroundVariantFeat(name, source))
  const setupRules = new Map(
    setupFeats.flatMap((feat) => {
      const key = getFeatSelectionKey(feat)
      if (setupFeats.filter((candidate) => getFeatSelectionKey(candidate) === key).length !== 1)
        return []
      const rule = getClassicBackgroundSetupRule(feat)
      return rule && rule.kind !== 'rune' ? [[feat, rule] as const] : []
    }),
  )
  const selectedVariants = new Map<Feat5e, string>()
  const currentBackground = originLookups?.backgroundsByKey
    ? resolveBackgroundReference(
        { name: character.background, source: character.backgroundSource },
        originLookups,
      )
    : undefined
  const origins = getCurrentOriginFeatGrants(character, originLookups)
  for (const { target, data, provider, options } of getFeatSetupOwners(character, feats)) {
    const key = getFeatSelectionKey(target)
    const choice = character.provenance?.choices?.find(({ id }) => id === target.provenanceChoiceId)
    const origin = provider ?? choice?.sourceTag
    if (
      origin &&
      ![
        ['background', character.background, character.backgroundSource],
        ['race', character.race, character.raceSource],
        ['subrace', character.subrace, character.subraceSource],
      ].some(
        ([kind, name, source]) =>
          origin.sourceType === kind &&
          !!source &&
          norm(origin.sourceName) === norm(name) &&
          norm(origin.sourceRef) === norm(source),
      )
    ) {
      unverifiedFeats.add(key)
      continue
    }
    const currentChoice = choice && origins.choices.find((row) => row.id === choice.id)
    const fixedGrant =
      provider &&
      origins.feats[normalizeKey(target.name)]?.some(
        (row) =>
          row.sourceType === provider.sourceType &&
          norm(row.sourceName) === norm(provider.sourceName) &&
          norm(row.sourceRef) === norm(provider.sourceRef) &&
          norm(row.grantSource) === norm(target.source) &&
          norm(row.grantVariant) === norm(target.grantVariant),
      )
    if (
      (provider && !fixedGrant) ||
      (choice &&
        !(
          data &&
          currentChoice &&
          choice.selected.length <= currentChoice.chooseCount &&
          resolveCurrentOriginFeatChoicePool(
            [data],
            isExactOriginFeatChoice(currentChoice) ? choice : currentChoice,
            character,
            Object.values(originLookups?.backgroundsByKey ?? {}),
            Object.values(originLookups?.racesByKey ?? {}),
          ).eligibleFeats.length === 1
        ))
    ) {
      unverifiedFeats.add(key)
      continue
    }
    const classChoice = character.classFeatChoices?.find(
      ({ id }) => id === target.classFeatChoiceId,
    )
    const owner = classChoice ?? target
    const ownerLevel = target.classLevel
    if (historical && ownerLevel && owner.className && owner.classSource) {
      const atGain = findClassReference(
        { name: owner.className, source: owner.classSource },
        progression,
      )
      if (!atGain || atGain.levels < ownerLevel) {
        if (incompleteHistory) unverifiedFeats.add(key)
        continue
      }
    } else if (historical && !origin) {
      unverifiedFeats.add(key)
      continue
    }
    if (!data || data.sourceIdentityConflict) {
      unverifiedFeats.add(key)
      continue
    }
    const rule = setupRules.get(data)
    const scopedBackgroundVariant =
      provider?.sourceType === 'background' &&
      !target.grantVariant &&
      isBackgroundVariantFeat(target.name, target.source) &&
      isClassicBackgroundSetupOwner(
        target.name,
        target.source,
        provider.sourceName,
        provider.sourceRef,
      )
    if (
      scopedBackgroundVariant &&
      !hasAuthoredBackgroundSetupGrant(target.name, target.source, currentBackground)
    ) {
      unverifiedFeats.add(key)
      continue
    }
    ownedFeats.add(key)
    if (!rule || !scopedBackgroundVariant) continue
    const variant =
      rule.kind === 'strike'
        ? getSelectedGiantStrike(rule, options)?.name
        : getSelectedBackgroundSpellVariant(rule, options)
    if (!variant) continue
    if (rule.kind === 'moon') {
      const pool = rule.variants.find(({ name }) => name === variant)?.pool ?? []
      const validChoice = (reference: string) => {
        const spell = resolveSpellReference(reference, originLookups?.spellsByKey ?? {})
        return (
          spell &&
          (pool.includes(getSpellReferenceKey(reference))
            ? spell.level === 1 && isOnExactFeatSpellPool(spell, pool)
            : spell.level === 0 && isBackgroundFeatSpellListOption(character, spell, 'Wizard'))
        )
      }
      if (options?.spells?.some((reference) => !validChoice(reference))) continue
    }
    selectedVariants.set(data, variant)
  }
  const featVariantRequirements = new Map<string, boolean | undefined>()
  for (const [feat, rule] of setupRules) {
    const printing = getFeatSelectionKey(feat)
    const [name, source] = [norm(feat.name), norm(feat.source)]
    for (const variant of rule.variants) {
      const alias = `${name}|${source}|${name} (${norm(variant.name)})`
      featVariantRequirements.set(
        alias,
        variant.name === selectedVariants.get(feat) ||
          (unverifiedFeats.has(printing) ? undefined : false),
      )
    }
  }
  return {
    earnedFeatures,
    ownedFeats,
    unverifiedFeats,
    featVariantRequirements,
    selectedBackground: originLookups?.backgroundsByKey
      ? currentBackground && !currentBackground.sourceIdentityConflict
        ? { name: currentBackground.name, source: currentBackground.source }
        : null
      : undefined,
    weaponProficiencyCategories: feats.some(
      ({ prerequisite }) =>
        Array.isArray(prerequisite) &&
        prerequisite.some((condition) => condition?.proficiency !== undefined),
    )
      ? getWeaponProficiencyCategories(
          { ...character, classProgression: [...progression] },
          catalogs?.classes,
          catalogs?.itemsBase,
          catalogs?.sourceCatalog,
        )
      : undefined,
    hasSpellcastingFeature:
      spellcasting === true || pactMagic === true
        ? true
        : spellcasting === false && pactMagic === false
          ? false
          : undefined,
  }
}
