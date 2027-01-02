import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { associatePrimaryItemTypes } from '@/lib/5etools/primaryItemTypes'
import { isSourcePage } from '@/lib/5etools/sourceCitation'
import { getItemPreviewEntries, getItemPreviewSubtitle } from '@/lib/renderer/recursiveTooltip'
import { cn } from '@/lib/utils'
import type { GameData, Item5e } from '@/types/5etools'
import { str } from './EditorFields'

export function DraftItemPreview({
  row,
  catalog,
}: {
  row: Record<string, unknown>
  catalog: GameData | null
}) {
  const lookup = useRawRecursiveLookup()
  const draft: Item5e = {
    name: str(row.name) || 'Untitled item',
    source: str(row.source),
    type: str(row.type),
    wondrous: row.wondrous === true,
    rarity: str(row.rarity),
    reqAttune: typeof row.reqAttune === 'string' ? row.reqAttune : row.reqAttune === true,
    page: isSourcePage(row.page) ? row.page : undefined,
    weight: typeof row.weight === 'number' ? row.weight : undefined,
    value: typeof row.value === 'number' ? row.value : undefined,
    weaponCategory: str(row.weaponCategory) || undefined,
    dmg1: str(row.dmg1) || undefined,
    dmg2: str(row.dmg2) || undefined,
    dmgType: str(row.dmgType) || undefined,
    range: str(row.range) || undefined,
    ac: typeof row.ac === 'number' ? row.ac : undefined,
    property: Array.isArray(row.property)
      ? row.property.filter((value): value is string => typeof value === 'string')
      : undefined,
    entries: Array.isArray(row.entries) ? row.entries : undefined,
  }
  const item =
    catalog && draft.type
      ? associatePrimaryItemTypes([draft], catalog.itemTypes, catalog.itemEntries ?? [])[0]
      : draft
  const entries = getItemPreviewEntries(item, lookup)
  return (
    <article className={cn(rulesPreviewCardClass, 'border-border')}>
      <GenericRulesPreviewContent
        title={item.name}
        subtitle={getItemPreviewSubtitle(item)}
        scrollable={false}
      >
        {entries.length ? (
          <GameContent
            entry={entries}
            className={rulesPreviewProseClass}
            recursiveLookup={lookup}
          />
        ) : (
          <p className="text-xs italic text-muted-foreground">No description available.</p>
        )}
      </GenericRulesPreviewContent>
    </article>
  )
}
