import { ABILITY_CATALOG_FALLBACK, SKILL_CATALOG_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { ABILITY_FULL_TO_ABBREV } from '@/lib/calculations/abilityNames'
import { formatModifier } from '@/lib/calculations/abilityScores'
import { getNumericCreatureArmorClass } from '@/lib/calculations/classicCompanion'
import { getAbilityModifier } from '@/lib/calculations/gameRules'
import { getSkillAbility } from '@/lib/calculations/skills'
import {
  COMPANION_LIST_FIELDS,
  COMPANION_MOVEMENT_MODES,
  type EarnedCompanionOverrides,
  type ManualCompanionStatistics,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { CharacterCustomCompanion, OriginSystem } from '@/types/character'
import {
  applyEarnedCompanionSaveOverrides,
  applyManualCompanionSaves,
  type CompanionSaveTraining,
  getManualCompanionProficiency,
  getManualCompanionSaveTraining,
} from './companionSavingThrows'

const abilities = ABILITY_CATALOG_FALLBACK.map(({ abbreviation }) => abbreviation)
const skills = SKILL_CATALOG_FALLBACK.map(({ name }) => name)
type ListKey = keyof typeof COMPANION_LIST_FIELDS
export type CompanionSkill = (typeof skills)[number]
const textLists = ['vulnerable', 'resist', 'immune', 'conditionImmune', 'gear'] as const

type CompanionStatField =
  | 'creatureType'
  | 'armorClass'
  | 'maxHp'
  | 'ruleset'
  | 'challenge'
  | 'hitDice'
  | 'currentHp'
  | 'temporaryHp'
  | `movement.${(typeof COMPANION_MOVEMENT_MODES)[number]}`
  | `abilities.${(typeof abilities)[number]}`
  | `skills.${CompanionSkill}`
  | (typeof textLists)[number]

export type CompanionStatDraft = Partial<Record<CompanionStatField, string>> &
  Pick<ManualCompanionStatistics, 'senses' | 'languages' | 'skillTraining'>

function toInput(value: unknown) {
  return value === null
    ? ''
    : typeof value === 'string' || typeof value === 'number'
      ? String(value)
      : undefined
}

function listEntries(value: unknown) {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : undefined
}

function listInput(field: (typeof textLists)[number], value: unknown) {
  if (field === 'gear' && (Array.isArray(value) || typeof value === 'string'))
    return gearEntries(value).join('\n')
  return listEntries(value)?.join(', ')
}

export function companionGearLines(value: string) {
  return value
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
}

function gearEntries(value: unknown) {
  return (Array.isArray(value) ? value : [value]).flatMap((entry) => {
    if (typeof entry === 'string') return [entry]
    if (typeof entry !== 'object' || !entry || !('item' in entry) || typeof entry.item !== 'string')
      return []
    const quantity =
      'quantity' in entry && typeof entry.quantity === 'number' ? ` × ${entry.quantity}` : ''
    return [`{@item ${entry.item}}${quantity}`]
  })
}

export function companionGearEntries(creature?: Creature5e) {
  const entries = gearEntries(creature?.gear)
  return creature?.freeTextGear === true
    ? entries
    : entries.map((entry) =>
        /^[^{}|\n]*[^\s{}|]\|[A-Za-z][A-Za-z\d]{1,11}$/u.test(entry) ? `{@item ${entry}}` : entry,
      )
}

export function getNumericCompanionMaxHp(creature: Creature5e | undefined) {
  const { average, special } = creature?.hp ?? {}
  if (typeof average === 'number') return average
  if (typeof special !== 'string' || !/^\d+$/u.test(special.trim())) return
  const value = Number(special)
  return Number.isSafeInteger(value) ? value : undefined
}

export function getCompanionHpDefaults(maxHp: string, startingTemporaryHp = 0) {
  return {
    currentHp: /^\d+$/u.test(maxHp) ? maxHp : '',
    temporaryHp: String(startingTemporaryHp),
  }
}

function numericInput(value: unknown) {
  const input = toInput(value)
  return input && Number.isFinite(Number(input)) ? String(Number(input)) : undefined
}

export function initialManualStatDraft(
  companion?: Pick<
    CharacterCustomCompanion,
    'creatureType' | 'armorClass' | 'maxHp' | 'walkingSpeed' | 'statistics'
  >,
): CompanionStatDraft {
  const stats = companion?.statistics
  const draft: CompanionStatDraft = {
    creatureType: companion?.creatureType,
    armorClass: toInput(companion?.armorClass),
    maxHp: toInput(companion?.maxHp),
    ruleset: stats?.ruleset,
    challenge: stats?.challenge,
    hitDice: stats?.hitDice,
    currentHp: toInput(stats?.currentHp),
    temporaryHp: toInput(stats?.temporaryHp),
    senses: stats?.senses,
    languages: stats?.languages,
    skillTraining: stats?.skillTraining,
  }
  for (const mode of COMPANION_MOVEMENT_MODES) {
    draft[`movement.${mode}`] = toInput(
      stats?.movement?.[mode] === undefined && mode === 'walk'
        ? companion?.walkingSpeed
        : stats?.movement?.[mode],
    )
  }
  for (const key of abilities) {
    draft[`abilities.${key}`] = toInput(stats?.abilities?.[key])
  }
  for (const key of skills) draft[`skills.${key}`] = toInput(stats?.skills?.[key])
  for (const key of textLists) draft[key] = listInput(key, stats?.[key])
  return draft
}

export function manualStatDefaults(creature: Creature5e | undefined, ruleset: OriginSystem) {
  const type = typeof creature?.type === 'object' ? creature.type?.type : creature?.type
  const cr = creature?.cr
  const defaults: CompanionStatDraft = {
    creatureType: typeof type === 'string' ? type : undefined,
    armorClass: toInput(getNumericCreatureArmorClass(creature?.ac?.[0])),
    maxHp: toInput(getNumericCompanionMaxHp(creature)),
    ruleset,
    challenge: toInput(typeof cr === 'object' ? cr.cr : cr),
    hitDice: creature?.hp?.formula,
    senses: listEntries(creature?.senses),
    languages: listEntries(creature?.languages),
  }
  for (const mode of COMPANION_MOVEMENT_MODES) {
    const speed = creature?.speed?.[mode]
    defaults[`movement.${mode}`] = numericInput(
      typeof speed === 'object' && speed !== null && 'number' in speed ? speed.number : speed,
    )
  }
  for (const key of abilities) {
    defaults[`abilities.${key}`] = toInput(creature?.[key])
  }
  for (const key of textLists)
    defaults[key] =
      key === 'gear'
        ? companionGearEntries(creature).join('\n') || undefined
        : listInput(key, creature?.[key])
  return defaults
}

function numberMap<Key extends string>(
  keys: readonly Key[],
  value: (key: Key) => string | undefined,
) {
  const result: Partial<Record<Key, number | null>> = {}
  for (const key of keys) {
    const input = value(key)
    if (input !== undefined) result[key] = input === '' ? null : Number(input)
  }
  return Object.keys(result).length ? result : undefined
}

export function readManualStatDraft(
  draft: CompanionStatDraft,
  previous?: ManualCompanionStatistics,
  saveTraining?: CompanionSaveTraining,
) {
  const movement = numberMap(COMPANION_MOVEMENT_MODES, (key) => draft[`movement.${key}`])
  const walkingSpeed = movement?.walk
  // Numeric walking overrides keep the existing persisted field.
  if (typeof walkingSpeed === 'number') delete movement?.walk
  const stats: ManualCompanionStatistics = {
    ruleset: draft.ruleset as OriginSystem | undefined,
    challenge: draft.challenge,
    hitDice: draft.hitDice,
    spellcastingText: previous?.spellcastingText,
    ownerScaling: previous?.ownerScaling,
    currentHp: draft.currentHp ? Number(draft.currentHp) : undefined,
    temporaryHp: draft.temporaryHp ? Number(draft.temporaryHp) : undefined,
    movement: movement && Object.keys(movement).length ? movement : undefined,
    abilities: numberMap(abilities, (key) => draft[`abilities.${key}`]),
    saves: saveTraining ? undefined : previous?.saves,
    saveTraining: saveTraining
      ? Object.keys(saveTraining).length
        ? saveTraining
        : undefined
      : previous?.saveTraining,
    skills: numberMap(skills, (key) => draft[`skills.${key}`]),
    skillTraining: draft.skillTraining,
    senses: draft.senses,
    languages: draft.languages,
  }
  for (const key of textLists) {
    const input = draft[key]
    if (input !== undefined) {
      stats[key] =
        input === listInput(key, previous?.[key])
          ? previous?.[key]
          : key === 'gear'
            ? companionGearLines(input)
            : input
                .split(',')
                .map((item) => item.trim())
                .filter(Boolean)
    }
  }
  return {
    creatureType: draft.creatureType?.trim() || undefined,
    armorClass: draft.armorClass ? Number(draft.armorClass) : undefined,
    maxHp: draft.maxHp ? Number(draft.maxHp) : undefined,
    walkingSpeed: walkingSpeed ?? undefined,
    statistics: Object.values(stats).some((value) => value !== undefined) ? stats : undefined,
  }
}

function withNumericOverrides(
  defaults: Record<string, unknown> | undefined,
  overrides: Record<string, number | null | undefined> | undefined,
  format = (value: number): number | string => value,
) {
  if (!overrides) return defaults
  const entries = { ...defaults }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) delete entries[key]
    else if (value !== undefined) entries[key] = format(value)
  }
  return entries
}

