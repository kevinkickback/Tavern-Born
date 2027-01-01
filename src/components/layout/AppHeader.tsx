import {
  Backpack,
  Barbell,
  Book,
  Books,
  Certificate,
  ClipboardText,
  FilePdf,
  Flask,
  FloppyDisk,
  Gear,
  HandFist,
  Heartbeat,
  type Icon,
  IdentificationCard,
  Image,
  MagicWand,
  Medal,
  PawPrint,
  PersonSimple,
  SlidersHorizontal,
  Sparkle,
  Sword,
  TrendUp,
  Users,
} from '@phosphor-icons/react'
import { lazy, Suspense, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { reportCharacterSaveError } from '@/components/character/characterSaveFeedback'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { desktopShortcutAriaKey, useDesktopShortcut } from '@/hooks/ui/useDesktopShortcut'
import { getRaceDisplayName } from '@/lib/calculations/raceDisplay'
import { BUILD_CHOICES_PATH } from '@/lib/character/buildChoices'
import { COMPANIONS_PATH } from '@/lib/navigation/companionNavigation'
import { isSettingsPath } from '@/lib/navigation/settingsNavigation'
import { resolvePortraitSrc } from '@/lib/portraitConstants'
import { useCharacterStore } from '@/store/characterStore'

const GuidedLevelUpWizard = lazy(() => import('@/components/modals/GuidedLevelUpWizard'))

const PAGE_DETAILS: Array<[prefix: string, title: string, icon: Icon]> = [
  ['/build/overview', 'Overview', ClipboardText],
  ['/build/adjustments', 'Actions & Effects', HandFist],
  ['/build/ability-scores', 'Ability Scores', Barbell],
  [BUILD_CHOICES_PATH, 'Build', Certificate],
  ['/build/background', 'Background', IdentificationCard],
  ['/build/class', 'Class', Sword],
  ['/build/race', 'Race', PersonSimple],
  ['/details/characteristics', 'Characteristics', Sparkle],
  ['/details/conditions', 'Conditions', Heartbeat],
  ['/details/portrait', 'Portrait', Image],
  ['/character-sheet', 'Character Sheet', FilePdf],
  ['/homebrew', 'Homebrew', Flask],
  ['/compendium', 'Compendium', Book],
  ['/equipment', 'Equipment', Backpack],
  [COMPANIONS_PATH, 'Companions', PawPrint],
  ['/rules', 'Character Rules', SlidersHorizontal],
  ['/settings', 'Settings', Gear],
  ['/sources', 'Additional Content', Books],
  ['/spells', 'Spells', MagicWand],
  ['/feats', 'Feats', Medal],
  ['/', 'Characters', Users],
]

function getPageDetails(pathname: string) {
  return PAGE_DETAILS.find(([prefix]) => {
    if (prefix === '/settings') return isSettingsPath(pathname)
    return prefix === '/' ? pathname === '/' : pathname.startsWith(prefix)
  })
}

export function AppHeader() {
  const location = useLocation()
  const activeCharacter = useCharacterStore((state) => state.activeCharacter)
  const hasUnsavedChanges = useCharacterStore((state) => state.hasUnsavedChanges())
  const saveActiveCharacter = useCharacterStore((state) => state.saveActiveCharacter)
  const [levelUpCharacterId, setLevelUpCharacterId] = useState<string>()
  const levelUpButton = useRef<HTMLButtonElement>(null)
  const pageDetails = getPageDetails(location.pathname)
  const PageIcon = pageDetails?.[2]
  const showLevelUp = ['/build', '/feats', '/spells', '/equipment', '/details'].some((prefix) =>
    location.pathname.startsWith(prefix),
  )

  const characterSummary = useMemo(() => {
    if (!activeCharacter) return { visible: '', classBreakdown: '', isCondensed: false }

    const progression = activeCharacter.classProgression
    const classNames = progression.map((entry) => entry.name)
    const totalLevel = progression.reduce((sum, entry) => sum + entry.levels, 0) || 1
    const classBreakdown = progression.map((entry) => `${entry.name} ${entry.levels}`).join(' · ')
    const isCondensed = classNames.length > 2
    const classLabel = isCondensed ? `${classNames.length} classes` : classNames.join(' / ')

    return {
      visible: [
        getRaceDisplayName(activeCharacter.race, activeCharacter.subrace),
        `Level ${totalLevel}`,
        classLabel,
      ]
        .filter(Boolean)
        .join(' · '),
      classBreakdown,
      isCondensed,
    }
  }, [activeCharacter])

  const handleSave = async () => {
    if (!activeCharacter || !hasUnsavedChanges) return

    try {
      await saveActiveCharacter()
    } catch (error) {
      reportCharacterSaveError(error)
    }
  }

  useDesktopShortcut('s', !!activeCharacter && hasUnsavedChanges, handleSave)

  return (
    <TooltipProvider delayDuration={300}>
      <header className="@container app-drag shrink-0 bg-workspace-canvas">
        <div className="grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2 @min-[40rem]:grid-cols-[minmax(13.25rem,1fr)_minmax(0,1.4fr)_minmax(13.25rem,1fr)] @3xl:grid-cols-[minmax(0,1fr)_minmax(0,auto)_minmax(0,1fr)] @4xl:min-[1120px]:grid-cols-[minmax(15.75rem,1fr)_minmax(0,auto)_minmax(15.75rem,1fr)]">
          <div className="flex min-w-0 items-center gap-3">
            {PageIcon && <PageIcon className="size-7 shrink-0 text-primary" weight="fill" />}
            <h1 className="truncate text-[length:var(--font-size-page-title)] font-semibold leading-[var(--line-height-page-title)] tracking-tight">
              {pageDetails?.[1] ?? 'Tavern Born'}
            </h1>
          </div>

          <div
            data-slot="active-character-summary"
            className="app-no-drag col-span-2 col-start-1 row-start-2 flex h-10 min-w-0 items-center justify-center empty:hidden @min-[40rem]:col-span-1 @min-[40rem]:col-start-2 @min-[40rem]:row-start-1"
          >
            {activeCharacter && pageDetails?.[0] !== '/build/overview' && (
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted text-base font-semibold text-muted-foreground">
                  {activeCharacter.portrait ? (
                    <img
                      src={resolvePortraitSrc(activeCharacter.portrait)}
                      alt={`${activeCharacter.name || 'Character'} portrait`}
                      className="size-full object-cover"
                    />
                  ) : (
                    activeCharacter.name?.trim().charAt(0).toUpperCase() || '?'
                  )}
                </div>
                <div className="min-w-0 text-left">
                  <p className="max-w-80 truncate text-lg font-semibold leading-5">
                    {activeCharacter.name}
                  </p>
                  {characterSummary.isCondensed ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <p className="mt-0.5 max-w-80 truncate text-sm leading-4 text-muted-foreground">
                          {characterSummary.visible}
                        </p>
                      </TooltipTrigger>
                      <TooltipContent>Classes: {characterSummary.classBreakdown}</TooltipContent>
                    </Tooltip>
                  ) : (
                    <p className="mt-0.5 max-w-80 truncate text-sm leading-4 text-muted-foreground">
                      {characterSummary.visible}
                    </p>
                  )}
                </div>
              </div>
            )}
            {!activeCharacter && (
              <span className="truncate text-xs text-muted-foreground">No character loaded</span>
            )}
          </div>

          <div className="app-no-drag col-start-2 row-start-1 flex min-w-0 items-center justify-end gap-2 @min-[40rem]:col-start-3">
            {showLevelUp && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    ref={levelUpButton}
                    variant="outline"
                    size="sm"
                    className="h-9 px-3"
                    data-level-up-button="true"
                    aria-label="Level up character"
                    disabled={!activeCharacter}
                    onClick={() => setLevelUpCharacterId(activeCharacter?.id)}
                  >
                    <TrendUp />
                    <span className="hidden @min-[15rem]:inline @4xl:min-[1120px]:hidden">
                      Level
                    </span>
                    <span className="hidden @4xl:min-[1120px]:inline">Level up</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Level up character</TooltipContent>
              </Tooltip>
            )}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="sm"
                  className="h-9 gap-2 px-3 aria-disabled:pointer-events-none aria-disabled:opacity-50"
                  aria-label="Save character"
                  aria-keyshortcuts={
                    activeCharacter && hasUnsavedChanges ? desktopShortcutAriaKey('s') : undefined
                  }
                  disabled={!activeCharacter}
                  aria-disabled={activeCharacter && !hasUnsavedChanges ? true : undefined}
                  tabIndex={hasUnsavedChanges ? undefined : -1}
                  onClick={handleSave}
                >
                  <FloppyDisk />
                  <span className="hidden @min-[15rem]:inline @4xl:min-[1120px]:hidden">Save</span>
                  <span className="hidden @4xl:min-[1120px]:inline">Save character</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {!activeCharacter
                  ? 'No character loaded'
                  : hasUnsavedChanges
                    ? 'Save character'
                    : 'No changes to save'}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </header>

      {showLevelUp && activeCharacter && levelUpCharacterId === activeCharacter.id && (
        <Suspense fallback={null}>
          <GuidedLevelUpWizard
            key={levelUpCharacterId}
            onClose={() => {
              setLevelUpCharacterId(undefined)
              requestAnimationFrame(() => levelUpButton.current?.focus())
            }}
          />
        </Suspense>
      )}
    </TooltipProvider>
  )
}
