import { getSelectedSubclassData } from '@/lib/5etools/classData'
import { readDeclaredInvocationRituals } from '@/lib/5etools/declaredInvocationBook'
import {
  readDeclaredInvocationCast,
  readFixedInvocationSpell,
} from '@/lib/5etools/declaredInvocationCasting'
import {
  getCurrentSelectedClass,
  permitsClassRuleSource,
} from '@/lib/5etools/earnedClassFeatureSource'
import { getEldritchAdeptRule, isEldritchAdept } from '@/lib/5etools/eldritchAdeptRules'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { buildSpellLookup } from '@/lib/5etools/lookups'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { toAbilityName } from '@/lib/calculations/abilityNames'
import { checkAllPrerequisites } from '@/lib/calculations/prerequisiteRules'
import { buildEffectivePrerequisiteSnapshot } from '@/lib/calculations/prerequisiteSnapshot'
import {
  formatSpellReference,
  getSpellNameKey,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { renderEntriesToText } from '@/lib/entryText'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Feat5e, OptionalFeatureLike } from '@/types/5etools'
import type { Character, HitPointGain, SpellProfile } from '@/types/character'
import type { FeatOptionSelections, OptionalFeatureReplacement } from '@/types/feat'
import { isInvocationPool } from './atWillInvocationRules'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getClassChoiceOptionKey } from './classChoiceIdentity'
import {
  createClassChoiceCatalogs,
  getClassChoiceCandidates,
  isClassChoiceOptionEligible,
  resolveClassChoiceOptions,
} from './classChoiceOptions'
import type { ClassicBackgroundFeatCasting } from './classicBackgroundFeatSpells'
import { classLevelGainKey, getClassLevelTimeline } from './classLevelGainHistory'
import { getEffectiveClassChoiceFeatureRoutes } from './effectiveClassChoiceFeatures'
import {
  type FeatOptionClassGain,
  getClassProgressionAtFeatOptionGain,
  getFeatOptionAcquisitionDeadlines,
} from './featOptionProgression'
import { getFeatPrerequisiteEvidence } from './featPrerequisiteEvidence'
import { isPlainSpellReference } from './managedClassSpellIdentity'
import { removeManagedClassSpellMaterialization } from './managedClassSpellState'
import { projectManagedClassSpellState } from './managedClassSpells'
import {
  getCurrentOptionalFeatureFeatOwners,
  getOptionalFeatureReplacementChoices,
  resolveFeatOptionalFeatureProgression,
} from './optionalFeatSelections'
import {
  getFeatOptionalFeatureOptions,
  getOptionalFeatureFollowUp,
  getOptionalFeatureRitualCopyPool,
  resolveOptionalFeatureFollowUp,
} from './optionalFeatureChoices'
import { getKnownClassRituals } from './selectedFeatureSpells'
import { getInvocationOwnershipKey, getInvocationRepeatKey } from './warlockInvocationChoices'
import { getCurrentClassicPactBoon } from './warlockInvocationSource'

