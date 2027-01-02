import { findClassReference } from '@/lib/5etools/classReference'
import {
  type CoreFeatSpellList,
  coreFeatCastingAbilities,
  getCoreFeatSpellKind,
  getCoreFeatSpellRule,
  getDeclaredCoreFeatSpellRule,
  getPreparedRitualPickCount,
  hasAlignmentFeatSpellLists,
  hasAuthoredSpellAttack,
  isAlignmentSpellListLabel,
} from '@/lib/5etools/coreFeatSpellRules'
import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import {
  getCurrentSelectedClass,
  permitsClassRuleSource,
} from '@/lib/5etools/earnedClassFeatureSource'
import { type EntityLookupSet, resolveFeatReference } from '@/lib/5etools/entityResolvers'
import {
  getScheduledSpellResource,
  getScheduledSpellUse,
  sharesScheduledUses,
} from '@/lib/5etools/homebrewFeatSpellSchedules'
import {
  getHomebrewFeatSpellDeclarations,
  getHomebrewFeatSpellRule,
} from '@/lib/5etools/homebrewFeatSpells'
import {
  getIncreasedAbilityFeatSpellRule,
  hasLegacyIncreasedAbilitySpellSetup,
} from '@/lib/5etools/increasedAbilityFeatSpellRules'
import { ALIGNMENT_OPTIONS_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { hasUniqueSpellRouteSource } from '@/lib/5etools/spellRouteSources'
import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import {
  formatSpellReference,
  getSpellNameKey,
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import { removeProjectedSpellGrants } from '@/lib/calculations/spellOwnership'
import { isRitualSpell } from '@/lib/calculations/spellUtils'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { getFixedSpellcastingClass, SELECTED_FEAT_ABILITY_BONUS } from '@/lib/featGrants'
import { addAbilityBonus } from '@/lib/provenance/ledger'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import type { ClassicBackgroundFeatCasting } from './classicBackgroundFeatSpells'
import { canClassLevelPrecede } from './classLevelGainHistory'
import { hasCurrentClassSpellListRoute } from './classSpellAuthority'
import {
  type FeatOptionTarget,
  getFeatOptionGrantName,
  getFeatOptionOwnerKey,
  getFeatOptionSourceTag,
  getFeatSelectionKey,
} from './commands/featCommandIdentity'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatClassSlot } from './featClassSlot'
import {
  getFeatOptionAcquisitionDeadlines,
  replayMagicInitiateSpells,
  replayRankedFeatSpells,
} from './featOptionProgression'
import { getFeatSetupOwners, resolveFeatSetupOwner } from './featSetupOwners'
import { isHomebrewFeatEnabled } from './homebrewFeatAbility'
import { getHomebrewSpellSetup } from './homebrewSpellSelections'
import { isPlainSpellReference } from './managedClassSpellIdentity'
import { getClassFeatAcquisitionProgression } from './revisedClassFeatSlot'
import {
  getRevisedMagicInitiateLists,
  hasAuthoredSameRankSpellChange,
  hasMagicInitiateSpellChange,
} from './revisedMagicInitiate'

export function isCoreFeatSpellListOption(
  character: Character,
  feat: Pick<Feat5e, 'source'>,
  spell: Spell5e,
  classNames: string,
) {
  return (
    !spell.sourceIdentityConflict &&
    hasUniqueSpellRouteSource(spell) &&
    classNames
      .split(';')
      .some((name) =>
        hasCurrentClassSpellListRoute(
          character,
          { name: name.trim(), source: feat.source, levels: 1 },
          spell,
          {},
          { directOnly: true, allowOptional: false },
        ),
      )
  )
}

export function getRitualBookSpellPool(
  character: Character,
  feat: Feat5e,
  spellcastingClass: string | undefined,
  spells: readonly Spell5e[],
) {
  const rule = getCoreFeatSpellRule(feat)
  const list =
    rule?.kind === 'classic-ritual' &&
    rule.lists.find(
      ({ label }) => normalizeOwnerIdentity(label) === normalizeOwnerIdentity(spellcastingClass),
    )
  const copyDeclarations = (Array.isArray(feat.entries) ? feat.entries : []).filter(
    (entry) =>
      typeof entry === 'string' &&
      entry.startsWith('If you come across a spell in written form,') &&
      entry.includes(
        "The spell must be on the spell list for the class you chose, the spell's level can be no higher than half your level (rounded up), and it must have the ritual tag.",
      ) &&
      entry.includes('takes 2 hours per level of the spell, and costs 50 gp per level'),
  )
  if (!list || copyDeclarations.length !== 1) return []
  const maxRank = Math.min(9, Math.ceil(getTotalCharacterLevel(character) / 2))
  return spells.filter(
    (spell) =>
      spell.level >= 1 &&
      spell.level <= maxRank &&
      isRitualSpell(spell) &&
      isCoreFeatSpellListOption(character, feat, spell, list.name),
  )
}

export function canConfirmRitualBookCopies(
  character: Character,
  feat: Feat5e,
  current: FeatOptionSelections | undefined,
  selections: FeatOptionSelections,
  lookups: EntityLookupSet,
) {
  const copies = selections.ritualBookSpells ?? []
  if (!copies.length) return true
  const sameList =
    normalizeOwnerIdentity(current?.spellcastingClass) ===
    normalizeOwnerIdentity(selections.spellcastingClass)
  if (!lookups.spellsByKey || getCoreFeatSpellKind(feat) !== 'classic-ritual') return false
  const references = [...(selections.spells ?? []), ...copies]
  const previous = new Set(
    current?.ritualBookSpells?.map((reference) => getSpellReferenceKey(reference)),
  )
  if (
    copies.some((reference) => !isPlainSpellReference(reference)) ||
    new Set(references.map((reference) => getSpellNameKey(reference))).size !== references.length ||
    (!sameList && copies.some((reference) => previous.has(getSpellReferenceKey(reference))))
  )
    return false
  const spellLookup = lookups.spellsByKey
  const candidateSpells = copies.flatMap((reference) => {
    const spell = resolveSpellReference(reference, spellLookup)
    return spell ? [spell] : []
  })
  const eligible = new Set(
    getRitualBookSpellPool(character, feat, selections.spellcastingClass, candidateSpells).map(
      ({ name, source }) => getSpellReferenceKey(name, source),
    ),
  )
  return copies.every((reference) => {
    const key = getSpellReferenceKey(reference)
    return eligible.has(key) || (sameList && previous.has(key))
  })
}

export function isRitualBookOnlyEdit(
  current: FeatOptionSelections | undefined,
  selections: FeatOptionSelections,
) {
  const exact = (values?: string[]) =>
    JSON.stringify(values?.map((reference) => getSpellReferenceKey(reference)).sort() ?? [])
  return (
    current?.spells?.length === 2 &&
    normalizeOwnerIdentity(current.spellcastingClass) ===
      normalizeOwnerIdentity(selections.spellcastingClass) &&
    exact(current.spells) === exact(selections.spells) &&
    exact(current.ritualBookSpells) !== exact(selections.ritualBookSpells)
  )
}

function matchesCoreFeatChoice(
  character: Character,
  feat: Pick<Feat5e, 'source'>,
  spell: Spell5e,
  { filter }: CoreFeatSpellList['spellChoices'][number],
) {
  return (
    !spell.sourceIdentityConflict &&
    hasUniqueSpellRouteSource(spell) &&
    spell.level === filter.level &&
    (!filter.schools?.length || filter.schools.includes(spell.school)) &&
    (!filter.ritual || isRitualSpell(spell)) &&
    (!filter.spellAttack || hasAuthoredSpellAttack(spell)) &&
    (!filter.classes.length ||
      isCoreFeatSpellListOption(character, feat, spell, filter.classes.join(';')))
  )
}

type CoreFeatRule = NonNullable<ReturnType<typeof getCoreFeatSpellRule>>
type FixedAbilityRule = Extract<CoreFeatRule, { kind: 'fixed-ability' }>
type InheritedListRule = Extract<CoreFeatRule, { kind: 'inherited-list' }>
type CoreCasting = {
  kind: CoreFeatRule['kind'] | 'homebrew-schedule'
  scheduled?: {
    uses: ClassicBackgroundFeatCasting['spellUses']
    known: string[]
    prepared: string[]
    fixed: string[]
  }
  ability: string
  cantrips: string[]
  leveled: string[]
  complete: boolean
  spellList?: CoreFeatSpellList['name']
  canReplace?: boolean
  fixedSpellPrepared?: boolean
  freeCastDamageCannotBreakConcentration?: true
  freeCastNeedsNoConcentration?: true
}

function resolveFixedFeatSpell(reference: string, lookups?: EntityLookupSet, cantrip = false) {
  const spell = resolveSpellReference(reference, lookups?.spellsByKey ?? {})
  if (
    spell &&
    (cantrip ? spell.level === 0 : spell.level > 0) &&
    !spell.sourceIdentityConflict &&
    hasUniqueSpellRouteSource(spell)
  )
    return spell
}

function getFixedFeatSpellReferences(rule: FixedAbilityRule, character?: Character) {
  const level = character ? getTotalCharacterLevel(character) : 0
  return [
    ...rule.references,
    ...(rule.unlocks ?? []).flatMap((unlock) => (unlock.level <= level ? [unlock.reference] : [])),
  ]
}

export function isCoreFixedFeatSpellMissing(
  feat: Feat5e,
  lookups?: EntityLookupSet,
  character?: Character,
) {
  const rule = getDeclaredCoreFeatSpellRule(feat)
  return (
    rule?.kind === 'fixed-ability' &&
    !rule.castingFromAbilityIncrease &&
    !(rule.cantrip && resolveFixedFeatSpell(rule.cantrip, lookups, true)) &&
    !getFixedFeatSpellReferences(rule, character).some((reference) =>
      resolveFixedFeatSpell(reference, lookups),
    )
  )
}

export function getAlignmentFeatSpellList(
  character: Character,
  rule: Extract<NonNullable<ReturnType<typeof getCoreFeatSpellRule>>, { kind: 'alignment-list' }>,
) {
  const alignment = normalizeOwnerIdentity(character.details?.alignment).replace(/-/g, ' ')
  if (
    alignment !== 'neutral' &&
    !ALIGNMENT_OPTIONS_FALLBACK.some((option) => normalizeOwnerIdentity(option) === alignment)
  )
    return
  const category = alignment.slice(alignment.lastIndexOf(' ') + 1)
  return rule.lists.find(({ label }) => category === normalizeOwnerIdentity(label))
}

export function getCoreFeatSpellListAuthority(
  character: Character,
  feat: Feat5e,
  rule: ReturnType<typeof getCoreFeatSpellRule>,
): Pick<Feat5e, 'source'> {
  if (rule?.kind === 'inherited-list') return rule.parent
  if (rule?.kind === 'fixed-list') return { source: 'XPHB' }
  if (rule?.kind === 'alignment-list') {
    // Alignment-table filters name the core class lists without pinning a printing.
    return { source: character.originSystem === '2024' ? 'XPHB' : 'PHB' }
  }
  return feat
}

function getRevisedInitiateListSelection(
  character: Character,
  target: FeatOptionTarget,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  lookups?: EntityLookupSet,
) {
  const label = normalizeOwnerIdentity(options?.spellcastingClass)
  const ability = coreFeatCastingAbilities.find((score) => score === options?.spellcastingAbility)
  const fixed =
    target.fixedGrant &&
    normalizeOwnerIdentity(getFixedSpellcastingClass(feat, target.grantVariant))
  return ability &&
    label &&
    (!fixed || fixed === label) &&
    getRevisedMagicInitiateLists(character, feat, lookups, target).some(
      (current) => normalizeOwnerIdentity(current) === label,
    )
    ? { label, ability }
    : undefined
}

export function getInheritedFeatSpellListSources(
  character: Character,
  rule: InheritedListRule,
  lookups?: EntityLookupSet,
  target?: FeatOptionTarget,
) {
  if (
    !lookups ||
    character.originSystem !== '2024' ||
    getTotalCharacterLevel(character) < rule.minimumLevel
  )
    return []
  const parents = (lookups.featExpertiseFeats ?? Object.values(lookups.featsByKey ?? {})).filter(
    (row) => getFeatSelectionKey(row) === getFeatSelectionKey(rule.parent),
  )
  if (
    parents.length !== 1 ||
    !permitsClassRuleSource(
      character,
      parents[0].source,
      lookups?.sourceCatalog ?? lookups?.classChoiceFeatureCatalogs?.sourceCatalog,
    )
  )
    return []
  const slot = target && getFeatClassSlot(target)
  const acquired = slot
    ? findClassReference(
        { name: slot.className, source: slot.classSource },
        character.classProgression,
      )
    : undefined
  const history =
    acquired && slot
      ? getClassFeatAcquisitionProgression(character, acquired, slot.classLevel)
      : undefined
  if (history && history.maximumCharacterLevel < rule.minimumLevel) return []
  const [parent] = parents
  const deadlines = getFeatOptionAcquisitionDeadlines(character)
  return getFeatSetupOwners(character, parents).flatMap((owner) => {
    const prior = owner.target
    if (!owner.data || !hasCurrentFeatCastingOwner(character, owner, lookups)) return []
    const priorSlot = getFeatClassSlot(prior)
    if (slot && priorSlot) {
      const priorClass = findClassReference(
        { name: priorSlot.className, source: priorSlot.classSource },
        character.classProgression,
      )
      if (
        !acquired ||
        !priorClass ||
        !canClassLevelPrecede(
          character,
          {
            className: priorClass.name,
            classSource: priorClass.source,
            classLevel: priorSlot.classLevel,
          },
          { className: acquired.name, classSource: acquired.source, classLevel: slot.classLevel },
          deadlines,
        )
      )
        return []
    }
    const casting = getRevisedInitiateListSelection(
      character,
      prior,
      parent,
      owner.options,
      lookups,
    )
    const list =
      casting && rule.lists.find(({ label }) => normalizeOwnerIdentity(label) === casting.label)
    return casting && list
      ? [{ focusKey: owner.focusKey, label: owner.label, ability: casting.ability, list }]
      : []
  })
}

function getSelectedInheritedList(
  character: Character,
  target: FeatOptionTarget,
  rule: InheritedListRule,
  options: FeatOptionSelections,
  lookups?: EntityLookupSet,
) {
  return getInheritedFeatSpellListSources(character, rule, lookups, target).find(
    ({ focusKey, list }) =>
      focusKey === options.spellListOwner &&
      normalizeOwnerIdentity(list.label) === normalizeOwnerIdentity(options.spellcastingClass),
  )
}

export function projectInheritedListFeatAbilityBonuses(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
) {
  const inheritedFeats = feats.filter((feat) => getCoreFeatSpellKind(feat) === 'inherited-list')
  const abilityBonuses = character.provenance.abilityBonuses.filter(
    ({ sourceTag }) =>
      sourceTag.sourceType !== 'feat' ||
      getCoreFeatSpellKind({
        name: getFeatOptionGrantName(sourceTag),
        source: sourceTag.sourceRef,
      }) !== 'inherited-list',
  )
  let provenance =
    abilityBonuses.length === character.provenance.abilityBonuses.length
      ? character.provenance
      : { ...character.provenance, abilityBonuses }
  for (const owner of getFeatSetupOwners(character, inheritedFeats)) {
    const { data, target, options } = owner
    const rule = data && getCoreFeatSpellRule(data)
    const score = options?.abilityScore
    const ability = score && normalizeAbilityName(score)
    if (
      data &&
      rule?.kind === 'inherited-list' &&
      score &&
      ability &&
      rule.abilities.includes(score) &&
      options &&
      permitsClassRuleSource(
        character,
        data.source,
        lookups?.sourceCatalog ?? lookups?.classChoiceFeatureCatalogs?.sourceCatalog,
      ) &&
      hasCurrentFeatCastingOwner(character, owner, lookups) &&
      getSelectedInheritedList(character, target, rule, options, lookups)
    ) {
      provenance = addAbilityBonus(provenance, {
        ability,
        value: SELECTED_FEAT_ABILITY_BONUS,
        sourceTag: getFeatOptionSourceTag(target),
      })
    }
  }
  return provenance === character.provenance ? character : { ...character, provenance }
}

function resolveScheduledFeatCasting(
  character: Character,
  feat: Feat5e,
  selections: FeatOptionSelections,
  setup: NonNullable<ReturnType<typeof getHomebrewSpellSetup>>,
  lookups: EntityLookupSet,
): CoreCasting | undefined {
  const rule = setup.declaration.rule
  if (rule.kind !== 'scheduled') return
  const ability = rule.abilities.find((score) =>
    rule.castingFromAbilityIncrease
      ? normalizeAbilityName(score) === normalizeAbilityName(setup.options.abilityScore ?? '')
      : score === setup.options.spellcastingAbility,
  )
  if (!ability) return
  const level = getTotalCharacterLevel(character)
  const stored = selections.homebrewSpellSelections?.blocks.find(
    ({ id }) => id === setup.declaration.id,
  )
  if (!stored) return
  const known: string[] = [],
    prepared: string[] = [],
    cantrips: string[] = [],
    fixed: string[] = []
  const uses: ClassicBackgroundFeatCasting['spellUses'] = []
  let complete = true
  const seen = new Set<string>()
  const permits = (spell: Spell5e) =>
    !spell.sourceIdentityConflict &&
    hasUniqueSpellRouteSource(spell) &&
    isHomebrewFeatEnabled(
      character,
      spell.source,
      lookups.sourceCatalog ?? lookups.classChoiceFeatureCatalogs?.sourceCatalog,
    )
  const add = (
    spell: Spell5e,
    term: Parameters<typeof getScheduledSpellUse>[0],
    castLevel?: number,
  ) => {
    const reference = `${spell.name}|${spell.source}`,
      key = getSpellNameKey(reference)
    if (seen.has(key)) {
      complete = false
      return
    }
    seen.add(key)
    fixed.push(reference)
    if (term.source !== 'innate') {
      if (spell.level === 0) cantrips.push(reference)
      else if (term.source === 'prepared') prepared.push(reference)
      else known.push(reference)
    }
    const resource = getScheduledSpellResource(term)
    uses.push({
      reference,
      ...getScheduledSpellUse(term, castLevel, sharesScheduledUses(term, rule.schedule)),
      ...(resource && {
        sharedResource: {
          ...resource,
          key: `${setup.declaration.id}:${resource.key}`,
        },
      }),
    })
  }
  for (const grant of rule.schedule.grants.filter((grant) => grant.level <= level)) {
    const spell = resolveSpellReference(grant.spellName, lookups.spellsByKey ?? {})
    if (
      spell &&
      permits(spell) &&
      (!grant.isCantrip || spell.level === 0) &&
      (!grant.castLevel || (spell.level > 0 && grant.castLevel >= spell.level))
    )
      add(spell, { ...grant, usage: grant.usage ?? 'direct' }, grant.castLevel)
    else complete = false
  }
  for (const { id, descriptor } of setup.declaration.choices) {
    if (!descriptor || descriptor.level > level) continue
    const picks = stored.choices.find((choice) => choice.id === id)?.spells ?? []
    if (picks.length !== descriptor.count) complete = false
    for (const reference of picks) {
      const spell = resolveSpellReference(reference, lookups.spellsByKey ?? {})
      if (
        spell &&
        permits(spell) &&
        (!descriptor.isCantrip || spell.level === 0) &&
        (descriptor.pool
          ? descriptor.pool.some(
              (ref) => getSpellReferenceKey(ref) === getSpellReferenceKey(reference),
            )
          : descriptor.filter &&
            matchesCoreFeatChoice(character, feat, spell, {
              ...descriptor,
              filter: descriptor.filter,
            }))
      )
        add(spell, descriptor)
      else complete = false
    }
  }
  return {
    kind: 'homebrew-schedule',
    ability,
    cantrips,
    leveled: [...known, ...prepared],
    complete,
    scheduled: { uses, known, prepared, fixed },
  }
}

export function resolveCoreFeatSpellCasting(
  character: Character,
  target: FeatOptionTarget,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  lookups?: EntityLookupSet,
): CoreCasting | undefined {
  const declared =
    hasDeclaredFeatMechanics(feat) &&
    (feat.installedHomebrew || !getCoreFeatSpellRule(feat) || options?.deriveGrantsFromHomebrew)
  if (declared) {
    const owner = resolveFeatSetupOwner(character, [feat], target)
    const sources = lookups?.sourceCatalog ?? lookups?.classChoiceFeatureCatalogs?.sourceCatalog
    if (
      !getHomebrewFeatSpellRule(feat, options) ||
      !options?.deriveGrantsFromHomebrew ||
      !lookups ||
      !owner ||
      !isHomebrewFeatEnabled(character, feat.source, sources) ||
      !hasCurrentFeatCastingOwner(character, owner, lookups)
    )
      return
    const setup = getHomebrewSpellSetup(feat, options)
    if (!setup) return
    if (setup.declaration.rule.kind === 'scheduled')
      return resolveScheduledFeatCasting(character, feat, options, setup, lookups)
    feat = setup.declaration.feat
    options = setup.options
    const {
      deriveAbilityFromHomebrew: _ability,
      deriveGrantsFromHomebrew: _grants,
      ...intent
    } = options
    options = intent
  }
  const rule = getCoreFeatSpellRule(feat)
  const spellsByKey = lookups?.spellsByKey
  if (!rule || !options || !spellsByKey) return
  const permitsSpell = (spell: Spell5e) =>
    !hasDeclaredFeatMechanics(feat) ||
    isHomebrewFeatEnabled(
      character,
      spell.source,
      lookups?.sourceCatalog ?? lookups?.classChoiceFeatureCatalogs?.sourceCatalog,
    )
  if (rule.kind === 'fixed-ability') {
    const key = rule.castingFromAbilityIncrease ? 'abilityScore' : 'spellcastingAbility'
    const ability = rule.castingFromAbilityIncrease
      ? rule.abilities.find(
          (score) =>
            normalizeAbilityName(score) === normalizeAbilityName(options.abilityScore ?? ''),
        )
      : options.spellcastingAbility
    const cantripCandidate = rule.cantrip && resolveFixedFeatSpell(rule.cantrip, lookups, true)
    const cantrip =
      cantripCandidate && permitsSpell(cantripCandidate) ? cantripCandidate : undefined
    const leveled = getFixedFeatSpellReferences(rule, character).flatMap((reference) => {
      const spell = resolveFixedFeatSpell(reference, lookups)
      return spell && permitsSpell(spell) ? [`${spell.name}|${spell.source}`] : []
    })
    if (
      !ability ||
      !rule.abilities.includes(ability) ||
      (!cantrip && !leveled.length && !rule.castingFromAbilityIncrease) ||
      Object.keys(options).some((option) => option !== key)
    )
      return
    return {
      kind: rule.kind,
      ability,
      cantrips: cantrip ? [`${cantrip.name}|${cantrip.source}`] : [],
      leveled,
      complete:
        !hasDeclaredFeatMechanics(feat) ||
        (leveled.length === getFixedFeatSpellReferences(rule, character).length &&
          (!rule.cantrip || !!cantrip)),
      fixedSpellPrepared: rule.prepared,
      freeCastDamageCannotBreakConcentration: rule.freeCastDamageCannotBreakConcentration,
      freeCastNeedsNoConcentration: rule.freeCastNeedsNoConcentration,
    }
  }
  if (rule.kind === 'increased-ability') {
    const chosenAbility = normalizeAbilityName(options.abilityScore ?? '')
    const ability = rule.abilities.find((score) => normalizeAbilityName(score) === chosenAbility)
    if (!ability || Object.keys(options).some((key) => key !== 'abilityScore' && key !== 'spells'))
      return
    const fixedCandidate = resolveFixedFeatSpell(rule.fixedReference, lookups)
    const fixed = fixedCandidate && permitsSpell(fixedCandidate) ? fixedCandidate : undefined
    const [reference] = options.spells ?? []
    const choice =
      options.spells?.length === 1 && reference && isSourceQualifiedSpellReference(reference)
        ? resolveSpellReference(reference, spellsByKey)
        : undefined
    const selected =
      choice &&
      permitsSpell(choice) &&
      getSpellReferenceKey(choice.name, choice.source) !== rule.fixedReference &&
      matchesCoreFeatChoice(character, feat, choice, rule.spellChoice)
        ? choice
        : undefined
    return {
      kind: rule.kind,
      ability,
      cantrips: [],
      leveled: [fixed, selected].flatMap((spell) =>
        spell ? [`${spell.name}|${spell.source}`] : [],
      ),
      complete: !!selected && (!hasDeclaredFeatMechanics(feat) || !!fixed),
      fixedSpellPrepared: rule.prepared,
    }
  }
  const isRevisedRitual = rule.kind === 'revised-ritual'
  const isRevisedInitiate = rule.kind === 'revised-initiate'
  const isAlignmentList = rule.kind === 'alignment-list'
  const isFixedList = rule.kind === 'fixed-list'
  if (
    isFixedList &&
    !permitsClassRuleSource(
      character,
      feat.source,
      lookups?.sourceCatalog ?? lookups?.classChoiceFeatureCatalogs?.sourceCatalog,
    )
  )
    return
  const aligned = isAlignmentList ? getAlignmentFeatSpellList(character, rule) : undefined
  const fixedAlignedSpell = isAlignmentList
    ? resolveFixedFeatSpell(rule.fixedReference, lookups)
    : undefined
  const inherited =
    rule.kind === 'inherited-list'
      ? getSelectedInheritedList(character, target, rule, options, lookups)
      : undefined
  if (
    rule.kind === 'inherited-list' &&
    (!inherited ||
      !options.abilityScore ||
      !rule.abilities.includes(options.abilityScore) ||
      !permitsClassRuleSource(
        character,
        feat.source,
        lookups?.sourceCatalog ?? lookups?.classChoiceFeatureCatalogs?.sourceCatalog,
      ))
  )
    return
  const listAuthority = getCoreFeatSpellListAuthority(character, feat, rule)
  const name = normalizeOwnerIdentity(
    isFixedList ? rule.lists[0].label : (aligned?.label ?? options.spellcastingClass),
  )
  const allowed = new Set<string>([
    'spells',
    ...(isFixedList
      ? []
      : [
          isRevisedRitual
            ? 'abilityScore'
            : isAlignmentList
              ? 'spellcastingAbility'
              : 'spellcastingClass',
        ]),
    ...(isRevisedInitiate ? ['spellcastingAbility', 'magicInitiateReplacements'] : []),
    ...(rule.kind === 'classic-ritual' ? ['ritualBookSpells'] : []),
    ...(inherited ? ['abilityScore', 'spellListOwner', 'featSpellReplacements'] : []),
  ])
  if (Object.keys(options).some((key) => !allowed.has(key))) return
  const list = !isRevisedRitual
    ? rule.lists.find(({ label }) => normalizeOwnerIdentity(label) === name)
    : undefined
  const fixedList = target.fixedGrant
    ? normalizeOwnerIdentity(getFixedSpellcastingClass(feat, target.grantVariant))
    : undefined
  if (!isRevisedRitual && ((!isAlignmentList && !list) || (fixedList && fixedList !== name))) return
  const ability = isRevisedRitual
    ? coreFeatCastingAbilities.find(
        (score) => normalizeAbilityName(score) === normalizeAbilityName(options.abilityScore ?? ''),
      )
    : isRevisedInitiate
      ? getRevisedInitiateListSelection(character, target, feat, options, lookups)?.ability
      : rule.kind === 'alignment-list'
        ? rule.abilities.find((ability) => ability === options.spellcastingAbility)
        : isFixedList
          ? rule.ability
          : (inherited?.ability ?? list?.ability)
  if (!ability) return

  const references = options.spells ?? []
  if (
    references.some((reference) => !isSourceQualifiedSpellReference(reference)) ||
    new Set(references.map((reference) => getSpellNameKey(reference))).size !== references.length
  )
    return
  const resolveExact = (reference: string) => {
    const spell = resolveSpellReference(reference, spellsByKey)
    if (spell && getSpellReferenceKey(spell.name, spell.source) === getSpellReferenceKey(reference))
      return spell
  }
  if (isRevisedRitual) {
    const eligible = getPreparedRitualPickCount(rule, getTotalCharacterLevel(character))
    if (references.length < 2 || references.length > getPreparedRitualPickCount(rule, 20)) return
    const leveled = references.slice(0, eligible).flatMap((reference) => {
      const spell = resolveExact(reference)
      return spell && matchesCoreFeatChoice(character, feat, spell, rule.spellChoices[0])
        ? [`${spell.name}|${spell.source}`]
        : []
    })
    if (!leveled.length) return
    return {
      kind: rule.kind,
      ability,
      cantrips: [],
      leveled,
      complete: references.length === eligible && leveled.length === eligible,
    }
  }

  const choices =
    isAlignmentList && !aligned
      ? rule.lists[0].spellChoices.filter(({ isCantrip }) => isCantrip)
      : (list?.spellChoices ?? [])
  const classicRitual = rule.kind === 'classic-ritual'
  if (classicRitual && references.length !== 2) return
  const currentRank = (reference: string) => {
    const spell = resolveExact(reference)
    if (!spell) return undefined
    return choices.some((choice) => matchesCoreFeatChoice(character, listAuthority, spell, choice))
      ? spell.level
      : null
  }
  const replacement =
    isRevisedInitiate && hasMagicInitiateSpellChange(feat)
      ? replayMagicInitiateSpells(character, options, currentRank)
      : inherited && hasAuthoredSameRankSpellChange(feat)
        ? replayRankedFeatSpells(
            character,
            options.spells,
            options.featSpellReplacements,
            choices.flatMap(({ count, filter }) => Array<number>(count).fill(filter.level)),
            currentRank,
          )
        : undefined
  const matched = choices.map(() => [] as string[])
  let unmatched = false
  for (const reference of replacement ? replacement.available : references) {
    const spell = resolveExact(reference)
    const chosen = spell
      ? choices.findIndex((choice) =>
          matchesCoreFeatChoice(character, listAuthority, spell, choice),
        )
      : -1
    if (spell && chosen >= 0) {
      matched[chosen].push(`${spell.name}|${spell.source}`)
    } else if (isAlignmentList || isFixedList) {
      unmatched = true
    } else if (!classicRitual) {
      return
    }
  }

  const complete =
    (!isAlignmentList || !!aligned) &&
    !unmatched &&
    choices.every((choice, index) => matched[index].length === choice.count)
  if (!complete && !classicRitual && !isAlignmentList && !isFixedList) return
  if (isAlignmentList || isFixedList)
    for (const [index, choice] of choices.entries()) {
      if (matched[index].length > choice.count) matched[index] = []
    }
  const leveled = choices.flatMap((choice, index) => (choice.isCantrip ? [] : matched[index]))
  if (fixedAlignedSpell) {
    const reference = `${fixedAlignedSpell.name}|${fixedAlignedSpell.source}`
    if (leveled.some((ref) => getSpellReferenceKey(ref) === getSpellReferenceKey(reference))) return
    leveled.push(reference)
  }
  if (rule.kind === 'classic-ritual' && options.ritualBookSpells?.length) {
    const starting = new Set(leveled.map(getSpellNameKey))
    const copied = options.ritualBookSpells.flatMap((reference) => {
      const spell = resolveExact(reference)
      return spell && !starting.has(getSpellNameKey(reference)) ? [spell] : []
    })
    const activeCopies = getRitualBookSpellPool(character, feat, options.spellcastingClass, copied)
    leveled.push(...activeCopies.map(({ name, source }) => `${name}|${source}`))
  }
  return {
    kind: rule.kind,
    spellList: list?.name,
    ability,
    cantrips: choices.flatMap((choice, index) => (choice.isCantrip ? matched[index] : [])),
    leveled,
    complete,
    canReplace: replacement?.current === true && complete,
  }
}

export function isCoreFeatSpellSetupTarget(
  character: Character,
  target: FeatOptionTarget,
  feat?: Feat5e,
) {
  const kind = getCoreFeatSpellKind(target)
  return (
    (!!kind ||
      (!!feat &&
        (getHomebrewFeatSpellDeclarations(feat).length > 0 ||
          !!getDeclaredCoreFeatSpellRule(feat) ||
          hasAlignmentFeatSpellLists(feat)))) &&
    !(
      kind === 'classic-initiate' &&
      target.fixedGrant &&
      normalizeOwnerIdentity(character.background) === 'astral drifter' &&
      normalizeOwnerIdentity(character.backgroundSource) === 'aag'
    )
  )
}

export function getMagicInitiateReplacementChoices(character: Character, lookups: EntityLookupSet) {
  return getCoreFeatSpellReplacementChoices(character, lookups).filter(
    ({ storage }) => storage === 'magicInitiateReplacements',
  )
}

export function getCoreFeatSpellReplacementChoices(character: Character, lookups: EntityLookupSet) {
  if (character.originSystem !== '2024') return []
  const feats = (lookups.featExpertiseFeats ?? Object.values(lookups.featsByKey ?? {})).filter(
    (feat) => {
      const kind = getCoreFeatSpellKind(feat)
      return kind === 'revised-initiate' || kind === 'inherited-list'
    },
  )
  const spells = Object.values(lookups.spellsByKey ?? {})
  return getFeatSetupOwners(character, feats).flatMap((owner) => {
    const { target, options, focusKey, data: feat } = owner
    if (!options || !feat || !hasCurrentFeatCastingOwner(character, owner, lookups)) return []
    const rule = getCoreFeatSpellRule(feat)
    if (
      !rule ||
      (rule.kind !== 'revised-initiate' && rule.kind !== 'inherited-list') ||
      !hasAuthoredSameRankSpellChange(feat)
    )
      return []
    const casting = resolveCoreFeatSpellCasting(character, target, feat, options, lookups)
    if (!casting?.spellList || !casting.canReplace) return []
    const { spellList } = casting
    const list = rule.lists.find(({ name }) => name === spellList)
    if (!list) return []
    const authority = rule.kind === 'inherited-list' ? rule.parent : feat
    const storage =
      rule.kind === 'inherited-list'
        ? ('featSpellReplacements' as const)
        : ('magicInitiateReplacements' as const)
    const names = new Set(
      [...casting.cantrips, ...casting.leveled].map((ref) => getSpellNameKey(ref)),
    )
    const optionsByLevel = list.spellChoices
      .map(({ filter: { level: spellLevel } }) => {
        const incoming = [
          ...new Set(
            spells
              .filter(
                (spell) =>
                  spell.level === spellLevel &&
                  !names.has(getSpellNameKey(spell.name)) &&
                  isCoreFeatSpellListOption(character, authority, spell, spellList),
              )
              .map(({ name, source }) => formatSpellReference(name, source)),
          ),
        ].sort()
        const outgoing =
          spellLevel === 0
            ? casting.cantrips
            : casting.leveled.filter(
                (reference) =>
                  resolveSpellReference(reference, lookups.spellsByKey ?? {})?.level === spellLevel,
              )
        return { spellLevel, incoming, outgoing }
      })
      .filter(({ incoming }) => incoming.length > 0)
    return optionsByLevel.length
      ? [{ target, options, focusKey, name: feat.name, list: spellList, optionsByLevel, storage }]
      : []
  })
}

export function projectCoreFeatSpells(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
  rawFeatLookup?: EntityLookupSet['featsByKey'],
) {
  const castings: ClassicBackgroundFeatCasting[] = []
  const targetingNotes = new Map<string, string[]>()
  const characterLevel = getTotalCharacterLevel(character)
  const owners = getFeatSetupOwners(character, feats)
  const declaredPrintings = new Set(
    [
      ...feats.filter(
        (feat) =>
          getHomebrewFeatSpellDeclarations(feat).length > 0 || getDeclaredCoreFeatSpellRule(feat),
      ),
      ...Object.values(rawFeatLookup ?? {}).filter(
        (feat) => hasAlignmentFeatSpellLists(feat) || getIncreasedAbilityFeatSpellRule(feat),
      ),
    ].map(getFeatSelectionKey),
  )
  // A saved list-based casting setup cannot authorize its stored grants if its
  // exact printing disappears from both catalogs. Legacy alignment lists used
  // the generic spellcasting-class field before they had their own setup.
  const unavailablePrintings = new Set(
    owners.flatMap(({ target, options, data }) =>
      !data &&
      options?.spells?.length &&
      (options.spellcastingAbility ||
        (options.abilityScore && hasLegacyIncreasedAbilitySpellSetup(target)) ||
        isAlignmentSpellListLabel(options.spellcastingClass)) &&
      !resolveFeatReference(target, { featsByKey: rawFeatLookup })
        ? [getFeatSelectionKey(target)]
        : [],
    ),
  )
  for (const owner of owners) {
    const { data, target, options } = owner
    if (
      !data ||
      !isCoreFeatSpellSetupTarget(character, target, data) ||
      !hasCurrentFeatCastingOwner(character, owner, lookups)
    )
      continue
    const rule = hasDeclaredFeatMechanics(data)
      ? getHomebrewFeatSpellRule(data, options)
      : getCoreFeatSpellRule(data)
    const targeting = rule?.kind === 'fixed-ability' ? rule.targeting : undefined
    if (
      targeting &&
      targeting.level <= characterLevel &&
      permitsClassRuleSource(
        character,
        data.source,
        lookups?.sourceCatalog ?? lookups?.classChoiceFeatureCatalogs?.sourceCatalog,
      )
    ) {
      for (const reference of targeting.references) {
        if (!resolveFixedFeatSpell(reference, lookups)) continue
        const notes = targetingNotes.get(reference) ?? []
        const note = `${data.name}: ${targeting.text}`
        if (!notes.includes(note)) targetingNotes.set(reference, [...notes, note])
      }
    }
    const casting = resolveCoreFeatSpellCasting(character, target, data, options, lookups)
    if (
      !casting ||
      (!casting.cantrips.length && !casting.leveled.length && !casting.scheduled?.uses.length)
    )
      continue
    const { ability, cantrips, leveled, kind } = casting
    const prepared =
      kind === 'revised-initiate' ||
      kind === 'revised-ritual' ||
      kind === 'inherited-list' ||
      kind === 'fixed-list' ||
      casting.fixedSpellPrepared
    const classicKnownSpellClass =
      kind === 'classic-initiate' &&
      'spellList' in casting &&
      casting.spellList &&
      ['Bard', 'Sorcerer', 'Warlock'].includes(casting.spellList)
        ? findClassReference({ name: casting.spellList, source: 'PHB' }, character.classProgression)
        : undefined
    const classicClassSlots =
      !!classicKnownSpellClass &&
      !!getCurrentSelectedClass(
        character,
        classicKnownSpellClass,
        lookups.classChoiceFeatureCatalogs,
      )
    const id = `feat:${getFeatSelectionKey(target)}:${getFeatOptionOwnerKey(target)}`
    const grantsFreeCastAndSlots =
      kind === 'revised-initiate' ||
      kind === 'inherited-list' ||
      kind === 'fixed-ability' ||
      kind === 'alignment-list' ||
      kind === 'increased-ability' ||
      kind === 'fixed-list'
    const freeCastNote = [
      kind === 'fixed-list'
        ? 'Cast once without a spell slot. Regain this use after a short or long rest.'
        : 'Cast once per long rest without a spell slot.',
      casting.freeCastDamageCannotBreakConcentration
        ? 'Taking damage cannot break concentration on this free casting.'
        : casting.freeCastNeedsNoConcentration
          ? 'This free casting requires no concentration.'
          : undefined,
      'You can also cast it using a spell slot.',
    ]
      .filter(Boolean)
      .join(' ')
    castings.push({
      source: data.source,
      profile: {
        id,
        type: 'special',
        label:
          (kind === 'revised-initiate' || kind === 'inherited-list') && casting.spellList
            ? `${data.name} (${casting.spellList})`
            : data.name,
        castingAbility: ability,
        cantrips,
        spellsKnown: casting.scheduled?.known ?? (prepared ? [] : leveled),
        preparedSpells: casting.scheduled?.prepared ?? (prepared ? leveled : []),
        alwaysPreparedSpells: casting.scheduled?.prepared ?? (prepared ? leveled : []),
        fixedSpells: casting.scheduled?.fixed ?? [...cantrips, ...leveled],
      },
      spellUses:
        casting.scheduled?.uses.map((use) => ({
          ...use,
          ...(use.sharedResource && {
            note: `${owner.label}: ${use.note}`,
            sharedResource: {
              ...use.sharedResource,
              label: `${owner.label} · ${use.sharedResource.label}`,
            },
          }),
        })) ??
        leveled.map((reference) => ({
          reference,
          allowsSpellSlots: !!prepared || classicClassSlots || grantsFreeCastAndSlots,
          ...(kind === 'classic-ritual' && { ritualOnly: true }),
          note:
            kind === 'classic-ritual'
              ? 'Cast only as a ritual while holding your ritual book. Casting takes 10 minutes longer than normal.'
              : kind === 'revised-ritual'
                ? 'Always prepared. Cast as a ritual or with an appropriate spell slot.'
                : grantsFreeCastAndSlots
                  ? freeCastNote
                  : classicClassSlots
                    ? 'Cast once per long rest at its lowest level. You can also cast it with your class’s spell slots.'
                    : 'Cast once per long rest at its lowest level. Regular slot casting follows your class spellcasting rules.',
        })),
    })
  }

  return {
    character: removeProjectedSpellGrants(character, (tag) => {
      if (tag.sourceType !== 'feat') return false
      const printing = { name: getFeatOptionGrantName(tag), source: tag.sourceRef }
      const key = getFeatSelectionKey(printing)
      return (
        !!getCoreFeatSpellKind(printing) ||
        declaredPrintings.has(key) ||
        unavailablePrintings.has(key)
      )
    }),
    castings,
    targetingNotes,
  }
}
