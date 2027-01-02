import { resolveArmorType } from '@/lib/calculations/armorClass'
import { isSelectableEquipmentItem } from '@/lib/calculations/itemClassification'
import {
  currencyCopper,
  emptyStartingCurrency as emptyCurrency,
  type StartingEquipmentResolvedLot,
  sameStartingReference,
  startingEquipmentLotKey,
  startingCurrencyFromCopper as toCurrencyFromCopper,
} from '@/lib/character/startingEquipmentGrants'
import type { Class5e, Item5e } from '@/types/5etools'
import type {
  Equipment,
  StartingEquipmentItemChoices,
  StartingEquipmentReference,
  StartingItemReference,
} from '@/types/character'
import {
  getRevisedDruidPackageIssues,
  getStartingEquipmentCandidates,
  resolveFixedStartingEquipmentMember,
  type StartingEquipmentPolicy,
  startingItemKey,
  startingItemUid,
} from './startingEquipmentPolicy'

type EquipmentLike = Omit<Equipment, 'id' | 'equipped' | 'attuned'>

export type EquipmentEntry =
  | string
  | {
      item?: string
      displayName?: string
      quantity?: number
      special?: string
      equipmentType?: string
      value?: number
      containsValue?: number
    }

type EquipmentChoiceBlock = {
  [key: string]: EquipmentEntry[] | undefined
}

interface CurrencyTotals {
  cp: number
  sp: number
  ep: number
  gp: number
  pp: number
}

export interface BackgroundStartingPackage {
  items: EquipmentLike[]
  currency: CurrencyTotals
  genericChoices?: GenericEquipmentChoice[]
  lots?: StartingEquipmentResolvedLot[]
  issues?: string[]
  fixedIssues?: string[]
  unavailablePackage?: true
}

const DEFAULT_ITEM_SOURCE = 'phb'

interface GenericEquipmentCandidate {
  name: string
  source?: string
}

export interface GenericEquipmentChoice {
  key: string
  token: string
  quantity: number
  candidates: GenericEquipmentCandidate[]
  diagnostic?: string
}

// Presentation labels do not participate in eligibility or source matching.
const equipmentChoiceLabels: Readonly<Record<string, string | null>> = {
  __proto__: null,
  weaponsimple: 'Simple weapons',
  weaponsimplemelee: 'Simple melee weapons',
  weaponmartial: 'Martial weapons',
  weaponmartialmelee: 'Martial melee weapons',
  instrumentmusical: 'Musical instruments',
  toolartisan: 'Artisan’s tools',
  setgaming: 'Gaming sets',
  focusspellcastingarcane: 'Arcane focus',
  focusspellcastingholy: 'Holy symbol',
  focusspellcastingdruidic: 'Druidic focus',
}

export function formatEquipmentChoiceLabel(token: string): string {
  const label =
    equipmentChoiceLabels[token.toLowerCase()] ?? token.replace(/([a-z])([A-Z])/g, '$1 $2')
  return label.charAt(0).toUpperCase() + label.slice(1)
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase()
}

function normalizeSource(value: string | undefined): string {
  return (value ?? DEFAULT_ITEM_SOURCE).trim().toLowerCase()
}

function parseUid(uid: string): { name: string; source?: string } {
  const [namePart, sourcePart] = uid.split('|')
  return {
    name: (namePart ?? '').trim(),
    source: sourcePart?.trim(),
  }
}

function buildItemKey(name: string, source?: string): string {
  return `${normalizeName(name)}|${normalizeSource(source)}`
}

function buildGenericEquipmentChoiceKey(
  blockIndex: number,
  optionKey: string,
  entryIndex: number,
): string {
  return `${blockIndex}:${optionKey.toLowerCase()}:${entryIndex}`
}

function normalizeChoiceBlock(block: unknown): EquipmentChoiceBlock | null {
  if (typeof block !== 'object' || block === null || Array.isArray(block)) {
    return null
  }

  return block as EquipmentChoiceBlock
}

export function getClassDefaultEquipmentBlocks(startingEquipment: unknown): unknown[] {
  if (!startingEquipment || typeof startingEquipment !== 'object') return []
  const { defaultData } = startingEquipment as { defaultData?: unknown }
  return Array.isArray(defaultData) ? defaultData : []
}

