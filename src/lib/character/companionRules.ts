import { getCreatureSpellcastingRules } from '@/lib/5etools/creatureStatBlock'
import { getFeatureSourceDigest } from '@/lib/5etools/featureSourceAudit'
import { splitInlineTagSegments } from '@/lib/5etools/inlineTagSegments'
import { renderEntriesToText } from '@/lib/entryText'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { CompanionPresetKind } from '@/lib/schema/companionPresetIds'
import {
  type CompanionRuleSection,
  companionRuleFields,
  type EarnedCompanionOverrides,
  type EarnedCompanionRuleEdit,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { CharacterCustomCompanion, CompanionRuleEntry, OriginSystem } from '@/types/character'
import { getCompanionPreset } from './companionPresets'

export type { CompanionRuleSection } from '@/lib/schema/customCompanionSchema'

export function companionSourceRule(
  name: string,
  entries?: unknown[],
  companionSource: true | string = true,
) {
  return { name, entries, companionSource }
}

export function splitCompanionRuleName(name: string) {
  if (!name.includes('{@')) return { label: name, suffix: '' }
  let label = ''
  let suffix = ''
  for (const { text, tag, end } of splitInlineTagSegments(name)) {
    if (tag && tag.name !== 'recharge') {
      const display = tag.fields[tag.name === 'quickref' ? 4 : 2] || tag.fields[0] || ''
      const title = splitCompanionRuleName(display)
      label += title.label
      suffix += title.suffix
    } else if (tag || /^\{@[^\s{}]+\}$/u.test(text)) {
      suffix += ` ${text}`
      label =
        name[end] === ')' && label.endsWith('; ') ? label.slice(0, -2) : label.replace(/ $/u, '')
    } else {
      label += text
    }
  }
  return { label, suffix }
}

function readPresetRule(rule: {
  name?: string
  entries?: unknown[]
}): CompanionRuleEntry | undefined {
  if (!rule.name || !rule.entries?.length) return undefined
  const description = rule.entries
    .map((entry) => (typeof entry === 'string' ? entry : renderEntriesToText([entry])))
    .filter(Boolean)
    .join('\n\n')
  return description ? { name: rule.name, description } : undefined
}

function readSourceRules(rules: NonNullable<Creature5e['trait']>, prefix = '') {
  const names = new Map<string, number>()
  for (const { name } of rules) if (name) names.set(name, (names.get(name) ?? 0) + 1)
  const occurrences = new Map<string, number>()
  return rules.map((rule) => {
    const original = readPresetRule(rule)
    if (!original || (!prefix && names.get(original.name) === 1)) return original
    const digest = getFeatureSourceDigest(rule.entries ?? [], false)
    if (!digest) return undefined
    const key = JSON.stringify([original.name, digest])
    const index = occurrences.get(key) ?? 0
    occurrences.set(key, index + 1)
    return { ...original, sourceKey: `${prefix}${digest}:${index}` }
  })
}

function readSpellcastingRules(creature: Creature5e | undefined, section: CompanionRuleSection) {
  return getCreatureSpellcastingRules(creature?.spellcasting).filter(
    (rule) => rule.field === companionRuleFields[section],
  )
}

export function editablePresetRules(
  creature: Creature5e | undefined,
  section: CompanionRuleSection,
  changes: readonly EarnedCompanionRuleEdit[] = [],
) {
  const rules = creature?.[companionRuleFields[section]] ?? []
  const spellcasting = readSourceRules(readSpellcastingRules(creature, section), 'spell:')
  return [...spellcasting, ...readSourceRules(rules)].flatMap((original) => {
    if (!original) return []
    const change = changes.find(
      ({ originalName, sourceKey }) =>
        originalName === original.name && sourceKey === original.sourceKey,
    )
    if (change?.replacement === null) return []
    return [
      {
        original,
        entry: {
          name: change?.replacement.name ?? original.name,
          description: change?.replacement.description ?? original.description,
        },
      },
    ]
  })
}

export function changeEarnedCompanionRule(
  changes: readonly EarnedCompanionRuleEdit[],
  original: CompanionRuleEntry,
  replacement: CompanionRuleEntry | null,
) {
  const remaining = changes.filter(
    ({ originalName, sourceKey }) =>
      originalName !== original.name || sourceKey !== original.sourceKey,
  )
  const reference = { originalName: original.name, sourceKey: original.sourceKey }
  if (replacement === null) return [...remaining, { ...reference, replacement }]
  const name = replacement.name === original.name ? undefined : replacement.name
  const description =
    replacement.description === original.description ? undefined : replacement.description
  return name === undefined && description === undefined
    ? remaining
    : [...remaining, { ...reference, replacement: { name, description } }]
}

export function applyManualCompanionRules(
  creature: Creature5e,
  companion: CharacterCustomCompanion,
) {
  const { presetRuleEdits } = companion
  const scoped = presetRuleEdits?.preset === companion.preset ? presetRuleEdits : undefined
  return applyCompanionRuleOverrides(creature, {
    ...companion.rules,
    actions: { edits: scoped?.actions, added: companion.actions },
    traits: { edits: scoped?.traits, added: companion.traits },
    ...(companion.rules?.actions && { actions: companion.rules.actions }),
    ...(companion.rules?.traits && { traits: companion.rules.traits }),
  })
}

function editSourceDescription(description: string, source: readonly unknown[]) {
  const retained = source
    .flatMap((entry) => {
      if (typeof entry === 'string') return []
      const text = renderEntriesToText([entry])
      const index = text && description.indexOf(text)
      return typeof index === 'number' && index !== -1 && index === description.lastIndexOf(text)
        ? [{ entry, index, end: index + text.length }]
        : []
    })
    .sort((a, b) => a.index - b.index)
  const paragraphs = (text: string) =>
    text
      .trim()
      .split(/\n\s*\n/u)
      .filter(Boolean)
  const entries: unknown[] = []
  let offset = 0
  for (const { entry, index, end } of retained) {
    if (index < offset) continue
    entries.push(...paragraphs(description.slice(offset, index)), entry)
    offset = end
  }
  return [...entries, ...paragraphs(description.slice(offset))]
}

export function applyCompanionRuleOverrides(
  creature: Creature5e,
  overrides: EarnedCompanionOverrides['rules'],
  originalCreature = creature,
  projectInheritedEntries?: (entries: unknown[]) => unknown[],
) {
  if (!overrides) return creature
  const result = { ...creature }
  const spellEdits = new Map<
    number,
    { replacement: EarnedCompanionRuleEdit['replacement']; sourceEntries: unknown[] }
  >()
  for (const section of Object.keys(companionRuleFields) as CompanionRuleSection[]) {
    const { edits, added } = overrides[section] ?? {}
    if (!edits?.length && !added?.length) continue
    const field = companionRuleFields[section]
    const source = readSourceRules(originalCreature[field] ?? [])
    const inherited = (creature[field] ?? []).flatMap((rule, index) => {
      const original = source[index]
      const change = edits?.find(
        ({ originalName, sourceKey }) =>
          originalName === rule.name &&
          originalName === original?.name &&
          sourceKey === original?.sourceKey,
      )
      if (!change) return [rule]
      if (!change.replacement) return []
      const { name, description } = change.replacement
      const entries =
        description === undefined || description === original?.description
          ? rule.entries
          : editSourceDescription(description, originalCreature[field]?.[index]?.entries ?? [])
      return [
        {
          ...rule,
          ...('companionSource' in rule &&
            entries !== rule.entries && { companionSourceEdited: true }),
          name: name ?? rule.name,
          entries:
            entries && entries !== rule.entries && projectInheritedEntries
              ? projectInheritedEntries(entries)
              : entries,
        },
      ]
    })
    result[field] = [
      ...inherited,
      ...(added ?? []).map(({ name, description }) => ({ name, entries: [description] })),
    ]
    if (!edits?.some(({ sourceKey }) => sourceKey?.startsWith('spell:'))) continue
    const spells = readSpellcastingRules(originalCreature, section)
    const spellSources = readSourceRules(spells, 'spell:')
    for (const [offset, { index, entries }] of spells.entries()) {
      const original = spellSources[offset]
      const change = edits.find(
        ({ originalName, sourceKey }) =>
          originalName === original?.name && sourceKey === original?.sourceKey,
      )
      if (change) spellEdits.set(index, { replacement: change.replacement, sourceEntries: entries })
    }
  }
  if (spellEdits.size && creature.spellcasting) {
    const spellcasting = new Map(
      getCreatureSpellcastingRules(creature.spellcasting).map((rule) => [rule.index, rule]),
    )
    result.spellcasting = creature.spellcasting.flatMap((record, index) => {
      const edit = spellEdits.get(index)
      const effect = spellcasting.get(index)
      if (!effect) return [record]
      if (!edit) {
        return [
          typeof effect.source.name === 'string' ? record : { ...effect.source, name: effect.name },
        ]
      }
      if (edit.replacement === null) return []
      const { name, description } = edit.replacement
      if (description === undefined) {
        return [{ ...effect.source, name: name ?? effect.name }]
      }
      const entries = editSourceDescription(description, edit.sourceEntries)
      return [
        {
          name: name ?? effect.name,
          displayAs: effect.field,
          headerEntries: projectInheritedEntries ? projectInheritedEntries(entries) : entries,
        },
      ]
    })
  }
  return result
}

type StandardRuleTemplate = CompanionRuleEntry | { kind: CompanionPresetKind; name: string }

const standardRuleTemplates: Partial<
  Record<CompanionRuleSection, readonly StandardRuleTemplate[]>
> = {
  actions: [
    { kind: 'scout', name: 'Multiattack' },
    { kind: 'wolf', name: 'Bite' },
    { kind: 'guard', name: 'Spear' },
    { kind: 'owl', name: 'Talons' },
    { kind: 'commoner', name: 'Club' },
    { kind: 'riding-horse', name: 'Hooves' },
  ],
  traits: [
    { kind: 'wolf', name: 'Pack Tactics' },
    { kind: 'owl', name: 'Flyby' },
    { kind: 'mule', name: 'Beast of Burden' },
    { kind: 'raven', name: 'Mimicry' },
    { name: 'Amphibious', description: 'The creature can breathe air and water.' },
    {
      name: 'Spider Climb',
      description:
        'The creature can climb difficult surfaces, including upside down on ceilings, without making an ability check.',
    },
  ],
  bonusActions: [
    { name: 'Dash', description: 'The creature takes the Dash action.' },
    { name: 'Disengage', description: 'The creature takes the Disengage action.' },
    { name: 'Help', description: 'The creature takes the Help action.' },
    { name: 'Hide', description: 'The creature takes the Hide action.' },
    {
      name: 'Nimble Escape',
      description: 'The creature takes the Disengage or Hide action.',
    },
    {
      name: 'Second Wind',
      description:
        'The creature regains {@dice 1d10} hit points. It can use this bonus action once per short or long rest.',
    },
  ],
  reactions: [
    {
      name: 'Opportunity Attack',
      description:
        'When a hostile creature it can see moves out of its reach, the creature makes one melee attack against it just before it leaves.',
    },
    {
      name: 'Parry',
      description:
        'When a melee attack would hit the creature, it adds 2 to its AC against that attack if it can see the attacker and is wielding a melee weapon.',
    },
    {
      name: 'Uncanny Dodge',
      description:
        'When an attacker the creature can see hits it with an attack, the creature halves the damage it takes from that attack.',
    },
    {
      name: 'Counterattack',
      description:
        'When a creature within reach misses it with a melee attack, the creature makes one melee attack against that attacker.',
    },
    {
      name: 'Protective Intercept',
      description:
        'When an ally within 5 feet is hit by an attack the creature can see, the creature reduces the damage the ally takes by {@dice 1d6}.',
    },
    {
      name: 'Shield',
      description:
        'When the creature is hit by an attack or targeted by Magic Missile, it casts the Shield spell.',
    },
  ],
}

type CompanionRuleTemplate = {
  key: string
  label: string
  entry: CompanionRuleEntry
  creatureName?: string
}

export function companionRuleTemplates(
  edition: OriginSystem,
  section: CompanionRuleSection,
  creature?: Creature5e,
): CompanionRuleTemplate[] {
  const templates = (standardRuleTemplates[section] ?? []).flatMap((template) => {
    const { name } = template
    if ('description' in template)
      return [{ key: `standard:${name}`, label: name, entry: template }]

    const preset = getCompanionPreset(`${edition}:${template.kind}`)
    const rule = preset.creature[companionRuleFields[section]]?.find((rule) => rule.name === name)
    const entry = rule && readPresetRule(rule)
    return entry ? [{ key: `standard:${name}`, label: name, entry }] : []
  })
  if (!creature) return templates

  const usedNames = new Set(templates.map(({ entry }) => normalizeOwnerIdentity(entry.name)))
  const inherited = editablePresetRules(creature, section).flatMap(({ original, entry }) => {
    const title = splitCompanionRuleName(entry.name).label.trim()
    const name = normalizeOwnerIdentity(entry.name)
    if (!title || usedNames.has(name)) return []
    usedNames.add(name)
    return [
      {
        key: JSON.stringify([creature.name, creature.source, original.name, original.sourceKey]),
        label: `${title} · ${creature.name}`,
        creatureName: creature.name,
        entry,
      },
    ]
  })
  return [...templates, ...inherited]
}
