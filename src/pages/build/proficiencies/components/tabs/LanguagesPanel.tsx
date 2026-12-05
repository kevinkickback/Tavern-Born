import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { normalizeKey } from '@/lib/provenance/normalization'
import { cn } from '@/lib/utils'
import { hasProfInArray } from '@/pages/build/proficiencies/model/data'
import {
  formatProfLabel,
  type ProficiencyRowState,
  ProficiencyStateIcon,
  ProficiencyStatus,
  proficiencyRowClass,
} from './shared'
import type {
  CurrentProficiencies,
  ItemGroup,
  LanguageSort,
  ProficiencyLedger,
  ProficiencyPanelCallbacks,
  ResolveChoiceSelection,
} from './types'

interface LanguagesPanelProps {
  groups: ItemGroup[]
  availableLanguages: string[]
  choiceOptions?: ReadonlyMap<string, string[]>
  currentLanguages: CurrentProficiencies['languages']
  ledger: ProficiencyLedger
  sort: LanguageSort
  onSortChange: (sort: LanguageSort) => void
  onFocusChange: ProficiencyPanelCallbacks['onFocusChange']
  onExpandDetails: ProficiencyPanelCallbacks['onExpandDetails']
  onResolveChoiceSelection: ResolveChoiceSelection
}

export function LanguagesPanel({
  groups,
  availableLanguages,
  choiceOptions,
  currentLanguages,
  ledger,
  sort,
  onSortChange,
  onFocusChange,
  onExpandDetails,
  onResolveChoiceSelection,
}: LanguagesPanelProps) {
  const choices = ledger.choices.filter(({ domain }) => domain === 'languages')
  const hasPendingChoices = choices.some(
    ({ selected, chooseCount }) => selected.length < chooseCount,
  )
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground">Sort:</span>
        <Select value={sort} onValueChange={(value) => onSortChange(value as LanguageSort)}>
          <SelectTrigger className="h-8 w-[150px] cursor-pointer text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="alpha" className="text-xs">
              Alphabetical
            </SelectItem>
            <SelectItem value="type" className="text-xs">
              By type
            </SelectItem>
            <SelectItem value="proficient" className="text-xs">
              Proficient first
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      {availableLanguages.length === 0 ? (
        <p className="text-muted-foreground text-sm">No languages available in game data</p>
      ) : (
        groups.map(({ label, items }) => (
          <div key={label ?? 'all'}>
            {label && (
              <div className="mb-3 flex items-center gap-2">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  {label}
                </span>
                <div className="flex-1 h-px bg-border" />
              </div>
            )}
            <div className="grid grid-cols-1 gap-px overflow-hidden rounded-md border border-border bg-workspace-pane 2xl:grid-cols-2">
              {items.map((languageName) => {
                const normLang = normalizeKey(languageName)
                const sourceTags = ledger.proficiencies.languages[normLang] ?? []
                const hasLedgerGrant = sourceTags.length > 0
                const isSelected = hasProfInArray(currentLanguages, languageName) || hasLedgerGrant
                const removedFrom = choices.filter(({ selected }) =>
                  selected.some((name) => normalizeKey(name) === normLang),
                )
                const offeredBy = isSelected
                  ? []
                  : choices.filter(
                      ({ id, selected, chooseCount }) =>
                        selected.length < chooseCount &&
                        choiceOptions?.get(id)?.some((name) => normalizeKey(name) === normLang),
                    )
                const addressed = removedFrom.length ? removedFrom : offeredBy
                const canSelect = offeredBy.length > 0
                const canDeselect = removedFrom.length > 0
                const rowState: ProficiencyRowState = canDeselect
                  ? 'chosen'
                  : isSelected
                    ? 'granted'
                    : canSelect
                      ? 'available'
                      : 'unavailable'
                const focusLanguage = () => {
                  onFocusChange({
                    type: 'item',
                    category: 'languages',
                    name: languageName,
                    isProficient: isSelected,
                  })
                  onExpandDetails()
                }

                const apply = (id: string) =>
                  onResolveChoiceSelection('languages', languageName, canSelect, id)
                const row = (
                  <button
                    type="button"
                    onClick={() => {
                      if (addressed.length === 1) apply(addressed[0].id)
                    }}
                    onMouseEnter={focusLanguage}
                    onFocus={focusLanguage}
                    title={
                      canDeselect
                        ? `Remove choice: ${formatProfLabel(languageName)}`
                        : isSelected
                          ? `${formatProfLabel(languageName)} is granted and cannot be removed`
                          : canSelect
                            ? `Choose ${formatProfLabel(languageName)}`
                            : undefined
                    }
                    className={cn(
                      'group inline-flex min-h-11 min-w-0 items-center gap-2 bg-surface-raised px-3 py-2.5 text-left text-sm font-medium text-foreground ring-1 ring-border/75 ring-inset transition-colors focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset',
                      canSelect || canDeselect ? 'cursor-pointer' : 'cursor-default',
                      proficiencyRowClass(rowState, hasPendingChoices),
                    )}
                  >
                    <ProficiencyStateIcon state={rowState} actionable={canSelect || canDeselect} />
                    <span className="truncate">{formatProfLabel(languageName)}</span>
                    <span className="ml-auto flex shrink-0 items-center gap-2">
                      <ProficiencyStatus state={rowState} />
                    </span>
                  </button>
                )
                if (addressed.length < 2)
                  return (
                    <div key={languageName} className="contents">
                      {row}
                    </div>
                  )
                return (
                  <DropdownMenu key={languageName}>
                    <DropdownMenuTrigger asChild>{row}</DropdownMenuTrigger>
                    <DropdownMenuContent>
                      {addressed.map(({ id, sourceTag }, index) => (
                        <DropdownMenuItem key={id} onSelect={() => apply(id)}>
                          {canSelect ? 'Choose for' : 'Remove from'} {sourceTag.sourceName}
                          {sourceTag.sourceRef && ` (${sourceTag.sourceRef})`}
                          {addressed.some(
                            (choice, other) =>
                              index !== other &&
                              choice.sourceTag.sourceName === sourceTag.sourceName &&
                              choice.sourceTag.sourceRef === sourceTag.sourceRef,
                          ) && ` · Choice ${index + 1}`}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )
              })}
            </div>
          </div>
        ))
      )}
    </div>
  )
}