export function getBackgroundEquipmentBlocks(startingEquipment: unknown): unknown[] {
  if (Array.isArray(startingEquipment)) return startingEquipment
  if (!startingEquipment || typeof startingEquipment !== 'object') return []

  const withDefaultData = startingEquipment as { defaultData?: unknown[] }
  if (Array.isArray(withDefaultData.defaultData)) {
    return withDefaultData.defaultData
  }

  return [startingEquipment]
}

export function hasClassStartingEquipmentChoice(startingEquipment: unknown): boolean {
  return getClassDefaultEquipmentBlocks(startingEquipment).some((block) => {
    const normalized = normalizeChoiceBlock(block)
    if (!normalized) return false
    const aLen = (normalized.A ?? normalized.a ?? []).length
    const bLen = (normalized.B ?? normalized.b ?? []).length
    return aLen > 0 && bLen > 0
  })
}

export function getClassStartingEquipmentChoiceOptions(
  startingEquipment: unknown,
): Array<'A' | 'B'> {
  return hasClassStartingEquipmentChoice(startingEquipment) ? ['A', 'B'] : ['A']
}

function resolveFromItemRef(
  itemRef: string,
  itemLookup: Map<string, Item5e>,
  options?: { quantity?: number; displayName?: string; itemOverride?: Item5e | null },
): EquipmentLike {
  const parsed = parseUid(itemRef)
  const source = normalizeSource(parsed.source)
  const item =
    options?.itemOverride === undefined
      ? itemLookup.get(buildItemKey(parsed.name, source))
      : (options.itemOverride ?? undefined)

  if (!item || !isSelectableEquipmentItem(item)) {
    console.warn(
      `[startingEquipment] Item lookup failed for "${parsed.name}" (${source}); using generic placeholder.`,
    )
    return {
      name: options?.displayName || parsed.name,
      source,
      type: 'G',
      quantity: options?.quantity ?? 1,
      _unresolved: true,
    }
  }

  const armorType = resolveArmorType(item.type ?? '')
  return {
    name: item.name,
    description:
      options?.displayName && options.displayName !== item.name ? options.displayName : undefined,
    source: item.source,
    type: item.type ?? 'G',
    quantity: options?.quantity ?? 1,
    weight: item.weight,
    value: item.value,
    rarity: item.rarity,
    reqAttune: Boolean(item.reqAttune),
    ac: item.ac,
    armorType: armorType === 'none' ? undefined : armorType,
    weaponCategory: item.weaponCategory,
    dmg1: item.dmg1,
    dmg2: item.dmg2,
    dmgType: item.dmgType,
    properties: item.property,
    range: item.range,
  }
}

function resolveFromEntry(
  entry: EquipmentEntry,
  itemLookup: Map<string, Item5e>,
  policy?: StartingEquipmentPolicy,
): EquipmentLike | null {
  if (typeof entry === 'string') {
    const ref = startingItemUid(entry)
    return resolveFromItemRef(entry, itemLookup, {
      itemOverride: policy ? (ref && policy.raw.get(startingItemKey(ref))) || null : undefined,
    })
  }

  if (!entry || typeof entry !== 'object') return null

  if (entry.item) {
    const ref = startingItemUid(entry.item)
    return resolveFromItemRef(entry.item, itemLookup, {
      quantity: entry.quantity,
      displayName: entry.displayName,
      itemOverride: policy ? (ref && policy.raw.get(startingItemKey(ref))) || null : undefined,
    })
  }

  if (entry.special) {
    return {
      name: entry.special,
      type: 'G',
      quantity: entry.quantity ?? 1,
    }
  }

  return null
}

function addCurrency(target: CurrencyTotals, amount: CurrencyTotals): void {
  target.cp += amount.cp
  target.sp += amount.sp
  target.ep += amount.ep
  target.gp += amount.gp
  target.pp += amount.pp
  currencyCopper(target)
}

function mergeEquipment(items: EquipmentLike[]): EquipmentLike[] {
  const merged = new Map<string, EquipmentLike>()

  for (const item of items) {
    const key = buildItemKey(item.name, item.source)
    const existing = merged.get(key)

    if (!existing) {
      merged.set(key, { ...item })
      continue
    }

    merged.set(key, {
      ...existing,
      quantity: existing.quantity + item.quantity,
    })
  }

  return Array.from(merged.values())
}

function countUnresolved(items: EquipmentLike[]): number {
  return items.filter((item) => item._unresolved).length
}

