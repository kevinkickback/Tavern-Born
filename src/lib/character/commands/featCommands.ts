import {
  isArcanaCastingFeat,
  isArcaneWarrior,
  isWarlikeFamiliar,
} from '@/lib/5etools/arcanaFeatSpellRules'
import { getCoreFeatSpellKind } from '@/lib/5etools/coreFeatSpellRules'
import {
  getFeatOptionalFeatureStorageRule,
  getGenericFeatOptionStorageRule,
} from '@/lib/5etools/featOptionalFeatureRules'
import { isClassicWeaponMaster, isResilientFeat } from '@/lib/5etools/featProficiencyRules'
import { buildSpellLookup } from '@/lib/5etools/lookups'
import { isRevisedWeaponMaster } from '@/lib/5etools/revisedWeaponMasterRules'
import { exactStartingItemUid } from '@/lib/5etools/startingEquipmentIdentity'
import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { reconcileSkillExpertise } from '@/lib/calculations/skills'
import {
  formatSpellReference,
  getSpellNameKey,
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { removeUnsupportedSpecialSpells } from '@/lib/calculations/spellOwnership'
import { SPECIAL_SPELL_PROFILE_ID } from '@/lib/calculations/spellProfiles.constants'
import { proficiencyChoiceChange } from '@/lib/character/characterProficiencyHistory'
import {
  type ClassFeatChoiceOwner,
  getClassFeatChoiceId,
  hasClassFeatSpellSetup,
} from '@/lib/character/classFeatChoices'
import {
  hasSameFeatOptionReferences,
  hasSameInheritedSpellFoundation,
  hasSameMagicInitiateFoundation,
} from '@/lib/character/featOptionProgression'
import { isPlainSpellReference } from '@/lib/character/managedClassSpellIdentity'
import {
  getSavedRevisedMagicInitiateOwners,
  revisedMagicInitiateListCount,
} from '@/lib/character/revisedMagicInitiate'
import {
  getSpecialSpellKind,
  resolveSpecialSpellKind,
  setSpecialSpellKind,
} from '@/lib/character/specialSpellState'
import {
  canChooseConcreteTool,
  type ToolProficiencyPools,
} from '@/lib/character/toolProficiencyChoices'
import { getFixedFeatOptionKey, SELECTED_FEAT_ABILITY_BONUS } from '@/lib/featGrants'
import {
  addAbilityBonus,
  addGrant,
  addSpellGrant,
  applyFeatGrant,
  makeSourceTag,
  removeGrantsBySourceRef,
  resolveChoice,
  resolveChoiceRecord,
} from '@/lib/provenance'
import {
  getEarnedMagicInitiateId,
  getExactFeatOptionKey,
  getSelectedFeatOwnerKey,
  hasEarnedMagicInitiateId,
  isExactOriginFeatChoice,
  isMixedOriginFeatChoice,
  isRevisedMagicInitiate,
  isSourceDerivedBackgroundFeatSlot,
} from '@/lib/provenance/featSelectionIdentity'
import { getRepeatedFeatOptionDomains } from '@/lib/provenance/featSelectionValidation'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import {
  getSavedRevisedHumanFeat,
  isRevisedHumanFeatAddress,
  isRevisedHumanFeatChoice,
} from '@/lib/provenance/revisedHumanFeatIdentity'
import type {
  ChoiceDomain,
  ChoiceRecord,
  ProvenanceLedger,
  SourceTag,
} from '@/lib/provenance/types'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections, SpellProfile } from '@/types/character'
import { isCurrentClassProficiencyChoice } from './classProficiencies'
import type { CharacterCommandResult } from './commandResult'
import { reconcileExpertiseOwnership } from './expertiseCommands'
import {
  type FeatOptionTarget,
  getFeatOptionOwnerKey,
  getFeatOptionSourceName,
  getFeatOptionSourceTag,
  getFeatSelectionKey,
  isFeatOptionTargetActive,
  isSameGrantSource,
  isSelectedFeatSetupRow,
  type SelectedFeat,
} from './featCommandIdentity'
import {
  applyCharacterCommandResult as applyResult,
  getFeatChoiceSelectedRefs,
  removeChoiceGrant,
} from './featCommandSupport'
import { storeFeatOptionSelections } from './featOptionState'
import { projectProficiencyCommandResult } from './proficiencyProjection'
import { assignProgressionSlotLevels } from './progressionSlotOwnership'

export type { FeatOptionTarget, SelectedFeat } from './featCommandIdentity'

/** A supplied sourceRef, including an empty string, limits retraction to that exact printing. */
export function retractFeatChoiceOptionsForSources(
  character: Character,
  ledger: ProvenanceLedger,
  sources: Array<{ sourceType: SourceTag['sourceType']; sourceName?: string; sourceRef?: string }>,
): CharacterCommandResult {
  let workingCharacter = character
  let provenanceUpdate = ledger
  for (const choice of ledger.choices) {
    const matches =
      choice.domain === 'feats' &&
      sources.some(
        (source) =>
          source.sourceName != null &&
          choice.sourceTag.sourceType === source.sourceType &&
          (source.sourceRef === undefined
            ? choice.sourceTag.sourceName === source.sourceName
            : normalizeOwnerIdentity(choice.sourceTag.sourceName) ===
                normalizeOwnerIdentity(source.sourceName) &&
              normalizeOwnerIdentity(choice.sourceTag.sourceRef) ===
                normalizeOwnerIdentity(source.sourceRef)),
      )
    if (!matches) continue
    const selectedRefs = getFeatChoiceSelectedRefs(choice)
    for (const selection of selectedRefs) {
      const result = retractFeatOptionsCommand(
        workingCharacter,
        provenanceUpdate,
        {
          name: selection.name,
          source: selection.source,
          provenanceChoiceId: choice.id,
        },
        selection.options,
        true,
      )
      workingCharacter = applyResult(workingCharacter, result)
      provenanceUpdate = result.provenanceUpdate
    }
  }
  return {
    characterPatch: {
      spells: workingCharacter.spells,
      proficiencies: workingCharacter.proficiencies,
    },
    provenanceUpdate,
  }
}

