import { memo, type RefObject, useMemo } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import {
  type ActiveFilters,
  type CategoryLimit,
  type FilterSection,
  SelectionModal,
} from '@/components/modals/SelectionModal'
import { Badge } from '@/components/ui/badge'
import {
  buildSpellNameKeySet,
  dedupeSpellNames,
  formatSpellReference,
  getSpellNameKey,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { isSpellOnClassList, isSpellOnSubclassList } from '@/lib/calculations/spellProfiles'
import {
  formatCastingTime,
  formatComponents,
  formatDuration,
  formatRange,
  formatSpellLevel,
  formatSpellSchool,
  isRitualSpell,
  SPELL_SCHOOL_NAMES,
} from '@/lib/calculations/spellUtils'
import { cn } from '@/lib/utils'
import type { Spell5e } from '@/types/5etools'
import type { ClassSpellSelectionPolicy } from '@/types/classCasting'

export interface SpellSelectionModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: string
  spells: Spell5e[]
  lockedNames?: Set<string>
  characterSpellNames?: Set<string>
  categories?: CategoryLimit<Spell5e>[]
  selectionHint?: string
  initialSelectedNames?: string[]
  /** Open a fresh draft for one occupied slot. The owner keeps its pick until confirmation. */
  replaceSelectedSpell?: boolean
  /** Let an occupied, available single racial choice be swapped or cleared in the draft. */
  swapSingleRacialChoice?: boolean
  initialFilters?: ActiveFilters
  allowedLevels?: Set<string>
  className?: string
  classSource?: string
  subclassName?: string
  subclassSource?: string
  classListOverrides?: Set<string>
  /** Authoritative current default list. Explicit empty denies every target unless bypassed. */
  classListReferences?: ReadonlySet<string>
  /** Declared feature pools have no class-list bypass; their exact target limits still apply. */
  allowClassListBypass?: boolean
  /** Complete allowed targets, independently of class-list visibility controls. */
  allowedSpellReferences?: ReadonlySet<string>
  /** Racial choices have exact targets and one homogeneous selection quota. */
  selectionMode?: 'catalog' | 'racial-choice'
  returnFocusRef?: RefObject<HTMLElement | null>
  closeOnConfirm?: boolean
  onConfirm: (names: string[], policy: ClassSpellSelectionPolicy) => void
}

const EMPTY_SPELL_NAMES = new Set<string>()
const EMPTY_SELECTION: string[] = []

function getSpellSelectionId(spell: Pick<Spell5e, 'name' | 'source'>): string {
  return getSpellReferenceKey(spell.name, spell.source)
}

function buildKnownSpellIds(
  spells: readonly Spell5e[],
  references: Iterable<string>,
  exactTargets: boolean,
): Set<string> {
  if (exactTargets) return new Set(Array.from(references, (ref) => getSpellReferenceKey(ref)))
  const names = buildSpellNameKeySet(references)
  return new Set(
    spells.filter((spell) => names.has(getSpellNameKey(spell.name))).map(getSpellSelectionId),
  )
}

export function resolveInitialSpellSelectionIds(
  spells: readonly Pick<Spell5e, 'name' | 'source'>[],
  references: readonly string[],
): string[] {
  const idsByReference = new Map(
    spells.map((spell) => [
      getSpellReferenceKey(spell.name, spell.source),
      getSpellSelectionId(spell),
    ]),
  )
  const idsByName = new Map<string, string>()
  for (const spell of spells) {
    const nameKey = getSpellNameKey(spell.name)
    if (!idsByName.has(nameKey)) idsByName.set(nameKey, getSpellSelectionId(spell))
  }
  return references.map((reference) => {
    const key = getSpellReferenceKey(reference)
    if (parseSpellReference(reference).source) return idsByReference.get(key) ?? key
    return idsByName.get(getSpellNameKey(reference)) ?? reference
  })
}

function buildLevelFilter(
  spells: readonly Pick<Spell5e, 'level'>[],
  allowedLevels: Set<string> | undefined,
): FilterSection {
  const levels = new Set<number>()
  for (const spell of spells) {
    if (Number.isInteger(spell.level) && spell.level >= 0) levels.add(spell.level)
  }
  const options = [...levels]
    .sort((left, right) => left - right)
    .map((level) => ({
      value: String(level),
      label: level === 0 ? 'Cantrip' : `Level ${level}`,
    }))
  const disabledValues = allowedLevels
    ? new Set(options.map((option) => option.value).filter((value) => !allowedLevels.has(value)))
    : undefined
  return {
    key: 'level',
    label: 'Level',
    type: 'checkboxes',
    columns: 2,
    options,
    disabledValues,
  }
}