function warnIfUnresolved(context: string, items: EquipmentLike[]): void {
  const unresolvedCount = countUnresolved(items)
  if (unresolvedCount === 0) return

  console.warn(
    `[startingEquipment] ${unresolvedCount}/${items.length} items unresolved while resolving ${context}.`,
  )
}

function collectChosenEntries(
  block: EquipmentChoiceBlock,
  preferredOption: 'a' | 'b',
): EquipmentEntry[] {
  const chosen =
    preferredOption === 'b'
      ? (block.B ?? block.b ?? block.A ?? block.a)
      : (block.A ?? block.a ?? block.B ?? block.b)

  return [...(block._ ?? []), ...(chosen ?? [])]
}

function resolveEntries(
  entries: EquipmentEntry[],
  itemLookup: Map<string, Item5e>,
  context?: {
    blockIndex: number
    optionKey: string
    genericSelections?: Readonly<StartingEquipmentItemChoices>
    policy?: StartingEquipmentPolicy
  },
): BackgroundStartingPackage {
  const resolved: EquipmentLike[] = []
  const currency = emptyCurrency()
  const genericChoices: GenericEquipmentChoice[] = []
  const lots: StartingEquipmentResolvedLot[] = []
  const issues: string[] = []
  const fixedIssues: string[] = []
  const fixed =
    context?.policy &&
    resolveFixedStartingEquipmentMember(
      context.policy,
      context.blockIndex,
      context.optionKey,
      entries,
    )
  const appendFixed = () => {
    if (!fixed || !context) return
    const reference = { kind: 'item' as const, ...fixed.reference }
    const item =
      fixed.item &&
      resolveFromItemRef(`${fixed.item.name}|${fixed.item.source}`, itemLookup, {
        itemOverride: fixed.item,
      })
    const key = startingEquipmentLotKey(
      context.blockIndex,
      context.optionKey.toLowerCase(),
      fixed.entry,
      reference,
    )
    lots.push({ key, reference, item, fixed: true })
    if (item) resolved.push(item)
    if (fixed.diagnostic) {
      issues.push(fixed.diagnostic)
      fixedIssues.push(fixed.diagnostic)
    }
  }

  entries.forEach((entry, entryIndex) => {
    if (fixed?.entry === entryIndex) {
      appendFixed()
      return
    }
    if (typeof entry === 'object' && entry !== null) {
      if (typeof entry.value === 'number') {
        addCurrency(currency, toCurrencyFromCopper(entry.value))
      }
      if (typeof entry.containsValue === 'number') {
        addCurrency(currency, toCurrencyFromCopper(entry.containsValue))
      }
    }

    const genericChoiceKey = context
      ? buildGenericEquipmentChoiceKey(context.blockIndex, context.optionKey, entryIndex)
      : undefined
    const itemRef = typeof entry === 'string' ? entry : entry?.item
    const target = itemRef ? startingItemUid(itemRef) : undefined
    const address = context && {
      option: context.optionKey,
      entry: entryIndex,
      displayName: typeof entry === 'object' ? entry?.displayName : undefined,
    }
    const rawItem =
      target &&
      (context?.policy
        ? context.policy.raw.get(startingItemKey(target))
        : itemLookup.get(buildItemKey(target.name, target.source)))
    const isGroup =
      (!!rawItem && Array.isArray(rawItem.items)) ||
      (!rawItem &&
        !!target &&
        !!genericChoiceKey &&
        !!context?.genericSelections?.[genericChoiceKey]?.length)
    const token = typeof entry === 'object' ? entry?.equipmentType : undefined
    const quantity = typeof entry === 'object' ? (entry?.quantity ?? 1) : 1
    if ((token || isGroup) && genericChoiceKey && context) {
      const pool = context?.policy
        ? getStartingEquipmentCandidates(
            context.policy,
            context.blockIndex,
            token,
            isGroup ? target : undefined,
            address,
          )
        : { candidates: [], diagnostic: 'Starting item rules are unavailable.' }
      const selected = context?.genericSelections?.[genericChoiceKey] ?? []
      const choiceToken = token ?? rawItem?.name ?? target?.name ?? 'Item group'
      const choiceLabel = formatEquipmentChoiceLabel(choiceToken)
      const packageLabel =
        context.optionKey === '_' ? '' : `, package ${context.optionKey.toUpperCase()}`
      const choiceDescription = `“${choiceLabel}” (choice ${context.blockIndex + 1}${packageLabel}, item ${entryIndex + 1})`
      if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        issues.push(`The starting quantity for ${choiceDescription} is invalid.`)
        return
      }
      genericChoices.push({
        key: genericChoiceKey,
        token: choiceToken,
        quantity,
        candidates: pool.candidates.map((item) => ({ name: item.name, source: item.source })),
        diagnostic: pool.diagnostic,
      })
      if (pool.diagnostic) issues.push(pool.diagnostic)
      if (selected.length !== quantity)
        issues.push(
          `Choose exactly ${quantity} item${quantity === 1 ? '' : 's'} for ${choiceDescription}.`,
        )
      const counted = new Map<
        string,
        { reference: StartingEquipmentReference; quantity: number; item?: Item5e }
      >()
      for (const ref of selected.slice(0, quantity)) {
        const candidate = pool.candidates.find(
          (item) => startingItemKey(item) === startingItemKey(ref),
        )
        if (!candidate)
          issues.push(`A selected item for ${choiceDescription} is unavailable or ineligible.`)
        const reference: StartingEquipmentReference = {
          kind: 'item',
          name: candidate?.name ?? ref.name,
          source: candidate?.source ?? ref.source,
        }
        const key = startingEquipmentLotKey(
          context.blockIndex,
          context.optionKey.toLowerCase(),
          entryIndex,
          reference,
        )
        const old = counted.get(key)
        counted.set(key, { reference, quantity: (old?.quantity ?? 0) + 1, item: candidate })
      }
      for (const [key, pick] of counted) {
        const item = pick.item
          ? resolveFromItemRef(`${pick.item.name}|${pick.item.source}`, itemLookup, {
              quantity: pick.quantity,
              itemOverride: pick.item,
            })
          : undefined
        lots.push({ key, reference: pick.reference, item })
        if (item) resolved.push(item)
      }
      return
    }
    const item = resolveFromEntry(entry, itemLookup, context?.policy)
    if (item) {
      const reference: StartingEquipmentReference =
        typeof entry === 'object' && entry.special
          ? { kind: 'special', name: entry.special }
          : {
              kind: 'item',
              name: rawItem?.name ?? target?.name ?? item.name,
              source: rawItem?.source ?? target?.source ?? DEFAULT_ITEM_SOURCE,
            }
      lots.push({
        key: startingEquipmentLotKey(
          context?.blockIndex ?? 0,
          context?.optionKey.toLowerCase() ?? '_',
          entryIndex,
          reference,
        ),
        reference,
        fixed: true,
        item: item._unresolved ? undefined : item,
      })
      resolved.push(item)
      if (item._unresolved) {
        const diagnostic = `Restore the exact item rules for ${item.name}.`
        issues.push(diagnostic)
        fixedIssues.push(diagnostic)
      }
    }
  })

  return {
    items: resolved,
    currency,
    genericChoices,
    lots,
    issues,
    ...(fixedIssues.length ? { fixedIssues } : {}),
  }
}

