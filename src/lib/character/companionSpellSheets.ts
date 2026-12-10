import { getClassSpellProfilePolicy } from '@/lib/5etools/classCastingRules'
import { getCreatureChallengeRatingValue } from '@/lib/5etools/creatureStatBlock'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { splitInlineTagSegments } from '@/lib/5etools/inlineTagSegments'
import { classicUndeadThrallsTarget, revisedUndeadThrallsTarget } from '@/lib/5etools/undeadThralls'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import {
  getActiveManagedClassSpellStatuses,
  getManagedSpellCastingNotes,
  hasActiveMysticArcanum,
} from '@/lib/calculations/managedSpellCasting'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { isRitualSpell } from '@/lib/calculations/spellUtils'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import {
  type CompanionCreatureReference,
  type CompanionSnapshot,
  type CompanionSpellSetup,
  companionSnapshotSchema,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e, Spell5e } from '@/types/5etools'
import type { CharacterClassEntry, CharacterCustomCompanion } from '@/types/character'
import { getClassChoiceFeatureId } from './classChoiceIdentity'
import { hasCurrentClassSpellListRoute } from './classSpellAuthority'
import { resolveCompanionCreature } from './companionBestiary'
import { companionSourceRule } from './companionRules'
import {
  applyUndeadThralls,
  type CreationKind,
  getCreatedCompanionKind,
  getCreatedCompanionLimit,
  getUndeadThralls,
} from './createdCompanionRules'
import { getEffectiveClassChoiceFeatureRoutes } from './effectiveClassChoiceFeatures'
import {
  applyFamiliarBenefits,
  getFamiliarBenefits,
  getFamiliarCastingChoices,
  matchesFamiliarForm,
  withFamiliarAttackRule,
} from './familiarCompanionRules'
import { getFeatureOptionSelectionStates } from './featureOptionSelections'
import type { ClassFixedSpellStatus } from './optionalClassFixedSpells'
import { getSummonCastingAssumptions, getSummonCastingBenefit } from './summonCompanionCasting'
import {
  getCompanionSummonForms,
  isCompanionSummon,
  projectCompanionSummon,
} from './summonCompanionForms'

type RouteKind =
  | 'familiar'
  | 'battleFamiliar'
  | 'legacySteed'
  | 'greaterSteed'
  | 'revisedSteed'
  | 'servant'
  | 'homunculus'
  | CreationKind
  | 'simulacrum'
  | 'summon'

const routeKinds: Readonly<Record<string, RouteKind | undefined>> = {
  'battle familiar|au': 'battleFamiliar',
  'find familiar|phb': 'familiar',
  'find familiar|xphb': 'familiar',
  'find steed|phb': 'legacySteed',
  'find steed|xphb': 'revisedSteed',
  'find greater steed|xge': 'greaterSteed',
  'homunculus servant|efa': 'servant',
  'create homunculus|xge': 'homunculus',
  'simulacrum|phb': 'simulacrum',
  'simulacrum|xphb': 'simulacrum',
}

interface SpellSheetRoute {
  id: string
  spell: Spell5e
  kind: RouteKind
  profileId: string
  label: string
  levels: number[]
  casting?: { spellAttackBonus: number | null; spellSaveDC: number | null }
  chain?: boolean
  invocationRules?: NonNullable<Creature5e['trait']>
  investment?: boolean
  familiar?: ReturnType<typeof getFamiliarBenefits>
  mascot?: ReturnType<typeof getFamiliarBenefits>['mascots'][number]
  castModes?: { mode: NonNullable<CompanionSpellSetup['castMode']>; levels: number[] }[]
  templateForms?: ReturnType<typeof getCompanionSummonForms>
  summonBenefit?: ReturnType<typeof getSummonCastingBenefit>
  featureCastNote?: string
  undeadThralls?: ReturnType<typeof getUndeadThralls>
}

export function companionSpellRouteId(spell: CompanionCreatureReference, profileId: string) {
  return JSON.stringify([getSpellReferenceKey(spell.name, spell.source), profileId])
}

const opportunitiesByCalculation = new WeakMap<
  CharacterCalculationContext,
  readonly SpellSheetRoute[]
>()

export function getCompanionSpellSheetOpportunities(calculation: CharacterCalculationContext) {
  const previous = opportunitiesByCalculation.get(calculation)
  if (previous) return previous
  const opportunities = resolveCompanionSpellSheetOpportunities(calculation)
  opportunitiesByCalculation.set(calculation, opportunities)
  return opportunities
}

