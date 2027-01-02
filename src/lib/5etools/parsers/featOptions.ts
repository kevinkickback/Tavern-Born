import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Feat5e } from '@/types/5etools'
import {
  ARCANA_CASTING_ABILITIES,
  getArcanaCastingFeatRule,
  isArcanaCastingFeat,
} from '../arcanaFeatSpellRules'
import { isRuneShaperFeat } from '../classicBackgroundFeatRules'
import { getClassicBackgroundSetupRule } from '../classicBackgroundSetupRules'
import {
  coreFeatCastingAbilities,
  formatCoreFeatSpellFilter,
  getCoreFeatSpellKind,
  getCoreFeatSpellRule,
  getPreparedRitualPickCount,
  hasAlignmentFeatSpellLists,
} from '../coreFeatSpellRules'
import { getFeatSkillChoiceBlocks, hasExpertiseChoice } from '../featExpertiseRules'
import {
  getFeatOptionalFeatureKind,
  getFeatOptionalFeatureSetupRule,
} from '../featOptionalFeatureRules'
import {
  getFeatToolChoiceRule,
  getResilientFeatRule,
  getWeaponMasterFeatRule,
} from '../featProficiencyRules'
import { isAuditedSkilledFeat, isSkilledFeatTarget } from '../featSkillRules'
import { getDeclaredFeatOptionGroups } from '../homebrewChoiceRules'
import { getHomebrewFeatSpellDeclarations } from '../homebrewFeatSpells'
import { getInheritedFeatSpellRule, isInheritedFeatSpellPrinting } from '../inheritedFeatSpellRules'
import { getRevisedWeaponMasterRule, isRevisedWeaponMaster } from '../revisedWeaponMasterRules'
import { getStrixhavenSpellRule } from '../strixhavenSpellRules'
import { asArray, asObject } from './shared'

// ── Types ─────────────────────────────────────────────────────────────────────

interface FeatAdditionalSpellEntry {
  name?: string
  ability?: string
  innate?: unknown
  known?: unknown
}

export type FeatOptionStep =
  | {
      kind: 'homebrewSpellBlock'
      label: string
      classOptions: Array<{ name: string; label: string }>
    }
  | {
      kind: 'spellcastingClass'
      label: string
      /** Each class option drawn from the feat's additionalSpells entries. */
      classOptions: Array<{ name: string; ability?: string; label?: string }>
    }
  | {
      kind: 'spells'
      declarationId?: string
      label: string
      count: number
      /** Raw 5etools filter string, e.g. "level=0|class=Bard" */
      chooseFilter: string
      pool?: readonly string[]
      requireUniquePrinting?: true
      optionLabels?: Readonly<Record<string, string>>
    }
  | {
      kind: 'proficiency'
      label: string
      domain: 'skills' | 'languages' | 'tools' | 'weapons'
      count: number
      /** Non-empty = constrained pool; empty/undefined = open-ended. */
      optionPool?: string[]
      /** Skilled shares its picks with the tool proficiency catalog. */
      includesTools?: true
    }
  | { kind: 'abilityScore'; label: string; from: string[]; setsSpellcastingAbility?: true }
  | { kind: 'spellcastingAbility'; label: string; from: string[] }
  | { kind: 'spellListOwner'; label: string }
  | { kind: 'featVariant'; label: string; options: string[] }
  | { kind: 'optionalFeature'; label: string; featureType: string; count: number }
  | { kind: 'optionalFeatures'; label: string; count: number }
  | { kind: 'maneuverAbility'; label: string; from: readonly string[] }
  | { kind: 'weaponMastery'; label: string }
  | { kind: 'expertise'; label: string }

// ── Filter parser ─────────────────────────────────────────────────────────────

/** Parse a 5etools spell-filter string into structured components. */
interface FeatSpellFilter {
  level?: number[]
  school?: string[]
  className?: string
  ritual?: true
  spellAttack?: true
}

