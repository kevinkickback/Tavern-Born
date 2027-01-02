import { findClassReference } from '@/lib/5etools/classReference'
import {
  getCurrentSelectedClass,
  permitsClassRuleSource,
} from '@/lib/5etools/earnedClassFeatureSource'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { resolveRaceReference } from '@/lib/5etools/entityResolvers'
import { getFixedHomebrewFeatProficiencies } from '@/lib/5etools/homebrewChoiceRules'
import { normalizeRaceSelectionForOriginSystem } from '@/lib/calculations/originSystem'
import { getWeaponProficiencyCategories } from '@/lib/calculations/weaponProficiency'
import { getTotalClassLevels } from '@/lib/characterUtils'
import {
  applyProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import { emptyProvenance } from '@/lib/provenance/ledger'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { makeSourceTag } from '@/lib/provenance/sourceLabels'
import type { SourceTag } from '@/lib/provenance/types'
import type { Feat5e } from '@/types/5etools'
import type { Character, CharacterClassEntry } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getFeatOptionSourceTag, isSameFeatOptionSource } from './commands/featCommandIdentity'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatSetupOwners } from './featSetupOwners'
import { getCurrentFixedProficiencies } from './fixedProficiencyAuthority'
import { grantFixedProficiencies } from './fixedProficiencyOwnership'
import { isHomebrewFeatEnabled } from './homebrewFeatAbility'

const category = (value: string) => {
  const name = normalizeKey(value)
  return (
    {
      light: 'light',
      'light armor': 'light',
      medium: 'medium',
      'medium armor': 'medium',
      heavy: 'heavy',
      'heavy armor': 'heavy',
      shield: 'shield',
      shields: 'shield',
    } as Record<string, string>
  )[name]
}
const sameOwner = (a: SourceTag, b: SourceTag) =>
  a.sourceType === b.sourceType &&
  normalizeOwnerIdentity(a.sourceName) === normalizeOwnerIdentity(b.sourceName) &&
  normalizeOwnerIdentity(a.sourceRef) === normalizeOwnerIdentity(b.sourceRef)

