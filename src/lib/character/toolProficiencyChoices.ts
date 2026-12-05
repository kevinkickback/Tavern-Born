import { getConcreteToolProficiencyName } from '@/lib/5etools/concreteToolProficiencies'
import { getItemTypeCodes } from '@/lib/calculations/itemClassification'
import {
  getRacialSourceDisplayName,
  type RaceDisplaySelection,
} from '@/lib/calculations/raceDisplay'
import { normalizeGenericToolChoice, normalizeKey } from '@/lib/provenance/normalization'
import { readProficiencyChoiceSlot } from '@/lib/provenance/proficiencyChoiceIdentity'
import type { ChoiceRecord } from '@/lib/provenance/types'
import type { Item5e } from '@/types/5etools'

export type ToolGenericKind = 'musical instrument' | "artisan's tools" | 'gaming set' | 'tool'
export type ToolProficiencyPools = Readonly<Record<ToolGenericKind, readonly string[]>>

export function getGenericToolKind(name: string) {
  return normalizeGenericToolChoice(name) as ToolGenericKind | null
}

export function getToolChoiceBranches(choice: ChoiceRecord) {
  if (choice.optionPool.length) return choice.optionPool
  return readProficiencyChoiceSlot(choice.id)?.startsWith('any:') ? ['tool'] : []
}

function getToolChoiceOptions(choice: ChoiceRecord, pools: ToolProficiencyPools) {
  return getToolChoiceBranches(choice).map((option) => {
    const kind = getGenericToolKind(option)
    return kind
      ? pools[kind]
      : pools.tool.filter((name) => normalizeKey(name) === normalizeKey(option))
  })
}

export function canChooseConcreteTool(
  choice: ChoiceRecord,
  name: string,
  pools: ToolProficiencyPools,
  retainedPools = pools,
) {
  const key = normalizeKey(name)
  if (
    choice.domain !== 'tools' ||
    !key ||
    choice.selected.length >= choice.chooseCount ||
    choice.selected.some(getGenericToolKind)
  )
    return false
  const options = getToolChoiceOptions(choice, pools).map(
    (branch) => new Set(branch.map(normalizeKey)),
  )
  const selected = choice.selected.map(normalizeKey)
  if (selected.includes(key)) return false
  if (options.length < 2) return options[0]?.has(key) ?? false
  const retained = getToolChoiceOptions(choice, retainedPools).map(
    (branch) => new Set(branch.map(normalizeKey)),
  )

  // An explicit choose-from grants one pick from each named branch or category.
  const assigned = new Map<number, string>()
  function assign(tool: string, visited: Set<number>): boolean {
    return (tool === key ? options : retained).some((branch, index) => {
      if (visited.has(index) || !branch.has(tool)) return false
      visited.add(index)
      const previous = assigned.get(index)
      if (previous && !assign(previous, visited)) return false
      assigned.set(index, tool)
      return true
    })
  }
  return [...selected, key].every((tool) => assign(tool, new Set()))
}

export type ToolChoiceSlot = {
  id: string
  label: string
  sourceName: string
  source?: string
  remaining: number
  options: string[]
}

interface BuildToolSubtypeParams {
  itemsBase?: unknown[]
  items?: unknown[]
  allowedSources?: string[]
}

export function buildToolSubtypeOptionsByKind({
  itemsBase,
  items,
  allowedSources,
}: BuildToolSubtypeParams): Record<ToolGenericKind, string[]> {
  const pools: Record<ToolGenericKind, string[]> = {
    'musical instrument': [],
    "artisan's tools": [],
    'gaming set': [],
    tool: [],
  }
  for (const value of [...(itemsBase ?? []), ...(items ?? [])]) {
    if (!value || typeof value !== 'object') continue
    const item = value as Item5e
    if (allowedSources && !allowedSources.includes(item.source)) continue
    if (!getConcreteToolProficiencyName(item) || getGenericToolKind(item.name)) continue
    pools.tool.push(item.name)
    const codes = getItemTypeCodes(item.type)
    if (codes.includes('INS')) pools['musical instrument'].push(item.name)
    if (codes.includes('AT')) pools["artisan's tools"].push(item.name)
    if (codes.includes('GS')) pools['gaming set'].push(item.name)
  }
  for (const key of Object.keys(pools) as ToolGenericKind[]) {
    pools[key] = dedupeByNorm(pools[key]).sort((a, b) => a.localeCompare(b))
  }
  return pools
}

/** Deduplicates strings by normalised key, preserving first occurrence order. */
function dedupeByNorm(items: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of items) {
    const norm = normalizeKey(item)
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    result.push(item)
  }
  return result
}

interface BuildToolChoiceSlotsParams {
  choices: ChoiceRecord[]
  selection?: RaceDisplaySelection | null
  selectedTools: string[]
  toolSubtypeOptionsByKind: Record<ToolGenericKind, string[]>
  retainedToolSubtypeOptionsByKind?: Record<ToolGenericKind, string[]>
}

export function buildToolChoiceSlots({
  choices,
  selection,
  selectedTools,
  toolSubtypeOptionsByKind,
  retainedToolSubtypeOptionsByKind,
}: BuildToolChoiceSlotsParams): ToolChoiceSlot[] {
  const selectedToolNorms = new Set(selectedTools.map((name) => normalizeKey(name)))
  const slots: ToolChoiceSlot[] = []

  for (const choice of choices) {
    if (choice.domain !== 'tools') continue

    const remaining = choice.chooseCount - choice.selected.length
    if (remaining <= 0) continue
    const label =
      choice.optionPool.length === 1
        ? (getGenericToolKind(choice.optionPool[0]) ?? 'tool proficiency')
        : 'tool proficiency'
    slots.push({
      id: choice.id,
      label,
      sourceName: getRacialSourceDisplayName(selection, choice.sourceTag),
      source: choice.sourceTag.sourceRef,
      remaining,
      options: toolSubtypeOptionsByKind.tool.filter(
        (name) =>
          !selectedToolNorms.has(normalizeKey(name)) &&
          canChooseConcreteTool(
            choice,
            name,
            toolSubtypeOptionsByKind,
            retainedToolSubtypeOptionsByKind,
          ),
      ),
    })
  }

  return slots
}