const SCHOOL_FILTER: FilterSection = {
  key: 'school',
  label: 'School',
  type: 'checkboxes',
  columns: 1,
  options: Object.entries(SPELL_SCHOOL_NAMES).map(([abbr, name]) => ({
    value: abbr,
    label: name,
  })),
}

const TYPE_FILTER: FilterSection = {
  key: 'type',
  label: 'Type',
  type: 'switches',
  columns: 1,
  options: [
    { value: 'ritual', label: 'Ritual only' },
    { value: 'concentration', label: 'Concentration only' },
    { value: 'no-verbal', label: 'No verbal component' },
    { value: 'no-somatic', label: 'No somatic component' },
    { value: 'no-material', label: 'No material component' },
  ],
}

function buildVisibilityFilter(
  hasCharSpells: boolean,
  hasClassName: boolean,
): FilterSection | null {
  const options = [
    ...(hasCharSpells ? [{ value: 'hide-known', label: 'Hide already-known spells' }] : []),
    ...(hasClassName ? [{ value: 'ignore-class-list', label: 'Ignore class restrictions' }] : []),
  ]
  if (options.length === 0) return null
  return { key: 'visibility', label: 'Visibility', type: 'switches', columns: 1, options }
}

function matchSpell(
  spell: Spell5e,
  search: string,
  activeFilters: ActiveFilters,
  className: string | undefined,
  classSource: string | undefined,
  subclassName: string | undefined,
  subclassSource: string | undefined,
  classListOverrides: Set<string> | undefined,
  enforceClassList: boolean,
  characterSpellKeys?: ReadonlySet<string>,
  classListReferences?: ReadonlySet<string>,
): boolean {
  if (
    characterSpellKeys?.has(getSpellSelectionId(spell)) &&
    activeFilters.visibility?.has('hide-known')
  ) {
    return false
  }

  if (
    enforceClassList &&
    (classListReferences !== undefined
      ? !classListReferences.has(getSpellSelectionId(spell))
      : className &&
        !isSpellOnClassList(spell, className, classSource) &&
        !isSpellOnSubclassList(spell, className, classSource, subclassName, subclassSource) &&
        !classListOverrides?.has(getSpellSelectionId(spell)))
  ) {
    return false
  }

  if (search && !spell.name.toLowerCase().includes(search.toLowerCase())) return false

  const schoolSet = activeFilters.school
  if (schoolSet && schoolSet.size > 0 && !schoolSet.has(spell.school)) return false

  const typeSet = activeFilters.type
  if (typeSet?.has('ritual') && !isRitualSpell(spell)) return false
  if (typeSet?.has('concentration') && !spell.duration.some((d) => d.concentration)) return false
  if (typeSet?.has('no-verbal') && spell.components?.v) return false
  if (typeSet?.has('no-somatic') && spell.components?.s) return false
  if (typeSet?.has('no-material') && !!spell.components?.m) return false

  return true
}

interface SpellCardProps {
  spell: Spell5e
  isSelected: boolean
  isLocked: boolean
  isCharacterKnown: boolean
}

const SpellCard = memo(function SpellCard({
  spell,
  isSelected,
  isLocked,
  isCharacterKnown,
}: SpellCardProps) {
  const isRitual = isRitualSpell(spell)
  const isConcentration = spell.duration.some((d) => d.concentration)
  const firstEntry = spell.entries?.[0]

  return (
    <div className="p-3.5">
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <div className="min-w-0">
          <span className="font-semibold text-base leading-tight">{spell.name}</span>
          <span className="text-sm text-muted-foreground ml-2 leading-tight">
            {formatSpellLevel(spell.level)} · {formatSpellSchool(spell)}
          </span>
        </div>
        <div className="flex gap-1 flex-wrap flex-shrink-0">
          <Badge variant="outline" className="h-5 px-1.5 text-xs text-muted-foreground">
            {spell.source}
          </Badge>
          {isRitual && (
            <Badge variant="outline" className="text-xs px-1.5 py-0 h-5 border-info/60 text-info">
              R
            </Badge>
          )}
          {isConcentration && (
            <Badge
              variant="outline"
              className="h-5 border-warning/60 px-1.5 py-0 text-xs text-warning-foreground"
            >
              C
            </Badge>
          )}
          {isSelected && (
            <Badge className="text-xs px-1.5 py-0 h-5 bg-accent text-accent-foreground">✓</Badge>
          )}
          {!isSelected && isCharacterKnown && (
            <Badge variant="secondary" className="text-xs px-1.5 py-0 h-5">
              Already Known
            </Badge>
          )}
          {!isSelected && !isCharacterKnown && isLocked && (
            <Badge variant="secondary" className="text-xs px-1.5 py-0 h-5">
              Added Elsewhere
            </Badge>
          )}
        </div>
      </div>
      <div
        className={cn('grid grid-cols-4 gap-px text-xs mb-2 rounded-md overflow-hidden bg-border')}
      >
        {(
          [
            ['Cast', formatCastingTime(spell.time, { showCondition: true })],
            ['Range', formatRange(spell.range)],
            ['Duration', formatDuration(spell.duration)],
            ['Components', formatComponents(spell.components)],
          ] as [string, string][]
        ).map(([label, value]) => (
          <div key={label} className="text-center bg-muted/60 px-1 py-1.5">
            <div className="text-muted-foreground font-medium leading-none mb-0.5">{label}</div>
            <div className="text-foreground leading-snug truncate" title={value}>
              {value}
            </div>
          </div>
        ))}
      </div>
      {firstEntry != null && (
        <GameContent
          entry={firstEntry}
          className="text-sm text-muted-foreground line-clamp-3 leading-snug"
        />
      )}
    </div>
  )
})

