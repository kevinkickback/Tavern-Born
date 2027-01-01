import { MagicWand } from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  type ChoiceDetails,
  ChoiceDetailsContent,
  ChoiceDetailsContext,
} from '@/components/character/ChoiceDetails'
import { ManagedSpellConfirmationDialog } from '@/components/modals/ManagedSpellConfirmationDialog'
import { SpellSelectionModal } from '@/components/modals/SpellSelectionModal'
import { SourcesAccordion } from '@/components/provenance/SourcesAccordion'
import { Button } from '@/components/ui/button'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  AnchoredHint,
  WorkspaceBody,
  WorkspaceDetailContent,
  WorkspaceDetailScrollArea,
  WorkspacePage,
  WorkspacePaneHeader,
} from '@/components/workspace'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useProvenanceRows } from '@/hooks/character/useProvenanceRows'
import { useSpellProfileMutations } from '@/hooks/character/useSpellProfileMutations'
import { useSpellProvenanceMutations } from '@/hooks/character/useSpellProvenanceMutations'
import { useSpellSlots } from '@/hooks/character/useSpellSlots'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useItemTextContext, useSpellLookup } from '@/hooks/data/useGameData'
import { useOneTimeHint } from '@/hooks/ui/useOneTimeHint'
import { getClassSpellProfilePolicy } from '@/lib/5etools/classCastingRules'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import {
  getFixedClassSpellCastingNotes,
  getManagedSpellCastingNotes,
  isFixedClassSpellProfile,
} from '@/lib/calculations/managedSpellCasting'
import { getNativeRacialSpellOwners } from '@/lib/calculations/nativeRacialSpells'
import { getSpellProfileDisplayLabel } from '@/lib/calculations/raceDisplay'
import {
  buildSpellNameKeySet,
  formatSpellReference,
  getSpellNameKey,
  getSpellReferenceKey,
  resolveSpellReferenceFromMap,
} from '@/lib/calculations/spellIdentity'
import { isFixedProfileSpell } from '@/lib/calculations/spellOwnership'
import {
  buildSpellProfileDisplayModels,
  type PreparedCasterSpellItem,
  type SpellListItem,
  type SpellProfileDisplayModel,
} from '@/lib/calculations/spellProfileDisplayModel'
import { isSpellOnClassList } from '@/lib/calculations/spellProfiles'
import { buildSpellSelectionSourceMap } from '@/lib/calculations/spellProfiles.attribution'
import {
  SPECIAL_SPELL_PROFILE_ID,
  toClassProfileId,
} from '@/lib/calculations/spellProfiles.constants'
import { formatSpellDisplayName } from '@/lib/calculations/spellUtils'
import { hasCurrentClassSpellListRoute } from '@/lib/character/classSpellAuthority'
import { getDailyClassSpellAccess } from '@/lib/character/dailyClassSpells'
import {
  getManagedClassSpellDomain,
  isManagedClassSpellProfile,
  managedClassSpellId,
} from '@/lib/character/managedClassSpellIdentity'
import {
  findFocusedProvenanceChoice,
  getReadinessFocus,
  isSpellProfileReadinessFocus,
} from '@/lib/navigation/readinessFocus'
import { buildRecursiveLookup, type RecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import { ManagedClassSpellsDialog } from '@/pages/build/class/components/ManagedClassSpellsDialog'
import { SpellcastingDetailsCard } from '@/pages/spells/components/SpellcastingDetailsCard'
import {
  SpellAddButton,
  SpellListHeader,
  type SpellOffer,
} from '@/pages/spells/components/SpellListHeader'
import { SpellNameTooltip } from '@/pages/spells/components/SpellNameTooltip'
import { SpellProfileManager } from '@/pages/spells/components/SpellProfileManager'
import { SpellViewTabs } from '@/pages/spells/components/SpellViewTabs'
import { useCharacterStore } from '@/store/characterStore'
import type { Spell5e } from '@/types/5etools'
import type { RaceSpellChoice } from '@/types/character'
import { NoCharCard } from '../_shared'
import { NativeRacialSpellControls } from './components/NativeRacialSpellControls'
import { QuickRitualControl } from './components/QuickRitualControl'
import { type ClassSpellOffer, getClassSpellAcquisition } from './spellAcquisition'
import { ALL_SPELL_FILTERS } from './spellFilters'

const SPELLS_PREPARE_SELECTOR = '[data-spell-prepare-toggle="true"]:not(:disabled)'
const SPELLS_HINT_WIDTH = 300

type ClassSpellView = `class:${string}`
type SpellView = 'all' | 'racial' | 'bonus' | ClassSpellView

function getRacialChoiceReferences(
  { filter, pool, isCantrip }: Pick<RaceSpellChoice, 'filter' | 'pool' | 'isCantrip'>,
  spells: Spell5e[],
) {
  const poolKeys = pool && new Set(pool.map((reference) => getSpellReferenceKey(reference)))
  return new Set(
    spells.flatMap((spell) => {
      const reference = formatSpellReference(spell.name, spell.source)
      if (poolKeys && !poolKeys.has(getSpellReferenceKey(reference))) return []
      if (filter) {
        if (spell.level !== filter.level) return []
        if (
          filter.classes.length &&
          !filter.classes.some((name) => isSpellOnClassList(spell, name))
        )
          return []
      } else if (isCantrip && spell.level !== 0) return []
      return [reference]
    }),
  )
}

export function SpellsPage() {
  const [searchParams] = useSearchParams()
  const character = useCharacterStore((s) => s.activeCharacter)
  const calculationContext = useCharacterCalculationContext(character)
  const {
    spells,
    items,
    itemsBase,
    itemProperties,
    feats,
    races,
    classes,
    backgrounds,
    optionalfeatures,
    actions,
    conditions,
    deities,
    skills,
    senses,
    variantrules,
    languages,
    classFeatures,
    trapHazards,
    rewards,
  } = useFilteredGameData()
  const {
    spellProfiles,
    spellProvenance: ledger,
    spellcastingDetails,
    racialSpellcastingDetails,
    sharedSlots,
    pactSlots,
    isSpellcaster,
  } = useSpellSlots()
  const { getSourcesRowsBySection } = useProvenanceRows({ ledger, selection: character })
  const {
    spellConfirmation,
    removeSpellFromProfile,
    clearClassSpellChoice,
    setProfileSpells,
    togglePrepared,
    setRacialSpellChoice,
    setRacialSpellSuite,
  } = useSpellProfileMutations(spellProfiles)

  const [bonusSpellModalOpen, setBonusSpellModalOpen] = useState(false)
  const [classSpellOffer, setClassSpellOffer] = useState<ClassSpellOffer>()
  const [spellSearch, setSpellSearch] = useState('')
  const [spellFilters, setSpellFilters] = useState(ALL_SPELL_FILTERS)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const racialPickerReturnRef = useRef<HTMLElement | null>(null)
  const { finishClassSpellChoices } = useSpellProvenanceMutations()
  const [listCollapsed, setListCollapsed] = useState(false)
  const [detailCollapsed, setDetailCollapsed] = useState(false)
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [choiceDetails, setChoiceDetails] = useState<ChoiceDetails>()
  const [selectedSpellView, setSelectedSpellView] = useState<SpellView>('all')
  const [activeRacialChoice, setActiveRacialChoice] = useState<{
    profileId: string
    choiceId: string
    count: number
    isCantrip: boolean
    filter?: { level: number; classes: string[] }
    pool?: string[]
    selected: string[]
  } | null>(null)
  const readinessFocus = getReadinessFocus(searchParams)
  const focusedChoice = findFocusedProvenanceChoice(readinessFocus, ledger.choices)
  const focusedProfile = spellProfiles.find(
    (profile) =>
      isSpellProfileReadinessFocus(
        readinessFocus,
        profile.id,
        profile.choices?.map((choice) => choice.id),
      ) || profile.choices?.some((choice) => choice.id === focusedChoice?.id),
  )

  const focusedProfileId = focusedProfile?.id
  const focusedProfileType = focusedProfile?.type
  useEffect(() => {
    if (!focusedProfileId) return
    if (focusedProfileType === 'class') setSelectedSpellView(focusedProfileId as ClassSpellView)
    else if (focusedProfileType === 'racial') setSelectedSpellView('racial')
    else setSelectedSpellView('bonus')
  }, [focusedProfileId, focusedProfileType])

  const allSpells = spells as Spell5e[]
  const rawSpellLookup = useSpellLookup()
  const itemTextContext = useItemTextContext()
  const recursiveLookup = useMemo<RecursiveLookup>(
    () =>
      buildRecursiveLookup(
        {
          spells: allSpells,
          items,
          itemsBase,
          itemProperties,
          feats,
          races,
          classes,
          backgrounds,
          optionalfeatures,
          actions,
          conditions,
          deities,
          skills,
          senses,
          variantrules,
          languages,
          classFeatures,
          trapHazards,
          rewards,
        },
        itemTextContext,
      ),
    [
      backgrounds,
      classes,
      feats,
      actions,
      conditions,
      deities,
      languages,
      senses,
      skills,
      variantrules,
      items,
      itemsBase,
      itemProperties,
      itemTextContext,
      optionalfeatures,
      races,
      classFeatures,
      trapHazards,
      rewards,
      allSpells,
    ],
  )
  const spellByName = recursiveLookup.spells
  const getSpellByName = useCallback(
    (name: string, profile?: SpellProfileDisplayModel['profile']) => {
      const spell = resolveSpellReferenceFromMap(name, spellByName)
      if (spell || profile?.type !== 'racial') return spell
      // An earned racial grant can name a printing outside the character's acquisition list.
      const key = getSpellReferenceKey(name)
      if (profile.racial?.fixed.some(({ reference }) => getSpellReferenceKey(reference) === key))
        return resolveSpellReference(name, rawSpellLookup)
    },
    [rawSpellLookup, spellByName],
  )

  const detailsByProfileId = useMemo(
    () => new Map(spellcastingDetails.map((detail) => [detail.profileId, detail] as const)),
    [spellcastingDetails],
  )

  const preparedCasterItemsByProfile = useMemo(() => {
    const map = new Map<string, PreparedCasterSpellItem[]>()
    for (const detail of spellcastingDetails) {
      if (!detail.isTruePreparedCaster || detail.maxSpellLevel < 1) continue
      const profile = spellProfiles.find((p) => p.id === detail.profileId)
      if (!profile || profile.type !== 'class') continue

      const preparedSet = new Set(profile.preparedSpells.map((row) => getSpellReferenceKey(row)))
      const fixedSet = new Set(profile.fixedSpells?.map((row) => getSpellReferenceKey(row)))
      const alwaysPreparedSet = new Set(
        profile.alwaysPreparedSpells?.map((row) => getSpellReferenceKey(row)),
      )
      const entry = character?.classProgression.find(
        (row) => toClassProfileId(row.name, row.source) === profile.id,
      )
      if (!entry || !calculationContext) continue
      const context = calculationContext.classChoices.spellContext
      const mode = getClassSpellProfilePolicy(entry, context?.catalogs?.classCastingSources).mode
      const daily =
        mode === 'daily'
          ? getDailyClassSpellAccess(calculationContext.character, profile, context)
          : undefined
      const learned = new Set(profile.spellsKnown.map((row) => getSpellReferenceKey(row)))

      const available = allSpells.filter(
        (spell) =>
          spell.level > 0 &&
          (mode === 'spellbook'
            ? learned.has(getSpellReferenceKey(spell.name, spell.source))
            : !!daily &&
              spell.level <= daily.maxSpellLevel &&
              (fixedSet.has(getSpellReferenceKey(spell.name, spell.source)) ||
                hasCurrentClassSpellListRoute(
                  calculationContext.character,
                  entry,
                  spell,
                  context ?? {},
                  {
                    castingFeature: daily.declaration.feature.name,
                    authoredCasting: daily.effective.homebrewCasting,
                  },
                ))),
      )
      map.set(
        detail.profileId,
        available.map((spell) => {
          const spellKey = getSpellReferenceKey(spell.name, spell.source)
          const alwaysPrepared = profile.alwaysPrepared || alwaysPreparedSet.has(spellKey)
          return {
            spell,
            item: {
              profileId: profile.id,
              profileLabel: getSpellProfileDisplayLabel(profile),
              name: formatSpellReference(spell.name, spell.source),
              level: spell.level,
              kind: 'spell',
              prepared: alwaysPrepared || preparedSet.has(spellKey),
              alwaysPrepared,
              isFixed: fixedSet.has(spellKey),
              removable: false,
              castingNote: [
                ...getFixedClassSpellCastingNotes(
                  calculationContext.fixedClassSpellStatuses,
                  formatSpellReference(spell.name, spell.source),
                  profile,
                ),
                ...(calculationContext.featSpellTargetingNotes.get(spellKey) ?? []),
              ].join(' '),
            },
          }
        }),
      )
    }
    return map
  }, [allSpells, spellcastingDetails, spellProfiles, character, calculationContext])

  const spellListItems = useMemo(() => {
    const items: SpellListItem[] = []

    for (const profile of spellProfiles) {
      const detail = detailsByProfileId.get(profile.id)
      const featCasting = calculationContext?.featCastings.find(
        (item) => item.profile.id === profile.id,
      )
      const featUse = (reference: string) =>
        featCasting?.spellUses.find(
          (use) => getSpellReferenceKey(use.reference) === getSpellReferenceKey(reference),
        )
      const spellIdentity =
        profile.type === 'class' || featCasting
          ? (reference: string) => getSpellReferenceKey(reference)
          : getSpellNameKey
      const alwaysPreparedSet = new Set(profile.alwaysPreparedSpells?.map(spellIdentity))
      const managed = (calculationContext?.managedClassSpellStatuses ?? []).filter(
        ({ active, choice, supersededAt }) =>
          active && supersededAt === undefined && isManagedClassSpellProfile(choice.slot, profile),
      )
      const managedNames = (domain: 'class-known' | 'class-arcanum') =>
        new Set(
          managed.flatMap(({ choice }) =>
            getManagedClassSpellDomain(choice.slot) === domain
              ? [getSpellReferenceKey(choice.target.name, choice.target.source)]
              : [],
          ),
        )
      const ordinaryChoices = managedNames('class-known')
      const arcanumChoices = managedNames('class-arcanum')
      const spellCastingNote = (reference: string) =>
        [
          ...getManagedSpellCastingNotes(managed, reference),
          ...getFixedClassSpellCastingNotes(
            calculationContext?.fixedClassSpellStatuses ?? [],
            reference,
            profile,
          ),
        ].join(' ')

      for (const name of profile.cantrips) {
        const spell = getSpellByName(name, profile)
        const spellKey = spellIdentity(name)
        const alwaysPrepared = !!profile.alwaysPrepared || alwaysPreparedSet.has(spellKey)
        items.push({
          profileId: profile.id,
          profileLabel: getSpellProfileDisplayLabel(profile),
          removable: profile.type !== 'racial' && !featCasting,
          alwaysPrepared,
          name,
          level: spell?.level ?? 0,
          kind: 'cantrip',
          castingNote: featUse(name)?.note ?? spellCastingNote(name),
          prepared: alwaysPrepared,
          isFixed: isFixedProfileSpell(profile, ledger, name),
        })
      }

      const leveled = new Map(
        [...(featCasting ? profile.preparedSpells : []), ...profile.spellsKnown].map((name) => [
          spellIdentity(name),
          name,
        ]),
      )
      for (const name of leveled.values()) {
        const spell = getSpellByName(name, profile)
        const spellKey = spellIdentity(name)
        const alwaysPrepared = !!profile.alwaysPrepared || alwaysPreparedSet.has(spellKey)
        const prepared =
          alwaysPrepared || profile.preparedSpells.some((item) => spellIdentity(item) === spellKey)
        const ordinarilyKnown = ordinaryChoices.has(spellKey)
        const limited = featUse(name)
        const castOnly =
          (!!limited &&
            !prepared &&
            (limited.castOnly || (!limited.allowsSpellSlots && !limited.castingTime))) ||
          (!ordinarilyKnown && !alwaysPrepared && arcanumChoices.has(spellKey))
        items.push({
          profileId: profile.id,
          profileLabel: getSpellProfileDisplayLabel(profile),
          removable: profile.type !== 'racial' && !featCasting,
          alwaysPrepared,
          name,
          level: spell?.level ?? 1,
          kind: 'spell',
          castingNote: limited ? limited.note : spellCastingNote(name),
          prepared,
          levelUpPrepared: ordinarilyKnown && detail?.isLevelOnlyPreparedCaster,
          castOnly: castOnly || undefined,
          isFixed: !!featCasting || isFixedProfileSpell(profile, ledger, name),
        })
      }

      if (featCasting) {
        for (const use of featCasting.spellUses) {
          if (
            (!use.conditional && !use.castOnly) ||
            (use.castOnly && leveled.has(spellIdentity(use.reference)))
          )
            continue
          const spell = getSpellByName(use.reference, profile)
          if (!spell) continue
          items.push({
            profileId: profile.id,
            profileLabel: getSpellProfileDisplayLabel(profile),
            removable: false,
            name: use.reference,
            level: spell.level,
            kind: 'spell',
            castingNote: use.note,
            prepared: false,
            castOnly: true,
            isFixed: true,
          })
        }
      }

      for (const cast of calculationContext?.fixedClassSpellStatuses ?? []) {
        if (
          !cast.active ||
          !cast.castOnly ||
          !isFixedClassSpellProfile(cast, profile) ||
          [...profile.cantrips, ...profile.spellsKnown, ...profile.preparedSpells].some(
            (name) => spellIdentity(name) === spellIdentity(cast.reference),
          )
        )
          continue
        const spell = resolveSpellReferenceFromMap(cast.reference, spellByName)
        if (!spell) continue
        items.push({
          profileId: profile.id,
          profileLabel: getSpellProfileDisplayLabel(profile),
          name: cast.reference,
          level: spell.level,
          kind: spell.level === 0 ? 'cantrip' : 'spell',
          prepared: false,
          isFixed: true,
          castOnly: true,
          castingNote: cast.castingNote,
        })
      }
    }

    const targetingNotes = calculationContext?.featSpellTargetingNotes
    if (!targetingNotes?.size) return items
    return items.map((item) => {
      const notes = targetingNotes.get(getSpellReferenceKey(item.name))
      return notes?.length
        ? { ...item, castingNote: [item.castingNote, ...notes].filter(Boolean).join(' ') }
        : item
    })
  }, [calculationContext, detailsByProfileId, getSpellByName, ledger, spellByName, spellProfiles])

  const groupedItems = useMemo(() => {
    const map = new Map<string, SpellListItem[]>()
    for (const item of spellListItems) {
      if (!map.has(item.profileId)) map.set(item.profileId, [])
      map.get(item.profileId)?.push(item)
    }
    return map
  }, [spellListItems])

  const displayModels = useMemo(
    () =>
      buildSpellProfileDisplayModels({
        spellProfiles,
        detailsByProfileId,
        groupedItems,
        preparedCasterItemsByProfile,
        managedClassSpellStatuses: calculationContext?.managedClassSpellStatuses,
      }),
    [
      calculationContext,
      detailsByProfileId,
      groupedItems,
      preparedCasterItemsByProfile,
      spellProfiles,
    ],
  )

  const invocationItems = useMemo(
    () =>
      (calculationContext?.atWillInvocationSpellStatuses ?? []).flatMap(
        ({
          id,
          spell,
          reference,
          featureName,
          profileId,
          rules,
        }): (SpellListItem & { id: string })[] =>
          spell
            ? [
                {
                  id,
                  profileId,
                  profileLabel: featureName,
                  name: reference,
                  level: spell.level,
                  kind: spell.level === 0 ? 'cantrip' : 'spell',
                  prepared: false,
                  isFixed: true,
                  castOnly: true,
                  castingNote: [
                    rules,
                    ...(calculationContext?.featSpellTargetingNotes.get(
                      getSpellReferenceKey(reference),
                    ) ?? []),
                  ].join(' '),
                },
              ]
            : [],
      ),
    [calculationContext],
  )

  const classSpellProfiles = useMemo(
    () => spellProfiles.filter((profile) => profile.type === 'class'),
    [spellProfiles],
  )

  const spellCountsByView = useMemo(() => {
    const counts: Record<string, number> = { all: 0, racial: 0, bonus: 0 }

    for (const profile of spellProfiles) {
      const count =
        displayModels.find((model) => model.profile.id === profile.id)?.displayedTotal ?? 0
      const view =
        profile.type === 'special' ? 'bonus' : profile.type === 'racial' ? 'racial' : profile.id

      counts[view] = (counts[view] ?? 0) + count
      counts.all += count
    }

    for (const item of invocationItems) {
      counts[item.profileId] = (counts[item.profileId] ?? 0) + 1
      counts.all++
    }
    return counts
  }, [displayModels, invocationItems, spellProfiles])

  const spellView =
    selectedSpellView.startsWith('class:') &&
    !classSpellProfiles.some((profile) => profile.id === selectedSpellView)
      ? 'all'
      : selectedSpellView

  const spellViewTabs = useMemo(
    () => [
      { value: 'all' as const, label: 'All' },
      ...classSpellProfiles.map((profile) => ({
        value: profile.id as ClassSpellView,
        label: profile.className ?? getSpellProfileDisplayLabel(profile),
      })),
      { value: 'racial' as const, label: 'Racial' },
      { value: 'bonus' as const, label: 'Bonus' },
    ],
    [classSpellProfiles],
  )

  const visibleModels = useMemo(
    () =>
      displayModels.filter(({ profile }) => {
        if (spellView === 'all') return true
        if (spellView === 'bonus') return profile.type === 'special'
        if (spellView === 'racial') return profile.type === 'racial'
        return profile.id === spellView
      }),
    [displayModels, spellView],
  )
  const visibleInvocationItems = useMemo(
    () => invocationItems.filter((item) => spellView === 'all' || spellView === item.profileId),
    [invocationItems, spellView],
  )
  const preparation = visibleModels.flatMap(({ profile, isLevelOnly, detail, preparedCount }) =>
    profile.type === 'class' &&
    detail?.isPreparedCaster &&
    !isLevelOnly &&
    detail.preparedSpellLimit != null
      ? [
          {
            id: profile.id,
            label: profile.className ?? getSpellProfileDisplayLabel(profile),
            count: preparedCount,
            limit: detail.preparedSpellLimit,
          },
        ]
      : [],
  )

  const selectionSourceByProfileAndSpell = useMemo(() => {
    return buildSpellSelectionSourceMap({
      spellProfiles,
      ledger,
      choices: character?.managedClassSpellChoices,
      classProgression: character?.classProgression,
    })
  }, [spellProfiles, ledger, character?.classProgression, character?.managedClassSpellChoices])

  const spellSourceRows = useMemo(() => {
    const rows = getSourcesRowsBySection('spells')
    const seen = new Set<string>()
    return rows.flatMap((row) => {
      const key = `${getSpellReferenceKey(row.itemName, row.itemSource)}|${row.attribution}|${row.category}`
      if (seen.has(key)) return []
      seen.add(key)
      const spell = resolveSpellReferenceFromMap(
        formatSpellReference(row.itemName, row.itemSource),
        spellByName,
      )
      return [{ ...row, itemName: formatSpellDisplayName(row.itemName, spell?.name) }]
    })
  }, [getSourcesRowsBySection, spellByName])

  const hasMultipleSpellcastingClasses = spellcastingDetails.length > 1

  const prepareHint = useOneTimeHint(
    'spells-prepared-caster',
    SPELLS_PREPARE_SELECTOR,
    preparation.length > 0,
    'start',
  )

  const racialProfiles = useMemo(
    () => spellProfiles.filter((p) => p.type === 'racial'),
    [spellProfiles],
  )

  const racialOwners = useMemo(
    () =>
      character ? getNativeRacialSpellOwners(character, calculationContext?.raceResolution) : [],
    [character, calculationContext],
  )

  const characterSpellNames = useMemo(() => {
    const names = new Set<string>()
    for (const profile of spellProfiles) {
      for (const name of profile.cantrips) names.add(name)
      for (const name of profile.spellsKnown) names.add(name)
    }
    return names
  }, [spellProfiles])
  const bonusSpellAvailable = useMemo(() => {
    const known = buildSpellNameKeySet(characterSpellNames)
    return allSpells.some((spell) => !known.has(getSpellNameKey(spell.name)))
  }, [allSpells, characterSpellNames])
  const classSpellContext = calculationContext?.classChoices.spellContext
  const classOffers = useMemo(
    () =>
      character && classSpellContext && calculationContext
        ? getClassSpellAcquisition(
            character,
            classSpellContext,
            calculationContext.managedClassSpellStatuses,
          )
        : [],
    [calculationContext, character, classSpellContext],
  )

  const racialChoiceModalConfig = useMemo(() => {
    if (!activeRacialChoice) return null
    const filter = activeRacialChoice.filter
    const allowedSpellReferences = getRacialChoiceReferences(activeRacialChoice, allSpells)
    const allowedLevels = filter
      ? new Set([String(filter.level)])
      : activeRacialChoice.isCantrip
        ? new Set(['0'])
        : undefined
    return {
      title:
        'Choose ' +
        activeRacialChoice.count +
        (activeRacialChoice.isCantrip ? ' cantrips' : ' spells'),
      allowedSpellReferences,
      initialSelectedNames: activeRacialChoice.selected,
      replaceSelectedSpell:
        activeRacialChoice.count === 1 && activeRacialChoice.selected.length > 0,
      allowedLevels,
      categories: [
        {
          key: 'selection',
          label: activeRacialChoice.isCantrip ? 'cantrips' : 'spells',
          max: activeRacialChoice.count,
          test: () => true,
        },
      ],
    }
  }, [activeRacialChoice, allSpells])

  const handleConfirmRacialChoice = useCallback(
    (names: string[]) => {
      if (!activeRacialChoice) return

      setRacialSpellChoice(activeRacialChoice.profileId, activeRacialChoice.choiceId, names)

      setActiveRacialChoice(null)
    },
    [activeRacialChoice, setRacialSpellChoice],
  )

  if (!character) {
    return <NoCharCard icon={<MagicWand weight="duotone" />} noun="manage spells" />
  }

  const handleRemoveSpell = (item: SpellListItem) => {
    const profile = spellProfiles.find((p) => p.id === item.profileId)
    if (profile?.type === 'racial') return
    removeSpellFromProfile(item.profileId, item.name, item.kind)
  }

  const handleOpenRacialChoiceModal = (
    profileId: string,
    choiceId: string,
    trigger = document.activeElement,
  ) => {
    const profile = spellProfiles.find((p) => p.id === profileId)
    if (!profile?.choices || !racialOwners?.some((owner) => owner.id === profileId)) return
    const choice = profile.choices.find((c) => c.id === choiceId)
    if (!choice) return

    racialPickerReturnRef.current = trigger instanceof HTMLElement ? trigger : null
    setActiveRacialChoice({
      profileId: profile.id,
      choiceId: choice.id,
      count: choice.count,
      isCantrip: choice.isCantrip,
      filter: choice.filter,
      pool: choice.pool,
      selected: choice.selected,
    })
  }

  const handleConfirmBonusSpells = (names: string[]) => {
    const bonusProfile = spellProfiles.find((profile) => profile.id === SPECIAL_SPELL_PROFILE_ID)
    if (!bonusProfile) {
      setBonusSpellModalOpen(false)
      return
    }

    const newCantrips: string[] = []
    const newSpells: string[] = []
    for (const name of names) {
      const spell = resolveSpellReferenceFromMap(name, spellByName)
      if (spell?.level === 0) {
        newCantrips.push(name)
      } else {
        newSpells.push(name)
      }
    }

    setProfileSpells(
      SPECIAL_SPELL_PROFILE_ID,
      [...bonusProfile.cantrips, ...newCantrips],
      [...bonusProfile.spellsKnown, ...newSpells],
    )

    setBonusSpellModalOpen(false)
  }

  const scopedOffers: { view: SpellView; offer: SpellOffer }[] = [
    ...classOffers.map((offer) => ({
      view: toClassProfileId(offer.entry.name, offer.entry.source) as ClassSpellView,
      offer: {
        id: managedClassSpellId(offer.slots[0]),
        label: offer.kind === 'ritual' ? `${offer.label} · Transcribe a ritual` : offer.label,
        kind: offer.kind,
        remaining: offer.remaining,
        open: () => setClassSpellOffer(offer),
      },
    })),
    ...racialProfiles.flatMap((profile) => {
      if (!racialOwners?.some(({ id }) => id === profile.id)) return []
      const choices = profile.choices ?? []
      return choices.flatMap((choice, index) => {
        const remaining = choice.count - choice.selected.length
        if (remaining <= 0) return []
        const selected = buildSpellNameKeySet(choice.selected)
        if (
          ![...getRacialChoiceReferences(choice, allSpells)].some(
            (reference) => !selected.has(getSpellNameKey(reference)),
          )
        )
          return []
        const type = choice.isCantrip ? 'Cantrips' : 'Spells'
        return [
          {
            view: 'racial' as const,
            offer: {
              id: `${profile.id}|${choice.id}`,
              label: `${getSpellProfileDisplayLabel(profile)} · ${type}${choices.length > 1 ? ` · Choice ${index + 1}` : ''}`,
              kind: choice.isCantrip ? ('cantrip' as const) : ('spell' as const),
              remaining,
              open: () => handleOpenRacialChoiceModal(profile.id, choice.id, addButtonRef.current),
            },
          },
        ]
      })
    }),
    ...(bonusSpellAvailable
      ? [
          {
            view: 'bonus' as const,
            offer: {
              id: SPECIAL_SPELL_PROFILE_ID,
              label: 'Bonus Spells',
              remaining: 0,
              open: () => setBonusSpellModalOpen(true),
            },
          },
        ]
      : []),
  ]
  // Prefer the active source, then an outstanding choice, then another available method.
  const offers = scopedOffers
    .sort(
      (left, right) =>
        Number(right.view === spellView) - Number(left.view === spellView) ||
        Number(right.offer.remaining > 0) - Number(left.offer.remaining > 0),
    )
    .map(({ offer }) => offer)

  return (
    <WorkspacePage className="min-h-[30rem] p-3">
      <AnchoredHint
        position={prepareHint.position}
        width={SPELLS_HINT_WIDTH}
        onDismiss={prepareHint.dismiss}
        dismissLabel="Dismiss spell preparation hint"
        dismissOnReferenceAction
      >
        Click here to prepare or unprepare spells.
      </AnchoredHint>

      <WorkspaceBody className="flex overflow-hidden">
        <SplitPane
          className="h-full overflow-visible"
          leftClassName="@container/spell-list"
          leftCollapsed={listCollapsed}
          rightCollapsed={detailCollapsed}
          onLeftCollapsedChange={setListCollapsed}
          onRightCollapsedChange={setDetailCollapsed}
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Spells"
          compactRightLabel="Spellcasting"
          rightFixedWidth="var(--workspace-master-width)"
          left={
            <>
              <WorkspacePaneHeader
                ariaLabel="Spell view"
                className={detailCollapsed ? '@min-[840px]:pr-20' : undefined}
              >
                <SpellViewTabs
                  tabs={spellViewTabs}
                  active={spellView}
                  counts={spellCountsByView}
                  onChange={setSelectedSpellView}
                />
                <div className="flex items-center gap-2">
                  {calculationContext?.quickRitual && (
                    <QuickRitualControl
                      character={character}
                      ritual={calculationContext.quickRitual}
                    />
                  )}
                  <SpellAddButton offers={offers} addButtonRef={addButtonRef} />
                </div>
              </WorkspacePaneHeader>
              <SpellListHeader
                total={spellCountsByView[spellView] ?? 0}
                preparation={preparation}
                offers={offers}
                search={spellSearch}
                onSearchChange={setSpellSearch}
                filters={spellFilters}
                onFiltersChange={setSpellFilters}
              />
              <ScrollArea className="flex-1 overflow-hidden">
                <div className="@container mx-auto w-full max-w-7xl px-3 pt-2 pb-4">
                  {calculationContext?.managedClassSpellStatuses
                    .filter((row) => !row.active && !row.choice.cleared)
                    .map((row) => {
                      const entry = character.classProgression.find(
                        (entry) =>
                          entry.name.trim().toLowerCase() === row.choice.slot[0][1] &&
                          entry.source.trim().toLowerCase() === row.choice.slot[0][2],
                      )
                      const profileId = toClassProfileId(
                        entry?.name ?? row.choice.slot[0][1],
                        entry?.source ?? row.choice.slot[0][2],
                      )
                      const reference = formatSpellReference(
                        row.choice.target.name,
                        row.choice.target.source,
                      )
                      if (spellView !== 'all' && spellView !== profileId) return null
                      return (
                        <div
                          key={JSON.stringify(row.choice.slot)}
                          className="mb-2 border-b border-border px-2 py-2 text-sm"
                        >
                          <p className="font-medium">{reference} — saved choice unavailable</p>
                          <p className="text-xs text-muted-foreground">{row.reason}</p>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-2"
                            onClick={() => clearClassSpellChoice(row.choice)}
                          >
                            Clear saved choice
                          </Button>
                        </div>
                      )
                    })}
                  {calculationContext?.dailyClassSpellStatuses
                    .filter((row) => !row.active)
                    .map((row) => {
                      if (spellView !== 'all' && spellView !== row.profileId) return null
                      return (
                        <div
                          key={`${row.profileId}|${row.reference}`}
                          className="mb-2 border-b border-border px-2 py-2 text-sm"
                        >
                          <p className="font-medium">
                            {row.reference} — saved preparation unavailable
                          </p>
                          <p className="text-xs text-muted-foreground">{row.reason}</p>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-2"
                            onClick={() => togglePrepared(row.profileId, row.reference)}
                          >
                            Unprepare saved choice
                          </Button>
                        </div>
                      )
                    })}
                  {spellView === 'racial' && racialProfiles.length > 0 ? (
                    <ChoiceDetailsContext.Provider
                      value={(details) => {
                        setChoiceDetails(details)
                        setDetailCollapsed(false)
                        setCompactPane('right')
                      }}
                    >
                      <NativeRacialSpellControls
                        profiles={racialProfiles}
                        owners={racialOwners}
                        onSetSuite={setRacialSpellSuite}
                        onEditChoice={handleOpenRacialChoiceModal}
                        onClearChoice={setRacialSpellChoice}
                      />
                    </ChoiceDetailsContext.Provider>
                  ) : null}
                  <SpellProfileManager
                    label={
                      spellView === 'all'
                        ? 'All spells'
                        : spellView === 'bonus'
                          ? 'Bonus Spells'
                          : spellView === 'racial'
                            ? 'Racial spells'
                            : `${visibleModels[0]?.profile.className ?? 'Class'} spells`
                    }
                    showProfileLabels={spellView === 'all' || spellView === 'racial'}
                    models={visibleModels}
                    additionalItems={visibleInvocationItems}
                    focusProfileId={focusedProfileId}
                    search={spellSearch}
                    filters={spellFilters}
                    selectionSourceByProfileAndSpell={selectionSourceByProfileAndSpell}
                    getSpellByName={getSpellByName}
                    onTogglePrepared={togglePrepared}
                    onRemoveSpell={handleRemoveSpell}
                    renderSpellName={({ item, spell, sourceContext }) => (
                      <SpellNameTooltip
                        name={item.name}
                        spell={spell}
                        recursiveLookup={recursiveLookup}
                        sourceContext={sourceContext}
                      />
                    )}
                  />
                </div>
              </ScrollArea>
              <div className="border-t border-border px-3 [&_[data-slot=accordion]]:mt-0">
                <SourcesAccordion sectionId="spells" title="Sources" rows={spellSourceRows} />
              </div>
            </>
          }
          right={
            <>
              <WorkspacePaneHeader
                title={choiceDetails ? 'Spell details' : 'Spellcasting details'}
                className="pr-20"
              />
              <WorkspaceDetailScrollArea artwork="spells">
                <WorkspaceDetailContent>
                  {choiceDetails ? (
                    <ChoiceDetailsContent
                      details={choiceDetails}
                      onBack={() => setChoiceDetails(undefined)}
                    />
                  ) : (
                    <SpellcastingDetailsCard
                      isSpellcaster={isSpellcaster}
                      spellcastingDetails={spellcastingDetails}
                      racialProfiles={racialProfiles.filter((profile) => profile.racial?.suite)}
                      racialSpellcastingDetails={racialSpellcastingDetails}
                      featSpellcastingDetails={calculationContext?.featCastings.map(
                        ({ detail }) => detail,
                      )}
                      hasMultipleSpellcastingClasses={hasMultipleSpellcastingClasses}
                      sharedSlots={sharedSlots}
                      pactSlots={pactSlots}
                    />
                  )}
                </WorkspaceDetailContent>
              </WorkspaceDetailScrollArea>
            </>
          }
        />
      </WorkspaceBody>

      <SpellSelectionModal
        open={!!racialChoiceModalConfig}
        selectionMode="racial-choice"
        returnFocusRef={racialPickerReturnRef}
        onOpenChange={(open) => {
          if (!open) setActiveRacialChoice(null)
        }}
        title={racialChoiceModalConfig?.title}
        spells={allSpells}
        categories={racialChoiceModalConfig?.categories}
        initialSelectedNames={racialChoiceModalConfig?.initialSelectedNames}
        replaceSelectedSpell={racialChoiceModalConfig?.replaceSelectedSpell}
        allowedLevels={racialChoiceModalConfig?.allowedLevels}
        allowedSpellReferences={racialChoiceModalConfig?.allowedSpellReferences}
        onConfirm={handleConfirmRacialChoice}
      />

      <SpellSelectionModal
        open={bonusSpellModalOpen}
        onOpenChange={setBonusSpellModalOpen}
        returnFocusRef={addButtonRef}
        title="Add bonus spells"
        spells={allSpells}
        characterSpellNames={characterSpellNames}
        onConfirm={handleConfirmBonusSpells}
      />
      {classSpellOffer && calculationContext && (
        <ManagedClassSpellsDialog
          key={managedClassSpellId(classSpellOffer.slots[0])}
          acquisitionSlots={classSpellOffer.slots}
          returnFocusRef={addButtonRef}
          character={character}
          entry={classSpellOffer.entry}
          level={classSpellOffer.slots[0][3]}
          context={classSpellContext}
          statuses={calculationContext.managedClassSpellStatuses}
          onOpenChange={(open) => {
            if (!open) setClassSpellOffer(undefined)
          }}
          onFinish={finishClassSpellChoices}
        />
      )}
      {spellConfirmation && <ManagedSpellConfirmationDialog confirmation={spellConfirmation} />}
    </WorkspacePage>
  )
}
