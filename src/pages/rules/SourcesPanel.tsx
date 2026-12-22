import { Books, Database, Warning } from '@phosphor-icons/react'
import { type ReactNode, useId, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { usePlaytestSourceReview } from '@/components/PlaytestSourceReview'
import { SourcebookBrowser } from '@/components/SourcebookBrowser'
import { SourcebookChoice } from '@/components/SourcebookChoice'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { TabsContent } from '@/components/ui/tabs'
import { AnchoredHint, WorkspacePaneHeader } from '@/components/workspace'
import { useClassChoiceFeatureCatalogs } from '@/hooks/character/useClassChoiceFeatureCatalogs'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useAnchoredHintPosition } from '@/hooks/ui/useAnchoredHintPosition'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { hasAvailableReprintPair } from '@/lib/5etools/reprints'
import { getEffectiveClassChoiceSelections } from '@/lib/character/classChoiceActivity'
import { isSourceReadinessFocus } from '@/lib/navigation/readinessFocus'
import {
  getPlayablePlaytestPresetSources,
  getSourceCompatibility,
  normalizeAllowedSources,
  normalizeSelectableAllowedSources,
  getEffectiveSources as resolveEffectiveSources,
} from '@/lib/sourceCompatibility'
import {
  detectSourceConflicts,
  getRemovedSpellSelections,
  pruneSpellsForDisabledSources,
} from '@/lib/sourceConflicts'
import {
  getImplicitSource,
  IMPLICIT_SOURCES,
  SOURCE_PRESETS,
  type SourcePreset,
} from '@/lib/sourcePresets'
import { isHintDismissed, setHintDismissed } from '@/lib/storage/hints'
import { cn } from '@/lib/utils'
import { NoCharCard } from '@/pages/_shared'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { useNotificationStore } from '@/store/notificationStore'
import { toast } from '@/store/notificationToast'

const HINT_ID = 'sources-implicit-rulebook'
const HINT_WIDTH = 300
const ALLOWED_SOURCES_HEADER_SELECTOR = '[data-allowed-sources-header]'