function resolveCompanionSpellSheetOpportunities(calculation: CharacterCalculationContext) {
  const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
  const routes = new Map<string, SpellSheetRoute>()
  const earnedThralls = getUndeadThralls(calculation)
  const familiar = getFamiliarBenefits(calculation.character, calculation.lookups.primary)
  const pools = (['shared', 'pact'] as const).map((mode) => ({
    mode,
    levels: Object.entries(calculation.classCasting.slots[mode]).flatMap(([level, slot]) =>
      slot?.max ? [Number(level)] : [],
    ),
  }))
  const slotLevels = pools.flatMap(({ levels }) => levels)
  const featSelectionStates = getFeatureOptionSelectionStates(
    calculation.character,
    calculation.classChoices.classes,
    catalogs,
  )
  const chainTargets = new Set(
    getEffectiveClassChoiceFeatureRoutes(
      calculation.character,
      catalogs,
      calculation.classChoices.prerequisites,
    ).selectedOptions.flatMap(({ selection, option }) =>
      normalizeOwnerIdentity(selection.className) === 'warlock' &&
      ['phb', 'xphb'].includes(normalizeOwnerIdentity(selection.classSource)) &&
      option.entityType === 'optionalFeature' &&
      normalizeOwnerIdentity(option.name) === 'pact of the chain' &&
      normalizeOwnerIdentity(option.source) === normalizeOwnerIdentity(selection.classSource) &&
      !option.ref
        ? [getClassChoiceFeatureId(selection, option)]
        : [],
    ),
  )
  function add(
    reference: string,
    profileId: string,
    label: string,
    maximum: number,
    casting?: SpellSheetRoute['casting'],
    mayUseSlots = true,
    authority?: {
      chain?: boolean
      featCast?: boolean
      mascot?: SpellSheetRoute['mascot']
      owner?: CharacterClassEntry
      fixed?: ClassFixedSpellStatus
      featureCastNote?: string
    },
  ) {
    const key = getSpellReferenceKey(reference)
    const creation = getCreatedCompanionKind(key)
    const kind = routeKinds[key] ?? creation ?? (isCompanionSummon(key) ? 'summon' : undefined)
    if (!kind) return
    const currentSpells = catalogs?.spells?.filter(
      (spell) => getSpellReferenceKey(spell.name, spell.source) === key,
    )
    const spells =
      authority?.mascot &&
      !currentSpells?.length &&
      permitsClassRuleSource(calculation.character, 'PHB')
        ? Object.values(calculation.lookups.raw.spellsByKey ?? {}).filter(
            (spell) => getSpellReferenceKey(spell.name, spell.source) === key,
          )
        : currentSpells
    if (
      spells?.length !== 1 ||
      spells[0].level > maximum ||
      spells[0].sourceIdentityConflict ||
      '_copy' in spells[0]
    )
      return
    const [spell] = spells
    const undeadThralls = creation || kind === 'summon' ? earnedThralls : undefined
    const createdMode =
      creation === 'createUndead' ||
      creation === 'createMagen' ||
      (creation === 'animateDead' &&
        undeadThralls?.revised &&
        authority?.owner === undeadThralls.wizard)
    const id = companionSpellRouteId(spell, profileId)
    const chain = kind === 'familiar' && !!authority?.chain
    const chainSource = spell.source === 'XPHB' ? 'XPHB' : 'PHB'
    const chainDeclarations = chain
      ? catalogs?.optionalFeatures?.filter(
          (feature) =>
            feature.name === 'Pact of the Chain' &&
            feature.source === chainSource &&
            !feature.sourceIdentityConflict &&
            !('_copy' in feature),
        )
      : undefined
    const investments = chain
      ? featSelectionStates.flatMap(({ details, owner }) =>
          owner?.name === 'Warlock' && owner.source === chainSource
            ? details.filter(
                (row) =>
                  row.available &&
                  row.name === 'Investment of the Chain Master' &&
                  row.source === (chainSource === 'PHB' ? 'TCE' : 'XPHB'),
              )
            : [],
        )
      : []
    const investment = investments.length === 1 ? investments[0] : undefined
    const templateForms =
      kind === 'summon' || kind === 'battleFamiliar'
        ? getCompanionSummonForms(spell, catalogs?.creatures)
        : undefined
    const summonBenefit =
      kind === 'summon' && authority?.owner
        ? getSummonCastingBenefit(spell, authority.owner, calculation, authority.fixed)
        : undefined
    const castModes =
      kind === 'battleFamiliar' || kind === 'summon' || createdMode
        ? [
            ...(authority?.featCast || summonBenefit?.free || authority?.featureCastNote
              ? [{ mode: 'feature' as const, levels: [spell.level] }]
              : []),
            ...(mayUseSlots
              ? pools
                  .map(({ mode, levels }) => ({
                    mode,
                    levels: levels.filter((level) => level >= spell.level),
                  }))
                  .filter(({ levels }) => levels.length)
              : []),
          ]
        : undefined
    if ((kind === 'battleFamiliar' || kind === 'summon' || createdMode) && !castModes?.length)
      return
    const invocationRules = chain
      ? [
          ...(chainDeclarations?.length === 1 && chainDeclarations[0].entries?.length
            ? [
                companionSourceRule(
                  'Pact of the Chain',
                  chainDeclarations[0].entries,
                  `{@optfeature Pact of the Chain|${chainDeclarations[0].source}}`,
                ),
              ]
            : []),
          ...(investment
            ? [
                companionSourceRule(
                  investment.name,
                  investment.entries,
                  `{@optfeature ${investment.name}|${investment.source}}`,
                ),
              ]
            : []),
        ]
      : undefined
    if (!routes.has(id) || (chain && !routes.get(id)?.chain))
      routes.set(id, {
        id,
        spell,
        kind,
        profileId,
        label: summonBenefit?.name ?? label,
        levels: [
          ...new Set(
            castModes
              ? castModes.flatMap(({ levels }) => levels)
              : [
                  spell.level,
                  ...(mayUseSlots ? slotLevels.filter((level) => level >= spell.level) : []),
                ],
          ),
        ].sort((a, b) => a - b),
        casting,
        chain,
        invocationRules,
        investment: !!investment,
        familiar: kind === 'familiar' || kind === 'battleFamiliar' ? familiar : undefined,
        mascot: authority?.mascot,
        castModes,
        templateForms,
        summonBenefit,
        featureCastNote: authority?.featureCastNote,
        undeadThralls,
      })
  }
  for (const detail of calculation.classCasting.details) {
    const profile = calculation.character.spells.spellProfiles.find(
      ({ id }) => id === detail.profileId,
    )
    const entry = calculation.character.classProgression.find(
      ({ name, source }) => name === detail.className && source === detail.classSource,
    )
    const ownFixed = calculation.fixedClassSpellStatuses.filter(
      ({ owner, active }) =>
        active &&
        owner[1].toLowerCase() === detail.className.toLowerCase() &&
        owner[2].toLowerCase() === detail.classSource?.toLowerCase(),
    )
    for (const status of ownFixed) {
      if (status.target === classicUndeadThrallsTarget && !status.prepared) continue
      const chain = chainTargets.has(status.target)
      add(
        status.reference,
        detail.profileId,
        status.featureName,
        detail.maxSpellLevel,
        detail,
        !status.castOnly,
        {
          chain,
          owner: entry,
          fixed: status,
          featureCastNote:
            status.target === revisedUndeadThrallsTarget ? status.castingNote : undefined,
        },
      )
    }
    if (!profile) continue
    const spellContext = calculation.classChoices.spellContext
    if (!entry || !spellContext) continue
    const bookCaster =
      getClassSpellProfilePolicy(entry, catalogs?.classCastingSources).mode === 'spellbook'
    const requiresPreparation =
      detail.isPreparedCaster && !detail.isLevelOnlyPreparedCaster && !profile.alwaysPrepared
    const prepared = new Set(
      [...profile.preparedSpells, ...(profile.alwaysPreparedSpells ?? [])].map((reference) =>
        getSpellReferenceKey(reference),
      ),
    )
    for (const reference of [
      ...profile.preparedSpells,
      ...(profile.alwaysPreparedSpells ?? []),
      ...profile.spellsKnown,
    ]) {
      const spell = catalogs?.spells?.find(
        ({ name, source }) =>
          getSpellReferenceKey(name, source) === getSpellReferenceKey(reference),
      )
      const key = getSpellReferenceKey(reference)
      const summon = isCompanionSummon(key)
      const creation = getCreatedCompanionKind(key)
      const managed = summon || creation === 'createUndead' || creation === 'createMagen'
      if (
        managed &&
        hasActiveMysticArcanum(calculation.managedClassSpellStatuses, reference, profile)
      ) {
        const [arcanumNote] = getManagedSpellCastingNotes(
          calculation.managedClassSpellStatuses,
          reference,
          profile,
        )
        if (arcanumNote)
          add(reference, detail.profileId, 'Mystic Arcanum', 9, detail, false, {
            featureCastNote: arcanumNote,
          })
        continue
      }
      const slotCast = !requiresPreparation || prepared.has(key)
      const bookRitual = !!spell && bookCaster && isRitualSpell(spell)
      if (
        spell &&
        (slotCast || bookRitual) &&
        ((managed &&
          getActiveManagedClassSpellStatuses(
            calculation.managedClassSpellStatuses,
            reference,
            profile,
          ).length > 0) ||
          hasCurrentClassSpellListRoute(calculation.character, entry, spell, spellContext))
      ) {
        add(reference, detail.profileId, profile.label, detail.maxSpellLevel, detail, slotCast, {
          owner: entry,
        })
      }
    }
  }
  for (const { profile, detail, spellUses } of calculation.featCastings) {
    for (const use of spellUses) {
      const summon = isCompanionSummon(getSpellReferenceKey(use.reference))
      if (!use.conditional && !(summon && use.ritualOnly))
        add(
          use.reference,
          profile.id,
          profile.label,
          summon ? 9 : 2,
          detail,
          !!use.allowsSpellSlots,
          {
            featCast: true,
            featureCastNote: summon ? use.note : undefined,
          },
        )
    }
  }
  for (const mascot of familiar.mascots)
    add('Find Familiar|PHB', mascot.profileId, 'Strixhaven Mascot (ritual)', 1, undefined, false, {
      mascot,
    })
  return [...routes.values()]
}

