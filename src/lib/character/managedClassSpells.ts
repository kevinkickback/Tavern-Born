import {
  getArtificerGrantedCantrip,
  getCurrentArtificerRules,
} from '@/lib/5etools/artificerJourneyRules'
import { isRevisedAncestralGuardian } from '@/lib/5etools/barbarianRitualSpells'
import {
  currentClasses,
  hasBardMagicalSecretsRoute,
  hasCurrentClassSpellListRoute,
  type ManagedClassSpellContext,
  permitted,
  sources,
} from './classSpellAuthority'

export type { ManagedClassSpellContext } from './classSpellAuthority'

import {
  getBardLoreSpellRule,
  getCurrentBardMagicalSecrets,
  hasCurrentBardLoreSpellSource,
  isClassicMagicalSecretsSlot,
} from '@/lib/5etools/bardSpellSources'
import { isCircleOfTheLand } from '@/lib/5etools/circleOfTheLand'
import {
  getClassLevelSpellReplacement,
  getClassSpellProfilePolicy,
  getManagedClassSpellRule,
  makeClassLevelSpellReplacementSlot,
} from '@/lib/5etools/classCastingRules'
import {
  type ClassCastingCatalog,
  createClassCastingSourceAccess,
  getClassCastingGainAuthority,
  getClassCastingLevelAccess,
  getCurrentClassCastingProducer,
} from '@/lib/5etools/classCastingSource'
import { getClassicSorcererReplacementRule } from '@/lib/5etools/classicSorcererBonusSpells'
import { findClassReference } from '@/lib/5etools/classReference'
import { getDeclaredSpellReplacement } from '@/lib/5etools/classSpellReplacementSource'
import {
  getClericArcanaSpellChoices,
  getClericArcanaSpellRule,
} from '@/lib/5etools/clericArcanaSpells'
import { hasClassicLightBonusCantrip } from '@/lib/5etools/clericDomainCantripSources'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { getEntityLookupKey } from '@/lib/5etools/entityIdentity'
import {
  getIncludedDomainSpellReprints,
  isRevisedInheritedDomainOwner,
} from '@/lib/5etools/legacyClericDomainSpells'
import {
  getCurrentOathSpellReprints,
  isRevisedInheritedOathOwner,
} from '@/lib/5etools/legacyPaladinOathSpells'
import { getLegacySorcererSpec } from '@/lib/5etools/legacySorcererSubclassRules'
import { getCurrentMonkBaseRules, getEmptyBodySpell } from '@/lib/5etools/monkBaseRules'
import { getElementalDisciplineSpells } from '@/lib/5etools/monkSubclassRules'
import { getArcaneDabbler, isArcaneDabblerSlot } from '@/lib/5etools/mysticArcaneDabbler'
import { ARCANE_DABBLER } from '@/lib/5etools/mysticFeatureIdentity'
import {
  ELDRITCH_HEX_TARGET,
  getCurrentStepsOfTheFey,
  STEPS_OF_THE_FEY_SPELL,
  STEPS_OF_THE_FEY_TARGET,
} from '@/lib/5etools/nativeWarlockPatronRules'
import { isRevisedInheritedRangerSpellOwner } from '@/lib/5etools/rangerSubclassSpells'
import { isRevisedRetainedSubclassSpellOwner } from '@/lib/5etools/retainedSubclassSpells'
import { CLASSIC_INVOCATION_POOL_ID } from '@/lib/5etools/revisedInvocationPoolIdentity'
import {
  getCurrentSavantSpellbookGrant,
  getSavantSpellbookGain,
} from '@/lib/5etools/savantSpellbookRules'
import { isSelectedInvocationRitualSlot } from '@/lib/5etools/selectedFeatureSpellIdentity'
import {
  getSpellbookSpecialtyRule,
  isCurrentSpellbookSpecialty,
} from '@/lib/5etools/spellbookSpecialtyRules'
import { matchesJoinedSpellClassFilter } from '@/lib/5etools/spellFilterSources'
import { auditSpellRouteMultiplicity } from '@/lib/5etools/spellRouteSources'
import {
  getEarnedSubclassSpellGrants,
  hasCurrentSubclassSpellGrant,
} from '@/lib/5etools/subclassSpells'
import {
  getInvocationActorKey,
  hasCurrentCelestialInvocationCantrips,
  inheritsRevisedInvocations,
} from '@/lib/5etools/warlockInvocationCantripSource'
import { isVestigePatron } from '@/lib/5etools/warlockPatronConfigurations'
import {
  getWizardIllusionCantripOwner,
  hasCurrentWizardIllusionCantrip,
  knowsIndependentMinorIllusion,
} from '@/lib/5etools/wizardTraditionSpellSources'
import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import { getAbilityModifier, getASILevelsFromClass } from '@/lib/calculations/gameRules'
import { getClassPreparationLimit } from '@/lib/calculations/preparedSpellLimits'
import {
  formatSpellReference,
  getSpellNameKey,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { toClassProfileId } from '@/lib/calculations/spellProfiles.constants'
import { ensureSpellProfiles } from '@/lib/calculations/spellProfiles.profiles'
import { addSpellGrant } from '@/lib/provenance/ledger'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import { makeSourceTag } from '@/lib/provenance/sourceLabels'
import { getInvalidManagedClassSpellPaths } from '@/lib/schema/managedClassSpellValidation'
import type { Class5e, Spell5e } from '@/types/5etools'
import type { Character, CharacterClassEntry, SpellProfile } from '@/types/character'
import type { ManagedClassSpellChoice, ManagedClassSpellSlot } from '@/types/classCasting'
import { scopeClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getFeatureOwnerKey } from './classChoiceIdentity'
import { projectDailyClassSpellIntent } from './dailyClassSpells'
import {
  CONTACT_PATRON_TARGET,
  getDirectClassPreparedSpellGrants,
} from './directClassPreparedSpells'
import { getEffectiveClassChoiceFeatureRoutes } from './effectiveClassChoiceFeatures'
import {
  getClassLevelSpellReplacementGroup,
  getManagedClassSpellDomain,
  getManagedClassSpellOwnerEntry,
  isManagedClassSpellProfile,
  makeManagedClassSpellTag,
  managedClassSpellId,
  managedClassSpellUniquenessGroup,
} from './managedClassSpellIdentity'
import { stripManagedClassSpellState } from './managedClassSpellState'
import { getSavedSpellbookInscriptionPreparation } from './necromancerFamiliarIdentity'
import { createOptionalClassFeatureActivity } from './optionalClassFeatureActivity'
import {
  type ClassFixedSpellGrant,
  type ClassFixedSpellStatus,
  getOptionalClassFixedSpellGrants,
  getOptionalClassFixedSpellNamesAtGain,
} from './optionalClassFixedSpells'
import {
  getKnownClassRituals,
  getSelectedFeatureCantripPool,
  getSelectedFeatureCantripSetups,
} from './selectedFeatureSpells'
import {
  getSorcererBonusSpellReplacementPool,
  indexSorcererReplacementTargets,
  replaySorcererBonusSpellReplacements,
} from './sorcererBonusSpellReplacements'
import { getSpellbookInscriptions } from './spellbookInscriptions'
import {
  getCurrentClassicPactRitual,
  isClassicPactOfTheChainOption,
} from './warlockInvocationSource'

export interface ManagedClassSpellStatus {
  choice: ManagedClassSpellChoice
  active: boolean
  reason?: string
  prepared?: boolean
  castingNote?: string
  specialtyAlwaysPrepared?: boolean
  /** The acquisition still fills its earned slot. This printing stops contributing at this gain. */
  supersededAt?: number
}

function resolveSlot(
  character: Character,
  slot: ManagedClassSpellSlot,
  context?: ManagedClassSpellContext,
  classes: readonly Class5e[] = currentClasses(character, context),
  gainAuthority = getClassCastingGainAuthority,
  spellTargets?: ReadonlyMap<string, Spell5e | undefined>,
  replacementLevel?: number,
  knowsOrdinary?: (address: ManagedClassSpellSlot, name: string) => boolean,
) {
  const gainLevel = replacementLevel ?? slot[3]
  if (
    slot[1] === 'feature-cantrip' ||
    slot[1] === 'feature-prepared' ||
    slot[1] === 'subclass-spell-replacement' ||
    slot[1] === 'class-level-spell-replacement' ||
    slot[1] === 'class-spellbook-specialty'
  )
    return 'Use this selected feature’s spell choices.'
  const savantGain = getSavantSpellbookGain(slot)
  const lore = getBardLoreSpellRule(slot)
  const arcana = getClericArcanaSpellRule(slot)
  const entry = getManagedClassSpellOwnerEntry(slot, character.classProgression)
  const inheritedSavant =
    savantGain && !savantGain.rule.owner.every((part, index) => slot[0][index] === part)
  const baseCasting =
    (savantGain || lore || arcana) && entry
      ? getClassSpellProfilePolicy(
          { name: entry.name, source: entry.source, levels: entry.levels },
          inheritedSavant ? context?.catalogs?.classCastingSources : undefined,
        )
      : undefined
  const rule = baseCasting
    ? baseCasting.rule
    : getManagedClassSpellRule(slot, context?.catalogs?.classCastingSources)?.rule
  if (!rule) return 'The saved class spell ownership is invalid.'
  if (!entry || entry.levels < gainLevel || entry.levels < rule.declaration.level)
    return 'This spell choice is not earned by the selected class or subclass.'
  if (!context?.catalogs || !context.spellsByKey)
    return 'Restore the current class and spell sources.'
  const owner = slot[0]
  const catalog = scopeClassChoiceFeatureCatalogs(
    context.catalogs,
    owner[0] === 'subclass'
      ? getFeatureOwnerKey(owner[1], owner[2], owner[3], owner[4])
      : undefined,
  )
  const { declaration } = rule
  const castingOwner = baseCasting?.owner ?? owner
  const authority =
    arcana || inheritedSavant || (replacementLevel && slot[1] === 'class-known')
      ? getClassCastingLevelAccess(
          catalog,
          castingOwner,
          declaration.target,
          declaration.level,
          gainLevel,
        )
      : gainAuthority(
          catalog,
          castingOwner,
          declaration.target,
          declaration.level,
          slot[1],
          slot[3],
        )
  const allowed = sources(character, context?.catalogs?.sourceCatalog)
  if (
    !authority ||
    ![
      owner[2],
      ...(owner[0] === 'subclass' ? [owner[4]] : []),
      authority.declaration.feature.source,
      ...(authority.templateSources ?? []),
      ...(authority.provider ? [authority.provider.source] : []),
    ].every((source) => permitted(allowed, source))
  )
    return 'Restore the source for this casting feature and its spell slots.'
  const dependency = authority.rule.requiresDeclaration
  if (dependency) {
    const introduction = gainAuthority(
      catalog,
      owner,
      dependency.target,
      dependency.level,
      slot[1],
      dependency.level,
    )
    if (!introduction || !permitted(allowed, introduction.declaration.feature.source))
      return 'Restore the introductory casting feature for this spell choice.'
  }
  const owners = classes.filter(
    (row) => norm(row.name) === norm(entry.name) && norm(row.source) === norm(entry.source),
  )
  const classData = (arcana || inheritedSavant) && owners.length !== 1 ? undefined : owners[0]
  const savant = savantGain && classData && getCurrentSavantSpellbookGrant(slot, classData, catalog)
  if (
    savantGain &&
    (!savant ||
      (inheritedSavant &&
        (baseCasting?.mode !== 'spellbook' || !permitted(allowed, savantGain.rule.owner[4]))) ||
      authority.maxSpellLevel !== savantGain.tier)
  )
    return `Restore the current ${savantGain.rule.name} feature and its spellbook schedule.`
  const arcanaRank = arcana?.rank
  const arcanaChoice =
    arcana &&
    getClericArcanaSpellChoices(entry, classData).find(
      (candidate) => managedClassSpellId(candidate.slot) === managedClassSpellId(slot),
    )
  if (
    arcana &&
    (!classData || !arcanaRank || authority.maxSpellLevel < arcanaRank || !arcanaChoice)
  )
    return `Restore the current ${arcana.name} feature and its spell schedule.`
  if (
    lore &&
    (!classData ||
      authority.maxSpellLevel !== 3 ||
      !hasCurrentBardLoreSpellSource(classData, lore, catalog.subclassFeatureCandidates))
  )
    return `Restore the current ${lore.name} feature and spell schedule.`
  const classicSecrets = isClassicMagicalSecretsSlot(slot)
  const secretPrinting = classicSecrets
    ? 'phb'
    : owner[0] === 'class' &&
        owner[1] === 'bard' &&
        owner[2] === 'xphb' &&
        slot[1] === 'class-known' &&
        gainLevel >= 10
      ? 'xphb'
      : undefined
  const secrets =
    secretPrinting &&
    getCurrentBardMagicalSecrets(
      classes,
      catalog,
      secretPrinting,
      classicSecrets ? slot[3] : gainLevel,
    )
      ? secretPrinting
      : undefined
  if (classicSecrets && !secrets)
    return 'Restore the current Magical Secrets feature and its spell schedule.'
  let fixedAtGain = getEarnedSubclassSpellGrants(classData, entry, gainLevel, {
    selections: character.classChoiceSelections,
    character,
    catalogs: context?.catalogs,
    classicSpellReprints: context?.classicSpellReprints,
  })
  if (!fixedAtGain) return 'Restore the selected subclass and its earned spell grants.'
  const bonus =
    slot[1] === 'class-known' &&
    character.managedClassSpellChoices?.find(
      (choice) =>
        choice.slot[1] === 'subclass-spell-replacement' &&
        choice.slot[3] <= gainLevel &&
        getManagedClassSpellOwnerEntry(choice.slot, [entry]),
    )
  if (bonus) {
    const replay = replaySorcererBonusSpellReplacements(
      character,
      bonus.slot,
      spellTargets ?? indexSorcererReplacementTargets(context),
      context,
      gainLevel + 1,
      knowsOrdinary,
    )
    for (const choice of replay.current.values()) {
      const replacement = getClassicSorcererReplacementRule(choice.slot)
      if (!replacement) continue
      fixedAtGain = fixedAtGain.filter(
        (grant) => getSpellReferenceKey(grant.spellName) !== replacement.original,
      )
      fixedAtGain.push({
        spellName: formatSpellReference(choice.target.name, choice.target.source),
        isCantrip: false,
        level: choice.slot[3],
        mode: 'known',
      })
    }
  }
  const fixedCantrip =
    slot[1] === 'class-cantrip' && norm(entry.name) === 'artificer'
      ? getArtificerGrantedCantrip(getCurrentArtificerRules(character, context?.catalogs))
      : undefined
  if (fixedCantrip && fixedCantrip.feature.level <= gainLevel) {
    fixedAtGain.push({
      spellName: fixedCantrip.reference,
      isCantrip: true,
      level: fixedCantrip.feature.level,
      mode: 'known',
    })
  }
  const expandedAtGain = new Map(
    fixedAtGain.flatMap(({ spellName, expandedRank }) =>
      expandedRank === undefined ? [] : [[getSpellReferenceKey(spellName), expandedRank] as const],
    ),
  )
  const privileged =
    slot[1] === 'class-known' &&
    slot[4] === 0 &&
    authority.rule.unrestrictedGains?.includes(slot[3]) === true
  return {
    entry,
    authority,
    gainLevel,
    fixedAtGain,
    expandedAtGain,
    privileged,
    savant,
    allowed,
    // Classic Magical Secrets counts as a Bard spell for replacement. Its unrestricted list
    // applies to the acquisition only (2014 Sage Advice Compendium, Bard).
    secrets: replacementLevel && classicSecrets ? undefined : secrets,
    classData,
    lore,
    arcana: arcana && arcanaChoice ? { ...arcana, classes: arcanaChoice.classes } : undefined,
    arcanaRank,
  }
}

function hasDefaultManagedSpellRoute(
  character: Character,
  spell: Spell5e,
  slot: ManagedClassSpellSlot,
  state: Exclude<ReturnType<typeof resolveSlot>, string>,
  context: ManagedClassSpellContext | undefined,
) {
  if (state.savant) return true
  const arcana = state.arcana
  if (arcana) {
    const [checked] = auditSpellRouteMultiplicity([spell])
    return (
      checked.classSpellRouteSource?.input.targetOccurrences.length === 1 &&
      checked.classSpellRoutes?.some(
        (route) =>
          route[4] === arcana.printing &&
          matchesJoinedSpellClassFilter(route, arcana.classes) &&
          [route[2], route[4], ...(route[6] ? [route[6]] : [])].every((source) =>
            permitted(state.allowed, source),
          ),
      ) === true
    )
  }
  if (state.lore) return hasBardMagicalSecretsRoute(character, spell, state.lore.source, context)
  if (state.secrets === 'phb')
    return hasBardMagicalSecretsRoute(character, spell, state.secrets, context)
  return (
    hasCurrentClassSpellListRoute(character, state.entry, spell, context ?? {}, {
      owner: slot[0],
      requestedTarget: slot[2],
      expandedAtGain: state.expandedAtGain,
      castingFeature: state.authority.declaration.feature.name,
      authoredCasting: state.authority.effective.homebrewCasting,
      acquisitionLevel: state.gainLevel,
    }) ||
    (state.secrets === 'xphb' &&
      hasBardMagicalSecretsRoute(character, spell, state.secrets, context))
  )
}

function targetError(
  spell: Spell5e,
  slot: ManagedClassSpellSlot,
  state: Exclude<ReturnType<typeof resolveSlot>, string>,
  saved = false,
) {
  if (slot[1] === 'class-cantrip' && getSpellNameKey(spell.name) === 'minor illusion') {
    const illusion = getWizardIllusionCantripOwner(state.entry)
    if (
      illusion &&
      slot[3] >= illusion.level &&
      state.classData &&
      hasCurrentWizardIllusionCantrip(state.classData, illusion)
    )
      return 'Choose another cantrip; the Illusion tradition supplies Minor Illusion at its gain.'
  }
  if (
    (state.arcanaRank && spell.level !== state.arcanaRank) ||
    (slot[1] === 'class-cantrip'
      ? spell.level !== 0
      : slot[1] === 'class-arcanum'
        ? spell.level !== state.authority.maxSpellLevel
        : spell.level < (state.lore || state.secrets === 'phb' ? 0 : 1) ||
          spell.level > state.authority.maxSpellLevel)
  )
    return 'This spell is outside the level available for this choice.'
  const savant = state.savant
  if (savant) {
    if (!savant.levels.includes(spell.level) || spell.school !== savant.school)
      return 'Choose a Wizard spell of the required school and level for this gain.'
    const checked = auditSpellRouteMultiplicity([spell])[0]
    if (
      !checked.classSpellRouteSource ||
      checked.classSpellRouteSource.input.targetOccurrences.length !== 1 ||
      !checked.classSpellRoutes?.some(
        (route) =>
          ['phb', 'xphb'].includes(route[4]) &&
          matchesJoinedSpellClassFilter(route, savant.classes) &&
          [route[2], route[4], ...(route[6] ? [route[6]] : [])].every((source) =>
            permitted(state.allowed, source),
          ),
      )
    )
      return 'Choose a spell from the feature’s current Wizard spell list.'
  }
  if (
    !(
      saved &&
      (isVestigePatron(state.entry) ||
        getLegacySorcererSpec(state.entry) ||
        isCircleOfTheLand(
          state.entry.name,
          state.entry.source,
          state.entry.subclass ?? '',
          state.entry.subclassSource,
        ))
    ) &&
    state.fixedAtGain.some(
      (grant) =>
        grant.mode !== 'expanded' &&
        grant.mode !== 'cast-only' &&
        !(saved && grant.namedChoice) &&
        (grant.installedHomebrew
          ? getSpellReferenceKey(grant.spellName) ===
              getSpellReferenceKey(spell.name, spell.source) &&
            grant.expectedSpellLevel === spell.level
          : getSpellNameKey(grant.spellName) === getSpellNameKey(spell.name)),
    )
  )
    return 'Choose another spell; this class already grants that spell at this level.'
  if (
    slot[1] !== 'class-cantrip' &&
    state.authority.rule.schools &&
    !state.privileged &&
    !state.authority.rule.schools.includes(spell.school)
  )
    return 'This spell is outside the schools available for this choice.'
}

function isAvailableFixedSpell(spell: Spell5e, spellLevel: number | 'leveled', target: string) {
  if (
    (spellLevel === 'leveled'
      ? !Number.isInteger(spell.level) || spell.level < 1 || spell.level > 9
      : spell.level !== spellLevel) ||
    (spell.classSpellRouteSource?.input?.targetOccurrences?.length ?? 0) > 1
  )
    return false
  if (target !== CONTACT_PATRON_TARGET && target !== ELDRITCH_HEX_TARGET) return true
  const [checked] = auditSpellRouteMultiplicity([spell])
  return (
    checked.classSpellRouteDiagnostics?.length === 0 &&
    checked.classSpellRouteSource?.input.targetOccurrences.length === 1
  )
}

function isDirectPreparationAtGain(
  grants: ReturnType<typeof getDirectClassPreparedSpellGrants>,
  slot: ManagedClassSpellSlot,
  spell: Spell5e,
) {
  const [owner, domain, , gain] = slot
  return (
    domain === 'class-known' &&
    grants.some(
      (grant) =>
        !grant.sourceReason &&
        grant.owner[1] === owner[1] &&
        grant.owner[2] === owner[2] &&
        grant.level <= gain &&
        getSpellReferenceKey(grant.reference) === getSpellReferenceKey(spell.name, spell.source) &&
        isAvailableFixedSpell(spell, grant.spellLevel, grant.target),
    )
  )
}

function getClassicPactRitualProjection(
  character: Character,
  context: ManagedClassSpellContext | undefined,
  targets: ReadonlyMap<string, Spell5e | undefined>,
) {
  if (
    !character.classChoiceSelections?.some(({ choiceId, selected }) =>
      selected.some((option) => isClassicPactOfTheChainOption(choiceId, option)),
    )
  )
    return undefined

  const route = getEffectiveClassChoiceFeatureRoutes(character, context?.catalogs, {
    effectiveAbilityScores: context?.abilityScores,
    effectiveSpellProfiles: context?.independentSpellProfiles,
  }).selectedOptions.find(({ choice, option }) => isClassicPactOfTheChainOption(choice.id, option))
  const grant = route && getCurrentClassicPactRitual(character, context?.catalogs, route)
  if (!grant) return undefined

  const spell = targets.get(getSpellReferenceKey(grant.reference))
  const available =
    spell?.meta?.ritual &&
    isAvailableFixedSpell(spell, 'leveled', grant.target) &&
    permitsClassRuleSource(character, spell.source, context?.catalogs?.sourceCatalog)
  return {
    grant: {
      ...grant,
      reference: spell ? formatSpellReference(spell.name, spell.source) : grant.reference,
    },
    castingNote: `${grant.featureName}: Can be cast as a ritual.`,
    sourceReason: available
      ? undefined
      : 'Restore the exact ritual spell printing from the enabled content.',
  }
}

function isSpellbookInscriptionAtGain(
  grant: ClassFixedSpellGrant,
  slot: ManagedClassSpellSlot,
  spell: Spell5e,
) {
  return (
    slot[1] === 'class-spellbook' &&
    slot[0][1] === grant.owner[1] &&
    slot[0][2] === grant.owner[2] &&
    slot[3] >= grant.level &&
    getSpellReferenceKey(spell.name, spell.source) === getSpellReferenceKey(grant.reference)
  )
}

function isClassicPactRitualAtGain(
  ritual: ReturnType<typeof getClassicPactRitualProjection>,
  slot: ManagedClassSpellSlot,
  spell: Spell5e,
) {
  const [owner, domain, , gain] = slot
  return (
    ritual &&
    !ritual.sourceReason &&
    domain === 'class-known' &&
    ritual.grant.owner[1] === owner[1] &&
    ritual.grant.owner[2] === owner[2] &&
    ritual.grant.level <= gain &&
    getSpellNameKey(ritual.grant.reference) === getSpellNameKey(spell.name)
  )
}

type LearnedSpell = { choice: ManagedClassSpellChoice; spell: Spell5e }

function getSpellbookSpecialtyPool(
  character: Character,
  slot: ManagedClassSpellSlot,
  context: ManagedClassSpellContext | undefined,
  classes: readonly Class5e[],
  learned: readonly LearnedSpell[],
) {
  const rule = getSpellbookSpecialtyRule(slot)
  const entry = getManagedClassSpellOwnerEntry(slot, character.classProgression)
  const cls = classes.filter(
    (row) => norm(row.name) === slot[0][1] && norm(row.source) === slot[0][2],
  )
  const level = slot[3] === 20 ? 3 : slot[4] + 1
  const current =
    rule &&
    entry &&
    entry.levels >= slot[3] &&
    context?.catalogs &&
    cls.length === 1 &&
    permitted(sources(character, context?.catalogs?.sourceCatalog), rule.source) &&
    isCurrentSpellbookSpecialty(slot, cls[0], context.catalogs)
  const spells = current
    ? learned.flatMap(({ choice, spell }) =>
        choice.slot[1] === 'class-spellbook' &&
        getManagedClassSpellOwnerEntry(choice.slot, character.classProgression) === entry &&
        spell.level === level &&
        (spell.classSpellRouteSource?.input?.targetOccurrences?.length ?? 0) <= 1 &&
        (rule.source !== 'phb' ||
          hasCurrentClassSpellListRoute(character, entry, spell, context)) &&
        (rule.source !== 'xphb' ||
          slot[3] !== 18 ||
          (Array.isArray(spell.time) &&
            spell.time.some((time) => time?.unit === 'action' && time.number === 1)))
          ? [spell]
          : [],
      )
    : []
  return {
    spells,
    defaultReferences: new Set(
      spells.map((spell) => getSpellReferenceKey(spell.name, spell.source)),
    ),
    maxSpellLevel: level,
    allowedLevels: [level],
    entry,
    reason: !current ? 'Restore the current Wizard feature and its spellbook.' : undefined,
    schools: undefined,
    privileged: false,
  }
}

const specialtyCastingNote = (slot: ManagedClassSpellSlot) => {
  if (slot[3] === 20)
    return 'Signature Spells — cast at level 3 once per short or long rest without expending a spell slot. Higher-level casting expends a slot.'
  return slot[0][2] === 'phb'
    ? 'Spell Mastery — while prepared, cast at its lowest level without expending a spell slot. Higher-level casting expends a slot.'
    : 'Spell Mastery — always prepared. Cast at its lowest level without expending a spell slot. Higher-level casting expends a slot.'
}

/** Only the effective view receives this overlay. Saved spell profiles keep independent ownership. */
export function applySpellbookSpecialtyPreparation(
  character: Character,
  statuses: readonly ManagedClassSpellStatus[],
): Character {
  const automatic = statuses.filter((status) => status.active && status.specialtyAlwaysPrepared)
  if (!automatic.length) return character
  return {
    ...character,
    spells: {
      ...character.spells,
      spellProfiles: character.spells.spellProfiles.map((profile) => {
        const refs = new Map(
          (profile.alwaysPreparedSpells ?? []).map((ref) => [getSpellReferenceKey(ref), ref]),
        )
        for (const { choice } of automatic) {
          if (!isManagedClassSpellProfile(choice.slot, profile)) continue
          const ref = formatSpellReference(choice.target.name, choice.target.source)
          if (!refs.has(getSpellReferenceKey(ref))) refs.set(getSpellReferenceKey(ref), ref)
        }
        return refs.size > (profile.alwaysPreparedSpells?.length ?? 0)
          ? { ...profile, alwaysPreparedSpells: [...refs.values()] }
          : profile
      }),
    },
  }
}

function getFeaturePreparedSpellPool(
  character: Character,
  slot: ManagedClassSpellSlot,
  context?: ManagedClassSpellContext,
  reference?: string,
) {
  const entry = isArcaneDabblerSlot(slot)
    ? getManagedClassSpellOwnerEntry(slot, character.classProgression)
    : undefined
  const rule = entry && getArcaneDabbler(character, entry, currentClasses(character, context))
  const current =
    rule && rule.target === slot[2] && rule.level === slot[3] && slot[4] < rule.count
      ? rule
      : undefined
  const allowed = sources(character, context?.catalogs?.sourceCatalog)
  const candidates = current ? Object.values(context?.spellsByKey ?? {}) : []
  const targets = reference
    ? new Set([reference])
    : new Set(
        candidates
          .filter(
            (spell) => current?.ranks.includes(spell.level) && permitted(allowed, spell.source),
          )
          .map((spell) => getSpellReferenceKey(spell.name, spell.source)),
      )
  const spells = current
    ? auditSpellRouteMultiplicity(
        candidates.filter((spell) => targets.has(getSpellReferenceKey(spell.name, spell.source))),
      ).filter(
        (spell) =>
          current.ranks.includes(spell.level) &&
          permitted(allowed, spell.source) &&
          spell.classSpellRouteSource?.input.targetOccurrences.length === 1 &&
          !spell.classSpellRouteDiagnostics?.length &&
          spell.classSpellRoutes?.some(
            (route) =>
              matchesJoinedSpellClassFilter(route, current.classes) &&
              [route[2], route[4], ...(route[6] ? [route[6]] : [])].every((source) =>
                permitted(allowed, source),
              ),
          ),
      )
    : []
  return {
    spells,
    defaultReferences: new Set(
      spells.map((spell) => getSpellReferenceKey(spell.name, spell.source)),
    ),
    maxSpellLevel: current ? Math.max(...current.ranks) : 0,
    allowedLevels: current?.ranks ?? [],
    reason: current
      ? undefined
      : 'Restore the current Arcane Dabbler rules or clear the saved spell.',
    schools: undefined,
    privileged: false,
    featureName: ARCANE_DABBLER,
    entry,
    rule: current,
  }
}

/** Picker and command share all hard bounds; the explicit bypass changes only default list membership. */
/** The gain metadata used to group earned picks. Catalog candidates are resolved when opening the picker. */
export function getManagedSpellSchoolAccess(
  character: Character,
  slot: ManagedClassSpellSlot,
  context: ManagedClassSpellContext,
) {
  if (slot[1] !== 'class-known') return { schools: undefined, privileged: false }
  const state = resolveSlot(character, slot, context, currentClasses(character, context))
  return typeof state === 'string'
    ? { schools: undefined, privileged: false }
    : { schools: state.authority.rule.schools, privileged: state.privileged }
}

const knowsOrdinaryAtGain =
  (statuses: readonly ManagedClassSpellStatus[]) =>
  (address: ManagedClassSpellSlot, name: string) =>
    statuses.some(
      ({ choice, active, supersededAt }) =>
        active &&
        (supersededAt === undefined || supersededAt > address[3]) &&
        getManagedClassSpellDomain(choice.slot) === 'class-known' &&
        choice.slot[3] <= address[3] &&
        choice.slot[0][1] === address[0][1] &&
        choice.slot[0][2] === address[0][2] &&
        getSpellNameKey(choice.target.name) === name,
    )

const arcanumCastingNote =
  'Mystic Arcanum — once per long rest, without expending a spell slot. Uses are not tracked.'
type ActiveManagedSpell = {
  choice: ManagedClassSpellChoice
  spell: Spell5e
  entry: CharacterClassEntry
  authority: NonNullable<ReturnType<typeof getClassCastingLevelAccess>>
}

function classLevelReplacementState(
  character: Character,
  slot: ManagedClassSpellSlot,
  context?: ManagedClassSpellContext,
  classes?: readonly Class5e[],
  gainAuthority?: typeof getClassCastingGainAuthority,
  targets?: ReadonlyMap<string, Spell5e | undefined>,
  knowsOrdinary?: (address: ManagedClassSpellSlot, name: string) => boolean,
) {
  const replacement = getClassLevelSpellReplacement(slot)
  if (!replacement) return 'This class does not earn this replacement.'
  const state = resolveSlot(
    character,
    replacement.acquisition,
    context,
    classes,
    gainAuthority,
    targets,
    slot[3],
    knowsOrdinary,
  )
  if (typeof state === 'string') return state
  const { authority } = state
  const outgoing = (targets ?? indexSorcererReplacementTargets(context)).get(replacement.outgoing)
  if (
    !outgoing ||
    ((outgoing.level === 0) !== (replacement.domain === 'class-cantrip') &&
      !isClassicMagicalSecretsSlot(replacement.acquisition))
  )
    return 'Restore the exact outgoing spell in this replacement’s spell category.'
  const { optionalTarget } = replacement
  let entries: unknown = authority.declaration.feature.entries
  if (optionalTarget) {
    const optional = createOptionalClassFeatureActivity(character, context?.catalogs).states.find(
      ({ root, state }) =>
        state === 'active' &&
        root.target === optionalTarget &&
        JSON.stringify(root.owner) === JSON.stringify(slot[0]),
    )
    if (!optional?.current || !getASILevelsFromClass(state.classData).includes(slot[3]))
      return 'Restore the adopted optional feature and its Ability Score Improvement gain.'
    entries = optional.current.entries
  } else {
    const required = authority.rule.requiresDeclaration
    if (required && context?.catalogs) {
      entries = getCurrentClassCastingProducer(
        context.catalogs,
        slot[0],
        required.target,
        required.level,
      )?.declaration.feature.entries
    }
    if (
      replacement.domain === 'class-known' &&
      authority.effective.preparedSpellsChange?.startsWith('rest')
    )
      return 'This class changes its prepared spells during a rest.'
  }
  if (
    !getDeclaredSpellReplacement(
      entries,
      replacement.domain,
      optionalTarget ? 'asi' : 'level-up',
      slot[3],
      replacement.outgoing,
    )
  )
    return 'This casting feature does not offer this replacement at the current gain.'
  const atGain: ManagedClassSpellSlot = [...replacement.acquisition]
  atGain[3] = slot[3]
  return { state, atGain, replacement }
}

function classLevelReplacementTargetError(
  character: Character,
  spell: Spell5e,
  checked: Exclude<ReturnType<typeof classLevelReplacementState>, string>,
  context: ManagedClassSpellContext | undefined,
  directPrepared: ReturnType<typeof getDirectClassPreparedSpellGrants>,
  pactRitual: ReturnType<typeof getClassicPactRitualProjection>,
  optionalFixed: ReadonlySet<string>,
) {
  const { atGain, state, replacement } = checked
  if (getSpellNameKey(spell.name) === getSpellNameKey(replacement.outgoing))
    return 'Choose a different spell to replace it with.'
  if (
    !permitted(state.allowed, spell.source) ||
    !hasDefaultManagedSpellRoute(character, spell, atGain, state, context)
  )
    return 'Choose a spell from the current list for this class.'
  if (
    isDirectPreparationAtGain(directPrepared, atGain, spell) ||
    isClassicPactRitualAtGain(pactRitual, atGain, spell) ||
    optionalFixed.has(getSpellNameKey(spell.name))
  )
    return 'Choose another spell; this class already grants that spell at this level.'
  return targetError(spell, atGain, state)
}

function replayClassLevelSpellReplacements(
  character: Character,
  context: ManagedClassSpellContext | undefined,
  classes: readonly Class5e[],
  targets: ReadonlyMap<string, Spell5e | undefined>,
  directPrepared: ReturnType<typeof getDirectClassPreparedSpellGrants>,
  pactRitual: ReturnType<typeof getClassicPactRitualProjection>,
  active: ActiveManagedSpell[],
  statuses: ManagedClassSpellStatus[],
  gainAuthority: typeof getClassCastingGainAuthority,
) {
  const replacements = statuses.filter(
    ({ choice }) => choice.slot[1] === 'class-level-spell-replacement',
  )
  if (!replacements.length) return active
  const access = new Map(statuses.map((status) => [status.choice, status]))
  const affectedOwners = new Set(
    replacements.map(({ choice }) =>
      getManagedClassSpellOwnerEntry(choice.slot, character.classProgression),
    ),
  )
  const effective = new Map<string, ActiveManagedSpell>()
  const events = [
    ...active
      .filter(({ entry }) => affectedOwners.has(entry))
      .map((grant) => ({
        status: access.get(grant.choice)!,
        grant,
      })),
    ...replacements.map((status) => ({ status, grant: undefined })),
  ].sort((a, b) => a.status.choice.slot[3] - b.status.choice.slot[3])
  const ordinaryAtGain = knowsOrdinaryAtGain(statuses)
  for (const { status, grant } of events) {
    const { choice } = status
    if (choice.cleared) continue
    if (grant) {
      if (
        [...effective.values()].some(
          (other) =>
            other.entry === grant.entry &&
            managedClassSpellUniquenessGroup(
              getClassLevelSpellReplacement(other.choice.slot)?.acquisition ?? other.choice.slot,
            ) === managedClassSpellUniquenessGroup(choice.slot) &&
            getSpellNameKey(other.spell.name) === getSpellNameKey(grant.spell.name),
        )
      ) {
        status.active = false
        status.reason =
          'This class already knows this spell at this gain. Restore the earlier spell replacement or change this choice.'
      } else effective.set(managedClassSpellId(choice.slot), grant)
      continue
    }
    const checked = classLevelReplacementState(
      character,
      choice.slot,
      context,
      classes,
      gainAuthority,
      targets,
      ordinaryAtGain,
    )
    if (typeof checked === 'string') {
      status.reason = checked
      continue
    }
    const { replacement, state, atGain } = checked
    const acquisitionId = managedClassSpellId(replacement.acquisition)
    const before = effective.get(acquisitionId)
    const spell = targets.get(getSpellReferenceKey(choice.target.name, choice.target.source))
    if (
      !before ||
      getSpellReferenceKey(before.spell.name, before.spell.source) !== replacement.outgoing
    ) {
      status.reason = 'Restore the exact spell being replaced at this gain.'
      continue
    }
    if (!spell || choice.policy !== 'default') {
      status.reason = 'Restore the exact replacement spell printing.'
      continue
    }
    status.reason = classLevelReplacementTargetError(
      character,
      spell,
      checked,
      context,
      directPrepared,
      pactRitual,
      getOptionalClassFixedSpellNamesAtGain(character, atGain, context?.catalogs),
    )
    if (status.reason) continue
    if (
      [...effective.values()].some(
        (other) =>
          other.entry === state.entry &&
          getSpellNameKey(other.spell.name) === getSpellNameKey(spell.name),
      )
    ) {
      status.reason = 'This class already knows that spell at this gain.'
      continue
    }
    status.active = true
    if (replacement.domain === 'class-arcanum') status.castingNote = arcanumCastingNote
    access.get(before.choice)!.supersededAt = choice.slot[3]
    effective.set(acquisitionId, { choice, spell, entry: state.entry, authority: state.authority })
  }
  return [...active.filter(({ entry }) => !affectedOwners.has(entry)), ...effective.values()]
}

export function getClassLevelSpellReplacementOffers(
  character: Character,
  entry: CharacterClassEntry,
  context: ManagedClassSpellContext | undefined,
  statuses: readonly ManagedClassSpellStatus[],
): ManagedClassSpellSlot[] {
  if (!context) return []
  const optionalTargets = character.variantRules?.optionalClassFeatures
    ? createOptionalClassFeatureActivity(character, context.catalogs).states.flatMap(
        ({ state, root }) =>
          state === 'active' &&
          root.owner[0] === 'class' &&
          norm(entry.name) === root.owner[1] &&
          norm(entry.source) === root.owner[2]
            ? [root.target]
            : [],
      )
    : []
  const hasCandidates = new Map<string, boolean>()
  const offers = new Map<string, ManagedClassSpellSlot>()
  const targets = indexSorcererReplacementTargets(context)
  for (const { choice, active, supersededAt } of statuses) {
    if (choice.cleared || !getManagedClassSpellOwnerEntry(choice.slot, [entry])) continue
    if (choice.slot[3] === entry.levels && choice.slot[1] === 'class-level-spell-replacement') {
      offers.set(managedClassSpellId(choice.slot), choice.slot)
      continue
    }
    if (
      !active ||
      (supersededAt !== undefined && supersededAt < entry.levels) ||
      choice.slot[3] >= entry.levels
    )
      continue
    const acquisition = getClassLevelSpellReplacement(choice.slot)?.acquisition ?? choice.slot
    const outgoing = getSpellReferenceKey(choice.target.name, choice.target.source)
    for (const target of [null, ...optionalTargets]) {
      const offer = makeClassLevelSpellReplacementSlot(acquisition, outgoing, entry.levels, target)
      if (offers.has(managedClassSpellId(offer))) continue
      const checked = classLevelReplacementState(
        character,
        offer,
        context,
        undefined,
        undefined,
        targets,
      )
      if (typeof checked === 'string') continue
      const key = JSON.stringify([acquisition[2], acquisition[1], checked.state.privileged, target])
      if (!hasCandidates.has(key))
        hasCandidates.set(
          key,
          getManagedClassSpellPool(character, offer, context, statuses).spells.length > 0,
        )
      if (hasCandidates.get(key)) offers.set(managedClassSpellId(offer), offer)
    }
  }
  return [...offers.values()]
}

export function getManagedClassSpellPool(
  character: Character,
  slot: ManagedClassSpellSlot,
  sourceContext?: ManagedClassSpellContext,
  projectedStatuses?: readonly ManagedClassSpellStatus[],
) {
  if (slot[1] === 'subclass-spell-replacement') {
    const statuses = character.managedClassSpellChoices?.some(
      ({ slot }) => slot[1] === 'class-level-spell-replacement',
    )
      ? (projectedStatuses ?? projectManagedClassSpellState(character, sourceContext).statuses)
      : undefined
    return getSorcererBonusSpellReplacementPool(
      character,
      slot,
      sourceContext,
      statuses && knowsOrdinaryAtGain(statuses),
    )
  }
  if (slot[1] === 'class-level-spell-replacement') {
    const classes = currentClasses(character, sourceContext)
    const targets = indexSorcererReplacementTargets(sourceContext)
    const checked = classLevelReplacementState(
      character,
      slot,
      sourceContext,
      classes,
      undefined,
      targets,
    )
    if (typeof checked === 'string')
      return {
        spells: [] as Spell5e[],
        defaultReferences: new Set<string>(),
        maxSpellLevel: 0,
        allowedLevels: [] as number[],
        schools: undefined,
        privileged: false,
        reason: checked,
      }
    const { state, atGain, replacement } = checked
    const current =
      projectedStatuses ?? projectManagedClassSpellState(character, sourceContext).statuses
    const group = getClassLevelSpellReplacementGroup(slot)
    const occupied = new Set(
      current.flatMap(({ active, choice, supersededAt }) =>
        active &&
        (supersededAt === undefined || supersededAt >= slot[3]) &&
        choice.slot[3] <= slot[3] &&
        getManagedClassSpellOwnerEntry(choice.slot, [state.entry]) &&
        getClassLevelSpellReplacementGroup(choice.slot) !== group
          ? [getSpellNameKey(choice.target.name)]
          : [],
      ),
    )
    const direct = getDirectClassPreparedSpellGrants(character, classes, sourceContext?.catalogs)
    const ritual = getClassicPactRitualProjection(character, sourceContext, targets)
    const fixed = getOptionalClassFixedSpellNamesAtGain(character, atGain, sourceContext?.catalogs)
    const spells = [...targets.values()].filter(
      (spell): spell is Spell5e =>
        !!spell &&
        !occupied.has(getSpellNameKey(spell.name)) &&
        !classLevelReplacementTargetError(
          character,
          spell,
          checked,
          sourceContext,
          direct,
          ritual,
          fixed,
        ),
    )
    const maxSpellLevel = state.authority.maxSpellLevel
    return {
      spells,
      defaultReferences: new Set(
        spells.map((spell) => getSpellReferenceKey(spell.name, spell.source)),
      ),
      maxSpellLevel,
      allowedLevels:
        replacement.domain === 'class-cantrip'
          ? [0]
          : replacement.domain === 'class-arcanum'
            ? [maxSpellLevel]
            : Array.from({ length: maxSpellLevel }, (_, index) => index + 1),
      schools: state.authority.rule.schools,
      privileged: state.privileged,
      reason: undefined,
    }
  }
  if (slot[1] === 'feature-cantrip' || isSelectedInvocationRitualSlot(slot)) {
    const saved = character.managedClassSpellChoices?.find(
      (row) => managedClassSpellId(row.slot) === managedClassSpellId(slot),
    )
    return getSelectedFeatureCantripPool(
      character,
      slot,
      sourceContext,
      saved && getSpellReferenceKey(saved.target.name, saved.target.source),
    )
  }
  if (slot[1] === 'feature-prepared')
    return getFeaturePreparedSpellPool(character, slot, sourceContext)
  if (slot[1] === 'class-spellbook-specialty') {
    const targets = new Map(
      Object.values(sourceContext?.spellsByKey ?? {}).map(
        (spell) => [getSpellReferenceKey(spell.name, spell.source), spell] as const,
      ),
    )
    const statuses =
      projectedStatuses ?? projectManagedClassSpellState(character, sourceContext).statuses
    const learned = statuses.flatMap(({ choice, active }) => {
      if (!active || choice.slot[1] !== 'class-spellbook') return []
      const spell = targets.get(getSpellReferenceKey(choice.target.name, choice.target.source))
      return spell ? [{ choice, spell }] : []
    })
    return getSpellbookSpecialtyPool(
      character,
      slot,
      sourceContext,
      currentClasses(character, sourceContext),
      learned,
    )
  }
  const context = sourceContext?.catalogs
    ? { ...sourceContext, catalogs: { ...sourceContext.catalogs } }
    : sourceContext
  const classes = currentClasses(character, context)
  const state = resolveSlot(character, slot, context, classes)
  if (typeof state === 'string')
    return {
      spells: [] as Spell5e[],
      defaultReferences: new Set<string>(),
      maxSpellLevel: 0,
      allowedLevels: [] as number[],
      reason: state,
      schools: undefined,
      privileged: false,
    }
  const allowed = sources(character, context?.catalogs?.sourceCatalog)
  const targets = new Map<string, Spell5e | undefined>()
  const optionalFixed = getOptionalClassFixedSpellNamesAtGain(character, slot, context?.catalogs)
  const directPrepared =
    slot[1] === 'class-known'
      ? getDirectClassPreparedSpellGrants(character, classes, context?.catalogs)
      : []
  for (const spell of Object.values(context?.spellsByKey ?? {})) {
    const key = getSpellReferenceKey(spell.name, spell.source)
    targets.set(key, targets.has(key) ? undefined : spell)
  }
  const pactRitual =
    slot[1] === 'class-known' && slot[0][1] === 'warlock' && slot[0][2] === 'phb'
      ? getClassicPactRitualProjection(character, context, targets)
      : undefined
  const inscriptions =
    slot[1] === 'class-spellbook' ? getSpellbookInscriptions(character, context?.catalogs) : []
  const spells = [...targets.values()].flatMap((spell) =>
    spell &&
    permitted(allowed, spell.source) &&
    !inscriptions.some((grant) => isSpellbookInscriptionAtGain(grant, slot, spell)) &&
    !targetError(spell, slot, state) &&
    (!state.arcana || hasDefaultManagedSpellRoute(character, spell, slot, state, context)) &&
    !isDirectPreparationAtGain(directPrepared, slot, spell) &&
    !isClassicPactRitualAtGain(pactRitual, slot, spell) &&
    !optionalFixed.has(getSpellNameKey(spell.name))
      ? [spell]
      : [],
  )
  return {
    spells,
    defaultReferences: new Set(
      spells
        .filter(
          (spell) =>
            state.arcana || hasDefaultManagedSpellRoute(character, spell, slot, state, context),
        )
        .map((spell) => getSpellReferenceKey(spell.name, spell.source)),
    ),
    maxSpellLevel: state.arcanaRank ?? state.authority.maxSpellLevel,
    allowedLevels: state.arcanaRank
      ? [state.arcanaRank]
      : state.savant
        ? state.savant.levels
        : slot[1] === 'class-cantrip'
          ? [0]
          : slot[1] === 'class-arcanum'
            ? [state.authority.maxSpellLevel]
            : state.lore || state.secrets === 'phb'
              ? Array.from({ length: state.authority.maxSpellLevel + 1 }, (_, level) => level)
              : Array.from({ length: state.authority.maxSpellLevel }, (_, index) => index + 1),
    reason: undefined,
    schools: state.savant ? [state.savant.school] : state.authority.rule.schools,
    privileged: state.privileged,
  }
}

/** Pure shared projection. Saved tags are stripped before current authority grants any benefit. */
export function projectManagedClassSpellState(
  character: Character,
  sourceContext?: ManagedClassSpellContext,
  dailyIntentSource: Character = character,
  newManagedSpellIds?: ReadonlySet<string>,
) {
  const context = sourceContext?.catalogs
    ? { ...sourceContext, catalogs: { ...sourceContext.catalogs } }
    : sourceContext
  const invalid = getInvalidManagedClassSpellPaths(character).length > 0
  const stripped = stripManagedClassSpellState(character)
  const allowed = sources(character, context?.catalogs?.sourceCatalog)
  const classes = currentClasses(character, context)
  const directPrepared = getDirectClassPreparedSpellGrants(character, classes, context?.catalogs)
  const classMap = new Map(classes.map((row) => [toClassProfileId(row.name, row.source), row]))
  const targets = new Map<string, Spell5e | undefined>()
  for (const spell of Object.values(context?.spellsByKey ?? {})) {
    const key = getEntityLookupKey(spell.name, spell.source).toLowerCase()
    targets.set(key, targets.has(key) ? undefined : spell)
  }
  const visibleSpells = [...targets.entries()].filter(
    ([, spell]) => spell && permitted(allowed, spell.source),
  )
  const availableSpellReferences = new Set(visibleSpells.map(([key]) => key))
  const visibleSpellLevels = new Map(
    visibleSpells.flatMap(([key, spell]) =>
      spell && (spell.classSpellRouteSource?.input?.targetOccurrences.length ?? 0) <= 1
        ? [[key, spell.level] as const]
        : [],
    ),
  )
  const pactRitual = getClassicPactRitualProjection(character, context, targets)
  const inscriptions = getSpellbookInscriptions(character, context?.catalogs)
  const inheritedDomain = character.classProgression.some(isRevisedInheritedDomainOwner)
  const includedDomainReprints = inheritedDomain
    ? getIncludedDomainSpellReprints(context?.oathSpellSourceByKey)
    : undefined
  const oathReprints =
    inheritedDomain ||
    character.classProgression.some(
      (entry) =>
        isRevisedInheritedOathOwner(entry) ||
        isRevisedInheritedRangerSpellOwner(entry) ||
        isRevisedRetainedSubclassSpellOwner(entry) ||
        isRevisedAncestralGuardian(entry) ||
        (norm(entry.name) === 'monk' &&
          norm(entry.source) === 'xphb' &&
          norm(entry.subclass) === 'way of the sun soul') ||
        (norm(entry.name) === 'fighter' &&
          norm(entry.source) === 'xphb' &&
          norm(entry.subclass) === 'psi warrior' &&
          norm(entry.subclassSource) === 'tce'),
    )
      ? getCurrentOathSpellReprints(context?.oathSpellSourceByKey)
      : undefined
  const base = {
    ...stripped,
    spells: {
      ...stripped.spells,
      spellProfiles: ensureSpellProfiles(stripped, classMap, undefined, {
        availableSpellReferences,
        visibleSpellLevels,
        oathReprints,
        classicSpellReprints: context?.classicSpellReprints,
        includedDomainReprints,
        classChoiceFeatureCatalogs: context?.catalogs,
      }),
    },
  }
  const statuses: ManagedClassSpellStatus[] = []
  const accesses = new Map<ClassCastingCatalog, ReturnType<typeof createClassCastingSourceAccess>>()
  const gainAuthority: typeof getClassCastingGainAuthority = (catalog, ...args) => {
    let access = accesses.get(catalog)
    if (!access) {
      access = createClassCastingSourceAccess(catalog)
      accesses.set(catalog, access)
    }
    return access.gain(...args)
  }
  const acquired: ActiveManagedSpell[] = []
  const featurePools = new Map<string, ReturnType<typeof getSelectedFeatureCantripPool>>()
  for (const choice of character.managedClassSpellChoices ?? []) {
    const status: ManagedClassSpellStatus = { choice, active: false }
    statuses.push(status)
    const deny = (reason: string) => {
      status.reason = reason
    }
    if (
      choice.slot[1] === 'feature-cantrip' ||
      choice.slot[1] === 'feature-prepared' ||
      choice.slot[1] === 'subclass-spell-replacement' ||
      choice.slot[1] === 'class-level-spell-replacement' ||
      choice.slot[1] === 'class-spellbook-specialty'
    )
      continue
    const state = invalid
      ? 'The saved class spell ownership is invalid.'
      : resolveSlot(character, choice.slot, context, classes, gainAuthority, targets)
    if (typeof state === 'string') {
      deny(state)
      continue
    }
    const { entry, authority } = state
    const spell = targets.get(getSpellReferenceKey(choice.target.name, choice.target.source))
    if (
      !spell ||
      getSpellReferenceKey(spell.name, spell.source) !==
        getSpellReferenceKey(choice.target.name, choice.target.source) ||
      !permitted(allowed, spell.source)
    ) {
      deny('Restore the exact selected spell printing.')
      continue
    }
    const saved = !newManagedSpellIds?.has(managedClassSpellId(choice.slot))
    const constraint =
      targetError(spell, choice.slot, state, saved) ??
      (!saved &&
      (isDirectPreparationAtGain(directPrepared, choice.slot, spell) ||
        isClassicPactRitualAtGain(pactRitual, choice.slot, spell) ||
        inscriptions.some((grant) => isSpellbookInscriptionAtGain(grant, choice.slot, spell)))
        ? 'Choose another spell; this class already grants that spell at this level.'
        : undefined)
    if (constraint) {
      deny(constraint)
      continue
    }
    if (
      (state.lore || state.arcana || choice.policy !== 'ignore-class-list') &&
      !hasDefaultManagedSpellRoute(character, spell, choice.slot, state, context)
    ) {
      deny('Restore this spell list or its optional feature selection.')
      continue
    }
    status.active = true
    if (choice.slot[1] === 'class-arcanum') status.castingNote = arcanumCastingNote
    acquired.push({ choice, spell, entry, authority })
  }
  const active = invalid
    ? acquired
    : replayClassLevelSpellReplacements(
        character,
        context,
        classes,
        targets,
        directPrepared,
        pactRitual,
        acquired,
        statuses,
        gainAuthority,
      )
  // Saved fixed tags are intent, just like saved profile cells. Only the current
  // selected provider and exact visible target can contribute to the shared view.
  let provenance = {
    ...base.provenance,
    spells: Object.fromEntries(
      Object.entries(base.provenance.spells).flatMap(([name, tags]) => {
        const kept = tags.filter(
          (tag) =>
            !(
              tag.grantType === 'fixed' &&
              (tag.sourceType === 'class' || tag.sourceType === 'subclass')
            ),
        )
        return kept.length ? [[name, kept]] : []
      }),
    ),
  }
  const fixedClassSpellStatuses: ClassFixedSpellStatus[] = []
  const emptyBody = getEmptyBodySpell(getCurrentMonkBaseRules(character, context?.catalogs))
  if (emptyBody) {
    const rank = visibleSpellLevels.get(getSpellReferenceKey(emptyBody.reference)) ?? 0
    fixedClassSpellStatuses.push({
      ...emptyBody,
      owner: ['class', 'monk', 'phb'],
      prepared: false,
      active: rank > 0,
    })
  }
  const disciplineRoutes =
    character.classProgression.some(
      (row) => norm(row.name) === 'monk' && norm(row.subclass) === 'way of the four elements',
    ) && context?.catalogs
      ? getEffectiveClassChoiceFeatureRoutes(character, context.catalogs, {
          effectiveAbilityScores: context.abilityScores,
          effectiveSpellProfiles: context.independentSpellProfiles,
        }).selectedOptions
      : []
  const isRevisedWarlock = (entry: CharacterClassEntry) =>
    norm(entry.name) === 'warlock' && norm(entry.source) === 'xphb'
  const warlocks = character.classProgression.filter(isRevisedWarlock)
  const warlock = warlocks.length === 1 ? warlocks[0] : undefined
  const invocationTargets = new Map<string, Map<string, Spell5e>>()
  const addInvocationTarget = (entry: CharacterClassEntry, spell: Spell5e) => {
    const id = getInvocationActorKey(entry)
    const prior = invocationTargets.get(id) ?? new Map<string, Spell5e>()
    prior.set(getSpellReferenceKey(spell.name, spell.source), spell)
    invocationTargets.set(id, prior)
  }
  for (const { choice, spell, entry } of active) {
    if (
      getManagedClassSpellDomain(choice.slot) === 'class-cantrip' &&
      inheritsRevisedInvocations(entry, context?.catalogs?.classCastingSources) &&
      hasCurrentClassSpellListRoute(character, entry, spell, context ?? {}, { directOnly: true })
    )
      addInvocationTarget(entry, spell)
  }
  for (const entry of character.classProgression) {
    if (!entry.subclass) continue
    const land = isCircleOfTheLand(entry.name, entry.source, entry.subclass, entry.subclassSource)
    const namedPreparation = land || isVestigePatron(entry)
    const cls = classMap.get(toClassProfileId(entry.name, entry.source))
    const celestialCantrips =
      entry === warlock &&
      cls &&
      context?.catalogs &&
      hasCurrentCelestialInvocationCantrips(
        cls,
        entry,
        scopeClassChoiceFeatureCatalogs(
          context.catalogs,
          getFeatureOwnerKey(entry.name, entry.source, entry.subclass, entry.subclassSource),
        ),
      )
    const grants = getEarnedSubclassSpellGrants(cls, entry, entry.levels, {
      selections: character.classChoiceSelections,
      spells: visibleSpellLevels,
      character,
      catalogs: context?.catalogs,
      classicSpellReprints: context?.classicSpellReprints,
    })
    const disciplines = disciplineRoutes.flatMap(({ choice, selection, option }) => {
      if (
        !choice.fixedOptions?.length ||
        !findClassReference(entry, [{ name: selection.className, source: selection.classSource }])
      )
        return []
      const candidates = context?.catalogs?.optionalFeatures?.filter(
        (row) => norm(row.name) === norm(option.name) && norm(row.source) === norm(option.source),
      )
      return candidates?.length === 1
        ? (getElementalDisciplineSpells(candidates[0], option.slotLevel, choice, classes) ?? [])
        : []
    })
    for (const grant of [...(grants ?? []), ...disciplines]) {
      if (grant.mode === 'expanded') continue
      const castOnly = grant.mode === 'cast-only'
      const active = hasCurrentSubclassSpellGrant(
        grant,
        namedPreparation ? visibleSpellLevels : availableSpellReferences,
        visibleSpellLevels,
        oathReprints,
        includedDomainReprints,
        grant.requiresSpellTrigger ? targets.get(getSpellReferenceKey(grant.spellName)) : undefined,
      )
      if (
        (!active && (namedPreparation || grant.feature)) ||
        (active && grant.feature?.castingNote)
      )
        fixedClassSpellStatuses.push({
          owner: [
            'subclass',
            norm(entry.name),
            norm(entry.source),
            norm(entry.subclass),
            norm(entry.subclassSource),
          ],
          target:
            grant.feature?.target ??
            (land ? 'circle-of-the-land-terrain' : 'vestige-patron-domain'),
          featureName: grant.feature?.name ?? (land ? 'Circle of the Land' : 'Vestige Spells'),
          level: grant.level,
          reference: grant.spellName,
          prepared: grant.mode === 'prepared' || grant.mode === 'innate',
          active,
          ...(castOnly && { castOnly: grant.castOnly }),
          ...(active && grant.feature?.castingNote && { castingNote: grant.feature.castingNote }),
        })
      if (!active || castOnly) continue
      if (celestialCantrips && grant.mode === 'known' && grant.isCantrip) {
        const spellKey = getSpellReferenceKey(grant.spellName)
        const spell = targets.get(spellKey)
        if (spell?.level === 0) {
          const [checked] = auditSpellRouteMultiplicity([spell])
          if (
            checked.classSpellRouteSource?.input?.targetOccurrences?.length === 1 &&
            checked.classSpellRouteDiagnostics?.length === 0
          )
            addInvocationTarget(entry, checked)
        }
      }
      provenance = addSpellGrant(provenance, grant.spellName, {
        ...makeSourceTag('subclass', entry.subclass, 'fixed', entry.subclassSource),
        grantSource: parseSpellReference(grant.spellName).source,
        ...(grant.namedChoice && {
          grantVariant: JSON.stringify([
            entry.name,
            entry.source,
            entry.subclass,
            entry.subclassSource,
            grant.feature?.target,
            grant.level,
          ]),
        }),
      })
    }
  }
  let profiles = base.spells.spellProfiles
  const artificer = getCurrentArtificerRules(character, context?.catalogs)
  const artificerCantrip = getArtificerGrantedCantrip(artificer)
  const grants: Array<{
    grant: ClassFixedSpellGrant
    cantrip?: boolean
    spellLevel?: number
    castingNote?: string
    sourceReason?: string
    castOnly?: ClassFixedSpellStatus['castOnly']
    prepareInscribed?: boolean
  }> = [
    ...(artificer && artificerCantrip
      ? [
          {
            grant: {
              owner: ['class', norm(artificer.owner.name), norm(artificer.owner.source)],
              target: artificerCantrip.feature.target,
              featureName: artificerCantrip.feature.name,
              level: artificerCantrip.feature.level,
              reference: artificerCantrip.reference,
            } satisfies ClassFixedSpellGrant,
            cantrip: true,
          },
        ]
      : []),
    ...getOptionalClassFixedSpellGrants(character, context?.catalogs).map((grant) => ({
      grant,
    })),
    ...(pactRitual ? [pactRitual] : []),
    ...inscriptions.map(({ inscribedSpellRank, inscribedProfileId, ...grant }) => {
      const key = getSpellReferenceKey(grant.reference)
      const savedProfile = dailyIntentSource.spells.spellProfiles.find(
        ({ id }) => id === inscribedProfileId,
      )
      const prepareInscribed =
        !!savedProfile && !!getSavedSpellbookInscriptionPreparation(dailyIntentSource, savedProfile)
      return {
        grant,
        castOnly: prepareInscribed ? undefined : grant.castOnly,
        prepareInscribed,
        castingNote: grant.castingNote,
        sourceReason:
          targets.get(key)?.level === inscribedSpellRank
            ? undefined
            : 'Restore the exact spellbook printing from the enabled content.',
      }
    }),
    ...directPrepared.map(({ spellLevel, castingNote, sourceReason, ...grant }) => ({
      grant,
      spellLevel,
      castingNote,
      sourceReason,
    })),
  ]
  const preparedInscriptions: { profileId: string; reference: string; active: true }[] = []
  for (const {
    grant,
    cantrip,
    spellLevel,
    castingNote,
    sourceReason,
    castOnly,
    prepareInscribed,
  } of grants) {
    const prepared = spellLevel !== undefined
    const spellKey = getSpellReferenceKey(grant.reference)
    const spell = targets.get(spellKey)
    const reason =
      sourceReason ??
      (!spell ||
      !permitted(allowed, spell.source) ||
      (cantrip && spell.level !== 0) ||
      (prepared && !isAvailableFixedSpell(spell, spellLevel, grant.target))
        ? 'Restore the exact spell printing from the enabled content.'
        : undefined)
    fixedClassSpellStatuses.push({
      ...grant,
      prepared: prepared || !!prepareInscribed,
      castOnly,
      active: !reason,
      ...(reason ? { reason } : {}),
      ...(!reason && castingNote && { castingNote }),
    })
    if (reason) continue
    const entry = character.classProgression.find(
      (entry) => norm(entry.name) === grant.owner[1] && norm(entry.source) === grant.owner[2],
    )
    if (!entry) continue
    const profileId = toClassProfileId(entry.name, entry.source)
    if (prepareInscribed)
      preparedInscriptions.push({ profileId, reference: grant.reference, active: true })
    const add = (references: string[]) =>
      references.some(
        (reference) => getSpellReferenceKey(reference) === getSpellReferenceKey(grant.reference),
      )
        ? references
        : [...references, grant.reference]
    profiles = profiles.map((profile) =>
      profile.id === profileId
        ? {
            ...profile,
            ...(cantrip
              ? { cantrips: add(profile.cantrips) }
              : { spellsKnown: add(profile.spellsKnown) }),
            fixedSpells: add(profile.fixedSpells ?? []),
            ...(prepareInscribed && { preparedSpells: add(profile.preparedSpells) }),
            ...(prepared && { alwaysPreparedSpells: add(profile.alwaysPreparedSpells ?? []) }),
          }
        : profile,
    )
    const tag =
      grant.owner[0] === 'subclass'
        ? makeSourceTag(
            'subclass',
            entry.subclass ?? grant.owner[3],
            'fixed',
            entry.subclassSource ?? grant.owner[4],
          )
        : makeSourceTag('class', entry.name, 'fixed', entry.source)
    provenance = addSpellGrant(provenance, grant.reference, {
      ...tag,
      label: grant.featureName,
      grantSource: parseSpellReference(grant.reference).source,
      grantVariant: JSON.stringify([
        prepared ? 'class-prepared-spell' : 'optional-class-spell',
        grant.owner,
        grant.target,
        grant.level,
      ]),
    })
  }
  const addManagedGrant = (
    choice: ManagedClassSpellChoice,
    entry: CharacterClassEntry,
    field: 'cantrips' | 'spellsKnown',
    automatic: boolean,
    featureName?: string,
  ) => {
    const reference = formatSpellReference(choice.target.name, choice.target.source)
    const add = (refs: string[] = []) =>
      refs.some((row) => getSpellReferenceKey(row) === getSpellReferenceKey(reference))
        ? refs
        : [...refs, reference]
    profiles = profiles.map((profile) => {
      if (profile.id !== toClassProfileId(entry.name, entry.source)) return profile
      const spells = add(profile[field])
      if (!automatic && spells === profile[field]) return profile
      return {
        ...profile,
        [field]: spells,
        ...(automatic && { alwaysPreparedSpells: add(profile.alwaysPreparedSpells) }),
      }
    })
    provenance = addSpellGrant(
      provenance,
      reference,
      makeManagedClassSpellTag(choice, entry, featureName),
    )
  }
  const firstReplacement = statuses.find(
    ({ choice }) => choice.slot[1] === 'subclass-spell-replacement',
  )
  if (firstReplacement && !invalid) {
    const replay = replaySorcererBonusSpellReplacements(
      character,
      firstReplacement.choice.slot,
      targets,
      context,
      undefined,
      statuses.some(({ choice }) => choice.slot[1] === 'class-level-spell-replacement')
        ? knowsOrdinaryAtGain(statuses)
        : undefined,
    )
    for (const status of statuses) {
      if (!replay.statuses.has(status.choice)) continue
      status.reason = replay.statuses.get(status.choice)
      status.active = status.reason === undefined
    }
    if (replay.entry) {
      const entry = replay.entry
      const profileId = toClassProfileId(entry.name, entry.source)
      const replaced = new Set(
        [...replay.current.values()].flatMap((choice) => {
          const rule = getClassicSorcererReplacementRule(choice.slot)
          return rule ? [rule.original] : []
        }),
      )
      const keep = (reference: string) => !replaced.has(getSpellReferenceKey(reference))
      profiles = profiles.map((profile) =>
        profile.id === profileId
          ? {
              ...profile,
              spellsKnown: profile.spellsKnown.filter(keep),
              fixedSpells: profile.fixedSpells?.filter(keep),
            }
          : profile,
      )
      provenance = {
        ...provenance,
        spells: Object.fromEntries(
          Object.entries(provenance.spells).flatMap(([name, tags]) => {
            const retained = tags.filter(
              (tag) =>
                tag.sourceType !== 'subclass' ||
                tag.grantType !== 'fixed' ||
                norm(tag.sourceName) !== norm(entry.subclass) ||
                norm(tag.sourceRef) !== norm(entry.subclassSource) ||
                !replaced.has(getSpellReferenceKey(name, tag.grantSource)),
            )
            return retained.length ? [[name, retained]] : []
          }),
        ),
      }
      for (const choice of replay.current.values())
        addManagedGrant(choice, entry, 'spellsKnown', false)
    }
  }
  for (const { choice, spell, entry, authority } of active) {
    const lore = getBardLoreSpellRule(choice.slot)
    addManagedGrant(
      choice,
      entry,
      spell.level === 0 ? 'cantrips' : 'spellsKnown',
      (lore?.source === 'xphb' && spell.level > 0) || !!getClericArcanaSpellRule(choice.slot),
      choice.slot[1] === 'class-arcanum' ? authority.declaration.feature.name : undefined,
    )
  }
  for (const status of statuses.filter(
    ({ choice }) =>
      choice.slot[1] === 'feature-prepared' && !isSelectedInvocationRitualSlot(choice.slot),
  )) {
    const { choice } = status
    const reference = getSpellReferenceKey(choice.target.name, choice.target.source)
    const pool = getFeaturePreparedSpellPool(character, choice.slot, context, reference)
    const spell = pool.spells.find(
      (row) => getSpellReferenceKey(row.name, row.source) === reference,
    )
    const cost = spell && pool.rule?.costs.find((row) => row.rank === spell.level)?.cost
    if (invalid || !pool.entry || !spell || cost === undefined || choice.policy !== 'default') {
      status.reason = invalid
        ? 'The saved class spell ownership is invalid.'
        : (pool.reason ?? 'Restore the exact spell in the current Arcane Dabbler filter.')
      continue
    }
    status.active = true
    status.castingNote = `Arcane Dabbler. This spell is always prepared. Create a level ${spell.level} slot as a Bonus Action for ${cost} Psi Points, subject to your Psi Limit. The slot expires after use or a Long Rest. Spellcasting ability is unspecified.`
    addManagedGrant(choice, pool.entry, 'spellsKnown', true, ARCANE_DABBLER)
  }
  // Specialty choices borrow learned entries. They never materialize another grant or fulfill their own eligibility.
  const automaticByOwner = new Map<CharacterClassEntry, Set<string>>()
  for (const status of statuses) {
    const { choice } = status
    if (choice.slot[1] !== 'class-spellbook-specialty') continue
    const pool = getSpellbookSpecialtyPool(character, choice.slot, context, classes, active)
    const key = getSpellReferenceKey(choice.target.name, choice.target.source)
    if (invalid || !pool.entry || !pool.defaultReferences.has(key)) {
      status.reason = invalid
        ? 'The saved class spell ownership is invalid.'
        : (pool.reason ?? 'Restore the eligible learned spell in this Wizard’s spellbook.')
      continue
    }
    status.active = true
    status.castingNote = specialtyCastingNote(choice.slot)
    if (choice.slot[3] === 20 || choice.slot[0][2] === 'xphb') {
      status.specialtyAlwaysPrepared = true
      const keys = automaticByOwner.get(pool.entry) ?? new Set<string>()
      keys.add(key)
      automaticByOwner.set(pool.entry, keys)
    }
  }
  // Learned preparation requests reserve capacity in stable gain/ordinal order, even if source-dormant.
  for (const entry of character.classProgression) {
    const automatic = automaticByOwner.get(entry)
    const isAutomatic = (choice: ManagedClassSpellChoice) =>
      automatic?.has(getSpellReferenceKey(choice.target.name, choice.target.source)) === true
    const requested = (character.managedClassSpellChoices ?? [])
      .filter((choice) => choice.prepare && getManagedClassSpellOwnerEntry(choice.slot, [entry]))
      .sort(
        (a, b) =>
          a.slot[3] - b.slot[3] ||
          a.slot[4] - b.slot[4] ||
          managedClassSpellId(a.slot).localeCompare(managedClassSpellId(b.slot)),
      )
    if (!requested.length) continue
    const first = active.find(
      (row) => row.entry === entry && row.choice.slot[1] === 'class-spellbook',
    )
    const ability =
      first && normalizeAbilityName(first.authority.effective.spellcastingAbility ?? '')
    const score = ability && context?.abilityScores?.[ability]
    const capacity =
      first && typeof score === 'number'
        ? getClassPreparationLimit(
            first.authority.rule.preparation,
            entry.levels,
            getAbilityModifier(score),
          )
        : null
    const profile = profiles.find((row) => row.id === toClassProfileId(entry.name, entry.source))
    const independent =
      profile?.preparedSpells.filter(
        (reference) =>
          !profile.alwaysPreparedSpells?.some(
            (fixed) => getSpellReferenceKey(fixed) === getSpellReferenceKey(reference),
          ),
      ).length ?? 0
    const eligible = new Set(
      requested
        .filter((choice) => !isAutomatic(choice))
        .slice(0, Math.max(0, (capacity ?? 0) - independent))
        .map((choice) => managedClassSpellId(choice.slot)),
    )
    for (const status of statuses.filter(
      (row) => row.choice.prepare && getManagedClassSpellOwnerEntry(row.choice.slot, [entry]),
    )) {
      const automaticPreparation = isAutomatic(status.choice)
      status.prepared =
        status.active &&
        (automaticPreparation || eligible.has(managedClassSpellId(status.choice.slot)))
      if (!status.prepared || automaticPreparation) continue
      const reference = formatSpellReference(status.choice.target.name, status.choice.target.source)
      profiles = profiles.map((row) =>
        row.id === profile?.id &&
        !row.preparedSpells.some(
          (target) => getSpellReferenceKey(target) === getSpellReferenceKey(reference),
        )
          ? { ...row, preparedSpells: [...row.preparedSpells, reference] }
          : row,
      )
    }
  }
  for (const inscription of inscriptions) {
    if (!inscription.castOnly) continue
    const status = fixedClassSpellStatuses.find(
      (row) => row.active && row.target === inscription.target,
    )
    const profile = profiles.find(({ id }) => id === inscription.inscribedProfileId)
    if (
      status?.castOnly &&
      profile?.preparedSpells.some(
        (reference) =>
          getSpellReferenceKey(reference) === getSpellReferenceKey(inscription.reference),
      )
    ) {
      status.prepared = true
      delete status.castOnly
    }
  }
  const daily = projectDailyClassSpellIntent(
    dailyIntentSource,
    {
      ...base,
      provenance,
      spells: { ...base.spells, spellProfiles: profiles },
    },
    context,
  )
  // Qualify feature grants only after rebuilding every independent spell provider.
  const independentSpellProfiles = daily.character.spells.spellProfiles
  profiles = independentSpellProfiles
  provenance = daily.character.provenance
  for (const entry of character.classProgression) {
    const rule = getWizardIllusionCantripOwner(entry)
    const id = toClassProfileId(entry.name, entry.source)
    const cls = classMap.get(id)
    if (
      !rule ||
      !cls ||
      entry.levels < rule.level ||
      !hasCurrentWizardIllusionCantrip(cls, rule) ||
      knowsIndependentMinorIllusion(character, rule, independentSpellProfiles)
    )
      continue

    const reference = formatSpellReference('Minor Illusion', cls.source)
    if (visibleSpellLevels.get(getSpellReferenceKey(reference)) !== 0) continue
    profiles = profiles.map((profile) => {
      if (profile.id !== id) return profile
      const cantrips = profile.cantrips.some(
        (spell) => getSpellReferenceKey(spell) === getSpellReferenceKey(reference),
      )
        ? profile.cantrips
        : [...profile.cantrips, reference]
      return { ...profile, cantrips, fixedSpells: [...(profile.fixedSpells ?? []), reference] }
    })
    provenance = addSpellGrant(provenance, reference, {
      ...makeSourceTag('subclass', entry.subclass ?? rule.subclass, 'fixed', entry.subclassSource),
      grantSource: cls.source,
    })
  }
  const selectedFeatureStatuses = statuses.filter(
    ({ choice }) =>
      choice.slot[1] === 'feature-cantrip' || isSelectedInvocationRitualSlot(choice.slot),
  )
  const selectedFeatureSetups =
    selectedFeatureStatuses.length ||
    character.classChoiceSelections?.some(({ choiceId }) => choiceId === CLASSIC_INVOCATION_POOL_ID)
      ? getSelectedFeatureCantripSetups(character, context?.catalogs, {
          effectiveAbilityScores: context?.abilityScores,
          effectiveSpellProfiles: independentSpellProfiles,
        })
      : []
  const books = new Set(
    selectedFeatureSetups
      .filter((setup) => setup.book === 'prepared')
      .map((setup) => JSON.stringify([setup.owner, setup.producer, setup.level])),
  )
  const isBook = ({ choice }: ManagedClassSpellStatus) =>
    books.has(JSON.stringify([choice.slot[0], choice.slot[2], choice.slot[3]]))
  selectedFeatureStatuses.sort((left, right) => Number(isBook(left)) - Number(isBook(right)))
  let bookPreparationProfiles: readonly SpellProfile[] | undefined
  for (const status of selectedFeatureStatuses) {
    const { choice } = status
    if (isBook(status)) bookPreparationProfiles ??= profiles
    const deny = (reason: string) => {
      status.reason = reason
    }
    const requireUnprepared = newManagedSpellIds?.has(managedClassSpellId(choice.slot)) === true
    const key = JSON.stringify([...choice.slot.slice(0, 4), requireUnprepared])
    let pool = featurePools.get(key)
    if (!pool) {
      pool = getSelectedFeatureCantripPool(
        character,
        [choice.slot[0], choice.slot[1], choice.slot[2], choice.slot[3], 0],
        { ...context, independentSpellProfiles, bookPreparationProfiles },
        undefined,
        requireUnprepared,
      )
      featurePools.set(key, pool)
    }
    const entry = getManagedClassSpellOwnerEntry(choice.slot, character.classProgression)
    if (invalid || !entry || pool.reason || choice.policy !== 'default') {
      deny(
        invalid
          ? 'The saved class spell ownership is invalid.'
          : (pool.reason ?? 'Restore the class owner.'),
      )
      continue
    }
    if (pool.count !== undefined && choice.slot[4] >= pool.count) {
      deny('This choice exceeds the feature’s current count.')
      continue
    }
    const spell = pool.spells.find(
      (row) =>
        getSpellReferenceKey(row.name, row.source) ===
        getSpellReferenceKey(choice.target.name, choice.target.source),
    )
    if (!spell) {
      deny(
        pool.book === 'ritual-only'
          ? 'Choose an eligible ritual from a current class list.'
          : pool.book
            ? 'Choose an eligible spell from a current class list that you do not already have prepared.'
            : 'Restore the exact selected cantrip printing and its current feature spell list.',
      )
      continue
    }
    status.active = true
    const ritual = isSelectedInvocationRitualSlot(choice.slot)
    if (pool.book === 'ritual-only') {
      fixedClassSpellStatuses.push({
        owner: choice.slot[0],
        target: managedClassSpellId(choice.slot),
        featureName: pool.featureName ?? 'Ritual spell choice',
        level: choice.slot[3],
        reference: formatSpellReference(spell.name, spell.source),
        active: true,
        prepared: false,
        castOnly: { castingTime: 'Ritual only' },
        castingNote: pool.castingNote ?? 'Cast only as a ritual.',
      })
      continue
    }
    if (pool.book === 'prepared') {
      status.prepared = true
      status.castingNote = `${pool.featureName}: Prepared while you carry the book.`
      if (!ritual) addInvocationTarget(entry, spell)
    }
    if (ritual) {
      addManagedGrant(choice, entry, 'spellsKnown', true, pool.featureName)
      continue
    }
    if (pool.castingNote) status.castingNote = pool.castingNote
    if (pool.featureName === 'Giant Power')
      status.castingNote = 'Giant Power: Wisdom is your spellcasting ability for this cantrip.'
    if (pool.featureName === 'Arcane Archer Lore' && choice.slot[0][4] === 'au')
      status.castingNote =
        'Arcane Archer Lore: Intelligence is your spellcasting ability for this cantrip.'
    const reference = formatSpellReference(choice.target.name, choice.target.source)
    profiles = profiles.map((profile) =>
      profile.id === toClassProfileId(entry.name, entry.source) &&
      !profile.cantrips.some(
        (target) => getSpellReferenceKey(target) === getSpellReferenceKey(reference),
      )
        ? { ...profile, cantrips: [...profile.cantrips, reference] }
        : profile,
    )
    provenance = addSpellGrant(
      provenance,
      reference,
      makeManagedClassSpellTag(choice, entry, pool.featureName),
    )
  }
  for (const setup of selectedFeatureSetups) {
    if (!setup.offered || !setup.knownRitualCastingNote) continue
    const rituals = getKnownClassRituals(
      independentSpellProfiles,
      { name: setup.owner[1], source: setup.owner[2] },
      (key) => (visibleSpellLevels.has(key) ? targets.get(key) : undefined),
    )
    for (const spell of rituals) {
      const key = getSpellReferenceKey(spell.name, spell.source)
      if (
        fixedClassSpellStatuses.some(
          (row) =>
            row.active &&
            row.featureName === setup.name &&
            row.owner[2] === setup.owner[2] &&
            row.owner[1] === setup.owner[1] &&
            getSpellReferenceKey(row.reference) === key,
        )
      )
        continue
      fixedClassSpellStatuses.push({
        owner: setup.owner,
        target: setup.producer,
        featureName: setup.name,
        level: setup.level,
        reference: formatSpellReference(spell.name, spell.source),
        active: true,
        prepared: false,
        castOnly: { castingTime: 'Ritual only' },
        castingNote: setup.knownRitualCastingNote,
      })
    }
  }
  const lightDomain = character.classProgression.filter(
    (entry) =>
      norm(entry.name) === 'cleric' &&
      norm(entry.source) === 'phb' &&
      norm(entry.subclass) === 'light domain' &&
      norm(entry.subclassSource) === 'phb' &&
      entry.levels >= 1,
  )
  const lightClassProfileId = toClassProfileId('Cleric', 'PHB')
  const lightClass = classMap.get(lightClassProfileId)
  const lightSources = lightClass?.subclasses?.filter(
    (subclass) => subclass.name === 'Light Domain' && subclass.source === 'PHB',
  )
  if (
    lightDomain.length === 1 &&
    lightClass &&
    lightSources?.length === 1 &&
    visibleSpellLevels.get('light|phb') === 0 &&
    hasClassicLightBonusCantrip(lightClass, lightSources[0]) &&
    !profiles.some((profile) =>
      profile.cantrips.some((reference) => getSpellNameKey(reference) === 'light'),
    )
  ) {
    const reference = 'Light|PHB'
    profiles = profiles.map((profile) =>
      profile.id === lightClassProfileId
        ? {
            ...profile,
            cantrips: [...profile.cantrips, reference],
            fixedSpells: [...(profile.fixedSpells ?? []), reference],
          }
        : profile,
    )
    provenance = addSpellGrant(provenance, reference, {
      ...makeSourceTag('subclass', 'Light Domain', 'fixed', 'PHB'),
      grantSource: 'PHB',
    })
  }
  const warlockProfile = profiles.find(
    (profile) => profile.id === toClassProfileId('Warlock', 'XPHB'),
  )
  const charisma = context?.abilityScores?.charisma
  const mistyStep = getSpellReferenceKey(STEPS_OF_THE_FEY_SPELL)
  if (
    warlock &&
    character.originSystem === '2024' &&
    charisma !== undefined &&
    context?.catalogs &&
    visibleSpellLevels.get(mistyStep) === 2 &&
    warlockProfile?.spellsKnown.some((reference) => getSpellReferenceKey(reference) === mistyStep)
  ) {
    const cls = classMap.get(warlockProfile.id)
    const steps = cls && getCurrentStepsOfTheFey(cls, warlock, context.catalogs)
    if (steps) {
      const count = Math.max(1, getAbilityModifier(charisma))
      fixedClassSpellStatuses.push({
        owner: ['subclass', 'warlock', 'xphb', 'archfey patron', 'xphb'],
        target: STEPS_OF_THE_FEY_TARGET,
        featureName: steps.name,
        level: 3,
        reference: STEPS_OF_THE_FEY_SPELL,
        prepared: false,
        active: true,
        castingNote: `Steps of the Fey: ${count} slot-free ${count === 1 ? 'cast' : 'casts'}. Regain all uses on a Long Rest.`,
      })
    }
  }
  return {
    character: {
      ...daily.character,
      provenance,
      spells: { ...daily.character.spells, spellProfiles: profiles },
    },
    independentSpellProfiles,
    bookPreparationProfiles: bookPreparationProfiles ?? profiles,
    knownWarlockCantrips: new Map(
      [...invocationTargets].map(([id, rows]) => [id, [...rows.values()]]),
    ),
    statuses,
    dailyStatuses: [...daily.statuses, ...preparedInscriptions],
    fixedClassSpellStatuses,
  }
}
