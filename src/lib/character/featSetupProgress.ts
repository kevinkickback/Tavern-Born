import { parseAdditionalSpellBlocks } from '@/lib/5etools/additionalSpells'
import { isArcanaCastingFeat } from '@/lib/5etools/arcanaFeatSpellRules'
import { getCoreFeatSpellRule } from '@/lib/5etools/coreFeatSpellRules'
import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { hasExpertiseChoice } from '@/lib/5etools/featExpertiseRules'
import {
  getFeatOptionalFeatureKind,
  getFeatOptionalFeatureSetupRule,
} from '@/lib/5etools/featOptionalFeatureRules'
import {
  getFeatToolChoiceRule,
  getResilientFeatRule,
  getWeaponMasterFeatRule,
  hasAuditedFeatProficiencyTarget,
} from '@/lib/5etools/featProficiencyRules'
import { isAuditedSkilledFeat, isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { hasCurrentFeatureSpellSemantics } from '@/lib/5etools/featureSpellSemantics'
import { getDeclaredFeatOptionGroups } from '@/lib/5etools/homebrewChoiceRules'
import { getHomebrewFeatSpellDeclarations } from '@/lib/5etools/homebrewFeatSpells'
import { getInheritedFeatSpellRule } from '@/lib/5etools/inheritedFeatSpellRules'
import { deriveFeatOptionSteps } from '@/lib/5etools/parsers/featOptions'
import {
  getRevisedWeaponMasterRule,
  isRevisedWeaponMaster,
} from '@/lib/5etools/revisedWeaponMasterRules'
import { decodeSelectedFeatureSpellAddress } from '@/lib/5etools/selectedFeatureSpellIdentity'
import { exactStartingItemUid } from '@/lib/5etools/startingEquipmentIdentity'
import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import { normalizeKey } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import type { AbilityScores, Character, FeatOptionSelections } from '@/types/character'
import {
  hasCurrentArcanaFeatOwner,
  isArcanaFeatCastingTarget,
  isArcanaFixedSpellMissing,
  resolveArcanaFeatCasting,
} from './arcanaFeatCasting'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { hasClassFeatSpellSetup } from './classFeatChoices'
import {
  isClassicBackgroundSpellFeatGrant,
  resolveCurrentClassicBackgroundFeat,
} from './classicBackgroundFeatAuthority'
import {
  isClassicBackgroundSpellTarget,
  isSelectedInheritedSpellFeat,
  isSelectedRuneShaper,
  meetsRuneShaperPrerequisite,
  validateClassicBackgroundSpellSetup,
} from './classicBackgroundFeatSpells'
import {
  type FeatOptionTarget,
  getFeatOptionOwnerKey,
  getFeatOptionSourceTag,
  getFeatSelectionKey,
  isSameFeatOptionSource,
} from './commands/featCommandIdentity'
import {
  isCoreFeatSpellSetupTarget,
  isCoreFixedFeatSpellMissing,
  resolveCoreFeatSpellCasting,
} from './coreFeatCasting'
import { areHomebrewFeatSelectionsValid, getDeclaredFeatOptionSetup } from './declaredFeatOptions'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatExpertiseOwners } from './featExpertiseSelections'
import { getFeatOptionalFeatureSetup } from './featOptionalFeatureSetup'
import { getResilientSaveGrant } from './featProficiencyChoices'
import { getFeatSetupOwners } from './featSetupOwners'
import { getCurrentFightingInitiates } from './fightingInitiate'
import { getInheritedSpellAbility, hasCompleteInheritedFeatOptions } from './inheritedFeatCasting'
import { managedClassSpellId } from './managedClassSpellIdentity'
import { validateRevisedWeaponMasterOption } from './revisedWeaponMaster'

