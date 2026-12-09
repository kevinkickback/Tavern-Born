import {
  Backpack,
  Books,
  Certificate,
  Coin,
  Heartbeat,
  type Icon,
  MagicWand,
  PawPrint,
  Sparkle,
  Star,
  Sword,
  X,
} from '@phosphor-icons/react'
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { getCompanionOrigin, getCompanionOriginIcon } from '@/components/character/companionOrigin'
import { PactWeaponControls } from '@/components/character/PactWeaponControls'
import { GameContent } from '@/components/editor/GameContent'
import { RulesPreviewButton } from '@/components/editor/RulesPreviewButton'
import { getSpellPreviewDescriptor } from '@/components/editor/rulesPreviewReferences'
import { SourcesAccordion } from '@/components/provenance/SourcesAccordion'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollableTabStrip } from '@/components/ui/ScrollableTabStrip'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useCharacterActions } from '@/hooks/character/useCharacterActions'
import { useClassResources } from '@/hooks/character/useClassResources'
import { useCommitClassChoice } from '@/hooks/character/useCommitClassChoice'
import type { HitPointsState } from '@/hooks/character/useHitPoints'
import { useSavingThrows } from '@/hooks/character/useSavingThrows'
import type { SkillsState } from '@/hooks/character/useSkills'
import { useSpellSlots } from '@/hooks/character/useSpellSlots'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import {
  useItemLookup,
  useRetainedCharacterDetails,
  useSpellLookup,
} from '@/hooks/data/useGameData'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { findClassReference } from '@/lib/5etools/classReference'
import { getClassResourceRuleTarget } from '@/lib/5etools/classRuleNormalization'
import { getEarnedDirectClassFeature } from '@/lib/5etools/earnedClassFeatureSource'
import { resolveItemReferences } from '@/lib/5etools/itemResolvers'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { formatModifier } from '@/lib/calculations/abilityScores'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getEffectiveDefensiveTraits } from '@/lib/calculations/defensiveTraits'
import { isCharacterEffectActive } from '@/lib/calculations/effects'
import { getProficiencyCheckNoteRows } from '@/lib/calculations/proficiencyCheckNotes'
import {
  getRacialSourceDisplayName,
  getSpellProfileDisplayLabel,
} from '@/lib/calculations/raceDisplay'
import { getRaceTraits } from '@/lib/calculations/raceUtils'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getCurrentWeaponProficiencies } from '@/lib/calculations/weaponProficiency'
import { getInvocationCantripLabel } from '@/lib/character/classChoiceIdentity'
import { effectiveDeclaredEntries } from '@/lib/character/classFeatureActivityView'
import { removeManualExpertiseCommand } from '@/lib/character/commands/expertiseCommands'
import { projectProficiencyCommandResult } from '@/lib/character/commands/proficiencyProjection'
import {
  getCalculatedCompanionRoster,
  type RosterCompanion,
} from '@/lib/character/companionDetails'
import { getCharacterCompanionStats, getCompanionStatFacts } from '@/lib/character/companionStats'
import { hasManualExpertise } from '@/lib/character/expertiseOwnership'
import {
  createOptionalClassFeatureActivity,
  getActiveOptionalClassFeatureDeclarations,
} from '@/lib/character/optionalClassFeatureActivity'
import { capitalizeLabel, formatProficiencyLabel } from '@/lib/displayLabels'
import { getAllProficiencyRows } from '@/lib/provenance'
import { normalizeKey } from '@/lib/provenance/normalization'
import {
  getEntryWithHoverTitles,
  getItemPreviewEntries,
  type RecursiveLookup,
} from '@/lib/renderer/recursiveTooltip'
import { cn } from '@/lib/utils'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import type { Spell5e } from '@/types/5etools'
import type { CharacterAction } from '@/types/actions'
import type { Feat, Feature } from '@/types/character'
import '@/components/ui/underlineTabs.css'

const ACTION_GROUPS: Array<{ kind: CharacterAction['kind']; label: string }> = [
  { kind: 'attack', label: 'Attacks' },
  { kind: 'action', label: 'Actions' },
  { kind: 'bonus-action', label: 'Bonus Actions' },
  { kind: 'reaction', label: 'Reactions' },
  { kind: 'passive', label: 'Passive' },
  { kind: 'special', label: 'Rules & Special' },
]

const DETAIL_GRID = 'overview-detail-grid'
const PRIMARY_MOVEMENT = ['walk', 'swim', 'fly', 'climb']

const CURRENCY = [
  ['cp', 'Copper pieces', 'text-orange-600 dark:text-orange-400'],
  ['sp', 'Silver pieces', 'text-slate-700 dark:text-slate-400'],
  ['ep', 'Electrum pieces', 'text-emerald-600 dark:text-emerald-400'],
  ['gp', 'Gold pieces', 'text-amber-800 dark:text-amber-400'],
  ['pp', 'Platinum pieces', 'text-violet-800 dark:text-violet-400'],
] as const

function duplicateNames(entries: readonly { name: string }[]) {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const { name } of entries) {
    const key = normalizeKey(name)
    if (seen.has(key)) duplicates.add(key)
    seen.add(key)
  }
  return duplicates
}