export function resolveFeatChoiceCommand(
  character: Character,
  ledger: ProvenanceLedger,
  choiceId: string,
  feat: { name: string; source?: string },
  currentExactOptionPool?: string[],
): CharacterCommandResult {
  const choices = ledger.choices.filter(
    (entry) => entry.id === choiceId && entry.domain === 'feats',
  )
  if (choices.length !== 1) return { characterPatch: {}, provenanceUpdate: ledger }
  const choice = choices[0]
  const mixed = isMixedOriginFeatChoice(choice)
  const human = isRevisedHumanFeatAddress(choice)
  const exactPool = human
    ? (currentExactOptionPool ?? [])
    : isExactOriginFeatChoice(choice)
      ? (currentExactOptionPool ?? (mixed ? [] : choice.optionPool))
      : undefined
  if (
    exactPool &&
    (!(human
      ? isRevisedHumanFeatChoice(choice) &&
        character.originSystem === '2024' &&
        normalizeOwnerIdentity(character.race) === 'human' &&
        !character.subrace &&
        normalizeOwnerIdentity(character.raceSource) ===
          normalizeOwnerIdentity(choice.sourceTag.sourceRef)
      : isSourceDerivedBackgroundFeatSlot(choice)) ||
      !feat.source ||
      !getSourceCompatibility(feat.source, character.originSystem).compatible ||
      !exactPool.includes(getExactFeatOptionKey(feat)))
  )
    return { characterPatch: {}, provenanceUpdate: ledger }

  let workingCharacter = character
  let provenanceUpdate = ledger
  const previousRefs = getFeatChoiceSelectedRefs(choice)
  const humanFeat =
    character.originSystem === '2024' && choice.sourceTag.sourceType === 'background'
      ? getSavedRevisedHumanFeat(ledger)
      : undefined
  if (
    humanFeat &&
    normalizeOwnerIdentity(humanFeat.name) === normalizeOwnerIdentity(feat.name) &&
    !previousRefs.some((previous) => getFeatSelectionKey(previous) === getFeatSelectionKey(feat)) &&
    !currentExactOptionPool?.includes(getExactFeatOptionKey(feat))
  )
    return { characterPatch: {}, provenanceUpdate: ledger }
  if (
    character.originSystem === '2024' &&
    isRevisedMagicInitiate(feat) &&
    !previousRefs.some(isRevisedMagicInitiate) &&
    getSavedRevisedMagicInitiateOwners(character).length >= revisedMagicInitiateListCount
  )
    return { characterPatch: {}, provenanceUpdate: ledger }
  if (choice.selected.length > 0) {
    for (const previous of previousRefs) {
      const retracted = retractFeatOptionsCommand(
        workingCharacter,
        provenanceUpdate,
        {
          name: previous.name,
          source: previous.source,
          provenanceChoiceId: choiceId,
        },
        previous.options,
        true,
      )
      workingCharacter = applyResult(workingCharacter, retracted)
      provenanceUpdate = retracted.provenanceUpdate
    }
  } else if (choice.selected.length >= choice.chooseCount) {
    return { characterPatch: {}, provenanceUpdate: ledger }
  }

  const nextRefs = choice.selected.length > 0 ? [feat] : [...previousRefs, feat]
  provenanceUpdate = {
    ...provenanceUpdate,
    choices: provenanceUpdate.choices.map((entry) =>
      entry.id === choiceId && entry.domain === 'feats'
        ? {
            ...resolveChoiceRecord(
              entry,
              nextRefs.map((ref) => ref.name),
            ),
            ...(exactPool && !mixed && !human && { optionPool: exactPool }),
            selectedRefs: nextRefs,
          }
        : entry,
    ),
  }

  for (const previous of previousRefs) {
    provenanceUpdate = reconcileFeatChoiceMarker(provenanceUpdate, choice.sourceTag, previous.name)
  }

  const tag: SourceTag = {
    ...makeSourceTag(
      choice.sourceTag.sourceType,
      choice.sourceTag.sourceName,
      'choice',
      choice.sourceTag.sourceRef,
    ),
    grantVariant: choice.sourceTag.grantVariant,
  }
  return {
    characterPatch: {
      spells: workingCharacter.spells,
      proficiencies: workingCharacter.proficiencies,
    },
    provenanceUpdate: addGrant(provenanceUpdate, 'feats', feat.name, tag),
  }
}

export function removeFeatChoiceCommand(
  character: Character,
  ledger: ProvenanceLedger,
  choiceId: string,
  featName: string,
  featSource?: string,
): CharacterCommandResult {
  const choices = ledger.choices.filter(
    (entry) => entry.id === choiceId && entry.domain === 'feats',
  )
  if (choices.length !== 1) return { characterPatch: {}, provenanceUpdate: ledger }
  const choice = choices[0]
  const refs = getFeatChoiceSelectedRefs(choice)
  const matches = refs.filter(
    (entry) =>
      normalizeOwnerIdentity(entry.name) === normalizeOwnerIdentity(featName) &&
      (featSource === undefined ||
        getFeatSelectionKey(entry) === getFeatSelectionKey({ name: featName, source: featSource })),
  )
  if (matches.length !== 1) return { characterPatch: {}, provenanceUpdate: ledger }
  const removed = matches[0]
  let workingCharacter = character
  let provenanceUpdate = ledger
  if (removed) {
    const retracted = retractFeatOptionsCommand(
      workingCharacter,
      provenanceUpdate,
      { name: removed.name, source: removed.source, provenanceChoiceId: choiceId },
      removed.options,
      true,
    )
    workingCharacter = applyResult(workingCharacter, retracted)
    provenanceUpdate = retracted.provenanceUpdate
  }
  const remainingRefs = refs.filter((entry) => entry !== removed)
  const selected = remainingRefs.map((entry) => entry.name)
  provenanceUpdate = {
    ...provenanceUpdate,
    choices: provenanceUpdate.choices.map((entry) =>
      entry.id === choiceId && entry.domain === 'feats'
        ? { ...resolveChoiceRecord(entry, selected), selectedRefs: remainingRefs }
        : entry,
    ),
  }
  provenanceUpdate = reconcileFeatChoiceMarker(provenanceUpdate, choice.sourceTag, removed.name)
  return {
    characterPatch: {
      spells: workingCharacter.spells,
      proficiencies: workingCharacter.proficiencies,
    },
    provenanceUpdate,
  }
}

/** An aggregate source marker survives every choice still selecting its ledger bucket. */
function reconcileFeatChoiceMarker(
  ledger: ProvenanceLedger,
  sourceTag: SourceTag,
  featName: string,
): ProvenanceLedger {
  const key = normalizeKey(featName)
  if (
    ledger.choices.some(
      (choice) =>
        choice.domain === 'feats' &&
        isSameGrantSource(choice.sourceTag, sourceTag) &&
        getFeatChoiceSelectedRefs(choice).some((entry) => normalizeKey(entry.name) === key),
    )
  )
    return ledger
  const retained = (ledger.feats[key] ?? []).filter(
    (tag) => !(tag.grantType === 'choice' && isSameGrantSource(tag, sourceTag)),
  )
  const feats = { ...ledger.feats }
  if (retained.length) feats[key] = retained
  else delete feats[key]
  return { ...ledger, feats }
}