export function buildItemLookup(items: Item5e[]): Map<string, Item5e> {
  const map = new Map<string, Item5e>()

  for (const item of items) {
    map.set(buildItemKey(item.name, item.source), item)
  }

  return map
}

export interface ClassStartingEquipmentOptions {
  A: BackgroundStartingPackage
  B: BackgroundStartingPackage
}

export function resolveClassStartingEquipmentOptions(
  startingEquipment: unknown,
  itemLookup: Map<string, Item5e>,
): ClassStartingEquipmentOptions {
  const defaultData = getClassDefaultEquipmentBlocks(startingEquipment)
  const optionAItems: EquipmentLike[] = []
  const optionBItems: EquipmentLike[] = []
  const optionACurrency = emptyCurrency()
  const optionBCurrency = emptyCurrency()
  const optionAGenericChoices: GenericEquipmentChoice[] = []
  const optionBGenericChoices: GenericEquipmentChoice[] = []

  for (const block of defaultData) {
    const normalized = normalizeChoiceBlock(block)
    if (!normalized) continue

    const resolvedA = resolveEntries(collectChosenEntries(normalized, 'a'), itemLookup)
    const resolvedB = resolveEntries(collectChosenEntries(normalized, 'b'), itemLookup)

    optionAItems.push(...resolvedA.items)
    optionBItems.push(...resolvedB.items)
    addCurrency(optionACurrency, resolvedA.currency)
    addCurrency(optionBCurrency, resolvedB.currency)
    optionAGenericChoices.push(...(resolvedA.genericChoices ?? []))
    optionBGenericChoices.push(...(resolvedB.genericChoices ?? []))
  }

  return {
    A: {
      items: mergeEquipment(optionAItems),
      currency: optionACurrency,
      genericChoices: optionAGenericChoices,
    },
    B: {
      items: mergeEquipment(optionBItems),
      currency: optionBCurrency,
      genericChoices: optionBGenericChoices,
    },
  }
}

