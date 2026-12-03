import {
  deriveEffectiveRaceLanguageBlocks,
  deriveEffectiveSubraceLanguageBlocks,
  ensureOriginLanguageBaseline,
  is2024OriginLanguageChoice,
  isCommonLanguage,
} from '@/lib/calculations/languageOrigin'
import { getRaceSelectionParent } from '@/lib/calculations/raceSelection'
import {
  applyProficiencyBlocks,
  iterateProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import { emptyProvenance } from '@/lib/provenance/ledger'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { isSelectedRaceOwner } from '@/lib/provenance/raceOwnership'
import type { ChoiceRecord } from '@/lib/provenance/types'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'
import { isSameGrantSource } from './commands/featCommandIdentity'

export type LanguageChoiceCatalog = Pick<GameData, 'backgrounds' | 'languages' | 'races'>
export type LanguageChoiceAddress = Pick<ChoiceRecord, 'id' | 'sourceTag'>

export function matchLanguageChoice(character: Character, address: LanguageChoiceAddress) {
  const choices = character.provenance.choices.filter(({ id }) => id === address.id)
  const [choice] = choices
  if (
    choices.length === 1 &&
    choice.domain === 'languages' &&
    (choice.sourceTag.sourceType !== 'manual' || is2024OriginLanguageChoice(choice)) &&
    choice.sourceTag.grantSource === address.sourceTag.grantSource &&
    isSameGrantSource(choice.sourceTag, address.sourceTag)
  )
    return choice
}

export function languageSelectionKeys(names: readonly string[]) {
  return [...new Set(names.map(normalizeKey))].sort()
}

export function sameLanguageSelection(first: readonly string[], second: readonly string[]) {
  return (
    JSON.stringify(languageSelectionKeys(first)) === JSON.stringify(languageSelectionKeys(second))
  )
}

function exactOwner<T extends { name: string; source?: string; sourceIdentityConflict?: true }>(
  rows: readonly T[],
  name?: string,
  source?: string,
): T | undefined {
  const sourceKey = normalizeOwnerIdentity(source)
  if (!sourceKey || !name?.trim()) return
  const matches = rows.filter(
    (row) =>
      normalizeOwnerIdentity(row.name) === normalizeOwnerIdentity(name) &&
      normalizeOwnerIdentity(row.source) === sourceKey,
  )
  if (matches.length === 1 && !matches[0].sourceIdentityConflict) return matches[0]
}

function currentLanguageRule(
  character: Character,
  choice: ChoiceRecord,
  rules: LanguageChoiceCatalog,
) {
  if (is2024OriginLanguageChoice(choice)) {
    const [declaration] = ensureOriginLanguageBaseline(
      emptyProvenance(),
      character.originSystem,
    ).choices
    return declaration && { declaration, pool: 'all' as const }
  }
  if (character.originSystem !== '2014') return
  const tag = choice.sourceTag
  let owner: { name: string; languageProficiencies?: unknown[] } | undefined
  let blocks: unknown[] | undefined
  if (tag.sourceType === 'background') {
    owner = exactOwner(rules.backgrounds, character.background, character.backgroundSource)
    if (
      normalizeOwnerIdentity(tag.sourceName) !== normalizeOwnerIdentity(character.background) ||
      normalizeOwnerIdentity(tag.sourceRef) !== normalizeOwnerIdentity(character.backgroundSource)
    )
      return
    blocks = owner?.languageProficiencies
  } else if (isSelectedRaceOwner(tag, character)) {
    const parent = exactOwner(rules.races, character.race, character.raceSource)
    if (!parent) return
    const child = exactOwner(parent.subraces ?? [], character.subrace, character.subraceSource)
    if (character.subrace && !child) return
    owner = tag.sourceType === 'race' ? getRaceSelectionParent(parent, child) : child
    blocks =
      tag.sourceType === 'race' && owner
        ? deriveEffectiveRaceLanguageBlocks(owner)
        : deriveEffectiveSubraceLanguageBlocks(child)
  }
  if (!owner || tag.grantVariant || tag.grantSource) return
  const parsedBlocks = toProficiencyBlocks(blocks)
  const declarations = applyProficiencyBlocks(
    emptyProvenance(),
    'languages',
    parsedBlocks,
    { ...tag, grantType: 'fixed' },
    `${tag.sourceType}:${normalizeKey(owner.name)}`,
  ).choices
  const index = declarations.findIndex(({ id }) => id === choice.id)
  if (index < 0) return
  const entry = [...iterateProficiencyBlocks(parsedBlocks, 'languages')].filter(
    (item) => item.kind === 'choose' || item.kind === 'any-standard',
  )[index]
  if (!entry) return
  return {
    declaration: declarations[index],
    pool: entry.kind === 'choose' ? 'listed' : entry.standardOnly ? 'standard' : 'all',
  }
}

export function getLanguageChoiceOptions(
  character: Character,
  choice: ChoiceRecord,
  rules: LanguageChoiceCatalog,
  currentLanguages: readonly string[] = character.proficiencies.languages,
) {
  const rule = currentLanguageRule(character, choice, rules)
  if (!rule || rule.declaration.chooseCount !== choice.chooseCount) return []
  const eligible =
    rule.pool === 'listed'
      ? rule.declaration.optionPool
      : rules.languages
          .filter(({ type }) => rule.pool !== 'standard' || type === 'standard')
          .map(({ name }) => name)
  const used = new Set(languageSelectionKeys([...currentLanguages, ...choice.selected]))
  return eligible.filter((name) => {
    const key = normalizeKey(name)
    if (!key || used.has(key) || isCommonLanguage(name)) return false
    used.add(key)
    return true
  })
}