function resolveProficiencyChoice(
  character: Character,
  ledger: ProvenanceLedger,
  domain: Extract<ChoiceDomain, 'skills' | 'languages' | 'tools' | 'armor' | 'weapons'>,
  itemName: string,
  adding: boolean,
  choiceId?: string,
  catalogs?: import('@/lib/character/classChoiceFeatureCatalogs').ClassChoiceFeatureCatalogs,
  concreteToolValidated = false,
): CharacterCommandResult {
  const normalized = normalizeKey(itemName)
  const matchingChoice = choiceId
    ? ledger.choices.find(
        (choice) =>
          choice.id === choiceId &&
          choice.domain === domain &&
          (adding
            ? choice.selected.length < choice.chooseCount
            : choice.selected.some((selected) => normalizeKey(selected) === normalized)),
      )
    : adding
      ? (() => {
          const candidates = ledger.choices.filter(
            (choice) =>
              choice.domain === domain &&
              choice.selected.length < choice.chooseCount &&
              (choice.optionPool.length === 0 ||
                choice.optionPool.some((entry) => normalizeKey(entry) === normalized)),
          )
          return candidates.find((choice) => choice.optionPool.length > 0) ?? candidates[0]
        })()
      : ledger.choices.find(
          (choice) =>
            choice.domain === domain &&
            choice.selected.some((selected) => normalizeKey(selected) === normalized),
        )
  if (!matchingChoice || ledger.choices.filter(({ id }) => id === matchingChoice.id).length !== 1)
    return { characterPatch: {}, provenanceUpdate: ledger }
  if (
    adding &&
    (domain === 'tools' || domain === 'skills') &&
    matchingChoice.sourceTag.sourceType === 'class' &&
    ((domain === 'tools' && !concreteToolValidated) ||
      !isCurrentClassProficiencyChoice(character, matchingChoice, catalogs) ||
      (domain === 'skills' &&
        (!matchingChoice.optionPool.some((name) => normalizeKey(name) === normalized) ||
          matchingChoice.selected.some((name) => normalizeKey(name) === normalized))))
  )
    return { characterPatch: {}, provenanceUpdate: ledger }

  const selected = adding
    ? [...matchingChoice.selected, itemName]
    : matchingChoice.selected.filter((entry) => normalizeKey(entry) !== normalized)
  const change = proficiencyChoiceChange(character, matchingChoice, selected)
  const proficiencyEdit = { opening: character, changes: change ? [change] : [] }
  const resolvedLedger = resolveChoice(ledger, matchingChoice.id, selected)
  if (adding) {
    const provenanceUpdate = addGrant(resolvedLedger, domain, itemName, {
      ...matchingChoice.sourceTag,
      grantType: 'choice',
    })
    if (domain === 'skills') {
      const skills = [...new Set([...character.proficiencies.skills, normalized])]
      return {
        characterPatch: {
          proficiencies: { ...character.proficiencies, skills },
        },
        provenanceUpdate,
        proficiencyEdit,
      }
    }
    return {
      characterPatch: {
        proficiencies: {
          ...character.proficiencies,
          [domain]: [...new Set([...character.proficiencies[domain], itemName])],
        },
      },
      provenanceUpdate,
      proficiencyEdit,
    }
  }

  const hasOtherOwnedChoice =
    (domain === 'tools' || domain === 'languages') &&
    resolvedLedger.choices.some(
      (choice) =>
        choice.id !== matchingChoice.id &&
        choice.domain === domain &&
        isSameGrantSource(choice.sourceTag, matchingChoice.sourceTag) &&
        choice.selected.some((entry) => normalizeKey(entry) === normalized),
    )
  const provenanceUpdate = hasOtherOwnedChoice
    ? resolvedLedger
    : removeChoiceGrant(resolvedLedger, domain, itemName, matchingChoice.sourceTag)
  const hasRemainingGrant = Boolean(provenanceUpdate.proficiencies[domain][normalized]?.length)
  if (domain === 'skills') {
    const skills = hasRemainingGrant
      ? character.proficiencies.skills
      : character.proficiencies.skills.filter((entry) => normalizeKey(entry) !== normalized)
    return reconcileExpertiseOwnership({
      characterPatch: {
        proficiencies: reconcileSkillExpertise({ ...character.proficiencies, skills }),
      },
      provenanceUpdate,
      proficiencyEdit,
    })
  }
  return {
    characterPatch: {
      proficiencies: {
        ...character.proficiencies,
        [domain]: hasRemainingGrant
          ? character.proficiencies[domain]
          : character.proficiencies[domain].filter((entry) => normalizeKey(entry) !== normalized),
      },
    },
    provenanceUpdate,
    proficiencyEdit,
  }
}

export function resolveProficiencyChoiceCommand(
  character: Character,
  ledger: ProvenanceLedger,
  domain: Extract<ChoiceDomain, 'skills' | 'languages' | 'tools' | 'armor' | 'weapons'>,
  itemName: string,
  adding: boolean,
  choiceId?: string,
  catalogs?: import('@/lib/character/classChoiceFeatureCatalogs').ClassChoiceFeatureCatalogs,
): CharacterCommandResult {
  const result = resolveProficiencyChoice(
    character,
    ledger,
    domain,
    itemName,
    adding,
    choiceId,
    catalogs,
  )
  if ((domain === 'tools' || domain === 'skills') && adding && result.provenanceUpdate === ledger)
    return result
  return projectProficiencyCommandResult(character, result, catalogs)
}

export function resolveConcreteToolChoiceCommand(
  character: Character,
  requested: Pick<ChoiceRecord, 'id' | 'sourceTag'>,
  tool: string,
  adding: boolean,
  pools?: ToolProficiencyPools,
  catalogs?: import('@/lib/character/classChoiceFeatureCatalogs').ClassChoiceFeatureCatalogs,
  retainedPools?: ToolProficiencyPools,
): CharacterCommandResult {
  const ledger = character.provenance
  const matches = ledger.choices.filter(
    (choice) => choice.id === requested.id && choice.domain === 'tools',
  )
  const current = matches.length === 1 ? matches[0] : undefined
  const key = normalizeKey(tool)
  if (
    !current ||
    !isSameGrantSource(current.sourceTag, requested.sourceTag) ||
    (adding &&
      (!pools ||
        !canChooseConcreteTool(current, tool, pools, retainedPools) ||
        character.proficiencies.tools.some((name) => normalizeKey(name) === key) ||
        ledger.proficiencies.tools[key]?.length ||
        ledger.choices.some(
          (choice) =>
            choice.domain === 'tools' && choice.selected.some((name) => normalizeKey(name) === key),
        )))
  )
    return { characterPatch: {}, provenanceUpdate: ledger }
  const result = resolveProficiencyChoice(
    character,
    ledger,
    'tools',
    tool,
    adding,
    current.id,
    catalogs,
    true,
  )
  if (adding && result.provenanceUpdate === ledger) return result
  return projectProficiencyCommandResult(character, result, catalogs)
}