/** Current proficiency providers, without evaluating feats or borrowing retained attributed values. */
export function getProficiencyPrerequisiteEvidence(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
  {
    progression = character.classProgression,
    maximumLevel = getTotalClassLevels(progression),
    originLookups = catalogs?.featOriginLookups,
    featCatalog = catalogs?.featExpertiseFeats ?? [],
  }: {
    featCatalog?: readonly Feat5e[]
    progression?: readonly CharacterClassEntry[]
    maximumLevel?: number
    originLookups?: Pick<EntityLookupSet, 'racesByKey'>
  } = {},
) {
  const fullCharacter = character
  const historical =
    getTotalClassLevels(progression) < getTotalClassLevels(character.classProgression)
  const initial = findClassReference(
    character.initialClass ?? character.classProgression[0] ?? {},
    character.classProgression,
  )
  const known = [...progression]
  if (initial && !findClassReference(initial, known))
    known.push({ name: initial.name, source: initial.source, levels: 1 })
  character = { ...character, classProgression: known }
  const permitted = (source?: string) =>
    permitsClassRuleSource(character, source, catalogs?.sourceCatalog)
  const primary = findClassReference(
    character.initialClass ?? character.classProgression[0] ?? {},
    character.classProgression,
  )
  let verified: Character = {
    ...character,
    proficiencies: { ...character.proficiencies, armor: [] as string[] },
    provenance: {
      ...character.provenance,
      proficiencies: { ...character.provenance.proficiencies, armor: {} },
    },
  }
  verified = grantFixedProficiencies(
    verified,
    getCurrentFixedProficiencies(character, catalogs),
    'foundations',
    catalogs,
  )
  let origins = emptyProvenance()
  const lookups = originLookups
  const resolved = resolveRaceReference(
    {
      name: character.race,
      source: character.raceSource,
      subraceName: character.subrace,
      subraceSource: character.subraceSource,
    },
    lookups ?? {},
  )
  const childMatchesParent =
    !resolved.subraceData ||
    (['raceName', 'raceSource'] as const).every((field) => {
      const value = resolved.subraceData?.[field]
      return (
        value === undefined ||
        (typeof value === 'string' &&
          normalizeOwnerIdentity(value) ===
            normalizeOwnerIdentity(
              field === 'raceName' ? resolved.parentRace?.name : resolved.parentRace?.source,
            ))
      )
    })
  if (
    childMatchesParent &&
    resolved.parentRace &&
    !resolved.parentRace.sourceIdentityConflict &&
    (!character.subrace || (resolved.subraceData && !resolved.subraceData.sourceIdentityConflict))
  ) {
    const normalized = normalizeRaceSelectionForOriginSystem(
      resolved.parentRace,
      resolved.subraceData,
      character.originSystem,
    )
    for (const [kind, row] of [
      ['race', normalized.race],
      ['subrace', normalized.subrace],
    ] as const) {
      if (!row || !permitted(row.source)) continue
      origins = applyProficiencyBlocks(
        origins,
        'armor',
        toProficiencyBlocks(row.armorProficiencies),
        makeSourceTag(kind, row.name, 'fixed', row.source),
        kind === 'subrace' ? { parent: normalized.race } : undefined,
      )
    }
  }
  const homebrew = new Set(
    catalogs?.sourceCatalog
      ?.filter((source) => source.homebrewInternal)
      .map((source) => normalizeOwnerIdentity(source.abbreviation)),
  )
  const uncertainArmorTraining = new Set<string>()
  const uncertainWeaponTraining = new Set<string>()
  const fixedTraining = getFeatSetupOwners(character, featCatalog).flatMap((owner) => {
    const feat = owner.data
    if (
      !feat?.installedHomebrew ||
      feat.sourceIdentityConflict ||
      !isHomebrewFeatEnabled(character, feat.source, catalogs?.sourceCatalog) ||
      !hasCurrentFeatCastingOwner(character, owner, {
        ...catalogs?.featOriginLookups,
        classChoiceFeatureCatalogs: catalogs,
        sourceCatalog: catalogs?.sourceCatalog,
      })
    )
      return []
    const grants = getFixedHomebrewFeatProficiencies(feat).filter(
      ({ domain }) => domain === 'armor' || domain === 'weapons',
    )
    if (historical) {
      const selected =
        character.classFeatChoices?.find(
          (choice) => choice.id === owner.target.classFeatChoiceId,
        ) ?? owner.target
      const gain = owner.target.classLevel
      if (gain && selected.className && selected.classSource) {
        const atGain = findClassReference(
          { name: selected.className, source: selected.classSource },
          progression,
        )
        if (!atGain || atGain.levels < gain) return []
      } else if (!owner.provider && !owner.target.provenanceChoiceId) {
        for (const grant of grants) {
          if (grant.domain === 'armor') {
            const key = category(grant.name)
            if (key) uncertainArmorTraining.add(key)
          } else uncertainWeaponTraining.add(grant.name)
        }
        return []
      }
    }
    return grants.map((grant) => ({ ...grant, tag: getFeatOptionSourceTag(owner.target) }))
  })
  const currentTraining = (tag: SourceTag, domain: 'armor' | 'weapons', name: string) =>
    fixedTraining.some(
      (grant) =>
        grant.domain === domain &&
        normalizeKey(grant.name) === normalizeKey(name) &&
        isSameFeatOptionSource(tag, grant.tag),
    )
  const result = new Set<string>()
  const unverified = uncertainArmorTraining
  for (const value of character.proficiencies.armor) {
    const key = category(value)
    if (!key) continue
    const tags = character.provenance.proficiencies.armor[normalizeKey(value)] ?? []
    if (!tags.length || tags.some((tag) => tag.sourceType === 'manual')) {
      result.add(key)
      continue
    }
    const valid = tags.some((tag) => {
      if (tag.sourceType === 'feat' && homebrew.has(normalizeOwnerIdentity(tag.sourceRef)))
        return fixedTraining.some(
          (grant) =>
            grant.domain === 'armor' &&
            category(grant.name) === key &&
            isSameFeatOptionSource(tag, grant.tag),
        )
      if (tag.sourceType === 'class' && tag.grantType === 'fixed' && !tag.grantVariant) {
        const owner = findClassReference(
          { name: tag.sourceName, source: tag.sourceRef },
          character.classProgression,
        )
        const current = owner && getCurrentSelectedClass(character, owner, catalogs)
        const grants =
          current &&
          (owner === primary
            ? current.startingProficiencies
            : current.multiclassing?.proficienciesGained)
        return permitted(tag.sourceRef) && !!grants?.armor?.some((name) => category(name) === key)
      }
      if (tag.sourceType === 'race' || tag.sourceType === 'subrace') {
        if (
          Object.entries(origins.proficiencies.armor).some(
            ([name, owners]) =>
              category(name) === key && owners.some((owner) => sameOwner(owner, tag)),
          )
        )
          return true
        return origins.choices.some((current) => {
          const saved = character.provenance.choices.find((row) => row.id === current.id)
          return (
            current.domain === 'armor' &&
            sameOwner(current.sourceTag, tag) &&
            !!saved &&
            sameOwner(saved.sourceTag, current.sourceTag) &&
            saved.selected.length === current.chooseCount &&
            new Set(saved.selected).size === saved.selected.length &&
            saved.selected.every((name) => current.optionPool.includes(name)) &&
            saved.selected.some((name) => category(name) === key)
          )
        })
      }
      return Object.entries(verified.provenance.proficiencies.armor).some(
        ([name, owners]) =>
          category(name) === key &&
          owners.some(
            (owner) =>
              sameOwner(owner, tag) &&
              owner.grantVariant === tag.grantVariant &&
              owner.grantType === tag.grantType,
          ),
      )
    })
    if (valid) result.add(key)
    else if (
      tags.some((tag) => {
        if (tag.sourceRef && !permitted(tag.sourceRef)) return false
        if (tag.sourceType === 'class' && !tag.grantVariant) {
          const owner = findClassReference(
            { name: tag.sourceName, source: tag.sourceRef },
            character.classProgression,
          )
          return !!owner && !getCurrentSelectedClass(character, owner, catalogs)
        }
        if (tag.sourceType === 'race')
          return !resolved.parentRace || !!resolved.parentRace.sourceIdentityConflict
        if (tag.sourceType === 'subrace')
          return !resolved.subraceData || !!resolved.subraceData.sourceIdentityConflict
        return true
      })
    )
      unverified.add(key)
  }
  for (const value of verified.proficiencies.armor) {
    const key = category(value)
    if (key) result.add(key)
  }
  for (const grant of fixedTraining) {
    const key = grant.domain === 'armor' && category(grant.name)
    if (key) {
      result.add(key)
      unverified.delete(key)
    }
  }
  const weapons = character.proficiencies.weapons.filter((name) => {
    const tags = character.provenance.proficiencies.weapons[normalizeKey(name)] ?? []
    return (
      !tags.length ||
      tags.some(
        (tag) =>
          tag.sourceType !== 'feat' ||
          !homebrew.has(normalizeOwnerIdentity(tag.sourceRef)) ||
          currentTraining(tag, 'weapons', name),
      )
    )
  })
  const weaponProficiencyCategories = getWeaponProficiencyCategories(
    { ...character, proficiencies: { ...character.proficiencies, weapons } },
    catalogs?.classes,
    catalogs?.itemsBase,
    catalogs?.sourceCatalog,
  )
  for (const grant of fixedTraining)
    if (grant.domain === 'weapons') weaponProficiencyCategories.add(grant.name)
  const unverifiedWeaponProficiencyCategories = uncertainWeaponTraining
  if (getTotalClassLevels(known) < maximumLevel) {
    const possible = getProficiencyPrerequisiteEvidence(fullCharacter, catalogs, {
      originLookups,
      featCatalog,
    })
    for (const key of [
      ...possible.armorProficiencyCategories,
      ...possible.unverifiedArmorProficiencyCategories,
    ])
      if (!result.has(key)) unverified.add(key)
    for (const key of [
      ...possible.weaponProficiencyCategories,
      ...possible.unverifiedWeaponProficiencyCategories,
    ])
      if (!weaponProficiencyCategories.has(key)) unverifiedWeaponProficiencyCategories.add(key)
  }
  return {
    armorProficiencyCategories: result,
    unverifiedArmorProficiencyCategories: unverified,
    weaponProficiencyCategories,
    unverifiedWeaponProficiencyCategories,
  }
}
