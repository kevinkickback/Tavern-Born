import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import {
  type CompanionCreatureReference,
  type CompanionSnapshot,
  type CompanionSpellSetup,
  companionSnapshotSchema,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e, Spell5e } from '@/types/5etools'
import type { CharacterCustomCompanion } from '@/types/character'
import { hasCurrentClassSpellListRoute } from './classSpellAuthority'
import { resolveCompanionCreature } from './companionBestiary'
import { getFeatureOptionSelectionStates } from './featureOptionSelections'

type RouteKind =
  | 'familiar'
  | 'legacySteed'
  | 'greaterSteed'
  | 'revisedSteed'
  | 'servant'
  | 'homunculus'
  | 'animateDead'
  | 'simulacrum'

const routeKinds: Readonly<Record<string, RouteKind | undefined>> = {
  'find familiar|phb': 'familiar',
  'find familiar|xphb': 'familiar',
  'find steed|phb': 'legacySteed',
  'find steed|xphb': 'revisedSteed',
  'find greater steed|xge': 'greaterSteed',
  'homunculus servant|efa': 'servant',
  'create homunculus|xge': 'homunculus',
  'animate dead|phb': 'animateDead',
  'animate dead|xphb': 'animateDead',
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
}

export function companionSpellRouteId(spell: CompanionCreatureReference, profileId: string) {
  return JSON.stringify([getSpellReferenceKey(spell.name, spell.source), profileId])
}

export function getCompanionSpellSheetRoutes(calculation: CharacterCalculationContext) {
  const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
  const routes = new Map<string, SpellSheetRoute>()
  const slotLevels = [
    calculation.classCasting.slots.shared,
    calculation.classCasting.slots.pact,
  ].flatMap((pool) =>
    Object.entries(pool).flatMap(([level, slot]) => (slot?.max ? [Number(level)] : [])),
  )
  function add(
    reference: string,
    profileId: string,
    label: string,
    maximum: number,
    casting?: SpellSheetRoute['casting'],
    mayUseSlots = true,
  ) {
    const key = getSpellReferenceKey(reference)
    const kind = routeKinds[key]
    if (!kind) return
    const spells = catalogs?.spells?.filter(
      (spell) => getSpellReferenceKey(spell.name, spell.source) === key,
    )
    if (
      spells?.length !== 1 ||
      spells[0].level > maximum ||
      spells[0].sourceIdentityConflict ||
      '_copy' in spells[0]
    )
      return
    const [spell] = spells
    const id = companionSpellRouteId(spell, profileId)
    const chain = kind === 'familiar' && label === 'Pact of the Chain'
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
    const invocationRules = chain
      ? [
          ...(chainDeclarations?.length === 1 && chainDeclarations[0].entries?.length
            ? [{ name: 'Pact of the Chain', entries: chainDeclarations[0].entries }]
            : []),
          ...getFeatureOptionSelectionStates(
            calculation.character,
            calculation.classChoices.classes,
            catalogs,
          ).flatMap(({ details, owner }) =>
            owner?.name === 'Warlock' && owner.source === chainSource
              ? details
                  .filter((row) => row.available && row.name === 'Investment of the Chain Master')
                  .map(({ name, entries }) => ({ name, entries }))
              : [],
          ),
        ]
      : undefined
    if (!routes.has(id) || (chain && !routes.get(id)?.chain))
      routes.set(id, {
        id,
        spell,
        kind,
        profileId,
        label,
        levels: [
          ...new Set([
            spell.level,
            ...(mayUseSlots ? slotLevels.filter((level) => level >= spell.level) : []),
          ]),
        ].sort((a, b) => a - b),
        casting,
        chain,
        invocationRules,
      })
  }
  for (const detail of calculation.classCasting.details) {
    const profile = calculation.character.spells.spellProfiles.find(
      ({ id }) => id === detail.profileId,
    )
    const ownFixed = calculation.fixedClassSpellStatuses.filter(
      ({ owner, active }) =>
        active &&
        owner[1].toLowerCase() === detail.className.toLowerCase() &&
        owner[2].toLowerCase() === detail.classSource?.toLowerCase(),
    )
    for (const status of ownFixed)
      add(status.reference, detail.profileId, status.featureName, detail.maxSpellLevel, detail)
    if (!profile) continue
    const entry = calculation.character.classProgression.find(
      ({ name, source }) => name === detail.className && source === detail.classSource,
    )
    const spellContext = calculation.classChoices.spellContext
    if (!entry || !spellContext) continue
    for (const reference of [
      ...profile.preparedSpells,
      ...(profile.alwaysPreparedSpells ?? []),
      ...profile.spellsKnown,
    ]) {
      const spell = catalogs?.spells?.find(
        ({ name, source }) =>
          getSpellReferenceKey(name, source) === getSpellReferenceKey(reference),
      )
      // A known ritual remains a valid sheet source when switched out of daily preparation.
      if (
        spell &&
        hasCurrentClassSpellListRoute(calculation.character, entry, spell, spellContext)
      ) {
        add(reference, detail.profileId, profile.label, detail.maxSpellLevel, detail)
      }
    }
  }
  for (const { profile, detail, spellUses } of calculation.featCastings) {
    for (const use of spellUses)
      if (!use.conditional)
        add(use.reference, profile.id, profile.label, 2, detail, !!use.allowsSpellSlots)
  }
  return [...routes.values()]
}