export function retractFeatOptionsCommand(
  character: Character,
  ledger: ProvenanceLedger,
  feat: FeatOptionTarget,
  _selections: FeatOptionSelections | undefined,
  removeOwner = false,
): CharacterCommandResult {
  const ownerKey = getFeatOptionOwnerKey(feat)
  if (!isFeatOptionTargetActive(character, feat) || !hasActiveFeatChoiceSetupTarget(ledger, feat))
    return { characterPatch: {}, provenanceUpdate: ledger }
  const selections = getSavedFeatOptions(character, ledger, feat) ?? {}
  const isFixedOwner = ownerKey?.startsWith('fixed:') === true
  let provenanceUpdate = removeGrantsBySourceRef(
    ledger,
    'feat',
    getFeatOptionSourceName(feat),
    feat.source,
    ownerKey,
    {
      exactVariant: true,
      normalizeIdentity: true,
      normalizeFixedVariant: isFixedOwner,
    },
  )
  if (removeOwner) {
    provenanceUpdate = removeGrantsBySourceRef(
      provenanceUpdate,
      'feat',
      getFeatOptionSourceName(feat),
      feat.source,
      `expertise:${ownerKey}`,
      { exactVariant: true, normalizeIdentity: true, normalizeFixedVariant: isFixedOwner },
    )
  }
  const spellProfiles = removeUnsupportedSpecialSpells(
    character.spells.spellProfiles,
    ledger.spells,
    provenanceUpdate.spells,
  )
  let proficiencies = { ...character.proficiencies }

  for (const domain of ['skills', 'expertise'] as const) {
    proficiencies[domain] = proficiencies[domain].filter((value) => {
      const key = normalizeKey(value)
      return (
        !ledger.proficiencies[domain]?.[key]?.length ||
        !!provenanceUpdate.proficiencies[domain]?.[key]?.length
      )
    })
  }
  for (const language of selections.languages ?? []) {
    if (provenanceUpdate.proficiencies.languages[normalizeKey(language)]) continue
    proficiencies = {
      ...proficiencies,
      languages: proficiencies.languages.filter(
        (entry) => normalizeKey(entry) !== normalizeKey(language),
      ),
    }
  }
  for (const tool of selections.tools ?? []) {
    if (provenanceUpdate.proficiencies.tools[normalizeKey(tool)]) continue
    proficiencies = {
      ...proficiencies,
      tools: proficiencies.tools.filter((entry) => normalizeKey(entry) !== normalizeKey(tool)),
    }
  }
  const save = isResilientFeat(feat) && normalizeAbilityName(selections.abilityScore ?? '')
  if (
    save &&
    ledger.proficiencies.savingThrows[save]?.length &&
    !provenanceUpdate.proficiencies.savingThrows[save]?.length
  ) {
    proficiencies = {
      ...proficiencies,
      savingThrows: proficiencies.savingThrows.filter(
        (entry) => normalizeAbilityName(entry) !== save,
      ),
    }
  }
  for (const reference of selections.weapons ?? []) {
    const key = normalizeKey(reference)
    if (
      !ledger.proficiencies.weapons[key]?.length ||
      provenanceUpdate.proficiencies.weapons[key]?.length
    )
      continue
    proficiencies = {
      ...proficiencies,
      weapons: proficiencies.weapons.filter((entry) => normalizeKey(entry) !== key),
    }
  }

  return reconcileExpertiseOwnership({
    characterPatch: {
      spells: { ...character.spells, spellProfiles },
      proficiencies: reconcileSkillExpertise(proficiencies),
    },
    provenanceUpdate,
  })
}

/** A choice setup cannot manufacture a printing absent from its saved selection. */
function hasActiveFeatChoiceSetupTarget(ledger: ProvenanceLedger, feat: FeatOptionTarget): boolean {
  if (!feat.provenanceChoiceId) return true
  if (!feat.source?.trim()) return false
  const choices = ledger.choices.filter(
    (choice) => choice.domain === 'feats' && choice.id === feat.provenanceChoiceId,
  )
  return (
    choices.length === 1 &&
    getFeatChoiceSelectedRefs(choices[0]).filter(
      (selected) => getFeatSelectionKey(selected) === getFeatSelectionKey(feat),
    ).length === 1
  )
}

/** Dialog snapshots are not authoritative for retracting the active owner's setup. */
export function getSavedFeatOptions(
  character: Character,
  ledger: ProvenanceLedger,
  feat: FeatOptionTarget,
): FeatOptionSelections | undefined {
  if (feat.selectionKind) {
    const records = feat.selectionKind === 'ordinary' ? character.feats : character.specialFeats
    return records?.find((entry) => isSelectedFeatSetupRow(entry, feat))?.options
  }
  if (feat.provenanceChoiceId) {
    const choice = ledger.choices.find(
      (entry) => entry.domain === 'feats' && entry.id === feat.provenanceChoiceId,
    )
    return (
      choice &&
      getFeatChoiceSelectedRefs(choice).find(
        (entry) => getFeatSelectionKey(entry) === getFeatSelectionKey(feat),
      )?.options
    )
  }
  if (feat.classFeatChoiceId) {
    return character.classFeatChoices
      ?.find((entry) => entry.id === feat.classFeatChoiceId)
      ?.feats.find((entry) => getFeatSelectionKey(entry) === getFeatSelectionKey(feat))?.options
  }
  return character.fixedFeatOptions?.[
    getFixedFeatOptionKey(feat.name, feat.source ?? '', feat.grantVariant)
  ]
}