function OverviewRuleEntry({
  id,
  name,
  source,
  status,
  showSource,
  entry,
  spell,
  lookup,
  dismissWithTrigger,
  tag,
}: {
  id: string
  name: string
  source?: string
  status?: string
  showSource?: boolean
  entry?: unknown
  spell?: Spell5e
  lookup: RecursiveLookup
  dismissWithTrigger?: boolean
  tag?: { icon: Icon; subtitle: string; description: string }
}) {
  const subtitle = [source, status].filter(Boolean).join(' · ')
  const TagIcon = tag?.icon
  const rowSubtitle = tag
    ? tag.subtitle === name
      ? undefined
      : tag.subtitle
    : showSource
      ? subtitle
      : undefined
  const descriptor = useMemo(
    () =>
      spell
        ? { ...getSpellPreviewDescriptor(spell, lookup, subtitle), key: id }
        : {
            kind: 'generic' as const,
            key: id,
            title: name,
            subtitle,
            html: (Array.isArray(entry) ? entry : [entry])
              .filter((value) => value !== undefined && value !== null)
              .map(getEntryWithHoverTitles)
              .join(''),
            recursiveLookup: lookup,
          },
    [entry, id, lookup, name, spell, subtitle],
  )
  return (
    <li className={cn('overview-detail-item wrap-anywhere', TagIcon && 'pl-0 before:hidden')}>
      <RulesPreviewButton
        descriptor={descriptor}
        dismissWithTrigger={dismissWithTrigger}
        label={rowSubtitle ? `${name}, ${rowSubtitle}` : undefined}
        description={tag?.description}
        className={cn('overview-rules-preview', TagIcon && 'inline-flex items-start gap-1.5')}
      >
        {TagIcon ? (
          <>
            <TagIcon className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0">{name}</span>
          </>
        ) : (
          name
        )}
      </RulesPreviewButton>
      {rowSubtitle && (
        <span
          className={cn('block text-xs text-muted-foreground', TagIcon && 'pl-5')}
          aria-hidden={tag ? true : undefined}
        >
          {rowSubtitle}
        </span>
      )}
    </li>
  )
}

function actionMechanics(action: CharacterAction): string[] {
  const details: string[] = []
  if (action.attackBonus !== undefined) details.push(`${formatModifier(action.attackBonus)} to hit`)
  if (action.attackDisadvantage) details.push(action.attackDisadvantage)
  if (action.save?.dc !== undefined)
    details.push(`DC ${action.save.dc}${action.save.ability ? ` ${action.save.ability}` : ''}`)
  if (action.range) details.push(action.range)
  for (const damage of action.damage ?? []) {
    const amount = [damage.dice, damage.bonus ? formatModifier(damage.bonus) : '']
      .filter(Boolean)
      .join(' ')
    details.push([amount, damage.damageType].filter(Boolean).join(' '))
  }
  if (action.properties?.length) details.push(action.properties.join(', '))
  if (action.mastery?.length)
    details.push(`Mastery: ${action.mastery.map((entry) => entry.name).join(', ')}`)
  if (action.resourceCost)
    details.push(`Costs ${action.resourceCost.amount} ${action.resourceCost.resourceId}`)
  if (action.recharge?.rest) details.push(`Recovers on ${action.recharge.rest} rest`)
  if (action.recharge?.note) details.push(action.recharge.note)
  return details
}

function ProficiencyList({
  label,
  values,
  headingId,
}: {
  label: string
  values: readonly string[]
  headingId?: string
}) {
  const text = values
    .map((value) => (value.includes('{@') ? value : formatProficiencyLabel(value)))
    .join(', ')
  return (
    <div className="min-w-0">
      <h3 id={headingId} className="overview-detail-heading">
        {label}
      </h3>
      {text.includes('{@') ? (
        <GameContent entry={text} className="mt-1 wrap-anywhere text-sm" />
      ) : (
        <p className="mt-1 wrap-anywhere text-sm">{text || 'None'}</p>
      )}
    </div>
  )
}

function FeatureList({
  features,
  entriesByKey,
  repeatedNames,
  lookup,
}: {
  features: readonly Feature[]
  entriesByKey: ReadonlyMap<string, unknown[]>
  repeatedNames: ReadonlySet<string>
  lookup: RecursiveLookup
}) {
  return features.length ? (
    <ul className={DETAIL_GRID}>
      {features.map((feature) => (
        <OverviewRuleEntry
          id={feature.id}
          key={feature.id}
          name={feature.name}
          source={feature.source}
          showSource={repeatedNames.has(normalizeKey(feature.name))}
          lookup={lookup}
          entry={
            feature.description ||
            entriesByKey.get(getEntityLookupKey(feature.name, feature.source))
          }
        />
      ))}
    </ul>
  ) : (
    <p className="text-sm text-muted-foreground">No features recorded.</p>
  )
}