export function resolveBackgroundStartingEquipmentPackage(
  startingEquipment: unknown,
  itemLookup: Map<string, Item5e>,
  preferredOption: 'a' | 'b' = 'a',
): BackgroundStartingPackage {
  const blocks = getBackgroundEquipmentBlocks(startingEquipment)

  const items: EquipmentLike[] = []
  const currency = emptyCurrency()
  const genericChoices: GenericEquipmentChoice[] = []

  for (const block of blocks) {
    const normalized = normalizeChoiceBlock(block)
    if (!normalized) continue
    const resolved = resolveEntries(collectChosenEntries(normalized, preferredOption), itemLookup)
    items.push(...resolved.items)
    addCurrency(currency, resolved.currency)
    genericChoices.push(...(resolved.genericChoices ?? []))
  }

  const mergedItems = mergeEquipment(items)
  warnIfUnresolved('background starting equipment', mergedItems)

  return {
    items: mergedItems,
    currency,
    genericChoices,
  }
}

// ---------------------------------------------------------------------------
// Per-block equipment resolution
// ---------------------------------------------------------------------------

/**
 * A resolved equipment block, ready for UI rendering.
 * Fixed blocks (no choices) have isFixed=true and a single `_` option.
 * Choice blocks have choiceKeys=['a','b',...] and an option entry per key.
 * Each option's BackgroundStartingPackage already includes the fixed (_) items.
 */
export interface ResolvedEquipmentBlock {
  index: number
  displayText: string | null
  isFixed: boolean
  choiceKeys: string[]
  options: Record<string, BackgroundStartingPackage>
}

export function getEquipmentBlockSelection(
  block: ResolvedEquipmentBlock,
  choices: readonly string[],
): { optionKey: string; needsReselection: boolean } {
  if (block.isFixed) return { optionKey: '_', needsReselection: false }
  const selected = choices[block.index]?.toLowerCase()
  if (selected && block.choiceKeys.includes(selected))
    return { optionKey: selected, needsReselection: false }
  return { optionKey: block.choiceKeys[0], needsReselection: Boolean(selected) }
}

export function needsStartingEquipmentPackageSelection(
  block: ResolvedEquipmentBlock,
  choices: readonly string[],
): boolean {
  return (
    getEquipmentBlockSelection(block, choices).needsReselection ||
    (block.choiceKeys.length > 1 && !choices[block.index])
  )
}

export function isStartingEquipmentPackageAvailable(option: BackgroundStartingPackage): boolean {
  return (
    !option.unavailablePackage &&
    !option.fixedIssues?.length &&
    !option.genericChoices?.some((choice) => !choice.candidates.length)
  )
}

export function isStartingEquipmentItemChoiceComplete(
  choice: GenericEquipmentChoice,
  selected: readonly StartingItemReference[] = [],
): boolean {
  return (
    selected.length === choice.quantity &&
    selected.every((ref) =>
      choice.candidates.some(
        ({ name, source }) => source && startingItemKey({ name, source }) === startingItemKey(ref),
      ),
    )
  )
}

/** Reuse the already-resolved view when deriving the selected UI package; do not rescan catalogs. */
export function getSelectedEquipmentPackage(
  blocks: readonly ResolvedEquipmentBlock[],
  choices: readonly string[],
): BackgroundStartingPackage {
  const packages = blocks.map(
    (block) => block.options[getEquipmentBlockSelection(block, choices).optionKey],
  )
  const currency = emptyCurrency()
  for (const pkg of packages) addCurrency(currency, pkg.currency)
  return {
    items: mergeEquipment(packages.flatMap((pkg) => pkg.items)),
    currency,
    genericChoices: packages.flatMap((pkg) => pkg.genericChoices ?? []),
    lots: packages.flatMap((pkg) => pkg.lots ?? []),
    issues: packages.flatMap((pkg) => pkg.issues ?? []),
    unavailablePackage: packages.some((pkg) => pkg.unavailablePackage) ? true : undefined,
  }
}

