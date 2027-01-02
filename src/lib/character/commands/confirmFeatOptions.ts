import { isClassicBackgroundSetupOwner } from '@/lib/5etools/classicBackgroundFeatRules'
import {
  getCoreFeatSpellKind,
  getDeclaredCoreFeatSpellRule,
  hasAlignmentFeatSpellLists,
} from '@/lib/5etools/coreFeatSpellRules'
import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import { type EntityLookupSet, resolveFeatReference } from '@/lib/5etools/entityResolvers'
import { hasExpertiseChoice } from '@/lib/5etools/featExpertiseRules'
import {
  getFeatOptionalFeatureKind,
  getFeatOptionalFeatureSetupRule,
} from '@/lib/5etools/featOptionalFeatureRules'
import { hasAuditedFeatProficiencyTarget } from '@/lib/5etools/featProficiencyRules'
import { isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { getDeclaredFeatOptionGroups } from '@/lib/5etools/homebrewChoiceRules'
import { getHomebrewFeatSpellRule } from '@/lib/5etools/homebrewFeatSpells'
import { getInheritedFeatSpellRule } from '@/lib/5etools/inheritedFeatSpellRules'
import { deriveFeatOptionSteps } from '@/lib/5etools/parsers/featOptions'
import {
  getRevisedWeaponMasterRule,
  isRevisedWeaponMaster,
} from '@/lib/5etools/revisedWeaponMasterRules'
import { getStrixhavenSpellRule, isStrixhavenInitiate } from '@/lib/5etools/strixhavenSpellRules'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import {
  hasCurrentArcanaFeatOwner,
  isArcanaFeatCastingTarget,
  resolveArcanaFeatCasting,
} from '@/lib/character/arcanaFeatCasting'
import { describeFeatSetupHistory } from '@/lib/character/characterFeatSetupHistory'
import { describeSkilledSkillChange } from '@/lib/character/characterSkilledHistory'
import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import {
  isClassicBackgroundSpellFeatGrant,
  projectCurrentClassicBackgroundFeat,
  resolveCurrentClassicBackgroundFeat,
} from '@/lib/character/classicBackgroundFeatAuthority'
import {
  isClassicBackgroundSpellTarget,
  isSelectedInheritedSpellFeat,
  isSelectedRuneShaper,
  meetsRuneShaperPrerequisite,
  validateClassicBackgroundSpellSetup,
} from '@/lib/character/classicBackgroundFeatSpells'
import { classLevelGainKey } from '@/lib/character/classLevelGainHistory'
import {
  canConfirmRitualBookCopies,
  isCoreFeatSpellSetupTarget,
  isRitualBookOnlyEdit,
  resolveCoreFeatSpellCasting,
} from '@/lib/character/coreFeatCasting'
import {
  areHomebrewFeatSelectionsValid,
  getCurrentHomebrewFeatProficiencyPicks,
  getDeclaredFeatOptionSetup,
} from '@/lib/character/declaredFeatOptions'
import { scopeInvocationFollowUpToExchange } from '@/lib/character/eldritchAdept'
import { hasCurrentFeatCastingOwner } from '@/lib/character/featCastingOwner'
import { canChangeFeatExpertise } from '@/lib/character/featExpertiseSelections'
import {
  getCurrentExchangedFeatOptionSetup,
  getFeatOptionalFeatureSetup,
} from '@/lib/character/featOptionalFeatureSetup'
import {
  getFeatOptionReplacementFor,
  hasSameFeatOptionReferences,
  hasSameInheritedSpellFoundation,
  hasSameMagicInitiateFoundation,
} from '@/lib/character/featOptionProgression'
import {
  getFeatProficiencyPickerPools,
  validateFeatProficiencySelections,
} from '@/lib/character/featProficiencyChoices'
import { resolveFeatSetupOwner } from '@/lib/character/featSetupOwners'
import { isFeatSetupComplete } from '@/lib/character/featSetupProgress'
import {
  canChooseSkilledProficiencies,
  getSkilledSkillAuthority,
  getSkilledToolChoices,
  sameSkilledToolChoices,
} from '@/lib/character/featSkillSelections'
import { getCurrentFightingInitiates } from '@/lib/character/fightingInitiate'
import {
  getHomebrewFeatAbilityChoice,
  isHomebrewFeatEnabled,
} from '@/lib/character/homebrewFeatAbility'
import { retainHomebrewSpellSetup } from '@/lib/character/homebrewSpellSelections'
import {
  getInheritedSpellAbility,
  hasCompleteInheritedFeatOptions,
} from '@/lib/character/inheritedFeatCasting'
import {
  areOptionalFeatureRitualCopiesSelectable,
  getOptionalFeatureFollowUp,
  resolveOptionalFeatureFollowUp,
} from '@/lib/character/optionalFeatureChoices'
import { validateRevisedWeaponMasterOption } from '@/lib/character/revisedWeaponMaster'
import type { ToolProficiencyPools } from '@/lib/character/toolProficiencyChoices'
import { isRevisedHumanFeatAddress } from '@/lib/provenance/revisedHumanFeatIdentity'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { AbilityScores, Character, FeatOptionSelections } from '@/types/character'
import { type FeatOptionTarget, getFeatSelectionKey } from './featCommandIdentity'
import { applyCharacterCommandResult } from './featCommandSupport'
import {
  commitFeatOptionsCommand,
  getSavedFeatOptions,
  retractFeatOptionsCommand,
} from './featCommands'
import { storeFeatOptionSelections } from './featOptionState'
import { projectProficiencyCommandResult } from './proficiencyProjection'

interface FeatOptionAuthority {
  effectiveCharacter: Character
  effectiveAbilityScores?: AbilityScores
  feats: readonly Feat5e[]
  spells?: Spell5e[]
  catalogs?: ClassChoiceFeatureCatalogs
  lookups?: EntityLookupSet
  rawLookups?: EntityLookupSet
  skilledTools?: readonly string[]
  toolPools?: ToolProficiencyPools
}

/** Confirm a single current setup before the existing atomic option and grant write. */
export function confirmFeatOptionsCommand(
  character: Character,
  requested: FeatOptionTarget,
  expected: FeatOptionSelections,
  selections: FeatOptionSelections,
  {
    effectiveCharacter,
    effectiveAbilityScores,
    feats,
    spells,
    catalogs,
    lookups,
    rawLookups,
    skilledTools,
    toolPools,
  }: FeatOptionAuthority,
) {
  const fixedBackgroundSpells = isClassicBackgroundSpellTarget(character, requested)
  if (fixedBackgroundSpells && lookups)
    character = projectCurrentClassicBackgroundFeat(character, feats, lookups)
  const skilled = isSkilledFeatTarget(requested)
  const fixed = requested.fixedGrant || requested.grantVariant !== undefined
  const runeShaper = isSelectedRuneShaper(requested)
  const inherited = isSelectedInheritedSpellFeat(requested)
  const arcana = isArcanaFeatCastingTarget(requested)
  const printingKey = getFeatSelectionKey(requested)
  const printings = feats.filter((feat) => getFeatSelectionKey(feat) === printingKey)
  const printing =
    printings.length === 1 && !printings[0].sourceIdentityConflict ? printings[0] : undefined
  const declared = hasDeclaredFeatMechanics(printing)
  if (selections.abilityScore && !printing) {
    const raw = rawLookups && resolveFeatReference(requested, rawLookups)
    if (!raw || hasDeclaredFeatMechanics(raw))
      throw new RangeError('Restore the current feat printing to save its ability choice.')
  }
  const coreSpellSetup = isCoreFeatSpellSetupTarget(character, requested, printing)
  const proficiencyFeat = hasAuditedFeatProficiencyTarget(requested)
  const weaponMastery = isRevisedWeaponMaster(requested)
  const optionalFeatureSetup = getFeatOptionalFeatureKind(requested)
  const nativeHuman = character.provenance.choices.some(
    (choice) => choice.id === requested.provenanceChoiceId && isRevisedHumanFeatAddress(choice),
  )
  const needsOwner =
    fixed ||
    declared ||
    runeShaper ||
    inherited ||
    arcana ||
    coreSpellSetup ||
    proficiencyFeat ||
    nativeHuman ||
    weaponMastery ||
    optionalFeatureSetup
  const owner = needsOwner ? resolveFeatSetupOwner(character, feats, requested) : undefined
  const authority = skilled
    ? getSkilledSkillAuthority(
        character,
        effectiveCharacter,
        requested,
        feats,
        undefined,
        skilledTools ?? getSkilledToolChoices(requested.source, lookups?.startingEquipmentItems),
      )
    : undefined
  const setupTarget = skilled ? authority?.target : needsOwner ? owner?.target : requested
  const target = fixed && setupTarget ? { ...setupTarget, name: requested.name } : setupTarget
  const current = skilled
    ? authority?.options
    : target && getSavedFeatOptions(character, character.provenance, target)
  if (!target || JSON.stringify(current ?? {}) !== JSON.stringify(expected))
    throw new RangeError(
      'This feat changed while setup was open. Reopen it to use the current choices.',
    )
  if (declared && selections.homebrewSpellSelections) {
    selections = retainHomebrewSpellSetup(current, selections)
    if ((selections.homebrewSpellSelections?.blocks.length ?? 0) > 32)
      throw new RangeError('Clear saved spell setup before retaining more changed declarations.')
  }
  if (
    declared &&
    Object.keys(selections).length &&
    (!isHomebrewFeatEnabled(
      character,
      printing.source,
      lookups?.sourceCatalog ?? catalogs?.sourceCatalog,
    ) ||
      (Object.keys(selections).some((key) => key !== 'abilityScore') &&
        (!owner || !lookups || !hasCurrentFeatCastingOwner(character, owner, lookups))) ||
      !areHomebrewFeatSelectionsValid(printing, selections) ||
      getCurrentHomebrewFeatProficiencyPicks(
        printing,
        selections,
        catalogs ?? lookups?.classChoiceFeatureCatalogs,
      ).length !==
        (selections.skills?.length ?? 0) +
          (selections.tools?.length ?? 0) +
          (selections.languages?.length ?? 0) ||
      (selections.abilityScore !== undefined &&
        !getHomebrewFeatAbilityChoice(printing, selections.abilityScore)) ||
      !validateFeatProficiencySelections(
        getFeatProficiencyPickerPools(
          printing,
          effectiveCharacter,
          target,
          current,
          lookups,
          toolPools,
        ),
        selections,
      ) ||
      (selections.optionalFeatures !== undefined &&
        (!getDeclaredFeatOptionGroups(printing).length ||
          !getDeclaredFeatOptionSetup(
            effectiveCharacter,
            printing,
            selections,
            catalogs ?? lookups?.classChoiceFeatureCatalogs,
            effectiveAbilityScores,
          )?.complete)))
  )
    throw new RangeError(
      'Choose an ability or complete the other choices allowed by the current feat.',
    )
  const classicSpellSetup =
    fixedBackgroundSpells ||
    runeShaper ||
    !!(owner?.provider && isClassicBackgroundSpellFeatGrant(character, target.name, owner.provider))
  if (
    (selections.spellcastingAbility || selections.spells?.length) &&
    !coreSpellSetup &&
    !arcana &&
    !inherited &&
    !classicSpellSetup &&
    !optionalFeatureSetup
  ) {
    // Legacy fixed owners can replace generic picks using their exact raw printing.
    // Automatic spell grants require the current filtering used for their projection.
    const rawPrinting =
      fixed && !printings.length && rawLookups
        ? resolveFeatReference(requested, rawLookups)
        : undefined
    const spellPrinting =
      printing ??
      (rawPrinting &&
      !getDeclaredCoreFeatSpellRule(rawPrinting) &&
      !hasAlignmentFeatSpellLists(rawPrinting)
        ? rawPrinting
        : undefined)
    if (!spellPrinting)
      throw new RangeError('Restore the current feat printing to save its spell choices.')
    const steps = deriveFeatOptionSteps(spellPrinting)
    const hasSpellList = steps.some(({ kind }) => kind === 'spellcastingClass')
    if (
      (selections.spellcastingAbility &&
        selections.spellcastingAbility !== current?.spellcastingAbility &&
        !steps.some(
          (step) =>
            step.kind === 'spellcastingAbility' &&
            step.from.includes(selections.spellcastingAbility ?? ''),
        )) ||
      (selections.spells?.length && !hasSpellList && !steps.some(({ kind }) => kind === 'spells'))
    )
      throw new RangeError('Choose spells and abilities authorized by the current feat printing.')
  }
  if (weaponMastery && Object.keys(selections).length) {
    const rule = owner?.data && getRevisedWeaponMasterRule(owner.data)
    if (
      !rule?.from.includes(selections.abilityScore ?? '') ||
      Object.keys(selections).some((key) => key !== 'abilityScore' && key !== 'weaponMastery') ||
      !owner?.data ||
      !lookups ||
      !hasCurrentFeatCastingOwner(character, owner, lookups) ||
      !validateRevisedWeaponMasterOption(
        owner.data,
        effectiveCharacter,
        selections.weaponMastery,
        catalogs ?? lookups.classChoiceFeatureCatalogs,
      )
    )
      throw new RangeError(
        'Choose Strength or Dexterity and a currently proficient weapon with a mastery property.',
      )
    if (current?.weaponMastery && current.abilityScore !== selections.abilityScore)
      throw new RangeError(
        'Changing the mastered weapon keeps the original ability score increase.',
      )
  }
  if (optionalFeatureSetup && Object.keys(selections).length) {
    const rule = owner?.data && getFeatOptionalFeatureSetupRule(owner.data)
    const rulesCatalogs = catalogs ?? lookups?.classChoiceFeatureCatalogs
    const repair =
      owner?.data && current?.optionalFeatureReplacements?.length
        ? getCurrentExchangedFeatOptionSetup(effectiveCharacter, owner.data, current, rulesCatalogs)
        : undefined
    const savedFollowUps = repair?.followUps ?? current?.optionalFeatureFollowUps
    if (
      !rule ||
      !owner?.data ||
      !lookups ||
      !hasCurrentFeatCastingOwner(character, owner, lookups) ||
      Object.keys(selections).some((key) => !rule.fields.includes(key)) ||
      selections.optionalFeatureFollowUps?.some((choice) => {
        const followUp = scopeInvocationFollowUpToExchange(
          effectiveCharacter,
          getOptionalFeatureFollowUp(effectiveCharacter, choice.parent, rulesCatalogs),
          repair && getFeatOptionReplacementFor(choice.parent, repair.replacements),
          rulesCatalogs,
        )
        const saved = savedFollowUps?.find(
          ({ parent }) => getSpellReferenceKey(parent) === getSpellReferenceKey(choice.parent),
        )
        return (
          !resolveOptionalFeatureFollowUp(followUp, choice)?.complete ||
          !areOptionalFeatureRitualCopiesSelectable(followUp, choice, saved)
        )
      }) ||
      !getFeatOptionalFeatureSetup(
        effectiveCharacter,
        owner.data,
        selections,
        catalogs ?? lookups.classChoiceFeatureCatalogs,
      )?.complete
    )
      throw new RangeError(rule?.error ?? 'Choose options from the current feat printing.')
    if (
      rule.kind === 'fightingStyle' &&
      getCurrentFightingInitiates(
        effectiveCharacter,
        catalogs ?? lookups.classChoiceFeatureCatalogs,
      ).some(
        ({ owner: other, setup }) =>
          other.focusKey !== owner.focusKey &&
          setup?.picks.some(({ name }) =>
            selections.optionalFeatures?.some(
              (reference) => getSpellNameKey(reference) === getSpellNameKey(name),
            ),
          ),
      )
    )
      throw new RangeError('Choose a Fighting Style this character does not already have.')
    if (
      rule.kind === 'invocation' &&
      rule.abilities.some((ability) => ability === current?.spellcastingAbility) &&
      selections.spellcastingAbility !== current?.spellcastingAbility
    )
      throw new RangeError('Keep the spellcasting ability chosen when this feat was learned.')
    if (repair && current?.optionalFeatureReplacements) {
      if (!hasSameFeatOptionReferences(repair.parents, selections.optionalFeatures))
        throw new RangeError('Exchange the parent option through an eligible level-up gain.')
      const replacements = [...current.optionalFeatureReplacements]
      const foundation = new Map(
        current.optionalFeatureFollowUps?.map((row) => [getSpellReferenceKey(row.parent), row]),
      )
      for (const followUp of selections.optionalFeatureFollowUps ?? []) {
        const key = getSpellReferenceKey(followUp.parent)
        const active = getFeatOptionReplacementFor(followUp.parent, repair.replacements)
        const index = active
          ? replacements.findIndex((row) => classLevelGainKey(row) === classLevelGainKey(active))
          : -1
        if (index < 0) foundation.set(key, followUp)
        else replacements[index] = { ...replacements[index], followUp }
      }
      const result = storeFeatOptionSelections(character, character.provenance, target, {
        ...current,
        ...(foundation.size && { optionalFeatureFollowUps: [...foundation.values()] }),
        optionalFeatureReplacements: replacements,
      })
      const featSetupChange = describeFeatSetupHistory(
        character,
        applyCharacterCommandResult(character, result),
        target,
        feats,
        {
          before: { optionalFeatures: repair.parents, optionalFeatureFollowUps: repair.followUps },
          after: selections,
        },
      )
      return { ...result, skilledChange: undefined, featSetupChange }
    }
  }
  if (
    nativeHuman &&
    Object.keys(selections).length &&
    (!owner || !lookups || !hasCurrentFeatCastingOwner(character, owner, lookups))
  )
    throw new RangeError('Restore the current Human and Origin feat rules to change this setup.')
  if (
    coreSpellSetup &&
    Object.keys(selections).length &&
    (!owner?.data ||
      !lookups ||
      !hasCurrentFeatCastingOwner(character, owner, lookups) ||
      !canConfirmCoreSpellChoices(character, target, owner.data, current, selections, lookups))
  )
    throw new RangeError(
      'Complete the current spell list, spell and ability choices for this feat.',
    )
  if (
    selections.ritualBookSpells?.length &&
    (!owner?.data ||
      !lookups ||
      !canConfirmRitualBookCopies(character, owner.data, current, selections, lookups))
  )
    throw new RangeError(
      'Choose new rituals from your book’s current spell list within the allowed level.',
    )
  if (inherited && Object.keys(selections).length) {
    const feat = owner?.data
    const rule = feat && getInheritedFeatSpellRule(feat)
    const ability =
      feat && rule && getInheritedSpellAbility(character, feat, rule, target, feats, lookups)
    if (!rule || !ability)
      throw new RangeError(
        'Complete the prerequisite feat’s matching setup with the current sources.',
      )
    const field = rule.kind === 'adept' ? 'spells' : 'abilityScore'
    if (
      Object.keys(selections).some((key) => key !== field) ||
      !hasCompleteInheritedFeatOptions(rule, selections, lookups)
    )
      throw new RangeError(
        rule.kind === 'adept'
          ? 'Choose one eligible 2nd-level spell from the current sources.'
          : 'Choose the ability score to increase.',
      )
  }
  if (
    arcana &&
    Object.keys(selections).length &&
    (!owner?.data ||
      !hasCurrentArcanaFeatOwner(character, target, feats, lookups) ||
      !resolveArcanaFeatCasting(character, owner.data, selections, lookups))
  )
    throw new RangeError('Complete the eligible spell and casting ability choices for this feat.')
  if (proficiencyFeat && Object.keys(selections).length) {
    const pools =
      owner?.data &&
      getFeatProficiencyPickerPools(
        owner.data,
        effectiveCharacter,
        target,
        current,
        lookups,
        toolPools,
      )
    if (
      !owner?.data ||
      !pools ||
      !(pools.saveRule || pools.toolRule || pools.weaponRule) ||
      !isFeatSetupComplete(owner.data, selections) ||
      !validateFeatProficiencySelections(pools, selections)
    )
      throw new RangeError('Complete the eligible proficiency choices for this feat.')
  }
  if (Object.keys(selections).length && classicSpellSetup) {
    const feat = runeShaper
      ? owner?.data
      : owner?.provider &&
        lookups &&
        resolveCurrentClassicBackgroundFeat(character, target.name, owner.provider, feats, lookups)
    if (
      runeShaper &&
      feat &&
      (character.originSystem === '2014' ||
        (target.selectionKind !== 'ordinary' && current?.spellcastingAbility === undefined)) &&
      !meetsRuneShaperPrerequisite(character, feat, lookups, catalogs)
    )
      throw new RangeError(
        'Rune Shaper requires the Spellcasting feature or the Rune Carver background.',
      )
    if (
      !validateClassicBackgroundSpellSetup(
        character,
        feat,
        selections,
        lookups?.spellsByKey,
        current,
        target.grantVariant,
      )
    ) {
      if (isStrixhavenInitiate(target.name, target.source)) {
        const rule = feat && getStrixhavenSpellRule(feat, target.grantVariant)
        const college = rule?.variantLabel ?? 'college'
        throw new RangeError(
          `Choose two ${college} cantrips, an eligible 1st-level spell, and a spellcasting ability from the current rules.`,
        )
      }
      if (
        runeShaper ||
        isClassicBackgroundSetupOwner(
          target.name,
          target.source,
          character.background,
          character.backgroundSource,
        )
      )
        throw new RangeError('Complete the required feat choices using the current sources.')
      throw new RangeError(
        'Choose two Cleric cantrips and one 1st-level Cleric spell from the current sources.',
      )
    }
  }
  if (authority && !canChooseSkilledProficiencies(authority, selections))
    throw new RangeError('Choose up to three eligible skill or tool proficiencies.')
  if (
    authority &&
    (Object.keys(selections) as Array<keyof FeatOptionSelections>).some((key) => {
      const value = selections[key]
      return (
        key !== 'skills' &&
        key !== 'tools' &&
        value &&
        (!Array.isArray(value) || value.length > 0) &&
        JSON.stringify(value) !== JSON.stringify(authority.options?.[key])
      )
    })
  )
    throw new RangeError('Only skill and tool choices can be changed in this Skilled setup.')
  if (!canChangeFeatExpertise(character, effectiveCharacter, target, selections, feats, catalogs))
    throw new RangeError(
      'Expertise needs a current proficient skill without another Expertise grant.',
    )
  if (selections.skills?.length && selections.expertiseSkill === undefined) {
    const data = resolveFeatSetupOwner(character, feats, target)?.data
    if (data && hasExpertiseChoice(data)) selections = { ...selections, expertiseSkill: null }
  }
  const previousGrants =
    declared && current && !current.deriveAbilityFromHomebrew
      ? retractFeatOptionsCommand(character, character.provenance, target, current)
      : undefined
  const stored = declared
    ? storeFeatOptionSelections(
        previousGrants ? applyCharacterCommandResult(character, previousGrants) : character,
        previousGrants?.provenanceUpdate ?? character.provenance,
        target,
        {
          ...selections,
          ...((selections.abilityScore ||
            selections.homebrewSpellSelections?.blocks.some(
              (block) => block.abilityScore !== undefined,
            )) && { deriveAbilityFromHomebrew: true as const }),
          ...((getHomebrewFeatSpellRule(printing, selections) ||
            Object.keys(selections).some((key) => key !== 'abilityScore')) && {
            deriveGrantsFromHomebrew: true as const,
          }),
        },
      )
    : commitFeatOptionsCommand(character, character.provenance, target, selections, spells)
  const result = previousGrants
    ? { ...stored, characterPatch: { ...previousGrants.characterPatch, ...stored.characterPatch } }
    : stored
  if (
    !Object.keys(result.characterPatch).length &&
    result.provenanceUpdate === character.provenance
  )
    throw new RangeError('These choices could not be applied to the current feat.')
  const skilledChange =
    authority && sameSkilledToolChoices(current, selections)
      ? describeSkilledSkillChange(
          character,
          authority.target,
          authority.label,
          current,
          selections,
        )
      : undefined
  const projected = projectProficiencyCommandResult(character, result, catalogs)
  const featSetupChange = describeFeatSetupHistory(
    character,
    applyCharacterCommandResult(character, projected),
    target,
    feats,
  )
  return { ...projected, skilledChange, featSetupChange }
}

function canConfirmCoreSpellChoices(
  character: Character,
  target: FeatOptionTarget,
  feat: Feat5e,
  current: FeatOptionSelections | undefined,
  selections: FeatOptionSelections,
  lookups: EntityLookupSet,
) {
  const magicInitiateReplacements =
    current?.magicInitiateReplacements && hasSameMagicInitiateFoundation(current, selections)
      ? current.magicInitiateReplacements
      : undefined
  const casting = resolveCoreFeatSpellCasting(
    character,
    target,
    feat,
    {
      ...selections,
      ...(hasDeclaredFeatMechanics(feat) && { deriveGrantsFromHomebrew: true as const }),
      ...(magicInitiateReplacements && { magicInitiateReplacements }),
      ...(current?.featSpellReplacements && hasSameInheritedSpellFoundation(current, selections)
        ? { featSpellReplacements: current.featSpellReplacements }
        : {}),
    },
    lookups,
  )
  return (
    !!casting &&
    (casting.complete ||
      (getCoreFeatSpellKind(feat) === 'classic-ritual' &&
        isRitualBookOnlyEdit(current, selections)))
  )
}
