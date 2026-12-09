import { getCreatureSpellcastingRules } from '@/lib/5etools/creatureStatBlock'
import { getFeatureSourceDigest } from '@/lib/5etools/featureSourceAudit'
import { SPELL_TAG_DEFAULT_SOURCE } from '@/lib/calculations/spellIdentity'
import { renderEntriesToText } from '@/lib/entryText'
import type { CompanionPresetId, CompanionPresetKind } from '@/lib/schema/companionPresetIds'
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
  // Qualify the editable text after deriving the source keys from the authored entries.
  const spellcasting = readSourceRules(readSpellcastingRules(creature, section), 'spell:').map(
    (rule) =>
      rule && {
        ...rule,
        description: rule.description.replace(
          /\{@spell\s+([^{}|]+)(?:\|\s*(\|[^{}]*)?)?\}/g,
          (_tag, name: string, display = '') =>
            `{@spell ${name.trim()}|${SPELL_TAG_DEFAULT_SOURCE}${display}}`,
        ),
      },
  )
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

const ruleExamples = {
  actions: [
    ['scout', 'Multiattack'],
    ['wolf', 'Bite'],
    ['guard', 'Spear'],
    ['owl', 'Talons'],
  ],
  traits: [
    ['wolf', 'Pack Tactics'],
    ['owl', 'Flyby'],
  ],
} as const satisfies Partial<
  Record<CompanionRuleSection, ReadonlyArray<readonly [CompanionPresetKind, string]>>
>

export function companionRuleInsertOptions(edition: OriginSystem, section: CompanionRuleSection) {
  const examples = section === 'actions' || section === 'traits' ? ruleExamples[section] : []
  return examples.flatMap(([kind, name]) => {
    const id: CompanionPresetId = `${edition}:${kind}`
    const { creature } = getCompanionPreset(id)
    const original = creature[companionRuleFields[section]]?.find((rule) => rule.name === name)
    const entry = original && readPresetRule(original)
    return entry
      ? [
          {
            key: `${id}:${name}`,
            label: `${name} · ${creature.name}`,
            creatureName: creature.name,
            entry,
          },
        ]
      : []
  })
}