/** Supported Expertise can be configured independently; an options object is not completion. */
export function isFeatSetupComplete(
  feat: Feat5e | undefined,
  options?: FeatOptionSelections,
  expertiseApplied = true,
): boolean {
  if (!options) return false
  if (hasDeclaredFeatMechanics(feat))
    return (
      areHomebrewFeatSelectionsValid(feat, options) &&
      (!hasExpertiseChoice(feat) || expertiseApplied)
    )
  if (feat && getFeatOptionalFeatureKind(feat)) {
    const rule = getFeatOptionalFeatureSetupRule(feat)
    return (
      !!rule &&
      options.optionalFeatures?.length === rule.count &&
      (rule.kind !== 'maneuvers' ||
        rule.abilities.some((ability) => ability === options.maneuverAbility))
    )
  }
  if (feat && isRevisedWeaponMaster(feat)) {
    const rule = getRevisedWeaponMasterRule(feat)
    return (
      !!rule &&
      rule.from.includes(options.abilityScore ?? '') &&
      !!options.weaponMastery &&
      !!exactStartingItemUid(options.weaponMastery)
    )
  }
  if (feat && isArcanaCastingFeat(feat.name, feat.source)) {
    const steps = deriveFeatOptionSteps(feat)
    return (
      steps.length > 0 &&
      steps.every((step) =>
        step.kind === 'spellcastingAbility'
          ? !!options.spellcastingAbility && step.from.includes(options.spellcastingAbility)
          : step.kind === 'spells'
            ? (options.spells?.length ?? 0) === step.count
            : false,
      )
    )
  }
  if (feat && isSkilledFeatTarget(feat)) {
    const skills = (options.skills ?? []).map(normalizeKey)
    const tools = (options.tools ?? []).map(normalizeKey)
    return (
      isAuditedSkilledFeat(feat) &&
      skills.length + tools.length === 3 &&
      new Set(skills).size === skills.length &&
      new Set(tools).size === tools.length
    )
  }
  if (!feat || (!hasExpertiseChoice(feat) && !hasAuditedFeatProficiencyTarget(feat))) return true
  const audited = hasAuditedFeatProficiencyTarget(feat)
  if (
    audited &&
    !getFeatToolChoiceRule(feat) &&
    !getResilientFeatRule(feat) &&
    !getWeaponMasterFeatRule(feat)
  )
    return false
  const steps = deriveFeatOptionSteps(feat)
  if (audited) {
    const keys = new Set<string>(
      steps.map((step) =>
        step.kind === 'proficiency'
          ? step.domain
          : step.kind === 'expertise'
            ? 'expertiseSkill'
            : step.kind,
      ),
    )
    if (Object.keys(options).some((key) => !keys.has(key))) return false
  }
  const counts = { skills: 0, tools: 0, languages: 0, weapons: 0, spells: 0 }
  return steps.every((step) => {
    if (step.kind === 'proficiency') {
      counts[step.domain] += step.count
      if (audited) {
        const values = (options[step.domain] ?? []).map(normalizeKey)
        return values.length === counts[step.domain] && new Set(values).size === values.length
      }
      return (options[step.domain]?.length ?? 0) >= counts[step.domain]
    }
    if (step.kind === 'spells') {
      counts.spells += step.count
      const count = options.spells?.length ?? 0
      return audited
        ? count ===
            steps.reduce((sum, choice) => sum + (choice.kind === 'spells' ? choice.count : 0), 0)
        : count >= counts.spells
    }
    if (step.kind === 'expertise') return !!options.expertiseSkill?.trim() && expertiseApplied
    if (step.kind === 'abilityScore')
      return (
        !!options.abilityScore &&
        step.from.some(
          (ability) =>
            normalizeAbilityName(ability) === normalizeAbilityName(options.abilityScore ?? ''),
        )
      )
    if (step.kind === 'optionalFeature') return !!options.optionalFeature
    if (step.kind === 'spellcastingAbility')
      return !!options.spellcastingAbility && step.from.includes(options.spellcastingAbility)
    return !!options.spellcastingClass
  })
}