function OverviewDetails({
  tabs,
}: {
  tabs: readonly { id: string; label: string; icon: Icon; panel: ReactNode }[]
}) {
  const panelsRef = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState<{ value: string; minBlockSize?: number }>({ value: 'skills' })
  const active = tabs.some(({ id }) => id === tab.value) ? tab.value : 'skills'

  useEffect(() => {
    if (!tab.minBlockSize) return
    const panels = panelsRef.current
    const workspace = panels?.closest('[data-slot="workspace-body"]')
    const active = panels?.querySelector<HTMLElement>(':scope > [data-state="active"]')
    if (!panels || !workspace || !active) return

    const releaseSpace = () => {
      const extraHeight = panels.offsetHeight - active.offsetHeight
      const remainingScroll = workspace.scrollHeight - workspace.clientHeight - workspace.scrollTop
      if (workspace.scrollTop === 0 || remainingScroll >= extraHeight) {
        setTab((current) => (current === tab ? { value: tab.value } : current))
      }
    }
    workspace.addEventListener('scroll', releaseSpace, { passive: true })
    releaseSpace()
    return () => workspace.removeEventListener('scroll', releaseSpace)
  }, [tab])

  const selectTab = (value: string) => {
    const panels = panelsRef.current
    const workspace = panels?.closest('[data-slot="workspace-body"]')
    if (!panels || !workspace?.scrollTop) {
      setTab({ value })
      return
    }

    // A shorter panel can shrink the scroll range and push the tab strip down.
    // Reserve only the height needed to retain the current scroll offset.
    const remainingScroll = workspace.scrollHeight - workspace.clientHeight - workspace.scrollTop
    const minBlockSize = Math.max(
      0,
      Math.ceil(panels.getBoundingClientRect().height - remainingScroll),
    )
    setTab({ value, minBlockSize })
  }

  return (
    <section
      aria-label="Character Details"
      className="overview-section-surface min-w-0 rounded-xl border border-border"
    >
      <h2 className="text-lg font-semibold">Character Details</h2>
      <Tabs value={active} onValueChange={selectTab} className="mt-2 gap-0">
        <ScrollableTabStrip
          active={active}
          label="character detail tabs"
          className="overview-scroll-tabs"
          stackNarrowControls
        >
          <TabsList aria-label="Character detail sections" variant="underline">
            {tabs.map(({ id, label, icon: SectionIcon }) => (
              <TabsTrigger key={id} value={id}>
                <SectionIcon aria-hidden />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </ScrollableTabStrip>
        <div ref={panelsRef} style={{ minBlockSize: tab.minBlockSize }}>
          {tabs.map(({ id, panel }) => (
            <TabsContent
              key={id}
              value={id}
              className="overview-detail-content overview-portrait-detail-panel"
            >
              {panel}
            </TabsContent>
          ))}
        </div>
      </Tabs>
    </section>
  )
}

function OverviewSkillsPanel({
  calculation,
  skills,
}: {
  calculation: CharacterCalculationContext
  skills: SkillsState['skills']
}) {
  const { character } = calculation
  const toolsHeadingId = useId()
  const { savingThrows } = useSavingThrows()
  const editingStore = useCharacterEditingStore()
  const draft = useStore(editingStore, (state) => state.activeCharacter)
  const commit = useCommitClassChoice()
  const removeManualExpertise = (skill: string) => {
    if (
      !draft ||
      draft.id !== character.id ||
      editingStore.getState().activeCharacter !== draft ||
      !hasManualExpertise(character, skill) ||
      !hasManualExpertise(draft, skill)
    )
      return
    commit(
      draft,
      projectProficiencyCommandResult(
        draft,
        removeManualExpertiseCommand(draft, draft.provenance, skill),
        calculation.classChoices.catalogs,
      ),
    )
  }
  const proficiencyRows = Object.values(getAllProficiencyRows(character.provenance, character))
    .flat()
    .filter((row) => !row.isPending)
  for (const row of getProficiencyCheckNoteRows(
    calculation.effects.sourceDeclarations,
    calculation.effects.resolutionContext,
  )) {
    proficiencyRows.push({
      itemName: row.text,
      category: 'Conditional proficiency',
      attribution: 'Class',
      sourceTypes: ['class'],
      isPending: false,
    })
  }

  return (
    <section aria-label="Skills and saving throws">
      <div className="overview-skills-layout">
        <div className="overview-proficiencies">
          <ProficiencyList label="Armor" values={character.proficiencies.armor} />
          <ProficiencyList
            label="Weapons"
            values={getCurrentWeaponProficiencies(character, calculation.classes)}
          />
          <ProficiencyList label="Languages" values={character.proficiencies.languages} />
        </div>
        <div className="overview-saving-throws py-2">
          <h3 className="overview-detail-heading">Saving throws</h3>
          <div className="mt-1 grid grid-cols-2 gap-1 text-sm sm:grid-cols-3">
            {savingThrows.map((save) => (
              <span key={save.ability} className={cn(save.proficient && 'font-medium')}>
                <span
                  className={
                    save.proficient
                      ? 'overview-proficiency-marker text-primary'
                      : 'text-muted-foreground'
                  }
                >
                  {save.proficient ? '●' : '○'}
                </span>{' '}
                {capitalizeLabel(save.ability)} {save.modifierString}
              </span>
            ))}
          </div>
        </div>
        <div className="overview-skill-list pt-3">
          <h3 className="overview-detail-heading">Skills</h3>
          <div className="overview-skills">
            {skills.map((skill) => {
              const name = formatProficiencyLabel(skill.name)
              const canRemove = hasManualExpertise(character, skill.name)
              return (
                <span
                  key={skill.name}
                  className={cn((skill.expertise || skill.proficient) && 'font-medium')}
                >
                  <span
                    className={
                      skill.expertise || skill.proficient
                        ? 'overview-proficiency-marker text-primary'
                        : 'text-muted-foreground'
                    }
                  >
                    {skill.expertise ? '◆' : skill.proficient ? '●' : '○'}
                  </span>{' '}
                  {name} {skill.modifierString}
                  {canRemove && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="ml-1 inline-flex size-5 align-middle text-muted-foreground"
                      aria-label={`Remove manual Expertise from ${name}`}
                      title="Remove manual Expertise"
                      onClick={() => removeManualExpertise(skill.name)}
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </span>
              )
            })}
          </div>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            ◆ Expertise · ● Proficient
          </p>
          <section aria-labelledby={toolsHeadingId} className="mt-4 border-t border-border pt-3">
            <ProficiencyList
              label="Tools"
              values={character.proficiencies.tools.map((tool) =>
                character.proficiencies.expertise.some(
                  (entry) => normalizeKey(tool) === normalizeKey(entry),
                )
                  ? `${tool} (Expertise)`
                  : tool,
              )}
              headingId={toolsHeadingId}
            />
          </section>
        </div>
      </div>
      <div className="mt-4 border-t border-border">
        <SourcesAccordion sectionId="overview-proficiencies" rows={proficiencyRows} />
      </div>
    </section>
  )
}

function OverviewActionsPanel({ calculation }: { calculation: CharacterCalculationContext }) {
  const { character } = calculation
  const actions = useCharacterActions(character, calculation)
  const previewLookup = useRecursiveLookup()
  const itemLookup = useItemLookup()
  const equipmentRules = resolveItemReferences(calculation.equipment.all, itemLookup)
  const equipmentRulesById = new Map(
    calculation.equipment.all.map((item, index) => [item.id, equipmentRules[index]]),
  )
  const nonSpellActions = actions.filter(({ source }) => source.kind !== 'spell')

  return (
    <>
      <PactWeaponControls character={character} catalogs={calculation.classChoices.catalogs} />
      {nonSpellActions.length ? (
        <div className="overview-action-groups">
          {ACTION_GROUPS.map(({ kind, label }) => {
            const grouped = nonSpellActions.filter((action) => action.kind === kind)
            if (!grouped.length) return null
            const repeatedActions = duplicateNames(grouped)
            return (
              <section key={kind} data-attack-group={kind === 'attack' || undefined}>
                <h3 className="mb-2 overview-detail-heading">{label}</h3>
                <ul className={DETAIL_GRID}>
                  {grouped.map((action) => {
                    const weapon =
                      kind === 'attack' && action.source.kind === 'item' && action.source.entityId
                        ? equipmentRulesById.get(action.source.entityId)
                        : undefined
                    const rules =
                      weapon && !weapon.sourceIdentityConflict
                        ? getItemPreviewEntries(weapon, previewLookup)
                        : [action.description]
                    return (
                      <OverviewRuleEntry
                        key={action.id}
                        id={action.id}
                        name={action.name}
                        lookup={previewLookup}
                        source={[
                          getRacialSourceDisplayName(character, action.source),
                          action.source.source,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        showSource={repeatedActions.has(normalizeKey(action.name))}
                        status={!action.active ? 'Inactive' : undefined}
                        entry={[
                          ...(kind === 'attack' ? [] : [actionMechanics(action).join(' · ')]),
                          ...rules,
                          kind !== 'attack' &&
                            action.inactiveReason &&
                            `Inactive: ${action.inactiveReason}`,
                        ].filter(Boolean)}
                      />
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No actions are currently available.</p>
      )}
    </>
  )
}

function OverviewTraitsPanel({ calculation }: { calculation: CharacterCalculationContext }) {
  const { character } = calculation
  const previewLookup = useRecursiveLookup()
  const { featureEntriesByKey, choiceDetailsById, effectiveClassChoiceSelections } =
    useRetainedCharacterDetails(character, calculation.raceResolution.mergedRace)
  const racialFeatureNames = new Set(
    Object.entries(character.provenance.features ?? {})
      .filter(([, tags]) =>
        tags.some((tag) => tag.sourceType === 'race' || tag.sourceType === 'subrace'),
      )
      .map(([name]) => name),
  )
  const resolvedRaceTraits = getRaceTraits(calculation.raceResolution.mergedRace)
  const racialFeatures = character.features.filter(
    (feature) =>
      racialFeatureNames.has(feature.name) ||
      (feature.source === calculation.raceResolution.mergedRace?.source &&
        resolvedRaceTraits.some((trait) => trait.name === feature.name)),
  )
  const otherFeatures = character.features.filter((feature) => !racialFeatures.includes(feature))
  const optionalActivity = createOptionalClassFeatureActivity(
    character,
    calculation.classChoices.catalogs,
  )
  const adoptedFeatures = getActiveOptionalClassFeatureDeclarations(optionalActivity)
  const raceTraits = resolvedRaceTraits.filter(
    (trait) => !racialFeatures.some((feature) => feature.name === trait.name),
  )
  const conditionalNotes = calculation.effects.declarations.filter(
    (effect) =>
      effect.operation.kind === 'conditional-note' &&
      isCharacterEffectActive(effect, calculation.effects.resolutionContext),
  )
  const repeatedRaceFeatures = duplicateNames(racialFeatures)
  const repeatedClassFeatures = duplicateNames([
    ...otherFeatures,
    ...adoptedFeatures.map(({ feature }) => feature),
  ])
  const repeatedChoices = duplicateNames(
    effectiveClassChoiceSelections.map(({ label }) => ({ name: label })),
  )

  return (
    <>
      <div className="overview-trait-groups">
        <section>
          <h3 className="mb-2 overview-detail-heading">Species traits</h3>
          {racialFeatures.length > 0 && (
            <FeatureList
              features={racialFeatures}
              entriesByKey={featureEntriesByKey}
              lookup={previewLookup}
              repeatedNames={repeatedRaceFeatures}
            />
          )}
          {raceTraits.length > 0 && (
            <ul className={DETAIL_GRID}>
              {raceTraits.map((trait) => (
                <OverviewRuleEntry
                  lookup={previewLookup}
                  key={trait.key}
                  id={trait.key}
                  name={trait.name}
                  source={calculation.raceResolution.mergedRace?.source}
                  entry={trait.entries}
                />
              ))}
            </ul>
          )}
          {racialFeatures.length === 0 && raceTraits.length === 0 && (
            <p className="text-sm text-muted-foreground">No species traits recorded.</p>
          )}
        </section>
        <section>
          <h3 className="mb-2 overview-detail-heading">Class, subclass & other features</h3>
          <FeatureList
            features={otherFeatures}
            entriesByKey={featureEntriesByKey}
            lookup={previewLookup}
            repeatedNames={repeatedClassFeatures}
          />
          {adoptedFeatures.length > 0 && (
            <ul className={DETAIL_GRID}>
              {adoptedFeatures.map(({ owner, target, level: gain, feature }) => (
                <OverviewRuleEntry
                  lookup={previewLookup}
                  key={JSON.stringify([owner, target, gain])}
                  id={JSON.stringify([owner, target, gain])}
                  name={feature.name}
                  source={`${feature.className} ${gain} · ${feature.source}`}
                  showSource={repeatedClassFeatures.has(normalizeKey(feature.name))}
                  entry={effectiveDeclaredEntries(
                    feature.entries ?? [],
                    optionalActivity,
                    owner,
                    target,
                  )}
                />
              ))}
            </ul>
          )}
        </section>
        {(character.classChoiceSelections?.length ?? 0) > 0 && (
          <section>
            <h3 className="mb-2 overview-detail-heading">Feature choices</h3>
            <ul className={DETAIL_GRID}>
              {effectiveClassChoiceSelections.map((choice) => (
                <OverviewRuleEntry
                  lookup={previewLookup}
                  key={choice.choiceId}
                  id={choice.choiceId}
                  name={choice.label}
                  source={`${choice.className} ${choice.classLevel} · ${choice.classSource}`}
                  showSource={repeatedChoices.has(normalizeKey(choice.label))}
                  status={
                    choice.inactive
                      ? 'Inactive'
                      : choice.selected.length === 0
                        ? 'Unresolved'
                        : undefined
                  }
                  entry={
                    choice.selected.length
                      ? choice.selected.map((option, index) => {
                          const details = choiceDetailsById.get(choice.choiceId)?.[index]
                          const name =
                            getInvocationCantripLabel(option) ??
                            (option.source ? `${option.name} (${option.source})` : option.name)
                          const availability = details?.availability
                          const note =
                            !details || availability === 'missing'
                              ? 'Unresolved source'
                              : availability === 'source-unavailable'
                                ? 'Source unavailable'
                                : availability === 'inactive'
                                  ? 'Inactive'
                                  : undefined
                          return {
                            type: 'entries',
                            name,
                            entries: [...(note ? [note] : []), ...(details?.entries ?? [])],
                          }
                        })
                      : 'No option selected.'
                  }
                />
              ))}
            </ul>
          </section>
        )}
        {conditionalNotes.length > 0 && (
          <section>
            <h3 className="mb-2 overview-detail-heading">Conditional notes</h3>
            <ul className={DETAIL_GRID}>
              {conditionalNotes.map((effect) => (
                <OverviewRuleEntry
                  key={effect.id}
                  id={effect.id}
                  name={effect.label}
                  lookup={previewLookup}
                  entry={
                    effect.operation.kind === 'conditional-note' ? effect.operation.note : undefined
                  }
                />
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  )
}

function OverviewFeatsPanel({ calculation }: { calculation: CharacterCalculationContext }) {
  const { character } = calculation
  const previewLookup = useRecursiveLookup()
  const { feats } = useFilteredGameData()
  const availableFeatKeys = useMemo(
    () => new Set(feats.map((feat) => getEntityLookupKey(feat.name, feat.source))),
    [feats],
  )
  const selectedFeats: Feat[] = [
    ...character.feats,
    ...(character.specialFeats ?? []),
    ...(character.classFeatChoices ?? []).flatMap((choice) => choice.feats),
  ]
  const repeatedFeats = duplicateNames(selectedFeats)

  return (
    <>
      <h3 className="mb-2 overview-detail-heading">Optional Features</h3>
      {selectedFeats.length ? (
        <ul className={DETAIL_GRID}>
          {selectedFeats.map((feat) => {
            const resolved = calculation.feats.find(
              (entry) =>
                getEntityLookupKey(entry.name, entry.source) ===
                getEntityLookupKey(feat.name, feat.source),
            )
            return (
              <OverviewRuleEntry
                lookup={previewLookup}
                key={feat.id}
                id={feat.id}
                name={feat.name}
                source={feat.source}
                showSource={repeatedFeats.has(normalizeKey(feat.name))}
                status={
                  !resolved
                    ? 'Unresolved source'
                    : !availableFeatKeys.has(getEntityLookupKey(feat.name, feat.source))
                      ? 'Source unavailable'
                      : undefined
                }
                entry={resolved?.entries?.length ? resolved.entries : feat.description}
              />
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No feats selected.</p>
      )}
    </>
  )
}

function OverviewSpellsPanel() {
  const spellcasting = useSpellSlots()
  const { featCastings } = spellcasting
  const spellLookup = useSpellLookup()
  const { spells: availableSpells } = useFilteredGameData()
  const previewLookup = useRecursiveLookup()
  const availableSpellKeys = useMemo(
    () => new Set(availableSpells.map((spell) => getSpellReferenceKey(spell.name, spell.source))),
    [availableSpells],
  )
  const spells = useMemo(() => {
    const seen = new Set<string>()
    return spellcasting.spellProfiles.flatMap((profile) => {
      const references = [
        ...profile.cantrips,
        ...profile.spellsKnown,
        ...profile.preparedSpells,
        ...(profile.fixedSpells ?? []),
        ...(profile.alwaysPreparedSpells ?? []),
      ]
      return references.flatMap((reference) => {
        const key = `${profile.id}|${getSpellReferenceKey(reference)}`
        if (seen.has(key)) return []
        seen.add(key)
        const resolved = resolveSpellReference(reference, spellLookup)
        const separator = reference.lastIndexOf('|')
        const source =
          resolved?.source ?? (separator < 0 ? undefined : reference.slice(separator + 1))
        const sourceLabel = [
          getSpellProfileDisplayLabel(profile),
          profile.classSource !== source ? profile.classSource : undefined,
          source,
        ]
          .filter(Boolean)
          .join(' · ')
        const featUse = featCastings
          .find((casting) => casting.profile.id === profile.id)
          ?.spellUses.find(
            (use) => getSpellReferenceKey(use.reference) === getSpellReferenceKey(reference),
          )
        const featStatus =
          featUse &&
          (featUse.allowsSpellSlots
            ? 'Once per long rest or with spell slots'
            : 'Once per long rest')
        return [
          {
            key,
            name: resolved?.name ?? (separator < 0 ? reference : reference.slice(0, separator)),
            sourceLabel,
            resolved,
            status: profile.cantrips.includes(reference)
              ? featUse?.ignoresMaterial
                ? 'Cantrip · No material components'
                : 'Cantrip'
              : featStatus ||
                (profile.preparedSpells.includes(reference) ||
                (profile.alwaysPreparedSpells ?? []).includes(reference) ||
                profile.alwaysPrepared
                  ? 'Prepared'
                  : 'Known'),
            unresolved: !resolved,
            sourceUnavailable: resolved
              ? !availableSpellKeys.has(getSpellReferenceKey(resolved.name, resolved.source))
              : false,
          },
        ]
      })
    })
  }, [spellcasting.spellProfiles, spellLookup, availableSpellKeys, featCastings])
  const repeatedSpells = duplicateNames(spells)
  const spellcastingProfiles = [
    ...spellcasting.spellcastingDetails.map((detail) => ({
      ...detail,
      sourceName: detail.className,
    })),
    ...spellcasting.racialSpellcastingDetails,
    ...featCastings.map(({ detail }) => detail),
  ]

  return (
    <>
      <div className="overview-spells-layout divide-y divide-border">
        {(spellcastingProfiles.length > 0 || spellcasting.slots.length > 0) && (
          <div className="overview-spellcasting divide-y divide-border">
            {spellcastingProfiles.map((detail) => (
              <div key={detail.profileId} className="py-2 text-sm first:pt-0">
                <strong className="text-accent">{detail.sourceName}</strong>
                <p className="text-muted-foreground">
                  {capitalizeLabel(detail.spellcastingAbility ?? 'Unselected ability')} · Save DC{' '}
                  {detail.spellSaveDC ?? '—'} · Spell attack{' '}
                  {detail.spellAttackBonus == null ? '—' : formatModifier(detail.spellAttackBonus)}
                  {'preparedSpellLimit' in detail && detail.preparedSpellLimit != null
                    ? ` · Prepared limit ${detail.preparedSpellLimit}`
                    : ''}
                </p>
              </div>
            ))}
            {spellcasting.slots.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0">
                <h3 className="overview-detail-heading">Spell slots</h3>
                <div className="flex flex-wrap gap-1.5">
                  {spellcasting.slots.map((slot) => (
                    <Badge
                      key={`${slot.isPactMagic ? 'pact' : 'shared'}-${slot.level}`}
                      variant="outline"
                    >
                      {slot.isPactMagic ? 'Pact ' : ''}Level {slot.level}: {slot.max}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {spells.length ? (
          <div className="pt-2 first:pt-0">
            <h3 className="mb-1 overview-detail-heading">Spells</h3>
            <ul className={DETAIL_GRID}>
              {spells.map((spell) => (
                <OverviewRuleEntry
                  lookup={previewLookup}
                  key={spell.key}
                  id={spell.key}
                  name={spell.name}
                  source={spell.sourceLabel}
                  showSource={repeatedSpells.has(normalizeKey(spell.name))}
                  status={
                    spell.unresolved
                      ? 'Unresolved source'
                      : spell.sourceUnavailable
                        ? `${spell.status} · Source unavailable`
                        : spell.status
                  }
                  spell={spell.resolved}
                />
              ))}
            </ul>
          </div>
        ) : (
          <p className="pt-2 text-sm text-muted-foreground first:pt-0">No spells selected.</p>
        )}
      </div>
    </>
  )
}

function OverviewEquipmentPanel({ calculation }: { calculation: CharacterCalculationContext }) {
  const { character } = calculation
  const itemLookup = useItemLookup()
  const equipmentRules = resolveItemReferences(calculation.equipment.all, itemLookup)
  const filteredData = useFilteredGameData()
  const previewLookup = useRecursiveLookup()
  const availableItemKeys = useMemo(
    () =>
      new Set(
        [...filteredData.items, ...filteredData.itemsBase].map((item) =>
          getEntityLookupKey(item.name, item.source),
        ),
      ),
    [filteredData.items, filteredData.itemsBase],
  )
  const repeatedItems = duplicateNames(calculation.equipment.all)

  return (
    <div className="overview-inventory-layout">
      <section className="min-w-0">
        <h3 className="mb-2 overview-detail-heading">Inventory</h3>
        {calculation.equipment.all.length ? (
          <ul className={DETAIL_GRID}>
            {calculation.equipment.all.map((item, index) => {
              const resolved = equipmentRules[index]
              const previewEntries = resolved
                ? getItemPreviewEntries(resolved, previewLookup, item.description)
                : [item.description]
              const rarity =
                item.rarity && normalizeKey(item.rarity) !== 'none'
                  ? capitalizeLabel(item.rarity)
                  : undefined
              return (
                <OverviewRuleEntry
                  lookup={previewLookup}
                  key={item.id}
                  id={item.id}
                  name={`${item.name} ×${item.quantity}`}
                  source={item.source}
                  showSource={repeatedItems.has(normalizeKey(item.name))}
                  status={
                    [
                      item._unresolved
                        ? 'Unresolved source'
                        : resolved &&
                            !availableItemKeys.has(
                              getEntityLookupKey(resolved.name, resolved.source),
                            )
                          ? 'Source unavailable'
                          : undefined,
                      item.equipped ? 'Equipped' : undefined,
                      item.attuned ? 'Attuned' : undefined,
                    ]
                      .filter(Boolean)
                      .join(' · ') || undefined
                  }
                  entry={rarity ? [rarity, ...previewEntries] : previewEntries}
                />
              )
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No equipment carried.</p>
        )}
      </section>
      {character.currency && (
        <section className="min-w-0">
          <h3 className="overview-detail-heading">Currency</h3>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {CURRENCY.map(([coin, label, color]) => (
              <li key={coin}>
                <Badge variant="outline" className={cn('tabular-nums', color)}>
                  <Coin weight="fill" aria-hidden />
                  {character.currency?.[coin] ?? 0}{' '}
                  <abbr title={label} className="no-underline">
                    {coin.toUpperCase()}
                  </abbr>
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function OverviewResourcesPanel({
  calculation,
  hitDicePools,
  skillChecks,
}: {
  calculation: CharacterCalculationContext
  hitDicePools: HitPointsState['hitDicePools']
  skillChecks: SkillsState
}) {
  const { character } = calculation
  const previewLookup = useRecursiveLookup()
  const { passivePerception, passiveInvestigation, passiveInsight } = skillChecks
  const passiveHeadingId = useId()
  const { resources, unlimitedWildShape } = useClassResources()
  const defenses = getEffectiveDefensiveTraits(
    calculation.effects.declarations,
    calculation.effects.resolutionContext,
  )
  const repeatedResources = duplicateNames([
    ...resources.map(({ label }) => ({ name: label })),
    ...(unlimitedWildShape ? [{ name: 'Wild Shape' }] : []),
  ])
  const defensiveLists = [
    { label: 'Damage resistances', values: defenses.damageResistances },
    { label: 'Damage immunities', values: defenses.damageImmunities },
    { label: 'Condition immunities', values: defenses.conditionImmunities },
  ].filter(({ values }) => values.length > 0)

  return (
    <div className="overview-resource-groups text-sm">
      <div className="overview-detail-stack min-w-0">
        <section>
          <h3 className="overview-detail-heading">Movement</h3>
          <ul className={cn(DETAIL_GRID, 'mt-1')}>
            {[
              ...PRIMARY_MOVEMENT,
              ...Object.keys(calculation.movement.speeds).filter(
                (mode) => !PRIMARY_MOVEMENT.includes(mode),
              ),
            ].map((mode) => {
              const speed = calculation.movement.speeds[mode]
              return (
                <li
                  key={mode}
                  className={cn(
                    'overview-detail-item',
                    speed === undefined && 'text-muted-foreground',
                  )}
                  data-testid={`overview-movement-${mode}`}
                >
                  {capitalizeLabel(mode)} {speed === undefined ? '—' : `${speed} ft.`}
                </li>
              )
            })}
            {calculation.movement.hover && <li className="overview-detail-item">Hover</li>}
          </ul>
        </section>
        {calculation.senses.length > 0 && (
          <section>
            <h3 className="overview-detail-heading">Senses</h3>
            <ul className={cn(DETAIL_GRID, 'mt-1')}>
              {calculation.senses.map((sense) => (
                <li key={sense.type} className="overview-detail-item">
                  {capitalizeLabel(sense.type)}
                  {sense.range != null ? ` ${sense.range} ft.` : ''}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby={passiveHeadingId}>
          <h3 id={passiveHeadingId} className="overview-detail-heading">
            Passive checks
          </h3>
          <dl className="mt-1 flex flex-wrap gap-x-6 gap-y-1">
            <div className="flex items-baseline gap-2">
              <dt>Perception</dt>
              <dd className="font-semibold text-primary tabular-nums">{passivePerception}</dd>
            </div>
            <div className="flex items-baseline gap-2">
              <dt>Investigation</dt>
              <dd className="font-semibold text-primary tabular-nums">{passiveInvestigation}</dd>
            </div>
            <div className="flex items-baseline gap-2">
              <dt>Insight</dt>
              <dd className="font-semibold text-primary tabular-nums">{passiveInsight}</dd>
            </div>
          </dl>
        </section>
        {defensiveLists.length > 0 && (
          <section className="grid gap-2 sm:grid-cols-2">
            {defensiveLists.map(({ label, values }) => (
              <ProficiencyList key={label} label={label} values={values} />
            ))}
          </section>
        )}
      </div>
      <div className="overview-detail-stack min-w-0">
        {hitDicePools.length > 0 && (
          <section>
            <h3 className="overview-detail-heading">Hit dice</h3>
            <dl className={cn(DETAIL_GRID, 'mt-1 gap-x-3')}>
              {hitDicePools.map((pool) => (
                <div key={pool.id} className="flex flex-wrap items-baseline gap-x-2">
                  <dt>{pool.label}</dt>
                  <dd className="font-semibold text-primary tabular-nums">
                    {pool.max}d{pool.die}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <section className="space-y-1">
          <ProficiencyList label="Conditions" values={character.conditions ?? []} />
          {(character.exhaustion ?? 0) > 0 && <p>Exhaustion {character.exhaustion}</p>}
          {character.inspiration && <p>Inspiration available</p>}
          {character.deathSaves &&
            (character.deathSaves.successes > 0 || character.deathSaves.failures > 0) && (
              <p>
                Death saves: {character.deathSaves.successes} successes ·{' '}
                {character.deathSaves.failures} failures
              </p>
            )}
        </section>
        {(resources.length > 0 || unlimitedWildShape) && (
          <section>
            <h3 className="overview-detail-heading">Class resources</h3>
            <ul className={DETAIL_GRID}>
              {unlimitedWildShape && (
                <OverviewRuleEntry
                  id={`${character.id}:unlimited-wild-shape`}
                  name="Wild Shape"
                  source="Druid"
                  showSource={repeatedResources.has('wild shape')}
                  lookup={previewLookup}
                  entry="Unlimited uses · Archdruid"
                />
              )}
              {resources.map((resource) => {
                const id = JSON.stringify([resource.className, resource.classSource, resource.id])
                const owner = findClassReference(
                  { name: resource.className, source: resource.classSource },
                  character.classProgression,
                )
                const target = owner && getClassResourceRuleTarget(owner, resource)
                const rules =
                  resource.previewEntries ??
                  (owner && target
                    ? getEarnedDirectClassFeature(
                        character,
                        owner,
                        calculation.classChoices.catalogs,
                        target,
                      )?.feature.entries
                    : undefined)
                return (
                  <OverviewRuleEntry
                    key={id}
                    id={id}
                    name={resource.label}
                    source={[resource.className, resource.classSource].filter(Boolean).join(' · ')}
                    showSource={repeatedResources.has(normalizeKey(resource.label))}
                    lookup={previewLookup}
                    entry={
                      rules?.length
                        ? rules
                        : [resource.recoveryText, resource.usageText].filter(Boolean)
                    }
                  />
                )
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}

const companionPreviewStatLabels: Record<string, string> = {
  'Armor class': 'AC',
  Movement: 'Speed',
}

function OverviewCompanionsPanel({
  calculation,
  companions,
}: {
  calculation: CharacterCalculationContext
  companions: readonly RosterCompanion[]
}) {
  const lookup = useRecursiveLookup()
  const rows = useMemo(() => {
    const tagCounts = new Map<string, number>()
    const taggedCompanions = companions.map((companion) => {
      const origin = getCompanionOrigin(companion)
      const tagKey = JSON.stringify([normalizeKey(companion.name), normalizeKey(origin.label)])
      tagCounts.set(tagKey, (tagCounts.get(tagKey) ?? 0) + 1)
      return { companion, origin, tagKey }
    })
    return taggedCompanions.map(({ companion, origin, tagKey }) => {
      const stats = getCharacterCompanionStats(companion, calculation)
      const { stat } = stats
      const { core, details } = getCompanionStatFacts(stats)
      const basicStats = core.filter(({ value }) => value)
      const abilities = stat?.abilities.filter(({ score }) => score != null) ?? []
      const entries: unknown[] = []

      if (basicStats.length) {
        entries.push({
          type: 'table',
          colLabels: basicStats.map(({ label }) => companionPreviewStatLabels[label] ?? label),
          rows: [basicStats.map(({ value }) => value?.replace(/\n/g, ', '))],
        })
      }
      if (abilities.length) {
        entries.push({
          type: 'table',
          colLabels: abilities.map(({ label }) => label),
          rows: [abilities.map(({ score, modifier }) => `${score} (${modifier})`)],
        })
      }
      if (details.length) {
        entries.push({
          type: 'list',
          items: details.map(({ label, value }) => ({
            type: 'item',
            name: `${label}.`,
            entry: value,
          })),
        })
      }
      for (const { title, intro, entries: rules } of stat?.sections ?? []) {
        entries.push({
          type: 'entries',
          name: title,
          entries: [
            ...intro,
            {
              type: 'list',
              items: rules,
            },
          ],
        })
      }
      if (!stat) entries.push('Restore the companion’s source to view its stats.')
      if (companion.notes) {
        const notes = companion.notes
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/\{/g, '&#123;')
          .replace(/\r?\n/g, '<br>')
        entries.push(`<p><strong>Notes.</strong> ${notes}</p>`)
      }
      const form = companion.baseName !== companion.name ? companion.baseName : undefined
      const book =
        companion.kind === 'manual'
          ? (companion.custom.spellSetup?.spell.source ??
            (companion.custom.preset || companion.custom.bestiary ? companion.source : undefined))
          : companion.source
      const source = [origin.label, book, form, stat?.subtitle].filter(Boolean).join(' · ')
      return {
        id: JSON.stringify(['companion', calculation.character.id, companion.id]),
        name: companion.name,
        source,
        tag: {
          icon: getCompanionOriginIcon(origin.manuallyAdded),
          subtitle: (tagCounts.get(tagKey) ?? 0) > 1 ? source : origin.label,
          description: origin.description,
        },
        entries,
      }
    })
  }, [calculation, companions])

  return (
    <ul className={DETAIL_GRID}>
      {rows.map(({ id, name, source, tag, entries }) => (
        <OverviewRuleEntry
          key={id}
          id={id}
          name={name}
          source={source}
          tag={tag}
          entry={entries}
          lookup={lookup}
          dismissWithTrigger
        />
      ))}
    </ul>
  )
}

export function CharacterOverviewDetails({
  calculation,
  hitDicePools,
  skillChecks,
  sources,
}: {
  calculation: CharacterCalculationContext
  hitDicePools: HitPointsState['hitDicePools']
  skillChecks: SkillsState
  sources: readonly { id: string; name: string; unavailable: boolean }[]
}) {
  const companions = useMemo(() => getCalculatedCompanionRoster(calculation).managed, [calculation])
  const sourcesSection = (
    <>
      <h3 className="mb-2 overview-detail-heading">Content</h3>
      <ul aria-label="Content sources" className={cn(DETAIL_GRID, 'overview-source-grid text-sm')}>
        {sources.map(({ id, name, unavailable }) => (
          <li key={id} className="overview-detail-item wrap-anywhere">
            <span className="block font-medium">{name}</span>
            {(name !== id || unavailable) && (
              <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                {name !== id && <span>{id}</span>}
                {unavailable && <span>Unavailable</span>}
              </span>
            )}
          </li>
        ))}
      </ul>
    </>
  )

  const detailTabs = [
    {
      id: 'skills',
      label: 'Skills',
      icon: Certificate,
      panel: <OverviewSkillsPanel calculation={calculation} skills={skillChecks.skills} />,
    },
    { id: 'spells', label: 'Spells', icon: MagicWand, panel: <OverviewSpellsPanel /> },
    {
      id: 'equipment',
      label: 'Equipment',
      icon: Backpack,
      panel: <OverviewEquipmentPanel calculation={calculation} />,
    },
    ...(companions.length
      ? [
          {
            id: 'companions',
            label: 'Companions',
            icon: PawPrint,
            panel: <OverviewCompanionsPanel calculation={calculation} companions={companions} />,
          },
        ]
      : []),
    {
      id: 'traits',
      label: 'Traits',
      icon: Sparkle,
      panel: <OverviewTraitsPanel calculation={calculation} />,
    },
    {
      id: 'actions',
      label: 'Attacks & actions',
      icon: Sword,
      panel: <OverviewActionsPanel calculation={calculation} />,
    },
    {
      id: 'resources',
      label: 'Resources',
      icon: Heartbeat,
      panel: (
        <OverviewResourcesPanel
          calculation={calculation}
          hitDicePools={hitDicePools}
          skillChecks={skillChecks}
        />
      ),
    },
    {
      id: 'feats',
      label: 'Feats',
      icon: Star,
      panel: <OverviewFeatsPanel calculation={calculation} />,
    },
    { id: 'sources', label: 'Sources', icon: Books, panel: sourcesSection },
  ]

  return <OverviewDetails key={calculation.character.id} tabs={detailTabs} />
}