function getBlockChoiceKeys(block: EquipmentChoiceBlock): string[] {
  const seen = new Set<string>()
  const keys: string[] = []
  for (const k of Object.keys(block)) {
    if (k === '_') continue
    const lower = k.toLowerCase()
    if (!seen.has(lower)) {
      seen.add(lower)
      keys.push(lower)
    }
  }
  return keys.sort()
}

export function getBackgroundEquipmentOptionCount(startingEquipment: unknown): number {
  return getBackgroundEquipmentBlocks(startingEquipment).reduce<number>((total, rawBlock) => {
    const block = normalizeChoiceBlock(rawBlock)
    return total + (block ? getBlockChoiceKeys(block).length : 0)
  }, 0)
}

export function getDefaultStartingEquipmentBlockChoice(rawBlock: unknown): string {
  const block = normalizeChoiceBlock(rawBlock)
  return (block && getBlockChoiceKeys(block)[0]) || ''
}

export function hasInvalidStartingEquipmentPackage(
  blocks: readonly unknown[],
  choices: readonly string[],
): boolean {
  return choices.some((choice, index) => {
    if (!choice) return false
    const block = normalizeChoiceBlock(blocks[index])
    if (!block) return true
    const keys = getBlockChoiceKeys(block)
    // Existing format-15 saves use `_` to address the fixed branch.
    if (keys.length) return !keys.includes(choice.toLowerCase())
    return choice !== '_' || !Object.getOwnPropertyDescriptor(block, '_') || !Array.isArray(block._)
  })
}

function unavailableDruidPackage(
  diagnostic: string,
  policy?: StartingEquipmentPolicy,
): BackgroundStartingPackage {
  const saved = policy?.character.startingEquipmentGrants?.class
  const grant = saved && sameStartingReference(saved.owner, policy?.owner) ? saved : undefined
  return {
    items: [],
    currency: grant?.declaredCurrency ?? emptyCurrency(),
    lots: grant?.items.map(({ key, reference }) => ({ key, reference })) ?? [],
    issues: [diagnostic],
    fixedIssues: [diagnostic],
    unavailablePackage: true,
  }
}

/**
 * Convert per-block choice indices to a resolved equipment package.
 * blockChoices[i] is the selected lowercase key for block i (defaults to first choice key or 'a').
 */
export function resolveEquipmentWithBlockChoices(
  blocks: unknown[],
  itemLookup: Map<string, Item5e>,
  blockChoices: string[],
  genericSelections: Readonly<StartingEquipmentItemChoices> = {},
  policy?: StartingEquipmentPolicy,
): BackgroundStartingPackage {
  const issuesByPackage = policy && getRevisedDruidPackageIssues(policy, blocks)
  const choice = blockChoices[0]?.toLowerCase() ?? 'a'
  const pending =
    issuesByPackage &&
    (choice === 'a' || choice === 'b'
      ? issuesByPackage[choice]
      : 'Restore the selected Druid starting equipment rules.')
  if (pending) return unavailableDruidPackage(pending, policy)
  const allItems: EquipmentLike[] = []
  const currency = emptyCurrency()
  const genericChoices: GenericEquipmentChoice[] = []
  const lots: StartingEquipmentResolvedLot[] = []
  const issues: string[] = []

  blocks.forEach((rawBlock, i) => {
    const block = normalizeChoiceBlock(rawBlock)
    if (!block) return

    const choiceKeys = getBlockChoiceKeys(block)
    const wantedKey = (blockChoices[i] || choiceKeys[0] || 'a').toLowerCase()

    const actualKey = choiceKeys.length
      ? (Object.keys(block).find((k) => k !== '_' && k.toLowerCase() === wantedKey) ??
        Object.keys(block).find((k) => k !== '_'))
      : undefined

    const fixed = block._ ?? []
    const chosen = actualKey ? (block[actualKey] ?? []) : []
    if (choiceKeys.length && blockChoices[i] && !choiceKeys.includes(wantedKey))
      issues.push(`Equipment package ${i + 1} is invalid.`)
    for (const [key, entries] of [
      ['_', fixed],
      [actualKey ?? '_', chosen],
    ] as const) {
      if (key === '_' && entries === chosen && !actualKey) continue
      const resolved = resolveEntries(entries, itemLookup, {
        blockIndex: i,
        optionKey: key,
        genericSelections,
        policy,
      })
      allItems.push(...resolved.items)
      addCurrency(currency, resolved.currency)
      genericChoices.push(...(resolved.genericChoices ?? []))
      lots.push(...(resolved.lots ?? []))
      issues.push(...(resolved.issues ?? []))
    }
  })

  const mergedItems = mergeEquipment(allItems)
  warnIfUnresolved('equipment block choices', mergedItems)

  return {
    items: mergedItems,
    currency,
    genericChoices,
    lots,
    issues,
  }
}