/** Exact current mechanical owner, separate from equal-looking options on another copy. */
export function getFeatSetupStatus(
  saved: Character,
  effective: Character,
  target: FeatOptionTarget,
  feats: readonly Feat5e[],
  catalogs?: ClassChoiceFeatureCatalogs,
  lookups?: EntityLookupSet,
  effectiveAbilityScores?: AbilityScores,
) {
  const owner = getFeatSetupOwners(
    isClassicBackgroundSpellTarget(saved, target) ? effective : saved,
    feats,
  ).find(
    (row) =>
      getFeatSelectionKey(row.target) === getFeatSelectionKey(target) &&
      getFeatOptionOwnerKey(row.target) === getFeatOptionOwnerKey(target),
  )
  const options = owner?.options
  if (isRevisedWeaponMaster(target)) {
    const feat = owner?.data
    const sourceAvailable = !!(
      owner &&
      feat &&
      getRevisedWeaponMasterRule(feat) &&
      lookups &&
      hasCurrentFeatCastingOwner(saved, owner, lookups)
    )
    const complete = !!(
      sourceAvailable &&
      feat &&
      isFeatSetupComplete(feat, options) &&
      validateRevisedWeaponMasterOption(
        feat,
        effective,
        options?.weaponMastery,
        catalogs ?? lookups?.classChoiceFeatureCatalogs,
      )
    )
    return { options, saved: options !== undefined, sourceAvailable, applied: complete, complete }
  }
  const optionalKind = getFeatOptionalFeatureKind(target)
  if (hasDeclaredFeatMechanics(owner?.data) && getDeclaredFeatOptionGroups(owner.data).length) {
    const sourceAvailable = !!(lookups && hasCurrentFeatCastingOwner(saved, owner, lookups))
    const setup = sourceAvailable
      ? getDeclaredFeatOptionSetup(
          effective,
          owner.data,
          options,
          catalogs ?? lookups?.classChoiceFeatureCatalogs,
          effectiveAbilityScores,
        )
      : undefined
    const complete =
      sourceAvailable && !!setup?.complete && isFeatSetupComplete(owner.data, options)
    return { options, saved: options !== undefined, sourceAvailable, applied: complete, complete }
  }
  if (optionalKind) {
    const feat = owner?.data
    const sourceAvailable = !!(
      owner &&
      feat &&
      getFeatOptionalFeatureSetupRule(feat) &&
      lookups &&
      hasCurrentFeatCastingOwner(saved, owner, lookups)
    )
    const selection =
      sourceAvailable && feat
        ? getFeatOptionalFeatureSetup(
            effective,
            feat,
            options,
            catalogs ?? lookups?.classChoiceFeatureCatalogs,
          )
        : undefined
    const fightingStyle =
      optionalKind === 'fightingStyle' && owner
        ? getCurrentFightingInitiates(
            effective,
            catalogs ?? lookups?.classChoiceFeatureCatalogs,
          ).find((row) => row.owner.focusKey === owner.focusKey)?.setup
        : undefined
    const activePicks = fightingStyle?.picks ?? selection?.picks
    return {
      options,
      saved: options !== undefined,
      sourceAvailable,
      applied: !!activePicks?.length,
      complete: !!selection?.complete && (fightingStyle?.complete ?? true),
      currentSelections: selection && {
        optionalFeatures: activePicks?.map(({ reference }) => reference) ?? [],
        ...(activePicks?.length &&
          selection.activeFollowUps && {
            optionalFeatureFollowUps: selection.activeFollowUps,
          }),
      },
    }
  }
  if (isCoreFeatSpellSetupTarget(saved, target, owner?.data)) {
    const sourceAvailable = !!(
      owner?.data &&
      lookups &&
      (getCoreFeatSpellRule(owner.data) ||
        getHomebrewFeatSpellDeclarations(owner.data).length > 0) &&
      !isCoreFixedFeatSpellMissing(owner.data, lookups, saved) &&
      hasCurrentFeatCastingOwner(saved, owner, lookups)
    )
    const casting =
      sourceAvailable && owner?.data
        ? resolveCoreFeatSpellCasting(saved, target, owner.data, options, lookups)
        : undefined
    return {
      options,
      saved: options !== undefined,
      sourceAvailable,
      applied:
        !!casting &&
        (casting.cantrips.length > 0 ||
          casting.leveled.length > 0 ||
          !!casting.scheduled?.uses.length),
      complete: !!casting?.complete,
      currentSelections:
        casting &&
        (options?.magicInitiateReplacements?.length || options?.featSpellReplacements?.length)
          ? { spells: [...casting.cantrips, ...casting.leveled] }
          : undefined,
    }
  }
  if (isArcanaFeatCastingTarget(target)) {
    const sourceAvailable =
      !!owner?.data &&
      hasCurrentArcanaFeatOwner(saved, target, feats, lookups) &&
      !isArcanaFixedSpellMissing(owner.data, lookups)
    const complete =
      sourceAvailable &&
      !!owner?.data &&
      !!resolveArcanaFeatCasting(saved, owner.data, options, lookups)
    return { options, saved: !!options, sourceAvailable, applied: complete, complete }
  }
  if (isSkilledFeatTarget(target)) {
    const sourceAvailable = !!owner?.data && isAuditedSkilledFeat(owner.data)
    const complete = sourceAvailable && isFeatSetupComplete(owner?.data, options)
    return { options, saved: !!options, sourceAvailable, applied: complete, complete }
  }
  if (
    hasAuditedFeatProficiencyTarget(target) &&
    (!owner?.data || !hasExpertiseChoice(owner.data))
  ) {
    const feat = owner?.data
    const saves = feat && getResilientFeatRule(feat)
    const sourceAvailable = !!(
      feat &&
      (saves || getFeatToolChoiceRule(feat) || getWeaponMasterFeatRule(feat))
    )
    const complete =
      sourceAvailable &&
      isFeatSetupComplete(feat, options) &&
      (!saves || !!getResilientSaveGrant(effective, target, options?.abilityScore))
    return { options, saved: !!options, sourceAvailable, applied: complete, complete }
  }
  if (isSelectedInheritedSpellFeat(target)) {
    const feat = owner?.data
    const rule = feat && getInheritedFeatSpellRule(feat)
    const inherited = !!(
      feat &&
      rule &&
      getInheritedSpellAbility(effective, feat, rule, target, feats, lookups)
    )
    const complete = !!rule && hasCompleteInheritedFeatOptions(rule, options, lookups)
    return {
      options,
      saved: !!options,
      sourceAvailable: !!rule,
      applied: complete && inherited,
      complete,
      suspended: !!rule && !inherited,
      suspensionReason:
        rule && `Complete the required ${rule.parent.name} setup with the current sources.`,
    }
  }
  const runeShaper = isSelectedRuneShaper(target)
  if (
    runeShaper ||
    (owner?.provider && isClassicBackgroundSpellFeatGrant(saved, target.name, owner.provider))
  ) {
    const feat = runeShaper
      ? owner?.data
      : owner?.provider &&
        lookups &&
        resolveCurrentClassicBackgroundFeat(saved, target.name, owner.provider, feats, lookups)
    const complete =
      !!options &&
      validateClassicBackgroundSpellSetup(
        saved,
        feat,
        options,
        lookups?.spellsByKey,
        undefined,
        target.grantVariant,
      )
    const suspended =
      runeShaper &&
      saved.originSystem === '2014' &&
      !!feat &&
      !meetsRuneShaperPrerequisite(saved, feat, lookups, catalogs)
    return {
      options,
      saved: !!options,
      sourceAvailable: !!feat,
      applied: complete && !suspended,
      complete,
      suspended,
      suspensionReason: suspended
        ? 'The character needs the Spellcasting feature or the Rune Carver background.'
        : undefined,
    }
  }
  if (
    target.classFeatChoiceId &&
    hasClassFeatSpellSetup(saved, target.classFeatChoiceId, target.name, target.source)
  ) {
    const selected = saved.classFeatChoices?.filter((row) => row.id === target.classFeatChoiceId)
    const classOwner = selected?.length === 1 ? selected[0] : undefined
    let count = 0
    try {
      const blocks = parseAdditionalSpellBlocks(
        owner?.data?.additionalSpells as AdditionalSpellBlock[] | undefined,
      )
      if (
        blocks.length === 1 &&
        blocks[0].choices.length === 1 &&
        !blocks[0].grants.length &&
        !blocks[0].expanded?.length
      )
        count = blocks[0].choices[0].count
    } catch {
      /* Unsupported current syntax has no completed setup. */
    }
    const choices = (saved.managedClassSpellChoices ?? []).filter((choice) => {
      const address = decodeSelectedFeatureSpellAddress(choice.slot[2])
      return (
        choice.slot[1] === 'feature-cantrip' &&
        !!address &&
        address[0] === target.classFeatChoiceId &&
        address[1] === 'feat' &&
        address[2] === target.name.trim().toLowerCase() &&
        address[3] === target.source?.trim().toLowerCase()
      )
    })
    const active = choices.filter((choice) =>
      Object.values(effective.provenance.spells).some((tags) =>
        tags.some((tag) => tag.grantVariant === managedClassSpellId(choice.slot)),
      ),
    )
    const sourceAvailable =
      active.length > 0 ||
      (!!classOwner &&
        !!owner?.data &&
        (classOwner.feats.some(
          (feat) =>
            feat.classSpellSetup && getFeatSelectionKey(feat) === getFeatSelectionKey(target),
        ) ||
          hasCurrentFeatureSpellSemantics('feat', owner.data, classOwner.className)))
    return {
      options,
      saved: choices.length > 0,
      sourceAvailable,
      applied: active.length > 0,
      complete: sourceAvailable && count > 0 && active.length === count,
    }
  }
  const supportsChoice = !!owner?.data && hasExpertiseChoice(owner.data)
  const requiresChoice = supportsChoice || options?.expertiseSkill !== undefined
  const sourceAvailable =
    !!owner?.data &&
    (!requiresChoice ||
      (supportsChoice &&
        (!catalogs ||
          getFeatExpertiseOwners(saved, feats, catalogs).some(
            (row) =>
              row.authorized &&
              getFeatSelectionKey(row.target) === getFeatSelectionKey(target) &&
              getFeatOptionOwnerKey(row.target) === getFeatOptionOwnerKey(target),
          ))))
  const name = normalizeKey(options?.expertiseSkill ?? '')
  const applied =
    sourceAvailable &&
    !!name &&
    effective.proficiencies.skills.some((skill) => normalizeKey(skill) === name) &&
    effective.proficiencies.expertise.some((skill) => normalizeKey(skill) === name) &&
    (effective.provenance.proficiencies.expertise?.[name] ?? []).some((tag) =>
      isSameFeatOptionSource(tag, getFeatOptionSourceTag(target)),
    )
  return {
    options,
    saved: options !== undefined,
    sourceAvailable,
    applied,
    complete: requiresChoice
      ? sourceAvailable && isFeatSetupComplete(owner?.data, options, applied)
      : !!options,
  }
}