export function getCompanionFixedSkillTotals(stats?: ManualCompanionStatistics) {
  if (!stats?.skillTraining || !stats.skills) return stats?.skills
  return Object.fromEntries(
    Object.entries(stats.skills).filter(
      ([skill]) => stats.skillTraining?.[skill as CompanionSkill] === undefined,
    ),
  )
}

export function getCompanionSkillAbility(skill: CompanionSkill) {
  const ability = getSkillAbility(skill)
  return ability ? (ABILITY_FULL_TO_ABBREV[ability] as (typeof abilities)[number]) : undefined
}

export function hasCompanionSkillTraining(source: Creature5e | undefined, skill: CompanionSkill) {
  return Array.isArray(source?.skillProficiencies)
    ? source.skillProficiencies.includes(skill)
    : source?.skill?.[skill] != null
}

export function getCompanionSkill(
  source: Creature5e | undefined,
  skill: CompanionSkill,
  score: number | undefined,
  proficiency: number,
  training: boolean | undefined,
  legacy: number | null | undefined,
  sourceProficiency = proficiency,
) {
  const ability = getCompanionSkillAbility(skill)
  const modifier = score === undefined ? undefined : getAbilityModifier(score)
  if (training !== undefined)
    return {
      trained: training,
      total: modifier === undefined ? undefined : modifier + (training ? proficiency : 0),
    }
  if (legacy !== undefined) return { trained: legacy !== null, total: legacy ?? modifier }

  const trained = hasCompanionSkillTraining(source, skill)
  const original = source?.skill?.[skill]
  const originalScore = ability && source?.[ability]
  const numeric = numericInput(original)
  if (numeric !== undefined && typeof originalScore === 'number' && modifier !== undefined) {
    const previousModifier = getAbilityModifier(originalScore)
    const adjustment = Number(numeric) - previousModifier
    // Rebase recognizable proficiency and Expertise without guessing conditional bonuses.
    const ranks =
      trained &&
      sourceProficiency > 0 &&
      (adjustment === sourceProficiency || adjustment === 2 * sourceProficiency)
        ? adjustment / sourceProficiency
        : 0
    return { trained, total: modifier + adjustment + ranks * (proficiency - sourceProficiency) }
  }
  return {
    trained,
    total: typeof original === 'string' || typeof original === 'number' ? original : modifier,
  }
}

