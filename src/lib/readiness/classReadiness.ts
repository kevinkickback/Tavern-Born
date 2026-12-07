import {
  ARMOR_REPLICATION_CHOICE_ID,
  getArmorReplication,
} from '@/lib/5etools/artificerArmorReplication'
import {
  getClassChoiceSlotLevels,
  getProgressiveChoiceGainCount,
  getProgressiveChoiceReviewLevel,
  getRequiredChoiceSelectionCount,
} from '@/lib/5etools/classChoiceNormalization'
import { getSelectedSubclassData, getSubclassSelectionInfo } from '@/lib/5etools/classData'
import { getSubclassFeatureIdentity } from '@/lib/5etools/classFeatureIdentity'
import { CLASS_ORDERS, PRIMAL_ORDER } from '@/lib/5etools/classOrderIdentity'
import { getCurrentClassOrderOption } from '@/lib/5etools/classOrderSource'
import { decodeClassProficiencyChoiceId } from '@/lib/5etools/classProficiencyIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import { resolveClassReference } from '@/lib/5etools/entityResolvers'
import { decodeFavoredEnemyChoiceId } from '@/lib/5etools/favoredEnemyIdentity'
import { isSuperiorTechnique } from '@/lib/5etools/optionalFeatureFollowUpRules'
import { isRevisedAffinityChoiceId } from '@/lib/5etools/revisedElementalAffinity'
import { formatAbilityBonus } from '@/lib/calculations/abilityScoreDisplay'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import {
  type BuildChoice,
  buildChoiceKey,
  buildChoiceSource,
  buildClassChoiceOwner,
  buildProficiencyChoiceTypes,
  type CollectBuildChoice,
} from '@/lib/character/buildChoices'
import { getEffectiveClassChoiceSelections } from '@/lib/character/classChoiceActivity'
import { getClassChoiceFeatureId } from '@/lib/character/classChoiceIdentity'
import {
  type ClassChoiceCatalogs,
  collectSubclassFeatures,
  getCharacterClassChoiceDiagnostics,
  getCharacterClassChoices,
  getClassChoiceOptionKey,
  getEarnedFixedClassChoiceOptions,
  isClassChoiceOptionEligible,
  resolveClassChoiceOptions,
} from '@/lib/character/classChoiceOptions'
import { getCurrentClassOrder } from '@/lib/character/classOrder'
import { hasClassProficiencyRecovery } from '@/lib/character/classProficiencySelections'
import { getCompanionSelectionStates } from '@/lib/character/companionSelections'
import { getEffectiveClassChoiceFeatureRoutes } from '@/lib/character/effectiveClassChoiceFeatures'
import { EPIC_BOON_LEVEL } from '@/lib/character/epicBoonSlots'
import {
  describeFavoredEnemyLanguage,
  hasFavoredEnemyRecovery,
  isFavoredEnemySetupComplete,
} from '@/lib/character/favoredEnemySelections'
import {
  getFeatureOptionSelectionStates,
  hasProjectedBranchRecovery,
  hasRevisedHunterRecovery,
} from '@/lib/character/featureOptionSelections'
import { getFighterStylePair } from '@/lib/character/fighterStyleChoices'
import {
  getAutomaticToolFallback,
  getHistoricalProficiencyRule,
  resolveHistoricalProficiencyChoice,
} from '@/lib/character/historicalProficiencyChoices'
import { hasNaturalExplorerRecovery } from '@/lib/character/naturalExplorerSelections'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import { getOptionalClassAdoptionKey } from '@/lib/character/optionalClassFeatureIdentity'
import {
  getOptionalFeatureFollowUp,
  resolveOptionalFeatureFollowUp,
} from '@/lib/character/optionalFeatureChoices'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import {
  classAsiReadinessId,
  classChoiceDiagnosticReadinessId,
  classChoiceReadinessId,
  classSubclassReadinessId,
} from '@/lib/navigation/readinessFocus'
import type {
  Character,
  CharacterClassChoiceSelection,
  CharacterClassEntry,
} from '@/types/character'
import type { NormalizedCharacterChoice } from '@/types/classRules'
import { readinessClassKey, readinessIssue } from './readinessIssue'
import type { CharacterReadinessIssue } from './types'

function classChoiceTarget(
  entry: CharacterClassEntry,
  level: number | undefined,
  choiceId?: string,
): string {
  const params = new URLSearchParams({
    class: `${entry.name}|${entry.source}`,
  })
  if (level !== undefined) params.set('level', String(level))
  if (choiceId) params.set('choice', choiceId)
  return `/build/class?${params.toString()}`
}

