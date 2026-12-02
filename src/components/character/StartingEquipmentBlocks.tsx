import { Backpack } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { GenericEquipmentSelect } from '@/components/character/GenericEquipmentSelect'
import { GameContent } from '@/components/editor/GameContent'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import {
  type BackgroundStartingPackage,
  formatEquipmentOptionEntries,
  getEquipmentBlockSelection,
  isStartingEquipmentItemChoiceComplete,
  isStartingEquipmentPackageAvailable,
  needsStartingEquipmentPackageChoice,
  type ResolvedEquipmentBlock,
} from '@/lib/5etools/startingEquipment'
import { resolveRecursiveEntity } from '@/lib/renderer/recursiveTooltip'
import { cn } from '@/lib/utils'
import type { StartingEquipmentItemChoices, StartingItemReference } from '@/types/character'
import { CreatorChoiceComplete } from './RaceChoiceRow'

interface StartingEquipmentBlocksProps {
  blocks: readonly ResolvedEquipmentBlock[]
  choices: readonly string[]
  itemChoices: Readonly<StartingEquipmentItemChoices>
  label: string
  onBlockChange: (block: number, option: string) => void
  onItemChange: (block: number, option: string, key: string, items: StartingItemReference[]) => void
  needsApplication?: boolean
  onApply?: () => void
  markUnfilled?: boolean
  layout?: 'workbench'
}

