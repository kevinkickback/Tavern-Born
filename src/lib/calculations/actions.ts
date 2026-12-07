import {
  CLASSIC_WILD_SHAPE_TARGET,
  getClassicArchdruidWildShapeRule,
} from '@/lib/5etools/archdruidSource'
import { hasTceBattleReady } from '@/lib/5etools/battleSmithBattleReady'
import { getEffectiveSpellcastingClassData, getSelectedSubclassData } from '@/lib/5etools/classData'
import {
  decodeClassFeatureReference,
  decodeSubclassFeatureReference,
  getClassFeatureIdentity,
  getClassFeatureReferenceLevel,
  getSubclassFeatureIdentity,
  getSubclassFeatureReferenceLevel,
} from '@/lib/5etools/classFeatureIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import type { ResolvedRaceReference } from '@/lib/5etools/entityResolvers'
import { isInheritedFeatSpellPrinting } from '@/lib/5etools/inheritedFeatSpellRules'
import { getItemPropertyLabel, getItemPropertyUid } from '@/lib/5etools/itemProperties'
import { resolveItemReferences } from '@/lib/5etools/itemResolvers'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { getPsionicEntries } from '@/lib/5etools/psionicEntries'
import { resolvePsionic } from '@/lib/5etools/psionics'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { isStormAuraChoiceId, STORM_TARGETS } from '@/lib/5etools/stormAuraIdentity'
import { isRevisedInvocationSelection } from '@/lib/5etools/warlockInvocationCantripSource'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { formatRange } from '@/lib/calculations/spellUtils'
import {
  getCurrentWeaponProficiencies,
  isProficientWithWeapon,
} from '@/lib/calculations/weaponProficiency'
import {
  getClassChoiceFeatureId,
  getClassChoiceFeatureTarget,
  getClassChoiceOptionKey,
  getFeatureOwnerKey,
  getInvocationCantripLabel,
} from '@/lib/character/classChoiceIdentity'
import {
  type ClassChoiceFeatureCatalogs,
  resolveClassChoiceFeatureEntity,
  scopeClassChoiceFeatureCatalogs,
} from '@/lib/character/classChoiceOptions'
import { effectiveDeclaredEntries } from '@/lib/character/classFeatureActivityView'
import type { ClassicBackgroundFeatCasting } from '@/lib/character/classicBackgroundFeatSpells'
import { isDeclaredRevisedInvocationOption } from '@/lib/character/declaredInvocationPrerequisites'
import {
  type ClassChoicePrerequisiteContext,
  getEffectiveClassChoiceFeatureRoutes,
} from '@/lib/character/effectiveClassChoiceFeatures'
import { getCurrentEldritchAdepts } from '@/lib/character/eldritchAdept'
import { getCurrentFightingInitiates } from '@/lib/character/fightingInitiate'
import type { ManagedClassSpellStatus } from '@/lib/character/managedClassSpells'
import { getManeuverGrants } from '@/lib/character/maneuverGrants'
import { getCurrentMetamagicAdepts } from '@/lib/character/metamagicAdept'
import {
  createOptionalClassFeatureActivity,
  getActiveOptionalClassFeatureDeclarations,
} from '@/lib/character/optionalClassFeatureActivity'
import { optionalClassOwner } from '@/lib/character/optionalClassFeatureIdentity'
import type { ClassFixedSpellStatus } from '@/lib/character/optionalClassFixedSpells'
import {
  getOptionalFeatureFollowUp,
  resolveOptionalFeatureFollowUp,
} from '@/lib/character/optionalFeatureChoices'
import { getPactWeaponProjections } from '@/lib/character/pactWeapons'
import {
  findRevisedWeaponMasterChoice,
  getRevisedFeatWeaponMasteries,
} from '@/lib/character/revisedWeaponMaster'
import {
  getClassicPassiveInvocationName,
  isBladeDependentInvocation,
  isPactBladeOption,
} from '@/lib/character/warlockInvocationSource'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import { renderEntriesToText } from '@/lib/entryText'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import type {
  Class5e,
  ClassFeature,
  ClassFeatureReference,
  Feat5e,
  Item5e,
  ItemPropertyReference,
  OptionalFeatureLike,
  Race5e,
  Spell5e,
  SubclassFeatureReference,
} from '@/types/5etools'
import type { CharacterAction } from '@/types/actions'
import type {
  AbilityScores,
  Character,
  Equipment,
  Feat,
  OptionalClassFeatureOwner,
  SpellProfile,
} from '@/types/character'
import type { CharacterEffect } from '@/types/effects'
import type { AbilityName } from './abilityScores'
import { type EffectResolutionContext, resolveNumericEffect } from './effects'
import { getFeatureActionGroupId } from './featureActionGroups'
import { getItemTypeCodes, isMagicWeaponPrinting } from './itemClassification'
import {
  getFixedClassSpellCastingNotes,
  getManagedSpellCastingNotes,
  hasActiveMysticArcanum,
} from './managedSpellCasting'
import { getEffectiveRaceSize } from './raceUtils'
import { isLevelOnlyPreparedCaster, isPreparedCaster } from './spellProfiles.casting'
import { toClassProfileId } from './spellProfiles.constants'
import { ensureSpellProfiles } from './spellProfiles.profiles'
import { isStoneGiantKeenness } from './stoneGiantFeat'
import { deriveStormAuraActions } from './stormAuraActions'