export function commitFeatOptionsCommand(
  character: Character,
  ledger: ProvenanceLedger,
  feat: FeatOptionTarget,
  selections: FeatOptionSelections,
  allSpells?: Spell5e[],
): CharacterCommandResult {
  if (selections.arcaneWarriorReplacements !== undefined)
    throw new RangeError('Replace Arcane Warrior cantrips through Level Up.')
  if (
    selections.magicInitiateReplacements !== undefined ||
    selections.featSpellReplacements !== undefined
  )
    throw new RangeError('Replace feat spells through Level Up.')
  if (selections.optionalFeatureReplacements !== undefined)
    throw new RangeError('Exchange your feat’s options through Level Up.')
  if (selections.spellListOwner !== undefined && getCoreFeatSpellKind(feat) !== 'inherited-list')
    throw new RangeError('This feat does not inherit a spell list.')
  if (
    selections.optionalFeatures !== undefined ||
    selections.maneuverAbility !== undefined ||
    selections.optionalFeatureFollowUps !== undefined
  ) {
    const rule =
      getFeatOptionalFeatureStorageRule(feat) ?? getGenericFeatOptionStorageRule(feat, selections)
    if (
      !rule ||
      rule.maneuverAbility !== !!selections.maneuverAbility ||
      (rule.castingAbilities &&
        !rule.castingAbilities.some((ability) => ability === selections.spellcastingAbility)) ||
      selections.optionalFeature !== undefined ||
      selections.optionalFeatures?.length !== rule.count ||
      !selections.optionalFeatures.every(isPlainSpellReference) ||
      new Set(selections.optionalFeatures.map(getSpellNameKey)).size !== rule.count ||
      (selections.optionalFeatureFollowUps !== undefined &&
        (!rule.followUps ||
          new Set(
            selections.optionalFeatureFollowUps.map(({ parent }) => getSpellReferenceKey(parent)),
          ).size !== selections.optionalFeatureFollowUps.length ||
          selections.optionalFeatureFollowUps.some(
            ({ parent }) =>
              !selections.optionalFeatures?.some(
                (reference) => getSpellReferenceKey(reference) === getSpellReferenceKey(parent),
              ),
          )))
    )
      throw new RangeError(
        'Choose the required number of different current feat options and complete their setup.',
      )
  }
  if (selections.weapons?.length && !isClassicWeaponMaster(feat))
    throw new RangeError('Weapon proficiency choices require the classic Weapon Master feat.')
  if (
    selections.weaponMastery !== undefined &&
    (character.originSystem !== '2024' ||
      !isRevisedWeaponMaster(feat) ||
      !['str', 'dex'].includes(selections.abilityScore ?? '') ||
      !exactStartingItemUid(selections.weaponMastery))
  )
    throw new RangeError(
      'A mastered weapon requires the revised Weapon Master feat and its ability score increase.',
    )
  const expertiseSkill = normalizeKey(selections.expertiseSkill)
  if (typeof selections.expertiseSkill === 'string') {
    if (!ALL_SKILLS.includes(expertiseSkill))
      return { characterPatch: {}, provenanceUpdate: ledger }
    selections = { ...selections, expertiseSkill }
  }
  if (
    feat.classFeatChoiceId &&
    hasClassFeatSpellSetup(character, feat.classFeatChoiceId, feat.name, feat.source) &&
    selections.spells?.length
  )
    throw new RangeError('Configure this feature’s cantrips in the Class spell choices.')
  if (
    !isFeatOptionTargetActive(character, feat) ||
    !hasActiveFeatChoiceSetupTarget(ledger, feat) ||
    (feat.selectionKind && getRepeatedFeatOptionDomains(selections).length > 0)
  )
    return { characterPatch: {}, provenanceUpdate: ledger }
  const resolved =
    isArcanaCastingFeat(feat.name, feat.source) || isWarlikeFamiliar(feat.name, feat.source)
      ? [] // Derived casting profiles own these spells.
      : resolveFeatOptionSpells(character, ledger, feat, selections, allSpells)
  if (!resolved) return { characterPatch: {}, provenanceUpdate: ledger }
  const previous = getSavedFeatOptions(character, ledger, feat)
  if (previous) {
    const castingAbilities = getFeatOptionalFeatureStorageRule(feat)?.castingAbilities
    if (
      Object.keys(selections).length &&
      castingAbilities?.some((ability) => ability === previous.spellcastingAbility) &&
      selections.spellcastingAbility !== previous.spellcastingAbility
    )
      throw new RangeError('Keep the spellcasting ability chosen when this feat was learned.')
    if (
      isArcaneWarrior(feat.name, feat.source) &&
      previous.arcaneWarriorReplacements?.length &&
      Object.keys(selections).length
    )
      selections = { ...selections, arcaneWarriorReplacements: previous.arcaneWarriorReplacements }
    if (previous.magicInitiateReplacements && hasSameMagicInitiateFoundation(previous, selections))
      selections = { ...selections, magicInitiateReplacements: previous.magicInitiateReplacements }
    if (previous.featSpellReplacements && hasSameInheritedSpellFoundation(previous, selections))
      selections = { ...selections, featSpellReplacements: previous.featSpellReplacements }
    if (previous.optionalFeatureReplacements?.length && Object.keys(selections).length) {
      if (!hasSameFeatOptionReferences(previous.optionalFeatures, selections.optionalFeatures))
        throw new RangeError('Exchange the parent option through an eligible level-up gain.')
      selections = {
        ...selections,
        optionalFeatureReplacements: previous.optionalFeatureReplacements,
      }
    }
    const retracted = retractFeatOptionsCommand(character, ledger, feat, previous)
    return commitResolvedFeatOptions(
      applyResult(character, retracted),
      retracted.provenanceUpdate,
      feat,
      selections,
      resolved,
    )
  }
  return commitResolvedFeatOptions(character, ledger, feat, selections, resolved)
}

type FeatSpellSelection = { reference: string; kind: 'cantrips' | 'spellsKnown' }

/** Resolve before retraction so an established offline choice retains its saved kind. */
function resolveFeatOptionSpells(
  character: Character,
  ledger: ProvenanceLedger,
  feat: FeatOptionTarget,
  selections: FeatOptionSelections,
  allSpells: Spell5e[] = [],
): FeatSpellSelection[] | undefined {
  const lookup = buildSpellLookup(allSpells)
  const profile = character.spells.spellProfiles.find(
    (entry) => entry.id === SPECIAL_SPELL_PROFILE_ID,
  )
  const owner = getFeatOptionSourceTag(feat)
  const normalize = getFeatOptionOwnerKey(feat)?.startsWith('fixed:') === true
  const sameOwner = (tag: SourceTag) =>
    normalize
      ? tag.sourceType === owner.sourceType &&
        tag.grantType === owner.grantType &&
        normalizeOwnerIdentity(tag.sourceName) === normalizeOwnerIdentity(owner.sourceName) &&
        normalizeOwnerIdentity(tag.sourceRef) === normalizeOwnerIdentity(owner.sourceRef) &&
        normalizeOwnerIdentity(tag.grantVariant) === normalizeOwnerIdentity(owner.grantVariant)
      : tag.grantType === owner.grantType && isSameGrantSource(tag, owner)
  const resolved: FeatSpellSelection[] = []
  for (const selected of selections.spells ?? []) {
    if (!isSourceQualifiedSpellReference(selected)) return undefined
    const parsed = parseSpellReference(selected)
    if (!parsed.name || !parsed.source) return undefined
    const reference = formatSpellReference(selected)
    const key = getSpellReferenceKey(reference)
    let kind = resolveSpecialSpellKind(reference, lookup)
    if (
      !kind &&
      (ledger.spells[getSpellNameKey(reference)] ?? []).some(
        (tag) => sameOwner(tag) && getSpellReferenceKey(reference, tag.grantSource ?? '') === key,
      )
    ) {
      kind = getSpecialSpellKind(profile, reference)
    }
    if (!kind) return undefined
    resolved.push({ reference, kind })
  }
  return resolved
}

