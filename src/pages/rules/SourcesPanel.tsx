import { BookOpen, Books, Database, Warning } from '@phosphor-icons/react'
import { type ReactNode, useId, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { SourcebookBrowser } from '@/components/SourcebookBrowser'
import { HomebrewPanel } from '@/components/settings/HomebrewPanel'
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
  view,
  navigation,
}: {
  readinessFocus?: string | null
  view: 'sources' | 'homebrew'
  navigation: ReactNode
}) {
  const preferNewerId = useId()
  const filteredData = useFilteredGameData()
  const classChoiceFeatureCatalogs = useClassChoiceFeatureCatalogs()
  const character = useCharacterStore((s) => s.activeCharacter)
  const updateCharacter = useCharacterStore((s) => s.updateCharacter)
  const gameData = useGameDataStore((s) => s.gameData)
  const isSessionSrd = useGameDataStore((s) => Boolean(s.sessionBundledSource))
  const isBundledSource = useGameDataStore((s) => s.dataSourceConfig?.type === 'bundled')
  const homebrewSources = gameData?.sources.filter((source) => source.group === 'homebrew') ?? []
  const isBundledSrd = isSessionSrd || isBundledSource
  const { ref: sourceControlsRef, highlighted: sourceControlsHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(isSourceReadinessFocus(readinessFocus))

  const [showHint, setShowHint] = useState(() => !isHintDismissed(HINT_ID))
  const hintPosition = useAnchoredHintPosition({
    enabled: showHint && view === 'sources' && !isBundledSrd,
    selector: ALLOWED_SOURCES_HEADER_SELECTOR,
    gap: 10,
  })

  const allSources = gameData?.sources ?? []
  const sources = useMemo(
    () => allSources.filter((s) => s.hasCharacterOptions !== false),
    [allSources],
  )
  const configuredSources = character?.allowedSources ?? []
  const allowedSources = useMemo(
    () =>
      character
        ? normalizeSelectableAllowedSources(configuredSources, character.originSystem, allSources)
        : configuredSources,
    [allSources, character, configuredSources],
  )
  const availableSourceSet = new Set(sources.map((s) => s.abbreviation))

  const effectiveSources = useMemo(() => {
    if (!character) return allowedSources
    return resolveEffectiveSources(allowedSources, character.originSystem, sources)
  }, [allowedSources, character, sources])

  const sourceNameMap = useMemo(
    () => new Map(sources.map((s) => [s.abbreviation, s.name])),
    [sources],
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
  const hasNonPresetSourcesSelected = allowedSources.some((a) => !presetSourceAbbreviations.has(a))

  const isPresetActive = (preset: SourcePreset) => {
    const filtered = normalizeSelectableAllowedSources(
      preset.abbreviations.filter((a) => availableSourceSet.has(a)),
      character?.originSystem ?? '2014',
      sources,
    )
    return (
      filtered.length > 0 &&
      filtered.length === allowedSources.length &&
      filtered.every((a) => allowedSources.includes(a))
    )
  }
  const activePreset =
    allowedSources.length === 0 ? 'none' : SOURCE_PRESETS.find(isPresetActive)?.id

  const preferNewerPrintings =
    character?.originSystem === '2024' || (character?.variantRules?.preferNewerPrintings ?? false)
  const preferNewerPrintingsAvailable = useMemo(
    () => Boolean(gameData && hasAvailableReprintPair(gameData, effectiveSources)),
    [effectiveSources, gameData],
  )

  if (!character) {
    return (
      <>
        {navigation}
        {view === 'homebrew' ? (
          <TabsContent value="homebrew" className="min-h-0 overflow-y-auto p-4">
            <HomebrewPanel />
          </TabsContent>
        ) : (
          <TabsContent value="sources">
            <NoCharCard icon={<Books weight="duotone" />} noun="manage additional content" />
          </TabsContent>
        )}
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

  const applySourceSelection = (nextAllowed: string[]) => {
    const previous = useCharacterStore.getState().activeCharacter
    if (previous?.id !== character.id) return
    const prune = pruneSpellsForDisabledSources(
      previous,
      getEffectiveSourcesForCharacter(nextAllowed),
    )
    patch({ allowedSources: nextAllowed, ...prune })
    const accepted = useCharacterStore.getState().activeCharacter
    if (!prune || accepted?.id !== previous.id || accepted === previous) return
    const removed = getRemovedSpellSelections(previous, accepted.spells.spellProfiles)
    if (!removed.length) return

    const title = `${removed.length} spell${removed.length === 1 ? '' : 's'} removed`
    useNotificationStore.getState().recordSpellRemoval(title, removed)
    toast.warning(title, { history: false })
  }

  const toggleSource = (abbr: string) => {
    const source = sources.find((candidate) => candidate.abbreviation === abbr) ?? abbr
    if (!getSourceCompatibility(source, character.originSystem).compatible) return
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
    const next = normalizeAllowedSources(
      preset.abbreviations.filter((a) => availableSourceSet.has(a)),
      character.originSystem,
      sources,
    )
    applySourceSelection(next)
  }

  const clearSources = () => {
    applySourceSelection([])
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
      <WorkspacePaneHeader
        icon={<BookOpen className="size-4 text-primary" weight="fill" />}
        title={
          <span className="inline-flex items-center gap-2">
            <span data-allowed-sources-header>Additional Content</span>
            {!isBundledSrd && allowedSources.length > 0 && (
              <span
                data-allowed-sources-count
                className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold tracking-normal text-primary"
              >
                {allowedSources.length}
              </span>
            )}
          </span>
        }
      >
        {view === 'sources' && !isBundledSrd && (
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {[
              ...SOURCE_PRESETS.map((preset) => ({
                key: preset.id,
                label: preset.label,
                title: preset.description,
                onClick: () => applyPreset(preset),
                active: activePreset === preset.id,
              })),
              {
                key: 'none',
                label: 'None',
                title: 'Clear all selected content',
                onClick: clearSources,
                active: activePreset === 'none',
              },
            ].map((action) => (
              <button
                key={action.key}
                type="button"
                onClick={action.onClick}
                title={action.title}
                aria-pressed={action.active}
                className={cn(
                  'h-8 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors',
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
      {navigation}
      {view === 'homebrew' && (
        <TabsContent value="homebrew" className="min-h-0 overflow-y-auto">
          <div className="mx-auto w-full max-w-[var(--workspace-collection-max-width)] space-y-4 p-4">
            <HomebrewPanel />
            {!!homebrewSources.length && (
              <section aria-label="Homebrew sources for this character" className="space-y-2">
                <h2 className="text-sm font-semibold">Enable for this character</h2>
                <SourcebookBrowser
                  sources={homebrewSources}
                  allowedSources={allowedSources}
                  originSystem={character.originSystem}
                  onToggleSource={toggleSource}
                />
              </section>
            )}
          </div>
        </TabsContent>
      )}

      {view === 'sources' && (
        <TabsContent value="sources" className="flex min-h-0 flex-col overflow-hidden">
          {isBundledSrd ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="max-w-lg rounded-md border border-border bg-workspace-pane p-5 text-center">
                <Database className="mx-auto size-7 text-primary" weight="duotone" />
                <p className="mt-3 text-sm font-semibold text-foreground">Using the included SRD</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  The included SRD does not provide additional sourcebooks to enable. To add more
                  options, open{' '}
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
          ) : sources.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-muted-foreground">
              No additional content is available. Load game data in Settings first.
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto flex min-h-full w-full max-w-[var(--workspace-collection-max-width)] flex-col gap-4 p-4">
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
                  sources={sources.filter((source) => !IMPLICIT_SOURCES.has(source.abbreviation))}
                  allowedSources={allowedSources}
                  originSystem={character.originSystem}
                  onToggleSource={toggleSource}
                />
              </div>
            </div>
          )}
        </TabsContent>
      )}
    </div>
  )
}