function isWeapon(item: Equipment): boolean {
  return (
    !!item.dmg1 ||
    !!item.weaponCategory ||
    getItemTypeCodes(item.type).some((code) => code === 'M' || code === 'R')
  )
}

function parseMasteryReference(reference: string): { name: string; source?: string } | null {
  const [namePart, sourcePart] = reference.split('|')
  const name = namePart?.trim()
  if (!name) return null
  return { name, source: sourcePart?.trim() || undefined }
}

export interface WeaponActionProjectionContext {
  abilityModifiers: Record<AbilityName, number>
  abilityScores?: AbilityScores
  race?: Race5e
  raceResolution?: ResolvedRaceReference
  proficiencyBonus: number
  itemLookup?: ReadonlyMap<string, Item5e>
  propertyLookup?: Readonly<Record<string, string>>
  classChoiceFeatureCatalogs?: ClassChoiceFeatureCatalogs
  classChoicePrerequisites?: ClassChoicePrerequisiteContext
  effects?: readonly CharacterEffect[]
  effectContext?: EffectResolutionContext
}

export interface CharacterActionProjectionContext extends WeaponActionProjectionContext {
  featCastings?: readonly ClassicBackgroundFeatCasting[]
  featSpellTargetingNotes?: ReadonlyMap<string, readonly string[]>
  activeInheritedFeatKeys?: ReadonlySet<string>
  effectiveSpellProfiles?: readonly SpellProfile[]
  managedClassSpellStatuses?: readonly ManagedClassSpellStatus[]
  fixedClassSpellStatuses?: readonly ClassFixedSpellStatus[]
  spellsByKey?: Readonly<Record<string, Spell5e>>
  classes?: readonly Class5e[]
  availableClasses?: readonly Class5e[]
  /** Explicit available choice targets; raw text lookups never replenish this catalog. */
  feats?: readonly Feat5e[]
  classFeaturesByKey?: Readonly<Record<string, ClassFeature>>
  optionalFeaturesByKey?: Readonly<Record<string, unknown>>
  allowDeclaredFeatureAction?: (target: string, id: string, owner: string) => boolean
}

/** Whether an action belongs in action/attack-oriented UI and fixed-sheet projections. */
export function isActionSizedCharacterAction(action: CharacterAction): boolean {
  return (
    action.kind === 'action' ||
    action.kind === 'attack' ||
    action.kind === 'bonus-action' ||
    action.kind === 'reaction'
  )
}

function spellActionKind(unit: string | undefined): CharacterAction['kind'] {
  if (unit === 'action' || unit === 'Action' || unit === 'Magic Action') return 'action'
  if (unit === 'bonus' || unit === 'Bonus Action') return 'bonus-action'
  if (unit === 'reaction' || unit === 'Reaction') return 'reaction'
  return 'special'
}

const BONUS_ACTION_PATTERNS = [
  /\bas (?:a |an )?bonus action\b/i,
  /\b(?:can|may) (?:take|use) (?:a |one |your |this )?bonus action\b/i,
  /\buse (?:a |your )bonus action\b/i,
]

const REACTION_PATTERNS = [
  /\bas (?:a |an )?reaction\b/i,
  /\b(?:can|may) (?:take|use) (?:a |one |your |this )?reaction\b/i,
  /\buse (?:a |your )reaction\b/i,
]

const ACTION_PATTERNS = [
  /\bas (?:a |an )?(?:\w+ )?action\b/i,
  /\b(?:can|may) (?:take|use) (?:a |an |one |your |this )?(?:additional )?(?:\w+ )?action\b/i,
  /\buse (?:an |your )action\b/i,
  /\bwhen you take (?:the |an? )?(?:[\w-]+ )*action\b[^.]*\breplace (?:one|an)\b[^.]*\battack/i,
]

/** Classifies only rules text that explicitly grants an action-sized choice. */
export function inferRulesTextActionKind(
  description: string,
): Extract<CharacterAction['kind'], 'action' | 'bonus-action' | 'reaction'> | null {
  const normalized = description.replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  if (BONUS_ACTION_PATTERNS.some((pattern) => pattern.test(normalized))) return 'bonus-action'
  if (REACTION_PATTERNS.some((pattern) => pattern.test(normalized))) return 'reaction'
  if (ACTION_PATTERNS.some((pattern) => pattern.test(normalized))) return 'action'
  return null
}

