import { formatProficiencyLabel } from '@/lib/displayLabels'
import type { ProficiencyBlockDomain } from '@/lib/provenance/applyProficiencyBlocks'
import { normalizeKey } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import type { SkilledSkillChange } from '@/types/characterHistory'
import type { NormalizedCharacterChoice, NormalizedChoiceOptionReference } from '@/types/classRules'
import type { ToolProficiencyPools } from '../toolProficiencyChoices'
import {
  applyClassChoiceSelectionWithGrantsCommand,
  type ClassChoiceAuthority,
} from './classChoiceCommands'
import type { CharacterCommandResult } from './commandResult'
import { confirmFeatOptionsCommand } from './confirmFeatOptions'
import type { FeatOptionTarget } from './featCommandIdentity'
import { applyCharacterCommandResult } from './featCommandSupport'
import { resolveConcreteToolChoiceCommand, resolveProficiencyChoiceCommand } from './featCommands'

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
  featAuthority: { feats: readonly Feat5e[]; effectiveCharacter: (draft: Character) => Character },
): CharacterCommandResult & { skilledChanges: SkilledSkillChange[] } {
  const catalogs = classAuthority.catalogs
  let current = character
  let patch: Partial<Character> = {}
  const apply = (result: CharacterCommandResult) => {
    if (result.provenanceUpdate === current.provenance) return false
    patch = { ...patch, ...result.characterPatch }
    current = applyCharacterCommandResult(current, result)
    return true
  }

  const originReplacements = replacements.filter(({ feat, guided }) => !feat && !guided)
  for (const { choiceId, domain, previous } of originReplacements) {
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

  for (const { choiceId, domain, replacement } of originReplacements) {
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
  for (const { target, expected, options } of featReplacements.values()) {
    const result = confirmFeatOptionsCommand(current, target, expected, options, {
      effectiveCharacter: featAuthority.effectiveCharacter(current),
      feats: featAuthority.feats,
      spells,
      catalogs,
    })
    if (!apply(result))
      throw new RangeError('The overlapping feat choices changed. Review your selections again.')
    if (result.skilledChange) skilledChanges.push(result.skilledChange)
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
  return { characterPatch: patch, provenanceUpdate: current.provenance, skilledChanges }
}
