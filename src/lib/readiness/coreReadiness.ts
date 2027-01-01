import { getCoreFeatSpellKind } from '@/lib/5etools/coreFeatSpellRules'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { hasExpertiseChoice } from '@/lib/5etools/featExpertiseRules'
import { getFeatOptionalFeatureKind } from '@/lib/5etools/featOptionalFeatureRules'
import { hasAuditedFeatProficiencyTarget } from '@/lib/5etools/featProficiencyRules'
import { getDeclaredFeatOptionGroups } from '@/lib/5etools/homebrewChoiceRules'
import { resolveItemReferences } from '@/lib/5etools/itemResolvers'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { isRevisedWeaponMaster } from '@/lib/5etools/revisedWeaponMasterRules'
import { CORE_RULES_METADATA } from '@/lib/5etools/rulesetMetadata'
import { isPointBuyComplete } from '@/lib/calculations/abilityScoreMethods'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { is2024OriginLanguageChoice } from '@/lib/calculations/languageOrigin'
import { getRacialSourceDisplayName } from '@/lib/calculations/raceDisplay'
import { isArcanaFeatCastingTarget } from '@/lib/character/arcanaFeatCasting'
import {
  BUILD_CHOICES_PATH,
  buildChoiceKey,
  buildChoiceOwner,
  buildChoiceSource,
  buildProvenanceChoiceTypes,
  type CollectBuildChoice,
} from '@/lib/character/buildChoices'
import { hasClassFeatSpellSetup } from '@/lib/character/classFeatChoices'
import {
  isClassicBackgroundSpellFeatGrant,
  resolveCurrentClassicBackgroundFeat,
} from '@/lib/character/classicBackgroundFeatAuthority'
import { isAuthoredFeatSpellSetupTarget } from '@/lib/character/classicBackgroundFeatSpells'
import {
  type FeatOptionTarget,
  getFeatOptionOwnerKey,
} from '@/lib/character/commands/featCommandIdentity'
import { isCoreFeatSpellSetupTarget } from '@/lib/character/coreFeatCasting'
import { featSetupOwnerTarget, resolveFeatSetupOwner } from '@/lib/character/featSetupOwners'
import { getFeatSetupStatus, isFeatSetupComplete } from '@/lib/character/featSetupProgress'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import { getFixedFeatOptionKey, resolveFixedFeatGrant } from '@/lib/featGrants'
import {
  equipmentUnresolvedReadinessId,
  featSetupReadinessId,
  provenanceChoiceReadinessId,
} from '@/lib/navigation/readinessFocus'
import {
  getFeatSelectionKey,
  isExactOriginFeatChoice,
} from '@/lib/provenance/featSelectionIdentity'
import { normalizeGenericToolChoice } from '@/lib/provenance/normalization'
import { isRevisedHumanFeatAddress } from '@/lib/provenance/revisedHumanFeatIdentity'
import type { ChoiceRecord } from '@/lib/provenance/types'
import type { Feat5e } from '@/types/5etools'
import type { AbilityScores, Character, FeatOptionSelections } from '@/types/character'
import { readinessIssue } from './readinessIssue'
import type { CharacterReadinessIssue } from './types'

export function validateIdentity(character: Character): CharacterReadinessIssue[] {
  const issues: CharacterReadinessIssue[] = []
  if (!character.name.trim()) {
    issues.push(
      readinessIssue(
        'identity:name',
        'blocking',
        'identity',
        'Name the character',
        'A name has not been added to this sheet.',
      ),
    )
  }
  if (!character.race.trim()) {
    issues.push(
      readinessIssue(
        'identity:race',
        'blocking',
        'race',
        'Choose a race or species',
        'No origin race or species is selected.',
      ),
    )
  }
  if (getCharacterClassEntries(character).length === 0) {
    issues.push(
      readinessIssue(
        'identity:class',
        'blocking',
        'class',
        'Choose a class',
        'No class is selected.',
      ),
    )
  }
  if (!character.background.trim()) {
    issues.push(
      readinessIssue(
        'identity:background',
        'blocking',
        'background',
        'Choose a background',
        'No background is selected.',
      ),
    )
  }
  return issues
}

