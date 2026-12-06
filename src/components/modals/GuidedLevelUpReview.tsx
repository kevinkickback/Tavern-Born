import {
  BookOpen,
  Heart,
  type Icon,
  MagicWand,
  Medal,
  Star,
  TrendUp,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCharacterReadiness } from '@/hooks/character/useCharacterReadiness'
import { getRequiredChoiceSelectionCount } from '@/lib/5etools/classChoiceNormalization'
import {
  getSelectedSubclassData,
  getSubclassSelectionInfo,
  resolveClassProgressionRules,
} from '@/lib/5etools/classData'
import { getClassFeatureIdentity } from '@/lib/5etools/classFeatureIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { ABILITY_NAMES } from '@/lib/calculations/abilityScores'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getASILevelsFromClass, getProficiencyBonus } from '@/lib/calculations/gameRules'
import { getSpellProfileDisplayLabel } from '@/lib/calculations/raceDisplay'
import {
  getSpellNameKey,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { getCharacterClassChoices } from '@/lib/character/classChoiceOptions'
import { refreshClassProficiencyState } from '@/lib/character/classProficiencySelections'
import { EPIC_BOON_LEVEL } from '@/lib/character/epicBoonSlots'
import { resolveAvailableHistoricalChoices } from '@/lib/character/historicalProficiencyChoices'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import { optionalClassOwner } from '@/lib/character/optionalClassFeatureIdentity'
import { getEffectiveMaxHP, getTotalCharacterLevel } from '@/lib/characterUtils'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getClassSpellGainsByLevel } from '@/pages/build/class/hooks/useClassSpellChoiceController'
import { getLevelUpProgressionChanges } from '@/pages/build/class/model/levelUpProgression'
import {
  getClassChoiceGainCount,
  getDisplayedClassFeatures,
} from '@/pages/build/class/model/pageUtils'
import type { Class5e, Subclass5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { GuidedLevelUpItem, guidedLevelRow, guidedLevelSurface } from './GuidedLevelUpItem'
import { getGuidedSubclassFeatures } from './guidedSubclassFeatures'

function spellsByOwner(context: CharacterCalculationContext) {
  const { character } = context
  const spells = new Map<string, { reference: string; owner: string }>()
  for (const profile of character.spells.spellProfiles) {
    const entry = findClassReference(
      { name: profile.className, source: profile.classSource },
      character.classProgression,
    )
    const label = profile.className ?? getSpellProfileDisplayLabel(profile)
    const owner = profile.classSource ? label + ' (' + profile.classSource + ')' : label
    for (const [status, references] of [
      ['Cantrip', profile.cantrips],
      ['Known', profile.spellsKnown],
      ['Prepared', profile.preparedSpells],
      ['Fixed grant', profile.fixedSpells ?? []],
      ['Always prepared', profile.alwaysPreparedSpells ?? []],
    ] as const) {
      for (const reference of references) {
        const referenceKey = getSpellReferenceKey(reference)
        spells.set(JSON.stringify([profile.id, referenceKey, status]), { reference, owner })
        if (!entry || profile.type !== 'class') continue
        const tags = character.provenance.spells[getSpellNameKey(reference)] ?? []
        for (const tag of tags) {
          const printedOwner =
            tag.sourceType === 'class'
              ? { name: entry.name, source: entry.source }
              : tag.sourceType === 'subclass'
                ? { name: entry.subclass, source: entry.subclassSource }
                : undefined
          if (
            !printedOwner?.name ||
            tag.grantType !== 'fixed' ||
            normalizeOwnerIdentity(tag.sourceName) !== normalizeOwnerIdentity(printedOwner.name) ||
            normalizeOwnerIdentity(tag.sourceRef) !== normalizeOwnerIdentity(printedOwner.source) ||
            getSpellReferenceKey(reference, tag.grantSource ?? '') !== referenceKey
          ) {
            continue
          }
          spells.set(
            JSON.stringify([
              profile.id,
              referenceKey,
              tag.sourceType,
              normalizeOwnerIdentity(tag.sourceName),
              normalizeOwnerIdentity(tag.sourceRef),
              tag.grantVariant,
            ]),
            { reference, owner: printedOwner.name },
          )
        }
      }
    }
  }
  for (const cast of context.fixedClassSpellStatuses) {
    if (!cast.active || !cast.castOnly) continue
    spells.set(
      JSON.stringify([cast.owner, cast.target, cast.level, getSpellReferenceKey(cast.reference)]),
      { reference: cast.reference, owner: cast.featureName },
    )
  }
  return spells
}

export function GuidedLevelUpReview({
  character,
  projected,
  before,
  after,
  rules,
  classLevel,
  subclass,
  subclassAvailable,
  levelPreview = false,
  showHitPoints = true,
}: {
  character: Character
  projected: Character
  before: CharacterCalculationContext
  after: CharacterCalculationContext
  rules: Class5e
  classLevel: number
  subclass?: Subclass5e
  subclassAvailable?: boolean
  levelPreview?: boolean
  showHitPoints?: boolean
}) {
  const beforeReadiness = useCharacterReadiness(levelPreview ? null : character)
  const afterReadiness = useCharacterReadiness(levelPreview ? null : projected)
  const previousIssues = new Map(beforeReadiness?.blockingIssues.map((issue) => [issue.id, issue]))
  const newIssues =
    afterReadiness?.blockingIssues.filter((issue) => {
      const previous = previousIssues.get(issue.id)
      return (
        !previous || previous.title !== issue.title || previous.explanation !== issue.explanation
      )
    }) ?? []
  const stillOpen = (afterReadiness?.blockingIssues.length ?? 0) - newIssues.length
  const previousHP = getEffectiveMaxHP(
    character,
    before.classes,
    before.abilityScores.total,
    before.effects.sourceDeclarations,
  )
  const projectedHP = getEffectiveMaxHP(
    projected,
    after.classes,
    after.abilityScores.total,
    after.effects.sourceDeclarations,
  )
  const oldLevel = getTotalCharacterLevel(character)
  const newLevel = getTotalCharacterLevel(projected)
  const changes: {
    key?: string
    label: string
    from: string | number
    to: string | number
    icon?: Icon
  }[] = []
  if (!levelPreview) {
    changes.push(
      { label: 'Character level', from: oldLevel, to: newLevel, icon: TrendUp },
      { label: `${rules.name} class level`, from: classLevel - 1, to: classLevel, icon: TrendUp },
    )
    if (showHitPoints)
      changes.push({ label: 'Maximum HP', from: previousHP, to: projectedHP, icon: Heart })
  }
  const oldProficiency = getProficiencyBonus(oldLevel)
  const newProficiency = getProficiencyBonus(newLevel)
  if (oldProficiency !== newProficiency) {
    changes.push({
      label: 'Proficiency bonus',
      icon: Medal,
      from: `+${oldProficiency}`,
      to: `+${newProficiency}`,
    })
  }
  for (const ability of ABILITY_NAMES) {
    const from = before.abilityScores.total[ability]
    const to = after.abilityScores.total[ability]
    if (from !== to)
      changes.push({ label: ability[0].toUpperCase() + ability.slice(1), from, to, icon: TrendUp })
  }
  for (const [label, pool] of [
    ['Spell slots', 'mergedSharedWithUsage'],
    ['Pact slots', 'mergedPactWithUsage'],
  ] as const) {
    for (let level = 1; level <= 9; level += 1) {
      const from = before.classCasting.slots[pool][level]?.max ?? 0
      const to = after.classCasting.slots[pool][level]?.max ?? 0
      if (from !== to)
        changes.push({ label: `${label} · level ${level}`, from, to, icon: MagicWand })
    }
  }

  const entry = findClassReference(rules, projected.classProgression)
  const currentRules = entry
    ? resolveClassProgressionRules(
        { name: entry.name, source: entry.source },
        after.lookups.primary.classChoiceClasses ?? [],
      )
    : undefined
  const catalogs = after.classChoices.catalogs
  const currentSubclass = entry ? getSelectedSubclassData(currentRules, entry) : undefined
  const classFeatures =
    currentRules && catalogs
      ? getDisplayedClassFeatures(currentRules, catalogs).filter(
          (feature) => feature.level === classLevel,
        )
      : []
  const activity = currentRules && createOptionalClassFeatureActivity(after.character, catalogs)
  const activeClassFeatures =
    currentRules && activity
      ? classFeatures.filter((feature) => {
          const target = getClassFeatureIdentity(feature)
          return (
            !!target &&
            activity.declared(
              optionalClassOwner(currentRules),
              target,
              classLevel,
              undefined,
              feature.isClassFeatureVariant === true,
            )
          )
        })
      : []
  const subclassFeatures = entry
    ? getGuidedSubclassFeatures(projected, entry, classLevel, currentRules, catalogs, subclass)
    : []
  const gainedFeatures = [...activeClassFeatures, ...subclassFeatures]
  const features = gainedFeatures.map((feature) => `${feature.name} (${feature.source})`)
  const levelChoices: {
    key?: string
    label: string
    related?: string[]
    detail?: string
    count?: number
    feature?: { name?: string; source?: string }
  }[] = []
  const proficiencies: { label: string; values: string[] }[] = []
  if (levelPreview) {
    const tables = [
      ...(currentRules?.classTableGroups ?? []),
      ...(Array.isArray(currentSubclass?.subclassTableGroups)
        ? currentSubclass.subclassTableGroups
        : []),
    ]
    changes.push(...getLevelUpProgressionChanges(before, after, rules, tables, classLevel))
    if (subclassAvailable) {
      const { subclassFeatureName } = getSubclassSelectionInfo(currentRules)
      levelChoices.push({
        label: subclassFeatureName ?? 'Subclass',
        detail: subclass ? `${subclass.name} (${subclass.source})` : 'Choose a subclass',
      })
    }
    const boon =
      classLevel === EPIC_BOON_LEVEL && entry
        ? after.classChoices.epicBoonSlots.find((slot) => findClassReference(entry, [slot.owner]))
        : undefined
    if (boon) levelChoices.push({ label: 'Epic Boon', detail: 'Choose a boon' })
    else if (getASILevelsFromClass(currentRules).includes(classLevel)) {
      levelChoices.push({ label: 'Ability Score Improvement', detail: 'Ability scores or feat' })
    }
    if (currentRules) {
      const choiceActor = catalogs
        ? refreshClassProficiencyState(after.character, catalogs.classes ?? [], {
            ...catalogs,
            featExpertiseFeats: after.classChoices.feats,
          })
        : after.character
      const activity = createOptionalClassFeatureActivity(choiceActor, catalogs)
      const available = resolveAvailableHistoricalChoices(
        choiceActor,
        getCharacterClassChoices(currentRules, currentSubclass, activity, catalogs),
      )
      for (const choice of available) {
        if (choice.id === boon?.choiceId) continue
        const gains = getClassChoiceGainCount(choice, classLevel)
        if (choice.level !== classLevel && !gains) continue
        const count = gains ?? getRequiredChoiceSelectionCount(choice, classLevel)
        const invocations =
          choice.source.kind === 'optional-feature-progression' &&
          choice.optionFilter?.featureTypes?.join() === 'EI'
        levelChoices.push({
          key: choice.id,
          label: choice.label,
          detail: count > 1 ? `${count} choices` : 'Choose an option',
          related: invocations ? ['Invocations', 'Invocations Known'] : undefined,
          count,
          feature: { name: choice.owner.featureName, source: choice.owner.featureSource },
        })
      }
      const spells = getClassSpellGainsByLevel(
        after.character,
        after,
        currentRules,
        currentSubclass,
      ).get(classLevel)
      const cantrips = spells?.picksByDomain?.['class-cantrip'] ?? 0
      const featureCantrips = (spells?.cantrips ?? 0) - cantrips
      const spellbook = spells?.picksByDomain?.['class-spellbook'] ?? 0
      const known = spells?.picksByDomain?.['class-known'] ?? 0
      const otherSpells = (spells?.spells ?? 0) - spellbook - known
      if (cantrips)
        levelChoices.push({
          label: 'Cantrips',
          related: ['Cantrips Known'],
          count: cantrips,
          detail: `Choose ${cantrips}`,
        })
      if (featureCantrips)
        levelChoices.push({ label: 'Feature cantrips', detail: `Choose ${featureCantrips}` })
      if (known)
        levelChoices.push({
          label: 'Spells',
          related: ['Prepared Spells', 'Spells Known'],
          count: known,
          detail: `Choose ${known}`,
        })
      if (spellbook)
        levelChoices.push({
          label: 'Spellbook',
          detail: `Choose ${spellbook} ${spellbook === 1 ? 'spell' : 'spells'}`,
        })
      if (otherSpells)
        levelChoices.push({ label: 'Feature spells', detail: `Choose ${otherSpells}` })
      if (spells?.savantSpellbook)
        levelChoices.push({
          label: spells.savantSpellbook.name,
          detail: `${spells.savantSpellbook.count} spellbook choices`,
        })
      if (spells?.spellbookSpecialty)
        levelChoices.push({
          label: spells.spellbookSpecialty.name,
          detail: `${spells.spellbookSpecialty.count} spellbook choices`,
        })
      if (spells?.canSwap) levelChoices.push({ label: 'Replace a spell' })
      if (spells?.canTranscribeRituals) levelChoices.push({ label: 'Transcribe rituals' })
    }
    for (const [key, label] of [
      ['armor', 'Armor'],
      ['weapons', 'Weapons'],
      ['tools', 'Tools'],
      ['skills', 'Skills'],
      ['expertise', 'Expertise'],
      ['languages', 'Languages'],
      ['savingThrows', 'Saving throws'],
    ] as const) {
      const previous = new Set(before.character.proficiencies[key].map(normalizeKey))
      const values = after.character.proficiencies[key].filter(
        (value) => !previous.has(normalizeKey(value)),
      )
      if (values.length) proficiencies.push({ label, values })
    }
  }
  const priorFeatKeys = new Set(
    character.feats.map(({ name, source }) => JSON.stringify([name, source])),
  )
  const newFeats = projected.feats.filter(
    ({ name, source }) => !priorFeatKeys.has(JSON.stringify([name, source])),
  )
  const priorChoices = new Map(
    character.classChoiceSelections?.map((choice) => [choice.choiceId, choice.selected]),
  )
  const chosenOptions = (projected.classChoiceSelections ?? []).filter(
    (choice) =>
      choice.selected.length > 0 &&
      JSON.stringify(choice.selected) !== JSON.stringify(priorChoices.get(choice.choiceId)),
  )
  const disciplineChanges = (projected.mysticDisciplineReplacements ?? []).filter(
    (replacement) =>
      !character.mysticDisciplineReplacements?.some(
        (prior) => prior.classLevel === replacement.classLevel,
      ),
  )
  const oldSpells = spellsByOwner(before)
  const newSpells = spellsByOwner(after)
  type SpellChange = { name: string; owners: Set<string> }
  const spellChanges = {
    Added: new Map<string, SpellChange>(),
    Removed: new Map<string, SpellChange>(),
  }
  const describeSpellChange = ({ name, owners }: SpellChange) =>
    owners.size ? name + ' · ' + [...owners].join(' / ') : name
  for (const [action, current, other, context] of [
    ['Added', newSpells, oldSpells, after],
    ['Removed', oldSpells, newSpells, before],
  ] as const) {
    const otherPrintings = new Set(
      [...other.values()].map(({ reference }) => getSpellReferenceKey(reference)),
    )
    for (const [key, { reference, owner }] of current) {
      if (other.has(key)) continue
      const printing = getSpellReferenceKey(reference)
      const change = spellChanges[action].get(printing)
      if (change) {
        if (otherPrintings.has(printing)) change.owners.add(owner)
        continue
      }
      const { name, source } = parseSpellReference(reference)
      const spellName =
        resolveSpellReference(reference, context.lookups.primary.spellsByKey ?? {})?.name ?? name
      spellChanges[action].set(printing, {
        name: source ? spellName + ' (' + source.toUpperCase() + ')' : spellName,
        owners: new Set(otherPrintings.has(printing) ? [owner] : []),
      })
    }
  }

  if (levelPreview) {
    const repeatedFeatures = new Set<string>()
    for (const { key, label } of changes) {
      if (!key?.startsWith('table:')) continue
      const column = normalizeKey(label)
      if (normalizeKey(rules.name) === 'rogue' && column === 'sneak attack')
        repeatedFeatures.add('sneak attack')
      if (
        normalizeKey(rules.name) === 'warlock' &&
        ['invocations', 'invocations known'].includes(column)
      )
        repeatedFeatures.add('eldritch invocations')
    }
    const rows: {
      key: string
      label: string
      matchLabel: string
      value?: string
      delta?: number
      featureSource?: string
    }[] = [
      ...changes.map(({ key, label, from, to }) => ({
        key: key ?? JSON.stringify([label, from, to]),
        label,
        matchLabel: normalizeKey(label),
        value: from === '—' ? String(to) : `${from} → ${to}`,
        delta: Number(to) - Number(from === '—' ? 0 : from),
      })),
      ...[
        ...activeClassFeatures.filter(
          (feature) =>
            normalizeKey(feature.source) !== normalizeKey(rules.source) ||
            !repeatedFeatures.has(normalizeKey(feature.name)),
        ),
        ...subclassFeatures,
      ].map(({ name, source }) => ({
        key: JSON.stringify([name, source]),
        label: `${name} (${source})`,
        matchLabel: normalizeKey(name),
        featureSource: normalizeKey(source),
      })),
    ]
    for (const { key, label, related, detail, count, feature } of levelChoices) {
      const names = [label, ...(related ?? [])].map(normalizeKey)
      const counted = rows.some(
        (row) =>
          row.delta !== undefined &&
          names.includes(row.matchLabel) &&
          count !== undefined &&
          count === row.delta,
      )
      const matchingFeature = rows.find((row) => {
        if (row.featureSource === undefined) return false
        return feature?.name && feature.source
          ? row.matchLabel === normalizeKey(feature.name) &&
              row.featureSource === normalizeKey(feature.source)
          : names.includes(row.matchLabel)
      })
      if (counted) {
        if (matchingFeature && !matchingFeature.value) rows.splice(rows.indexOf(matchingFeature), 1)
        continue
      }
      if (matchingFeature && !matchingFeature.value && detail) {
        const extra = label.toLowerCase().startsWith(`${matchingFeature.matchLabel} `)
          ? label.slice(matchingFeature.matchLabel.length + 1)
          : label
        matchingFeature.value =
          normalizeKey(label) === matchingFeature.matchLabel ? detail : `${extra} · ${detail}`
      } else {
        rows.push({
          key: `choice:${key ?? label}`,
          label,
          matchLabel: normalizeKey(label),
          value: detail,
        })
      }
    }
    for (const { label, values } of proficiencies) {
      rows.push({
        key: `proficiency:${label}`,
        label,
        matchLabel: normalizeKey(label),
        value: values.join(', '),
      })
    }
    for (const [action, spells] of Object.entries(spellChanges)) {
      for (const [printing, change] of spells) {
        const label = action + ' ' + describeSpellChange(change)
        rows.push({
          key: JSON.stringify(['spell', action, printing]),
          label,
          matchLabel: normalizeKey(change.name),
        })
      }
    }
    return rows.length ? (
      <dl className="divide-y divide-border text-sm">
        {[...new Map(rows.map((row) => [row.key, row])).values()].map(({ key, label, value }) => (
          <div key={key} className={guidedLevelRow}>
            <dt>{label}</dt>
            <dd className={value ? 'text-right font-medium tabular-nums text-primary' : 'sr-only'}>
              {value ?? 'Gained'}
            </dd>
          </div>
        ))}
      </dl>
    ) : (
      <p className="px-3 py-2.5 text-sm text-muted-foreground">
        This level has no additional features or choices.
      </p>
    )
  }

  return (
    <div className="space-y-4 text-sm">
      {changes.length > 0 && (
        <dl className={`${guidedLevelSurface} divide-y divide-border`}>
          {[...new Map(changes.map((change) => [JSON.stringify(change), change]))].map(
            ([key, { label, from, to, icon: ChangeIcon }]) => (
              <div key={key} className={guidedLevelRow}>
                <dt className="flex items-center gap-2">
                  {ChangeIcon && (
                    <ChangeIcon
                      className="size-4 shrink-0 text-primary"
                      weight="duotone"
                      aria-hidden
                    />
                  )}
                  {label}
                </dt>
                <dd className="font-semibold tabular-nums text-primary">
                  {from} → {to}
                </dd>
              </div>
            ),
          )}
        </dl>
      )}
      {(subclass || features.length > 0) && (
        <GuidedLevelUpItem
          title="Gained features"
          icon={<BookOpen className="size-4" weight="duotone" aria-hidden />}
          summary={
            <ul className="list-inside list-disc text-muted-foreground">
              {subclass && (
                <li>
                  {subclass.name} ({subclass.source})
                </li>
              )}
              {[...new Set(features)].map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          }
        />
      )}
      {(chosenOptions.length > 0 || newFeats.length > 0 || disciplineChanges.length > 0) && (
        <GuidedLevelUpItem
          title="Selected options"
          icon={<Star className="size-4" weight="duotone" aria-hidden />}
          summary={
            <ul className="list-inside list-disc text-muted-foreground">
              {disciplineChanges.map(({ classLevel, from, to }) => (
                <li key={classLevel}>
                  Discipline · {from.name} ({from.source}) → {to.name} ({to.source})
                </li>
              ))}
              {newFeats.map(({ name, source }) => (
                <li key={`${name}|${source}`}>
                  {name} ({source})
                </li>
              ))}
              {chosenOptions.map((choice) => (
                <li key={choice.choiceId}>
                  {choice.label} ·{' '}
                  {choice.selected
                    .map((option) =>
                      option.source ? `${option.name} (${option.source})` : option.name,
                    )
                    .join(', ')}
                </li>
              ))}
            </ul>
          }
        />
      )}
      {(spellChanges.Added.size > 0 || spellChanges.Removed.size > 0) && (
        <GuidedLevelUpItem
          title="Spell changes"
          icon={<MagicWand className="size-4" weight="duotone" aria-hidden />}
          summary={
            <dl className="space-y-1 text-muted-foreground">
              {Object.entries(spellChanges).map(
                ([action, spells]) =>
                  spells.size > 0 && (
                    <div className="flex flex-wrap gap-x-2" key={action}>
                      <dt className="font-medium text-foreground">{action}</dt>
                      <dd>{[...spells.values()].map(describeSpellChange).join(', ')}</dd>
                    </div>
                  ),
              )}
            </dl>
          }
        />
      )}
      {newIssues.length > 0 && (
        <GuidedLevelUpItem
          warning
          title="New or changed choices"
          icon={<WarningCircle className="size-4" weight="duotone" aria-hidden />}
          summary={
            <>
              <ul className="list-inside list-disc text-muted-foreground">
                {newIssues.map((issue) => (
                  <li key={issue.id}>
                    <span className="font-medium">{issue.title}</span> · {issue.explanation}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">
                These choices can be completed in the Editor after applying.
              </p>
            </>
          }
        />
      )}
      {stillOpen > 0 && (
        <p className="text-xs text-muted-foreground">
          {stillOpen} {stillOpen === 1 ? 'item was' : 'items were'} already pending before this
          level.
        </p>
      )}
    </div>
  )
}
