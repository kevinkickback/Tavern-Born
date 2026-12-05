import { getSavantSpellbookGain } from '@/lib/5etools/savantSpellbookRules'
import {
  isInvocationRitualTranscriptionSlot,
  isSelectedInvocationRitualSlot,
} from '@/lib/5etools/selectedFeatureSpellIdentity'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getNativeRacialSpellOwners } from '@/lib/calculations/nativeRacialSpells'
import { getSpellProfileDisplayLabel } from '@/lib/calculations/raceDisplay'
import {
  buildSpellNameKeySet,
  getSpellNameKey,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import type { SpellcastingClassDetail } from '@/lib/calculations/spellProfiles.casting'
import { getSpellProfileSelectionCounts } from '@/lib/calculations/spellProfiles.profiles'
import {
  buildChoiceOwner,
  buildChoiceSource,
  buildClassChoiceOwner,
  type CollectBuildChoice,
} from '@/lib/character/buildChoices'
import {
  getManagedClassSpellFeatureLabel,
  managedClassSpellId,
} from '@/lib/character/managedClassSpellIdentity'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import { getManagedSpellSchoolAccess } from '@/lib/character/managedClassSpells'
import { groupManagedSpellPicks } from '@/lib/character/managedSpellPickGroups'
import { getSelectedFeatureCantripSetups } from '@/lib/character/selectedFeatureSpells'
import { capitalizeLabel } from '@/lib/displayLabels'
import {
  racialCastingAbilityReadinessId,
  spellChoiceReadinessId,
  spellProfileReadinessId,
} from '@/lib/navigation/readinessFocus'
import type { Spell5e } from '@/types/5etools'
import type { Character, SpellProfile } from '@/types/character'
import { readinessIssue } from './readinessIssue'
import type { CharacterReadinessIssue } from './types'

type SpellcastingDetail = SpellcastingClassDetail

function validateSpellProfile(
  profile: SpellProfile,
  detail: SpellcastingDetail,
): CharacterReadinessIssue[] {
  const issues: CharacterReadinessIssue[] = []
  const counts = getSpellProfileSelectionCounts(profile)
  if (detail.preparedSpellLimit != null && counts.prepared > detail.preparedSpellLimit) {
    issues.push(
      readinessIssue(
        spellProfileReadinessId('prepared-over-limit', detail.profileId),
        'blocking',
        'spells',
        `Reduce ${detail.className} prepared spells`,
        `${counts.prepared} are prepared, above the current limit of ${detail.preparedSpellLimit}.`,
      ),
    )
  }
  if (
    detail.isTruePreparedCaster &&
    (detail.preparedSpellLimit ?? 0) > 0 &&
    counts.prepared === 0
  ) {
    issues.push(
      readinessIssue(
        spellProfileReadinessId('prepared-empty', detail.profileId),
        'recommendation',
        'spells',
        `Prepare ${detail.className} spells`,
        'This character may be ready without a full list, but preparing spells will make the sheet more useful.',
      ),
    )
  }
  return issues
}

export function validateSpells(
  character: Character,
  calculation: CharacterCalculationContext,
  spellsByKey: Readonly<Record<string, Spell5e>> | undefined,
  collect?: CollectBuildChoice,
): CharacterReadinessIssue[] {
  character = calculation.character
  const details = calculation.classCasting.details
  const spellProfiles = character.spells.spellProfiles
  const knownReferences =
    spellsByKey &&
    new Set(
      Object.values(spellsByKey).map((spell) => getSpellReferenceKey(spell.name, spell.source)),
    )
  const profileById = new Map(spellProfiles.map((profile) => [profile.id, profile]))
  const issues = details.flatMap((detail) => {
    const profile = profileById.get(detail.profileId)
    if (profile) return validateSpellProfile(profile, detail)
    return [
      readinessIssue(
        spellProfileReadinessId('profile', detail.profileId),
        'blocking',
        'spells',
        `Configure ${detail.className} spellcasting`,
        'Spellcasting details for this class are missing.',
      ),
    ]
  })
  for (const profileId of new Set(
    calculation.dailyClassSpellStatuses.filter((row) => !row.active).map((row) => row.profileId),
  )) {
    const unavailable = calculation.dailyClassSpellStatuses.filter(
      (row) => row.profileId === profileId && !row.active,
    )
    issues.push(
      readinessIssue(
        spellProfileReadinessId('prepared-unavailable', profileId),
        'blocking',
        'spells',
        'Review unavailable prepared spells',
        `${unavailable.map((row) => `${row.reference}: ${row.reason}`).join(' ')} Restore their sources or unprepare the saved choices.`,
      ),
    )
  }

  const statuses = new Map(
    calculation.managedClassSpellStatuses.map((status) => [
      managedClassSpellId(status.choice.slot),
      status,
    ]),
  )
  const featureSetups = getSelectedFeatureCantripSetups(
    character,
    calculation.classChoices.catalogs,
    calculation.classChoices.prerequisites,
  )
  for (const setup of featureSetups) {
    if (!setup.reason || (setup.offered && setup.count)) continue
    issues.push(
      readinessIssue(
        `spells:feature-source:${JSON.stringify([setup.owner, setup.producer, setup.level])}`,
        'blocking',
        'sources',
        setup.sourceIssueTitle ?? `Review ${setup.name} spell choices`,
        setup.reason,
      ),
    )
  }
  for (const grant of calculation.fixedClassSpellStatuses) {
    if (grant.active) continue
    issues.push(
      readinessIssue(
        `spells:${grant.prepared ? 'class-fixed' : 'optional-fixed'}:${JSON.stringify([grant.owner, grant.target, grant.level, grant.reference])}`,
        'blocking',
        'sources',
        `Restore ${grant.featureName} spell: ${grant.reference}`,
        grant.reason ?? 'Restore the exact granted spell printing.',
      ),
    )
  }
  for (const grant of calculation.atWillInvocationSpellStatuses) {
    if (grant.spell) continue
    issues.push(
      readinessIssue(
        `spells:invocation-fixed:${grant.id}`,
        'blocking',
        'sources',
        `Restore ${grant.featureName} spell: ${grant.reference}`,
        grant.reason ?? 'Restore the exact granted spell printing from enabled content.',
      ),
    )
  }
  for (const entry of character.classProgression) {
    const groups = new Map<string, ReturnType<typeof getManagedClassSpellSlots>>()
    for (const slot of getManagedClassSpellSlots(
      entry,
      character,
      calculation.classChoices.catalogs,
      calculation.classChoices.prerequisites,
    )) {
      if (slot[1] === 'subclass-spell-replacement') continue
      const key = JSON.stringify(slot.slice(0, 4))
      groups.set(key, [...(groups.get(key) ?? []), slot])
    }
    for (const slots of groups.values()) {
      const rows = slots.map((slot) => statuses.get(managedClassSpellId(slot)))
      const active = rows.filter((row) => row?.active).length
      const unavailable = rows.flatMap((row) => (row && !row.active ? [row] : []))
      const level = slots[0][3]
      const savant = getSavantSpellbookGain(slots[0])
      const featureLabel = getManagedClassSpellFeatureLabel(slots[0])
      const selectedFeature = featureSetups.find((setup) => setup.producer === slots[0][2])?.name
      const kind = isSelectedInvocationRitualSlot(slots[0])
        ? `${selectedFeature ?? featureLabel ?? 'feature'} ritual`
        : slots[0][1] === 'feature-cantrip'
          ? `${selectedFeature ?? 'feature'} cantrip`
          : slots[0][1] === 'class-cantrip'
            ? 'cantrip'
            : slots[0][1] === 'class-arcanum'
              ? 'Mystic Arcanum'
              : savant
                ? `${featureLabel ?? 'Savant'} spellbook`
                : (featureLabel ?? 'spell')
      const issueId = `spells:managed:${managedClassSpellId(slots[0])}`
      const spellContext = calculation.classChoices.spellContext
      if (collect && spellContext) {
        const picks = groupManagedSpellPicks(
          slots.filter((slot) => !isInvocationRitualTranscriptionSlot(slot)),
          (slot) => getManagedSpellSchoolAccess(character, slot, spellContext),
        )
        for (const { slots: group, pool } of picks) {
          const states = group.map((slot) => statuses.get(managedClassSpellId(slot)))
          const filled = states.filter((state) => state?.active).length
          const owner = group[0][0]
          const poolLabel = pool.schools?.length
            ? pool.privileged
              ? ' · Unrestricted'
              : ' · School restricted'
            : ''
          const ordinal = picks.length > 1 && !poolLabel ? ` · Choice ${group[0][4] + 1}` : ''
          collect({
            id: JSON.stringify(['managed-spell', ...group.map(managedClassSpellId)]),
            issueIds: [issueId],
            label: `${capitalizeLabel(kind)}${poolLabel}${ordinal}`,
            ...buildClassChoiceOwner(
              entry,
              owner[0] === 'subclass' ? owner[3] : undefined,
              owner[0] === 'subclass' ? (entry.subclassSource ?? owner[4]) : undefined,
              owner[0] === 'subclass' ? entry.subclass : undefined,
            ),
            detail: `Level ${level}`,
            type: 'Spells',
            required: true,
            selected: states.flatMap((state) =>
              state
                ? [buildChoiceSource(state.choice.target.name, state.choice.target.source)]
                : [],
            ),
            status:
              filled === group.length
                ? 'complete'
                : states.some((state) => state && !state.active)
                  ? 'invalid'
                  : 'incomplete',
            progress: { selected: filled, required: group.length },
            editor: { kind: 'managed-spell', entry, slots: group },
            destination: `/build/class?${new URLSearchParams({ class: `${entry.name}|${entry.source}`, level: String(level) })}`,
          })
        }
      }
      if (active === slots.length) continue
      issues.push(
        readinessIssue(
          issueId,
          'blocking',
          'spells',
          `${unavailable.length ? 'Review' : 'Finish'} ${entry.name} ${kind} choices at level ${level}`,
          unavailable.length
            ? unavailable
                .map(
                  (row) => `${row.choice.target.name} (${row.choice.target.source}): ${row.reason}`,
                )
                .join(' ')
            : savant
              ? `${slots.length} extra spellbook ${slots.length === 1 ? 'choice is' : 'choices are'} earned here. ${active} of ${slots.length} complete.`
              : `${slots.length} choices are earned here; ${active} are active.`,
          `/build/class?${new URLSearchParams({ class: `${entry.name}|${entry.source}`, level: String(level) })}`,
        ),
      )
    }
  }

  const racialOwners = collect
    ? getNativeRacialSpellOwners(character, calculation.raceResolution)
    : []
  for (const profile of spellProfiles) {
    const label = getSpellProfileDisplayLabel(profile)
    if (profile.type === 'racial' && profile.racial) {
      if (collect) {
        const owner = racialOwners?.find((owner) => owner.id === profile.id)
        const base = {
          ...buildChoiceOwner(owner?.ownerType ?? 'race', owner?.name ?? label, owner?.source),
          type: 'Spells',
          required: true,
          destination: '/spells?view=racial',
        } as const
        const issueIds = [spellProfileReadinessId('profile', profile.id)]
        if (profile.racial.mode === 'alternative')
          collect({
            ...base,
            id: JSON.stringify(['racial-suite', profile.id]),
            issueIds,
            label: 'Spell Suite',
            selected: profile.racial.suite
              ? [profile.racial.suite.name ?? 'Selected spell suite']
              : [],
            status: !owner ? 'unavailable' : profile.racial.suite ? 'complete' : 'incomplete',
            editor: { kind: 'racial-spell', profileId: profile.id, control: 'suite' },
          })
        if (profile.racial.suite && profile.castingAbilityOptions?.length)
          collect({
            ...base,
            id: JSON.stringify(['racial-casting-ability', profile.id]),
            label: 'Spellcasting Ability',
            issueIds: [racialCastingAbilityReadinessId(profile.id)],
            destination: '/build/race',
            selected: profile.castingAbility ? [capitalizeLabel(profile.castingAbility)] : [],
            status: !owner ? 'unavailable' : profile.castingAbility ? 'complete' : 'incomplete',
            editor: { kind: 'racial-spell', profileId: profile.id, control: 'ability' },
          })
        for (const [index, choice] of (profile.choices ?? []).entries()) {
          const missing = knownReferences
            ? choice.selected.filter(
                (reference) => !knownReferences.has(getSpellReferenceKey(reference)),
              )
            : []
          collect({
            ...base,
            id: JSON.stringify(['racial-spell', profile.id, choice.id]),
            issueIds: [
              spellChoiceReadinessId(profile.id, choice.id),
              ...missing.map((reference) => `source:spell:${reference}`),
            ],
            label: `${choice.isCantrip ? 'Cantrips' : 'Spells'}${(profile.choices?.length ?? 0) > 1 ? ` · Choice ${index + 1}` : ''}`,
            selected: choice.selected.map((reference) => {
              const spell = parseSpellReference(reference)
              return buildChoiceSource(spell.name, spell.source)
            }),
            status: !owner
              ? 'unavailable'
              : missing.length
                ? 'invalid'
                : choice.selected.length === choice.count
                  ? 'complete'
                  : choice.selected.length > choice.count
                    ? 'invalid'
                    : 'incomplete',
            progress: { selected: choice.selected.length, required: choice.count },
            editor: { kind: 'racial-spell', profileId: profile.id, choiceId: choice.id },
          })
        }
      }
      if (profile.racial.mode === 'alternative' && !profile.racial.suite)
        issues.push(
          readinessIssue(
            spellProfileReadinessId('profile', profile.id),
            'blocking',
            'spells',
            `Choose ${label} spell suite`,
            'Choose one of the racial spell suites.',
          ),
        )
      if (profile.racial.suite && profile.castingAbilityOptions?.length && !profile.castingAbility)
        issues.push(
          readinessIssue(
            racialCastingAbilityReadinessId(profile.id),
            'blocking',
            'spells',
            `Choose ${label} casting ability`,
            'Choose the ability used for these spells.',
            '/build/race',
          ),
        )
    }
    for (const choice of profile.choices ?? []) {
      if (choice.selected.length !== choice.count) {
        issues.push(
          readinessIssue(
            spellChoiceReadinessId(profile.id, choice.id),
            'blocking',
            'spells',
            `Finish ${label} spell choices`,
            `${choice.count} spell choices are available; ${choice.selected.length} chosen.`,
          ),
        )
      }
    }
  }

  if (spellsByKey && knownReferences) {
    const knownNames = buildSpellNameKeySet(Object.values(spellsByKey).map((spell) => spell.name))
    const selected = spellProfiles.flatMap((profile) =>
      [
        ...profile.cantrips,
        ...profile.spellsKnown,
        ...profile.preparedSpells,
        ...(profile.fixedSpells ?? []),
        ...(profile.alwaysPreparedSpells ?? []),
      ].map((name) => ({ name, racial: profile.type === 'racial' })),
    )
    const selectedByIdentity = new Map(
      selected.map((target) => [
        target.racial ? getSpellReferenceKey(target.name) : getSpellNameKey(target.name),
        target,
      ]),
    )
    for (const { name, racial } of selectedByIdentity.values()) {
      if (
        racial
          ? knownReferences.has(getSpellReferenceKey(name))
          : knownNames.has(getSpellNameKey(name))
      )
        continue
      issues.push(
        readinessIssue(
          `source:spell:${name}`,
          'blocking',
          'sources',
          `Restore the source for ${name}`,
          'A selected spell cannot be resolved from the enabled or cached content.',
        ),
      )
    }
  }
  return issues
}