export function applyCompanionStatOverrides(
  base: Creature5e,
  overrides: EarnedCompanionOverrides,
  proficiency: number,
  sourceProficiency = proficiency,
) {
  const { statistics: stats, size, creatureType, armorClass, maxHp, walkingSpeed } = overrides
  const hp = { ...base.hp }
  if (maxHp !== undefined) hp.average = maxHp
  if (stats?.hitDice !== undefined) hp.formula = stats.hitDice || undefined
  const speed = walkingSpeed === undefined ? base.speed : { ...base.speed, walk: walkingSpeed }
  const creature: Creature5e = {
    ...base,
    ...(size && { size: [size] }),
    ...(creatureType && { type: creatureType }),
    ...(armorClass !== undefined && { ac: [armorClass] }),
    ...(maxHp !== undefined || stats?.hitDice !== undefined ? { hp } : {}),
    ...(stats?.challenge !== undefined && { cr: stats.challenge || undefined }),
    speed: withNumericOverrides(speed, stats?.movement),
  }
  if (!stats) return creature
  for (const key of abilities) {
    const score = stats.abilities?.[key]
    if (score !== undefined) creature[key] = score ?? undefined
  }
  for (const key of Object.keys(COMPANION_LIST_FIELDS) as ListKey[]) {
    if (stats[key] !== undefined) creature[key] = stats[key]
  }
  if (stats.gear !== undefined) creature.freeTextGear = true
  if (stats.spellcastingText) {
    creature.spellcasting = [
      ...(creature.spellcasting ?? []),
      { name: 'Spellcasting notes', headerEntries: [stats.spellcastingText] },
    ]
  }
  const skillMap = { ...creature.skill }
  const sourceTraining = Array.isArray(base.skillProficiencies)
    ? new Set(base.skillProficiencies)
    : undefined
  for (const skill of skills) {
    const key = getCompanionSkillAbility(skill)
    const training = stats.skillTraining?.[skill]
    const legacy = stats.skills?.[skill]
    const inherited = base.skill?.[skill] != null
    if (
      training === undefined &&
      legacy === undefined &&
      (!inherited ||
        (sourceProficiency === proficiency && (!key || stats.abilities?.[key] === undefined)))
    )
      continue
    const result = getCompanionSkill(
      base,
      skill,
      key ? creature[key] : undefined,
      proficiency,
      training,
      legacy,
      sourceProficiency,
    )
    if (training === false || (training === undefined && legacy === null)) {
      delete skillMap[skill]
      sourceTraining?.delete(skill)
    } else if (result.trained || inherited) {
      skillMap[skill] =
        typeof result.total === 'number' ? formatModifier(result.total) : (result.total ?? '')
      if (result.trained) sourceTraining?.add(skill)
    }
  }
  creature.skill = Object.keys(skillMap).length ? skillMap : undefined
  if (sourceTraining) creature.skillProficiencies = [...sourceTraining]
  if (
    stats.abilities?.wis !== undefined ||
    stats.skills?.perception !== undefined ||
    stats.skillTraining?.perception !== undefined ||
    sourceProficiency !== proficiency
  ) {
    const perception = creature.skill?.perception
    const numericPerception = numericInput(perception)
    const inheritedPerception = numericInput(base.skill?.perception)
    const before =
      inheritedPerception !== undefined
        ? Number(inheritedPerception)
        : base.wis === undefined
          ? undefined
          : getAbilityModifier(base.wis)
    const after =
      numericPerception !== undefined
        ? Number(numericPerception)
        : creature.wis === undefined
          ? undefined
          : getAbilityModifier(creature.wis)
    if (typeof base.passive === 'number' && before !== undefined && after !== undefined)
      creature.passive = base.passive + after - before
    else if (
      base.passive === undefined ||
      stats.skills?.perception !== undefined ||
      stats.skillTraining?.perception !== undefined
    )
      creature.passive = after === undefined ? undefined : 10 + after
  }
  return creature
}

export function applyManualCompanionStats(base: Creature5e, companion: CharacterCustomCompanion) {
  const frozenBonus = companion.snapshot ? base.pb : undefined
  const challenge = companion.statistics?.challenge ?? base.cr
  const proficiency = getManualCompanionProficiency(challenge, frozenBonus).bonus
  const source = getManualCompanionProficiency(base.cr, frozenBonus)
  const sourceProficiency =
    source.hasRating || typeof frozenBonus === 'number' ? source.bonus : proficiency
  const creature = applyCompanionStatOverrides(base, companion, proficiency, sourceProficiency)
  const stats = companion.statistics
  if (!companion.snapshot) return applyManualCompanionSaves(base, creature, stats)
  return applyEarnedCompanionSaveOverrides(
    base,
    creature,
    stats && { ...stats, saveTraining: getManualCompanionSaveTraining(base, stats) },
    getManualCompanionProficiency(creature.cr, base.pb).bonus,
  )
}
