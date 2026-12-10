import { ABILITY_FULL_TO_ABBREV } from '@/lib/calculations/abilityNames'
import { ALL_SKILLS, getSkillAbility } from '@/lib/calculations/skills'
import { formatCompanionCheckBonus, getCompanionStats } from '@/lib/character/companionStats'
import {
  companionGearEntries,
  getCompanionFixedSkillTotals,
} from '@/lib/character/manualCompanionStats'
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

export function getCompanionReferenceLabel(
  companion: CharacterSheetViewModel['companions'][number] | undefined,
) {
  if (companion?.referenceOnly)
    return companion.battleFamiliar || companion.summonReference
      ? 'Short-lived spell reference'
      : 'Short-lived feature reference'
}

/** Template-independent facts: a replacement layout can consume the same companion projection. */
export function buildCompanionSheetData(
  vm: CharacterSheetViewModel,
  companion: CharacterSheetViewModel['companions'][number],
) {
  const {
    creature,
    stat,
    summary,
    armorClass,
    maxHp,
    proficiency,
    spellAttackBonus,
    hitDice,
    bondProficiency,
    sheetHp,
  } = getCompanionSheetValues(vm, companion)
  const bonus = (value: unknown) =>
    typeof value === 'number'
      ? `${value >= 0 ? '+' : ''}${value}`
      : typeof value === 'string'
        ? value
        : ''
  const checkBonus = (value: string) => formatCompanionCheckBonus(value, bondProficiency)
  const abilities = (stat?.abilities ?? []).map((ability) => ({
    ...ability,
    modifier: ability.score == null ? '' : ability.modifier,
    save: checkBonus(
      bonus(creature?.save?.[ability.key]) || (ability.score == null ? '' : ability.modifier),
    ),
    trained: Array.isArray(creature?.saveProficiencies)
      ? creature.saveProficiencies.includes(ability.key)
      : creature?.save?.[ability.key] != null,
  }))
  const explicitSkills: Readonly<Record<string, number | null | undefined>> | undefined =
    getCompanionFixedSkillTotals(companion.overrides?.statistics) ?? companion.explicitSkillTotals
  const skills = ALL_SKILLS.map((name) => {
    const key = ABILITY_FULL_TO_ABBREV[getSkillAbility(name) ?? '']
    return {
      name,
      modifier: formatCompanionCheckBonus(
        bonus(creature?.skill?.[name]) ||
          abilities.find((ability) => ability.key === key)?.modifier ||
          '',
        explicitSkills?.[name] == null ? bondProficiency : 0,
      ),
      trained: Array.isArray(creature?.skillProficiencies)
        ? creature.skillProficiencies.includes(name)
        : creature?.skill?.[name] != null,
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
    const hit = /\{@hit ([+-]?\d+)\}/u.exec(raw)
    const flatHit = /\{@h\}\s*(\d+) ([a-z]+) damage/iu.exec(raw)
    const fixed = companion.classicRangerLevel ? flatHit : null
    // A separate save effect belongs in the full description, outside the fixed hit.
    const rolled = fixed
      ? /^\s+plus\s+(?:\d+\s+\()?\{@damage [^}]+\}\)?(?: [a-z]+ damage)?/iu.exec(
          raw.slice(fixed.index + fixed[0].length),
        )?.[0]
      : raw
    const damage = /\{@damage ([^}|]+)[^}]*\}\)?(?: ([a-z]+) damage)?/iu.exec(rolled ?? '')
    const damageParts = damage ? [damage[1], damage[2]] : []
    const addedDamage =
      !fixed &&
      damage &&
      /^(?: plus )\{@damage ([^{}|]+)\} ([a-z]+) damage/iu.exec(
        raw.slice(damage.index + damage[0].length),
      )
    // Mixed hits use short type labels in the narrow cell. The description retains full labels.
    const damageSummary =
      fixed && damage
        ? `${fixed[1]} ${fixed[2].slice(0, 4)} + ${damage[1].replace(/\s+/gu, '')} ${damage[2]?.slice(0, 4) ?? ''}`.trimEnd()
        : fixed
          ? `${fixed[1]} ${fixed[2]}`
          : addedDamage && damage
            ? `${damage[1].replace(/\s+/gu, '')} ${damage[2]?.slice(0, 4) ?? ''} + ${addedDamage[1]} ${addedDamage[2].slice(0, 4)}`
            : damageParts.filter(Boolean).join(' ') ||
              (flatHit ? `${flatHit[1]} ${flatHit[2]}` : '')
    return {
      name: action.name ?? '',
      bonus: hit
        ? bonus(Number(hit[1]))
        : /\{@hitYourSpellAttack\b/u.test(raw)
          ? bonus(spellAttackBonus)
          : '',
      damage: damageSummary,
    }
  })
  const sections = stat?.sections ?? []
  const effectiveMaxHp = maxHp || summary?.hitPoints || ''
  const gear = companionGearEntries(creature)
  const renderSection = (section: (typeof sections)[number]) =>
    `${section.title.toUpperCase()}\n${renderEntriesToText([...section.intro, ...section.entries])}`
  return {
    name: companion.name,
    notes: [
      getCompanionReferenceLabel(companion),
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
    maxHp: effectiveMaxHp,
    currentHp: String(sheetHp.currentHp),
    temporaryHp: String(sheetHp.temporaryHp),
    hitDice,
    proficiency,
    passive: String(creature?.passive ?? ''),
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
      companion.featureSource && companion.featureSource !== companion.source
        ? `Feature rules: ${companion.featureSource}`
        : '',
      companion.className ? `Class: ${companion.className}` : '',
      ...(stat?.core ?? []).map((line) => `${line.label}: ${renderEntriesToText([line.value])}`),
      ...(stat?.details ?? []).map((line) => `${line.label}: ${renderEntriesToText([line.value])}`),
      ...sections.filter((section) => section.id !== 'actions').map(renderSection),
      ...(stat?.footer ?? []).map(
        (line) =>
          `${line.label}: ${renderEntriesToText(line.label === 'Gear' && gear.length ? gear : [line.value])}`,
      ),
    ]
      .filter(Boolean)
      .join('\n\n'),
  }
}
