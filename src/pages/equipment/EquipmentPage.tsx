import {
  Backpack,
  Coins,
  Diamond,
  Flask,
  MagnifyingGlass,
  Package,
  Plus,
  Scales,
  Scroll,
  Shield,
  ShieldWarning,
  Sword,
  Target,
  Trash,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { GameContent } from '@/components/editor/GameContent'
import { ItemSelectionModal } from '@/components/modals/ItemSelectionModal'
import { SourcesAccordion } from '@/components/provenance/SourcesAccordion'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  AnchoredHint,
  WorkspaceBody,
  WorkspaceDetailContent,
  WorkspaceDetailScrollArea,
  WorkspacePage,
  WorkspacePaneHeader,
} from '@/components/workspace'
import { useEquipment } from '@/hooks/character/useEquipment'
import { useProvenanceLedger } from '@/hooks/character/useProvenanceLedger'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useItemLookup, useItemPropertyLookup, useItemTextContext } from '@/hooks/data/useGameData'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { useAnchoredHintPosition } from '@/hooks/ui/useAnchoredHintPosition'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { RARITY_COLORS } from '@/lib/5etools/constants'
import { resolveItemReference } from '@/lib/5etools/itemResolvers'
import { getItemRulesEntries } from '@/lib/5etools/itemTypeEntries'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { isEquippable } from '@/lib/calculations/itemEquippable'
import { capitalizeLabel } from '@/lib/displayLabels'
import {
  buildItemDetailFields,
  getDamageSummary,
  getInventoryItemClassification,
  getPropertySummary,
  type ItemCategory,
  itemMatchesFilter,
} from '@/lib/itemDetailFields'
import { equipmentUnresolvedReadinessId, getReadinessFocus } from '@/lib/navigation/readinessFocus'
import { getItemGroupPreviewEntry } from '@/lib/renderer/recursiveTooltip'
import { isHintDismissed, setHintDismissed } from '@/lib/storage/hints'
import { cn } from '@/lib/utils'
import { useCharacterStore } from '@/store/characterStore'
import { NoCharCard } from '../_shared'

const EQUIPMENT_EQUIP_HINT_ID = 'equipment-equip-toggle'
const EQUIP_AC_TOGGLE_SELECTOR = '[data-equip-ac-toggle="true"]'
const EQUIP_HINT_WIDTH = 300
const ITEM_CATEGORIES: ItemCategory[] = [
  'All',
  'Weapons',
  'Armor',
  'Ammunition',
  'Gear',
  'Potions',
  'Scrolls',
]
const INVENTORY_COLUMNS = '@min-[28rem]:grid-cols-[minmax(0,1fr)_6rem_4.5rem_4.5rem_2.25rem]'

function getItemCategoryIcon(category: ItemCategory) {
  if (category === 'All') return Backpack
  if (category === 'Weapons') return Sword
  if (category === 'Armor') return Shield
  if (category === 'Ammunition') return Target
  if (category === 'Potions') return Flask
  if (category === 'Scrolls') return Scroll
  return Package
}

