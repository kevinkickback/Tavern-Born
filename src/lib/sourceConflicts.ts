import {
  decodeFeatureOptionReference,
  isFeatureLiteralChoiceId,
} from '@/lib/5etools/featureOptionIdentity'
import {
  XPHB_LEGACY_FEAT_KEYS,
  XPHB_LEGACY_RACE_KEYS,
  XPHB_LEGACY_SUBCLASS_KEYS,
} from '@/lib/5etools/rulesetMetadata'
import { getRaceDisplayName } from '@/lib/calculations/raceDisplay'
import { getSpellReferenceKey, parseSpellReference } from '@/lib/calculations/spellIdentity'
import { pruneNonracialSpellSelections } from '@/lib/character/commands/sourceSpellPruningCommand'
import { setRacialSpellChoice } from '@/lib/character/commands/spellCommands'
import { replayMysticDisciplines } from '@/lib/character/mysticDisciplineHistory'
import { normalizeKey } from '@/lib/provenance/normalization'
import type { SpellSourceTag } from '@/lib/provenance/types'
import type { Character, CharacterClassChoiceSelection, SpellProfile } from '@/types/character'
import type { HomebrewEntryFamily } from '@/types/homebrew'

export interface SourceConflict {
  source: string
  items: string[]
}

export function detectSourceConflicts(
  character: Character,
  allowedSources: string[],
  effectiveSelections?: readonly CharacterClassChoiceSelection[],
  entryAvailable?: (family: HomebrewEntryFamily, row: unknown) => boolean | undefined,
): SourceConflict[] {
  const allowed = new Set(allowedSources.map((source) => source.toUpperCase()))
  const bySource = new Map<string, string[]>()
  const permitsLegacyExceptions = character.originSystem === '2024'

  const flag = (
    label: string,
    source?: string,
    isCompatibilityException = false,
    family?: HomebrewEntryFamily,
    identity: object = { name: label, source },
  ) => {
    const available = family && entryAvailable?.(family, identity)
    if (
      available === true ||
      (available === undefined &&
        (!source || allowed.has(source.toUpperCase()) || isCompatibilityException))
    )
      return
    if (!source) return
    if (!bySource.has(source)) bySource.set(source, [])
    const items = bySource.get(source)
    if (!items?.includes(label)) items?.push(label)
  }

  const selectedRaceIsLegacyException = Boolean(
    permitsLegacyExceptions &&
      character.race &&
      character.raceSource &&
      XPHB_LEGACY_RACE_KEYS.has(`${character.race}|${character.raceSource}`),
  )
  flag(character.race, character.raceSource, selectedRaceIsLegacyException, 'race')
  if (character.subrace) {
    flag(
      getRaceDisplayName(character.race, character.subrace),
      character.subraceSource,
      selectedRaceIsLegacyException && character.subraceSource === character.raceSource,
      'subrace',
      {
        name: character.subrace,
        source: character.subraceSource,
        raceName: character.race,
        raceSource: character.raceSource,
      },
    )
  }

  for (const cls of character.classProgression) {
    flag(cls.name, cls.source, false, 'class')
    if (cls.subclass) {
      const subclassIsLegacyException = Boolean(
        permitsLegacyExceptions &&
          cls.subclassSource &&
          XPHB_LEGACY_SUBCLASS_KEYS.has(
            `${cls.name}|${cls.source}|${cls.subclass}|${cls.subclassSource}`,
          ),
      )
      flag(
        `${cls.subclass} (subclass)`,
        cls.subclassSource,
        subclassIsLegacyException,
        'subclass',
        {
          name: cls.subclass,
          source: cls.subclassSource,
          className: cls.name,
          classSource: cls.source,
        },
      )
    }
  }

  flag(character.background, character.backgroundSource, false, 'background')

  for (const feat of character.feats) {
    flag(
      feat.name,
      feat.source,
      permitsLegacyExceptions && XPHB_LEGACY_FEAT_KEYS.has(`${feat.name}|${feat.source}`),
      'feat',
    )
  }
  for (const feat of character.specialFeats ?? []) {
    flag(
      feat.name,
      feat.source,
      permitsLegacyExceptions && XPHB_LEGACY_FEAT_KEYS.has(`${feat.name}|${feat.source}`),
      'feat',
    )
  }
  for (const choice of character.classFeatChoices ?? []) {
    for (const feat of choice.feats) {
      flag(
        feat.name,
        feat.source,
        permitsLegacyExceptions && XPHB_LEGACY_FEAT_KEYS.has(`${feat.name}|${feat.source}`),
        'feat',
      )
    }
  }
  const disciplineSlots = character.mysticDisciplineReplacements?.length
    ? replayMysticDisciplines(character).slots
    : []
  for (const choice of effectiveSelections ?? character.classChoiceSelections ?? []) {
    if (choice.inactive && (effectiveSelections || !isFeatureLiteralChoiceId(choice.choiceId)))
      continue
    const currentDisciplines = disciplineSlots.filter(
      (slot) => slot.selection.choiceId === choice.choiceId,
    )
    for (const option of currentDisciplines.length
      ? currentDisciplines.map((slot) => slot.current)
      : choice.selected)
      flag(
        option.name,
        option.entityType === 'featureOption'
          ? option.source?.trim() || decodeFeatureOptionReference(option)?.source.toUpperCase()
          : option.source,
      )
  }

  return Array.from(bySource.entries()).map(([source, items]) => ({ source, items }))
}

