import {
  formatAbilityBonus,
  formatBackgroundAbilityPatterns,
} from '@/lib/calculations/abilityScoreDisplay'
import {
  type BackgroundAbilityData,
  isBackgroundAbilitySelectionComplete,
  normalizeAbilityName,
} from '@/lib/calculations/abilityScores'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import {
  getGenericToolKind,
  getToolChoiceBranches,
  type ToolGenericKind,
} from '@/lib/character/toolProficiencyChoices'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { applyBackgroundGrants } from '@/lib/provenance/applyBackgroundGrants'
import {
  iterateProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import { emptyProvenance } from '@/lib/provenance/ledger'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { buildOptionalToolNamesFromChoices } from '@/pages/build/proficiencies/model/data'
import type { Background5e } from '@/types/5etools'
import type { Character } from '@/types/character'

type BackgroundEntry = {
  type?: string
  name?: string
  entries?: unknown[]
}

export function getBackgroundEntries(
  background: Background5e,
): { name?: string; entries: unknown[] }[] {
  return ((background.entries as unknown[]) ?? [])
    .filter((entry) => {
      const typedEntry = entry as BackgroundEntry
      return (
        typeof entry === 'object' && (typedEntry.type === 'entries' || typedEntry.type === 'list')
      )
    })
    .map((entry) => {
      const typedEntry = entry as BackgroundEntry
      if (typedEntry.type === 'list') {
        return { name: undefined, entries: [entry] }
      }
      return {
        name: typedEntry.name,
        entries: typedEntry.entries ?? [],
      }
    })
}

export function getBackgroundNarrativeEntries(background: Background5e): unknown[] {
  return background.fluffEntries?.length ? background.fluffEntries : (background.entries ?? [])
}

type BackgroundProficiencyDomain = 'skills' | 'languages' | 'tools'

export type BackgroundProficiencyDetails = {
  badges: string[]
  choices: Array<{
    id: string
    instruction: string
    options: Array<{ name: string; status?: 'Selected' | 'Already proficient' }>
  }>
}

export function getBackgroundProficiencyDetails(
  character: Character,
  background: Background5e | undefined,
  toolPools?: Record<ToolGenericKind, string[]>,
): Record<BackgroundProficiencyDomain, BackgroundProficiencyDetails> {
  const declaration = emptyProvenance()
  const rules = background
    ? applyBackgroundGrants(
        {
          name: background.name,
          source: background.source,
          skillProficiencies: background.skillProficiencies,
          languageProficiencies: background.languageProficiencies,
          toolProficiencies: background.toolProficiencies,
        },
        declaration,
        { suppressLanguageGrants: character.originSystem === '2024' },
      )
    : declaration
  const ownerName = normalizeOwnerIdentity(background?.name)
  const ownerSource = normalizeOwnerIdentity(background?.source)
  const languageChoices = [
    ...iterateProficiencyBlocks(
      toProficiencyBlocks(background?.languageProficiencies),
      'languages',
    ),
  ].filter(({ kind }) => kind !== 'fixed' && kind !== 'numeric')
  const savedChoices = new Map(
    character.provenance.choices
      .filter(
        ({ sourceTag }) =>
          sourceTag.sourceType === 'background' &&
          normalizeOwnerIdentity(sourceTag.sourceName) === ownerName &&
          normalizeOwnerIdentity(sourceTag.sourceRef) === ownerSource,
      )
      .map((choice) => [choice.id, choice]),
  )
  const summarize = (domain: 'skills' | 'tools'): BackgroundProficiencyDetails => {
    const owned = new Set(character.proficiencies[domain].map(normalizeKey))
    return {
      badges: Object.keys(rules.proficiencies[domain]),
      choices: rules.choices
        .filter((choice) => choice.domain === domain && choice.chooseCount > 0)
        .map((choice) => {
          const { id, optionPool, chooseCount } = choice
          const saved = savedChoices.get(id)
          const selected = new Set(saved?.selected.map(normalizeKey))
          const branches = domain === 'tools' ? getToolChoiceBranches(choice) : []
          const toolKind = branches.length === 1 ? getGenericToolKind(branches[0]) : null
          const pool =
            domain === 'tools'
              ? toolPools
                ? buildOptionalToolNamesFromChoices([choice], toolPools)
                : branches.filter((name) => !getGenericToolKind(name))
              : optionPool.length > 0
                ? optionPool
                : ALL_SKILLS
          const plural = chooseCount === 1 ? '' : 's'
          const subject = toolKind
            ? toolKind === "artisan's tools"
              ? toolKind
              : `${toolKind}${plural}`
            : optionPool.length > 0
              ? ''
              : `${domain === 'skills' ? 'skill' : 'tool'}${plural}`
          const instruction =
            chooseCount > 1 && branches.length > 1
              ? `Choose ${chooseCount} from different groups (${branches.map(formatProficiencyLabel).join(', ')})`
              : `Choose ${chooseCount}${subject ? ` ${subject}` : ''}`
          const labels = new Map<string, string>()
          for (const name of [...pool, ...(saved?.selected ?? [])]) {
            const key = normalizeKey(name)
            if (!labels.has(key)) labels.set(key, name)
          }
          return {
            id,
            instruction,
            options: [...labels].map(([key, name]) => ({
              name,
              status: selected.has(key)
                ? 'Selected'
                : owned.has(key)
                  ? 'Already proficient'
                  : undefined,
            })),
          }
        }),
    }
  }
  const languageNames = new Map(
    Object.keys(rules.proficiencies.languages).map((name) => [normalizeKey(name), name]),
  )
  const remainingLanguages = new Map<string, number>()
  rules.choices
    .filter(({ domain }) => domain === 'languages')
    .forEach(({ id, optionPool, chooseCount }, index) => {
      const selected = savedChoices.get(id)?.selected ?? []
      for (const name of selected) languageNames.set(normalizeKey(name), name)
      const remaining = chooseCount - selected.length
      if (remaining <= 0) return
      const entry = languageChoices[index]
      const category =
        entry?.kind === 'any-standard' && entry.standardOnly
          ? 'Standard'
          : optionPool.length > 0
            ? 'Choice'
            : 'Any'
      remainingLanguages.set(category, (remainingLanguages.get(category) ?? 0) + remaining)
    })
  return {
    skills: summarize('skills'),
    languages: {
      badges: [
        ...[...remainingLanguages].map(([category, count]) => `${count} ${category}`),
        ...languageNames.values(),
      ],
      choices: [],
    },
    tools: summarize('tools'),
  }
}

export function getBackgroundAbilitySummary(
  data: BackgroundAbilityData,
  blockIndex: number,
  choices: string[],
): { current: string; options: string } {
  const selectedBlock = data.blocks[blockIndex] ?? data.blocks[0]
  const selected = selectedBlock
    ? selectedBlock.weights.map((weight, index) => {
        const ability = normalizeAbilityName(choices[index] ?? '')
        if (!ability || !selectedBlock.from.includes(ability)) return null
        return formatAbilityBonus(ability, weight)
      })
    : []
  const hasCompleteSelection = isBackgroundAbilitySelectionComplete(data, blockIndex, choices)

  return {
    current: hasCompleteSelection ? selected.join(' · ') : 'Not configured',
    options: formatBackgroundAbilityPatterns(data).join(' or '),
  }
}

export function getBackgroundEquipmentPackages(
  background?: Background5e,
): { key: 'a' | 'b'; label: string; entries: unknown[] }[] {
  const packages: { key: 'a' | 'b'; label: string; entries: unknown[] }[] = []

  for (const block of background?.startingEquipment ?? []) {
    if (Array.isArray(block)) continue
    const equipmentBlock = block as {
      A?: unknown[]
      B?: unknown[]
      a?: unknown[]
      b?: unknown[]
    }
    if (typeof block === 'object') {
      const optionA = equipmentBlock.A ?? equipmentBlock.a
      const optionB = equipmentBlock.B ?? equipmentBlock.b

      if (!optionA) continue

      packages.push({
        key: 'a',
        label: 'Option A',
        entries: optionA,
      })

      if (optionB) {
        packages.push({
          key: 'b',
          label: 'Option B',
          entries: optionB,
        })
      }
    }
  }

  return packages
}
