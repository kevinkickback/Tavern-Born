import { ABILITY_FULL_TO_ABBREV } from '@/lib/calculations/abilityNames'
import type { AbilityName } from '@/lib/calculations/abilityScores'
import { ALL_SKILLS, getSkillAbility } from '@/lib/calculations/skills'
import { formatCompanionRuleEntry, getCompanionStats } from '@/lib/character/companionStats'
import { renderEntriesToText } from '@/lib/entryText'
import type { CharacterSheetViewModel } from './characterSheetViewModel'

export function getCompanionSheetValues(
  viewModel: CharacterSheetViewModel,
  companion = viewModel.companions[0],
) {
  return getCompanionStats(companion, {
    classProgression: viewModel.character.classProgression,
    proficiencyBonus: viewModel.proficiencyBonus,
    abilityModifiers: viewModel.abilityModifiers,
    spellcastingDetails: viewModel.spellcastingDetails,
  })
}

export function renderCompanionEntries(entries: readonly unknown[] | undefined): string {
  return renderEntriesToText(entries?.map((entry) => formatCompanionRuleEntry(entry, undefined)))
    .replace(/\bmw\b(?=\s+(?:\(|[+-]?\d|your|to hit))/gu, 'Melee Weapon Attack:')
    .replace(/\brw\b(?=\s+(?:\(|[+-]?\d|your|to hit))/gu, 'Ranged Weapon Attack:')
    .replace(/\bm\b(?=\s+(?:[+-]?\d|Bonus equals|your spell attack))/gu, 'Melee Attack Roll:')
    .replace(/\br\b(?=\s+(?:[+-]?\d|Bonus equals|your spell attack))/gu, 'Ranged Attack Roll:')
}

/** Template-independent facts: a replacement layout can consume the same companion projection. */
export function buildCompanionSheetData(
  vm: CharacterSheetViewModel,
  companion: CharacterSheetViewModel['companions'][number],
) {
  const { creature, stat, summary, armorClass, maxHp, proficiency, spellAttackBonus, hitDice } =
    getCompanionSheetValues(vm, companion)
  const bonus = (value: unknown) =>
    typeof value === 'number'
      ? `${value >= 0 ? '+' : ''}${value}`
      : typeof value === 'string'
        ? value
        : ''
  const companionBonus = (value: unknown) => {
    const match =
      typeof value === 'string' && /^([+-]?\d+)\s*(?:\+|plus)\s*PB(?:\s*×\s*(2))?$/u.exec(value)
    return match
      ? bonus(Number(match[1]) + vm.proficiencyBonus * Number(match[2] ?? 1))
      : bonus(value)
  }
  const addsProficiencyToChecksAndSaves =
    !companion.manualCompanionType &&
    !companion.classicRangerLevel &&
    (creature?.trait ?? []).some((trait) =>
      /add your proficiency bonus to any ability check or saving throw/iu.test(
        renderCompanionEntries(trait.entries),
      ),
    )
  const checkBonus = (value: string) =>
    addsProficiencyToChecksAndSaves && /^[+-]?\d+$/u.test(value)
      ? bonus(Number(value) + vm.proficiencyBonus)
      : value
  const abilities = (stat?.abilities ?? []).map((ability) => ({
    ...ability,
    modifier: ability.score == null ? '' : ability.modifier,
    save: checkBonus(
      companionBonus(creature?.save?.[ability.key]) ||
        (ability.score == null ? '' : ability.modifier),
    ),
    trained: creature?.save?.[ability.key] != null,
  }))
  const skills = ALL_SKILLS.map((name) => {
    const key = ABILITY_FULL_TO_ABBREV[getSkillAbility(name) ?? '']
    return {
      name,
      modifier: checkBonus(
        companionBonus(creature?.skill?.[name]) ||
          abilities.find((ability) => ability.key === key)?.modifier ||
          '',
      ),
      trained: creature?.skill?.[name] != null,
    }
  })
  const movement = Object.fromEntries(
    Object.entries(creature?.speed ?? {}).map(([mode, value]) => {
      const speed =
        typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
      return [
        mode,
        typeof value === 'number'
          ? String(value)
          : speed?.number != null
            ? `${speed.number}${speed.condition ? ` ${speed.condition}` : ''}`
            : '',
      ]
    }),
  )
  const actions = (creature?.action ?? []).map((action) => {
    const raw = JSON.stringify(action.entries ?? [])
    const hit = /\{@hit ([+-]?\d+)\}( plus PB)?/u.exec(raw)
    const flatHit = /\{@h\}\s*(\d+) ([a-z]+) damage/iu.exec(raw)
    const fixed = companion.classicRangerLevel ? flatHit : null
    // A separate save effect belongs in the full description, outside the fixed hit.
    const rolled = fixed
      ? /^\s+plus\s+(?:\d+\s+\()?\{@damage [^}]+\}\)?(?: [a-z]+ damage)?/iu.exec(
          raw.slice(fixed.index + fixed[0].length),
        )?.[0]
      : raw
    const damage =
      /\{@damage ([^}|]+)[^}]*\}\)?(?: plus (PB)| plus your (strength|dexterity|constitution|intelligence|wisdom|charisma) modifier)?(?: ([a-z]+) damage)?/iu.exec(
        rolled ?? '',
      )
    const damageParts = damage
      ? [
          damage[1].replace(/\bPB\b/gu, String(vm.proficiencyBonus)),
          damage[2]
            ? `+ ${vm.proficiencyBonus}`
            : damage[3]
              ? `${vm.abilityModifiers[damage[3].toLowerCase() as AbilityName] >= 0 ? '+' : '-'} ${Math.abs(vm.abilityModifiers[damage[3].toLowerCase() as AbilityName])}`
              : '',
          damage[4],
        ]
      : []
    // Mixed hits use short type labels in the narrow cell. The description retains full labels.
    const damageSummary =
      fixed && damage
        ? `${fixed[1]} ${fixed[2].slice(0, 4)} + ${damage[1].replace(/\s+/gu, '')} ${damage[4]?.slice(0, 4) ?? ''}`.trimEnd()
        : fixed
          ? `${fixed[1]} ${fixed[2]}`
          : damageParts.filter(Boolean).join(' ') || (flatHit ? `${flatHit[1]} ${flatHit[2]}` : '')
    return {
      name: action.name ?? '',
      bonus: hit
        ? bonus(Number(hit[1]) + (hit[2] ? vm.proficiencyBonus : 0))
        : /\{@hitYourSpellAttack\b/u.test(raw)
          ? bonus(spellAttackBonus)
          : '',
      damage: damageSummary,
    }
  })
  const sections = stat?.sections ?? []
  const renderSection = (section: (typeof sections)[number]) =>
    `${section.title.toUpperCase()}\n${renderCompanionEntries([...section.intro, ...section.entries])}`
  return {
    name: companion.name,
    notes: [
      companion.manualCompanionType && `Companion type: ${companion.manualCompanionType}`,
      companion.notes,
    ]
      .filter(Boolean)
      .join('\n\n'),
    creature: creature?.name ?? companion.name,
    boundTo: companion.name ? vm.character.name : '',
    size: summary?.sizes.join('/') ?? '',
    type: summary?.creatureType ?? '',
    alignment: summary?.alignment ?? '',
    armorClass: armorClass || summary?.armorClass || '',
    maxHp: maxHp || summary?.hitPoints || '',
    currentHp: String(companion.currentHp ?? ''),
    temporaryHp: String(companion.temporaryHp ?? ''),
    hitDice,
    proficiency,
    passive:
      creature?.passive == null
        ? ''
        : String(
            typeof creature.passive === 'number' && addsProficiencyToChecksAndSaves
              ? creature.passive + vm.proficiencyBonus
              : creature.passive,
          ),
    abilities,
    skills,
    movement,
    actions,
    senses: (creature?.senses ?? []).filter((sense): sense is string => typeof sense === 'string'),
    defenses: {
      immune: creature?.immune ?? [],
      resist: creature?.resist ?? [],
      vulnerable: creature?.vulnerable ?? [],
      conditions: creature?.conditionImmune ?? [],
    },
    attacks: sections
      .filter((section) => section.id === 'actions')
      .map(renderSection)
      .join('\n\n'),
    traits: [
      companion.source ? `Source: ${companion.source}` : '',
      companion.className ? `Class: ${companion.className}` : '',
      ...(stat?.core ?? []).map((line) => `${line.label}: ${renderCompanionEntries([line.value])}`),
      ...(stat?.details ?? []).map(
        (line) => `${line.label}: ${renderCompanionEntries([line.value])}`,
      ),
      ...sections.filter((section) => section.id !== 'actions').map(renderSection),
      ...(stat?.footer ?? []).map(
        (line) => `${line.label}: ${renderCompanionEntries([line.value])}`,
      ),
    ]
      .filter(Boolean)
      .join('\n\n'),
  }
}
