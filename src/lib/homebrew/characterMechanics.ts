import { canonicalProficiencyName } from '@/lib/5etools/classProficiencyIdentity'
import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { resolveRaceReference } from '@/lib/5etools/entityResolvers'
import { getFixedFeatExpertise } from '@/lib/5etools/featExpertiseRules'
import {
  getResilientFeatRule,
  isClassicWeaponMaster,
  isResilientFeat,
} from '@/lib/5etools/featProficiencyRules'
import { isAuditedSkilledFeat, isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { getFixedHomebrewFeatProficiencies } from '@/lib/5etools/homebrewChoiceRules'
import { resolveItemReference } from '@/lib/5etools/itemResolvers'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { toAbilityName } from '@/lib/calculations/abilityNames'
import { normalizeRaceMovement } from '@/lib/calculations/movement'
import { getNativeRacialSpellOwners } from '@/lib/calculations/nativeRacialSpells'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import {
  getFeatOptionGrantName,
  getFeatOptionSourceTag,
  isSameFeatOptionSource,
} from '@/lib/character/commands/featCommandIdentity'
import {
  getCurrentHomebrewFeatProficiencyPicks,
  getDeclaredFeatOptionSetup,
} from '@/lib/character/declaredFeatOptions'
import {
  createFeatSetupGrantFilter,
  hasCurrentFeatCastingOwner,
  isFeatSetupMaterialization,
} from '@/lib/character/featCastingOwner'
import { getFeatExpertiseSkillPool } from '@/lib/character/featExpertiseSelections'
import {
  getFeatProficiencyPickerPools,
  validateFeatProficiencySelections,
} from '@/lib/character/featProficiencyChoices'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import {
  canChooseSkilledProficiencies,
  getSkilledToolChoices,
} from '@/lib/character/featSkillSelections'
import {
  isCurrentFeatAbilityBonus,
  isHomebrewFeatEnabled,
} from '@/lib/character/homebrewFeatAbility'
import { buildRacialDefenseState } from '@/lib/character/racialDefenseState'
import { renderEntriesToText } from '@/lib/entryText'
import { addGrant } from '@/lib/provenance/ledger'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { isSelectedRaceOwner } from '@/lib/provenance/raceOwnership'
import type { SourceTag } from '@/lib/provenance/types'
import type { AbilityScores, Character } from '@/types/character'

/** This is a read projection only. Its ledger and snapshots must never replace saved intent. */
export function projectHomebrewCharacterMechanics(
  character: Character,
  lookups: EntityLookupSet,
  effectiveAbilityScores?: AbilityScores,
): Character {
  const homebrew = new Set(
    (lookups.sourceCatalog ?? lookups.classChoiceFeatureCatalogs?.sourceCatalog ?? [])
      .filter((source) => source.homebrewInternal)
      .map((source) => source.abbreviation.toUpperCase()),
  )
  const proficiencyDomains = Object.keys(
    character.proficiencies,
  ) as (keyof Character['proficiencies'])[]
  const hasMaterializedSetup =
    character.provenance.abilityBonuses.some(({ sourceTag }) =>
      isFeatSetupMaterialization(sourceTag),
    ) ||
    character.provenance.choices.some(({ sourceTag }) => isFeatSetupMaterialization(sourceTag)) ||
    proficiencyDomains.some((domain) =>
      Object.values(character.provenance.proficiencies[domain] ?? {}).some((owners) =>
        owners.some(isFeatSetupMaterialization),
      ),
    )
  if (
    !homebrew.size &&
    !hasMaterializedSetup &&
    !Object.values(lookups.featsByKey ?? {}).some(hasDeclaredFeatMechanics)
  )
    return character
  const custom = (source?: string) => homebrew.has(source?.trim().toUpperCase() ?? '')
  const exact = <T>(
    rows: Readonly<Record<string, T>> | undefined,
    name?: string,
    source?: string,
  ) => (name && source ? rows?.[getEntityLookupKey(name, source)] : undefined)
  const resolved = resolveRaceReference(
    {
      name: character.race,
      source: character.raceSource,
      subraceName: character.subrace,
      subraceSource: character.subraceSource,
    },
    lookups,
    lookups,
  )
  const race = resolved.parentRace
  let child = resolved.subraceData
  if (child && !resolved.subraceIsNested && custom(child.source)) {
    const currentChild = child
    const matchesParent = (field: 'raceName' | 'raceSource', value: string | undefined) =>
      !Object.getOwnPropertyDescriptor(currentChild, field) ||
      (typeof currentChild[field] === 'string' &&
        !!normalizeOwnerIdentity(currentChild[field]) &&
        normalizeOwnerIdentity(currentChild[field]) === normalizeOwnerIdentity(value))
    if (!matchesParent('raceName', race?.name) || !matchesParent('raceSource', race?.source))
      child = undefined
  }
  const racialResolution =
    child === resolved.subraceData
      ? resolved
      : { ...resolved, subraceData: child, mergedRace: race }
  const featOwners = getFeatSetupOwners(
    character,
    lookups.featExpertiseFeats ?? Object.values(lookups.featsByKey ?? {}),
  )
  const setupGrantActive = createFeatSetupGrantFilter(
    character,
    lookups.featExpertiseFeats ?? Object.values(lookups.featsByKey ?? {}),
    lookups.sourceCatalog ?? lookups.classChoiceFeatureCatalogs?.sourceCatalog,
    (owner) => hasCurrentFeatCastingOwner(character, owner, lookups),
  )
  const currentFeatTags = featOwners
    .filter((owner) => hasCurrentFeatCastingOwner(character, owner, lookups))
    .map((owner) => getFeatOptionSourceTag(owner.target))
  const inactiveFeatTags = featOwners
    .filter((owner) => {
      const target = owner.target
      const choice = character.provenance.choices.find(({ id }) => id === target.provenanceChoiceId)
      const classChoice = character.classFeatChoices?.find(
        ({ id }) => id === target.classFeatChoiceId,
      )
      return (
        (custom(target.source) ||
          custom(owner.provider?.sourceRef) ||
          custom(choice?.sourceTag.sourceRef) ||
          custom(target.classSource) ||
          custom(classChoice?.classSource) ||
          custom(classChoice?.subclassSource)) &&
        !hasCurrentFeatCastingOwner(character, owner, lookups)
      )
    })
    .map((owner) => getFeatOptionSourceTag(owner.target))
  const ownerActive = (tag: SourceTag) => {
    if (!setupGrantActive(tag)) return false
    if (
      tag.sourceType === 'feat' &&
      inactiveFeatTags.some((expected) => isSameFeatOptionSource(tag, expected)) &&
      !currentFeatTags.some((expected) => isSameFeatOptionSource(tag, expected))
    )
      return false
    if (!custom(tag.sourceRef) || tag.sourceType === 'manual' || tag.sourceType === 'ASI')
      return true
    const name = tag.sourceType === 'feat' ? getFeatOptionGrantName(tag) : tag.sourceName
    if (tag.sourceType === 'race') return !!race && isSelectedRaceOwner(tag, character)
    if (tag.sourceType === 'subrace') return !!child && isSelectedRaceOwner(tag, character)
    if (tag.sourceType === 'background')
      return !!exact(lookups.backgroundsByKey, name, tag.sourceRef)
    if (tag.sourceType === 'feat') return !!exact(lookups.featsByKey, name, tag.sourceRef)
    if (tag.sourceType === 'class') return !!exact(lookups.classesByKey, name, tag.sourceRef)
    if (tag.sourceType === 'subclass')
      return Object.values(lookups.classesByKey ?? {}).some((row) =>
        row.subclasses?.some(
          (subclass) => subclass.name === name && subclass.source === tag.sourceRef,
        ),
      )
    return (
      lookups.classChoiceFeatureCatalogs?.optionalFeatures?.some(
        (row) => row.name === name && row.source === tag.sourceRef,
      ) === true
    )
  }
  const proficiencies = { ...character.proficiencies }
  const activeDeclaredFeats = featOwners.filter(
    (owner) =>
      hasDeclaredFeatMechanics(owner.data) &&
      !owner.data.sourceIdentityConflict &&
      isHomebrewFeatEnabled(
        character,
        owner.data.source,
        lookups.sourceCatalog ?? lookups.classChoiceFeatureCatalogs?.sourceCatalog,
      ) &&
      hasCurrentFeatCastingOwner(character, owner, lookups),
  )
  const proficiencyActive = (tag: SourceTag, domain: keyof typeof proficiencies, value: string) =>
    ownerActive(tag) &&
    setupGrantActive(tag, (owner) => {
      const feat = owner.data
      if (!feat) return false
      const same = (name: string) =>
        canonicalProficiencyName(name) === canonicalProficiencyName(value)
      if (
        getFixedHomebrewFeatProficiencies(feat).some(
          (grant) => grant.domain === domain && same(grant.name),
        )
      )
        return true
      const options = owner.options
      if (domain === 'expertise') {
        const fixed = getFixedFeatExpertise(feat)
        if (fixed?.expertise && same(fixed.expertise)) return proficiencies.skills.some(same)
        return (
          !!options?.expertiseSkill &&
          same(options.expertiseSkill) &&
          getFeatExpertiseSkillPool(
            character,
            { ...character, proficiencies },
            owner.target,
            options,
            lookups.featExpertiseFeats ?? Object.values(lookups.featsByKey ?? {}),
            lookups.classChoiceFeatureCatalogs,
          ).some(same)
        )
      }
      if (!options) return false
      if (isSkilledFeatTarget(feat)) {
        if (!isAuditedSkilledFeat(feat) || (domain !== 'skills' && domain !== 'tools')) return false
        return (
          canChooseSkilledProficiencies(
            {
              pool: [...ALL_SKILLS],
              toolPool: [
                ...getSkilledToolChoices(
                  feat.source,
                  lookups.startingEquipmentItems ??
                    lookups.classChoiceFeatureCatalogs?.allConcreteTools ??
                    [],
                ),
              ],
            },
            options,
          ) && (options[domain] ?? []).some(same)
        )
      }
      if (domain === 'savingThrows' && isResilientFeat(feat)) {
        const rule = getResilientFeatRule(feat)
        return (
          !!rule &&
          toAbilityName(options.abilityScore ?? '') === toAbilityName(value) &&
          rule.from.some((ability) => toAbilityName(ability) === toAbilityName(value))
        )
      }
      if (domain === 'weapons' && isClassicWeaponMaster(feat)) {
        const pools = getFeatProficiencyPickerPools(feat, undefined, undefined, undefined, lookups)
        return (
          !!pools.weaponRule &&
          validateFeatProficiencySelections(pools, options) &&
          (options.weapons ?? []).some(same)
        )
      }
      return getCurrentHomebrewFeatProficiencyPicks(
        feat,
        options,
        lookups.classChoiceFeatureCatalogs,
      ).some((pick) => pick.domain === domain && same(pick.name))
    })
  // Expertise depends on the independently validated skill foundations.
  const orderedDomains = [
    ...proficiencyDomains.filter((domain) => domain !== 'expertise'),
    'expertise' as const,
  ]
  for (const domain of orderedDomains) {
    const grants = character.provenance.proficiencies[domain] ?? {}
    proficiencies[domain] = (proficiencies[domain] ?? []).filter((value) => {
      const tags = Object.entries(grants)
        .filter(([name]) => canonicalProficiencyName(name) === canonicalProficiencyName(value))
        .flatMap(([, tags]) => tags)
      return !tags.length || tags.some((tag) => proficiencyActive(tag, domain, value))
    })
  }
  const proficiencyProvenance = { ...character.provenance.proficiencies }
  for (const domain of proficiencyDomains) {
    const grants = proficiencyProvenance[domain]
    if (!grants) continue
    proficiencyProvenance[domain] = Object.fromEntries(
      Object.entries(grants)
        .map(
          ([name, owners]) =>
            [name, owners.filter((tag) => proficiencyActive(tag, domain, name))] as const,
        )
        .filter(([, owners]) => owners.length),
    )
  }
  let provenance = {
    ...character.provenance,
    proficiencies: proficiencyProvenance,
    abilityBonuses: character.provenance.abilityBonuses.filter(
      (record) =>
        ownerActive(record.sourceTag) &&
        setupGrantActive(record.sourceTag, (owner) =>
          isCurrentFeatAbilityBonus(owner.data, owner.options, record),
        ),
    ),
    choices: character.provenance.choices.filter(({ sourceTag }) => ownerActive(sourceTag)),
  }
  // Rebuild derived rows on each pass: owner filtering can lower the final prerequisite scores.
  const projected = character.features.filter(({ id }) => id.startsWith('["declared-feat-option",'))
  const features = character.features.filter((feature) => !projected.includes(feature))
  if (projected.length) {
    const names = new Set(projected.map(({ name }) => normalizeKey(name)))
    const tags = featOwners
      .filter(({ options }) => options?.deriveGrantsFromHomebrew && options.optionalFeatures)
      .map(({ target }) => getFeatOptionSourceTag(target))
    provenance.features = Object.fromEntries(
      Object.entries(provenance.features).map(([name, owners]) => [
        name,
        names.has(normalizeKey(name))
          ? owners.filter((owner) => !tags.some((tag) => isSameFeatOptionSource(owner, tag)))
          : owners,
      ]),
    )
  }
  for (const owner of activeDeclaredFeats) {
    if (!owner.data) continue
    const tag = { ...getFeatOptionSourceTag(owner.target), grantType: 'fixed' as const }
    for (const { domain, name } of getFixedHomebrewFeatProficiencies(owner.data)) {
      const value = domain === 'skills' ? normalizeKey(name) : name
      proficiencies[domain] = [...new Set([...proficiencies[domain], value])]
      provenance = addGrant(provenance, domain, value, tag)
    }
    if (owner.options?.deriveGrantsFromHomebrew) {
      for (const { domain, name } of getCurrentHomebrewFeatProficiencyPicks(
        owner.data,
        owner.options,
        lookups.classChoiceFeatureCatalogs,
      )) {
        const value = domain === 'skills' ? normalizeKey(name) : name
        proficiencies[domain] = [...new Set([...proficiencies[domain], value])]
        provenance = addGrant(provenance, domain, value, getFeatOptionSourceTag(owner.target))
      }
    }
    for (const pick of (owner.options?.deriveGrantsFromHomebrew
      ? getDeclaredFeatOptionSetup(
          character,
          owner.data,
          owner.options,
          lookups.classChoiceFeatureCatalogs,
          effectiveAbilityScores,
        )?.picks
      : []) ?? []) {
      const id = JSON.stringify([
        'declared-feat-option',
        getFeatOptionSourceTag(owner.target),
        pick.reference,
      ])
      if (!features.some((feature) => feature.id === id))
        features.push({
          id,
          name: pick.name,
          source: pick.source,
          description: renderEntriesToText(pick.entries),
        })
      provenance = addGrant(provenance, 'features', pick.name, getFeatOptionSourceTag(owner.target))
    }
  }
  for (const owner of activeDeclaredFeats) {
    const expertise = owner.options?.expertiseSkill
    if (!expertise || !owner.options?.deriveGrantsFromHomebrew) continue
    const pool = getFeatExpertiseSkillPool(
      character,
      { ...character, proficiencies, provenance },
      owner.target,
      owner.options,
      lookups.featExpertiseFeats ?? Object.values(lookups.featsByKey ?? {}),
      lookups.classChoiceFeatureCatalogs,
    )
    if (!pool.includes(normalizeKey(expertise))) continue
    proficiencies.expertise = [...new Set([...proficiencies.expertise, normalizeKey(expertise)])]
    provenance = addGrant(provenance, 'expertise', expertise, getFeatOptionSourceTag(owner.target))
  }
  const racial = custom(character.raceSource) || custom(character.subraceSource)
  const movement = custom(character.movement.source.source)
    ? race
      ? normalizeRaceMovement(race, child)
      : { speeds: {}, source: character.movement.source }
    : character.movement
  const visions = racial
    ? [
        ...(character.visions ?? []).filter((row) => row.type !== 'darkvision'),
        ...((child?.darkvision ?? race?.darkvision)
          ? [{ type: 'darkvision', range: child?.darkvision ?? race?.darkvision }]
          : []),
      ]
    : character.visions
  const allowedSpell = (reference: string) => {
    const row = parseSpellReference(reference)
    return !custom(row.source) || !!exact(lookups.spellsByKey, row.name, row.source)
  }
  const nativeOwners = getNativeRacialSpellOwners(character, racialResolution)
  const spellProfiles = character.spells.spellProfiles
    .filter(
      (profile) =>
        profile.type !== 'racial' ||
        !racial ||
        nativeOwners?.some((owner) => owner.id === profile.id),
    )
    .map((profile) => ({
      ...profile,
      cantrips: profile.cantrips.filter(allowedSpell),
      spellsKnown: profile.spellsKnown.filter(allowedSpell),
      preparedSpells: profile.preparedSpells.filter(allowedSpell),
      fixedSpells: profile.fixedSpells?.filter(allowedSpell),
      alwaysPreparedSpells: profile.alwaysPreparedSpells?.filter(allowedSpell),
      choices: profile.choices?.map((choice) => ({
        ...choice,
        selected: choice.selected.filter(allowedSpell),
      })),
    }))
  const equipment = character.equipment.map((item) =>
    custom(item.source) && !resolveItemReference(item, lookups.itemLookup)
      ? { ...item, equipped: false, attuned: false }
      : item,
  )
  const result = {
    ...character,
    proficiencies,
    features,
    provenance,
    movement,
    visions,
    equipment,
    racialDefenses: racial
      ? race
        ? buildRacialDefenseState(race, child)
        : undefined
      : character.racialDefenses,
    spells: { ...character.spells, spellProfiles },
  }
  return JSON.stringify(result) === JSON.stringify(character) ? character : result
}

/** Retain official recovery paths, but never resolve unavailable Homebrew through raw fallback. */
export function gateHomebrewMechanicalLookups(
  primary: EntityLookupSet,
  raw: EntityLookupSet = primary,
): EntityLookupSet {
  const sourceCatalog =
    primary.sourceCatalog ?? primary.classChoiceFeatureCatalogs?.sourceCatalog ?? []
  const ids = new Set(
    sourceCatalog
      .filter((source) => source.homebrewInternal)
      .map((source) => source.abbreviation.toUpperCase()),
  )
  if (!ids.size) return raw
  const custom = (row: { source?: string }) => ids.has(row.source?.toUpperCase() ?? '')
  const filter = <T extends { name: string; source: string }>(
    rows: Readonly<Record<string, T>> | undefined,
    available: Readonly<Record<string, T>> | undefined,
  ) =>
    Object.fromEntries(
      Object.entries(rows ?? {}).filter(([key, row]) => !custom(row) || available?.[key]),
    )
  const classesByKey = Object.fromEntries(
    Object.entries(filter(raw.classesByKey, primary.classesByKey)).map(([key, row]) => [
      key,
      {
        ...row,
        subclasses: row.subclasses?.filter(
          (child) =>
            !custom(child) ||
            primary.classesByKey?.[key]?.subclasses?.some(
              (current) =>
                current.name === child.name &&
                current.source === child.source &&
                current.className === child.className &&
                current.classSource === child.classSource,
            ),
        ),
      },
    ]),
  )
  const racesByKey = Object.fromEntries(
    Object.entries(filter(raw.racesByKey, primary.racesByKey)).map(([key, row]) => [
      key,
      {
        ...row,
        subraces: row.subraces?.filter(
          (child) =>
            !custom(child) ||
            primary.racesByKey?.[key]?.subraces?.some(
              (current) => current.name === child.name && current.source === child.source,
            ),
        ),
      },
    ]),
  )
  const itemLookup =
    raw.itemLookup &&
    new Map(
      [...raw.itemLookup].filter(
        ([, row]) => !custom(row) || resolveItemReference(row, primary.itemLookup),
      ),
    )
  return {
    ...raw,
    sourceCatalog,
    classesByKey,
    racesByKey,
    backgroundsByKey: filter(raw.backgroundsByKey, primary.backgroundsByKey),
    featsByKey: filter(raw.featsByKey, primary.featsByKey),
    spellsByKey: filter(raw.spellsByKey, primary.spellsByKey),
    itemLookup,
    startingEquipmentItems: raw.startingEquipmentItems?.filter(
      (row) => !custom(row) || resolveItemReference(row, primary.itemLookup),
    ),
  }
}
