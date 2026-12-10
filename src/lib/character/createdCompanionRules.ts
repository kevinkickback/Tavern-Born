import { getEarnedUndeadThralls } from '@/lib/5etools/undeadThralls'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getProficiencyBonus } from '@/lib/calculations/gameRules'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import type { CompanionSpellSetup } from '@/lib/schema/customCompanionSchema'
import type { Creature5e, Spell5e } from '@/types/5etools'
import { companionSourceRule } from './companionRules'

export type CreationKind = 'animateDead' | 'createUndead' | 'createMagen'

export function getCreatedCompanionKind(reference: string) {
  switch (getSpellReferenceKey(reference)) {
    case 'animate dead|phb':
    case 'animate dead|xphb':
      return 'animateDead'
    case 'create undead|phb':
    case 'create undead|xphb':
      return 'createUndead'
    case 'create magen|idrotf':
      return 'createMagen'
  }
}

export function getUndeadThralls(calculation: CharacterCalculationContext) {
  const { character, lookups } = calculation
  for (const wizard of character.classProgression) {
    const owned = getEarnedUndeadThralls(
      character,
      wizard,
      lookups.primary.classChoiceFeatureCatalogs,
    )
    if (owned) return owned
  }
}

type Thralls = ReturnType<typeof getUndeadThralls>

export function getCreatedCompanionLimit(
  kind: CreationKind,
  spell: Spell5e,
  level: number,
  creature: Pick<Creature5e, 'name' | 'source'> | undefined,
  thralls?: Thralls,
) {
  if (level < spell.level) return 0
  if (kind === 'animateDead')
    return 1 + (level - spell.level) * 2 + Number(!!thralls && !thralls.revised)
  if (!creature) return 0
  const version = spell.source === 'XPHB' ? 'XMM' : 'MM'
  const text = JSON.stringify([spell.entries, spell.entriesHigherLevel])
  if (kind === 'createMagen') {
    return /\{@filter magen\|bestiary\|search=magen\|source=IDRotF\}/iu.test(text) &&
      creature.source === spell.source &&
      /^(?:Demos|Galvan|Hypnos) Magen$/iu.test(creature.name)
      ? 1
      : 0
  }
  const declared = [...text.matchAll(/\{@creature ([^|}]+)(?:\|([^|}]*))?(?:\|[^}]+)?\}/giu)]
  if (
    creature.source !== version ||
    !declared.some(
      ([, name, source]) =>
        getSpellReferenceKey(name, source || 'MM') ===
        getSpellReferenceKey(creature.name, creature.source),
    )
  )
    return 0
  switch (creature.name.toLowerCase()) {
    case 'ghoul':
      return level - 3
    case 'ghast':
    case 'wight':
      return level >= 8 ? level - 6 : 0
    case 'mummy':
      return level === 9 ? 2 : 0
    default:
      return 0
  }
}

export function applyUndeadThralls(
  creature: Creature5e,
  spell: Spell5e,
  setup: CompanionSpellSetup,
  calculation: CharacterCalculationContext,
  thralls: Thralls,
) {
  const type = typeof creature.type === 'string' ? creature.type : creature.type?.type
  if (!thralls || spell.school !== 'N' || type !== 'undead' || creature.hp?.average === undefined)
    return creature
  if (thralls.revised && !setup.undeadSpellbook) return creature
  const amount = thralls.revised
    ? calculation.abilityScores.modifiers.intelligence + Math.floor(thralls.wizardLevel / 2)
    : thralls.wizardLevel
  const proficiency = getProficiencyBonus(getTotalCharacterLevel(calculation.character))
  return {
    ...creature,
    hp: { ...creature.hp, average: Math.max(1, creature.hp.average + amount) },
    action: thralls.revised
      ? creature.action
      : creature.action?.map((rule) => ({
          ...rule,
          entries: rule.entries?.map((entry) => {
            if (
              typeof entry !== 'string' ||
              !/\{@(?:atk [mr]w(?:,[mr]w)?|atkr [mr])\}/u.test(entry)
            )
              return entry
            return entry.replace(
              /\{@h\}\s*(\d+)\s*(?:\(\{@damage ([^}]+)\}\))?/u,
              (_, average: string, dice?: string) => {
                return `{@h}${Number(average) + proficiency}${dice ? ` ({@damage ${dice} + ${proficiency}})` : ''}`
              },
            )
          }),
        })),
    trait: [
      ...(creature.trait ?? []),
      companionSourceRule(thralls.rule.name, thralls.rule.entries),
    ],
  }
}