export function validateBaseScores(character: Character): CharacterReadinessIssue[] {
  const method = character.variantRules?.abilityScoreMethod
  if (!method) {
    return [
      readinessIssue(
        'rules:ability-score-method',
        'blocking',
        'ability-scores',
        'Choose an ability score method',
        'Select Point Buy, Standard Array, or Custom before treating the character as complete.',
      ),
    ]
  }

  const rules = CORE_RULES_METADATA[character.originSystem]
  const scores = Object.values(character.abilityScores)
  if (scores.some((score) => !Number.isInteger(score) || score < rules.abilityScoreMinimum)) {
    return [
      readinessIssue(
        'ability-scores:invalid-base',
        'blocking',
        'ability-scores',
        'Correct invalid base ability scores',
        `Every base score must be a whole number of at least ${rules.abilityScoreMinimum}.`,
      ),
    ]
  }
  if (method === 'standard-array') {
    const actual = [...scores].sort((left, right) => right - left)
    const expected = [...rules.standardArray].sort((left, right) => right - left)
    if (actual.some((score, index) => score !== expected[index])) {
      return [
        readinessIssue(
          'ability-scores:standard-array',
          'blocking',
          'ability-scores',
          'Finish assigning the standard array',
          'The six base scores do not contain the complete standard array for this ruleset.',
        ),
      ]
    }
  }
  if (method === 'point-buy' && !isPointBuyComplete(scores, character.originSystem)) {
    return [
      readinessIssue(
        'ability-scores:point-buy',
        'blocking',
        'ability-scores',
        'Finish spending point-buy points',
        `Base scores must spend exactly ${rules.pointBuyBudget} points within the ruleset range.`,
      ),
    ]
  }
  return []
}