export function getCompanionSpellSheetRoutes(calculation: CharacterCalculationContext) {
  return getCompanionSpellSheetOpportunities(calculation).filter(
    ({ kind, templateForms }) =>
      (kind !== 'summon' && kind !== 'battleFamiliar') || !!templateForms?.length,
  )
}

export function hasCompanionSpellForm(
  route: SpellSheetRoute,
  calculation: CharacterCalculationContext,
  creatures = calculation.lookups.primary.classChoiceFeatureCatalogs?.creatures,
) {
  if (route.kind === 'summon' || route.kind === 'battleFamiliar') {
    return (
      !!route.templateForms?.length ||
      (creatures !== calculation.lookups.primary.classChoiceFeatureCatalogs?.creatures &&
        getCompanionSummonForms(route.spell, creatures).length > 0)
    )
  }
  if (route.mascot?.forms.length === 0) return false
  return !!creatures?.some(
    (creature) =>
      isCompanionSpellForm(route, creature) &&
      resolveCompanionCreature(creature, creatures) === creature &&
      (route.kind !== 'simulacrum' || captureCompanionSnapshot(creature) !== undefined),
  )
}

export function companionSpellBondKind(spell: CompanionCreatureReference) {
  const key = getSpellReferenceKey(spell.name, spell.source)
  const kind = isCompanionSummon(key) ? 'summon' : (routeKinds[key] ?? getCreatedCompanionKind(key))
  return kind === 'legacySteed' || kind === 'greaterSteed' ? 'legacySteed' : kind
}