export function StartingEquipmentBlocks({
  blocks,
  choices,
  itemChoices,
  label,
  onBlockChange,
  onItemChange,
  needsApplication,
  onApply,
  markUnfilled,
  layout,
}: StartingEquipmentBlocksProps) {
  const isWorkbench = layout === 'workbench'
  const recursiveLookup = useRecursiveLookup()
  const contents = (
    block: number,
    option: string,
    pkg: BackgroundStartingPackage,
    markItems = true,
  ) => {
    const currency = formatEquipmentOptionEntries({ ...pkg, items: [], genericChoices: [] })
    return (
      <div className="space-y-2.5">
        {pkg.fixedIssues?.map((issue) => (
          <p key={issue} className="text-xs text-muted-foreground">
            {issue}
          </p>
        ))}
        {pkg.genericChoices?.map((choice) => (
          <div
            key={choice.key}
            data-race-choice-pending={
              (markUnfilled &&
                markItems &&
                choice.candidates.length > 0 &&
                !isStartingEquipmentItemChoiceComplete(choice, itemChoices[choice.key])) ||
              undefined
            }
          >
            <GenericEquipmentSelect
              choice={choice}
              value={itemChoices[choice.key] ?? []}
              showCompletion={markUnfilled}
              ariaLabel={`${label} choice ${block + 1} specific items`}
              onChange={(items) => onItemChange(block, option, choice.key, items)}
            />
          </div>
        ))}
        {(pkg.items.length > 0 || currency.length > 0) && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground">
            {pkg.items.map((item) => {
              const itemLabel = `${item.quantity > 1 ? `${item.quantity}× ` : ''}${item.name}`
              const hasPreview =
                item.source &&
                !/[|{}<>]/.test(item.name + item.source) &&
                resolveRecursiveEntity(recursiveLookup.items, item.name, item.source)
              return (
                <li
                  key={JSON.stringify([item.name, item.source ?? null])}
                  className="inline-flex max-w-full flex-wrap items-baseline gap-x-1"
                >
                  <div className="min-w-0 font-medium break-words">
                    {hasPreview ? (
                      <GameContent
                        entry={`{@item ${item.name}|${item.source}|${itemLabel}}`.replace(
                          /&/g,
                          '&amp;',
                        )}
                        recursiveLookup={recursiveLookup}
                      />
                    ) : (
                      itemLabel
                    )}
                  </div>
                  {item.source && <span className="text-muted-foreground">({item.source})</span>}
                </li>
              )
            })}
            {currency.map((entry) => (
              <li key={`currency:${entry}`} className="font-medium">
                {entry}
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }
  const decisions = blocks.filter(
    (block) => !block.isFixed || block.options._.genericChoices?.length,
  )
  const included = blocks.filter(
    (block) =>
      block.isFixed &&
      !block.options._.genericChoices?.length &&
      (!isWorkbench || block.options._.fixedIssues?.length),
  )
  const showChoiceHeading = !isWorkbench || decisions.length > 1
  const canApplyCurrentPackage =
    needsApplication &&
    onApply &&
    !decisions.some((block) => getEquipmentBlockSelection(block, choices).needsReselection)
  const changePackage = (index: number, value: string) => {
    try {
      onBlockChange(index, value)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The package could not be applied.')
    }
  }
  return (
    <div className="space-y-2">
      {canApplyCurrentPackage && (
        <Button
          data-race-choice-pending={markUnfilled || undefined}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            try {
              onApply()
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : 'The package could not be applied.',
              )
            }
          }}
        >
          Apply current package
        </Button>
      )}
      {decisions.map((block) => {
        if (block.isFixed)
          return (
            <fieldset
              key={block.index}
              aria-label={`${label} choice ${block.index + 1} configuration`}
              className={cn(
                'min-w-0 space-y-2.5 overflow-hidden',
                !isWorkbench && 'rounded-lg border border-teal-500/25 bg-teal-500/5 px-3 py-2.5',
              )}
            >
              {showChoiceHeading && (
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Backpack
                    className="h-4 w-4 shrink-0 text-teal-600/80 dark:text-teal-400/70"
                    weight="duotone"
                  />
                  <span>Choice {block.index + 1}</span>
                </div>
              )}
              <div>{contents(block.index, '_', block.options._)}</div>
            </fieldset>
          )
        const { optionKey, needsReselection } = getEquipmentBlockSelection(block, choices)
        const packagePending = !!markUnfilled && needsStartingEquipmentPackageChoice(block, choices)
        const selectedPackage = block.options[optionKey]
        const canUsePackage =
          !needsReselection && isStartingEquipmentPackageAvailable(selectedPackage)
        return (
          <fieldset
            key={block.index}
            aria-label={`${label} choice ${block.index + 1} configuration`}
            className={cn(
              'min-w-0 overflow-hidden',
              !isWorkbench && 'rounded-lg border border-teal-500/25 bg-teal-500/5 px-3 py-2.5',
            )}
          >
            <Tabs
              value={needsReselection ? '' : optionKey}
              activationMode="manual"
              className="gap-2.5"
              onValueChange={(value) => changePackage(block.index, value)}
            >
              <div className="space-y-2" data-race-choice-pending={packagePending || undefined}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {showChoiceHeading && (
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                      <Backpack
                        className="h-4 w-4 shrink-0 text-teal-600/80 dark:text-teal-400/70"
                        weight="duotone"
                      />
                      <span>Choice {block.index + 1}</span>
                      {markUnfilled &&
                        !packagePending &&
                        canUsePackage &&
                        !selectedPackage.issues?.length && <CreatorChoiceComplete />}
                    </div>
                  )}
                  <TabsList
                    aria-label={`${label} choice ${block.index + 1}`}
                    className={cn(
                      'ml-auto h-7 max-w-full overflow-x-auto',
                      !isWorkbench &&
                        'border-teal-600/25 bg-teal-950/10 dark:border-teal-400/20 dark:bg-teal-950/35',
                    )}
                  >
                    {block.choiceKeys.map((key) => (
                      <TabsTrigger
                        key={key}
                        value={key}
                        data-creator-choice-control={
                          (packagePending &&
                            isStartingEquipmentPackageAvailable(block.options[key])) ||
                          undefined
                        }
                        className={cn(
                          'text-xs',
                          !isWorkbench &&
                            'text-teal-900/65 hover:text-teal-950 focus-visible:border-teal-500/50 focus-visible:ring-teal-500/35 data-[state=active]:border-teal-600/35 data-[state=active]:bg-teal-500/20 data-[state=active]:text-teal-950 dark:text-teal-100/60 dark:hover:text-teal-50 dark:data-[state=active]:border-teal-400/35 dark:data-[state=active]:text-teal-50',
                        )}
                      >
                        Package {key.toUpperCase()}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </div>
              </div>
              {needsReselection && (
                <p className="text-xs text-muted-foreground">
                  Your saved package is unavailable. Choose an available package.
                </p>
              )}
              {block.choiceKeys.map((key) => (
                <TabsContent key={key} value={key} className="m-0">
                  {contents(block.index, key, block.options[key], !packagePending)}
                </TabsContent>
              ))}
            </Tabs>
          </fieldset>
        )
      })}
      {included.length > 0 && (
        <section aria-label={`${label} included equipment`} className="space-y-1.5 pt-2">
          {!isWorkbench && (
            <h4 className="text-xs font-medium text-muted-foreground">Included equipment</h4>
          )}
          {included.map((block) => (
            <div key={block.index}>{contents(block.index, '_', block.options._)}</div>
          ))}
        </section>
      )}
    </div>
  )
}