/** Projects known spells from structured casting-time/range fields and preserves their rules text. */
export function deriveSpellActions(
  character: Character,
  spellsByKey: Readonly<Record<string, Spell5e>>,
  options: Pick<
    CharacterActionProjectionContext,
    | 'classes'
    | 'race'
    | 'raceResolution'
    | 'effectiveSpellProfiles'
    | 'managedClassSpellStatuses'
    | 'fixedClassSpellStatuses'
    | 'featCastings'
    | 'featSpellTargetingNotes'
  > = {},
): CharacterAction[] {
  const classesById = new Map<string, Class5e>()
  for (const classData of options.classes ?? []) {
    classesById.set(toClassProfileId(classData.name, classData.source), classData)
  }
  const profiles =
    options.effectiveSpellProfiles ??
    ensureSpellProfiles(character, undefined, options.race, {
      raceResolution: options.raceResolution,
    })

  const preparationRequiredByProfile = new Map<string, boolean>()
  for (const entry of getCharacterClassEntries(character)) {
    const classData = findClassReference(entry, classesById.values())
    const subclassData = getSelectedSubclassData(classData, entry)
    const effectiveClassData = getEffectiveSpellcastingClassData(classData, subclassData)
    if (!effectiveClassData?.spellcastingAbility) continue
    preparationRequiredByProfile.set(
      toClassProfileId(entry.name, entry.source),
      isPreparedCaster(effectiveClassData) && !isLevelOnlyPreparedCaster(effectiveClassData),
    )
  }

  const spellStates = new Map<
    string,
    {
      reference: string
      active: boolean
      ritualOnly: boolean
      featureKind?: CharacterAction['kind']
    }
  >()
  const spellKey = (reference: string) => {
    const spell = resolveSpellReference(reference, spellsByKey)
    return spell ? getSpellReferenceKey(spell.name, spell.source) : getSpellReferenceKey(reference)
  }
  const featUsesBySpell = new Map<
    string,
    Array<ClassicBackgroundFeatCasting['spellUses'][number] & { profileId: string; label: string }>
  >()
  for (const { profile, spellUses } of options.featCastings ?? []) {
    for (const use of spellUses) {
      const key = spellKey(use.reference)
      const uses = featUsesBySpell.get(key) ?? []
      uses.push({ ...use, profileId: profile.id, label: profile.label })
      featUsesBySpell.set(key, uses)
    }
  }
  const addSpell = (
    reference: string,
    active: boolean,
    featureKind?: CharacterAction['kind'],
    ritualOnly = false,
  ) => {
    if (!getSpellNameKey(reference)) return
    const key = featureKind ? `${spellKey(reference)}:feature:${featureKind}` : spellKey(reference)
    const existing = spellStates.get(key)
    if (!existing) {
      spellStates.set(key, { reference, active, featureKind, ritualOnly: active && ritualOnly })
    } else if (active) {
      existing.ritualOnly = (!existing.active || existing.ritualOnly) && ritualOnly
      existing.active = true
    }
  }
  for (const profile of profiles) {
    const preparedKeys = new Set(
      [...profile.preparedSpells, ...(profile.alwaysPreparedSpells ?? [])].map(spellKey),
    )
    const requiresPreparation = preparationRequiredByProfile.get(profile.id) ?? true
    for (const reference of profile.cantrips) addSpell(reference, true)
    for (const reference of profile.spellsKnown) {
      const featUse = featUsesBySpell
        .get(spellKey(reference))
        ?.find((use) => use.profileId === profile.id)
      addSpell(
        reference,
        !!profile.alwaysPrepared ||
          !!featUse ||
          !requiresPreparation ||
          preparedKeys.has(spellKey(reference)) ||
          hasActiveMysticArcanum(options.managedClassSpellStatuses ?? [], reference, profile),
        undefined,
        featUse?.ritualOnly,
      )
    }
    for (const reference of profile.preparedSpells) addSpell(reference, true)
  }
  for (const uses of featUsesBySpell.values()) {
    for (const use of uses) {
      if (use.conditional) addSpell(use.reference, false)
      else if (use.castOnly || use.castingTime) {
        const spell = resolveSpellReference(use.reference, spellsByKey)
        if (!spell) continue
        const baseKind = spellActionKind(spell.time[0]?.unit)
        const featureKind = use.ritualOnly
          ? 'special'
          : use.castingTime
            ? spellActionKind(use.castingTime)
            : baseKind
        addSpell(
          use.reference,
          true,
          featureKind === baseKind ? undefined : featureKind,
          use.ritualOnly,
        )
      }
    }
  }
  for (const status of options.fixedClassSpellStatuses ?? []) {
    if (!status.active || !status.castOnly) continue
    const spell = resolveSpellReference(status.reference, spellsByKey)
    if (!spell) continue
    const baseKind = spellActionKind(spell.time[0]?.unit)
    const override = status.castOnly.castingTime
    const kind = override ? spellActionKind(override) : baseKind
    addSpell(status.reference, true, kind === baseKind ? undefined : kind)
  }

  return [...spellStates.values()].flatMap(({ reference, active, featureKind, ritualOnly }) => {
    const spell = resolveSpellReference(reference, spellsByKey)
    if (!spell) return []
    const featUses = featUsesBySpell.get(spellKey(reference)) ?? []
    return [
      {
        id: `spell:${encodeURIComponent(`${spell.name}|${spell.source}`)}${featureKind ? `:feature:${featureKind}` : ''}`,
        name: spell.name,
        kind: featureKind ?? (ritualOnly ? 'special' : spellActionKind(spell.time[0]?.unit)),
        description: [
          ...getManagedSpellCastingNotes(options.managedClassSpellStatuses ?? [], reference),
          ...getFixedClassSpellCastingNotes(options.fixedClassSpellStatuses ?? [], reference),
          ...featUses.map(({ label, note }) => `${label}: ${note}`),
          ...(options.featSpellTargetingNotes?.get(spellKey(reference)) ?? []),
          renderEntriesToText([...(spell.entries ?? []), ...(spell.entriesHigherLevel ?? [])]),
        ]
          .filter(Boolean)
          .join('\n\n'),
        source: { kind: 'spell', name: spell.name, source: spell.source },
        active,
        inactiveReason: active
          ? undefined
          : featUses.some(({ conditional }) => conditional)
            ? 'Requires an inscribed rune'
            : 'Not prepared',
        range: formatRange(spell.range),
      } satisfies CharacterAction,
    ]
  })
}

