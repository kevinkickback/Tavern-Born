import {
  canonicalProficiencyName,
  decodeClassProficiencyChoiceId,
  decodeProficiencyOption,
} from '@/lib/5etools/classProficiencyIdentity'
import {
  classProficiencyRule,
  getClassProficiencyRuleDomain,
} from '@/lib/5etools/classProficiencyRules'
import { materializeOriginLanguages } from '@/lib/calculations/languageOrigin'
import {
  getInvalidClassProficiencySelectionIds,
  isValidClassProficiencySelection,
} from '@/lib/schema/classProficiencyValidation'
import type { Character, CharacterClassChoiceSelection } from '@/types/character'
import type { NormalizedCharacterChoice } from '@/types/classRules'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getEffectiveOwnerProficiencyChoices } from './classProficiencyAuthority'
import {
  grantClassProficiencySelection,
  stripClassProficiencyGrants,
} from './classProficiencyOwnership'
import { hasProficiencyCatalogTarget } from './classProficiencyVocabulary'
import { getFavoredEnemyAuthority } from './favoredEnemyAuthority'
import { createFeatSkillProjection } from './featExpertiseSelections'
import { getCurrentFixedProficiencies } from './fixedProficiencyAuthority'
import { grantFixedProficiencies, stripFixedProficiencyGrants } from './fixedProficiencyOwnership'
import { grantKenseiProficiencies } from './kenseiProficiencies'

interface CurrentSelection {
  selection: CharacterClassChoiceSelection
  choice: NormalizedCharacterChoice
}

/** Shared read/command projection: independent base -> paired foundations -> feat -> class Expertise. */
export function projectOwnedProficiencies(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
  options?: { persistable: true },
) {
  const feats = catalogs?.featExpertiseFeats ?? []
  const featSkills = createFeatSkillProjection(character, feats, catalogs, options)
  let independent = featSkills.strip(
    stripClassProficiencyGrants(stripFixedProficiencyGrants(character)),
  )
  const languages = materializeOriginLanguages(
    independent.proficiencies.languages,
    independent.provenance,
    independent.originSystem,
  )
  if (languages !== independent.proficiencies.languages)
    independent = { ...independent, proficiencies: { ...independent.proficiencies, languages } }
  const fixed = getCurrentFixedProficiencies(character, catalogs)
  const invalid = getInvalidClassProficiencySelectionIds(character.classChoiceSelections ?? [])
  const choices = new Map(
    character.classProgression
      .flatMap((owner) =>
        getEffectiveOwnerProficiencyChoices(character, owner, catalogs, {
          resolveLanguageFoundation: true,
        }),
      )
      .map((choice) => [choice.id, choice]),
  )
  const current: CurrentSelection[] = []
  for (const selection of character.classChoiceSelections ?? []) {
    const choice = choices.get(selection.choiceId)
    if (choice && !invalid.has(selection.choiceId) && isValidClassProficiencySelection(selection))
      current.push({ selection, choice })
  }
  current.sort(
    (left, right) =>
      left.choice.level - right.choice.level || left.choice.id.localeCompare(right.choice.id),
  )
  const liveSelected = (selection: CharacterClassChoiceSelection) => {
    const pool = choices.get(selection.choiceId)?.currentProficiencySkillPool
    const relation = decodeClassProficiencyChoiceId(selection.choiceId)
    const rule = relation && classProficiencyRule(relation.target)
    const domain = getClassProficiencyRuleDomain(rule, relation)
    return selection.selected.filter(
      (option) =>
        (!pool || pool.includes(decodeProficiencyOption(option)?.name ?? '')) &&
        hasProficiencyCatalogTarget(
          option,
          catalogs,
          domain?.languageSources,
          domain?.toolCategory,
        ),
    )
  }
  const languageFallbacks = fixed.filter(({ rule }) => rule.languageFallback)
  const normalFixed = fixed.filter(({ rule }) => !rule.languageFallback)
  const requiresKnownLanguage = (choice: NormalizedCharacterChoice) => {
    const relation = decodeClassProficiencyChoiceId(choice.id)
    return (
      relation &&
      getClassProficiencyRuleDomain(classProficiencyRule(relation.target), relation)
        ?.requiresKnownLanguage
    )
  }
  let foundations = grantFixedProficiencies(independent, normalFixed, 'foundations', catalogs)
  foundations = grantKenseiProficiencies(foundations, character, catalogs)
  for (const { selection, choice } of current) {
    if (requiresKnownLanguage(choice)) continue
    const selected = liveSelected(selection)
    if (selected.length)
      foundations = grantClassProficiencySelection(
        foundations,
        { ...selection, selected },
        'foundations',
      )
  }
  for (const state of getFavoredEnemyAuthority(character, catalogs?.classes ?? [], catalogs)) {
    if (state.complete && state.languageAvailable && !state.selection.inactive)
      foundations = grantClassProficiencySelection(foundations, state.selection, 'foundations')
  }
  const independentlyKnown = new Set(
    foundations.proficiencies.languages.map(canonicalProficiencyName),
  )
  for (const { selection, choice } of current) {
    const needed = requiresKnownLanguage(choice)
    if (!needed || !independentlyKnown.has(needed)) continue
    const selected = liveSelected(selection)
    if (selected.length)
      foundations = grantClassProficiencySelection(
        foundations,
        { ...selection, selected },
        'foundations',
      )
  }
  foundations = grantFixedProficiencies(
    foundations,
    languageFallbacks.filter(({ rule }) =>
      rule.languages?.every((name) => !independentlyKnown.has(name)),
    ),
    'foundations',
    catalogs,
  )
  foundations = featSkills.grantFoundations(foundations)
  let effective = grantFixedProficiencies(
    featSkills.grantExpertise(foundations),
    fixed,
    'expertise',
    catalogs,
  )
  for (const { selection } of current) {
    const relation = decodeClassProficiencyChoiceId(selection.choiceId)!
    if (relation.domain !== 'expertise') continue
    const domain = classProficiencyRule(relation.target)!.domains.find(
      (row) => row.domain === 'expertise',
    )!
    const selected = liveSelected(selection).filter((option) => {
      const target = decodeProficiencyOption(option)!
      const underlying =
        target.proficiencyType === 'tool'
          ? foundations.proficiencies.tools
          : foundations.proficiencies.skills
      if (!underlying.some((value) => canonicalProficiencyName(value) === target.name)) return false
      if (
        domain.distinctEarlier &&
        current.some((other) => {
          if (other.selection.classLevel >= selection.classLevel) return false
          const prior = decodeClassProficiencyChoiceId(other.selection.choiceId)!
          return (
            prior.domain === 'expertise' &&
            JSON.stringify(prior.owner) === JSON.stringify(relation.owner) &&
            liveSelected(other.selection).some(
              (pick) => decodeProficiencyOption(pick)?.name === target.name,
            )
          )
        })
      )
        return false
      return true
    })
    if (selected.length)
      effective = grantClassProficiencySelection(effective, { ...selection, selected }, 'expertise')
  }
  return {
    independent,
    foundations,
    effective,
    fixed,
    current: current.filter(({ choice }) => {
      const needed = requiresKnownLanguage(choice)
      return !needed || independentlyKnown.has(needed)
    }),
  }
}
