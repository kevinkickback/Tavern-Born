import type { FeatOptionTarget } from '@/lib/character/commands/featCommandIdentity'
import type { SourceType } from '@/lib/provenance/types'
import type { CharacterClassEntry } from '@/types/character'
import type { ManagedClassSpellSlot } from '@/types/classCasting'
import type { ClassProficiencyChoiceDomain } from '@/types/classRules'

export const BUILD_CHOICES_PATH = '/build/choices'
export const buildProficiencyChoiceTypes = {
  skills: 'Skill Proficiencies',
  languages: 'Languages',
  tools: 'Tool Proficiencies',
  armor: 'Armor Training',
  weapons: 'Weapon Proficiencies',
  expertise: 'Expertise',
  savingThrows: 'Saving Throws',
  'skill-or-language': 'Skills or Languages',
} as const satisfies Record<ClassProficiencyChoiceDomain | 'armor' | 'weapons', string>

export const buildProvenanceChoiceTypes = {
  ...buildProficiencyChoiceTypes,
  feats: 'Feat Selection',
  spells: 'Spell Selection',
  features: 'Feature Selection',
  featOptions: 'Feat Options',
} as const

export type BuildChoiceEditor =
  | { kind: 'proficiency'; id: string; scope?: 'race' | 'background' | 'class' }
  | { kind: 'granted-feat'; id: string; scope: 'race' | 'background' | 'class' }
  | { kind: 'feat-setup'; target: FeatOptionTarget }
  | { kind: 'race-ability'; index: number }
  | { kind: 'background-ability' }
  | { kind: 'race-size' }
  | { kind: 'race-ancestry' }
  | { kind: 'racial-spell'; profileId: string; choiceId?: string; control?: 'suite' | 'ability' }
  | { kind: 'class-choice'; entry: CharacterClassEntry; id: string; level?: number }
  | { kind: 'subclass'; entry: CharacterClassEntry }
  | { kind: 'advancement'; entry: CharacterClassEntry; level: number }
  | { kind: 'optional-class'; entry: CharacterClassEntry; id: string }
  | { kind: 'managed-spell'; entry: CharacterClassEntry; slots: readonly ManagedClassSpellSlot[] }

export interface BuildChoice {
  id: string
  issueIds?: readonly string[]
  label: string
  source: string
  sourceKey: string
  sourceHeading: string
  sourceType: SourceType
  detail?: string
  type: string
  selected: readonly string[]
  required: boolean
  status: 'complete' | 'empty' | 'incomplete' | 'invalid' | 'unavailable'
  progress?: { selected: number; required: number }
  editor?: BuildChoiceEditor
  destination: string
}

export type CollectBuildChoice = (choice: BuildChoice) => void

export function buildChoiceKey(...parts: readonly (number | string | undefined)[]): string {
  return JSON.stringify(
    parts.map((value) =>
      typeof value === 'string' ? value.trim().toLowerCase() : (value ?? null),
    ),
  )
}

export function buildChoiceSource(name: string, source?: string) {
  return source ? `${name} (${source})` : name
}

const sourceCategories: Record<SourceType, string> = {
  race: 'Race',
  subrace: 'Subrace',
  class: 'Class',
  subclass: 'Subclass',
  background: 'Background',
  feat: 'Feat',
  optionalFeature: 'Optional Feature',
  manual: 'Manual',
  ASI: 'Advancement',
}

export function buildChoiceOwner(
  type: SourceType,
  name: string,
  source?: string,
  displayName = name,
) {
  return {
    source: buildChoiceSource(displayName, source),
    sourceKey: buildChoiceKey(type, name, source),
    sourceHeading: `${sourceCategories[type]}: ${displayName}`,
    sourceType: type,
  }
}

export function buildClassChoiceOwner(
  entry: Pick<CharacterClassEntry, 'name' | 'source'>,
  subclassName?: string,
  subclassSource?: string,
  subclassDisplayName = subclassName,
) {
  const base = buildChoiceOwner('class', entry.name, entry.source)
  if (!subclassName) return base
  const subclass = buildChoiceOwner('subclass', subclassName, subclassSource, subclassDisplayName)
  return {
    source: `${base.source} · ${subclass.source}`,
    sourceKey: buildChoiceKey('class', entry.name, entry.source, subclassName, subclassSource),
    sourceHeading: subclass.sourceHeading,
    sourceType: subclass.sourceType,
  }
}

export function needsBuildAttention(choice: BuildChoice) {
  return choice.required && choice.status !== 'complete'
}

export function findBuildChoice(choices: readonly BuildChoice[], focus: string | null) {
  if (!focus) return undefined
  const exact = choices.find(({ id }) => id === focus)
  if (exact) return exact
  const matches = choices.filter((choice) => choice.issueIds?.includes(focus))
  const actionable = matches.filter((choice) => needsBuildAttention(choice) && choice.editor)
  return (
    actionable.find((choice) => choice.status === 'invalid' || choice.status === 'unavailable') ??
    actionable[0] ??
    matches[0]
  )
}

export function buildChoiceDestination(choice: BuildChoice) {
  return `${BUILD_CHOICES_PATH}?${new URLSearchParams({ attention: choice.id })}`
}