export function uniqueCompanionSpellBond(spell: CompanionCreatureReference) {
  const bond = companionSpellBondKind(spell)
  return getCreatedCompanionKind(getSpellReferenceKey(spell.name, spell.source)) ||
    bond === 'summon'
    ? undefined
    : bond
}

export function companionSpellFixedForm(
  route: SpellSheetRoute,
): CompanionCreatureReference | undefined {
  if (route.kind === 'revisedSteed') return { name: 'Otherworldly Steed', source: 'XPHB' }
  if (route.kind === 'servant') return { name: 'Homunculus Servant', source: 'EFA' }
  if (route.kind === 'homunculus') return { name: 'Homunculus', source: 'MM' }
}

export function companionSpellUsesSpirit(route: SpellSheetRoute) {
  return ![
    'servant',
    'homunculus',
    'animateDead',
    'createUndead',
    'createMagen',
    'simulacrum',
    'summon',
  ].includes(route.kind)
}

function effectiveCreationLevel(
  route: SpellSheetRoute,
  { level, undeadUpcast }: Pick<CompanionSpellSetup, 'level' | 'undeadUpcast'>,
) {
  return route.kind === 'animateDead' && route.undeadThralls?.revised && undeadUpcast && level < 9
    ? level + 1
    : level
}

export function getCompanionFormLimit(
  route: SpellSheetRoute,
  setup: Pick<CompanionSpellSetup, 'level' | 'undeadUpcast'>,
  form?: CompanionCreatureReference,
) {
  const kind = getCreatedCompanionKind(getSpellReferenceKey(route.spell.name, route.spell.source))
  if (!kind) return 0
  return getCreatedCompanionLimit(
    kind,
    route.spell,
    effectiveCreationLevel(route, setup),
    form,
    route.undeadThralls,
  )
}

