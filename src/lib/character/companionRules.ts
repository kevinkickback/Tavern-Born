import { renderEntriesToText } from '@/lib/entryText'
import type { CompanionPresetId, CompanionPresetKind } from '@/lib/schema/companionPresetIds'
import {
  type CompanionPresetRuleEdit,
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

export function editablePresetRules(
  creature: Creature5e | undefined,
  section: CompanionRuleSection,
  changes: readonly EarnedCompanionRuleEdit[] = [],
) {
  const rules = creature?.[companionRuleFields[section]] ?? []
  return rules.flatMap((rule) => {
    const original = readPresetRule(rule)
    if (!original || rules.filter(({ name }) => name === original.name).length !== 1) return []
    const change = changes.find(({ originalName }) => originalName === original.name)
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

export function changePresetRule(
  changes: readonly CompanionPresetRuleEdit[],
  original: CompanionRuleEntry,
  replacement: CompanionRuleEntry | null,
) {
  const remaining = changes.filter(({ originalName }) => originalName !== original.name)
  if (replacement?.name === original.name && replacement.description === original.description) {
    return remaining
  }
  return [...remaining, { originalName: original.name, replacement }]
}

export function changeEarnedCompanionRule(
  changes: readonly EarnedCompanionRuleEdit[],
  original: CompanionRuleEntry,
  replacement: CompanionRuleEntry | null,
) {
  const remaining = changes.filter(({ originalName }) => originalName !== original.name)
  if (replacement === null) return [...remaining, { originalName: original.name, replacement }]
  const name = replacement.name === original.name ? undefined : replacement.name
  const description =
    replacement.description === original.description ? undefined : replacement.description
  return name === undefined && description === undefined
    ? remaining
    : [...remaining, { originalName: original.name, replacement: { name, description } }]
}

export function applyManualCompanionRules(
  creature: Creature5e,
  companion: CharacterCustomCompanion,
) {
  const { presetRuleEdits } = companion
  const scoped = presetRuleEdits?.preset === companion.preset ? presetRuleEdits : undefined
  return applyCompanionRuleOverrides(creature, {
    actions: { edits: scoped?.actions, added: companion.actions },
    traits: { edits: scoped?.traits, added: companion.traits },
  })
}

export function applyCompanionRuleOverrides(
  creature: Creature5e,
  overrides: EarnedCompanionOverrides['rules'],
  originalCreature = creature,
  projectInheritedEntries?: (entries: unknown[]) => unknown[],
) {
  if (!overrides) return creature
  const result = { ...creature }
  for (const section of Object.keys(companionRuleFields) as CompanionRuleSection[]) {
    const { edits, added } = overrides[section] ?? {}
    if (!edits?.length && !added?.length) continue
    const field = companionRuleFields[section]
    const source = originalCreature[field] ?? []
    const inherited = (creature[field] ?? []).flatMap((rule) => {
      const originals = source.filter(({ name }) => name === rule.name)
      const original = originals.length === 1 ? readPresetRule(originals[0]) : undefined
      const change = edits?.find(({ originalName }) => originalName === original?.name)
      if (!change) return [rule]
      if (!change.replacement) return []
      const { name, description } = change.replacement
      const entries =
        description === undefined || description === original?.description
          ? rule.entries
          : description.split(/\n\s*\n/u)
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