export function SourcesPanel({
  readinessFocus,
  focusUnearthedArcana = false,
  view,
  navigation,
}: {
  readinessFocus?: string | null
  focusUnearthedArcana?: boolean
  view: 'sources' | 'homebrew'
  navigation: ReactNode
}) {
  const playtestReview = usePlaytestSourceReview()
  const preferNewerId = useId()
  const playtestHeadingId = useId()
  const filteredData = useFilteredGameData()
  const classChoiceFeatureCatalogs = useClassChoiceFeatureCatalogs()
  const character = useCharacterStore((s) => s.activeCharacter)
  const updateCharacter = useCharacterStore((s) => s.updateCharacter)
  const gameData = useGameDataStore((s) => s.gameData)
  const isSessionSrd = useGameDataStore((s) => Boolean(s.sessionBundledSource))
  const isBundledSource = useGameDataStore((s) => s.dataSourceConfig?.type === 'bundled')
  const isBundledSrd = isSessionSrd || isBundledSource
  const playtestError = useGameDataStore((s) => s.playtestError)
  const missingPlaytestSource = readinessFocus?.startsWith('source:playtest:')
    ? readinessFocus.slice('source:playtest:'.length)
    : undefined
  const focusPlaytest = view === 'sources' && (focusUnearthedArcana || !!missingPlaytestSource)
  const { ref: sourceControlsRef, highlighted: sourceControlsHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(isSourceReadinessFocus(readinessFocus) && !focusPlaytest)
  const { ref: playtestRef, highlighted: playtestHighlighted } =
    useRouteFocusTarget<HTMLElement>(focusPlaytest)

  const [showHint, setShowHint] = useState(() => !isHintDismissed(HINT_ID))
  const hintPosition = useAnchoredHintPosition({
    enabled: showHint && view === 'sources' && !isBundledSrd && !focusPlaytest,
    selector: ALLOWED_SOURCES_HEADER_SELECTOR,
    gap: 10,
  })

  const allSources = gameData?.sources ?? []
  const sources = useMemo(
    () => allSources.filter((s) => s.hasCharacterOptions !== false),
    [allSources],
  )
  const homebrewSources = sources.filter((source) => source.group === 'homebrew')
  const playtestSources = allSources
    .filter((source) => source.group === 'playtest')
    .sort((a, b) => a.name.localeCompare(b.name) || a.abbreviation.localeCompare(b.abbreviation))
  const officialSources = sources.filter(
    ({ group }) => group !== 'homebrew' && group !== 'playtest',
  )
  const configuredSources = character?.allowedSources ?? []
  const allowedSources = useMemo(
    () =>
      character
        ? normalizeSelectableAllowedSources(configuredSources, character.originSystem, allSources)
        : configuredSources,
    [allSources, character, configuredSources],
  )
  const availableSourceSet = new Set(officialSources.map((s) => s.abbreviation.toUpperCase()))
  const allowedOfficialSources = allowedSources.filter((id) => availableSourceSet.has(id))
  const playtestPresetSources = character
    ? getPlayablePlaytestPresetSources(character.originSystem, allSources)
    : []
  // Unknown IDs can belong to a pack the character will use again after reinstall.
  const retainedSources = allowedSources.filter((id) => !availableSourceSet.has(id))

  const effectiveSources = useMemo(() => {
    if (!character) return allowedSources
    return resolveEffectiveSources(allowedSources, character.originSystem, sources)
  }, [allowedSources, character, sources])

  const sourceNameMap = useMemo(
    () => new Map(allSources.map((s) => [s.abbreviation, s.name])),
    [allSources],
  )

  const conflicts = useMemo(
    () =>
      character
        ? detectSourceConflicts(
            character,
            effectiveSources,
            getEffectiveClassChoiceSelections(
              character,
              filteredData.classes,
              classChoiceFeatureCatalogs,
            ),
          )
        : [],
    [character, effectiveSources, filteredData.classes, classChoiceFeatureCatalogs],
  )

  const presetSourceAbbreviations = new Set(SOURCE_PRESETS.flatMap((p) => p.abbreviations))
  const hasNonPresetSourcesSelected = allowedOfficialSources.some(
    (a) => !presetSourceAbbreviations.has(a),
  )

  const isPresetActive = (preset: SourcePreset) => {
    const filtered = normalizeSelectableAllowedSources(
      preset.abbreviations.filter((a) => availableSourceSet.has(a)),
      character?.originSystem ?? '2014',
      sources,
    )
    const officialMatches =
      filtered.length === allowedOfficialSources.length &&
      filtered.every((a) => allowedOfficialSources.includes(a))
    if (!officialMatches) return false
    return preset.includePlaytest
      ? playtestPresetSources.length > 0 &&
          playtestPresetSources.every(
            (id) => allowedSources.includes(id) && character?.playtestSourceApprovals?.includes(id),
          )
      : filtered.length > 0
  }
  const playtestPreset = SOURCE_PRESETS.find(
    (preset) => preset.includePlaytest && isPresetActive(preset),
  )
  const activePreset =
    playtestPreset?.id ??
    (allowedOfficialSources.length === 0 ? 'none' : SOURCE_PRESETS.find(isPresetActive)?.id)

  const preferNewerPrintings =
    character?.originSystem === '2024' || (character?.variantRules?.preferNewerPrintings ?? false)
  const preferNewerPrintingsAvailable = useMemo(
    () => Boolean(gameData && hasAvailableReprintPair(gameData, effectiveSources)),
    [effectiveSources, gameData],
  )

  if (!character) {
    return (
      <>
        <WorkspacePaneHeader ariaLabel="Additional Content">{navigation}</WorkspacePaneHeader>
        <TabsContent value={view}>
          <NoCharCard icon={<Books weight="duotone" />} noun="manage additional content" />
        </TabsContent>
      </>
    )
  }

  const implicitSource = getImplicitSource(character.originSystem)
  const implicitSourceName = sourceNameMap.get(implicitSource) ?? implicitSource
  const preferNewerPrintingsUnavailable =
    character.originSystem === '2014' && !preferNewerPrintingsAvailable
  const printingNotice =
    character.originSystem === '2024'
      ? preferNewerPrintings
        ? 'Revised replacements are always used. Compatible older options remain available when no revised version exists.'
        : ''
      : preferNewerPrintingsUnavailable
        ? preferNewerPrintings
          ? 'This preference is saved but currently inactive because no alternate printings are available from the selected content.'
          : 'No alternate printings are available from the selected content.'
        : preferNewerPrintings
          ? 'Older printings are hidden where a newer version exists in the selected sources.'
          : 'Some selected books contain multiple printings of the same option. Prefer Newer Printings can remove those duplicates.'

  const patch = (updates: Partial<typeof character>) => updateCharacter(character.id, updates)

  const getEffectiveSourcesForCharacter = (nextAllowed: string[]): string[] =>
    resolveEffectiveSources(nextAllowed, character.originSystem, sources)

  const applySourceSelection = (nextAllowed: string[], approvals?: string[]) => {
    const previous = useCharacterStore.getState().activeCharacter
    if (previous?.id !== character.id) return
    const prune = pruneSpellsForDisabledSources(
      previous,
      getEffectiveSourcesForCharacter(nextAllowed),
    )
    patch({
      allowedSources: nextAllowed,
      ...(approvals && { playtestSourceApprovals: approvals }),
      ...prune,
    })
    const accepted = useCharacterStore.getState().activeCharacter
    if (!prune || accepted?.id !== previous.id || accepted === previous) return
    const removed = getRemovedSpellSelections(previous, accepted.spells.spellProfiles)
    if (!removed.length) return

    const title = `${removed.length} spell${removed.length === 1 ? '' : 's'} removed`
    useNotificationStore.getState().recordSpellRemoval(title, removed)
    toast.warning(title, { history: false })
  }

  const toggleSource = (abbr: string) => {
    if (
      allSources.some(
        (candidate) => candidate.abbreviation === abbr && candidate.hasCharacterOptions === false,
      )
    )
      return
    const source = sources.find((candidate) => candidate.abbreviation === abbr) ?? abbr
    if (!getSourceCompatibility(source, character.originSystem).compatible) return
    if (typeof source === 'object' && source.group === 'playtest') {
      playtestReview.request(
        source,
        playtestSources,
        configuredSources,
        character.playtestSourceApprovals ?? [],
        (next, approvals) => {
          const allowedSources = normalizeAllowedSources(next, character.originSystem, sources)
          patch({ allowedSources, playtestSourceApprovals: approvals })
        },
      )
      return
    }
    const isRemoving = allowedSources.includes(abbr)
    const next = normalizeAllowedSources(
      isRemoving
        ? configuredSources.filter((s) => s.trim().toUpperCase() !== abbr.toUpperCase())
        : [...configuredSources, abbr],
      character.originSystem,
      sources,
    )
    if (isRemoving) applySourceSelection(next)
    else patch({ allowedSources: next })
  }

  const applyPreset = (preset: SourcePreset) => {
    const playtest = preset.includePlaytest ? playtestPresetSources : []
    const next = normalizeAllowedSources(
      [
        ...retainedSources,
        ...preset.abbreviations.filter((a) => availableSourceSet.has(a)),
        ...playtest,
      ],
      character.originSystem,
      sources,
    )
    applySourceSelection(
      next,
      preset.includePlaytest
        ? [...new Set([...(character.playtestSourceApprovals ?? []), ...playtest])]
        : undefined,
    )
  }

  const clearSources = () => {
    applySourceSelection(retainedSources)
  }

  const setPreferNewerPrintings = (checked: boolean) => {
    if (character.originSystem === '2024') return
    if (checked && !preferNewerPrintingsAvailable) return
    patch({ variantRules: { ...character.variantRules, preferNewerPrintings: checked } })
  }

  const handleDismissHint = () => {
    setShowHint(false)
    setHintDismissed(HINT_ID, true)
  }

  return (
    <div
      ref={sourceControlsRef}
      className={cn(
        'relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg',
        sourceControlsHighlighted && 'animate-route-focus',
      )}
    >
      <AnchoredHint
        position={showHint && !isBundledSrd ? hintPosition : null}
        width={HINT_WIDTH}
        onDismiss={handleDismissHint}
      >
        <span className="font-semibold">{implicitSourceName}</span> is always included — it's tied
        to your ruleset and can't be removed here.
      </AnchoredHint>

      {/* Additional Content */}
      <WorkspacePaneHeader ariaLabel="Additional Content">
        <div className="flex h-full min-w-0 flex-1 items-center gap-2" data-allowed-sources-header>
          {navigation}
          {view === 'sources' && !isBundledSrd && allowedOfficialSources.length > 0 && (
            <span
              data-allowed-sources-count
              className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold tracking-normal text-primary"
            >
              {allowedOfficialSources.length}
            </span>
          )}
        </div>
        {view === 'sources' && (!isBundledSrd || playtestPresetSources.length > 0) && (
          <div className="ml-auto flex min-w-0 max-w-[72%] items-center gap-1 overflow-x-auto">
            {[
              ...SOURCE_PRESETS.filter((preset) =>
                preset.includePlaytest ? playtestPresetSources.length > 0 : !isBundledSrd,
              ).map((preset) => ({
                key: preset.id,
                label: preset.label,
                title: preset.description,
                onClick: () => applyPreset(preset),
                active: activePreset === preset.id,
              })),
              ...(!isBundledSrd
                ? [
                    {
                      key: 'none',
                      label: 'None',
                      title: 'Clear selected official sources',
                      onClick: clearSources,
                      active: activePreset === 'none',
                    },
                  ]
                : []),
            ].map((action) => (
              <button
                key={action.key}
                type="button"
                onClick={action.onClick}
                title={action.title}
                aria-pressed={action.active}
                className={cn(
                  'h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors',
                  action.active
                    ? 'bg-surface-selected text-foreground'
                    : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                )}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </WorkspacePaneHeader>
      {playtestReview.dialog}
      {view === 'homebrew' && (
        <TabsContent value="homebrew" className="min-h-0 overflow-y-auto">
          <div className="mx-auto w-full max-w-[var(--workspace-collection-max-width)] p-4">
            {homebrewSources.length ? (
              <section aria-label="Homebrew sources for this character" className="space-y-2">
                <h2 className="text-sm font-semibold">Enable for this character</h2>
                <SourcebookBrowser
                  sources={homebrewSources}
                  allowedSources={allowedSources}
                  originSystem={character.originSystem}
                  onToggleSource={toggleSource}
                />
              </section>
            ) : (
              <div className="rounded-md border border-border bg-workspace-pane p-5 text-center">
                <p className="text-sm font-semibold">No homebrew sources available</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Manage installed packs in{' '}
                  <Link
                    className="font-medium text-primary underline underline-offset-2"
                    to="/settings?section=data"
                  >
                    Settings → Game Data
                  </Link>
                  .
                </p>
              </div>
            )}
          </div>
        </TabsContent>
      )}

      {view === 'sources' && (
        <TabsContent value="sources" className="min-h-0 overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-[var(--workspace-collection-max-width)] flex-col gap-4 p-4">
            {isBundledSrd ? (
              <div className="flex items-center justify-center p-6">
                <div className="max-w-lg rounded-md border border-border bg-workspace-pane p-5 text-center">
                  <Database className="mx-auto size-7 text-primary" weight="duotone" />
                  <p className="mt-3 text-sm font-semibold text-foreground">
                    Using the included SRD
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                    To add published sourcebooks, open{' '}
                    <Link
                      to="/settings?section=data"
                      className="font-medium text-primary underline underline-offset-2"
                    >
                      Settings → Game Data
                    </Link>{' '}
                    and add compatible 5etools data.
                  </p>
                </div>
              </div>
            ) : officialSources.length === 0 ? (
              <div className="flex items-center justify-center text-muted-foreground">
                No additional published sources are available.
              </div>
            ) : (
              <>
                <aside className="flex shrink-0 items-start gap-3 rounded-md border border-warning/35 bg-warning/10 px-4 py-3">
                  <Warning className="mt-0.5 size-5 shrink-0 text-warning" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-foreground">
                      Source configuration notes
                    </p>
                    <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
                      {conflicts.length > 0 && (
                        <li>
                          Some character choices use disabled sources:{' '}
                          {conflicts
                            .map(({ source, items }) => `${source} (${items.join(', ')})`)
                            .join('; ')}
                          .
                        </li>
                      )}
                      {hasNonPresetSourcesSelected && (
                        <li>Books outside the presets can include DM-only or outdated options.</li>
                      )}
                      <li aria-live="polite">{printingNotice}</li>
                    </ul>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-3 pl-3">
                    <Label
                      htmlFor={preferNewerId}
                      className={cn(
                        'cursor-pointer whitespace-nowrap text-xs font-semibold',
                        preferNewerPrintingsUnavailable &&
                          !preferNewerPrintings &&
                          'cursor-not-allowed text-muted-foreground',
                      )}
                    >
                      Prefer Newer Printings
                    </Label>
                    <Switch
                      id={preferNewerId}
                      checked={preferNewerPrintings}
                      onCheckedChange={setPreferNewerPrintings}
                      disabled={
                        character.originSystem === '2024' ||
                        (preferNewerPrintingsUnavailable && !preferNewerPrintings)
                      }
                    />
                  </div>
                </aside>

                <SourcebookBrowser
                  sources={officialSources.filter(
                    (source) => !IMPLICIT_SOURCES.has(source.abbreviation),
                  )}
                  allowedSources={allowedSources}
                  originSystem={character.originSystem}
                  onToggleSource={toggleSource}
                />
              </>
            )}
            <section
              ref={playtestRef}
              aria-labelledby={playtestHeadingId}
              className={cn('@container space-y-2', playtestHighlighted && 'animate-route-focus')}
            >
              <h2
                id={playtestHeadingId}
                className="flex items-baseline gap-2 text-sm font-semibold"
              >
                Unearthed Arcana
                <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">
                  {playtestSources.length}
                </span>
              </h2>
              {missingPlaytestSource && (
                <p role="status" className="text-sm text-muted-foreground">
                  This character needs{' '}
                  {sourceNameMap.get(missingPlaytestSource) ?? missingPlaytestSource}. Enable the
                  source and its prerequisites when available.
                </p>
              )}
              {playtestError && (
                <p role="status" className="text-sm text-muted-foreground">
                  {playtestError}
                </p>
              )}
              {playtestSources.length ? (
                <div className="grid gap-2 @min-[25rem]:grid-cols-2 @min-[54rem]:grid-cols-3 @min-[68rem]:grid-cols-4">
                  {playtestSources.map((source) => (
                    <SourcebookChoice
                      key={source.abbreviation}
                      source={source}
                      selected={allowedSources.includes(source.abbreviation)}
                      compatibility={
                        source.hasCharacterOptions === false
                          ? { compatible: false, reason: 'Compendium only' }
                          : getSourceCompatibility(source, character.originSystem)
                      }
                      onClick={() => toggleSource(source.abbreviation)}
                      className="min-h-14 cursor-pointer transition-colors"
                    />
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No Unearthed Arcana sources are available.
                </p>
              )}
            </section>
          </div>
        </TabsContent>
      )}
    </div>
  )
}