type RulesTextActionContext = Pick<
  CharacterActionProjectionContext,
  | 'classes'
  | 'availableClasses'
  | 'classChoiceFeatureCatalogs'
  | 'classChoicePrerequisites'
  | 'feats'
  | 'activeInheritedFeatKeys'
  | 'classFeaturesByKey'
  | 'optionalFeaturesByKey'
  | 'allowDeclaredFeatureAction'
>

function rulesTextAction(
  id: string,
  name: string,
  description: string,
  source: CharacterAction['source'],
): CharacterAction[] {
  const kind = inferRulesTextActionKind(description)
  if (!kind) return []
  return [{ id, name, kind, description, source, active: true }]
}

function deriveStoredFeatureActions(character: Character): CharacterAction[] {
  return character.features
    .filter((feature) => !feature.id.startsWith('class-choice:'))
    .flatMap((feature) =>
      rulesTextAction(`feature:${feature.id}`, feature.name, feature.description, {
        kind: 'other',
        name: feature.name,
        source: feature.source,
        entityId: feature.id,
      }),
    )
}

function deriveFeatActions(
  character: Character,
  context: RulesTextActionContext,
): CharacterAction[] {
  const resolvedByKey = new Map(
    (context.feats ?? []).map((feat) => [getEntityLookupKey(feat.name, feat.source), feat]),
  )
  const selected: Feat[] = [
    ...character.feats,
    ...(character.specialFeats ?? []),
    ...(character.classFeatChoices ?? []).flatMap((choice) => choice.feats),
  ]
  const seen = new Set<string>()
  return selected.flatMap((feat) => {
    // The exact printing has a resolved action with its confirmed ability and current authority.
    if (isStoneGiantKeenness(feat)) return []
    if (
      isInheritedFeatSpellPrinting(feat.name, feat.source) &&
      !context.activeInheritedFeatKeys?.has(getFeatSelectionKey(feat))
    )
      return []
    const key = getEntityLookupKey(feat.name, feat.source)
    if (seen.has(key)) return []
    seen.add(key)
    const parsedDescription = renderEntriesToText(resolvedByKey.get(key)?.entries)
    return rulesTextAction(`feat:${feat.id}`, feat.name, parsedDescription || feat.description, {
      kind: 'feat',
      name: feat.name,
      source: feat.source,
      entityId: feat.id,
    })
  })
}