export function SpellSelectionModal({
  open,
  onOpenChange,
  title = 'Add Spells',
  spells: allSpells,
  lockedNames = EMPTY_SPELL_NAMES,
  characterSpellNames,
  categories,
  selectionHint,
  initialSelectedNames = [],
  replaceSelectedSpell = false,
  swapSingleRacialChoice = false,
  initialFilters,
  allowedLevels,
  className,
  classSource,
  subclassName,
  subclassSource,
  classListOverrides,
  classListReferences,
  allowedSpellReferences,
  selectionMode = 'catalog',
  allowClassListBypass = true,
  returnFocusRef,
  closeOnConfirm,
  onConfirm,
}: SpellSelectionModalProps) {
  const spellCandidates = useMemo(() => {
    if (!allowedSpellReferences) return allSpells
    const keys = new Set(
      Array.from(allowedSpellReferences, (reference) => getSpellReferenceKey(reference)),
    )
    return allSpells.filter((spell) => keys.has(getSpellSelectionId(spell)))
  }, [allSpells, allowedSpellReferences])
  const spells = useMemo(
    () =>
      allowedLevels
        ? spellCandidates.filter((spell) => allowedLevels.has(String(spell.level)))
        : spellCandidates,
    [allowedLevels, spellCandidates],
  )
  const retainUnavailable = selectionMode === 'racial-choice'
  const availableIds = useMemo(() => new Set(spells.map(getSpellSelectionId)), [spells])
  const lockedSpellKeys = useMemo(
    () => buildKnownSpellIds(spells, lockedNames, retainUnavailable),
    [spells, lockedNames, retainUnavailable],
  )
  const characterSpellKeys = useMemo(
    () => buildKnownSpellIds(spells, characterSpellNames ?? EMPTY_SPELL_NAMES, retainUnavailable),
    [spells, characterSpellNames, retainUnavailable],
  )
  const classListOverrideKeys = useMemo(
    () =>
      classListOverrides
        ? new Set(Array.from(classListOverrides, (reference) => getSpellReferenceKey(reference)))
        : undefined,
    [classListOverrides],
  )
  const initialSelectedIds = useMemo(
    () => resolveInitialSpellSelectionIds(spells, initialSelectedNames),
    [initialSelectedNames, spells],
  )
  const singleRacialCategory =
    swapSingleRacialChoice &&
    retainUnavailable &&
    !replaceSelectedSpell &&
    categories?.length === 1 &&
    categories[0].max === 1 &&
    initialSelectedIds.length <= 1 &&
    initialSelectedIds.every((id) => availableIds.has(id))
      ? categories[0]
      : undefined
  const unavailableSelectionLabels = useMemo(
    () =>
      new Map(
        initialSelectedIds.map((id, index) => {
          const reference = parseSpellReference(initialSelectedNames[index])
          return [
            id,
            reference.source
              ? `${reference.name} (${reference.source.toUpperCase()})`
              : reference.name,
          ]
        }),
      ),
    [initialSelectedIds, initialSelectedNames],
  )

  const hasCharSpells = !!(characterSpellNames && characterSpellNames.size > 0)
  const hasClassName = !!className || classListReferences !== undefined
  const visibilityFilter = buildVisibilityFilter(
    hasCharSpells,
    hasClassName && allowClassListBypass,
  )
  const levelFilter = useMemo(() => {
    if (!spells.some((spell) => spell.level !== spells[0].level)) return null
    return buildLevelFilter(spellCandidates, allowedLevels)
  }, [allowedLevels, spellCandidates, spells])
  const filterSections = [
    ...(levelFilter ? [levelFilter] : []),
    SCHOOL_FILTER,
    TYPE_FILTER,
    ...(visibilityFilter ? [visibilityFilter] : []),
  ]

  const effectiveInitialFilters = hasCharSpells
    ? {
        ...initialFilters,
        visibility: new Set([...(initialFilters?.visibility ?? []), 'hide-known']),
      }
    : initialFilters

  const getCategoryCount = (category: CategoryLimit<Spell5e>, selectedIds: ReadonlySet<string>) =>
    spells.filter((item) => category.test(item) && selectedIds.has(getSpellSelectionId(item)))
      .length +
    (retainUnavailable && categories?.length === 1
      ? [...selectedIds].filter((id) => !availableIds.has(id)).length
      : 0)

  const isSpellEligible = (id: string) => !characterSpellKeys.has(id) && !lockedSpellKeys.has(id)
  const canSelect = (spell: Spell5e, selectedIds: Set<string>) => {
    const id = getSpellSelectionId(spell)
    if (selectedIds.has(id)) return true
    const spellNameKey = getSpellNameKey(spell.name)
    if (!isSpellEligible(id)) return false
    if ([...selectedIds].some((selectedId) => getSpellNameKey(selectedId) === spellNameKey)) {
      return false
    }

    for (const category of categories ?? []) {
      if (category.max === Number.POSITIVE_INFINITY || !category.test(spell)) {
        continue
      }

      if (getCategoryCount(category, selectedIds) >= category.max) {
        return false
      }
    }

    return true
  }

  return (
    <SelectionModal<Spell5e>
      open={open}
      onOpenChange={onOpenChange}
      returnFocusRef={returnFocusRef}
      closeOnConfirm={closeOnConfirm}
      title={title}
      items={spells}
      getItemId={getSpellSelectionId}
      renderCard={(spell, isSelected) => (
        <SpellCard
          spell={spell}
          isSelected={isSelected}
          isLocked={!isSelected && lockedSpellKeys.has(getSpellSelectionId(spell))}
          isCharacterKnown={!isSelected && characterSpellKeys.has(getSpellSelectionId(spell))}
        />
      )}
      canSelect={canSelect}
      isItemEligible={
        singleRacialCategory &&
        ((spell) => singleRacialCategory.test(spell) && isSpellEligible(getSpellSelectionId(spell)))
      }
      swapOnLimit={!!singleRacialCategory}
      matchItem={(spell, search, activeFilters) => {
        const levels = activeFilters.level
        if (
          levelFilter &&
          levels?.size &&
          !levels.has(String(spell.level)) &&
          levelFilter.options.some(
            ({ value }) => levels.has(value) && !levelFilter.disabledValues?.has(value),
          )
        )
          return false
        return matchSpell(
          spell,
          search,
          activeFilters,
          className,
          classSource,
          subclassName,
          subclassSource,
          classListOverrideKeys,
          !activeFilters.visibility?.has('ignore-class-list'),
          characterSpellKeys,
          classListReferences,
        )
      }}
      filterSections={filterSections}
      categories={categories}
      selectionHint={selectionHint}
      initialSelectedIds={replaceSelectedSpell ? EMPTY_SELECTION : initialSelectedIds}
      unavailableSelectionLabels={unavailableSelectionLabels}
      countUnavailableSelections={retainUnavailable}
      getConfirmationError={(ids, filters) => {
        if (
          replaceSelectedSpell &&
          (ids.size !== 1 || [...ids].some((id) => !availableIds.has(id)))
        )
          return 'Choose one available replacement spell.'
        if (
          [...ids].some(
            (id) =>
              !availableIds.has(id) &&
              (!retainUnavailable || (swapSingleRacialChoice && !initialSelectedIds.includes(id))),
          )
        ) {
          return 'Restore the unavailable spells in Game Data or remove their selections before confirming.'
        }
        if (
          classListReferences !== undefined &&
          !filters.visibility?.has('ignore-class-list') &&
          [...ids].some((id) => availableIds.has(id) && !classListReferences.has(id))
        )
          return allowClassListBypass
            ? 'Choose spells from the current class list or enable Ignore class restrictions.'
            : 'Choose spells from the current class list.'
        if (categories?.some((category) => getCategoryCount(category, ids) > category.max)) {
          return 'Remove extra selections to fit the limits before confirming.'
        }
      }}
      initialFilters={effectiveInitialFilters}
      onConfirm={(ids, selectedItems, filters) => {
        const initialReferences = new Map(
          initialSelectedIds.map((id, index) => [id, initialSelectedNames[index]]),
        )
        const retained = (retainUnavailable ? ids : [])
          .filter((id) => !availableIds.has(id))
          .flatMap((id) => {
            const reference = initialReferences.get(id)
            return reference ? [reference] : []
          })
        onConfirm(
          dedupeSpellNames([
            ...selectedItems.map((spell) => formatSpellReference(spell.name, spell.source)),
            ...retained,
          ]),
          allowClassListBypass && filters.visibility?.has('ignore-class-list')
            ? 'ignore-class-list'
            : 'default',
        )
      }}
    />
  )
}
