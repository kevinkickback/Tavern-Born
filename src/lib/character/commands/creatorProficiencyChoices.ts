import { getSkilledToolPool } from '@/lib/character/featSkillSelections'
import type { LanguageChoiceCatalog } from '@/lib/character/languageChoices'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import type { ProficiencyBlockDomain } from '@/lib/provenance/applyProficiencyBlocks'
import { normalizeKey } from '@/lib/provenance/normalization'
import type { ChoiceRecord } from '@/lib/provenance/types'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { AbilityScores, Character, FeatOptionSelections } from '@/types/character'
import type {
  FeatSetupHistoryChange,
  ProficiencyChoiceChange,
  SkilledSkillChange,
} from '@/types/characterHistory'
import type { NormalizedCharacterChoice, NormalizedChoiceOptionReference } from '@/types/classRules'
import type { ToolProficiencyPools } from '../toolProficiencyChoices'
import {
  applyClassChoiceSelectionWithGrantsCommand,
  type ClassChoiceAuthority,
} from './classChoiceCommands'
import type { CharacterCommandResult } from './commandResult'
import { confirmFeatOptionsCommand } from './confirmFeatOptions'
import { confirmLanguageChoice } from './confirmLanguageChoice'
import type { FeatOptionTarget } from './featCommandIdentity'
import { applyCharacterCommandResult } from './featCommandSupport'
import { resolveConcreteToolChoiceCommand, resolveProficiencyChoiceCommand } from './featCommands'

export function updateOriginProficiencyChoice(
  character: Character,
  choice: ChoiceRecord & { domain: Exclude<ProficiencyBlockDomain, 'languages'> },
  previous: string | undefined,
  next: string,
  toolPools: ToolProficiencyPools,
  catalogs: ClassChoiceAuthority['catalogs'],
  retainedToolPools?: ToolProficiencyPools,
): CharacterCommandResult | undefined {
  const { domain, id } = choice
  const removal = previous
    ? resolveProficiencyChoiceCommand(
        character,
        character.provenance,
        domain,
        previous,
        false,
        id,
        catalogs,
      )
    : undefined
  if (removal?.provenanceUpdate === character.provenance) return
  if (!next) return removal

  const current = removal ? applyCharacterCommandResult(character, removal) : character
  const addition =
    domain === 'tools'
      ? resolveConcreteToolChoiceCommand(
          current,
          choice,
          next,
          true,
          toolPools,
          catalogs,
          retainedToolPools,
        )
      : resolveProficiencyChoiceCommand(
          current,
          current.provenance,
          domain,
          next,
          true,
          id,
          catalogs,
        )
  if (addition.provenanceUpdate === current.provenance) return

  const provenanceUpdate = previous
    ? {
        ...addition.provenanceUpdate,
        choices: addition.provenanceUpdate.choices.map((row) =>
          row.id === id
            ? { ...row, selected: choice.selected.map((name) => (name === previous ? next : name)) }
            : row,
        ),
      }
    : addition.provenanceUpdate
  return {
    characterPatch: { ...removal?.characterPatch, ...addition.characterPatch },
    provenanceUpdate,
    proficiencyEdit: {
      opening: character,
      changes: [
        ...(removal?.proficiencyEdit?.changes ?? []),
        ...(addition.proficiencyEdit?.changes ?? []),
      ],
    },
  }
}

export interface CreatorProficiencyReplacement {
  choiceId: string
  domain: ProficiencyBlockDomain
  previous: string
  replacement: string
  feat?: { target: FeatOptionTarget; options: FeatOptionSelections }
  guided?: {
    choice: NormalizedCharacterChoice
    selected: NormalizedChoiceOptionReference[]
    previous: NormalizedChoiceOptionReference
    available: NormalizedChoiceOptionReference[]
  }
}