export function parseFeatSpellFilter(filter: string): FeatSpellFilter {
  const result: FeatSpellFilter = {}
  for (const part of filter.split('|')) {
    if (part.startsWith('level=')) {
      result.level = part
        .slice(6)
        .split(';')
        .map(Number)
        .filter((n) => !Number.isNaN(n))
    } else if (part.startsWith('school=')) {
      result.school = part.slice(7).split(';')
    } else if (part.startsWith('class=')) {
      result.className = part.slice(6)
    } else if (part === 'components & miscellaneous=ritual') {
      result.ritual = true
    } else if (part === 'spell attack=m;r;o') {
      result.spellAttack = true
    }
  }
  return result
}

// ── Entry parsers ─────────────────────────────────────────────────────────────

/** Collect choose entries from a single additionalSpells entry. */
function collectChooseEntries(
  entry: FeatAdditionalSpellEntry,
): Array<{ count: number; chooseFilter: string }> {
  const picks: Array<{ count: number; chooseFilter: string }> = []
  const collect = (list: unknown) => {
    for (const item of asArray(list)) {
      const { choose, count } = asObject(item)
      if (typeof choose === 'string')
        picks.push({ count: typeof count === 'number' ? count : 1, chooseFilter: choose })
    }
  }
  for (const list of Object.values(asObject(entry.known))) collect(list)
  for (const schedule of Object.values(asObject(entry.innate))) {
    for (const [frequency, group] of Object.entries(asObject(schedule))) {
      if (frequency === 'daily' || frequency === 'rest') {
        for (const list of Object.values(asObject(group))) collect(list)
      } else collect(group)
    }
  }

  return picks
}

function spellStepLabel(count: number, filter: string): string {
  const parsed = parseFeatSpellFilter(filter)
  const levelText = parsed.level?.map((l) => (l === 0 ? 'cantrip' : `${l}st-level`)).join('/')
  const classText = parsed.className ? ` ${parsed.className}` : ''
  if (parsed.ritual)
    return `Choose ${count}${classText} 1st-level ritual spell${count !== 1 ? 's' : ''}`
  if (parsed.spellAttack)
    return `Choose ${count}${classText} attack cantrip${count !== 1 ? 's' : ''}`
  return `Choose ${count}${classText} ${levelText ?? 'spell'}${count !== 1 ? 's' : ''}`
}

// ── Main API ──────────────────────────────────────────────────────────────────

/**
 * Derive wizard steps from a feat's structured 5etools fields.
 * Returns [] for feats with no follow-up choices required.
 */