function commitResolvedFeatOptions(
  character: Character,
  ledger: ProvenanceLedger,
  feat: FeatOptionTarget,
  selections: FeatOptionSelections,
  resolvedSpells: FeatSpellSelection[],
): CharacterCommandResult {
  if (
    feat.classFeatChoiceId &&
    hasClassFeatSpellSetup(character, feat.classFeatChoiceId, feat.name, feat.source) &&
    selections.spells?.length
  )
    throw new RangeError('Configure this feature’s cantrips in the Class spell choices.')
  const sourceTag = getFeatOptionSourceTag(feat)
  let provenanceUpdate = ledger
  const existingSpecial = character.spells.spellProfiles.find(
    (profile) => profile.id === SPECIAL_SPELL_PROFILE_ID,
  )
  let special: SpellProfile = existingSpecial ?? {
    id: SPECIAL_SPELL_PROFILE_ID,
    type: 'special',
    label: 'Special',
    cantrips: [],
    spellsKnown: [],
    preparedSpells: [],
    alwaysPrepared: true,
  }
  const fixedSpells = [...(special.fixedSpells ?? [])]
  for (const { reference, kind } of resolvedSpells) {
    provenanceUpdate = addSpellGrant(provenanceUpdate, reference, sourceTag)
    special = setSpecialSpellKind(special, reference, kind)
    const key = getSpellReferenceKey(reference)
    if (!fixedSpells.some((name) => getSpellReferenceKey(name) === key)) {
      fixedSpells.push(reference)
    }
  }
  special = { ...special, fixedSpells }
  const spellProfiles = existingSpecial
    ? character.spells.spellProfiles.map((profile) =>
        profile.id === SPECIAL_SPELL_PROFILE_ID ? special : profile,
      )
    : [...character.spells.spellProfiles, special]

  let proficiencies = { ...character.proficiencies }
  const retainUntrackedProficiency = (
    domain: 'skills' | 'languages' | 'tools' | 'weapons' | 'savingThrows',
    name: string,
  ) => {
    const key = normalizeKey(name)
    if (
      proficiencies[domain].some(
        (entry) =>
          (domain === 'savingThrows' ? normalizeAbilityName(entry) : normalizeKey(entry)) === key,
      ) &&
      !provenanceUpdate.proficiencies[domain][key]?.length
    ) {
      provenanceUpdate = addGrant(
        provenanceUpdate,
        domain,
        name,
        makeSourceTag('manual', 'User Choice', 'choice'),
      )
    }
  }
  for (const skillName of selections.skills ?? []) {
    const normalized = normalizeKey(skillName)
    retainUntrackedProficiency('skills', skillName)
    provenanceUpdate = addGrant(provenanceUpdate, 'skills', skillName, sourceTag)
    proficiencies = {
      ...proficiencies,
      skills: [...new Set([...proficiencies.skills, normalized])],
    }
  }
  for (const language of selections.languages ?? []) {
    retainUntrackedProficiency('languages', language)
    provenanceUpdate = addGrant(provenanceUpdate, 'languages', language, sourceTag)
    proficiencies = {
      ...proficiencies,
      languages: [...new Set([...proficiencies.languages, language])],
    }
  }
  for (const tool of selections.tools ?? []) {
    retainUntrackedProficiency('tools', tool)
    provenanceUpdate = addGrant(provenanceUpdate, 'tools', tool, sourceTag)
    proficiencies = { ...proficiencies, tools: [...new Set([...proficiencies.tools, tool])] }
  }
  for (const reference of selections.weapons ?? []) {
    const weapon = exactStartingItemUid(reference)
    if (!weapon) throw new RangeError('Choose exact eligible weapon types.')
    retainUntrackedProficiency('weapons', weapon.name)
    provenanceUpdate = addGrant(provenanceUpdate, 'weapons', weapon.name, sourceTag)
    if (!proficiencies.weapons.some((name) => normalizeKey(name) === normalizeKey(weapon.name)))
      proficiencies = { ...proficiencies, weapons: [...proficiencies.weapons, weapon.name] }
  }

  if (selections.abilityScore && !selections.deriveAbilityFromHomebrew) {
    const ability = normalizeAbilityName(selections.abilityScore)
    if (ability) {
      if (isResilientFeat(feat)) {
        retainUntrackedProficiency('savingThrows', ability)
        provenanceUpdate = addGrant(provenanceUpdate, 'savingThrows', ability, sourceTag)
        if (!proficiencies.savingThrows.some((save) => normalizeAbilityName(save) === ability))
          proficiencies = {
            ...proficiencies,
            savingThrows: [...proficiencies.savingThrows, ability],
          }
      }
      provenanceUpdate = addAbilityBonus(provenanceUpdate, {
        ability,
        value: SELECTED_FEAT_ABILITY_BONUS,
        sourceTag,
      })
    }
  }
  if (selections.optionalFeature) {
    provenanceUpdate = addGrant(provenanceUpdate, 'features', selections.optionalFeature, sourceTag)
  }
  const expertiseSkill = selections.expertiseSkill
  if (
    expertiseSkill &&
    proficiencies.skills.some((name) => normalizeKey(name) === expertiseSkill)
  ) {
    if (
      proficiencies.expertise.some((name) => normalizeKey(name) === expertiseSkill) &&
      !provenanceUpdate.proficiencies.expertise?.[expertiseSkill]?.length
    )
      provenanceUpdate = addGrant(
        provenanceUpdate,
        'expertise',
        expertiseSkill,
        makeSourceTag('manual', 'User Choice', 'choice'),
      )
    provenanceUpdate = addGrant(provenanceUpdate, 'expertise', expertiseSkill, sourceTag)
    proficiencies = {
      ...proficiencies,
      expertise: [...new Set([...proficiencies.expertise, expertiseSkill])],
    }
  }
  provenanceUpdate = {
    ...provenanceUpdate,
    choices: provenanceUpdate.choices
      .filter(
        (choice) =>
          !(choice.domain === 'featOptions' && isSameGrantSource(choice.sourceTag, sourceTag)),
      )
      .map((choice) => {
        if (choice.domain !== 'feats' || choice.id !== feat.provenanceChoiceId) return choice
        const selectedRefs = getFeatChoiceSelectedRefs(choice).map((selected) =>
          getFeatSelectionKey(selected) === getFeatSelectionKey(feat)
            ? { ...selected, source: feat.source, options: selections }
            : selected,
        )
        return { ...choice, selectedRefs }
      }),
  }

  const stored = storeFeatOptionSelections(character, provenanceUpdate, feat, selections)
  return {
    characterPatch: {
      ...stored.characterPatch,
      spells: { ...character.spells, spellProfiles },
      proficiencies,
    },
    provenanceUpdate: stored.provenanceUpdate,
  }
}