function deriveClassFeatureActions(
  character: Character,
  context: RulesTextActionContext,
): CharacterAction[] {
  const actions = new Map<string, CharacterAction>()
  const progression = getCharacterClassEntries(character)
  const classes = context.availableClasses ?? context.classes
  const unlimitedWildShape = getClassicArchdruidWildShapeRule(
    progression,
    classes,
    context.classChoiceFeatureCatalogs,
  )
  const activity = createOptionalClassFeatureActivity(character, context.classChoiceFeatureCatalogs)
  const routes = getEffectiveClassChoiceFeatureRoutes(
    character,
    context.classChoiceFeatureCatalogs,
    context.classChoicePrerequisites,
  )
  const addAction = (
    owner: string,
    target: string,
    feature: ClassFeature,
    source: CharacterAction['source'],
    entries = feature.entries ?? [],
  ) => {
    let description = renderEntriesToText(entries)
    if (target === CLASSIC_WILD_SHAPE_TARGET && unlimitedWildShape) {
      const projected = description.replace(
        /You can use this feature twice\. You regain expended uses when you finish a short or long rest\./i,
        unlimitedWildShape,
      )
      // Keep unfamiliar source wording while making its current limit explicit.
      description =
        projected === description
          ? `Archdruid overrides the base use limit and recovery below. ${unlimitedWildShape}\n\n${description}`
          : projected
    }
    const kind = inferRulesTextActionKind(description)
    if (!kind) return
    const id = getFeatureActionGroupId(owner, target, feature.entries ?? [])
    if (context.allowDeclaredFeatureAction?.(target, id, owner) === false) return
    if (!actions.has(id))
      actions.set(id, { id, name: feature.name, kind, description, source, active: true })
  }
  function collect(
    reference: ClassFeatureReference | SubclassFeatureReference,
    kind: 'class' | 'subclass',
    owner: string,
    currentLevel: number,
    actualOwner: OptionalClassFeatureOwner,
  ) {
    const feature = reference.feature
    const subclass = kind === 'subclass'
    const level = subclass
      ? getSubclassFeatureReferenceLevel(reference)
      : getClassFeatureReferenceLevel(reference)
    if (!feature || level === undefined || level > currentLevel) return
    const decoded = reference.ref?.trim()
      ? subclass
        ? decodeSubclassFeatureReference(reference.ref)
        : decodeClassFeatureReference(reference.ref)
      : {
          ...feature,
          ...Object.fromEntries(
            Object.entries(reference).filter(([, value]) => value !== undefined && value !== null),
          ),
          level,
          source: reference.source ?? feature.source,
        }
    const identity = subclass
      ? getSubclassFeatureIdentity(decoded)
      : getClassFeatureIdentity(decoded)
    if (!identity || STORM_TARGETS.has(identity)) return
    if (
      !activity.declared(
        actualOwner,
        identity,
        level,
        undefined,
        (reference as unknown as Record<string, unknown>).isClassFeatureVariant === true ||
          feature.isClassFeatureVariant === true,
      )
    )
      return
    const inheritedSource = subclass
      ? 'subclassSource' in decoded
        ? decoded.subclassSource
        : undefined
      : decoded.classSource
    const source = decoded.source?.trim() || inheritedSource?.trim() || 'PHB'
    const currentFeature = activity.currentOptionalFeature(actualOwner, identity) ?? feature
    addAction(
      owner,
      identity,
      currentFeature,
      {
        kind,
        name: feature.name,
        source,
      },
      effectiveDeclaredEntries(currentFeature.entries ?? [], activity, actualOwner, identity),
    )
  }
  for (const entry of progression) {
    const classData = findClassReference(entry, classes)
    if (!classData) continue
    const owner = getFeatureOwnerKey(classData.name, classData.source)
    for (const reference of classData.classFeatureRefs ?? []) {
      collect(reference, 'class', owner, entry.levels, optionalClassOwner(entry))
    }

    const subclass = getSelectedSubclassData(classData, entry)
    for (const reference of subclass?.subclassFeatureRefs ?? []) {
      collect(
        reference,
        'subclass',
        getFeatureOwnerKey(classData.name, classData.source, subclass?.name, subclass?.source),
        entry.levels,
        optionalClassOwner({
          ...entry,
          subclassName: subclass?.name,
          subclassSource: subclass?.source,
        }),
      )
    }
  }
  for (const declaration of getActiveOptionalClassFeatureDeclarations(activity)) {
    const { owner, target, feature } = declaration
    addAction(
      getFeatureOwnerKey(
        owner[1],
        owner[2],
        owner[0] === 'subclass' ? owner[3] : undefined,
        owner[0] === 'subclass' ? owner[4] : undefined,
      ),
      target,
      feature,
      { kind: owner[0], name: feature.name, source: feature.source },
      effectiveDeclaredEntries(feature.entries ?? [], activity, owner, target),
    )
  }
  for (const selection of character.classChoiceSelections ?? []) {
    if (!routes.choiceIds.has(selection.choiceId) || isStormAuraChoiceId(selection.choiceId))
      continue
    const entry = getCharacterClassEntries(character).find(
      (candidate) =>
        getFeatureOwnerKey(
          candidate.name,
          candidate.source,
          selection.subclassName ? candidate.subclass : undefined,
          selection.subclassName ? candidate.subclassSource : undefined,
        ) ===
        getFeatureOwnerKey(
          selection.className,
          selection.classSource,
          selection.subclassName,
          selection.subclassSource,
        ),
    )
    if (!entry || entry.levels < selection.classLevel) continue
    const owner = getFeatureOwnerKey(
      selection.className,
      selection.classSource,
      selection.subclassName,
      selection.subclassSource,
    )
    const selected =
      selection.kind === 'psionic' && character.mysticDisciplineReplacements?.length
        ? routes.selectedOptions
            .filter((row) => row.selection === selection)
            .map((row) => row.option)
        : selection.selected
    for (const option of selected) {
      if (option.slotLevel > entry.levels) continue
      if (!routes.featureIds.has(getClassChoiceFeatureId(selection, option))) continue
      if (option.entityType === 'classFeature' || option.entityType === 'subclassFeature') {
        const target = getClassChoiceFeatureTarget(option)
        const feature = context.classChoiceFeatureCatalogs
          ? resolveClassChoiceFeatureEntity(
              option,
              scopeClassChoiceFeatureCatalogs(
                context.classChoiceFeatureCatalogs,
                selection.subclassName ? owner : undefined,
              ),
            )
          : undefined
        if (target && feature)
          addAction(owner, target, feature, {
            kind: selection.subclassName ? 'subclass' : 'class',
            name: feature.name,
            source: option.source?.trim() || target.split('|').slice(-1)[0],
          })
      } else if (option.entityType === 'psionic') {
        const feature = resolvePsionic(option, context.classChoiceFeatureCatalogs?.psionics)
        if (!feature) continue
        const [action] = rulesTextAction(
          `feature:${getClassChoiceFeatureId(selection, option)}`,
          option.name,
          renderEntriesToText(getPsionicEntries(feature)),
          {
            kind: selection.subclassName ? 'subclass' : 'class',
            name: option.name,
            source: option.source,
          },
        )
        if (action) actions.set(action.id, action)
      } else if (option.entityType === 'optionalFeature') {
        if (getClassicPassiveInvocationName(selection, option)) continue
        const featureId = getClassChoiceFeatureId(selection, option)
        // A shared feature ID may be active through another choice or saved row.
        if (
          !routes.selectedOptions.some(
            (row) => row.selection === selection && row.option === option,
          ) ||
          !routes.contributions.some(
            (row) => row.choiceId === selection.choiceId && row.id === featureId,
          )
        )
          continue
        const label = getInvocationCantripLabel(option)
        const feature = context.optionalFeaturesByKey?.[
          getEntityLookupKey(option.name, option.source)
        ] as OptionalFeatureLike | undefined
        const [action] = rulesTextAction(
          `feature:${featureId}`,
          label ?? option.name,
          renderEntriesToText(
            label ||
              isBladeDependentInvocation(selection.choiceId, option) ||
              isDeclaredRevisedInvocationOption(
                selection.choiceId,
                option,
                context.classChoiceFeatureCatalogs,
              ) ||
              (isRevisedInvocationSelection(selection) && isPactBladeOption(option, 'xphb'))
              ? routes.contributions.find(
                  (row) => row.id === featureId && row.choiceId === selection.choiceId,
                )?.entries
              : feature?.entries,
          ),
          {
            kind: selection.subclassName ? 'subclass' : 'class',
            name: option.name,
            source: option.source,
          },
        )
        if (action) actions.set(action.id, action)
      }
    }
  }
  for (const action of deriveStormAuraActions(
    character,
    context.availableClasses ?? context.classes ?? [],
    context.classChoiceFeatureCatalogs,
  ))
    actions.set(action.id, action)
  return [...actions.values()]
}