export function deriveFeatOptionSteps(
  feat: Feat5e,
  characterLevel = 1,
  homebrewBlockId?: string,
): FeatOptionStep[] {
  const blocks = getHomebrewFeatSpellDeclarations(feat)
  if (blocks.length) {
    const block = homebrewBlockId
      ? blocks.find(({ id }) => id === homebrewBlockId)
      : blocks.length === 1
        ? blocks[0]
        : undefined
    let choiceIndex = 0
    return [
      ...(blocks.length > 1 || (homebrewBlockId && !block)
        ? [
            {
              kind: 'homebrewSpellBlock' as const,
              label: 'Choose a spell package',
              classOptions: blocks.map(({ id, label }) => ({ name: id, label })),
            },
          ]
        : []),
      ...(block?.rule.kind === 'scheduled'
        ? [
            ...block.choices.flatMap(({ id, descriptor }) =>
              descriptor && descriptor.level <= characterLevel
                ? [
                    {
                      kind: 'spells' as const,
                      declarationId: id,
                      label: `Choose ${descriptor.count} scheduled spell${descriptor.count === 1 ? '' : 's'} (character level ${Math.max(1, descriptor.level)})`,
                      count: descriptor.count,
                      chooseFilter: descriptor.filter
                        ? formatCoreFeatSpellFilter({ ...descriptor, filter: descriptor.filter })
                        : descriptor.isCantrip
                          ? 'level=0'
                          : '',
                      pool: descriptor.pool?.map((reference) => getSpellReferenceKey(reference)),
                      requireUniquePrinting: true as const,
                    },
                  ]
                : [],
            ),
            {
              kind: block.rule.castingFromAbilityIncrease
                ? ('abilityScore' as const)
                : ('spellcastingAbility' as const),
              label: block.rule.castingFromAbilityIncrease
                ? 'Choose an ability score to increase'
                : 'Choose a spellcasting ability',
              from: block.rule.abilities,
            },
          ]
        : block
          ? deriveFeatOptionSteps(
              { ...block.feat, installedHomebrew: undefined, declaredFeatMechanics: undefined },
              characterLevel,
            ).map((step) =>
              step.kind === 'spells'
                ? { ...step, declarationId: block.choices[choiceIndex++]?.id }
                : step,
            )
          : []),
    ]
  }

  const [declared] = getDeclaredFeatOptionGroups(feat)
  // Continue deriving other grants below; generic Homebrew choices share the plural exact picker.
  if (getFeatOptionalFeatureKind(feat)) {
    const rule = getFeatOptionalFeatureSetupRule(feat)
    if (!rule) return []
    const steps: FeatOptionStep[] = [
      { kind: 'optionalFeatures', label: rule.label, count: rule.count },
    ]
    if (rule.kind === 'maneuvers')
      steps.push({
        kind: 'maneuverAbility',
        label: 'Choose the ability for your maneuver saving throw DC',
        from: rule.abilities,
      })
    if (rule.kind === 'invocation')
      steps.push({
        kind: 'spellcastingAbility',
        label: 'Choose the invocation’s spellcasting ability',
        from: [...rule.abilities],
      })
    return steps
  }
  if (isRevisedWeaponMaster(feat)) {
    const rule = getRevisedWeaponMasterRule(feat)
    return rule
      ? [
          { kind: 'weaponMastery', label: 'Choose a proficient weapon to master' },
          { kind: 'abilityScore', label: 'Choose an ability score to increase', from: rule.from },
        ]
      : []
  }
  const rule = getCoreFeatSpellRule(feat)
  if (rule?.kind === 'increased-ability') {
    const chooseFilter = formatCoreFeatSpellFilter(rule.spellChoice)
    return [
      {
        kind: 'spells',
        label: spellStepLabel(rule.spellChoice.count, chooseFilter),
        count: rule.spellChoice.count,
        chooseFilter,
        requireUniquePrinting: true,
      },
      {
        kind: 'abilityScore',
        label: 'Choose an ability to increase and use for these spells',
        from: rule.abilities,
        setsSpellcastingAbility: true,
      },
    ]
  }
  if (getCoreFeatSpellKind(feat) || hasAlignmentFeatSpellLists(feat)) {
    if (!rule || rule.kind === 'fixed-ability') return []
    if (rule.kind === 'fixed-list')
      return rule.lists[0].spellChoices.map((choice) => {
        const chooseFilter = formatCoreFeatSpellFilter(choice)
        return {
          kind: 'spells',
          label: spellStepLabel(choice.count, chooseFilter),
          count: choice.count,
          chooseFilter,
          requireUniquePrinting: true,
        }
      })
    if (rule.kind === 'inherited-list')
      return [
        {
          kind: 'spellListOwner',
          label: `Choose the ${rule.parent.name.replace(/^./, (value) => value.toUpperCase())} spell list to inherit`,
        },
        ...rule.lists[0].spellChoices.map(
          ({ count, filter }): FeatOptionStep => ({
            kind: 'spells',
            label: `Choose a level ${filter.level} spell`,
            chooseFilter: `level=${filter.level}`,
            count,
            requireUniquePrinting: true,
          }),
        ),
        {
          kind: 'abilityScore',
          label: 'Choose an ability score to increase',
          from: rule.abilities,
        },
      ]
    if (rule.kind === 'revised-ritual') {
      const count = getPreparedRitualPickCount(rule, Math.max(1, characterLevel))
      const chooseFilter = formatCoreFeatSpellFilter(rule.spellChoices[0])
      return [
        {
          kind: 'abilityScore',
          label: 'Choose an ability to increase and use for these spells',
          from: [...coreFeatCastingAbilities],
        },
        {
          kind: 'spells',
          label: spellStepLabel(count, chooseFilter),
          count,
          chooseFilter,
          requireUniquePrinting: true,
        },
      ]
    }
    return [
      {
        kind: 'spellcastingClass',
        label: 'Choose a spell list',
        classOptions: rule.lists.map(({ label, ability }) => ({ name: label, ability })),
      },
      ...(rule.kind === 'revised-initiate' || rule.kind === 'alignment-list'
        ? [
            {
              kind: 'spellcastingAbility' as const,
              label: 'Choose a spellcasting ability',
              from: [
                ...(rule.kind === 'alignment-list' ? rule.abilities : coreFeatCastingAbilities),
              ],
            },
          ]
        : []),
    ]
  }
  if (isSkilledFeatTarget(feat))
    return isAuditedSkilledFeat(feat)
      ? [
          {
            kind: 'proficiency',
            domain: 'skills',
            includesTools: true,
            count: 3,
            label: 'Choose 3 skill or tool proficiencies',
          },
        ]
      : []
  if (isArcanaCastingFeat(feat.name, feat.source)) {
    const rule = getArcanaCastingFeatRule(feat)
    if (!rule) return []
    return [
      ...(rule.kind === 'choice'
        ? [
            {
              kind: 'spells' as const,
              count: rule.count,
              chooseFilter: rule.filter,
              label: spellStepLabel(rule.count, rule.filter),
            },
          ]
        : []),
      {
        kind: 'spellcastingAbility',
        label: 'Choose a spellcasting ability',
        from: [...ARCANA_CASTING_ABILITIES],
      },
    ]
  }
  const fixedSpell = rule?.kind === 'fixed-ability' ? rule : undefined
  if (fixedSpell)
    return [
      fixedSpell.castingFromAbilityIncrease
        ? {
            kind: 'abilityScore',
            label: 'Choose an ability to increase and use for this spell',
            from: fixedSpell.abilities,
            setsSpellcastingAbility: true,
          }
        : {
            kind: 'spellcastingAbility',
            label: 'Choose a spellcasting ability',
            from: fixedSpell.abilities,
          },
    ]
  const steps: FeatOptionStep[] = []

  // additionalSpells ────────────────────────────────────────────────────────
  const additionalSpells = feat.additionalSpells as FeatAdditionalSpellEntry[] | undefined
  if (isInheritedFeatSpellPrinting(feat.name, feat.source)) {
    const rule = getInheritedFeatSpellRule(feat)
    if (rule?.kind === 'adept')
      steps.push({
        kind: 'spells',
        label: spellStepLabel(1, rule.filter),
        count: 1,
        chooseFilter: rule.filter,
        requireUniquePrinting: true,
      })
  } else if (Array.isArray(additionalSpells) && additionalSpells.length > 0) {
    const namedEntries = additionalSpells.filter(
      (e): e is FeatAdditionalSpellEntry & { name: string } => typeof e.name === 'string',
    )
    if (namedEntries.length > 1) {
      // Multiple class choices → class picker first; spell steps are derived dynamically.
      steps.push({
        kind: 'spellcastingClass',
        label: 'Choose a spellcasting class',
        classOptions: namedEntries.map((e) => ({ name: e.name, ability: e.ability })),
      })
    } else {
      // Single entry (Fey Touched, Shadow Touched) → derive spell picks directly.
      const entry = additionalSpells[0]
      for (const { count, chooseFilter } of collectChooseEntries(entry)) {
        steps.push({
          kind: 'spells',
          label: spellStepLabel(count, chooseFilter),
          count,
          chooseFilter,
        })
      }
    }
  }

  const savingThrow = getResilientFeatRule(feat)
  // ability[].choose ────────────────────────────────────────────────────────
  for (const block of (feat.ability as Array<Record<string, unknown>> | undefined) ?? []) {
    if (typeof block.choose === 'object' && block.choose !== null) {
      const choose = block.choose as { from?: string[]; amount?: number }
      if (Array.isArray(choose.from) && choose.from.length > 0) {
        steps.push({
          kind: 'abilityScore',
          label: savingThrow
            ? savingThrow.requiresNewSave
              ? 'Choose an ability without saving throw proficiency'
              : 'Choose an ability score and its saving throw proficiency'
            : 'Choose an ability score to increase',
          from: choose.from,
        })
      }
    }
  }

  const toolRule = getFeatToolChoiceRule(feat)
  if (toolRule) {
    const names =
      toolRule.kind === 'tool'
        ? 'tool'
        : toolRule.kind === "artisan's tools"
          ? "artisan's tool"
          : toolRule.kind === 'gaming set'
            ? 'gaming set'
            : 'musical instrument'
    steps.push({
      kind: 'proficiency',
      domain: 'tools',
      count: toolRule.count,
      label: `Choose ${toolRule.count} ${names}${toolRule.count === 1 ? '' : 's'}`,
      optionPool: toolRule.names,
    })
  }
  const weaponRule = getWeaponMasterFeatRule(feat)
  if (weaponRule)
    steps.push({
      kind: 'proficiency',
      domain: 'weapons',
      count: weaponRule.count,
      label: 'Choose four simple or martial weapons',
    })

  // skillProficiencies[].choose ─────────────────────────────────────────────
  for (const { count, pool } of getFeatSkillChoiceBlocks(feat)) {
    steps.push({
      kind: 'proficiency',
      label: `Choose ${count} skill${count === 1 ? '' : 's'}`,
      domain: 'skills',
      count,
      optionPool: pool.length ? pool : undefined,
    })
  }

  // skillToolLanguageProficiencies ──────────────────────────────────────────
  const stlp = feat.skillToolLanguageProficiencies as Array<Record<string, unknown>> | undefined
  if (Array.isArray(stlp)) {
    for (const block of stlp) {
      const chooseArr = Array.isArray(block.choose) ? block.choose : []
      for (const choose of chooseArr) {
        if (typeof choose !== 'object' || choose === null) continue
        const c = choose as { from?: string[]; count?: number }
        // "from" contains "anySkill"/"anyTool" sentinel values; treat as open-ended
        steps.push({
          kind: 'proficiency',
          label: `Choose ${c.count ?? 1} skill or tool proficiencies`,
          domain: 'skills',
          count: c.count ?? 1,
        })
      }
    }
  }

  // languageProficiencies ───────────────────────────────────────────────────
  for (const block of (feat.languageProficiencies as Array<Record<string, unknown>> | undefined) ??
    []) {
    const anyCount = typeof block.any === 'number' ? block.any : 0
    if (anyCount > 0) {
      steps.push({
        kind: 'proficiency',
        label: `Choose ${anyCount} language${anyCount !== 1 ? 's' : ''}`,
        domain: 'languages',
        count: anyCount,
      })
    }
  }

  // optionalfeatureProgression ──────────────────────────────────────────────
  if (declared)
    steps.push({
      kind: 'optionalFeatures',
      label: `Choose ${declared.count} ${declared.label}`,
      count: declared.count,
    })
  for (const prog of (declared
    ? []
    : (feat.optionalfeatureProgression as Array<Record<string, unknown>> | undefined)) ?? []) {
    const featureTypes = Array.isArray(prog.featureType) ? (prog.featureType as string[]) : []
    if (featureTypes.length > 0) {
      steps.push({
        kind: 'optionalFeature',
        label: `Choose a ${String(prog.name)}`,
        featureType: featureTypes[0],
        count: 1,
      })
    }
  }

  // expertise ───────────────────────────────────────────────────────────────
  if (hasExpertiseChoice(feat)) {
    steps.push({ kind: 'expertise', label: 'Choose a skill to gain Expertise in' })
  }

  return steps
}

