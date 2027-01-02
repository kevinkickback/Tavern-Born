import {
  iterateProficiencyBlocks,
  type ProficiencyBlock,
  toProficiencyBlocks,
} from './applyProficiencyBlocks'
import { normalizeGenericToolChoice, normalizeKey, stripItemTag } from './normalization'

const categories = new Map(
  Object.entries({
    "artisan's tool": 'anyArtisansTool',
    "artisan's tools": 'anyArtisansTool',
    'musical instrument': 'anyMusicalInstrument',
    'musical instruments': 'anyMusicalInstrument',
    instrument: 'anyMusicalInstrument',
    instruments: 'anyMusicalInstrument',
    'gaming set': 'anyGamingSet',
    'gaming sets': 'anyGamingSet',
    tool: 'any',
    tools: 'any',
    'tool proficiency': 'any',
    any: 'any',
    anyartisanstool: 'anyArtisansTool',
    anymusicalinstrument: 'anyMusicalInstrument',
    anygamingset: 'anyGamingSet',
  }),
)

type FlatToolChoice =
  | { category: string; count: number; from?: never }
  | { from: string[]; count: 1; category?: never }

const taggedCategories = new Set(["artisan's tools", 'musical instrument', 'gaming set'])

function flatToolText(value: string) {
  if (value.length > 2048 || /[\p{Cc}]/u.test(value) || /\{@(?!item )/iu.test(value)) return
  let invalid = false
  const untagged = value.replace(/\{@item ([^{}]+)\}/giu, (_, uid: string) => {
    const [name, source, ...display] = uid.split('|')
    // Item tags default to DMG upstream. Only explicit core category targets are synonyms here.
    if (
      display.length > 1 ||
      !['PHB', 'XPHB'].includes(source?.trim().toUpperCase() ?? '') ||
      !taggedCategories.has(name.trim().toLowerCase())
    )
      invalid = true
    return name.trim()
  })
  if (invalid || /[{}|]/u.test(untagged)) return
  return untagged
    .replace(/\u2019/gu, "'")
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\.$/u, '')
}

function singleToolCategory(text: string) {
  if (text === 'none') return { category: 'any', count: 0 }
  if (/^(?:one|1) of your choice$/u.test(text)) return { category: 'any', count: 1 }
  const bare = categories.get(text)
  if (bare) return { category: bare, count: 1 }
  const match =
    /^(?:choose )?(?:any )?(one|two|three|[1-3]|a|an)(?: (?:types?|sets?) of)? (.+?)(?: of your choice)?$/u.exec(
      text,
    )
  if (!match) return
  const category = categories.get(match[2])
  if (!category) return
  const count =
    ({ one: 1, two: 2, three: 3, a: 1, an: 1 } as Record<string, number>)[match[1]] ??
    Number(match[1])
  return { category, count }
}

/** Exact common declarations; category alternatives share one existing choose-from slot. */
export function readFlatClassToolChoice(value: string): FlatToolChoice | undefined {
  const text = flatToolText(value)
  if (!text) return
  const single = singleToolCategory(text)
  if (single) return single
  if (!/\bor\b/u.test(text)) return
  const declaration = text.replace(/^your choice of /u, '')
  const branches = declaration.split(/\s*,\s*(?:or\s+)?|\s+or\s+/u)
  if (branches.length < 2 || branches.length > 4) return
  const explicitOne = /^(?:choose )?(?:any )?(?:one|1|a|an) /u.test(declaration)
  const from: string[] = []
  for (const branch of branches) {
    const category = singleToolCategory(branch)
    if (category) {
      if (category.count !== 1) return
      from.push(normalizeGenericToolChoice(category.category) ?? category.category)
    } else {
      const named = branch.replace(/^(?:choose )?(?:any )?(?:one|1|a|an) /u, '')
      if (
        !explicitOne ||
        normalizeGenericToolChoice(named) ||
        !/^[\p{L}\p{N}][\p{L}\p{N}' -]{0,127}$/u.test(named) ||
        /\b(?:one|two|three|any|choose|choice|expertise|except|unless|if|while|with|and|weapon|weapons|vehicle|vehicles|type|kind)\b/u.test(
          named,
        )
      )
        return
      from.push(named)
    }
  }
  if (new Set(from.map((name) => name.toLowerCase())).size !== from.length) return
  return { from, count: 1 }
}

/** Separate fixed tools from choices for both ledger and direct character materialization. */
export function readFlatClassTools(values: readonly string[] = []) {
  const fixed: string[] = []
  const choices: ProficiencyBlock[] = []
  const unsupported: string[] = []
  for (const value of Array.isArray(values) ? values : []) {
    if (typeof value !== 'string') continue
    const choice = readFlatClassToolChoice(value)
    if (choice) {
      if (choice.from) choices.push({ choose: { from: choice.from, count: 1 } })
      else if (choice.count) choices.push({ [choice.category]: choice.count })
    } else {
      const name = stripItemTag(value)
      if (
        /of your choice|choose|one type of/iu.test(name) ||
        normalizeGenericToolChoice(name) ||
        (!/^\{@item [^{}]+\}$/iu.test(value.trim()) && /\bor\b|\bexpertise\b/iu.test(name))
      )
        unsupported.push(value)
      else if (name) fixed.push(name)
    }
  }
  return { fixed, choices, unsupported }
}

/** Native blocks are alternatives; the supported category alternatives share one choice. */
export function getClassToolChoiceBlocks(proficiencies: {
  tools?: string[]
  toolProficiencies?: unknown[]
}): ProficiencyBlock[] {
  if (!Array.isArray(proficiencies.toolProficiencies))
    return readFlatClassTools(proficiencies.tools).choices
  const blocks = toProficiencyBlocks(proficiencies.toolProficiencies)
  const alternatives = blocks.flatMap((block) => {
    const entries = Object.entries(block)
    const [category, count] = entries[0] ?? []
    const tool = entries.length === 1 && count === 1 && normalizeGenericToolChoice(category)
    return tool ? [tool] : []
  })
  return blocks.length > 1 && alternatives.length === blocks.length
    ? [{ choose: { from: [...new Set(alternatives)], count: 1 } }]
    : blocks
}

/** Summaries honor structured authority, including [], while retaining exact fixed display tags. */
export function getClassToolProficiencyLabels(proficiencies?: {
  tools?: string[]
  toolProficiencies?: unknown[]
}): string[] {
  if (!proficiencies) return []
  if (!Array.isArray(proficiencies.toolProficiencies)) return proficiencies.tools ?? []
  const display = new Map((proficiencies.tools ?? []).map((name) => [normalizeKey(name), name]))
  return [...iterateProficiencyBlocks(getClassToolChoiceBlocks(proficiencies), 'tools')].map(
    (entry) => {
      if (entry.kind === 'fixed' || entry.kind === 'numeric')
        return display.get(normalizeKey(entry.key)) ?? entry.key
      if (entry.kind === 'generic-tool')
        return `Choose ${entry.count} from ${normalizeGenericToolChoice(entry.genericKey) ?? entry.genericKey}`
      if (entry.kind === 'choose') return `Choose ${entry.count} from ${entry.from.join(' or ')}`
      return `Choose ${entry.count} tools`
    },
  )
}