function getInvocationPrerequisiteCheck(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs,
) {
  const warlocks = character.classProgression.flatMap((entry) => {
    if (norm(entry.name) !== 'warlock') return []
    const cls = getCurrentSelectedClass(character, entry, catalogs)
    return cls ? [{ entry, cls }] : []
  })
  const qualified = new Set<string>()
  const targets = new Map<string, Set<string>>()
  const classic: Array<{
    snapshot: ReturnType<typeof buildEffectivePrerequisiteSnapshot>
    owner: { className: string; classSource: string }
  }> = []
  const managed =
    warlocks.length && catalogs.spells?.length
      ? projectManagedClassSpellState(character, {
          catalogs,
          spellsByKey: buildSpellLookup([...catalogs.spells]),
        })
      : undefined
  const knownWarlockCantrips = managed?.knownWarlockCantrips
  const routes = warlocks.length
    ? getEffectiveClassChoiceFeatureRoutes(character, catalogs, { knownWarlockCantrips })
    : undefined
  const owned = new Set(
    routes?.selectedOptions.flatMap(({ choice, option, ambiguousInvocationPool }) =>
      isInvocationPool(choice) && !ambiguousInvocationPool
        ? [getInvocationOwnershipKey(option)]
        : [],
    ),
  )
  for (const { entry, cls } of warlocks) {
    const owner = { className: entry.name, classSource: entry.source }
    const candidates = getClassChoiceCandidates(cls, getSelectedSubclassData(cls, entry), catalogs)
    const pool = candidates.find(isInvocationPool)
    const ownerRoutes =
      routes?.selectedOptions.filter(
        ({ selection }) =>
          norm(selection.className) === norm(entry.name) &&
          norm(selection.classSource) === norm(entry.source),
      ) ?? []
    const actor = buildEffectivePrerequisiteSnapshot({
      character,
      classProgression: [entry],
      effectiveSpellProfiles: managed?.independentSpellProfiles ?? [],
    })
    const pactBoons = ownerRoutes.flatMap(({ choice, option }) =>
      getCurrentClassicPactBoon(cls, choice, catalogs) ? [{ name: option.name }] : [],
    )
    const snapshot = { ...actor, features: pactBoons }
    const saved = pool
      ? ownerRoutes.filter(({ choice }) => choice.id === pool.id).map(({ option }) => option)
      : []
    const savedKeys = new Set(saved.map(getClassChoiceOptionKey))
    if (norm(entry.source) === 'phb') classic.push({ snapshot, owner })
    if (!pool) continue
    const options = resolveClassChoiceOptions(
      pool,
      createClassChoiceCatalogs(catalogs),
      saved,
      entry.levels,
      character,
      knownWarlockCantrips,
    )
    for (const option of options) {
      if (
        isClassChoiceOptionEligible(option) &&
        !owned.has(getInvocationOwnershipKey(option.reference)) &&
        (!option.invocationPrerequisite || savedKeys.has(option.invocationPrerequisite.key)) &&
        checkAllPrerequisites(option, snapshot, owner).met
      ) {
        const key = getSpellReferenceKey(option.reference.name, option.reference.source)
        qualified.add(key)
        if (option.reference.invocationCantrip) {
          const target = option.reference.invocationCantrip
          const references = targets.get(key) ?? new Set<string>()
          references.add(getSpellReferenceKey(target.name, target.source))
          targets.set(key, references)
        }
      }
    }
  }
  return {
    owned,
    targets,
    meets: (feature: OptionalFeatureLike) =>
      qualified.has(getSpellReferenceKey(feature.name, feature.source)) ||
      (norm(feature.source) !== 'xphb' &&
        classic.some(({ snapshot, owner }) => checkAllPrerequisites(feature, snapshot, owner).met)),
  }
}

export function getEldritchAdeptOptions(
  character: Character,
  feat: Feat5e,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getEldritchAdeptRule(feat)
  if (
    !rule ||
    !catalogs ||
    !permitsClassRuleSource(character, feat.source) ||
    getFeatPrerequisiteEvidence(character, catalogs, []).hasSpellcastingFeature !== true
  )
    return []
  const { meets, owned } = getInvocationPrerequisiteCheck(character, catalogs)
  return getFeatOptionalFeatureOptions(character, rule.featureType, catalogs, meets).filter(
    ({ name }) => !owned.has(getSpellNameKey(name)),
  )
}

function getInvocationEvidenceAtGain(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs,
  gain: HitPointGain,
  timeline: NonNullable<ReturnType<typeof getClassLevelTimeline>>,
) {
  const classProgression = getClassProgressionAtFeatOptionGain(character, gain, timeline)
  const futureSpellChoices = (character.managedClassSpellChoices ?? []).filter(
    ({ slot }) =>
      !classProgression.some(
        ({ name, source, levels }) =>
          norm(name) === norm(slot[0][1]) && norm(source) === norm(slot[0][2]) && slot[3] <= levels,
      ),
  )
  const historical = {
    ...removeManagedClassSpellMaterialization(character, futureSpellChoices),
    classProgression,
    managedClassSpellChoices: character.managedClassSpellChoices?.filter(
      (choice) => !futureSpellChoices.includes(choice),
    ),
  }
  return getFeatPrerequisiteEvidence(historical, catalogs, []).hasSpellcastingFeature
    ? getInvocationPrerequisiteCheck(historical, catalogs)
    : undefined
}

export function scopeInvocationFollowUpToExchange(
  character: Character,
  followUp: ReturnType<typeof getOptionalFeatureFollowUp>,
  replacement: OptionalFeatureReplacement | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (followUp?.kind !== 'invocation-spells' || followUp.usage !== 'target' || !replacement)
    return followUp
  const timeline = getClassLevelTimeline(character, getFeatOptionAcquisitionDeadlines(character))
  const gain = timeline?.find(
    ({ gain }) => gain && classLevelGainKey(gain) === classLevelGainKey(replacement),
  )?.gain
  const evidence =
    gain && timeline && catalogs
      ? getInvocationEvidenceAtGain(character, catalogs, gain, timeline)
      : undefined
  const targets = evidence?.targets.get(getSpellReferenceKey(followUp.parent))
  return {
    ...followUp,
    groups: followUp.groups.map((group) => ({
      ...group,
      pool: group.pool.filter(({ reference }) => targets?.has(getSpellReferenceKey(reference))),
    })),
  }
}