export function deriveStrixhavenFeatSteps(feat: Feat5e, college: string): FeatOptionStep[] {
  const rule = getStrixhavenSpellRule(feat, college)
  if (!rule?.limited.filter) return []
  const classes = rule.limited.filter.classes.map((name) => name[0].toUpperCase() + name.slice(1))
  return [
    {
      kind: 'spells',
      label: `Choose ${rule.cantrips.count} ${rule.variantLabel} cantrips`,
      count: rule.cantrips.count,
      chooseFilter: `level=${rule.cantrips.level}`,
      pool: rule.cantrips.pool,
    },
    {
      kind: 'spells',
      label: `Choose a 1st-level ${classes.join(' or ')} spell`,
      count: rule.limited.count,
      chooseFilter: `level=${rule.limited.filter.level}|class=${classes.join(';')}`,
    },
    {
      kind: 'spellcastingAbility',
      label: 'Choose a spellcasting ability',
      from: rule.abilityOptions,
    },
  ]
}

export function deriveClassicBackgroundSetupSteps(
  feat: Feat5e,
  runeCount: number,
  variant?: string,
): FeatOptionStep[] {
  const rule = getClassicBackgroundSetupRule(feat)
  if (!rule) return []
  const steps: FeatOptionStep[] = []
  if (rule.kind !== 'rune') {
    steps.push({
      kind: 'featVariant',
      label: rule.label,
      options: rule.variants.map(({ name }) => name),
    })
  }
  if (rule.kind === 'rune') {
    steps.push({
      kind: 'spells',
      label: `Choose ${runeCount} rune${runeCount === 1 ? '' : 's'}`,
      count: runeCount,
      chooseFilter: 'level=1',
      pool: rule.runes.map(({ reference }) => reference),
      optionLabels: Object.fromEntries(rule.runes.map(({ name, reference }) => [reference, name])),
    })
  } else if (rule.kind === 'moon') {
    steps.push({
      kind: 'spells',
      label: 'Choose a Wizard cantrip',
      count: 1,
      chooseFilter: 'level=0|class=Wizard',
    })
    const moon = rule.variants.find(({ name }) => name === variant)
    if (moon)
      steps.push({
        kind: 'spells',
        label: `Choose two ${moon.name} spells`,
        count: 2,
        chooseFilter: 'level=1',
        pool: moon.pool,
      })
  }
  if (rule.kind !== 'strike') {
    steps.push({
      kind: 'spellcastingAbility',
      label: 'Choose a spellcasting ability',
      from: [...rule.abilityOptions],
    })
  }
  return steps
}