export function isCompanionSpellForm(
  route: SpellSheetRoute,
  creature: Creature5e,
  setup?: CompanionSpellSetup,
) {
  if (route.kind === 'createUndead' || route.kind === 'createMagen') {
    if (route.kind === 'createMagen' && getCreatureChallengeRatingValue(creature.cr) === null)
      return false
    return setup
      ? getCompanionFormLimit(route, setup, creature) > 0
      : route.levels.some((level) => getCompanionFormLimit(route, { level }, creature) > 0)
  }
  if (route.kind === 'simulacrum') {
    const type = typeof creature.type === 'string' ? creature.type : creature.type?.type
    return (type === 'beast' || type === 'humanoid') && typeof creature.hp?.average === 'number'
  }
  const fixed = companionSpellFixedForm(route)
  if (fixed) return creature.name === fixed.name && creature.source === fixed.source
  if (route.kind === 'revisedSteed' || route.kind === 'servant' || route.kind === 'homunculus')
    return false
  if (isDeclaredCompanionForm(route.spell, creature)) return true
  if (
    route.kind === 'familiar' &&
    (matchesFamiliarForm(creature, route.mascot?.forms ?? []) ||
      (route.spell.source === 'XPHB' &&
        matchesFamiliarForm(creature, route.familiar?.necromancer?.forms ?? [])))
  )
    return true
  return (
    route.kind === 'familiar' &&
    !!route.chain &&
    isPactOfTheChainFamiliarForm(route.spell.source === 'XPHB', creature)
  )
}

export function isPactOfTheChainFamiliarForm(revised: boolean, creature: Creature5e) {
  const name = creature.name.toLowerCase()
  const options = ['imp', 'pseudodragon', 'quasit', 'sprite']
  if (revised) options.push('skeleton', 'slaad tadpole', 'sphinx of wonder', 'venomous snake')
  return options.includes(name) && creature.source === (revised ? 'XMM' : 'MM')
}