export function editFeatOptionsCommand(
  character: Character,
  ledger: ProvenanceLedger,
  feat: FeatOptionTarget,
  _oldOptions: FeatOptionSelections,
  newSelections: FeatOptionSelections,
  allSpells?: Spell5e[],
): CharacterCommandResult {
  return commitFeatOptionsCommand(character, ledger, feat, newSelections, allSpells)
}

/** Clear one explicitly addressed setup, even when its rules metadata is unavailable. */
export function clearFeatOptionsCommand(
  character: Character,
  ledger: ProvenanceLedger,
  feat: FeatOptionTarget,
  oldOptions: FeatOptionSelections,
): CharacterCommandResult {
  return editFeatOptionsCommand(character, ledger, feat, oldOptions, {})
}

export function replaceFeatSelectionsCommand(
  character: Character,
  ledger: ProvenanceLedger,
  selectedFeats: SelectedFeat[],
): CharacterCommandResult {
  const acquisitionKey = (feat: SelectedFeat) =>
    JSON.stringify([getFeatSelectionKey(feat), getSelectedFeatOwnerKey('ordinary', feat)])
  const savedByKey = new Map(character.feats.map((feat) => [acquisitionKey(feat), feat]))
  const choices = selectedFeats.map((feat) => {
    const slotId = character.originSystem === '2024' ? getEarnedMagicInitiateId(feat) : undefined
    if (!slotId) return feat
    const sameSlot = character.feats.find((entry) => getEarnedMagicInitiateId(entry) === slotId)
    return { ...feat, id: sameSlot?.id ?? slotId }
  })
  const selectedKeys = new Set(choices.map(acquisitionKey))
  if (
    selectedKeys.size !== choices.length ||
    choices.some(
      (feat) =>
        hasEarnedMagicInitiateId(feat) &&
        (character.originSystem !== '2024' || feat.id !== getEarnedMagicInitiateId(feat)),
    )
  )
    return { characterPatch: {}, provenanceUpdate: ledger }
  if (
    character.originSystem === '2024' &&
    choices.some((feat) => isRevisedMagicInitiate(feat) && !savedByKey.has(acquisitionKey(feat)))
  ) {
    const otherCopies = getSavedRevisedMagicInitiateOwners(character).filter(
      ({ target }) => target.selectionKind !== 'ordinary',
    ).length
    if (otherCopies + choices.filter(isRevisedMagicInitiate).length > revisedMagicInitiateListCount)
      return { characterPatch: {}, provenanceUpdate: ledger }
  }
  let workingCharacter = character
  let provenanceUpdate = ledger
  for (const feat of character.feats.filter((entry) => !selectedKeys.has(acquisitionKey(entry)))) {
    const result = retractFeatOptionsCommand(
      workingCharacter,
      provenanceUpdate,
      { ...feat, selectionKind: 'ordinary' },
      feat.options,
      true,
    )
    workingCharacter = applyResult(workingCharacter, result)
    provenanceUpdate = result.provenanceUpdate
  }

  const feats = { ...provenanceUpdate.feats }
  for (const previousFeat of character.feats) {
    if (selectedKeys.has(acquisitionKey(previousFeat))) continue
    const normalizedName = normalizeKey(previousFeat.name)
    const retainedTags = (feats[normalizedName] ?? []).filter(
      (tag) =>
        !(
          tag.sourceType === 'manual' &&
          normalizeOwnerIdentity(tag.sourceName) === normalizeOwnerIdentity(previousFeat.name) &&
          tag.grantType === 'choice' &&
          tag.grantVariant === getSelectedFeatOwnerKey('ordinary', previousFeat) &&
          normalizeOwnerIdentity(tag.sourceRef) === normalizeOwnerIdentity(previousFeat.source)
        ),
    )
    if (retainedTags.length > 0) feats[normalizedName] = retainedTags
    else delete feats[normalizedName]
  }
  provenanceUpdate = { ...provenanceUpdate, feats }
  for (const feat of choices) {
    if (!savedByKey.has(acquisitionKey(feat))) {
      provenanceUpdate = applyFeatGrant(
        provenanceUpdate,
        feat.name,
        feat.source,
        true,
        'ordinary',
        feat,
      )
    }
  }

  return {
    characterPatch: {
      spells: workingCharacter.spells,
      proficiencies: workingCharacter.proficiencies,
      feats: choices.map((feat) => {
        const existing = savedByKey.get(acquisitionKey(feat))
        return {
          id:
            existing?.id ??
            (hasEarnedMagicInitiateId(feat) && feat.id
              ? feat.id
              : `ordinary:${getFeatSelectionKey(feat)}`),
          name: feat.name,
          source: feat.source ?? '',
          description: existing?.description ?? '',
          options: existing?.options,
          className: feat.className ?? existing?.className,
          classSource: feat.classSource ?? existing?.classSource,
          classLevel: feat.classLevel ?? existing?.classLevel,
          epicBoonTarget: feat.epicBoonTarget ?? existing?.epicBoonTarget,
        }
      }),
    },
    provenanceUpdate,
  }
}