/** True if the feat requires follow-up selections after being chosen. */
export function hasFeatOptions(feat: Feat5e, fixedClassic = false): boolean {
  return (
    ((fixedClassic || isRuneShaperFeat(feat.name, feat.source)) &&
      !!getClassicBackgroundSetupRule(feat)) ||
    deriveFeatOptionSteps(feat).length > 0
  )
}

/**
 * Derive spell choice steps for a specific class entry once the
 * spellcasting class has been selected (Magic Initiate-style feats).
 */
export function deriveSpellStepsForClass(
  feat: Feat5e,
  className: string,
): Array<Omit<Extract<FeatOptionStep, { kind: 'spells' }>, 'kind'>> {
  if (getCoreFeatSpellKind(feat) || hasAlignmentFeatSpellLists(feat)) {
    const rule = getCoreFeatSpellRule(feat)
    if (!rule || !('lists' in rule)) return []
    const list = rule.lists.find(({ label }) => label === className)
    return (list?.spellChoices ?? []).map((choice) => {
      const chooseFilter = formatCoreFeatSpellFilter(choice)
      return {
        count: choice.count,
        chooseFilter,
        label: spellStepLabel(choice.count, chooseFilter),
        requireUniquePrinting: true,
      }
    })
  }
  const additionalSpells = feat.additionalSpells as FeatAdditionalSpellEntry[] | undefined
  if (!Array.isArray(additionalSpells)) return []
  const entry = additionalSpells.find((e) => e.name === className)
  if (!entry) return []
  return collectChooseEntries(entry).map(({ count, chooseFilter }) => ({
    count,
    chooseFilter,
    label: spellStepLabel(count, chooseFilter),
  }))
}