function resolveBlocksToStructure(
  blocks: unknown[],
  displayTexts: (string | null)[],
  itemLookup: Map<string, Item5e>,
  genericSelections: Readonly<StartingEquipmentItemChoices> = {},
  policy?: StartingEquipmentPolicy,
  firstBlockIssues?: Readonly<Record<string, string | undefined>>,
): ResolvedEquipmentBlock[] {
  const presented = blocks.length || !firstBlockIssues ? blocks : [{}]
  return presented.flatMap((rawBlock, index) => {
    const packageIssues = index === 0 ? firstBlockIssues : undefined
    const block = normalizeChoiceBlock(rawBlock) ?? (packageIssues ? {} : null)
    if (!block) return []

    const rawKeys = Object.keys(block)
    const choiceKeys = packageIssues ? ['a', 'b'] : getBlockChoiceKeys(block)
    const isFixed = choiceKeys.length === 0
    const displayText = displayTexts[index] ?? null

    const options: Record<string, BackgroundStartingPackage> = {}

    if (isFixed) {
      options._ = resolveEntries(block._ ?? [], itemLookup, {
        blockIndex: index,
        optionKey: '_',
        genericSelections,
        policy,
      })
    } else {
      for (const key of choiceKeys) {
        const issue = packageIssues?.[key]
        if (issue) {
          options[key] = unavailableDruidPackage(issue)
          continue
        }
        const actualKey = rawKeys.find((k) => k.toLowerCase() === key) ?? key
        const fixed = resolveEntries(block._ ?? [], itemLookup, {
          blockIndex: index,
          optionKey: '_',
          genericSelections,
          policy,
        })
        const selected = resolveEntries(block[actualKey] ?? [], itemLookup, {
          blockIndex: index,
          optionKey: key,
          genericSelections,
          policy,
        })
        const currency = { ...fixed.currency }
        addCurrency(currency, selected.currency)
        options[key] = {
          items: mergeEquipment([...fixed.items, ...selected.items]),
          currency,
          genericChoices: [...(fixed.genericChoices ?? []), ...(selected.genericChoices ?? [])],
          lots: [...(fixed.lots ?? []), ...(selected.lots ?? [])],
          issues: [...(fixed.issues ?? []), ...(selected.issues ?? [])],
          fixedIssues: [...(fixed.fixedIssues ?? []), ...(selected.fixedIssues ?? [])],
        }
      }
    }

    return [{ index, displayText, isFixed, choiceKeys, options }]
  })
}

export function resolveClassEquipmentBlocks(
  startingEquipment: unknown,
  itemLookup: Map<string, Item5e>,
  genericSelections: Readonly<StartingEquipmentItemChoices> = {},
  policy?: StartingEquipmentPolicy,
): ResolvedEquipmentBlock[] {
  const defaultData = getClassDefaultEquipmentBlocks(startingEquipment)
  const se = startingEquipment as {
    default?: string[]
    entries?: string[]
  } | null

  const displayTexts: (string | null)[] = defaultData.map((_, i) => {
    if (se && Array.isArray(se.default) && se.default[i]) {
      return se.default[i]
    }
    if (se && Array.isArray(se.entries) && i === 0) {
      return se.entries[0] ?? null
    }
    return null
  })

  const issues = policy && getRevisedDruidPackageIssues(policy, defaultData)
  return resolveBlocksToStructure(
    issues?.a && issues.b ? defaultData.slice(0, 1) : defaultData,
    displayTexts,
    itemLookup,
    genericSelections,
    policy,
    issues,
  )
}

export function resolveBackgroundEquipmentBlocks(
  startingEquipment: unknown,
  itemLookup: Map<string, Item5e>,
  genericSelections: Readonly<StartingEquipmentItemChoices> = {},
  policy?: StartingEquipmentPolicy,
): ResolvedEquipmentBlock[] {
  const blocks = getBackgroundEquipmentBlocks(startingEquipment)

  const displayTexts: (string | null)[] = blocks.map(() => null)
  return resolveBlocksToStructure(blocks, displayTexts, itemLookup, genericSelections, policy)
}