function isOwnedByClass(
  value: { className?: string; classSource?: string; level?: number; classLevel?: number },
  entry: CharacterClassEntry,
  level: number,
): boolean {
  return (
    value.className === entry.name &&
    value.classSource === entry.source &&
    (value.level ?? value.classLevel) === level
  )
}

type BuildClassOwner = Pick<
  NormalizedCharacterChoice['owner'],
  'subclassName' | 'subclassSource' | 'featureName'
>

function classDecisionKey(
  entry: CharacterClassEntry,
  id: string,
  owner?: BuildClassOwner,
  gain?: number,
) {
  return JSON.stringify([
    buildChoiceKey(
      'class-choice',
      entry.name,
      entry.source,
      owner?.subclassName,
      owner?.subclassSource,
    ),
    id,
    gain ?? null,
  ])
}

function classBuildChoice(
  entry: CharacterClassEntry,
  choice: Omit<
    BuildChoice,
    keyof ReturnType<typeof buildClassChoiceOwner> | 'destination' | 'detail'
  >,
  level?: number,
  owner?: BuildClassOwner,
): BuildChoice {
  return {
    ...choice,
    ...buildClassChoiceOwner(entry, owner?.subclassName, owner?.subclassSource),
    detail: [
      owner?.featureName !== choice.label ? owner?.featureName : undefined,
      level === undefined ? undefined : `Level ${level}`,
    ]
      .filter(Boolean)
      .join(' · '),
    destination: classChoiceTarget(
      entry,
      level,
      choice.editor?.kind === 'class-choice' ? choice.editor.id : undefined,
    ),
  }
}