/** Projects feature, feat, and species rules only when their text explicitly grants an action. */
export function deriveRulesTextActions(
  character: Character,
  race: Race5e | undefined,
  context: RulesTextActionContext = {},
): CharacterAction[] {
  const featureActions = deriveStoredFeatureActions(character)
  const classFeatureActions = deriveClassFeatureActions(character, context)
  const featActions = deriveFeatActions(character, context)
  const raceActions = (race?.presentationEntries ?? race?.entries ?? []).flatMap(
    (entry, index): CharacterAction[] => {
      if (!entry || typeof entry !== 'object') return []
      const block = entry as { type?: string; name?: string; entries?: unknown[] }
      if (block.type !== 'entries' || !block.name?.trim()) return []
      const description = renderEntriesToText(block.entries)
      const kind = inferRulesTextActionKind(description)
      if (!kind) return []
      return [
        {
          id: `race:${encodeURIComponent(`${race?.name}|${race?.source}`)}:${index}`,
          name: block.name,
          kind,
          description,
          source: { kind: 'race', name: race?.name ?? '', source: race?.source },
          active: true,
        },
      ]
    },
  )
  return [...featureActions, ...classFeatureActions, ...featActions, ...raceActions]
}

/** Merges runtime projections with persisted manual actions by stable ID. */
function mergeCharacterActions(
  sourceActions: readonly CharacterAction[],
  manualActions: readonly CharacterAction[] = [],
): CharacterAction[] {
  const byId = new Map<string, CharacterAction>()
  for (const action of [...sourceActions, ...manualActions]) byId.set(action.id, action)
  return [...byId.values()]
}

/** Projects every source-backed and manual action through one view-neutral pipeline. */
export function deriveCharacterActions(
  character: Character,
  context: CharacterActionProjectionContext,
): CharacterAction[] {
  const maneuvers = getManeuverGrants(character, context.classChoiceFeatureCatalogs).flatMap(
    ({ actionPrefix, picks, ability, source }) =>
      picks.map((feature) => {
        const description = renderEntriesToText(feature.entries)
        return {
          id: `${actionPrefix}:${encodeURIComponent(getSpellReferenceKey(feature.reference))}`,
          kind: inferRulesTextActionKind(description) ?? 'special',
          name: feature.name,
          description,
          active: true,
          source,
          ...(/saving throw/i.test(description) && {
            save: {
              dc: 8 + context.proficiencyBonus + context.abilityModifiers[ability],
            },
          }),
        } satisfies CharacterAction
      }),
  )
  const metamagic = getCurrentMetamagicAdepts(
    character,
    context.classChoiceFeatureCatalogs,
  ).flatMap(
    ({ owner, setup, label }) =>
      setup?.picks.map(
        (feature) =>
          ({
            id: `feat:metamagic-adept:${encodeURIComponent(owner.focusKey)}:${encodeURIComponent(getSpellReferenceKey(feature.reference))}`,
            kind: 'special',
            name: feature.name,
            description: renderEntriesToText(feature.entries),
            active: true,
            source: {
              kind: 'feat',
              name: [owner.target.name, label].filter(Boolean).join(' · '),
              source: owner.target.source,
            },
          }) satisfies CharacterAction,
      ) ?? [],
  )
  const catalogs = context.classChoiceFeatureCatalogs
  const learnedOptions = [
    ...getCurrentFightingInitiates(character, catalogs),
    ...getCurrentEldritchAdepts(character, catalogs),
  ].flatMap(
    ({ owner, setup }) =>
      setup?.picks.flatMap((option): CharacterAction[] => {
        const description = renderEntriesToText(option.entries)
        if (!description) return []
        const rule = getOptionalFeatureFollowUp(character, option.reference, catalogs)
        const target =
          rule?.kind === 'invocation-spells' && rule.usage === 'target'
            ? resolveOptionalFeatureFollowUp(
                rule,
                setup.followUps.get(getSpellReferenceKey(option.reference)),
              )?.picks[0]
            : undefined
        if (rule?.kind === 'invocation-spells' && rule.usage === 'target' && !target) return []
        return [
          {
            id: `feat-option:${encodeURIComponent(owner.focusKey)}:${encodeURIComponent(option.reference)}`,
            kind: inferRulesTextActionKind(description) ?? 'passive',
            name:
              getInvocationCantripLabel({
                ...option,
                entityType: 'optionalFeature',
                invocationCantrip: target,
              }) ?? option.name,
            description,
            active: true,
            source: { kind: 'feat', name: owner.target.name, source: owner.target.source },
          },
        ]
      }) ?? [],
  )
  return mergeCharacterActions(
    [
      ...deriveWeaponActions(character, context),
      ...deriveSpellActions(character, context.spellsByKey ?? {}, context),
      ...deriveRulesTextActions(character, context.race, context),
      ...maneuvers,
      ...metamagic,
      ...learnedOptions,
    ],
    character.manualActions,
  )
}