export function EquipmentPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [addItemOpen, setAddItemOpen] = useState(false)
  const inventoryAddItem = useRef<HTMLButtonElement>(null)
  const [inventoryCollapsed, setInventoryCollapsed] = useState(false)
  const [detailCollapsed, setDetailCollapsed] = useState(false)
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [showEquipHint, setShowEquipHint] = useState(
    () => !isHintDismissed(EQUIPMENT_EQUIP_HINT_ID),
  )
  const {
    equipment,
    totalWeight,
    carryCapacity,
    isEncumbered,
    attunedCount,
    attunementLimit,
    currency,
    totalCurrencyCopper,
    addManyFromGameData,
    removeItem,
    updateItem,
    toggleEquip,
    setRestrictionsIgnored,
    toggleAttune,
    updateCurrency,
  } = useEquipment()

  const hintPosition = useAnchoredHintPosition({
    enabled: showEquipHint && equipment.length > 0,
    selector: EQUIP_AC_TOGGLE_SELECTOR,
  })

  const handleDismissEquipHint = () => {
    setShowEquipHint(false)
    setHintDismissed(EQUIPMENT_EQUIP_HINT_ID, true)
  }

  const [itemSearch, setItemSearch] = useState('')
  const [itemTypeFilter, setItemTypeFilter] = useState<ItemCategory>('All')
  const character = useCharacterStore((s) => s.activeCharacter)
  const itemLookup = useItemLookup()
  const { items, itemsBase } = useFilteredGameData()
  const itemPropertyByAbbr = useItemPropertyLookup()
  const recursiveLookup = useRecursiveLookup()

  const ignoreEquipRestrictions = character?.variantRules?.ignoreEquipRestrictions ?? false
  const toggleIgnoreRestrictions = () => setRestrictionsIgnored(!ignoreEquipRestrictions)
  const { getSourcesRowsBySection } = useProvenanceLedger()
  const equipmentItems = useMemo(
    () =>
      Array.from(
        new Map(
          [...items, ...itemsBase].map((item) => [
            getEntityLookupKey(item.name, item.source),
            item,
          ]),
        ).values(),
      ),
    [items, itemsBase],
  )

  const encumbrancePct = carryCapacity > 0 ? Math.min(100, (totalWeight / carryCapacity) * 100) : 0
  const encumbranceTone =
    encumbrancePct >= 90
      ? 'bg-destructive'
      : encumbrancePct >= 60
        ? 'bg-warning'
        : encumbrancePct >= 30
          ? 'bg-green-500'
          : 'bg-blue-500'

  const filteredEquipment = useMemo(() => {
    const q = itemSearch.trim().toLowerCase()
    return equipment.filter((item) => {
      if (q && !item.name.toLowerCase().includes(q)) return false
      if (!itemMatchesFilter(item, itemTypeFilter)) return false
      return true
    })
  }, [equipment, itemSearch, itemTypeFilter])
  const readinessFocus = getReadinessFocus(searchParams)
  const focusedItemId = equipment.find(
    (item) => readinessFocus === equipmentUnresolvedReadinessId(item.id),
  )?.id
  const { ref: focusedItemRef, highlighted: focusedItemHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(
      focusedItemId !== undefined && equipment.some((item) => item.id === focusedItemId),
    )

  useEffect(() => {
    if (!focusedItemId || !equipment.some((item) => item.id === focusedItemId)) return
    setItemSearch('')
    setItemTypeFilter('All')
    setInventoryCollapsed(false)
    setSelectedItemId(focusedItemId)
    setCompactPane('left')
  }, [equipment, focusedItemId])
  const selectedItem =
    equipment.find((item) => item.id === selectedItemId) ?? filteredEquipment[0] ?? null
  const selectedItemData = useMemo(
    () => (selectedItem ? resolveItemReference(selectedItem, itemLookup) : undefined),
    [selectedItem, itemLookup],
  )
  const itemTextContext = useItemTextContext()
  const selectedItemEntries = getItemRulesEntries(selectedItemData, itemTextContext)
  const savedItemDescription = selectedItemEntries.length ? undefined : selectedItem?.description
  const groupEntry = getItemGroupPreviewEntry(selectedItemData, recursiveLookup)
  if (groupEntry) selectedItemEntries.push(groupEntry)
  const selectedItemDetailFields = selectedItem
    ? buildItemDetailFields(selectedItem, selectedItemData, itemPropertyByAbbr)
    : []
  const selectedItemClassification = selectedItem
    ? getInventoryItemClassification(selectedItem)
    : null
  const selectedItemCategory = selectedItemClassification?.category ?? null
  const SelectedItemIcon = selectedItemCategory
    ? getItemCategoryIcon(selectedItemCategory)
    : Package

  const handleRemoveItem = (itemId: string) => {
    removeItem(itemId)
    if (selectedItemId === itemId) {
      setSelectedItemId(null)
      setCompactPane('left')
    }
  }

  if (!character) {
    return <NoCharCard icon={<Backpack weight="duotone" />} noun="manage equipment" />
  }

  return (
    <WorkspacePage className="p-3">
      <AnchoredHint
        position={showEquipHint ? hintPosition : null}
        width={EQUIP_HINT_WIDTH}
        onDismiss={handleDismissEquipHint}
        dismissOnReferenceAction
      >
        Toggle <strong>Equipped</strong> on armor, weapons, and worn magic items to apply their
        effect.
      </AnchoredHint>

      <WorkspaceBody className="flex overflow-hidden">
        <SplitPane
          className="h-full overflow-visible"
          leftCollapsed={inventoryCollapsed}
          rightCollapsed={detailCollapsed}
          onLeftCollapsedChange={setInventoryCollapsed}
          onRightCollapsedChange={setDetailCollapsed}
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Inventory"
          compactRightLabel="Item details"
          rightFixedWidth="var(--workspace-master-width)"
          leftClassName="@container"
          left={
            <>
              <WorkspacePaneHeader
                title="Inventory"
                className={cn(
                  'h-auto min-h-[var(--workspace-pane-header-height)] flex-wrap gap-x-2 gap-y-1 px-3 py-1',
                  detailCollapsed && 'pr-20',
                )}
              >
                <Badge variant="outline" className="h-5 px-2 text-xs">
                  {equipment.length}
                </Badge>
                <div className="ml-auto flex items-center gap-2">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Toggle equipment restrictions"
                        aria-pressed={ignoreEquipRestrictions}
                        onClick={toggleIgnoreRestrictions}
                        className={cn(
                          'flex size-8 cursor-pointer items-center justify-center rounded-md border transition-colors',
                          ignoreEquipRestrictions
                            ? 'border-warning/50 bg-warning/10 text-warning hover:bg-warning/15'
                            : 'border-border text-muted-foreground hover:bg-secondary hover:text-foreground',
                        )}
                      >
                        <ShieldWarning
                          className="size-4"
                          weight={ignoreEquipRestrictions ? 'fill' : 'regular'}
                          aria-hidden="true"
                        />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {ignoreEquipRestrictions
                        ? 'Restrictions ignored — click to enforce armor slots and proficiency'
                        : 'Enforce armor slots and proficiency — click to ignore'}
                    </TooltipContent>
                  </Tooltip>
                  <Button
                    ref={inventoryAddItem}
                    onClick={() => setAddItemOpen(true)}
                    size="sm"
                    className="h-8 gap-1.5"
                  >
                    <Plus className="size-4" />
                    Add item
                  </Button>
                </div>
              </WorkspacePaneHeader>

              <div
                data-slot="inventory-scroll-area"
                className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
              >
                <section
                  aria-label="Inventory summary"
                  className="shrink-0 border-b border-border bg-surface-raised/45"
                >
                  <div
                    data-slot="equipment-summary-grid"
                    className="grid grid-cols-2 @min-[40rem]:grid-cols-[1fr_0.75fr_1.9fr]"
                  >
                    <div className="min-w-0 border-r border-border px-3 py-2">
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Scales className="size-5 text-primary" weight="fill" />
                        <span className="text-[11px] font-semibold uppercase tracking-wide">
                          Weight
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2">
                        <span
                          className={cn(
                            'font-mono text-sm font-semibold',
                            isEncumbered && 'text-destructive',
                          )}
                        >
                          {totalWeight.toFixed(1)} / {carryCapacity} lb
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {isEncumbered ? 'Encumbered' : `${encumbrancePct.toFixed(0)}%`}
                        </span>
                      </div>
                      <div className="mt-2 hidden h-1.5 overflow-hidden rounded-full bg-muted @min-[51rem]:block">
                        <div
                          className={cn('h-full rounded-full transition-all', encumbranceTone)}
                          style={{ width: `${encumbrancePct}%` }}
                        />
                      </div>
                    </div>

                    <div className="min-w-0 px-3 py-2 @min-[40rem]:border-r @min-[40rem]:border-border">
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Diamond
                          className="size-5 text-violet-600 dark:text-violet-400"
                          weight="fill"
                        />
                        <span className="text-[11px] font-semibold uppercase tracking-wide">
                          Attunement
                        </span>
                      </div>
                      <p
                        className={cn(
                          'mt-1 font-mono text-sm font-semibold',
                          attunedCount >= attunementLimit && 'text-destructive',
                        )}
                      >
                        {attunedCount} / {attunementLimit}
                      </p>
                      <div className="mt-2 hidden gap-1.5 @min-[51rem]:flex">
                        {Array.from({ length: attunementLimit }, (_, index) => index + 1).map(
                          (slot) => (
                            <span
                              key={slot}
                              className={cn(
                                'h-1.5 flex-1 rounded-full',
                                slot <= attunedCount
                                  ? attunedCount >= attunementLimit
                                    ? 'bg-destructive'
                                    : 'bg-violet-500'
                                  : 'bg-muted',
                              )}
                            />
                          ),
                        )}
                      </div>
                    </div>

                    <div className="col-span-2 min-w-0 border-t border-border px-3 py-2 @min-[40rem]:col-span-1 @min-[40rem]:border-t-0">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <Coins
                            className="size-5 text-amber-600 dark:text-amber-400"
                            weight="fill"
                          />
                          <span className="text-[11px] font-semibold uppercase tracking-wide">
                            Currency
                          </span>
                        </div>
                        <span className="font-mono text-xs text-muted-foreground">
                          {(totalCurrencyCopper / 100).toFixed(2)} gp
                        </span>
                      </div>
                      <div className="mt-1 grid grid-cols-3 gap-1.5 @min-[23rem]:grid-cols-5">
                        {(
                          [
                            ['cp', 'CP'],
                            ['sp', 'SP'],
                            ['ep', 'EP'],
                            ['gp', 'GP'],
                            ['pp', 'PP'],
                          ] as const
                        ).map(([key, label]) => (
                          <div key={key} className="min-w-0">
                            <Input
                              type="number"
                              min={0}
                              aria-label={label}
                              value={currency[key]}
                              onChange={(event) => {
                                const raw = Number.parseInt(event.target.value, 10)
                                updateCurrency(key, Number.isNaN(raw) ? 0 : raw)
                              }}
                              className="h-7 min-w-0 px-1 text-center font-mono text-xs"
                            />
                            <span className="mt-0.5 block text-center text-[10px] font-semibold text-muted-foreground">
                              {label}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>

                <div className="shrink-0 border-b border-border">
                  <div className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2">
                    <div className="relative min-w-32 flex-1">
                      <MagnifyingGlass className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        placeholder="Search inventory…"
                        aria-label="Search inventory"
                        value={itemSearch}
                        onChange={(event) => setItemSearch(event.target.value)}
                        className="h-8 pl-8 text-sm"
                      />
                    </div>
                    <Select
                      value={itemTypeFilter}
                      onValueChange={(value: ItemCategory) => setItemTypeFilter(value)}
                    >
                      <SelectTrigger
                        aria-label="Inventory category"
                        size="sm"
                        className="bg-surface-raised hover:bg-surface-hover dark:bg-surface-raised dark:hover:bg-surface-hover"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ITEM_CATEGORIES.map((category) => {
                          const CategoryIcon = getItemCategoryIcon(category)
                          return (
                            <SelectItem
                              key={category}
                              value={category}
                              className="focus:bg-surface-hover focus:text-foreground data-[state=checked]:bg-surface-selected data-[state=checked]:focus:bg-surface-selected-hover"
                            >
                              <CategoryIcon weight="duotone" aria-hidden />
                              {category === 'All' ? 'All categories' : category}
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {filteredEquipment.length === 0 ? (
                  <div className="flex min-h-40 flex-col items-center justify-center p-3 text-center">
                    <Backpack className="mb-3 size-9 text-muted-foreground/35" />
                    <h3 className="text-sm font-semibold">
                      {equipment.length === 0 ? 'No equipment yet' : 'No matching equipment'}
                    </h3>
                    <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                      {equipment.length === 0
                        ? 'Add an item to begin building this character’s inventory.'
                        : 'Adjust the search or category filter to see more items.'}
                    </p>
                    {equipment.length === 0 && (
                      <Button
                        size="sm"
                        className="mt-4 gap-1.5"
                        onClick={() => setAddItemOpen(true)}
                      >
                        <Plus className="size-4" />
                        Add item
                      </Button>
                    )}
                  </div>
                ) : (
                  <>
                    <div
                      className={cn(
                        'hidden items-center border-b border-border bg-surface-raised px-3 py-2 text-[length:var(--font-size-caption)] font-semibold uppercase leading-[var(--line-height-caption)] tracking-[0.08em] text-muted-foreground @min-[28rem]:grid',
                        INVENTORY_COLUMNS,
                      )}
                    >
                      <span>Item</span>
                      <span className="text-center">Quantity</span>
                      <span className="text-center">Equipped</span>
                      <span className="text-center">Attuned</span>
                      <span className="sr-only">Actions</span>
                    </div>
                    <div className="divide-y divide-border">
                      {filteredEquipment.map((item) => {
                        const { category, label: categoryLabel } =
                          getInventoryItemClassification(item)
                        const ItemIcon = getItemCategoryIcon(category)
                        const dmg = getDamageSummary(item)
                        const props = getPropertySummary(item, itemPropertyByAbbr)
                        const rarityLabel =
                          item.rarity && item.rarity !== 'none' ? capitalizeLabel(item.rarity) : ''
                        const itemSummary = [categoryLabel, item.source, dmg, props]
                          .filter(Boolean)
                          .join(' · ')
                        const selected = selectedItem?.id === item.id

                        return (
                          <div
                            key={item.id}
                            ref={item.id === focusedItemId ? focusedItemRef : undefined}
                            className={cn(
                              'grid min-h-14 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-center px-3 text-sm transition-colors @max-[28rem]:gap-y-2 @max-[28rem]:pb-2',
                              INVENTORY_COLUMNS,
                              selected
                                ? 'bg-surface-selected'
                                : 'bg-workspace-pane hover:bg-surface-hover',
                              item.id === focusedItemId &&
                                focusedItemHighlighted &&
                                'animate-route-focus',
                            )}
                          >
                            <button
                              type="button"
                              aria-label={[item.name, rarityLabel, itemSummary]
                                .filter(Boolean)
                                .join(' ')}
                              aria-pressed={selected}
                              onClick={() => {
                                setSelectedItemId(item.id)
                                setDetailCollapsed(false)
                                setCompactPane('right')
                              }}
                              className="flex min-w-0 cursor-default items-center gap-2 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary @max-[28rem]:col-span-full"
                            >
                              <ItemIcon
                                className={cn(
                                  'size-5 shrink-0',
                                  item.equipped ? 'text-primary' : 'text-muted-foreground',
                                )}
                                weight={item.equipped ? 'fill' : 'regular'}
                              />
                              <div className="min-w-0">
                                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="min-w-0 break-words font-medium">
                                    {item.name}
                                  </span>
                                  {item.rarity && rarityLabel && (
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        'h-5 shrink-0 px-1.5 text-[10px]',
                                        RARITY_COLORS[item.rarity.toLowerCase()] ??
                                          RARITY_COLORS.unknown,
                                      )}
                                    >
                                      {rarityLabel}
                                    </Badge>
                                  )}
                                </div>
                                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                  {itemSummary}
                                </p>
                              </div>
                            </button>

                            <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">
                              <button
                                type="button"
                                aria-label={`Decrease ${item.name} quantity`}
                                onClick={() =>
                                  updateItem(item.id, {
                                    quantity: Math.max(1, item.quantity - 1),
                                  })
                                }
                                className="flex size-7 cursor-pointer items-center justify-center rounded border border-border text-sm hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
                                disabled={item.quantity <= 1}
                              >
                                −
                              </button>
                              <span className="min-w-6 text-center font-mono text-xs">
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                aria-label={`Increase ${item.name} quantity`}
                                onClick={() => updateItem(item.id, { quantity: item.quantity + 1 })}
                                className="flex size-7 cursor-pointer items-center justify-center rounded border border-border text-sm hover:bg-secondary"
                              >
                                +
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center justify-center gap-1.5">
                              {isEquippable(item) || item.equipped ? (
                                <>
                                  <span aria-hidden="true" className="text-xs @min-[28rem]:hidden">
                                    Equipped
                                  </span>
                                  <Switch
                                    aria-label={`Equip ${item.name}`}
                                    checked={item.equipped}
                                    onCheckedChange={() => toggleEquip(item.id)}
                                    data-equip-ac-toggle="true"
                                  />
                                </>
                              ) : (
                                <span className="text-xs text-muted-foreground/60 @max-[28rem]:invisible">
                                  —
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-center gap-1.5">
                              {item.reqAttune ? (
                                <>
                                  <span aria-hidden="true" className="text-xs @min-[28rem]:hidden">
                                    Attuned
                                  </span>
                                  <Switch
                                    aria-label={`Attune ${item.name}`}
                                    checked={item.attuned ?? false}
                                    onCheckedChange={() => toggleAttune(item.id)}
                                    disabled={!item.attuned && attunedCount >= attunementLimit}
                                  />
                                </>
                              ) : (
                                <span className="text-xs text-muted-foreground/60 @max-[28rem]:invisible">
                                  —
                                </span>
                              )}
                            </div>

                            <div className="flex items-center justify-end">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="size-9 cursor-pointer p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                aria-label={`Remove ${item.name}`}
                                onClick={() => handleRemoveItem(item.id)}
                              >
                                <Trash className="size-4" />
                              </Button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}

                <div className="flow-root border-t border-border px-3 pb-2">
                  <SourcesAccordion
                    sectionId="equipment"
                    title="Sources"
                    rows={getSourcesRowsBySection('equipment')}
                    emptyText="Add equipment to see source attribution."
                  />
                </div>
              </div>
            </>
          }
          right={
            <>
              <WorkspacePaneHeader title="Item details" className="pr-20" />
              <WorkspaceDetailScrollArea artwork="equipment">
                <WorkspaceDetailContent className="space-y-5">
                  {selectedItem ? (
                    <>
                      <div>
                        <div className="flex items-start gap-3">
                          <SelectedItemIcon
                            data-slot="item-detail-category-icon"
                            data-item-category={selectedItemCategory}
                            className="mt-0.5 size-7 shrink-0 text-primary"
                            weight="fill"
                          />
                          <div className="min-w-0">
                            <h2 className="text-xl font-semibold">{selectedItem.name}</h2>
                            <p className="mt-1 text-sm text-muted-foreground">
                              {[selectedItemClassification?.label, selectedItem.source]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {selectedItem.rarity && selectedItem.rarity !== 'none' && (
                            <Badge
                              variant="outline"
                              className={cn(
                                RARITY_COLORS[selectedItem.rarity.toLowerCase()] ??
                                  RARITY_COLORS.unknown,
                              )}
                            >
                              {capitalizeLabel(selectedItem.rarity)}
                            </Badge>
                          )}
                          {selectedItem.equipped && <Badge variant="secondary">Equipped</Badge>}
                          {selectedItem.attuned && <Badge variant="secondary">Attuned</Badge>}
                          {selectedItem.reqAttune && !selectedItem.attuned && (
                            <Badge variant="outline">Requires attunement</Badge>
                          )}
                        </div>
                      </div>

                      <section
                        aria-label="Item statistics"
                        data-slot="item-detail-fields"
                        className="grid grid-cols-2 overflow-hidden rounded-md border border-border bg-surface-raised"
                      >
                        {selectedItemDetailFields.map(({ label, value }, index) => (
                          <div
                            key={label}
                            className={cn(
                              'min-w-0 border border-border/60 px-3 py-2.5',
                              selectedItemDetailFields.length % 2 === 1 &&
                                index === selectedItemDetailFields.length - 1 &&
                                'col-span-2',
                            )}
                          >
                            <h3 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              {label}
                            </h3>
                            <p className="mt-1 break-words text-sm font-medium">{value}</p>
                          </div>
                        ))}
                      </section>

                      {selectedItemEntries.length > 0 || savedItemDescription ? (
                        <section className="border-t border-border pt-4">
                          <h3 className="text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                            Description
                          </h3>
                          {savedItemDescription && (
                            <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">
                              {savedItemDescription}
                            </p>
                          )}
                          {selectedItemEntries.length > 0 && (
                            <div className="prose prose-sm mt-3 max-w-none text-foreground dark:prose-invert">
                              <GameContent
                                entry={selectedItemEntries}
                                recursiveLookup={recursiveLookup}
                              />
                            </div>
                          )}
                        </section>
                      ) : (
                        <p className="border-t border-border pt-4 text-sm italic text-muted-foreground">
                          No description is available for this item.
                        </p>
                      )}
                    </>
                  ) : (
                    <div className="flex min-h-40 items-center justify-center text-center text-sm text-muted-foreground">
                      Select an inventory item to inspect its details.
                    </div>
                  )}
                </WorkspaceDetailContent>
              </WorkspaceDetailScrollArea>
            </>
          }
        />
      </WorkspaceBody>

      <ItemSelectionModal
        textContext={itemTextContext}
        open={addItemOpen}
        onOpenChange={setAddItemOpen}
        fallbackFocusRef={inventoryAddItem}
        items={equipmentItems}
        onManageSources={() => {
          setAddItemOpen(false)
          navigate('/sources')
        }}
        onConfirm={addManyFromGameData}
      />
    </WorkspacePage>
  )
}