export function validateClassChoices(
  character: Character,
  calculation: CharacterCalculationContext,
  catalogs?: ClassChoiceCatalogs,
  collect?: CollectBuildChoice,
): CharacterReadinessIssue[] {
  const issues: CharacterReadinessIssue[] = []
  const entries = getCharacterClassEntries(character)
  const activity = createOptionalClassFeatureActivity(character, catalogs)
  if (collect)
    for (const state of activity.states) {
      if (!state.offered && state.state !== 'unavailable') continue
      const { root, adoption } = state
      const entry = entries.find((entry) =>
        findClassReference({ name: root.owner[1], source: root.owner[2] }, [entry]),
      )
      if (!entry) continue
      const owner =
        root.owner[0] === 'subclass'
          ? {
              subclassName:
                entry.subclass?.trim().toLowerCase() === root.owner[3]
                  ? entry.subclass
                  : formatProficiencyLabel(root.owner[3]),
              subclassSource: root.owner[4].toUpperCase(),
            }
          : undefined
      const id = getOptionalClassAdoptionKey(adoption)
      collect(
        classBuildChoice(
          entry,
          {
            id: JSON.stringify(['optional-class', id]),
            issueIds: [id],
            label: root.name,
            type: 'Optional Features',
            required: state.state === 'unavailable',
            status:
              state.state === 'active'
                ? 'complete'
                : state.state === 'unavailable'
                  ? 'unavailable'
                  : 'empty',
            selected:
              state.state === 'unselected' ? [] : [buildChoiceSource(root.name, root.source)],
            editor: { kind: 'optional-class', entry, id },
          },
          root.level,
          owner,
        ),
      )
    }
  const unavailable = activity.states.filter((row) => row.state === 'unavailable')
  for (const row of unavailable) {
    const owner = entries.find(
      (entry) =>
        entry.name.trim().toLowerCase() === row.root.owner[1] &&
        entry.source.trim().toLowerCase() === row.root.owner[2],
    )
    if (owner)
      issues.push(
        readinessIssue(
          getOptionalClassAdoptionKey(row.adoption),
          'blocking',
          'class',
          `Restore or clear ${row.root.name}`,
          row.root.replaces.length
            ? 'The adopted optional feature is unavailable. Its standard replacement remains reserved until you restore its source, clear it, or turn optional features off.'
            : 'The adopted optional feature is unavailable. Restore its source or clear the saved adoption.',
          classChoiceTarget(owner, row.root.level),
        ),
      )
  }
  const selections = new Map(
    getEffectiveClassChoiceSelections(character, calculation.classChoices.classes, catalogs)
      .filter((selection) => !selection.inactive)
      .map((selection) => [selection.choiceId, selection]),
  )
  if ([...selections.values()].some(({ selected }) => selected.some(isSuperiorTechnique))) {
    const routes = getEffectiveClassChoiceFeatureRoutes(
      character,
      catalogs,
      calculation.classChoices.prerequisites,
    )
    for (const { selection, option } of routes.selectedOptions) {
      if (option.entityType !== 'optionalFeature' || !option.source || !isSuperiorTechnique(option))
        continue
      const entry = findClassReference(
        { name: selection.className, source: selection.classSource },
        entries,
      )
      const setup = getOptionalFeatureFollowUp(
        character,
        `${option.name}|${option.source}`,
        catalogs,
      )
      if (!entry || !setup) continue
      const value = option.optionalFeatureFollowUp
      const resolved = resolveOptionalFeatureFollowUp(setup, value)
      const id = JSON.stringify([
        'optional-feature-follow-up',
        selection.choiceId,
        option.slotLevel,
      ])
      const destination = classChoiceTarget(entry, selection.classLevel, selection.choiceId)
      collect?.(
        classBuildChoice(
          entry,
          {
            id,
            issueIds: [id],
            label: `${option.name} Maneuver`,
            type: 'Features',
            required: true,
            status: resolved?.complete ? 'complete' : value ? 'invalid' : 'incomplete',
            selected:
              resolved?.picks.map(({ name, source }) => buildChoiceSource(name, source)) ?? [],
            editor: {
              kind: 'class-choice',
              entry,
              id: selection.choiceId,
              level: selection.classLevel,
            },
          },
          selection.classLevel,
          selection,
        ),
      )
      if (!resolved?.complete)
        issues.push(
          readinessIssue(
            id,
            'blocking',
            'class',
            `Finish setting up ${option.name}`,
            'Choose a maneuver from the current sources and its saving throw ability.',
            destination,
          ),
        )
    }
  }
  const companionStates = getCompanionSelectionStates(
    character,
    calculation.classChoices.classes,
    catalogs,
  )
  const featureOptionStates = [
    ...getFeatureOptionSelectionStates(
      character,
      calculation.classChoices.classes,
      catalogs,
      calculation.classChoices.prerequisites.knownWarlockCantrips,
    ),
    ...companionStates,
  ]
  const collectRecovery = (
    entry: CharacterClassEntry,
    selection: CharacterClassChoiceSelection,
  ) => {
    const { choiceId: id, label, classLevel: level, selected } = selection
    collect?.(
      classBuildChoice(
        entry,
        {
          id: classDecisionKey(entry, id, selection),
          issueIds: [
            classChoiceReadinessId(id),
            ...new Set(
              [
                level,
                ...selected.flatMap(({ slotLevel }) =>
                  slotLevel === undefined ? [] : [slotLevel],
                ),
              ].map((gain) => classDecisionKey(entry, id, selection, gain)),
            ),
          ],
          label,
          type: 'Features',
          required: true,
          status: 'unavailable',
          selected: selected.map(({ name, source }) => buildChoiceSource(name, source)),
          editor: { kind: 'class-choice', entry, id, level },
        },
        level,
        selection,
      ),
    )
  }
  const orderRecoveries = featureOptionStates.filter(
    (state) => state.classOrder && state.recovery && state.owner,
  )
  if (collect)
    for (const state of orderRecoveries) {
      if (state.owner) collectRecovery(state.owner, state.selection)
    }
  for (const state of featureOptionStates.filter(
    (row) =>
      (row.storm ||
        row.literalGroup ||
        isRevisedAffinityChoiceId(row.selection.choiceId) ||
        row.proficiency ||
        row.optionalPool ||
        row.psionic ||
        row.legacySubclass ||
        row.companion ||
        row.projectedBranch ||
        row.revisedInvocations) &&
      row.owner &&
      row.recovery,
  )) {
    const owner = state.owner
    if (!owner) continue
    if (
      state.proficiency &&
      unavailable.some(
        (row) =>
          row.root.target === decodeClassProficiencyChoiceId(state.selection.choiceId)?.target &&
          row.root.owner[1] === state.selection.className.trim().toLowerCase() &&
          row.root.owner[2] === state.selection.classSource.trim().toLowerCase(),
      )
    )
      continue
    collectRecovery(owner, state.selection)
    issues.push(
      readinessIssue(
        classChoiceReadinessId(state.selection.choiceId),
        'blocking',
        'class',
        state.revisedInvocations === 'blade-prerequisites'
          ? 'Review Pact of the Blade requirements'
          : state.revisedInvocations === 'prerequisites'
            ? 'Review Eldritch Invocation prerequisites'
            : state.revisedInvocations
              ? 'Review Eldritch Invocation cantrip targets'
              : state.enemy?.complete && !state.enemy.languageAvailable
                ? 'Restore or change Favored Enemy language'
                : `Restore or remove ${state.selection.label}`,
        state.revisedInvocations === 'blade-prerequisites'
          ? 'Restore the earned Warlock level and current Pact of the Blade, or remove the unavailable Invocation.'
          : state.revisedInvocations === 'prerequisites'
            ? 'Meet the saved Invocation’s class level and prerequisite choices, or remove it.'
            : state.revisedInvocations
              ? 'Choose a current eligible known Warlock cantrip for each saved Invocation, or remove the unavailable choice.'
              : state.enemy?.complete && !state.enemy.languageAvailable
                ? 'The confirmed language is unavailable. Restore its source, change the language confirmation, or clear this allocation. The enemy selection remains current.'
                : 'The saved choice cannot be matched to current source rules. Restore its source or remove the saved choice.',
        classChoiceTarget(owner, state.selection.classLevel, state.selection.choiceId),
      ),
    )
  }
  const availableSubclassTargets = new Set(
    (catalogs?.subclassFeatures ?? []).flatMap(
      (feature) => getSubclassFeatureIdentity(feature) ?? [],
    ),
  )

  for (const entry of entries) {
    const epicBoon = calculation.classChoices.epicBoonSlots.find((slot) =>
      findClassReference(slot.owner, [entry]),
    )
    const collectAdvancement = (
      level: number,
      selected: string[],
      status: BuildChoice['status'],
      label: string,
    ) => {
      const issueId = classAsiReadinessId(readinessClassKey(entry), level)
      collect?.(
        classBuildChoice(
          entry,
          {
            id: buildChoiceKey('advancement', entry.name, entry.source, level),
            issueIds: [issueId],
            label,
            type: 'Advancement',
            selected,
            status,
            required: true,
            editor: { kind: 'advancement', entry, level },
          },
          level,
        ),
      )
    }
    if (epicBoon)
      collectAdvancement(
        EPIC_BOON_LEVEL,
        epicBoon.asi
          ? Object.entries(epicBoon.asi.abilityChanges).map(([ability, bonus]) =>
              formatAbilityBonus(ability, bonus),
            )
          : epicBoon.feat
            ? [buildChoiceSource(epicBoon.feat.name, epicBoon.feat.source)]
            : [],
        epicBoon.state === 'selected'
          ? 'complete'
          : epicBoon.state === 'unavailable'
            ? 'unavailable'
            : epicBoon.state === 'conflict'
              ? 'invalid'
              : 'incomplete',
        'Epic Boon',
      )
    if (epicBoon && epicBoon.state !== 'selected') {
      const conflict = epicBoon.state === 'conflict'
      const unavailable = epicBoon.state === 'unavailable'
      issues.push(
        readinessIssue(
          classAsiReadinessId(readinessClassKey(entry), EPIC_BOON_LEVEL),
          'blocking',
          'class',
          conflict
            ? 'Resolve Epic Boon choices'
            : unavailable
              ? 'Restore or remove Epic Boon'
              : 'Choose an Epic Boon or feat',
          conflict
            ? 'More than one saved choice claims this advancement. Choose one feat or clear the saved choices.'
            : unavailable
              ? 'The advancement or saved selection cannot be verified. Restore its source or clear the saved choice.'
              : `${entry.name} has one advancement choice at class level ${EPIC_BOON_LEVEL}.`,
          classChoiceTarget(entry, EPIC_BOON_LEVEL),
        ),
      )
    }
    const classData = findClassReference(entry, calculation.classes)
    if (!classData) continue
    const subclassInfo = getSubclassSelectionInfo(classData)
    if (
      (classData.subclasses?.length ?? 0) > 0 &&
      subclassInfo.subclassLevel !== undefined &&
      entry.levels >= subclassInfo.subclassLevel &&
      !entry.subclass
    ) {
      issues.push(
        readinessIssue(
          classSubclassReadinessId(readinessClassKey(entry)),
          'blocking',
          'class',
          'Choose a subclass',
          `${entry.name} offers a subclass choice at class level ${subclassInfo.subclassLevel}.`,
          classChoiceTarget(entry, subclassInfo.subclassLevel),
        ),
      )
    }
    const subclassData = getSelectedSubclassData(classData, entry)
    if (
      collect &&
      (entry.subclass ||
        ((classData.subclasses?.length ?? 0) > 0 &&
          subclassInfo.subclassLevel !== undefined &&
          entry.levels >= subclassInfo.subclassLevel))
    ) {
      collect(
        classBuildChoice(
          entry,
          {
            id: buildChoiceKey('subclass', entry.name, entry.source),
            issueIds: [classSubclassReadinessId(readinessClassKey(entry))],
            label: 'Subclass',
            type: 'Features',
            required: true,
            status: subclassData ? 'complete' : entry.subclass ? 'unavailable' : 'incomplete',
            selected: entry.subclass
              ? [buildChoiceSource(entry.subclass, entry.subclassSource)]
              : [],
            editor: { kind: 'subclass', entry },
          },
          subclassInfo.subclassLevel,
        ),
      )
    }
    const subclassCatalogs = catalogs
      ? {
          ...catalogs,
          subclassFeatures: collectSubclassFeatures(
            getSelectedSubclassData(
              resolveClassReference(entry, calculation.lookups.primary),
              entry,
            ),
          ).filter((feature) => {
            const target = getSubclassFeatureIdentity(feature)
            return target !== undefined && availableSubclassTargets.has(target)
          }),
        }
      : undefined
    if (entry.subclass && !subclassData) {
      issues.push(
        readinessIssue(
          classSubclassReadinessId(readinessClassKey(entry)),
          'blocking',
          'class',
          `Restore ${entry.subclass}`,
          'The selected subclass cannot be resolved from its exact sourcebook printing.',
          classChoiceTarget(entry, subclassInfo.subclassLevel),
        ),
      )
    }

    const order = CLASS_ORDERS.find(
      (rule) =>
        entry.name.trim().toLowerCase() === rule.owner &&
        entry.source.trim().toLowerCase() === 'xphb',
    )
    const choices = getCharacterClassChoices(classData, subclassData, activity, catalogs)
    const hasOrderRecovery = orderRecoveries.some((state) => state.selection.choiceId === order?.id)
    const orderNeedsRecovery =
      order &&
      character.classChoiceSelections?.some(
        (row) => row.choiceId === order.id && row.selected.length > 0,
      ) &&
      !getCurrentClassOrder(character, order, calculation.classChoices.catalogs)
    const orderRulesUnavailable =
      order === PRIMAL_ORDER &&
      !!calculation.classChoices.catalogs &&
      (!choices.some((choice) => choice.id === order.id) ||
        (!getCurrentClassOrderOption(calculation.classChoices.catalogs, order, 'training') &&
          !getCurrentClassOrderOption(calculation.classChoices.catalogs, order, 'caster')))
    if (
      collect &&
      order &&
      orderRulesUnavailable &&
      !choices.some(({ id }) => id === order.id) &&
      !featureOptionStates.some(
        (state) => state.classOrder && state.selection.choiceId === order.id,
      )
    ) {
      collect(
        classBuildChoice(
          entry,
          {
            id: classDecisionKey(entry, order.id),
            issueIds: [classChoiceReadinessId(order.id)],
            label: order.name,
            type: 'Features',
            required: true,
            status: 'unavailable',
            selected: [],
          },
          1,
        ),
      )
    }
    if (order && (orderNeedsRecovery || orderRulesUnavailable))
      issues.push(
        readinessIssue(
          classChoiceReadinessId(order.id),
          'blocking',
          'class',
          `Review ${order.name}`,
          orderNeedsRecovery
            ? `Restore the exact ${order.name} and selected option sources or change the selection.`
            : `Restore the exact ${order.name} source to make this required choice.`,
          classChoiceTarget(entry, 1, order.id),
        ),
      )

    for (const original of choices) {
      if (original.id === epicBoon?.choiceId) continue
      const choice = resolveHistoricalProficiencyChoice(character, original)
      const savedChoice = selections.get(choice.id)
      const storedSelection = savedChoice?.selected ?? []
      const collectChoice = (
        status: BuildChoice['status'],
        level: number,
        selected: typeof storedSelection,
        filled: number,
        quota: number,
        earnedGain = false,
        historical = false,
      ) => {
        if (!collect) return
        const type = choice.proficiencyDomain
          ? buildProficiencyChoiceTypes[choice.proficiencyDomain]
          : choice.kind === 'feat'
            ? 'Feats'
            : 'Features'
        collect(
          classBuildChoice(
            entry,
            {
              id: classDecisionKey(entry, choice.id, choice.owner, earnedGain ? level : undefined),
              issueIds: [classChoiceReadinessId(choice.id)],
              label: choice.label,
              type,
              required: historical || quota > 0,
              status,
              selected: [
                ...selected.map(({ name, source }) => buildChoiceSource(name, source)),
                ...(savedChoice?.favoredEnemy?.language
                  ? [describeFavoredEnemyLanguage(savedChoice)]
                  : []),
              ],
              progress: quota > 0 ? { selected: filled, required: quota } : undefined,
              editor: {
                kind: 'class-choice',
                entry,
                id: choice.id,
                level: earnedGain ? level : undefined,
              },
            },
            level,
            choice.owner,
          ),
        )
      }
      if (
        choice.id === order?.id &&
        (hasOrderRecovery || orderNeedsRecovery || orderRulesUnavailable)
      ) {
        if (hasOrderRecovery) continue
        const retained =
          character.classChoiceSelections?.find(({ choiceId }) => choiceId === choice.id)
            ?.selected ?? []
        if (choice.level <= entry.levels)
          collectChoice(
            retained.length ? 'invalid' : 'unavailable',
            choice.level,
            retained,
            0,
            choice.minimumSelections,
          )
        continue
      }
      if (
        choice.id === ARMOR_REPLICATION_CHOICE_ID &&
        choice.level <= entry.levels &&
        !getArmorReplication(classData, subclassData, catalogs)?.available
      ) {
        collectChoice('unavailable', choice.level, storedSelection, 0, choice.minimumSelections)
        issues.push(
          readinessIssue(
            classChoiceReadinessId(choice.id),
            'blocking',
            'class',
            'Restore Armor Replication',
            'Restore the exact Improved Armorer and Replicate Magic Item rules for this required plan.',
            classChoiceTarget(entry, choice.level, choice.id),
          ),
        )
        continue
      }
      if (
        choice.level <= entry.levels &&
        getHistoricalProficiencyRule(choice.id) &&
        !getAutomaticToolFallback(choice.id) &&
        !selections.get(choice.id)?.proficiencyAtGain
      ) {
        collectChoice(
          'incomplete',
          choice.level,
          storedSelection,
          0,
          choice.minimumSelections,
          false,
          true,
        )
        issues.push(
          readinessIssue(
            classChoiceReadinessId(choice.id),
            'blocking',
            'class',
            `Confirm ${choice.owner.featureName} proficiency setup`,
            'Confirm whether you already had the proficiency when you gained this feature.',
            classChoiceTarget(entry, choice.level, choice.id),
          ),
        )
        continue
      }
      if (
        featureOptionStates.some(
          (state) => state.recovery && state.selection.choiceId === choice.id,
        )
      )
        continue
      const required = getRequiredChoiceSelectionCount(choice, entry.levels)
      if (required <= 0) {
        if (
          choice.level <= entry.levels &&
          choice.minimumSelections === 0 &&
          choice.maximumSelections > 0
        )
          collectChoice(
            storedSelection.length ? 'complete' : 'empty',
            choice.level,
            storedSelection,
            storedSelection.length,
            0,
          )
        continue
      }
      const choiceCatalogs =
        choice.owner.type === 'subclass' && !catalogs?.subclassTargets ? subclassCatalogs : catalogs
      if (choiceCatalogs && choice.fixedOptions?.length) {
        const earned = getEarnedFixedClassChoiceOptions(choice, choiceCatalogs, entry.levels)
        const missing = choice.fixedOptions.find(
          ({ level, option }) =>
            level <= entry.levels &&
            !earned.some((row) => row.option === option && row.level === level),
        )
        if (missing)
          issues.push(
            readinessIssue(
              `class-choice-fixed:${choice.id}`,
              'blocking',
              'class',
              `Restore ${missing.option.name}`,
              'Restore the exact source for the discipline this feature grants automatically.',
              classChoiceTarget(entry, missing.level, choice.id),
            ),
          )
      }
      const fighterStyle = getFighterStylePair(choice.id)
      const calculationCatalogs = calculation.classChoices.catalogs
      const routeCatalogs =
        fighterStyle && !choiceCatalogs?.classes && calculationCatalogs?.classes
          ? choiceCatalogs
            ? { ...choiceCatalogs, classes: calculationCatalogs.classes }
            : calculationCatalogs
          : choiceCatalogs
      const eligibleOptionKeys =
        choiceCatalogs &&
        choice.kind !== 'creature' &&
        !choice.optionFilter?.requiresMastery &&
        !fighterStyle
          ? new Set(
              resolveClassChoiceOptions(
                choice,
                choiceCatalogs,
                choice.kind === 'proficiency' ? storedSelection : [],
                entry.levels,
                character,
                calculation.classChoices.prerequisites.knownWarlockCantrips,
              )
                .filter(isClassChoiceOptionEligible)
                .map((option) => getClassChoiceOptionKey(option.reference)),
            )
          : undefined
      const effectiveRoutes = getEffectiveClassChoiceFeatureRoutes(
        character,
        routeCatalogs,
        calculation.classChoices.prerequisites,
      )
      const countedSelections =
        choice.kind === 'psionic' && character.mysticDisciplineReplacements?.length
          ? effectiveRoutes.selectedOptions
              .filter((row) => row.choice.id === choice.id)
              .map((row) => row.option)
          : eligibleOptionKeys
            ? storedSelection.filter(
                (option) =>
                  eligibleOptionKeys.has(getClassChoiceOptionKey(option)) &&
                  (!['classFeature', 'subclassFeature', 'optionalFeature', 'psionic'].includes(
                    option.entityType,
                  ) ||
                    (!!savedChoice &&
                      effectiveRoutes.featureIds.has(
                        getClassChoiceFeatureId(savedChoice, option),
                      ))),
              )
            : storedSelection
      const favoredEnemy = decodeFavoredEnemyChoiceId(choice.id)
      const count =
        choice.kind === 'creature'
          ? Number(
              companionStates.some(
                (state) => state.selection.choiceId === choice.id && state.creature,
              ),
            )
          : favoredEnemy
            ? isFavoredEnemySetupComplete(
                featureOptionStates.find((s) => s.selection.choiceId === choice.id),
              )
              ? 1
              : 0
            : choice.optionFilter?.requiresMastery
              ? (effectiveRoutes.masteredWeapons.get(choice.id)?.size ?? 0) +
                (effectiveRoutes.masteredCompanionFamilies.get(choice.id)?.size ?? 0)
              : fighterStyle && routeCatalogs?.classes
                ? effectiveRoutes.selectedOptions.filter(
                    ({ selection }) => selection.choiceId === choice.id,
                  ).length
                : countedSelections.length
      const gainLevels =
        getProgressiveChoiceGainCount(choice, choice.level) === undefined
          ? []
          : [...new Set(getClassChoiceSlotLevels(choice))].filter((level) => level <= entry.levels)
      const misplacedGain = gainLevels.find((level) => {
        const stored = storedSelection.filter(
          (option) =>
            getProgressiveChoiceReviewLevel(choice, option.slotLevel, entry.levels) === level,
        )
        return (
          stored.length > (getProgressiveChoiceGainCount(choice, level) ?? 0) ||
          stored.some((option) => option.slotLevel !== level)
        )
      })
      const pendingGain =
        misplacedGain ??
        gainLevels.find(
          (level) =>
            countedSelections.filter((option) => option.slotLevel === level).length <
            (getProgressiveChoiceGainCount(choice, level) ?? 0),
        )
      if (collect) {
        if (gainLevels.length && count === countedSelections.length) {
          for (const level of gainLevels) {
            const selected = storedSelection.filter(
              (option) =>
                getProgressiveChoiceReviewLevel(choice, option.slotLevel, entry.levels) === level,
            )
            const filled = countedSelections.filter((option) => option.slotLevel === level).length
            const quota = getProgressiveChoiceGainCount(choice, level) ?? 0
            if (quota)
              collectChoice(
                selected.length !== filled || filled > quota
                  ? 'invalid'
                  : filled < quota
                    ? 'incomplete'
                    : 'complete',
                level,
                selected,
                filled,
                quota,
                true,
              )
          }
        } else
          collectChoice(
            count === required && pendingGain === undefined
              ? 'complete'
              : misplacedGain !== undefined || (!favoredEnemy && storedSelection.length >= required)
                ? 'invalid'
                : 'incomplete',
            pendingGain ?? choice.level,
            storedSelection,
            count,
            required,
          )
      }
      if (count !== required || pendingGain !== undefined) {
        issues.push(
          readinessIssue(
            classChoiceReadinessId(choice.id),
            'blocking',
            'class',
            `Finish ${choice.label}`,
            decodeFavoredEnemyChoiceId(choice.id)
              ? 'Complete the enemy allocation and confirm its associated spoken language, or explicitly confirm that these enemies speak none.'
              : misplacedGain !== undefined
                ? `Review saved choices at class level ${misplacedGain}. Remove choices that exceed or do not match the earned slots.`
                : `${entry.name}: choose ${required} ${required === 1 ? 'selection' : 'selections'}; ${count} chosen.`,
            classChoiceTarget(entry, pendingGain ?? choice.level, choice.id),
          ),
        )
      }
    }
    for (const diagnostic of getCharacterClassChoiceDiagnostics(
      classData,
      subclassData,
      activity,
      catalogs,
    )) {
      if (
        (diagnostic.level ?? 1) > entry.levels ||
        hasFavoredEnemyRecovery(diagnostic, featureOptionStates) ||
        hasNaturalExplorerRecovery(diagnostic, featureOptionStates) ||
        hasClassProficiencyRecovery(diagnostic, featureOptionStates) ||
        hasRevisedHunterRecovery(diagnostic, featureOptionStates) ||
        hasProjectedBranchRecovery(diagnostic, featureOptionStates) ||
        (diagnostic.featureName === 'Elemental Affinity' &&
          featureOptionStates.some(
            (state) =>
              isRevisedAffinityChoiceId(state.selection.choiceId) &&
              state.recovery &&
              state.selection.className === entry.name &&
              state.selection.classSource === entry.source,
          )) ||
        (diagnostic.featureName === 'Deft Explorer' &&
          featureOptionStates.some(
            (state) =>
              state.proficiency &&
              state.recovery &&
              state.selection.className === entry.name &&
              state.selection.classSource === entry.source,
          ))
      )
        continue
      issues.push(
        readinessIssue(
          classChoiceDiagnosticReadinessId(
            readinessClassKey(entry),
            diagnostic.featureName,
            diagnostic.code,
            ['Natural Explorer', 'Favored Enemy'].includes(diagnostic.featureName) &&
              diagnostic.requiredChoice?.target.ref
              ? { ref: diagnostic.requiredChoice.target.ref, level: diagnostic.level ?? 1 }
              : undefined,
          ),
          'blocking',
          'class',
          `Review unresolved ${diagnostic.featureName} choice`,
          diagnostic.message,
          classChoiceTarget(entry, diagnostic.level ?? 1),
        ),
      )
    }

    for (const state of featureOptionStates) {
      if (state.selection.inactive) continue
      if (
        !state.owner ||
        state.owner.name !== entry.name ||
        state.owner.source !== entry.source ||
        !state.classData ||
        (state.selection.subclassName && !state.subclass)
      )
        continue
      if (
        (state.storm ||
          state.literalGroup ||
          isRevisedAffinityChoiceId(state.selection.choiceId) ||
          state.proficiency ||
          state.optionalPool ||
          state.companion ||
          state.projectedBranch ||
          state.revisedInvocations) &&
        state.recovery
      )
        continue
      if (state.recovery) {
        collectRecovery(entry, state.selection)
        issues.push(
          readinessIssue(
            classChoiceReadinessId(state.selection.choiceId),
            'blocking',
            'class',
            `Restore or remove ${state.selection.label}`,
            'The saved choice cannot be matched to a current earned source declaration. Restore its source or remove the saved choice.',
            classChoiceTarget(entry, state.selection.classLevel, state.selection.choiceId),
          ),
        )
      } else if (state.storm?.stages.some((stage) => !stage.available)) {
        issues.push(
          readinessIssue(
            `class-choice-storm:${state.selection.choiceId}`,
            'blocking',
            'class',
            'Restore Storm Aura dependent rules',
            state.storm.stages
              .filter((stage) => !stage.available)
              .map((stage) => `${stage.name} rules unavailable.`)
              .join(' '),
            classChoiceTarget(entry, state.choice?.level, state.selection.choiceId),
          ),
        )
      } else if (state.affinity && !state.affinity.available) {
        issues.push(
          readinessIssue(
            `class-choice-affinity:${state.selection.choiceId}`,
            'blocking',
            'class',
            'Restore Elemental Affinity rules',
            'The selected ancestry is retained, but the exact earned PHB Elemental Affinity rule cannot be verified.',
            classChoiceTarget(entry, state.choice?.level, state.selection.choiceId),
          ),
        )
      }
    }

    for (const level of classData.normalizedRules?.asiLevels ?? []) {
      if (level > entry.levels || (level === EPIC_BOON_LEVEL && epicBoon)) continue
      const abilityIncrease = (character.asiChoices ?? []).find((choice) =>
        isOwnedByClass(choice, entry, level),
      )
      const feat = [...(character.feats ?? []), ...(character.specialFeats ?? [])].find((feat) =>
        isOwnedByClass(feat, entry, level),
      )
      if (collect)
        collectAdvancement(
          level,
          abilityIncrease
            ? Object.entries(abilityIncrease.abilityChanges).map(([ability, bonus]) =>
                formatAbilityBonus(ability, bonus),
              )
            : feat
              ? [buildChoiceSource(feat.name, feat.source)]
              : [],
          abilityIncrease || feat ? 'complete' : 'incomplete',
          'Ability Score Improvement or Feat',
        )
      if (!abilityIncrease && !feat) {
        issues.push(
          readinessIssue(
            classAsiReadinessId(readinessClassKey(entry), level),
            'blocking',
            'class',
            'Choose an ability increase or feat',
            `${entry.name} has an unresolved advancement choice at class level ${level}.`,
            classChoiceTarget(entry, level),
          ),
        )
      }
    }
  }
  return issues
}