export function getEldritchAdeptSelections(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rule = getEldritchAdeptRule(feat)
  if (!rule || !rule.abilities.some((ability) => ability === options?.spellcastingAbility)) return
  const timeline =
    rule.exchangeAtAnyGain && options?.optionalFeatureReplacements?.length
      ? getClassLevelTimeline(character, getFeatOptionAcquisitionDeadlines(character))
      : undefined
  const pool = getEldritchAdeptOptions(character, feat, catalogs)
  return resolveFeatOptionalFeatureProgression(
    character,
    options,
    rule.count,
    pool,
    (gain, { to, followUp }) => {
      if (!timeline) return false
      const option = pool.find(
        ({ reference }) => getSpellReferenceKey(reference) === getSpellReferenceKey(to),
      )
      if (!option) return false
      if (!option.prerequisite?.length) return true
      const evidence = catalogs && getInvocationEvidenceAtGain(character, catalogs, gain, timeline)
      if (!evidence?.meets(option)) return false
      const legalTargets = evidence.targets.get(getSpellReferenceKey(to))
      if (!legalTargets) return true
      return !!(
        followUp?.choices.length === 1 &&
        isPlainSpellReference(followUp.choices[0]) &&
        isPlainSpellReference(followUp.parent) &&
        getSpellReferenceKey(followUp.parent) === getSpellReferenceKey(to) &&
        legalTargets.has(getSpellReferenceKey(followUp.choices[0]))
      )
    },
  )
}

export function getFeatInvocationKeys(character: Character, catalogs?: ClassChoiceFeatureCatalogs) {
  return new Set(
    getCurrentEldritchAdepts(character, catalogs).flatMap(({ setup }) =>
      setup?.complete
        ? setup.picks.flatMap(({ name, source, reference }) => {
            const followUp = getOptionalFeatureFollowUp(
              character,
              reference,
              catalogs,
              'invocation-spells',
            )
            if (!followUp) return [getSpellNameKey(name)]
            const selected = resolveOptionalFeatureFollowUp(
              followUp,
              setup.followUps.get(getSpellReferenceKey(reference)),
            )
            if (!selected?.complete) return []
            if (followUp.kind !== 'invocation-spells' || followUp.usage !== 'target')
              return [getSpellNameKey(name)]
            const [target] = selected.picks
            const key =
              target &&
              getInvocationRepeatKey({
                entityType: 'optionalFeature',
                name,
                source,
                invocationCantrip: { name: target.name, source: target.source },
              })
            return key ? [key] : []
          })
        : [],
    ),
  )
}

export function getCurrentEldritchAdepts(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  return getCurrentOptionalFeatureFeatOwners(character, isEldritchAdept, catalogs).flatMap(
    ({ feat, owner }) => {
      const rule = getEldritchAdeptRule(feat)
      return rule
        ? [
            {
              feat,
              owner,
              rule,
              setup: getEldritchAdeptSelections(character, feat, owner.options, catalogs),
            },
          ]
        : []
    },
  )
}

export function getEldritchAdeptReplacementChoices(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
  gain?: FeatOptionClassGain,
) {
  return getOptionalFeatureReplacementChoices(
    character,
    () => getCurrentEldritchAdepts(character, catalogs),
    getEldritchAdeptOptions,
    catalogs,
    gain,
  )
}