export function isDeclaredCompanionForm(spell: Spell5e, creature: Creature5e) {
  const declaration = spell.entries?.find(
    (entry): entry is string => typeof entry === 'string' && /\{@creature /u.test(entry),
  )
  const printedOptions = [
    ...(declaration?.matchAll(/\{@creature ([^{}|]+)(?:\|([^{}|]+))?(?:\|[^{}]+)?\}/giu) ?? []),
  ]
  if (
    printedOptions.some(
      ([, name, source]) =>
        getSpellReferenceKey(name, source || 'MM') ===
        getSpellReferenceKey(creature.name, creature.source),
    )
  )
    return true
  if (
    getSpellReferenceKey(spell.name, spell.source) !== 'find familiar|xphb' ||
    !declaration?.includes('miscellaneous=!swarm')
  )
    return false
  const type = typeof creature.type === 'string' ? creature.type : creature.type?.type
  return (
    type === 'beast' &&
    !(typeof creature.type === 'object' && creature.type.swarmSize) &&
    String(typeof creature.cr === 'object' ? creature.cr.cr : creature.cr) === '0'
  )
}

export function withoutFamiliarAttacks(rules: Creature5e['action']) {
  return rules?.filter(
    (rule) =>
      rule.name?.toLowerCase() !== 'multiattack' &&
      !/\{@(?:atk|atkr|hit|hitYourSpellAttack)\b/u.test(JSON.stringify(rule.entries ?? [])),
  )
}

function getCompanionSpellSetup(
  setup: CompanionSpellSetup | undefined,
  calculation: CharacterCalculationContext | undefined,
) {
  if (!setup || !calculation) return
  const route = getCompanionSpellSheetRoutes(calculation).find(
    ({ id }) => id === companionSpellRouteId(setup.spell, setup.profileId),
  )
  if (!route?.levels.includes(setup.level)) return
  if (
    route.castModes &&
    !route.castModes.some(
      ({ mode, levels }) =>
        (mode === setup.castMode || (route.kind === 'animateDead' && !setup.castMode)) &&
        levels.includes(setup.level),
    )
  )
    return
  if (
    !route.castModes &&
    setup.castMode &&
    (route.kind !== 'animateDead' ||
      setup.castMode === 'feature' ||
      !calculation.classCasting.slots[setup.castMode][setup.level]?.max)
  )
    return
  if ((route.kind === 'battleFamiliar') !== !!setup.battleForm) return
  if ((route.kind === 'summon') !== !!setup.summonForm) return
  if (setup.quantity !== undefined && route.kind !== 'animateDead' && route.kind !== 'createUndead')
    return
  if (
    setup.summonVariant &&
    !(route.summonBenefit?.spectral || route.summonBenefit?.withoutConcentration)
  )
    return
  if (
    setup.summonResistance &&
    !route.templateForms
      ?.find(({ label }) => label === setup.summonForm)
      ?.damageTypes?.includes(setup.summonResistance)
  )
    return
  if (companionSpellUsesSpirit(route) !== !!setup.spirit) return
  if (
    setup.spirit === 'undead' &&
    (route.kind !== 'familiar' || route.spell.source !== 'XPHB' || !route.familiar?.necromancer)
  )
    return
  return route
}

export function getCompanionFamiliarOptions(
  setup: CompanionSpellSetup,
  calculation: CharacterCalculationContext,
) {
  const route = getCompanionSpellSetup(setup, calculation)
  if (route?.kind !== 'familiar' || !route.familiar) return
  return {
    ...getFamiliarCastingChoices(route.familiar, route.spell),
    chainMovement: route.investment ? (['fly', 'swim'] as const) : undefined,
  }
}

export function withoutInheritedSimulacrum(spellcasting: Creature5e['spellcasting']) {
  function filterLists(value: unknown): unknown {
    if (Array.isArray(value))
      return value.filter((entry) => {
        const reference = typeof entry === 'string' ? entry : entry?.entry
        if (typeof reference !== 'string') return true
        const firstTag = splitInlineTagSegments(reference.trim())[0]?.tag
        return !(
          firstTag?.name === 'spell' && normalizeOwnerIdentity(firstTag.fields[0]) === 'simulacrum'
        )
      })
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, filterLists(entry)]),
      )
    return value
  }
  return spellcasting?.map((rule) =>
    rule && typeof rule === 'object'
      ? Object.fromEntries(
          Object.entries(rule).map(([key, value]) => [
            key,
            /^(?:constant|will|ritual|daily|rest|weekly|yearly|spells)$/u.test(key)
              ? filterLists(value)
              : value,
          ]),
        )
      : rule,
  )
}