export function replaceClassFeatSelectionsCommand(
  character: Character,
  ledger: ProvenanceLedger,
  owner: ClassFeatChoiceOwner & { slotLevels: number[] },
  selectedFeats: Array<{ name: string; source?: string; classSpellSetup?: boolean }>,
): CharacterCommandResult {
  const choiceId = getClassFeatChoiceId(owner)
  const existingChoice = character.classFeatChoices?.find((choice) => choice.id === choiceId)
  const selectedKeys = new Set(selectedFeats.map(getFeatSelectionKey))
  if (selectedKeys.size !== selectedFeats.length)
    return { characterPatch: {}, provenanceUpdate: ledger }
  let workingCharacter = character
  let provenanceUpdate = ledger

  for (const feat of (existingChoice?.feats ?? []).filter(
    (entry) =>
      !selectedKeys.has(getFeatSelectionKey(entry)) ||
      (entry.options != null &&
        selectedFeats.some(
          (feat) =>
            feat.classSpellSetup && getFeatSelectionKey(feat) === getFeatSelectionKey(entry),
        )),
  )) {
    const result = retractFeatOptionsCommand(
      workingCharacter,
      provenanceUpdate,
      { name: feat.name, source: feat.source, classFeatChoiceId: choiceId },
      feat.options,
      !selectedKeys.has(getFeatSelectionKey(feat)),
    )
    workingCharacter = applyResult(workingCharacter, result)
    provenanceUpdate = result.provenanceUpdate
  }

  const ownerTag: SourceTag = {
    ...makeSourceTag('class', owner.className, 'choice', owner.classSource),
    grantVariant: choiceId,
  }
  for (const previous of existingChoice?.feats ?? []) {
    const key = normalizeKey(previous.name)
    const retained = (provenanceUpdate.feats[key] ?? []).filter(
      (tag) =>
        !(
          tag.sourceType === ownerTag.sourceType &&
          tag.sourceName === ownerTag.sourceName &&
          tag.sourceRef === ownerTag.sourceRef &&
          tag.grantVariant === ownerTag.grantVariant
        ),
    )
    const feats = { ...provenanceUpdate.feats }
    if (retained.length > 0) feats[key] = retained
    else delete feats[key]
    provenanceUpdate = { ...provenanceUpdate, feats }
  }

  const assignedSlotLevels = assignProgressionSlotLevels(
    (existingChoice?.feats ?? []).map((feat) => ({
      key: getFeatSelectionKey(feat),
      slotLevel: feat.classLevel ?? 1,
    })),
    selectedFeats.map(getFeatSelectionKey),
    owner.slotLevels,
    owner.slotLevels[owner.slotLevels.length - 1] ?? 1,
  )

  const feats = selectedFeats.map((feat, index) => {
    const existing = existingChoice?.feats.find(
      (entry) => getFeatSelectionKey(entry) === getFeatSelectionKey(feat),
    )
    provenanceUpdate = addGrant(provenanceUpdate, 'feats', feat.name, ownerTag)
    return {
      id: existing?.id ?? `class:${JSON.stringify([choiceId, getFeatSelectionKey(feat)])}`,
      name: feat.name,
      source: feat.source ?? '',
      description: existing?.description ?? '',
      options: feat.classSpellSetup ? undefined : existing?.options,
      ...((feat.classSpellSetup ?? existing?.classSpellSetup) && {
        classSpellSetup: true as const,
      }),
      className: owner.className,
      classSource: owner.classSource,
      classLevel: assignedSlotLevels[index],
    }
  })

  const retainedChoices = (character.classFeatChoices ?? []).filter(
    (choice) => choice.id !== choiceId,
  )
  return {
    characterPatch: {
      spells: workingCharacter.spells,
      proficiencies: workingCharacter.proficiencies,
      classFeatChoices:
        feats.length > 0
          ? [
              ...retainedChoices,
              {
                id: choiceId,
                className: owner.className,
                classSource: owner.classSource,
                ...(owner.subclassName ? { subclassName: owner.subclassName } : {}),
                ...(owner.subclassSource ? { subclassSource: owner.subclassSource } : {}),
                progressionName: owner.progressionName,
                categories: owner.categories,
                feats,
              },
            ]
          : retainedChoices,
    },
    provenanceUpdate,
  }
}

export function replaceBonusFeatSelectionsCommand(
  character: Character,
  ledger: ProvenanceLedger,
  selectedFeats: Array<{ name: string; source?: string }>,
): CharacterCommandResult {
  const selectedKeys = new Set(selectedFeats.map(getFeatSelectionKey))
  if (selectedKeys.size !== selectedFeats.length)
    return { characterPatch: {}, provenanceUpdate: ledger }
  if (
    character.originSystem === '2024' &&
    selectedFeats.some(isRevisedMagicInitiate) &&
    !character.specialFeats?.some(isRevisedMagicInitiate) &&
    getSavedRevisedMagicInitiateOwners(character).length >= revisedMagicInitiateListCount
  )
    return { characterPatch: {}, provenanceUpdate: ledger }
  let workingCharacter = character
  let provenanceUpdate = ledger
  for (const feat of (character.specialFeats ?? []).filter(
    (entry) => !selectedKeys.has(getFeatSelectionKey(entry)),
  )) {
    const result = retractFeatOptionsCommand(
      workingCharacter,
      provenanceUpdate,
      { ...feat, selectionKind: 'bonus' },
      feat.options,
      true,
    )
    workingCharacter = applyResult(workingCharacter, result)
    provenanceUpdate = result.provenanceUpdate
  }

  const feats = { ...provenanceUpdate.feats }
  for (const previous of character.specialFeats ?? []) {
    if (selectedKeys.has(getFeatSelectionKey(previous))) continue
    const key = normalizeKey(previous.name)
    const retained = (feats[key] ?? []).filter(
      (tag) =>
        !(
          tag.sourceType === 'manual' &&
          normalizeOwnerIdentity(tag.sourceName) === normalizeOwnerIdentity(previous.name) &&
          tag.grantType === 'choice' &&
          tag.grantVariant === 'selection:bonus' &&
          normalizeOwnerIdentity(tag.sourceRef) === normalizeOwnerIdentity(previous.source)
        ),
    )
    if (retained.length) feats[key] = retained
    else delete feats[key]
  }
  provenanceUpdate = { ...provenanceUpdate, feats }
  for (const feat of selectedFeats) {
    if (
      !(character.specialFeats ?? []).some(
        (entry) => getFeatSelectionKey(entry) === getFeatSelectionKey(feat),
      )
    ) {
      provenanceUpdate = applyFeatGrant(provenanceUpdate, feat.name, feat.source, true, 'bonus')
    }
  }

  return {
    characterPatch: {
      spells: workingCharacter.spells,
      proficiencies: workingCharacter.proficiencies,
      specialFeats: selectedFeats.map((feat) => {
        const existing = character.specialFeats?.find(
          (entry) => getFeatSelectionKey(entry) === getFeatSelectionKey(feat),
        )
        return (
          existing ?? {
            id: `bonus:${getFeatSelectionKey(feat)}`,
            name: feat.name,
            source: feat.source ?? '',
            description: '',
          }
        )
      }),
    },
    provenanceUpdate,
  }
}