function isUnavailableExactOriginFeatChoice(
  character: Character,
  choice: ChoiceRecord,
  originLookups: EntityLookupSet | undefined,
) {
  if (!originLookups || (!isExactOriginFeatChoice(choice) && !isRevisedHumanFeatAddress(choice)))
    return false
  const { eligibleFeats } = resolveCurrentOriginFeatChoicePool(
    Object.values(originLookups.featsByKey ?? {}),
    choice,
    character,
    Object.values(originLookups.backgroundsByKey ?? {}),
    Object.values(originLookups.racesByKey ?? {}),
  )
  return (
    eligibleFeats.length === 0 ||
    (choice.selected.length > 0 &&
      (choice.selectedRefs?.length !== choice.selected.length ||
        choice.selectedRefs.some(
          (ref) =>
            !eligibleFeats.some((feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(ref)),
        )))
  )
}

export function validateProvenanceChoices(
  character: Character,
  collect?: CollectBuildChoice,
  featsByKey?: Readonly<Record<string, Feat5e>>,
  originLookups?: EntityLookupSet,
): CharacterReadinessIssue[] {
  const sectionByDomain = {
    skills: 'proficiencies',
    languages: 'proficiencies',
    tools: 'proficiencies',
    armor: 'proficiencies',
    weapons: 'proficiencies',
    spells: 'spells',
    features: 'class',
    feats: 'feats',
    abilityBonuses: 'ability-scores',
    equipment: 'equipment',
    featOptions: 'feats',
  } as const
  const targetForChoice = (choice: NonNullable<Character['provenance']>['choices'][number]) => {
    if (choice.domain === 'feats' || sectionByDomain[choice.domain] === 'proficiencies') {
      if (choice.sourceTag.sourceType === 'race' || choice.sourceTag.sourceType === 'subrace') {
        return '/build/race'
      }
      if (choice.sourceTag.sourceType === 'background') return '/build/background'
      if (choice.sourceTag.sourceType === 'class' && choice.domain === 'feats')
        return '/build/class'
    }
    if (choice.domain === 'equipment') {
      if (choice.sourceTag.sourceType === 'background') return '/build/background'
      if (choice.sourceTag.sourceType === 'class') {
        const entry = getCharacterClassEntries(character).find(
          (candidate) =>
            candidate.name === choice.sourceTag.sourceName &&
            (!choice.sourceTag.sourceRef || candidate.source === choice.sourceTag.sourceRef),
        )
        if (entry) {
          const params = new URLSearchParams({
            class: `${entry.name}|${entry.source ?? ''}`,
            level: '1',
          })
          return `/build/class?${params.toString()}`
        }
      }
    }
    return undefined
  }
  return (character.provenance?.choices ?? []).flatMap((choice) => {
    const { domain, sourceTag: tag } = choice
    const genericTool = domain === 'tools' && choice.selected.some(normalizeGenericToolChoice)
    const unavailable = isUnavailableExactOriginFeatChoice(character, choice, originLookups)
    const incomplete =
      unavailable ||
      choice.status !== 'resolved' ||
      choice.selected.length !== choice.chooseCount ||
      genericTool
    const canShowInBuild =
      domain !== 'equipment' &&
      domain !== 'abilityBonuses' &&
      (tag.sourceType !== 'manual' || is2024OriginLanguageChoice(choice))
    if (!incomplete && !(collect && canShowInBuild)) return []

    const id = provenanceChoiceReadinessId(choice.id)
    const destination = targetForChoice(choice)
    const ownerName = getRacialSourceDisplayName(character, tag)
    const section = sectionByDomain[domain]
    if (collect && canShowInBuild) {
      const title = buildProvenanceChoiceTypes[domain]
      const scope =
        tag.sourceType === 'race' || tag.sourceType === 'subrace'
          ? 'race'
          : tag.sourceType === 'background' || is2024OriginLanguageChoice(choice)
            ? 'background'
            : tag.sourceType === 'class'
              ? 'class'
              : undefined
      const missingFeat =
        choice.domain === 'feats' &&
        featsByKey &&
        choice.selected.length > 0 &&
        (choice.selectedRefs?.length !== choice.selected.length ||
          choice.selectedRefs.some(
            ({ name, source }) => !source?.trim() || !featsByKey[getEntityLookupKey(name, source)],
          ))
      collect({
        id: JSON.stringify([
          'provenance',
          buildChoiceKey(tag.sourceType, tag.sourceName, tag.sourceRef),
          choice.id,
        ]),
        issueIds: [id],
        ...buildChoiceOwner(tag.sourceType, tag.sourceName, tag.sourceRef, ownerName),
        label: tag.label && tag.label !== tag.sourceName ? `${title} · ${tag.label}` : title,
        type: title,
        selected:
          choice.selectedRefs?.map((value) => buildChoiceSource(value.name, value.source)) ??
          choice.selected,
        required: choice.chooseCount > 0,
        status:
          unavailable || missingFeat
            ? 'unavailable'
            : !incomplete
              ? 'complete'
              : genericTool || choice.selected.length >= choice.chooseCount
                ? 'invalid'
                : 'incomplete',
        progress: { selected: choice.selected.length, required: choice.chooseCount },
        editor:
          section === 'proficiencies'
            ? { kind: 'proficiency', id: choice.id, scope }
            : choice.domain === 'feats' && scope
              ? { kind: 'granted-feat', id: choice.id, scope }
              : undefined,
        destination:
          destination ??
          (section === 'proficiencies'
            ? BUILD_CHOICES_PATH
            : section === 'feats'
              ? '/feats'
              : section === 'spells'
                ? '/spells'
                : '/build/class'),
      })
    }
    return incomplete
      ? [
          readinessIssue(
            id,
            'blocking',
            section,
            `Finish ${
              choice.sourceTag.label === choice.sourceTag.sourceName
                ? ownerName
                : choice.sourceTag.label
            }`,
            unavailable
              ? 'Restore the sources for the origin feat choice, or clear the saved feat to choose from available options.'
              : genericTool
                ? 'Clear the saved tool category and choose a specific tool.'
                : `${ownerName} offers ${choice.chooseCount} ${choice.domain} ${choice.chooseCount === 1 ? 'selection' : 'selections'}; ${choice.selected.length} chosen.`,
            destination,
          ),
        ]
      : []
  })
}

export function validateFeatSetup(
  character: Character,
  featsByKey: Readonly<Record<string, Feat5e>> | undefined,
  featExpertiseFeats?: readonly Feat5e[],
  collect?: CollectBuildChoice,
  originLookups?: EntityLookupSet,
  effectiveAbilityScores?: AbilityScores,
): CharacterReadinessIssue[] {
  if (!featsByKey) return []
  const featCatalog = featExpertiseFeats ?? Object.values(featsByKey)
  const unresolvedFixedIssues: CharacterReadinessIssue[] = []
  const findFeat = (name: string, source?: string) => {
    const exact = featsByKey[getEntityLookupKey(name, source)]
    if (exact || source) return exact
    return featCatalog
      .filter((feat) => feat.name === name)
      .sort((left, right) => (left.source ?? '').localeCompare(right.source ?? ''))[0]
  }
  const candidates: Array<{
    name: string
    source?: string
    options?: FeatOptionSelections
    className?: string
    classLevel?: number
    ownerKey?: string
    target: FeatOptionTarget
  }> = [
    ...(character.feats ?? []).map((feat) => ({
      ...feat,
      target: { ...feat, selectionKind: 'ordinary' as const },
    })),
    ...(character.specialFeats ?? []).map((feat) => ({
      ...feat,
      ownerKey: `bonus:${feat.id}`,
      target: { ...feat, selectionKind: 'bonus' as const },
    })),
    ...(character.classFeatChoices ?? []).flatMap((choice) =>
      choice.feats.map((feat) => ({
        ...feat,
        ownerKey: `class:${choice.id}`,
        target: { ...feat, classFeatChoiceId: choice.id },
      })),
    ),
    ...(character.provenance?.choices ?? [])
      .filter(
        (choice) =>
          choice.domain === 'feats' &&
          !isUnavailableExactOriginFeatChoice(character, choice, originLookups),
      )
      .flatMap((choice) =>
        (choice.selectedRefs ?? choice.selected.map((name) => ({ name }))).map((selection) => ({
          ...selection,
          ownerKey: `choice:${choice.id}`,
          target: { ...selection, provenanceChoiceId: choice.id },
        })),
      ),
  ]

  for (const [ledgerName, tags] of Object.entries(character.provenance?.feats ?? {})) {
    for (const tag of tags) {
      if (tag.grantType !== 'fixed') continue
      const resolved = resolveFixedFeatGrant(featCatalog, ledgerName, tag)
      const backgroundSpellFeat = isClassicBackgroundSpellFeatGrant(character, ledgerName, tag)
      if (
        !resolved.feat ||
        (backgroundSpellFeat &&
          !resolveCurrentClassicBackgroundFeat(
            character,
            ledgerName,
            tag,
            featCatalog,
            originLookups ?? {},
          ))
      ) {
        unresolvedFixedIssues.push(
          readinessIssue(
            featSetupReadinessId(
              getEntityLookupKey(resolved.name, resolved.source),
              undefined,
              undefined,
              `fixed:${tag.sourceType}:${tag.sourceName}:${resolved.variant ?? ''}`,
            ),
            'blocking',
            'feats',
            `Resolve ${resolved.name}`,
            backgroundSpellFeat
              ? 'The background and the feat must both be available from current sources.'
              : resolved.source
                ? `The requested feat data (${resolved.source}) is unavailable. Load that source to view its rules and configure it.`
                : 'The granted feat does not identify its source. Reload its granting content before configuring it.',
            '/feats?view=character',
          ),
        )
        continue
      }
      candidates.push({
        name: resolved.name,
        source: resolved.source,
        options:
          character.fixedFeatOptions?.[
            getFixedFeatOptionKey(resolved.name, resolved.source, resolved.variant)
          ],
        ownerKey: `fixed:${tag.sourceType}:${tag.sourceName}:${resolved.variant ?? ''}`,
        target: {
          name: resolved.name,
          source: resolved.source,
          fixedGrant: true,
          grantVariant: resolved.variant,
        },
      })
    }
  }

  return [
    ...unresolvedFixedIssues,
    ...candidates.flatMap((feat) => {
      if (
        feat.target.classFeatChoiceId &&
        hasClassFeatSpellSetup(character, feat.target.classFeatChoiceId, feat.name, feat.source)
      ) {
        const selection = character.classChoiceSelections?.find(
          (row) => row.choiceId === feat.target.classFeatChoiceId,
        )
        if (
          selection?.selected.some(
            (option) =>
              option.entityType === 'feat' &&
              option.name.trim().toLowerCase() === feat.name.trim().toLowerCase() &&
              option.source?.trim().toLowerCase() === feat.source?.trim().toLowerCase(),
          )
        )
          return []
        return [
          readinessIssue(
            `feat:unsupported-class-spells:${feat.target.classFeatChoiceId}:${feat.name}`,
            'blocking',
            'sources',
            `Review ${feat.name} class ownership`,
            'This class-owned spell feat needs its exact Fighting Style selection; its spell setup cannot use the ordinary feat spell route.',
          ),
        ]
      }
      const data = findFeat(feat.name, feat.source)
      const setup =
        (data && hasExpertiseChoice(data)) ||
        isAuthoredFeatSpellSetupTarget(character, feat.target) ||
        isCoreFeatSpellSetupTarget(character, feat.target, data) ||
        isArcanaFeatCastingTarget(feat.target) ||
        hasAuditedFeatProficiencyTarget(feat.target) ||
        isRevisedWeaponMaster(feat.target) ||
        getFeatOptionalFeatureKind(feat.target) ||
        (data && getDeclaredFeatOptionGroups(data).length > 0)
          ? getFeatSetupStatus(
              character,
              character,
              feat.target,
              featCatalog,
              undefined,
              originLookups,
              effectiveAbilityScores,
            )
          : undefined
      const suspended = setup && 'suspended' in setup && setup.suspended
      const complete = (setup?.complete ?? isFeatSetupComplete(data, feat.options)) && !suspended
      const spellListUnavailable =
        getCoreFeatSpellKind(feat.target) === 'fixed-list' && setup?.sourceAvailable === false
      if (
        !data ||
        (!spellListUnavailable &&
          !hasFeatOptions(data, isAuthoredFeatSpellSetupTarget(character, feat.target)))
      )
        return []
      const featKey = getEntityLookupKey(data.name, data.source)
      const issueId = featSetupReadinessId(featKey, feat.className, feat.classLevel, feat.ownerKey)
      const owner = getFeatOptionOwnerKey(feat.target)
      const exactOwner = resolveFeatSetupOwner(character, featCatalog, feat.target)
      const destination = exactOwner ? featSetupOwnerTarget(exactOwner) : '/feats?view=character'
      if (collect && owner && feat.target.source?.trim()) {
        const currentSelections = setup && 'currentSelections' in setup && setup.currentSelections
        const options =
          feat.options && Object.keys(feat.options).length
            ? { ...feat.options, ...(currentSelections || {}) }
            : undefined
        collect({
          id: JSON.stringify(['feat-setup', featKey, owner]),
          issueIds: [issueId],
          ...buildChoiceOwner('feat', data.name, data.source),
          detail: spellListUnavailable
            ? 'Current spell rules unavailable'
            : feat.className
              ? `${feat.className} · Level ${feat.classLevel}`
              : undefined,
          label: `${data.name} Options`,
          type: buildProvenanceChoiceTypes.featOptions,
          required: true,
          status: spellListUnavailable
            ? 'unavailable'
            : complete
              ? 'complete'
              : options
                ? 'invalid'
                : 'incomplete',
          selected: options
            ? [
                ...(options.skills ?? []),
                ...(options.languages ?? []),
                ...(options.tools ?? []),
                ...(options.weapons ?? []),
                ...(options.spells ?? []),
                ...(options.optionalFeatures ?? []),
                ...(options.optionalFeatureFollowUps ?? []).flatMap(
                  ({ choices, copiedRituals, ability }) => [
                    ...choices,
                    ...(copiedRituals ?? []),
                    ...(ability === 'str' ? ['Strength'] : ability === 'dex' ? ['Dexterity'] : []),
                  ],
                ),
                ...[
                  options.abilityScore,
                  options.expertiseSkill,
                  options.optionalFeature,
                  options.weaponMastery,
                  options.maneuverAbility === 'str'
                    ? 'Strength'
                    : options.maneuverAbility === 'dex'
                      ? 'Dexterity'
                      : undefined,
                  options.spellcastingClass,
                  options.spellcastingAbility,
                  options.featVariant,
                ].filter((value): value is string => !!value),
              ]
            : [],
          ...(!spellListUnavailable && { editor: { kind: 'feat-setup', target: feat.target } }),
          destination,
        })
      }
      if (complete) return []
      return [
        readinessIssue(
          issueId,
          'blocking',
          'feats',
          spellListUnavailable
            ? `Restore the ${data.name} spell rules`
            : suspended
              ? `Review the ${data.name} prerequisite`
              : `Finish setting up ${data.name}`,
          spellListUnavailable
            ? 'The current source cannot verify spell choices for this feat.'
            : (suspended && 'suspensionReason' in setup && setup.suspensionReason) ||
                'Follow-up choices for this feat are unfinished.',
          destination,
        ),
      ]
    }),
  ]
}

export function validateEquipment(
  character: Character,
  calculation?: CharacterCalculationContext,
): CharacterReadinessIssue[] {
  const primary = resolveItemReferences(
    character.equipment,
    calculation?.lookups.primary.itemLookup,
  )
  const raw = calculation?.lookups.raw.itemLookup
  const missing = character.equipment.filter((_, index) => !primary[index])
  const fallback = resolveItemReferences(missing, raw)
  let fallbackIndex = 0
  return character.equipment.flatMap((item, index) => {
    const resolved = primary[index] ?? fallback[fallbackIndex++]
    return item._unresolved
      ? [
          readinessIssue(
            equipmentUnresolvedReadinessId(item.id),
            'blocking',
            'equipment',
            `Resolve ${item.name}`,
            'This equipment choice could not be matched to a content record.',
          ),
        ]
      : calculation?.lookups.rawItemsAuthoritative && item.source?.trim() && !resolved
        ? [
            readinessIssue(
              `equipment:rules:${item.id}`,
              'recommendation',
              'equipment',
              `Restore rules for ${item.name}`,
              'The exact equipment rules are unavailable. Saved item values are retained; current rules bonuses may be missing.',
            ),
          ]
        : []
  })
}