/** List removed player selections once per printing and profile. */
export function getRemovedSpellSelections(character: Character, newProfiles: SpellProfile[]) {
  const selectedSpells = (profile: SpellProfile) => [
    ...profile.cantrips,
    ...profile.spellsKnown,
    ...profile.preparedSpells,
    ...(profile.choices?.flatMap((choice) => choice.selected) ?? []),
  ]
  const nextById = new Map(newProfiles.map((profile) => [profile.id, profile]))
  const removed: Array<{ name: string; source?: string; profile: string }> = []
  for (const previous of character.spells.spellProfiles) {
    const after = nextById.get(previous.id)
    const represented = new Set(
      after && selectedSpells(after).map((spell) => getSpellReferenceKey(spell)),
    )
    for (const spell of selectedSpells(previous)) {
      const key = getSpellReferenceKey(spell)
      if (represented.has(key)) continue
      represented.add(key)
      removed.push({ ...parseSpellReference(spell), profile: previous.label })
    }
  }
  return removed
}

/**
 * Returns a character patch removing player-selected spells whose sourcebook is no
 * longer present in effectiveSources, plus the matching provenance entries.
 * Returns null when nothing needs to change.
 *
 * fixedSpells (auto-granted by class/race features) are intentionally left alone
 * because they are tied to the entity, not to the sourcebook.
 */
export function pruneSpellsForDisabledSources(
  character: Character,
  effectiveSources: string[],
  previouslyEnabled?: ReadonlySet<string>,
  homebrewSpellAllowed?: (reference: string) => boolean | undefined,
): Pick<Character, 'spells' | 'provenance'> | null {
  const effectiveSet = new Set(effectiveSources.map((s) => s.toUpperCase()))

  const isSpellAllowed = (reference: string): boolean => {
    const homebrew = homebrewSpellAllowed?.(reference)
    if (homebrew !== undefined) return homebrew
    const source = parseSpellReference(reference).source?.toUpperCase()
    return !source || effectiveSet.has(source) || previouslyEnabled?.has(source) === false
  }

  let changed = false
  let workingCharacter = character
  // Racial choices own exact descriptor/printing tags as well as materialized
  // targets. Accumulate complete removals before the single source-settings write.
  for (const profile of character.spells.spellProfiles) {
    if (profile.type !== 'racial') continue
    for (const choice of profile.choices ?? []) {
      const selected = choice.selected.filter(isSpellAllowed)
      if (selected.length === choice.selected.length) continue
      const result = setRacialSpellChoice(
        workingCharacter,
        workingCharacter.provenance,
        profile.id,
        choice.id,
        selected,
      )
      workingCharacter = {
        ...workingCharacter,
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      }
      changed = true
    }
  }

  const nonracial = pruneNonracialSpellSelections(
    workingCharacter,
    workingCharacter.provenance,
    isSpellAllowed,
  )
  if (nonracial.characterPatch.spells) {
    workingCharacter = {
      ...workingCharacter,
      ...nonracial.characterPatch,
      provenance: nonracial.provenanceUpdate,
    }
    changed = true
  }
  const newProfiles = workingCharacter.spells.spellProfiles

  if (!changed) return null

  // Rebuild the set of spell keys still on the character so we can prune provenance
  const remainingKeys = new Set<string>()
  for (const profile of newProfiles) {
    for (const name of [
      ...profile.cantrips,
      ...profile.spellsKnown,
      ...profile.preparedSpells,
      ...(profile.fixedSpells ?? []),
    ]) {
      remainingKeys.add(normalizeKey(name))
    }
    for (const choice of profile.choices ?? []) {
      for (const name of choice.selected) {
        remainingKeys.add(normalizeKey(name))
      }
    }
  }

  let newProvenance = workingCharacter.provenance
  if (workingCharacter.provenance) {
    const filteredSpells: Record<string, SpellSourceTag[]> = {}
    for (const [key, tags] of Object.entries(workingCharacter.provenance.spells)) {
      if (remainingKeys.has(key)) {
        filteredSpells[key] = tags
      }
    }
    newProvenance = { ...workingCharacter.provenance, spells: filteredSpells }
  }

  return {
    spells: { ...workingCharacter.spells, spellProfiles: newProfiles },
    provenance: newProvenance,
  }
}
