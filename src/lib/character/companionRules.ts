import type { CompanionPresetId, CompanionPresetKind } from '@/lib/schema/companionPresetIds'
import type { CompanionPresetRuleEdit } from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { CharacterCustomCompanion, CompanionRuleEntry, OriginSystem } from '@/types/character'
import { getCompanionPreset } from './companionPresets'

export type CompanionRuleSection = 'actions' | 'traits'

const creatureField = { actions: 'action', traits: 'trait' } as const

function readPresetRule(rule: {
  name?: string
  entries?: unknown[]
}): CompanionRuleEntry | undefined {
  if (
    !rule.name ||
    !rule.entries?.length ||
    !rule.entries.every((entry) => typeof entry === 'string')
  ) {
    return undefined
  }
  return { name: rule.name, description: rule.entries.join('\n\n') }
}

export function editablePresetRules(
  creature: Creature5e | undefined,
  section: CompanionRuleSection,
  changes: readonly CompanionPresetRuleEdit[] = [],
) {
  return (creature?.[creatureField[section]] ?? []).flatMap((rule) => {
    const original = readPresetRule(rule)
    if (!original) return []
    const change = changes.find(({ originalName }) => originalName === original.name)
    const entry = change ? change.replacement : original
    return entry ? [{ original, entry }] : []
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

export function applyManualCompanionRules(
  creature: Creature5e,
  companion: CharacterCustomCompanion,
) {
  const { presetRuleEdits } = companion
  const scoped = presetRuleEdits?.preset === companion.preset ? presetRuleEdits : undefined

  function project(section: CompanionRuleSection) {
    const inherited = creature[creatureField[section]]
    const changes = scoped?.[section]
    const additional = companion[section]
    if (!changes?.length && !additional?.length) return inherited

    const resolved = (inherited ?? []).flatMap((rule) => {
      const original = readPresetRule(rule)
      const change = changes?.find(({ originalName }) => originalName === original?.name)
      if (!change) return [rule]
      if (!change.replacement) return []
      const { name, description } = change.replacement
      return [
        {
          name,
          entries:
            description === original?.description ? rule.entries : description.split(/\n\s*\n/u),
        },
      ]
    })
    return [
      ...resolved,
      ...(additional ?? []).map(({ name, description }) => ({ name, entries: [description] })),
    ]
  }

  return { ...creature, action: project('actions'), trait: project('traits') }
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
} as const satisfies Record<
  CompanionRuleSection,
  ReadonlyArray<readonly [CompanionPresetKind, string]>
>

export function companionRuleInsertOptions(edition: OriginSystem, section: CompanionRuleSection) {
  return ruleExamples[section].flatMap(([kind, name]) => {
    const id: CompanionPresetId = `${edition}:${kind}`
    const { creature, sourceLabel } = getCompanionPreset(id)
    const original = creature[creatureField[section]]?.find((rule) => rule.name === name)
    const entry = original && readPresetRule(original)
    return entry
      ? [
          {
            key: `${id}:${name}`,
            label: `${name} · ${creature.name} (${sourceLabel})`,
            creatureName: creature.name,
            sourceLabel,
            entry,
          },
        ]
      : []
  })
}
