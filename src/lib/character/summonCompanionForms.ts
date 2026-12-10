import { resolveRecordVersions } from '@/lib/5etools/copyResolution'
import { getAbilityModifier } from '@/lib/calculations/gameRules'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Creature5e, Spell5e } from '@/types/5etools'
import { resolveCompanionCreature } from './companionBestiary'

const summonPrintings = {
  xphb: [
    'aberration',
    'beast',
    'celestial',
    'construct',
    'dragon',
    'elemental',
    'fey',
    'fiend',
    'undead',
  ],
  tce: [
    'aberration',
    'beast',
    'celestial',
    'construct',
    'elemental',
    'fey',
    'fiend',
    'shadowspawn',
    'undead',
  ],
  ftd: ['draconic spirit'],
  au: ['dinosaur', 'plant'],
}

export function isCompanionSummon(key: string) {
  if (key === 'giant insect|xphb' || key === 'spirit of death|bmt') return true
  const [name, source] = key.split('|')
  const forms = summonPrintings[source as keyof typeof summonPrintings]
  return name.startsWith('summon ') && Array.isArray(forms) && forms.includes(name.slice(7))
}

export interface CompanionSummonForm {
  label: string
  creature: Creature5e
  armor: number
  hp: number
  hpPerLevel: number
  baseLevel: number
  hitDie?: number
  damageTypes?: string[]
}

const formCache = new WeakMap<Creature5e, CompanionSummonForm[]>()

function readForms(parent: Creature5e) {
  const cached = formCache.get(parent)
  if (cached) return cached
  const versions = resolveRecordVersions({ ...parent }, 'monster')
  if (versions.diagnostics.length) return []
  const rows =
    Array.isArray(parent._versions) && parent._versions.length
      ? (versions.records as Creature5e[])
      : [parent]
  const names = new Set<string>()
  const forms = rows.flatMap((creature) => {
    const label =
      creature === parent
        ? creature.name
        : creature.name.startsWith(`${parent.name} (`) && creature.name.endsWith(')')
          ? creature.name.slice(parent.name.length + 2, -1)
          : undefined
    if (!label || creature.source !== parent.source || names.has(label)) return []
    names.add(label)
    const ac = creature.ac?.[0]
    const formula = typeof ac === 'object' && ac && 'special' in ac ? String(ac.special) : ''
    const armor =
      /^(\d+) \+ (?:the spell's level|the level of the spell)(?: \(natural armor\))?$/u.exec(
        formula,
      )
    const hp =
      /^(\d+) \+ (\d+) for each spell level above (\d+)(?:st|nd|rd|th)?(?: \(the dragon has a number of Hit Dice \[d(\d+)s\] equal to the level of the spell\))?$/u.exec(
        creature.hp?.special ?? '',
      )
    if (!armor || !hp || Number(hp[3]) !== parent.summonedBySpellLevel) return []
    const dragon =
      parent.summonedBySpell === 'Summon Dragon|XPHB' ||
      parent.summonedBySpell === 'Summon Draconic Spirit|FTD'
    return [
      {
        label,
        creature,
        armor: Number(armor[1]),
        hp: Number(hp[1]),
        hpPerLevel: Number(hp[2]),
        baseLevel: Number(hp[3]),
        hitDie: hp[4] ? Number(hp[4]) : undefined,
        damageTypes: dragon
          ? creature.resist?.filter((value): value is string => typeof value === 'string')
          : undefined,
      },
    ]
  })
  const validForms = forms.length === rows.length ? forms : []
  formCache.set(parent, validForms)
  return validForms
}

export function getCompanionSummonForms(
  spell: Spell5e,
  creatures: readonly Creature5e[] | undefined,
) {
  const declarations = (spell.entries ?? []).flatMap((entry) =>
    typeof entry === 'string'
      ? [...entry.matchAll(/\{@creature ([^{}|]+)\|([^{}|]+)(?:\|[^{}]+)?\}/giu)]
      : [],
  )
  if (declarations.length !== 1) return []
  const [, name, source] = declarations[0]
  const parent = resolveCompanionCreature({ name, source }, creatures)
  if (
    typeof parent?.summonedBySpell !== 'string' ||
    getSpellReferenceKey(parent.summonedBySpell) !==
      getSpellReferenceKey(spell.name, spell.source) ||
    parent.summonedBySpellLevel !== spell.level
  )
    return []
  return readForms(parent)
}

export function projectCompanionSummon(
  form: CompanionSummonForm,
  level: number,
  options?: { spectral?: boolean; halfHp?: boolean; resistance?: string },
): Creature5e {
  const { creature } = form
  const halfLevel = Math.floor(level / 2)
  const tough =
    creature.source === 'AU' &&
    creature.summonedBySpell === 'Summon Dinosaur|AU' &&
    creature.trait?.some(
      ({ name, entries }) =>
        name === 'Tough' &&
        entries?.includes(
          "Add half the spell's level (round down) to any Strength or Constitution saving throw the spirit makes.",
        ),
    )
  const hp = form.hp + form.hpPerLevel * (level - form.baseLevel)
  const copyRules = (rules: Creature5e['action']) =>
    rules?.map((rule) => ({
      ...rule,
      entries: rule.entries?.map((entry: unknown) =>
        typeof entry === 'string'
          ? entry
              .replace(/\bsummonSpellLevel\b/gu, String(level))
              .replace(
                /\{@damage ([^{}|]+)\} plus this spell's level\b/gu,
                (_, dice: string) => `{@damage ${dice} + ${level}}`,
              )
              .replace(
                /\bAdd half the spell's level \(round down\) to any Strength or Constitution saving throw\b/gu,
                `Add ${halfLevel} to any Strength or Constitution saving throw`,
              )
              .replace(
                /a number of (.*?) equal to half (?:(?:this|the) spell's level|the level of the spell) \(round(?:ed)? down\)/gu,
                (_, attacks: string) =>
                  `${halfLevel} ${halfLevel === 1 ? attacks.replace(/attacks$/u, 'attack') : attacks}`,
              )
          : entry,
      ),
    }))
  const traits = copyRules(creature.trait)
  return {
    ...creature,
    ...(options?.spectral && { name: `Spectral ${creature.name}` }),
    ac: [form.armor + level],
    ...(tough && {
      save: {
        ...creature.save,
        str: getAbilityModifier(creature.str ?? 10) + halfLevel,
        con: getAbilityModifier(creature.con ?? 10) + halfLevel,
      },
      saveProficiencies: Object.keys(creature.save ?? {}),
    }),
    hp: {
      average: options?.halfHp ? Math.floor(hp / 2) : hp,
      ...(form.hitDie && { formula: `${level}d${form.hitDie}` }),
    },
    action: copyRules(creature.action),
    bonus: copyRules(creature.bonus),
    reaction: copyRules(creature.reaction),
    trait: traits?.map((trait) =>
      options?.resistance && trait.name === 'Shared Resistances'
        ? {
            ...trait,
            entries: [
              `You have ${form.creature.source === 'XPHB' ? '{@variantrule Resistance|XPHB}' : 'resistance'} to ${options.resistance} damage until the spell ends.`,
            ],
          }
        : trait,
    ),
  }
}
