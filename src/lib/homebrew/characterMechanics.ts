import { canonicalProficiencyName } from '@/lib/5etools/classProficiencyIdentity'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { resolveRaceReference } from '@/lib/5etools/entityResolvers'
import { resolveItemReference } from '@/lib/5etools/itemResolvers'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { normalizeRaceMovement } from '@/lib/calculations/movement'
import { getNativeRacialSpellOwners } from '@/lib/calculations/nativeRacialSpells'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import {
  getFeatOptionGrantName,
  getFeatOptionSourceTag,
  isSameFeatOptionSource,
} from '@/lib/character/commands/featCommandIdentity'
import { hasCurrentFeatCastingOwner } from '@/lib/character/featCastingOwner'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { buildRacialDefenseState } from '@/lib/character/racialDefenseState'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { isSelectedRaceOwner } from '@/lib/provenance/raceOwnership'
import type { SourceTag } from '@/lib/provenance/types'
import type { Character } from '@/types/character'

/** This is a read projection only. Its ledger and snapshots must never replace saved intent. */
export function projectHomebrewCharacterMechanics(
  character: Character,
  lookups: EntityLookupSet,
): Character {
  const homebrew = new Set(
    (lookups.sourceCatalog ?? lookups.classChoiceFeatureCatalogs?.sourceCatalog ?? [])
      .filter((source) => source.homebrewInternal)
      .map((source) => source.abbreviation.toUpperCase()),
  )
  if (!homebrew.size) return character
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
  for (const domain of Object.keys(proficiencies) as (keyof typeof proficiencies)[]) {
    const grants = character.provenance.proficiencies[domain] ?? {}
    proficiencies[domain] = (proficiencies[domain] ?? []).filter((value) => {
      const tags = Object.entries(grants)
        .filter(([name]) => canonicalProficiencyName(name) === canonicalProficiencyName(value))
        .flatMap(([, tags]) => tags)
      return !tags.length || tags.some(ownerActive)
    })
  }
  const provenance = {
    ...character.provenance,
    abilityBonuses: character.provenance.abilityBonuses.filter(({ sourceTag }) =>
      ownerActive(sourceTag),
    ),
    choices: character.provenance.choices.filter(({ sourceTag }) => ownerActive(sourceTag)),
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
