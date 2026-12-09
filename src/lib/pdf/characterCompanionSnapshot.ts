import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { ABILITY_FULL_TO_ABBREV } from '@/lib/calculations/abilityNames'
import { formatModifier } from '@/lib/calculations/abilityScores'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { getEffectiveDefensiveTraits } from '@/lib/calculations/defensiveTraits'
import { getSkillAbility } from '@/lib/calculations/skills'
import { captureCompanionSnapshot } from '@/lib/character/companionSpellSheets'
import { SAVED_CHARACTER_SNAPSHOT_SOURCE } from '@/lib/schema/customCompanionSchema'
import type { Creature5e, GameData } from '@/types/5etools'
import type { CharacterAction } from '@/types/actions'
import type { Character } from '@/types/character'
import { getSheetActionDetails } from './characterSheetMapping2014'
import { projectCharacterSheetViewModel } from './characterSheetViewModel'

function getSubject(character: Character, data: GameData | null) {
  if (!data || !character.id || character.id.length > 180) return
  const filtered = filterCharacterGameData(data, {
    allowedSources: character.allowedSources,
    originSystem: character.originSystem,
    preferNewerPrintings: character.variantRules?.preferNewerPrintings,
  })
  const lookups = data.lookups ?? buildGameDataLookups(data)
  const calculation = getCachedCharacterCalculationContext(character, filtered, lookups)
  const { mergedRace, subraceData } = calculation.raceResolution
  if (
    !mergedRace ||
    (character.subrace && !subraceData) ||
    mergedRace.sourceIdentityConflict ||
    '_copy' in mergedRace
  )
    return
  const types = mergedRace.creatureTypes
  const type =
    types === undefined || (Array.isArray(types) && types.includes('humanoid'))
      ? 'humanoid'
      : Array.isArray(types) && types.includes('beast')
        ? 'beast'
        : undefined
  if (type) return { calculation, type, filtered, lookups }
}

export function canCaptureSavedCompanionSubject(character: Character, data: GameData | null) {
  return getSubject(character, data) !== undefined
}

export function captureSavedCompanionSubject(
  character: Character,
  data: GameData | null,
  spellSource: string,
) {
  const subject = getSubject(character, data)
  if (!subject) return
  const { type, filtered, lookups } = subject
  const legacy = spellSource.toUpperCase() === 'PHB'
  // The 2014 duplicate forms without equipment. Recalculate without item-derived stats.
  const calculation = legacy
    ? getCachedCharacterCalculationContext({ ...character, equipment: [] }, filtered, lookups)
    : subject.calculation
  const sheet = projectCharacterSheetViewModel(calculation, {
    ...lookups,
    sourceCatalog: filtered.sources,
    classChoiceFeatureCatalogs: calculation.lookups.primary.classChoiceFeatureCatalogs,
  })
  const defenses = getEffectiveDefensiveTraits(
    calculation.effects.declarations,
    calculation.effects.resolutionContext,
  )
  const saves = Object.fromEntries(
    [...sheet.savingThrowByAbility].flatMap(([ability, result]) =>
      result.proficient || result.modifier !== sheet.abilityModifiers[ability]
        ? [[ABILITY_FULL_TO_ABBREV[ability], formatModifier(result.modifier)]]
        : [],
    ),
  )
  const skills = Object.fromEntries(
    [...sheet.skillByName].flatMap(([skill, result]) => {
      const ability = getSkillAbility(skill)
      return result.proficient || (ability && result.modifier !== sheet.abilityModifiers[ability])
        ? [[skill, formatModifier(result.modifier)]]
        : []
    }),
  )
  function rules(test: (kind: CharacterAction['kind']) => boolean) {
    return (
      sheet.actions
        // The spellcasting block carries spell references without duplicating every description.
        .filter((action) => action.active && action.source.kind !== 'spell' && test(action.kind))
        .flatMap((action) => {
          const mechanics = getSheetActionDetails(action, (bonus) => `{@hit ${bonus}}`)
          const entries = [mechanics.join('; '), action.description].filter(Boolean)
          return entries.length ? [{ name: action.name, entries }] : []
        })
    )
  }
  const spellcasting = sheet.spellcastingPages.flatMap(({ detail, spellRows }) => {
    const wizardSpellbook =
      detail.classDetail?.className === 'Wizard' &&
      ['PHB', 'XPHB'].includes(detail.classDetail.classSource ?? '')
    const available = spellRows.filter(
      (spell) =>
        (legacy || spell.name.toLowerCase() !== 'simulacrum') &&
        (spell.prepared ||
          spell.castOnly ||
          spell.castingTime === 'Ritual only' ||
          (wizardSpellbook && spell.ritual) ||
          spell.level === 'C'),
    )
    if (!available.length) return []
    const details = [
      detail.spellAttackBonus != null && `{@hit ${detail.spellAttackBonus}} to hit`,
      detail.spellSaveDC != null && `Save DC ${detail.spellSaveDC}`,
    ].filter(Boolean)
    const spells = new Map<string, string[]>()
    for (const { name, level } of available) {
      const group = spells.get(level)
      if (group) group.push(name)
      else spells.set(level, [name])
    }
    return [
      {
        name: `${detail.sourceName} Spellcasting`,
        headerEntries: [
          ...(details.length ? [details.join(', ')] : []),
          ...[...spells].map(
            ([level, entries]) =>
              `${level === 'C' ? 'Cantrips' : `Level ${level}`}: ${entries.join(', ')}`,
          ),
        ],
      },
    ]
  })
  const base: Creature5e = {
    ...Object.fromEntries(
      Object.entries(sheet.effectiveAbilityScores).map(([ability, score]) => [
        ABILITY_FULL_TO_ABBREV[ability],
        score,
      ]),
    ),
    name: character.name,
    source: SAVED_CHARACTER_SNAPSHOT_SOURCE,
    type,
    size: sheet.sizeSummary ? [sheet.sizeSummary] : undefined,
    ac: [sheet.effectiveArmorClass],
    hp: { average: sheet.maxHP },
    speed: { ...sheet.movement.speeds, ...(sheet.movement.hover && { canHover: true }) },
    pb: sheet.proficiencyBonus,
    save: Object.keys(saves).length ? saves : undefined,
    saveProficiencies: [...sheet.savingThrowByAbility].flatMap(([ability, result]) =>
      result.proficient ? [ABILITY_FULL_TO_ABBREV[ability]] : [],
    ),
    skill: Object.keys(skills).length ? skills : undefined,
    skillProficiencies: [...sheet.skillByName].flatMap(([skill, result]) =>
      result.proficient ? [skill] : [],
    ),
    passive: 10 + (sheet.skillByName.get('perception')?.modifier ?? sheet.abilityModifiers.wisdom),
    senses: sheet.visionSummary ? [sheet.visionSummary] : undefined,
    languages: sheet.languageLabels,
    immune: defenses.damageImmunities,
    resist: defenses.damageResistances,
    conditionImmune: defenses.conditionImmunities,
    trait: rules((kind) => kind === 'passive'),
    action: rules((kind) => kind === 'attack' || kind === 'action' || kind === 'special'),
    bonus: rules((kind) => kind === 'bonus-action'),
    reaction: rules((kind) => kind === 'reaction'),
    spellcasting,
  }
  return captureCompanionSnapshot(base)
}
