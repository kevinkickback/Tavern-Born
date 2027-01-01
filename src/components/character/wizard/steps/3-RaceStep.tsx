import { MagnifyingGlass, X } from '@phosphor-icons/react'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { AbilityBonusAlternatives } from '@/components/character/AbilityBonusAlternatives'
import { RacialAbilityBonusPanel } from '@/components/character/AbilityBonusPanels'
import { RaceSizeOption, SubraceOption } from '@/components/character/RaceIdentityOptions'
import { Input } from '@/components/ui/input'
import { useRetainedToolProficiencyPools } from '@/hooks/data/useGameData'
import { getAsiDisplay } from '@/lib/calculations/abilityScoreDisplay'
import { getRaceAbilityData, retainRaceAbilityDistribution } from '@/lib/calculations/abilityScores'
import { getRaceAbilityDistributions } from '@/lib/calculations/originAbilityChoices'
import {
  normalizeRaceSelectionForOriginSystem,
  usesRaceOriginBenefits,
} from '@/lib/calculations/originSystem'
import { getSubraceDisplayName } from '@/lib/calculations/raceDisplay'
import {
  getAvailableSubraces,
  getDamageTraitDisplay,
  getLanguageDisplay,
  getRaceSizeOptions,
  getRaceTraits,
  getSkillProfDisplay,
  getSpeedDisplay,
  mergeRaceWithSubrace,
  RACE_SIZE_LABELS,
  requiresDraconicAncestry,
} from '@/lib/calculations/raceUtils'
import type { RecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import { cn } from '@/lib/utils'
import { CharacterEditingContext } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Race5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { DetailFeatures, DetailRow, DetailSection } from '../../DetailCards'
import { TraitTooltip } from '../../TraitTooltip'
import { CreatorChoiceDetails } from '../CreatorChoiceDetails'
import { CreatorChoices } from '../CreatorChoices'
import { type CreatorChoiceCatalog, getCreatorChoiceGroups } from '../creatorChoiceGroups'
import { sortCreatorOptions } from '../sortCreatorOptions'
import type { StepProps } from '../types'
import type { CreatorRaceView } from '../useCreatorDraftSession'

interface RaceStepProps extends StepProps {
  races: Race5e[]
  recursiveLookup: RecursiveLookup
  raceDraft?: CreatorRaceView
  choiceCatalog?: CreatorChoiceCatalog
  laterOriginDraft?: Character
}

const subscribeToEmptyDraft = () => () => undefined

function getWizardSubraces(race?: Race5e) {
  return getAvailableSubraces(race)
}

export function RaceStep({
  data,
  onChange,
  races,
  recursiveLookup,
  raceDraft,
  choiceCatalog,
  laterOriginDraft,
}: RaceStepProps) {
  const [search, setSearch] = useState('')
  const retainedToolPools = useRetainedToolProficiencyPools()
  const raceCharacter = useSyncExternalStore(
    raceDraft?.store?.subscribe ?? subscribeToEmptyDraft,
    () => raceDraft?.store?.getState().activeCharacter,
  )
  const filteredRaces = races
  const orderedRaces = useMemo(() => sortCreatorOptions(races), [races])

  const searchFilteredRaces = useMemo(() => {
    if (!search.trim()) return orderedRaces
    const q = search.toLowerCase()
    return orderedRaces.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.source.toLowerCase().includes(q) ||
        r.subraces?.some((sr) => sr.name?.toLowerCase().includes(q)),
    )
  }, [orderedRaces, search])

  const selectedRace = data.race
    ? data.raceSource
      ? filteredRaces.find((r) => r.name === data.race && (r.source ?? '') === data.raceSource)
      : filteredRaces.find((r) => r.name === data.race)
    : undefined

  useEffect(() => {
    if (filteredRaces.length === 0) return

    const hasValidSelection = filteredRaces.some(
      (race) => race.name === data.race && (race.source ?? '') === (data.raceSource ?? ''),
    )
    if (hasValidSelection) return

    const firstRace = orderedRaces[0]
    if (!firstRace) return

    const subraces = getWizardSubraces(firstRace)
    const child = subraces.length === 1 ? subraces[0] : undefined
    onChange({
      race: firstRace.name,
      raceSource: firstRace.source ?? '',
      subrace: child?.name ?? '',
      subraceSource: child?.source ?? '',
      raceSize: undefined,
      raceAsiChoices: [],
      raceAsiBlockIndex: 0,
    })
  }, [data.race, data.raceSource, filteredRaces, onChange, orderedRaces])

  const requiresAncestry = requiresDraconicAncestry(selectedRace)
  const subraces = getWizardSubraces(selectedRace)
  const orderedSubraces = sortCreatorOptions(subraces, (subrace) =>
    getSubraceDisplayName(selectedRace?.name ?? '', subrace.name),
  )
  const selectedSubrace = subraces.find(
    (sr) => sr.name === data.subrace && (sr.source ?? '') === (data.subraceSource ?? ''),
  )

  useEffect(() => {
    if (!selectedRace || selectedSubrace || (requiresAncestry && data.subrace)) return
    if (subraces.length !== 1) {
      if (data.subrace || data.subraceSource) {
        onChange({ subrace: '', subraceSource: '', raceSize: undefined, raceAsiChoices: [] })
      }
      return
    }
    const firstSubrace = subraces[0]
    if (!firstSubrace) return
    onChange({
      subrace: firstSubrace.name,
      subraceSource: firstSubrace.source ?? '',
      raceSize: undefined,
      raceAsiChoices: [],
    })
  }, [
    data.subrace,
    data.subraceSource,
    onChange,
    requiresAncestry,
    selectedRace,
    selectedSubrace,
    subraces,
  ])

  const normalizedSelection = normalizeRaceSelectionForOriginSystem(
    selectedRace,
    selectedSubrace,
    data.originSystem,
  )
  const displayRace =
    normalizedSelection.race && normalizedSelection.subrace
      ? mergeRaceWithSubrace(normalizedSelection.race, normalizedSelection.subrace)
      : normalizedSelection.subrace || normalizedSelection.race

  const handleSelectRace = (race: Race5e) => {
    if (race === selectedRace) return
    const subraces = getWizardSubraces(race)
    const child = subraces.length === 1 ? subraces[0] : undefined
    onChange({
      race: race.name,
      raceSource: race.source ?? '',
      subrace: child?.name ?? '',
      subraceSource: child?.source ?? '',
      raceSize: undefined,
      raceAsiChoices: [],
      raceAsiBlockIndex: 0,
    })
  }

  const handleSelectSubrace = (subrace: Race5e) => {
    if (subrace === selectedSubrace) return
    const next = normalizeRaceSelectionForOriginSystem(selectedRace, subrace, data.originSystem)
    const before = getRaceAbilityData(
      normalizedSelection.race,
      normalizedSelection.subrace,
      data.raceAsiBlockIndex,
    )
    const mode = retainRaceAbilityDistribution(
      selectedRace,
      selectedSubrace,
      subrace,
      data.raceAsiBlockIndex,
    )
    const after = getRaceAbilityData(next.race, next.subrace, mode)
    const raceAsiChoices = after.choices.map((choice, index) => {
      const previous = before.choices[index]
      return mode === data.raceAsiBlockIndex &&
        choice.source === 'race' &&
        previous?.source === 'race' &&
        choice.count === previous.count &&
        choice.amount === previous.amount &&
        choice.from.join() === previous.from.join()
        ? (data.raceAsiChoices[index] ?? [])
        : []
    })
    onChange({
      subrace: subrace.name,
      ...(mode !== data.raceAsiBlockIndex && { raceAsiBlockIndex: mode }),
      subraceSource: subrace.source ?? '',
      raceSize:
        selectedSubrace?._isVersion || subrace._isVersion || selectedSubrace?.size || subrace.size
          ? undefined
          : data.raceSize,
      raceAsiChoices: raceAsiChoices.some((choices) => choices.length) ? raceAsiChoices : [],
    })
  }

  const showsRaceBonuses = usesRaceOriginBenefits(data.originSystem)
  const asi = showsRaceBonuses
    ? getRaceAbilityData(
        normalizedSelection.race,
        normalizedSelection.subrace,
        data.raceAsiBlockIndex,
      )
    : undefined
  const size = displayRace?.size ?? []
  const sizeOptions = getRaceSizeOptions(displayRace)
  const hasSubraceChoice = subraces.length > 1
  const hasSizeChoice = sizeOptions.length > 1
  const raceDistributions = getRaceAbilityDistributions(
    normalizedSelection.race,
    normalizedSelection.subrace,
  )
  const hasAbilityChoice = !!(asi?.choices.length || raceDistributions)
  const groups =
    raceCharacter &&
    choiceCatalog &&
    getCreatorChoiceGroups(raceCharacter, choiceCatalog, 'race', {
      effective: laterOriginDraft ?? raceCharacter,
      retainedToolPools,
      authority: useGameDataStore.getState().gameData ?? undefined,
    })
  const hasChoices =
    hasSubraceChoice ||
    hasSizeChoice ||
    hasAbilityChoice ||
    !!(
      groups &&
      (groups.choices.length || groups.racialProfiles.length || groups.fixedFeatOwners.length)
    )
  const subracePending = hasSubraceChoice && !selectedSubrace
  const speed = getSpeedDisplay(displayRace)
  const parent = normalizedSelection.race
  const child = normalizedSelection.subrace
  const languages = getLanguageDisplay(displayRace)
  const skills = getSkillProfDisplay(displayRace)
  const traits = getRaceTraits(displayRace)
  const resistances = getDamageTraitDisplay(displayRace?.resist)
  const immuneDamage = getDamageTraitDisplay(displayRace?.immune)
  const immuneConditions = getDamageTraitDisplay(displayRace?.conditionImmune)
  const immunities = [
    immuneDamage !== '—' && immuneDamage,
    immuneConditions !== '—' && `${immuneConditions} (condition)`,
  ].filter(Boolean)
  const subtitle =
    selectedRace && selectedSubrace
      ? getSubraceDisplayName(selectedRace.name, selectedSubrace.name)
      : undefined
  const abilityOffers = (raceDistributions?.map(({ value }) => value) ?? ([0] as const))
    .map((index) => getAsiDisplay(parent, index, undefined, child).join(' · '))
    .filter(Boolean)
  const facts = [
    {
      label: 'Ability Scores',
      value:
        showsRaceBonuses && abilityOffers.length > 0 ? (
          <AbilityBonusAlternatives options={abilityOffers} />
        ) : (
          ''
        ),
    },
    { label: 'Languages', value: languages },
    { label: 'Skill Proficiencies', value: skills.join(', ') },
    { label: 'Resistances', value: resistances === '—' ? '' : resistances },
    { label: 'Immunities', value: immunities.join(', ') },
  ]

  const description = selectedRace && (
    <>
      <div className="grid grid-cols-3 divide-x divide-border border-y border-border bg-workspace-pane">
        <DetailSection label="Size">
          {sizeOptions.map((value) => RACE_SIZE_LABELS[value]).join(' / ') ||
            size.join(' / ') ||
            '—'}
        </DetailSection>
        <DetailSection label="Speed">{speed || '—'}</DetailSection>
        <DetailSection label="Darkvision">
          {displayRace?.darkvision ? `${displayRace.darkvision} ft.` : '—'}
        </DetailSection>
      </div>
      <div>
        {facts
          .filter(({ value }) => value)
          .map(({ label, value }) => (
            <DetailRow key={label} label={label}>
              <p className="text-sm text-muted-foreground">{value}</p>
            </DetailRow>
          ))}
      </div>
      {traits.length > 0 && (
        <DetailFeatures label="Racial Traits">
          {traits.map((trait) => (
            <TraitTooltip
              key={trait.key}
              previewKey={JSON.stringify(['race-trait', trait.key])}
              name={trait.name}
              source={displayRace?.source}
              entries={trait.entries}
              recursiveLookup={recursiveLookup}
            />
          ))}
        </DetailFeatures>
      )}
    </>
  )

  return (
    <div className="grid min-w-0 gap-5 md:min-h-0 md:flex-1 md:grid-cols-[minmax(13rem,1fr)_minmax(0,2.6fr)] md:gap-6">
      {/* Left: Race list */}
      <div className="flex h-44 min-h-0 min-w-0 flex-col md:h-auto">
        <div className="shrink-0 pb-3">
          <div className="flex items-center gap-2 mb-2">
            <h3 className="font-semibold text-sm">
              Races
              <span className="text-muted-foreground font-normal ml-1">
                ({filteredRaces.length})
              </span>
            </h3>
          </div>
          <div className="relative">
            <MagnifyingGlass className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search races..."
              className="h-8 pl-8 pr-8 text-sm"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-2">
          {searchFilteredRaces.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">No races found</div>
          ) : (
            searchFilteredRaces.map((race) => {
              const isSelected = race.name === data.race && (race.source ?? '') === data.raceSource
              const raceSubraces = getWizardSubraces(race)
              return (
                <button
                  key={`${race.name}|${race.source ?? ''}`}
                  type="button"
                  onClick={() => handleSelectRace(race)}
                  aria-pressed={isSelected}
                  className={cn(
                    'w-full text-left px-3 py-2.5 rounded-md transition-colors text-sm',
                    isSelected
                      ? 'border border-primary/50 bg-primary/10 text-foreground'
                      : 'bg-workspace-pane hover:bg-surface-hover border border-transparent',
                  )}
                >
                  <div className="font-semibold truncate">{race.name}</div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                    <span className="font-mono">{race.source}</span>
                    {raceSubraces.length > 0 && (
                      <span>
                        · {raceSubraces.length} subrace
                        {raceSubraces.length > 1 ? 's' : ''}
                      </span>
                    )}
                  </div>
                </button>
              )
            })
          )}
        </div>
      </div>

      <CreatorChoiceDetails
        key={JSON.stringify([selectedRace?.name, selectedRace?.source])}
        kind="Race"
        layoutKey={JSON.stringify([
          selectedSubrace?.name,
          selectedSubrace?.source,
          !!raceCharacter,
        ])}
        entity={selectedRace}
        subtitle={subtitle}
        description={description}
        choices={
          hasChoices &&
          selectedRace && (
            <div className="min-w-0">
              {hasSubraceChoice && (
                <SubraceOption
                  parentName={selectedRace.name}
                  options={orderedSubraces}
                  selected={selectedSubrace}
                  ancestry={requiresAncestry}
                  pending={subracePending}
                  onChange={handleSelectSubrace}
                />
              )}
              {!subracePending && hasSizeChoice && (
                <RaceSizeOption
                  race={displayRace}
                  selected={data.raceSize}
                  onChange={(raceSize) => onChange({ raceSize })}
                />
              )}
              {!subracePending && hasAbilityChoice && asi && (
                <RacialAbilityBonusPanel
                  layout="inline"
                  data={asi}
                  selections={data.raceAsiChoices}
                  distribution={
                    raceDistributions
                      ? {
                          active: data.raceAsiBlockIndex,
                          options: raceDistributions,
                          onChange: (value) =>
                            onChange({ raceAsiBlockIndex: value, raceAsiChoices: [] }),
                        }
                      : undefined
                  }
                  onChoicesChange={(raceAsiChoices) => onChange({ raceAsiChoices })}
                />
              )}
              {raceDraft?.error ? (
                <p className="text-sm text-destructive" role="alert">
                  {raceDraft.error}
                </p>
              ) : (
                !subracePending &&
                raceDraft?.store && (
                  <CharacterEditingContext.Provider value={raceDraft.store}>
                    <CreatorChoices
                      scope="race"
                      groups={groups || undefined}
                      laterOriginDraft={laterOriginDraft}
                      hideSpellTagRemoval
                    />
                  </CharacterEditingContext.Provider>
                )
              )}
            </div>
          )
        }
      />
    </div>
  )
}