function getHeavyWeaponDisadvantage(
  character: Character,
  properties: readonly ItemPropertyReference[],
  typeCodes: readonly string[],
  context: WeaponActionProjectionContext,
): { reason: string; compact: string } | undefined {
  if (character.variantRules?.ignoreHeavyWeaponRequirements) return
  const propertyUids = properties.map((property) =>
    getItemPropertyUid(property)
      .split('|')
      .map((part) => part.trim().toUpperCase())
      .join('|'),
  )
  if (propertyUids.includes('H|XPHB')) {
    const ability = typeCodes.includes('R')
      ? 'dexterity'
      : typeCodes.includes('M')
        ? 'strength'
        : undefined
    const score = ability && context.abilityScores?.[ability]
    if (typeof score === 'number' && score < 13) {
      return ability === 'dexterity'
        ? { reason: 'Heavy requires Dexterity 13', compact: 'Heavy disadv. Dex<13' }
        : { reason: 'Heavy requires Strength 13', compact: 'Heavy disadv. Str<13' }
    }
  } else if (propertyUids.includes('H') || propertyUids.includes('H|PHB')) {
    const resolved = context.raceResolution
    const size = getEffectiveRaceSize(
      resolved?.mergedRace ?? context.race,
      character.raceSize,
      resolved
        ? !!resolved.parentRace && (!character.subrace || !!resolved.subraceData)
        : !!context.race,
    )
    if (size === 'S' || size === 'T') {
      const sizeName = size === 'S' ? 'Small' : 'Tiny'
      return {
        reason: `Heavy weapon used by a ${sizeName} creature`,
        compact: `Heavy disadv. ${sizeName}`,
      }
    }
  }
}

