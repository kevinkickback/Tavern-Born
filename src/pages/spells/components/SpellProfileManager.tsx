import { CaretDown, Check, Lock, Trash } from '@phosphor-icons/react'
import { type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type {
  SpellListItem,
  SpellProfileDisplayModel,
} from '@/lib/calculations/spellProfileDisplayModel'
import { formatSpellDisplayName, getSchoolName, isRitualSpell } from '@/lib/calculations/spellUtils'
import { cn } from '@/lib/utils'
import type { Spell5e } from '@/types/5etools'
import { countSpellFilters, type SpellFilters } from '../spellFilters'
import './spell-rows.css'

function isConcentrationSpell(spell?: Spell5e) {
  return spell?.duration?.some((duration) => duration.concentration) === true
}

const SPELL_TAG = 'h-auto rounded px-1.5 py-0 text-[10px] leading-4'

interface SpellRow {
  key: string
  item: SpellListItem
  spell?: Spell5e
  preparable: boolean
  prepared: boolean
  atLimit?: boolean
}

interface Props {
  label: string
  showProfileLabels: boolean
  models: SpellProfileDisplayModel[]
  additionalItems: (SpellListItem & { id: string })[]
  focusProfileId?: string
  search: string
  filters: SpellFilters
  selectionSourceByProfileAndSpell: ReadonlyMap<string, string>
  getSpellByName: (
    name: string,
    profile?: SpellProfileDisplayModel['profile'],
  ) => Spell5e | undefined
  onTogglePrepared: (profileId: string, spellName: string) => void
  onRemoveSpell: (item: SpellListItem) => void
  renderSpellName: (params: {
    item: SpellListItem
    spell?: Spell5e
    sourceContext?: string
  }) => ReactNode
}

export function SpellProfileManager({
  label,
  showProfileLabels,
  models,
  additionalItems,
  focusProfileId,
  search,
  filters,
  selectionSourceByProfileAndSpell,
  getSpellByName,
  onTogglePrepared,
  onRemoveSpell,
  renderSpellName,
}: Props) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set())
  const levelGridRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const { ref, highlighted } = useRouteFocusTarget<HTMLElement>(!!focusProfileId)
  const levels = useMemo(() => {
    const groups = new Map<number, SpellRow[]>()
    const query = search.trim().toLowerCase()
    const add = (
      item: SpellListItem,
      spell?: Spell5e,
      model?: SpellProfileDisplayModel,
      key = `${item.profileId}|${item.kind}|${getSpellReferenceKey(item.name)}|${item.castOnly ?? false}`,
    ) => {
      const leveled = item.kind === 'spell' && !item.castOnly
      const preparable =
        model?.profile.type === 'class' &&
        !!model.detail?.isPreparedCaster &&
        !model.isLevelOnly &&
        leveled &&
        !item.alwaysPrepared &&
        !!spell
      const prepared = leveled && (item.prepared || !!item.levelUpPrepared)
      if (filters.preparation === 'prepared' && !prepared) return
      if (filters.preparation === 'unprepared' && (!preparable || prepared)) return
      if (filters.level !== 'all' && filters.level !== String(item.level)) return
      if (filters.school !== 'all' && filters.school !== spell?.school?.toUpperCase()) return
      if (filters.tags.includes('ritual') && !isRitualSpell(spell)) return
      if (filters.tags.includes('concentration') && !isConcentrationSpell(spell)) return
      if (!filters.components.every((component) => !!spell?.components?.[component])) return
      if (
        query &&
        ![
          item.name,
          spell?.name,
          item.profileLabel,
          spell?.school && getSchoolName(spell.school),
        ].some((value) => value?.toLowerCase().includes(query))
      )
        return

      const row = {
        key,
        item,
        spell,
        preparable,
        prepared,
        atLimit: model && model.preparedCount >= model.preparedTotal,
      }
      const group = groups.get(item.level)
      if (group) group.push(row)
      else groups.set(item.level, [row])
    }
    for (const model of models) {
      const { items, isTruePrepared, availableClassItems } = model
      const availableKeys = new Set(
        availableClassItems.map(({ item }) => getSpellReferenceKey(item.name)),
      )
      for (const item of items) {
        if (!isTruePrepared || item.kind === 'cantrip' || item.castOnly)
          add(item, getSpellByName(item.name, model.profile), model)
        else if (!availableKeys.has(getSpellReferenceKey(item.name)))
          add({ ...item, removable: false }, getSpellByName(item.name, model.profile))
      }
      for (const { spell, item } of availableClassItems) add(item, spell, model)
    }
    for (const item of additionalItems) add(item, getSpellByName(item.name), undefined, item.id)
    return [...groups.entries()]
      .sort(([left], [right]) => left - right)
      .map(([level, rows]) => ({
        level,
        rows: rows.sort(
          (left, right) =>
            formatSpellDisplayName(left.item.name, left.spell?.name).localeCompare(
              formatSpellDisplayName(right.item.name, right.spell?.name),
            ) || left.key.localeCompare(right.key),
        ),
      }))
  }, [additionalItems, getSpellByName, models, filters, search])

  useLayoutEffect(() => {
    const grid = levelGridRef.current
    if (!grid || !levels.length) return
    const groups = Array.from(grid.querySelectorAll<HTMLElement>('[data-slot="spell-level-group"]'))

    const stackLevels = () => {
      const style = getComputedStyle(grid)
      const columns = Number(style.getPropertyValue('--spell-level-columns')) || 1
      const gap = Number.parseFloat(style.rowGap) || 0

      // Keep the DOM in spell-level order while each column stacks independently.
      groups.forEach((group, index) => {
        group.style.gridColumn = String((index % columns) + 1)
        group.style.gridRow = '1'
      })
      const heights = groups.map((group) => group.getBoundingClientRect().height)
      const offsets = Array<number>(columns).fill(0)
      groups.forEach((group, index) => {
        const column = index % columns
        group.style.marginTop = `${offsets[column]}px`
        offsets[column] += heights[index] + gap
      })
    }

    stackLevels()
    if (typeof ResizeObserver === 'undefined') return
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(stackLevels)
    })
    observer.observe(grid)
    for (const group of groups) observer.observe(group, { box: 'border-box' })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [levels])

  return (
    <section aria-label={label} ref={ref} className={cn(highlighted && 'animate-route-focus')}>
      <div
        ref={levelGridRef}
        data-slot="spell-level-grid"
        className="grid grid-cols-[repeat(var(--spell-level-columns),minmax(0,1fr))] items-start gap-4 [--spell-level-columns:1] @min-[52rem]:[--spell-level-columns:2] @min-[78rem]:[--spell-level-columns:3]"
      >
        {levels.map(({ level, rows }) => {
          const heading = level === 0 ? 'Cantrips' : `Level ${level}`
          const expanded = !collapsed.has(level)
          const hasPreparation = rows.some(
            ({ item, preparable }) => preparable || (item.alwaysPrepared && item.kind === 'spell'),
          )
          return (
            <section
              key={level}
              aria-label={heading}
              data-slot="spell-level-group"
              className="min-w-0 overflow-hidden rounded-md border border-border bg-workspace-detail"
            >
              <h2 className="border-b border-primary/25">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`${id}-${level}`}
                  onClick={() =>
                    setCollapsed((current) => {
                      const next = new Set(current)
                      if (next.has(level)) next.delete(level)
                      else next.add(level)
                      return next
                    })
                  }
                  className="flex min-h-9 w-full cursor-pointer items-center gap-2 bg-primary/15 px-2 text-left text-xs font-semibold text-foreground transition-colors hover:bg-primary/25 focus-visible:outline-ring"
                >
                  <CaretDown
                    aria-hidden
                    className={cn(
                      'size-3.5 text-primary transition-transform motion-reduce:transition-none',
                      !expanded && '-rotate-90',
                    )}
                  />
                  {heading}
                  <span className="ml-auto tabular-nums font-normal text-muted-foreground">
                    {rows.length}
                  </span>
                </button>
              </h2>
              <ul id={`${id}-${level}`} className="divide-y divide-border/70" hidden={!expanded}>
                {expanded &&
                  rows.map(({ key, item, spell, preparable, prepared, atLimit }) => {
                    const name = formatSpellDisplayName(item.name, spell?.name)
                    const preparationLocked = item.alwaysPrepared && item.kind === 'spell'
                    const preparationLockLabel = item.isFixed
                      ? 'Always prepared, exempt from the preparation limit. Granted spell — cannot be removed.'
                      : 'Always prepared, exempt from the preparation limit'
                    const schoolCode = spell?.school?.toUpperCase()
                    const school = schoolCode && getSchoolName(schoolCode)
                    const sourceContext = selectionSourceByProfileAndSpell.get(
                      `${item.profileId}|${item.name}`,
                    )
                    const state = item.castOnly
                      ? 'Granted cast'
                      : item.levelUpPrepared && !preparationLocked
                        ? 'Prepared at level-up'
                        : item.isFixed
                          ? 'Granted'
                          : undefined
                    const title = prepared
                      ? 'Prepared — click to unprepare'
                      : atLimit
                        ? 'Preparation limit reached'
                        : 'Not prepared — click to prepare'
                    return (
                      <li
                        key={key}
                        className="flex min-h-10 min-w-0 items-center gap-2 px-2 py-1.5 transition-colors hover:bg-workspace-row-hover"
                      >
                        {hasPreparation && (
                          <div className="flex size-8 shrink-0 items-center justify-center">
                            {preparationLocked ? (
                              <span
                                role="img"
                                aria-label={preparationLockLabel}
                                title={preparationLockLabel}
                                className="inline-flex text-primary"
                              >
                                <Lock weight="fill" className="size-4" aria-hidden />
                              </span>
                            ) : (
                              preparable && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  data-spell-prepare-toggle="true"
                                  aria-pressed={prepared}
                                  aria-label={`Prepare ${name}`}
                                  title={title}
                                  disabled={!prepared && atLimit}
                                  onClick={() => onTogglePrepared(item.profileId, item.name)}
                                  className="size-8"
                                >
                                  <span
                                    className={cn(
                                      'flex size-4 items-center justify-center rounded-full border border-muted-foreground',
                                      prepared &&
                                        'border-primary bg-primary text-primary-foreground',
                                    )}
                                  >
                                    {prepared && (
                                      <Check weight="bold" className="size-3" aria-hidden />
                                    )}
                                  </span>
                                </Button>
                              )
                            )}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          {renderSpellName({ item, spell, sourceContext })}
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                            {(showProfileLabels || item.castOnly) && (
                              <span>{item.profileLabel}</span>
                            )}
                            {state && <span>{state}</span>}
                            {school && (
                              <span className="spell-school-name" data-school={schoolCode}>
                                {school}
                              </span>
                            )}
                            {isRitualSpell(spell) && (
                              <Badge
                                variant="outline"
                                className={cn(
                                  SPELL_TAG,
                                  'border-info/35 bg-info/10 text-info-foreground',
                                )}
                                title="Ritual"
                              >
                                <span className="sr-only">Ritual</span>
                                <span aria-hidden>R</span>
                              </Badge>
                            )}
                            {isConcentrationSpell(spell) && (
                              <Badge
                                variant="outline"
                                className={cn(
                                  SPELL_TAG,
                                  'border-warning/40 bg-warning/10 text-warning-foreground',
                                )}
                                title="Concentration"
                              >
                                <span className="sr-only">Concentration</span>
                                <span aria-hidden>C</span>
                              </Badge>
                            )}
                          </div>
                          {item.castingNote && (
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {item.castingNote}
                            </p>
                          )}
                        </div>
                        {item.isFixed ? (
                          preparationLocked ? null : (
                            <Lock
                              className="size-3.5 shrink-0 text-muted-foreground"
                              aria-label="Granted spell — cannot be removed"
                            />
                          )
                        ) : (
                          item.removable && (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Remove ${item.name}`}
                              className="size-8 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => onRemoveSpell(item)}
                            >
                              <Trash className="size-4" aria-hidden />
                            </Button>
                          )
                        )}
                      </li>
                    )
                  })}
              </ul>
            </section>
          )
        })}
      </div>
      {!levels.length && (
        <p className="px-2 py-8 text-center text-sm text-muted-foreground">
          {search.trim() || countSpellFilters(filters) > 0
            ? 'No matching spells.'
            : 'No spells assigned yet.'}
        </p>
      )}
    </section>
  )
}