export function replaceCreatorProficiencyChoices(
  character: Character,
  replacements: readonly CreatorProficiencyReplacement[],
  toolPools: ToolProficiencyPools,
  spells: Spell5e[],
  classAuthority: ClassChoiceAuthority,
  authority: {
    feats: readonly Feat5e[]
    languageRules: LanguageChoiceCatalog
    retainedToolPools?: ToolProficiencyPools
    effectiveCharacter: (draft: Character) => Character
    effectiveAbilityScores?: (draft: Character) => AbilityScores
  },
): CharacterCommandResult & {
  skilledChanges: SkilledSkillChange[]
  featSetupChanges: FeatSetupHistoryChange[]
  proficiencyChoiceChanges: ProficiencyChoiceChange[]
} {
  const catalogs = classAuthority.catalogs
  let current = character
  let patch: Partial<Character> = {}
  const proficiencyChoiceChanges: ProficiencyChoiceChange[] = []
  const apply = (result: CharacterCommandResult) => {
    if (result.provenanceUpdate === current.provenance) return false
    patch = { ...patch, ...result.characterPatch }
    current = applyCharacterCommandResult(current, result)
    if (result.proficiencyEdit) proficiencyChoiceChanges.push(...result.proficiencyEdit.changes)
    return true
  }

  const originReplacements = replacements.filter(({ feat, guided }) => !feat && !guided)
  const languageReplacements = new Map<string, CreatorProficiencyReplacement[]>()
  for (const { choiceId, domain, previous } of originReplacements) {
    if (domain === 'languages') continue
    if (
      !apply(
        resolveProficiencyChoiceCommand(
          current,
          current.provenance,
          domain,
          previous,
          false,
          choiceId,
          catalogs,
        ),
      )
    )
      throw new RangeError('The overlapping choices changed. Review your selections again.')
  }

  for (const request of originReplacements) {
    const { choiceId, domain, replacement } = request
    if (domain === 'languages') {
      const group = languageReplacements.get(choiceId) ?? []
      group.push(request)
      languageReplacements.set(choiceId, group)
      continue
    }
    const choice = current.provenance.choices.find(
      (row) => row.id === choiceId && row.domain === domain,
    )
    const alreadyOwned = current.proficiencies[domain].some(
      (name) => normalizeKey(name) === normalizeKey(replacement),
    )
    if (
      !choice ||
      alreadyOwned ||
      !apply(
        domain === 'tools'
          ? resolveConcreteToolChoiceCommand(
              current,
              choice,
              replacement,
              true,
              toolPools,
              catalogs,
              authority.retainedToolPools,
            )
          : resolveProficiencyChoiceCommand(
              current,
              current.provenance,
              domain,
              replacement,
              true,
              choiceId,
              catalogs,
            ),
      )
    )
      throw new RangeError(
        `${formatProficiencyLabel(replacement)} is no longer available for this choice.`,
      )
  }

  for (const [id, requests] of languageReplacements) {
    const choice = current.provenance.choices.find(
      (row) => row.id === id && row.domain === 'languages',
    )
    const replacementsByName = new Map(
      requests.map(({ previous, replacement }) => [normalizeKey(previous), replacement]),
    )
    const selected = choice?.selected.map(
      (name) => replacementsByName.get(normalizeKey(name)) ?? name,
    )
    const result =
      choice &&
      selected &&
      requests.every(({ previous }) =>
        choice.selected.some((name) => normalizeKey(name) === normalizeKey(previous)),
      ) &&
      confirmLanguageChoice(current, choice, choice.selected, selected, {
        rules: authority.languageRules,
        currentLanguages: authority.effectiveCharacter(current).proficiencies.languages,
        catalogs,
      })
    if (!result || !apply(result))
      throw new RangeError(
        'The overlapping language choices changed. Review your selections again.',
      )
  }

  const featReplacements = new Map<
    string,
    { target: FeatOptionTarget; expected: FeatOptionSelections; options: FeatOptionSelections }
  >()
  for (const { choiceId, domain, previous, replacement, feat } of replacements) {
    if (!feat || domain === 'armor' || domain === 'weapons') continue
    const next = featReplacements.get(choiceId) ?? {
      target: feat.target,
      expected: feat.options,
      options: { ...feat.options },
    }
    const picked = next.options[domain]
    if (!picked?.includes(previous))
      throw new RangeError('The overlapping choices changed. Review your selections again.')
    next.options[domain] = picked.map((name) => (name === previous ? replacement : name))
    featReplacements.set(choiceId, next)
  }
  const skilledChanges: SkilledSkillChange[] = []
  const featSetupChanges: FeatSetupHistoryChange[] = []
  for (const { target, expected, options } of featReplacements.values()) {
    const result = confirmFeatOptionsCommand(current, target, expected, options, {
      effectiveCharacter: authority.effectiveCharacter(current),
      effectiveAbilityScores: authority.effectiveAbilityScores?.(current),
      feats: authority.feats,
      spells,
      catalogs,
      skilledTools: getSkilledToolPool(target.source, toolPools.tool),
      toolPools,
    })
    if (!apply(result))
      throw new RangeError('The overlapping feat choices changed. Review your selections again.')
    if (result.skilledChange) skilledChanges.push(result.skilledChange)
    if (result.featSetupChange) featSetupChanges.push(result.featSetupChange)
  }

  const guidedReplacements = new Map<
    string,
    {
      choice: NormalizedCharacterChoice
      selected: NormalizedChoiceOptionReference[]
    }
  >()
  for (const { choiceId, replacement, guided } of replacements) {
    if (!guided) continue
    const next = guidedReplacements.get(choiceId) ?? {
      choice: guided.choice,
      selected: guided.selected,
    }
    const reference = guided.available.find(({ name }) => name === replacement)
    if (!reference) throw new RangeError('This replacement is no longer available.')
    next.selected = next.selected.map((option) =>
      option.ref === guided.previous.ref ? reference : option,
    )
    guidedReplacements.set(choiceId, next)
  }
  for (const { choice, selected } of guidedReplacements.values()) {
    if (
      !apply(
        applyClassChoiceSelectionWithGrantsCommand(
          current,
          current.provenance,
          choice,
          selected,
          classAuthority,
        ),
      )
    )
      throw new RangeError('The overlapping class choices changed. Review your selections again.')
  }
  return {
    characterPatch: patch,
    provenanceUpdate: current.provenance,
    skilledChanges,
    featSetupChanges,
    proficiencyChoiceChanges,
  }
}