/** Derives weapon attacks from structured equipment and effect data without UI/PDF assumptions. */
export function deriveWeaponActions(
  character: Character,
  context: WeaponActionProjectionContext,
): CharacterAction[] {
  const effects = context.effects ?? []
  const effectContext = context.effectContext ?? {}
  const catalogs = context.classChoiceFeatureCatalogs
  const pactWeapons = getPactWeaponProjections(character, catalogs)
  const byEquipmentId = new Map(pactWeapons.map((pact) => [pact.equipment.id, pact]))
  const weapons = [
    ...character.equipment.filter((item) => !byEquipmentId.get(item.id)?.dismissed),
    ...pactWeapons.flatMap((pact) => (pact.selection.kind === 'conjured' ? [pact.equipment] : [])),
  ]
    .filter(isWeapon)
    .sort(
      (left, right) =>
        Number(right.equipped) - Number(left.equipped) || left.id.localeCompare(right.id),
    )
  const weaponProficiencies = getCurrentWeaponProficiencies(character, catalogs?.classes)
  const masteryChoices = getEffectiveClassChoiceFeatureRoutes(
    character,
    context.classChoiceFeatureCatalogs,
    context.classChoicePrerequisites,
  ).masteredWeapons
  const masteredWeapons = new Set([...masteryChoices.values()].flatMap((keys) => [...keys]))
  const featMasteredWeapons = getRevisedFeatWeaponMasteries(character, catalogs)
  const battleReady = hasTceBattleReady(character, catalogs?.classes)
  const itemSources = resolveItemReferences(weapons, context.itemLookup)
  return weapons.map((item, index) => {
    const pact = byEquipmentId.get(item.id)
    const printing = pact?.printing ?? itemSources[index]
    const itemData = printing?.sourceIdentityConflict ? undefined : printing
    const properties = item.properties ?? []
    const propertyKeys = properties.map((property) =>
      getItemPropertyUid(property).split('|')[0].toUpperCase(),
    )
    const typeCodes = getItemTypeCodes(item.type)
    const physicalAbility: AbilityName = propertyKeys.includes('F')
      ? context.abilityModifiers.dexterity > context.abilityModifiers.strength
        ? 'dexterity'
        : 'strength'
      : typeCodes.includes('R')
        ? 'dexterity'
        : 'strength'
    const magicWeapon =
      battleReady &&
      printing &&
      item.source &&
      !printing.sourceIdentityConflict &&
      permitsClassRuleSource(character, printing.source) &&
      isMagicWeaponPrinting(printing)
    const regularAbility =
      magicWeapon &&
      context.abilityModifiers.intelligence > context.abilityModifiers[physicalAbility]
        ? 'intelligence'
        : physicalAbility
    const ability = pact?.ability ?? regularAbility
    const generatedBase = !printing?.sourceIdentityConflict
      ? printing?.magicVariantGenerated?.base
      : undefined
    const authoredBase =
      character.originSystem === '2024' &&
      !generatedBase &&
      printing &&
      typeof printing.baseItem === 'string' &&
      item.source &&
      !printing.sourceIdentityConflict &&
      permitsClassRuleSource(character, printing.source) &&
      getItemTypeCodes(printing.type).some((type) => type === 'M' || type === 'R')
        ? findRevisedWeaponMasterChoice(printing.baseItem, catalogs?.itemsBase ?? [])
        : undefined
    const proficient =
      !!pact?.proficient ||
      isProficientWithWeapon(weaponProficiencies, item) ||
      (!!generatedBase &&
        isProficientWithWeapon(weaponProficiencies, { ...item, ...generatedBase })) ||
      (!!authoredBase &&
        !authoredBase.sourceIdentityConflict &&
        isProficientWithWeapon(weaponProficiencies, authoredBase))
    const abilityAndPactBonus = context.abilityModifiers[ability] + (pact?.bonus ?? 0)
    const baseAttackBonus = abilityAndPactBonus + (proficient ? context.proficiencyBonus : 0)
    const attackBonus = Math.trunc(
      resolveNumericEffect(
        baseAttackBonus,
        { kind: 'attack-roll', attackId: item.id },
        effects,
        effectContext,
      ).value,
    )
    const damageType = pact?.damageType ?? item.dmgType
    const damageBonus = Math.trunc(
      resolveNumericEffect(
        abilityAndPactBonus,
        { kind: 'damage', attackId: item.id, damageType },
        effects,
        effectContext,
      ).value,
    )
    // The revised SRD equipment tables name these two focus forms as Quarterstaffs.
    const focusType =
      item.name === 'Staff' ? 'arcane' : item.name === 'Wooden Staff' ? 'druid' : undefined
    const focusStaff =
      focusType &&
      item.source === 'XPHB' &&
      catalogs?.itemsBase?.some(
        (row) =>
          row.name === item.name &&
          row.source === item.source &&
          row.type === 'SCF|XPHB' &&
          row.scfType === focusType &&
          !row.sourceIdentityConflict,
      )
    const masteryName =
      generatedBase?.name ?? authoredBase?.name ?? (focusStaff ? 'Quarterstaff' : item.name)
    const masterySource = generatedBase?.source ?? authoredBase?.source ?? item.source
    const masteryKey =
      masterySource &&
      getClassChoiceOptionKey({ entityType: 'item', name: masteryName, source: masterySource })
    const usesClassMastery = !!masteryKey && masteredWeapons.has(masteryKey)
    const usesFeatMastery = proficient && !!masteryKey && featMasteredWeapons.has(masteryKey)
    const masteryItem =
      usesClassMastery || usesFeatMastery
        ? context.classChoiceFeatureCatalogs?.itemsBase?.find(
            (row) =>
              row.name === masteryName &&
              row.source === masterySource &&
              !row.sourceIdentityConflict,
          )
        : undefined
    const masteryReferences = new Set([
      ...(usesClassMastery && masteryItem
        ? ((generatedBase ? printing?.mastery : masteryItem.mastery) ?? [])
        : []),
      ...(usesFeatMastery ? (masteryItem?.mastery ?? []) : []),
    ])
    const mastery = [...masteryReferences].flatMap((reference) => {
      const parsed = parseMasteryReference(reference)
      return parsed ? [parsed] : []
    })
    const propertyLabels = [
      ...new Set(
        properties.map((property) => {
          if (getItemPropertyUid(property).split('|')[0].toUpperCase() === 'V' && item.dmg2) {
            return `Versatile ${item.dmg2}`
          }
          return getItemPropertyLabel(property, context.propertyLookup ?? {})
        }),
      ),
    ]
    if (item.dmg2 && !propertyKeys.includes('V')) propertyLabels.push(`Versatile ${item.dmg2}`)
    const disadvantage = getHeavyWeaponDisadvantage(
      character,
      item.properties ?? itemData?.property ?? [],
      typeCodes,
      context,
    )

    return {
      id: `weapon:${item.id}`,
      name: item.name,
      kind: 'attack',
      description: [
        item.description?.trim(),
        pact?.owner.rule.focus && 'Pact weapon and spellcasting focus.',
        pact?.owner.upgrade?.focus && 'Pact weapon and spellcasting focus for Warlock spells.',
        pact?.owner.rule.magicForResistance &&
          'Pact weapon. Counts as magical against resistance and immunity to nonmagical attacks.',
      ]
        .filter(Boolean)
        .join(' '),
      source: { kind: 'item', name: item.name, source: item.source, entityId: item.id },
      active: item.equipped,
      inactiveReason: item.equipped ? undefined : 'Not equipped',
      ability,
      proficient,
      attackBonus,
      ...(disadvantage && {
        attackDisadvantage: `Disadvantage on attack rolls (${disadvantage.reason})`,
        compactAttackDisadvantage: disadvantage.compact,
      }),
      range: item.range,
      damage: [{ dice: item.dmg1, bonus: damageBonus, damageType }],
      properties: propertyLabels,
      mastery,
    } satisfies CharacterAction
  })
}