/** Validate explicit edits without requiring unrelated unfinished draft slots to be complete. */
export function assertStartingEquipmentSelections(
  pkg: BackgroundStartingPackage,
  selections: Readonly<StartingEquipmentItemChoices>,
  previous: Readonly<StartingEquipmentItemChoices> = {},
): void {
  for (const choice of pkg.genericChoices ?? []) {
    const selected = selections[choice.key] ?? []
    if (
      selected.length > choice.quantity ||
      (JSON.stringify(selected) !== JSON.stringify(previous[choice.key] ?? []) &&
        !isStartingEquipmentItemChoiceComplete(choice, selected))
    ) {
      throw new RangeError(
        'A selected starting item no longer fits this choice. Review its current rules.',
      )
    }
  }
}

export function getStartingEquipmentChoiceLabels(
  pkg: BackgroundStartingPackage,
  itemChoices?: Readonly<StartingEquipmentItemChoices>,
): string[] {
  const requests = (pkg.genericChoices ?? [])
    .filter((choice) => !isStartingEquipmentItemChoiceComplete(choice, itemChoices?.[choice.key]))
    .map(({ token, quantity }) => `Choose ${quantity} × ${formatEquipmentChoiceLabel(token)}`)
  return [...formatEquipmentOptionEntries({ ...pkg, genericChoices: [] }), ...requests]
}

export function formatEquipmentOptionEntries(pkg: BackgroundStartingPackage): string[] {
  const entries: string[] = []

  for (const item of pkg.items) {
    entries.push(item.quantity > 1 ? `${item.quantity}× ${item.name}` : item.name)
  }

  for (const choice of pkg.genericChoices ?? []) {
    if (
      !pkg.items.some((item) => choice.candidates.some((candidate) => candidate.name === item.name))
    ) {
      entries.push(`Choose ${choice.quantity > 1 ? `${choice.quantity} × ` : ''}item`)
    }
  }

  const { cp, sp, ep, gp, pp } = pkg.currency
  if (pp > 0) entries.push(`${pp} pp`)
  if (gp > 0) entries.push(`${gp} gp`)
  if (ep > 0) entries.push(`${ep} ep`)
  if (sp > 0) entries.push(`${sp} sp`)
  if (cp > 0) entries.push(`${cp} cp`)

  return entries
}

export function describeClassEquipment(
  cls: Pick<Class5e, 'source' | 'startingEquipment'> | undefined,
  blocks: readonly ResolvedEquipmentBlock[],
) {
  const source = cls?.startingEquipment as
    | { default?: unknown[]; entries?: unknown[]; goldAlternative?: string }
    | undefined
  const descriptions = blocks.flatMap((block) => {
    const options = Object.values(block.options).flatMap((option) => {
      const labels = [
        ...option.items.map((item) => {
          const label = `${item.quantity > 1 ? `${item.quantity}× ` : ''}${item.name}`
          return item.source && !/[|{}<>]/.test(item.name + item.source)
            ? `{@item ${item.name}|${item.source}|${label}}`.replace(/&/g, '&amp;')
            : label
        }),
        ...getStartingEquipmentChoiceLabels({ ...option, items: [] }),
      ]
      return labels.length ? [labels.join(', ')] : []
    })
    return options.length ? [{ type: 'list', items: options }] : []
  })
  return {
    name: 'Starting equipment',
    source: cls?.source ?? '',
    entries: [
      ...(Array.isArray(source?.default) ? source.default : []),
      ...(Array.isArray(source?.entries) ? source.entries : []),
      ...descriptions,
      ...(source?.goldAlternative
        ? [
            {
              type: 'entries',
              name: 'Rolled starting gold (manual setup)',
              entries: [source.goldAlternative],
            },
          ]
        : []),
    ],
  }
}

/** Omission allows manual descriptions; an explicit empty or malformed kit never borrows them. */
export function getManualClassEquipmentEntries(startingEquipment: unknown): unknown[] {
  if (
    !startingEquipment ||
    typeof startingEquipment !== 'object' ||
    Array.isArray(startingEquipment) ||
    Object.keys(startingEquipment).includes('defaultData')
  )
    return []
  return describeClassEquipment({ source: '', startingEquipment }, []).entries
}
