import {
  type BackgroundStartingPackage,
  formatEquipmentChoiceLabel,
  formatEquipmentOptionEntries,
  isStartingEquipmentItemChoiceComplete,
} from '@/lib/5etools/startingEquipment'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { getGenericToolKind, getToolChoiceBranches } from '@/lib/character/toolProficiencyChoices'
import {
  iterateProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import type { ChoiceRecord, ProvenanceLedger } from '@/lib/provenance/types'
import type { Background5e } from '@/types/5etools'
import type { StartingEquipmentItemChoices } from '@/types/character'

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
  badges: { id: string; label: string }[]
  choices: Array<{
    id: string
    instruction: string
    options: readonly string[]
  }>
}

function summarizeToolChoice(choice: ChoiceRecord): string {
  const { chooseCount: count } = choice
  const branches = getToolChoiceBranches(choice)
  const kinds = [...new Set(branches.map(getGenericToolKind))]
  const namedProficiency = count === 1 ? 'tool proficiency' : 'tool proficiencies'
  if (!kinds.some(Boolean)) return `Choose ${count} ${namedProficiency}`

  const plural = count === 1 || branches.length > 1 ? '' : 's'
  const subjects = kinds.map((kind) => {
    if (kind === "artisan's tools") return `type${plural} of ${kind}`
    return kind ? `${kind}${plural}` : 'named tool proficiency'
  })
  const categories =
    subjects.length === 1
      ? subjects[0]
      : `${subjects.slice(0, -1).join(', ')} or ${subjects[subjects.length - 1]}`
  return count > 1 && branches.length > 1
    ? `Choose ${count} from different groups (${categories})`
    : `Choose ${count} ${categories}`
}

export function getBackgroundProficiencyDetails(
  background: Background5e | undefined,
  rules: ProvenanceLedger,
): Record<BackgroundProficiencyDomain, BackgroundProficiencyDetails> {
  const fixedBadges = (domain: BackgroundProficiencyDomain) =>
    Object.keys(rules.proficiencies[domain]).map((label) => ({ id: `fixed:${label}`, label }))
  const languageChoices = [
    ...iterateProficiencyBlocks(
      toProficiencyBlocks(background?.languageProficiencies),
      'languages',
    ),
  ].filter(({ kind }) => kind !== 'fixed' && kind !== 'numeric')
  const languageCounts = new Map<string, number>()
  rules.choices
    .filter(({ domain }) => domain === 'languages')
    .forEach(({ optionPool, chooseCount }, index) => {
      if (chooseCount <= 0) return
      const entry = languageChoices[index]
      const category =
        entry?.kind === 'any-standard' && entry.standardOnly
          ? 'Standard'
          : optionPool.length > 0
            ? 'Choice'
            : 'Any'
      languageCounts.set(category, (languageCounts.get(category) ?? 0) + chooseCount)
    })
  return {
    skills: {
      badges: fixedBadges('skills'),
      choices: rules.choices
        .filter(({ domain, chooseCount }) => domain === 'skills' && chooseCount > 0)
        .map(({ id, optionPool, chooseCount }) => ({
          id,
          instruction: `Choose ${chooseCount}`,
          options: optionPool.length ? optionPool : ALL_SKILLS,
        })),
    },
    languages: {
      badges: [
        ...fixedBadges('languages'),
        ...[...languageCounts].map(([category, count]) => ({
          id: `count:${category}`,
          label: `${count} ${category}`,
        })),
      ],
      choices: [],
    },
    tools: {
      badges: [
        ...fixedBadges('tools'),
        ...rules.choices
          .filter(({ domain, chooseCount }) => domain === 'tools' && chooseCount > 0)
          .map((choice) => ({ id: choice.id, label: summarizeToolChoice(choice) })),
      ],
      choices: [],
    },
  }
}

export function getBackgroundEquipmentLabels(
  pkg: BackgroundStartingPackage,
  itemChoices?: Readonly<StartingEquipmentItemChoices>,
): string[] {
  const requests = (pkg.genericChoices ?? [])
    .filter((choice) => !isStartingEquipmentItemChoiceComplete(choice, itemChoices?.[choice.key]))
    .map(({ token, quantity }) => `Choose ${quantity} × ${formatEquipmentChoiceLabel(token)}`)
  return [...formatEquipmentOptionEntries({ ...pkg, genericChoices: [] }), ...requests]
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