export function resolveSpellCompanionSheet(
  companion: CharacterCustomCompanion,
  calculation: CharacterCalculationContext | undefined,
  creatures: readonly Creature5e[] | undefined,
) {
  const setup = companion.spellSetup
  const route = getCompanionSpellSetup(setup, calculation)
  if (!setup || !route || !calculation) return
  if (route.kind === 'summon') {
    if (companion.bestiary || setup.familiarOptions || setup.language) return
    const form = route.templateForms?.find(({ label }) => label === setup.summonForm)
    if (!form) return
    const assumptions = getSummonCastingAssumptions(
      route.spell,
      setup,
      route.summonBenefit,
      route.featureCastNote,
    )
    const creature = projectCompanionSummon(form, setup.level, {
      ...assumptions,
      resistance: setup.summonResistance,
    })
    return {
      creature: applyUndeadThralls(
        {
          ...creature,
          trait: [
            ...(creature.trait ?? []),
            ...assumptions.rules,
            companionSourceRule(`${route.spell.name} · ${route.spell.source}`, route.spell.entries),
          ],
        },
        route.spell,
        setup,
        calculation,
        route.undeadThralls?.revised ? route.undeadThralls : undefined,
      ),
      casting: route.casting,
      startingTemporaryHp: assumptions.temporaryHp,
    }
  }
  const battle = route.kind === 'battleFamiliar'
  const battleForm = battle && route.templateForms?.find(({ label }) => label === setup.battleForm)
  const base =
    route.kind === 'simulacrum'
      ? companion.snapshot
      : battle
        ? battleForm
          ? projectCompanionSummon(battleForm, setup.level)
          : undefined
        : resolveCompanionCreature(companionSpellFixedForm(route) ?? companion.bestiary, creatures)
  if (!base || (!battle && !isCompanionSpellForm(route, base, setup))) return
  const quantityLimit = getCompanionFormLimit(route, setup, base)
  const magenChallenge =
    route.kind === 'createMagen' ? getCreatureChallengeRatingValue(base.cr) : null
  if (route.kind === 'createMagen' && magenChallenge === null) return
  if (setup.quantity !== undefined && setup.quantity > quantityLimit) return
  const { level, spirit } = setup
  const effectiveLevel = effectiveCreationLevel(route, setup)
  const revisedSteed = route.kind === 'revisedSteed'
  const servant = route.kind === 'servant'
  const legacySteed = route.kind === 'legacySteed' || route.kind === 'greaterSteed'
  const damageType =
    spirit === 'celestial' ? 'Radiant' : spirit === 'fiend' ? 'Necrotic' : 'Psychic'
  const resolveLevel = (entry: unknown) =>
    typeof entry === 'string'
      ? entry
          .replace(/\bsummonSpellLevel\b/gu, String(level))
          .replace(/Radiant \(Celestial\), Psychic \(Fey\), or Necrotic \(Fiend\)/u, damageType)
      : entry
  const copy = (rules: Creature5e['action']) =>
    rules?.map((rule) => ({ ...rule, entries: rule.entries?.map(resolveLevel) }))
  function replaceWithWarlockSaveDC(entries: unknown): unknown {
    const dc = route?.investment && route.casting?.spellSaveDC
    if (typeof dc !== 'number') return entries
    if (typeof entries === 'string')
      return entries.replace(/\{@dc \d+(?:\|[^}]+)?\}/gu, `{@dc ${dc}}`)
    if (Array.isArray(entries)) return entries.map(replaceWithWarlockSaveDC)
    if (entries && typeof entries === 'object')
      return Object.fromEntries(
        Object.entries(entries).map(([key, value]) => [key, replaceWithWarlockSaveDC(value)]),
      )
    return entries
  }
  const necromancer = route.spell.source === 'XPHB' ? route.familiar?.necromancer : undefined
  const undeadForm = !!necromancer && matchesFamiliarForm(base, necromancer.forms)
  const mascotForm = !!route.mascot && matchesFamiliarForm(base, route.mascot.forms)
  const restrictAttacks = route.kind === 'familiar' && !(route.chain || necromancer || mascotForm)
  const movement = route.investment && setup.familiarOptions?.chainMovement
  const originalSpeed = movement ? base.speed?.[movement] : undefined
  const originalFeet =
    typeof originalSpeed === 'number'
      ? originalSpeed
      : originalSpeed &&
          typeof originalSpeed === 'object' &&
          'number' in originalSpeed &&
          typeof originalSpeed.number === 'number'
        ? originalSpeed.number
        : 0
  const creature: Creature5e = {
    ...base,
    ...(spirit && { type: undeadForm ? 'undead' : spirit }),
    ...(movement && originalFeet < 40 && { speed: { ...base.speed, [movement]: 40 } }),
    ...(legacySteed && {
      int: Math.max(6, base.int ?? 6),
      ...(setup.language && { languages: [...(base.languages ?? []), setup.language] }),
    }),
    ...(revisedSteed && {
      ac: [10 + level],
      hp: { average: 5 + 10 * level, formula: `${level}d10` },
      speed: level >= 4 ? { ...base.speed, fly: 60 } : { ...base.speed, fly: undefined },
    }),
    ...(servant && { hp: { average: 5 + 5 * level, formula: `${level}d4` } }),
    ...(route.kind === 'simulacrum' &&
      base.hp?.average !== undefined && {
        hp: { average: Math.floor(base.hp.average / 2) },
        type: 'construct',
        ...(route.spell.source === 'XPHB' && {
          spellcasting: withoutInheritedSimulacrum(base.spellcasting),
        }),
      }),
    action: copy(restrictAttacks ? withoutFamiliarAttacks(base.action) : base.action),
    ...(restrictAttacks && { bonus: copy(withoutFamiliarAttacks(base.bonus)) }),
    ...(revisedSteed && {
      bonus: copy(
        base.bonus?.filter((rule) => rule.name?.toLowerCase().includes(`(${spirit} only;`)),
      ),
    }),
    reaction: copy(restrictAttacks ? withoutFamiliarAttacks(base.reaction) : base.reaction),
    trait: [
      ...(base.trait ?? []),
      companionSourceRule(`${route.spell.name} · ${route.spell.source}`, [
        ...(route.kind === 'animateDead' ||
        route.kind === 'createUndead' ||
        route.kind === 'createMagen'
          ? [
              `Cast at level ${level}${effectiveLevel !== level ? ` (effective level ${effectiveLevel})` : ''}.`,
              ...(route.kind === 'createMagen'
                ? []
                : [`Creatures of this form represented by this sheet: ${setup.quantity ?? 1}.`]),
            ]
          : []),
        ...(magenChallenge !== null
          ? [`Caster cost for this form: ${Math.max(1, magenChallenge)} maximum Hit Points.`]
          : []),
        ...(route.featureCastNote && setup.castMode === 'feature' ? [route.featureCastNote] : []),
        ...(route.kind === 'familiar' && !restrictAttacks
          ? (route.spell.entries?.map((entry) => withFamiliarAttackRule(entry)) ?? [])
          : (route.spell.entries ?? [])),
        ...(route.spell.entriesHigherLevel ?? []),
      ]),
      ...(route.invocationRules ?? []),
      ...(mascotForm && route.mascot
        ? [
            companionSourceRule(
              route.mascot.rule.name,
              route.mascot.rule.entries,
              '{@feat Strixhaven Mascot|SCC}',
            ),
          ]
        : []),
      ...(necromancer
        ? [companionSourceRule(necromancer.rule.name, necromancer.rule.entries)]
        : []),
    ],
  }
  const projected = route.investment
    ? (Object.fromEntries(
        Object.entries(creature).map(([key, value]) => [
          key,
          ['action', 'bonus', 'reaction', 'trait', 'spellcasting'].includes(key)
            ? replaceWithWarlockSaveDC(value)
            : value,
        ]),
      ) as Creature5e)
    : creature
  return {
    creature: route.familiar
      ? applyFamiliarBenefits(
          projected,
          setup,
          calculation.character,
          route.familiar,
          route.casting?.spellSaveDC,
        )
      : applyUndeadThralls(projected, route.spell, setup, calculation, route.undeadThralls),
    casting: route.casting,
    spellLevelBond: servant ? level : battle ? Math.floor(level / 2) : undefined,
    representedCreatures: quantityLimit ? (setup.quantity ?? 1) : undefined,
  }
}