export function getEldritchAdeptCastings(
  character: Character,
  lookups: EntityLookupSet,
  independentSpellProfiles: readonly SpellProfile[],
): ClassicBackgroundFeatCasting[] {
  const { classChoiceFeatureCatalogs: catalogs, spellsByKey = {} } = lookups
  return getCurrentEldritchAdepts(character, catalogs).flatMap<ClassicBackgroundFeatCasting>(
    ({ feat, owner, setup }) => {
      const [option] = setup?.picks ?? []
      const chosenAbility = owner.options?.spellcastingAbility
      const castingAbility = chosenAbility && toAbilityName(chosenAbility)
      if (!option || !castingAbility) return []
      const profile = {
        id: `feat:${owner.focusKey}`,
        type: 'special' as const,
        label: `${feat.name} (${option.name})`,
        castingAbility,
      }
      const followUp = getOptionalFeatureFollowUp(
        character,
        option.reference,
        catalogs,
        'invocation-spells',
      )
      if (followUp?.kind === 'invocation-spells' && followUp.usage !== 'target') {
        const saved = setup?.followUps.get(getSpellReferenceKey(option.reference))
        const selected = resolveOptionalFeatureFollowUp(followUp, saved)
        const ritualOnly = followUp.usage === 'ritual'
        if (!ritualOnly && !selected?.complete) return []
        const picks = selected?.picks ?? []
        const cantrips = picks
          .filter((spell) => 'level' in spell && spell.level === 0)
          .map(({ reference }) => reference)
        const rituals = picks
          .filter((spell) => 'level' in spell && spell.level !== 0)
          .map(({ reference }) => reference)
        const copyPool = new Set(
          getOptionalFeatureRitualCopyPool(followUp, saved?.choices ?? []).map((spell) =>
            getSpellReferenceKey(spell.name, spell.source),
          ),
        )
        const copied =
          saved?.copiedRituals?.filter((reference) =>
            copyPool.has(getSpellReferenceKey(reference)),
          ) ?? []
        const knownRitual = ritualOnly && readDeclaredInvocationRituals(option)?.knownRituals
        const inBook = new Set(
          [...rituals, ...copied].map((reference) => getSpellReferenceKey(reference)),
        )
        const known = knownRitual
          ? character.classProgression.flatMap((entry) =>
              norm(entry.name) === norm(knownRitual.printedClass) &&
              getCurrentSelectedClass(character, entry, catalogs)
                ? getKnownClassRituals(independentSpellProfiles, entry, (key) => {
                    const spell = resolveSpellReference(key, spellsByKey)
                    return spell &&
                      !spell.sourceIdentityConflict &&
                      permitsClassRuleSource(character, spell.source)
                      ? spell
                      : undefined
                  }).flatMap((spell) => {
                    const reference = formatSpellReference(spell.name, spell.source)
                    return inBook.has(getSpellReferenceKey(reference))
                      ? []
                      : [
                          {
                            reference,
                            note: knownRitual.castingNote,
                            allowsSpellSlots: false,
                            ritualOnly: true as const,
                            castOnly: true as const,
                            castingTime: 'Ritual only',
                          },
                        ]
                  })
                : [],
            )
          : []
        return [
          {
            source: feat.source,
            profile: {
              ...profile,
              cantrips,
              spellsKnown: [],
              preparedSpells: ritualOnly ? [] : rituals,
              alwaysPreparedSpells: ritualOnly ? [] : [...cantrips, ...rituals],
              fixedSpells: ritualOnly ? [] : [...cantrips, ...rituals],
            },
            spellUses: [
              ...[...cantrips, ...rituals, ...copied].map((reference) => ({
                reference,
                note: ritualOnly
                  ? 'Cast using your Book of Shadows as a ritual.'
                  : 'Prepared while your Book of Shadows is on your person.',
                allowsSpellSlots: !ritualOnly,
                ...(ritualOnly && {
                  ritualOnly: true as const,
                  castOnly: true as const,
                  castingTime: 'Ritual only',
                }),
              })),
              ...known,
            ],
          },
        ]
      }
      const learned = readDeclaredInvocationCast(option)
      const cast = learned ?? readFixedInvocationSpell(option)
      if (!cast) return []
      const parsed = parseSpellReference(cast.reference)
      const spell = resolveSpellReference(
        formatSpellReference(parsed.name, parsed.source ?? 'PHB'),
        spellsByKey,
      )
      if (
        !spell ||
        !permitsClassRuleSource(character, spell.source) ||
        spell.sourceIdentityConflict
      )
        return []
      const requiresWarlockSlot = /using a warlock spell slot/i.test(cast.rules)
      const active =
        !requiresWarlockSlot ||
        getFeatPrerequisiteEvidence(character, catalogs, []).earnedFeatures?.get('pact magic') ===
          true
      const reference = `${spell.name}|${spell.source}`
      return [
        {
          source: feat.source,
          profile: {
            ...profile,
            cantrips: active && learned?.learned && spell.level === 0 ? [reference] : [],
            spellsKnown: active && learned?.learned && spell.level > 0 ? [reference] : [],
            preparedSpells: [],
            fixedSpells: active && learned?.learned ? [reference] : [],
          },
          spellUses: [
            {
              reference,
              note: renderEntriesToText([cast.rules]),
              allowsSpellSlots: requiresWarlockSlot && active,
              ...(learned?.learned ? { castingTime: 'Magic Action' } : { castOnly: true as const }),
              ...(!active && { conditional: true }),
              ...(/without[^.]*material components/i.test(cast.rules) && { ignoresMaterial: true }),
            },
          ],
        },
      ]
    },
  )
}