export function companionSpellBondKind(spell: CompanionCreatureReference) {
  const kind = routeKinds[getSpellReferenceKey(spell.name, spell.source)]
  return kind === 'legacySteed' || kind === 'greaterSteed' ? 'legacySteed' : kind
}

export function companionSpellFixedForm(
  route: SpellSheetRoute,
): CompanionCreatureReference | undefined {
  if (route.kind === 'revisedSteed') return { name: 'Otherworldly Steed', source: 'XPHB' }
  if (route.kind === 'servant') return { name: 'Homunculus Servant', source: 'EFA' }
  if (route.kind === 'homunculus') return { name: 'Homunculus', source: 'MM' }
}

export function companionSpellUsesSpirit(route: SpellSheetRoute) {
  return !['servant', 'homunculus', 'animateDead', 'simulacrum'].includes(route.kind)
}

export function isCompanionSpellForm(route: SpellSheetRoute, creature: Creature5e) {
  if (route.kind === 'simulacrum') {
    const type = typeof creature.type === 'string' ? creature.type : creature.type?.type
    return (type === 'beast' || type === 'humanoid') && typeof creature.hp?.average === 'number'
  }
  const fixed = companionSpellFixedForm(route)
  if (fixed) return creature.name === fixed.name && creature.source === fixed.source
  if (route.kind === 'revisedSteed' || route.kind === 'servant' || route.kind === 'homunculus')
    return false
  if (isDeclaredCompanionForm(route.spell, creature)) return true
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
  if (companionSpellUsesSpirit(route) !== !!setup.spirit) return
  if (
    setup.quantity !== undefined &&
    (route.kind !== 'animateDead' || setup.quantity > 1 + (setup.level - route.spell.level) * 2)
  )
    return
  return route
}

export function resolveSpellCompanionSheet(
  companion: CharacterCustomCompanion,
  calculation: CharacterCalculationContext | undefined,
  creatures: readonly Creature5e[] | undefined,
) {
  const setup = companion.spellSetup
  const route = getCompanionSpellSetup(setup, calculation)
  if (!setup || !route) return
  const base =
    route.kind === 'simulacrum'
      ? companion.snapshot
      : resolveCompanionCreature(companionSpellFixedForm(route) ?? companion.bestiary, creatures)
  if (!base || !isCompanionSpellForm(route, base)) return
  const { level, spirit } = setup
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
  const restrictAttacks = route.kind === 'familiar' && !route.chain
  const creature: Creature5e = {
    ...base,
    ...(spirit && { type: spirit }),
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
      {
        name: `${route.spell.name} · ${route.spell.source}`,
        entries: [
          ...(route.kind === 'animateDead'
            ? [`This sheet represents ${setup.quantity ?? 1} creatures of this form.`]
            : []),
          ...(route.spell.entries ?? []),
          ...(route.spell.entriesHigherLevel ?? []),
        ],
      },
      ...(route.invocationRules ?? []),
    ],
  }
  return { creature, casting: route.casting, spellLevelBond: servant ? level : undefined }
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