export function captureCompanionSnapshot(creature: Creature5e): CompanionSnapshot | undefined {
  if (creature.hp?.average === undefined) return
  const {
    name,
    source,
    size,
    pb,
    ac,
    speed,
    str,
    dex,
    con,
    int,
    wis,
    cha,
    save,
    saveProficiencies,
    skill,
    skillProficiencies,
    passive,
    alignment,
    senses,
    languages,
    immune,
    resist,
    vulnerable,
    conditionImmune,
    trait,
    action,
    bonus,
    reaction,
    legendary,
    mythic,
    spellcasting,
  } = creature
  const snapshot = companionSnapshotSchema.safeParse({
    name,
    source,
    size,
    pb: typeof pb === 'number' ? pb : undefined,
    ac,
    speed,
    str,
    dex,
    con,
    int,
    wis,
    cha,
    save,
    saveProficiencies,
    skill,
    skillProficiencies,
    passive,
    alignment,
    senses,
    languages,
    immune,
    resist,
    vulnerable,
    conditionImmune,
    trait,
    action,
    bonus,
    reaction,
    legendary,
    mythic,
    spellcasting,
    hp: { average: creature.hp.average },
    cr: typeof creature.cr === 'object' ? creature.cr.cr : creature.cr,
    type: typeof creature.type === 'string' ? creature.type : creature.type?.type,
  })
  return snapshot.success ? snapshot.data : undefined
}
