import { DiceFive, Heart, Plus, Trash } from '@phosphor-icons/react'
import { type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { NumericEffectBreakdown } from '@/components/effects/NumericEffectBreakdown'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useHitPoints } from '@/hooks/character/useHitPoints'
import { rollDie } from '@/lib/calculations/gameRules'
import {
  calculateHitPointAdjustmentTotal,
  getCharacterClassEntries,
  getHitPointLevelKey,
  getTotalCharacterLevel,
} from '@/lib/characterUtils'
import { cn } from '@/lib/utils'
import { useCharacterStore } from '@/store/characterStore'
import { toast } from '@/store/notificationToast'
import type { HitPointAdjustment, HitPointLevelOverride } from '@/types/character'

interface HitPointsModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger?: ReactElement
}

const DESIRED_MAXIMUM_ADJUSTMENT_ID = 'manual-desired-maximum'
type HitPointAdjustmentDraft = Omit<HitPointAdjustment, 'amount'> & { amount: string }
type HitPointLevelDraft = Omit<HitPointLevelOverride, 'dieResult'> & { dieResult: string }

const HP_METHOD_LABELS = {
  average: 'Average',
  full: 'Full die',
  rolled: 'Rolled',
  manual: 'Entered',
}

function parseInteger(value: string, fallback = 0): number {
  const parsed = Number.parseInt(value, 10)
  return Number.isNaN(parsed) ? fallback : parsed
}

function formatSigned(value: number): string {
  return `${value >= 0 ? '+' : ''}${value}`
}

export function HitPointsModal({ open, onOpenChange, trigger }: HitPointsModalProps) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const character = useCharacterStore((state) => state.activeCharacter)
  const {
    hitPoints,
    calculatedMaxHP,
    effectiveMaxHP,
    getLevelLog,
    previewHitPointSettings,
    saveHitPointSettings,
  } = useHitPoints()
  const [current, setCurrent] = useState('0')
  const [temporary, setTemporary] = useState('0')
  const [adjustments, setAdjustments] = useState<HitPointAdjustmentDraft[]>([])
  const [levelOverrides, setLevelOverrides] = useState<HitPointLevelDraft[]>([])
  const [newLabel, setNewLabel] = useState('')
  const [newAmount, setNewAmount] = useState('')
  const [newSource, setNewSource] = useState('')
  const [newMode, setNewMode] = useState<HitPointAdjustment['mode']>('flat')
  const [overrideEnabled, setOverrideEnabled] = useState(false)
  const [overrideValue, setOverrideValue] = useState('')
  const [desiredMaximum, setDesiredMaximum] = useState('')
  const [currentEdited, setCurrentEdited] = useState(false)
  const overrideId = useId()
  const currentHpId = useId()
  const temporaryHpId = useId()
  const desiredMaximumId = useId()
  const newLabelId = useId()
  const newAmountId = useId()
  const newModeId = useId()
  const openingSave = useRef<typeof saveHitPointSettings>(undefined)

  useEffect(() => {
    if (!open) {
      openingSave.current = undefined
      return
    }
    if (!character || openingSave.current) return
    openingSave.current = saveHitPointSettings
    const initialCurrent =
      character.hitPointsInitialized === true || hitPoints.current !== 0
        ? hitPoints.current
        : effectiveMaxHP
    setCurrent(String(initialCurrent))
    setCurrentEdited(false)
    setTemporary(String(hitPoints.temporary))
    setAdjustments(
      (character.hitPointAdjustments ?? []).map((adjustment) => ({
        ...adjustment,
        amount: String(adjustment.amount),
      })),
    )
    setLevelOverrides(
      (character.hitPointLevelOverrides ?? []).map((entry) => ({
        ...entry,
        dieResult: String(entry.dieResult),
      })),
    )
    setNewLabel('')
    setNewAmount('')
    setNewSource('')
    setNewMode('flat')
    const existingOverride = character.maxHitPointsOverride
    setOverrideEnabled(existingOverride != null)
    setOverrideValue(existingOverride != null ? String(existingOverride) : '')
    setDesiredMaximum(String(effectiveMaxHP))
  }, [
    open,
    character,
    character?.hitPointsInitialized,
    hitPoints.current,
    hitPoints.temporary,
    effectiveMaxHP,
    saveHitPointSettings,
  ])

  if (!character) return null

  const characterLevel = getTotalCharacterLevel(character)
  const classSummary = getCharacterClassEntries(character)
    .map((entry) => `${entry.name} ${entry.levels}`)
    .join(' · ')
  const resolvedAdjustments: HitPointAdjustment[] = adjustments.map((adjustment) => ({
    ...adjustment,
    amount: parseInteger(adjustment.amount),
  }))
  const adjustmentTotal = calculateHitPointAdjustmentTotal(resolvedAdjustments, characterLevel)
  const validLevelOverrides = levelOverrides.flatMap((entry) => {
    const dieResult = Number(entry.dieResult)
    return Number.isInteger(dieResult) && dieResult >= 1 && dieResult <= entry.hitDie
      ? [{ ...entry, dieResult }]
      : []
  })
  const validLevelEdits = validLevelOverrides.length === levelOverrides.length
  const previewLevelOverrides = levelOverrides.flatMap((entry) => {
    const key = getHitPointLevelKey(entry)
    const usable =
      validLevelOverrides.find((candidate) => getHitPointLevelKey(candidate) === key) ??
      character.hitPointLevelOverrides?.find((candidate) => getHitPointLevelKey(candidate) === key)
    return usable ? [usable] : []
  })
  const levelLog = getLevelLog(previewLevelOverrides).sort(
    (left, right) => (left.characterLevel ?? Infinity) - (right.characterLevel ?? Infinity),
  )
  const previewBaseHP = levelLog.length
    ? levelLog.reduce((sum, entry) => sum + entry.hp, 0)
    : calculatedMaxHP
  const parsedOverride = parseInteger(overrideValue)
  const validOverride = !overrideEnabled || parsedOverride >= 1
  const previewResolution = previewHitPointSettings({
    current: parseInteger(current),
    temporary: parseInteger(temporary),
    adjustments: resolvedAdjustments,
    levelOverrides: previewLevelOverrides,
    maxOverride: overrideEnabled && validOverride ? parsedOverride : undefined,
  })
  const previewEffectiveMaxHP = Math.max(1, Math.trunc(previewResolution.value))
  const maximumChange = previewEffectiveMaxHP - effectiveMaxHP
  const displayedCurrent = currentEdited
    ? current
    : String(Math.max(0, parseInteger(current) + maximumChange))

  const setLevelResult = (
    { className, classSource, classLevel, hitDie, key }: (typeof levelLog)[number],
    dieResult: string,
    method: HitPointLevelOverride['method'],
  ) =>
    setLevelOverrides((previous) => [
      ...previous.filter((entry) => getHitPointLevelKey(entry) !== key),
      { className, classSource, classLevel, hitDie, dieResult, method },
    ])

  const addAdjustment = () => {
    const label = newLabel.trim()
    if (!label) {
      toast.error('Describe where this HP change came from.')
      return
    }
    if (
      !newAmount.trim() ||
      Number.isNaN(Number(newAmount)) ||
      !Number.isInteger(Number(newAmount))
    ) {
      toast.error('Enter a whole number, such as 5 or -3.')
      return
    }
    setAdjustments((currentAdjustments) => [
      ...currentAdjustments,
      {
        id: crypto.randomUUID(),
        label,
        amount: String(Number(newAmount)),
        mode: newMode,
        sourceType: 'manual',
        sourceRef: newSource.trim() || undefined,
        createdAt: new Date().toISOString(),
      },
    ])
    setNewLabel('')
    setNewAmount('')
    setNewSource('')
    setNewMode('flat')
  }

  const applyDesiredMaximum = () => {
    const desired = parseInteger(desiredMaximum)
    if (desired < 1) {
      toast.error('Maximum HP must be at least 1.')
      return
    }
    const otherAdjustments = adjustments.filter(
      (adjustment) => adjustment.id !== DESIRED_MAXIMUM_ADJUSTMENT_ID,
    )
    const otherResolvedAdjustments = resolvedAdjustments.filter(
      (adjustment) => adjustment.id !== DESIRED_MAXIMUM_ADJUSTMENT_ID,
    )
    const otherMaximum = Math.max(
      1,
      Math.trunc(
        previewHitPointSettings({
          current: parseInteger(current),
          temporary: parseInteger(temporary),
          adjustments: otherResolvedAdjustments,
          levelOverrides: previewLevelOverrides,
        }).value,
      ),
    )
    const amount = desired - otherMaximum
    const desiredAdjustment: HitPointAdjustmentDraft = {
      id: DESIRED_MAXIMUM_ADJUSTMENT_ID,
      label: 'Custom maximum',
      amount: String(amount),
      mode: 'flat',
      sourceType: 'manual',
      createdAt:
        adjustments.find((adjustment) => adjustment.id === DESIRED_MAXIMUM_ADJUSTMENT_ID)
          ?.createdAt ?? new Date().toISOString(),
    }
    const candidateAdjustments =
      amount === 0
        ? otherResolvedAdjustments
        : [...otherResolvedAdjustments, { ...desiredAdjustment, amount }]
    const candidateMaximum = Math.max(
      1,
      Math.trunc(
        previewHitPointSettings({
          current: parseInteger(current),
          temporary: parseInteger(temporary),
          adjustments: candidateAdjustments,
          levelOverrides: previewLevelOverrides,
        }).value,
      ),
    )
    if (candidateMaximum !== desired) {
      toast.error('An active effect prevents that lasting total. Use the fixed maximum option.')
      return
    }
    setAdjustments(amount === 0 ? otherAdjustments : [...otherAdjustments, desiredAdjustment])
    setOverrideEnabled(false)
    setOverrideValue('')
  }

  const handleSave = () => {
    if (!validOverride) {
      toast.error('Fixed maximum HP must be at least 1.')
      return
    }
    if (!validLevelEdits) {
      toast.error('Enter a valid die result for each edited level.')
      return
    }
    const currentValue = Math.max(0, parseInteger(displayedCurrent))
    const saved = openingSave.current?.(
      {
        current: currentValue,
        temporary: Math.max(0, parseInteger(temporary)),
        adjustments: resolvedAdjustments,
        maxOverride: overrideEnabled ? parsedOverride : undefined,
        levelOverrides: validLevelOverrides,
      },
      { currentEdited },
    )
    if (!saved) {
      toast.error(
        'Hit point changes could not be saved. Reopen the settings to review the character.',
      )
      return
    }
    onOpenChange(false)
    toast.success('Hit points updated.')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        initialFocusRef={titleRef}
        className="flex h-[42rem] max-h-full flex-col gap-3 overflow-hidden border-border bg-workspace-detail p-4 sm:max-w-xl sm:px-6"
      >
        <DialogHeader className="shrink-0 pr-6">
          <DialogTitle
            ref={titleRef}
            tabIndex={-1}
            className="flex items-center gap-2 outline-none"
          >
            <Heart className="size-5 text-red-500" weight="fill" />
            Manage hit points
          </DialogTitle>
          <DialogDescription>
            Track your health, review every active maximum-HP source, and add manual bonuses or
            penalties.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="overview" className="min-h-0 flex-1">
          <TabsList
            className="grid w-full shrink-0 grid-cols-3"
            aria-label="Hit Point management view"
          >
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="levels">Level log</TabsTrigger>
            <TabsTrigger value="manual">Manual changes</TabsTrigger>
          </TabsList>

          <TabsContent
            value="overview"
            className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-1"
          >
            <section className="overflow-hidden rounded-lg border border-border bg-workspace-pane">
              <div className="grid sm:grid-cols-3">
                <div className="space-y-2 p-4 text-center">
                  <Label htmlFor={currentHpId} className="text-sm text-muted-foreground">
                    Current HP
                  </Label>
                  <Input
                    id={currentHpId}
                    type="number"
                    min={0}
                    value={displayedCurrent}
                    onChange={(event) => {
                      setCurrent(event.target.value)
                      setCurrentEdited(true)
                    }}
                    className="h-12 text-center text-2xl font-semibold tabular-nums"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() => {
                      setCurrent(String(previewEffectiveMaxHP))
                      setCurrentEdited(true)
                    }}
                  >
                    Restore to full
                  </Button>
                </div>

                <div className="flex flex-col justify-center border-y border-border p-4 text-center sm:border-x sm:border-y-0">
                  <p className="text-sm text-muted-foreground">Maximum HP</p>
                  <p className="mt-1 text-4xl font-semibold tabular-nums text-red-500">
                    {previewEffectiveMaxHP}
                  </p>
                </div>

                <div className="space-y-2 p-4 text-center">
                  <Label htmlFor={temporaryHpId} className="text-sm text-muted-foreground">
                    Temporary HP
                  </Label>
                  <Input
                    id={temporaryHpId}
                    type="number"
                    min={0}
                    value={temporary}
                    onChange={(event) => setTemporary(event.target.value)}
                    className="h-12 text-center text-2xl font-semibold tabular-nums"
                  />
                  <p className="h-7 text-xs leading-7 text-muted-foreground">Extra protection</p>
                </div>
              </div>

              <div className="border-t border-border px-4 py-2 text-center">
                {overrideEnabled ? (
                  <p className="text-xs text-muted-foreground">
                    Using a fixed maximum; manual changes are saved but do not change this number.
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {previewBaseHP} from class, level, and Constitution
                    {adjustmentTotal !== 0 &&
                      ` ${formatSigned(adjustmentTotal)} from manual changes`}
                  </p>
                )}
              </div>
            </section>

            <NumericEffectBreakdown
              title="Current maximum-HP sources"
              resolution={previewResolution}
              baseComponents={[
                {
                  id: 'class-levels-and-constitution',
                  label: 'Class levels and Constitution',
                  detail: classSummary || 'No class progression',
                  value: previewBaseHP,
                },
              ]}
            />
            <p className="-mt-3 text-xs text-muted-foreground">
              Active item, spell, feat, and other typed effects appear above when their source data
              declares a maximum-HP effect. Rules prose is never guessed.
            </p>
          </TabsContent>

          <TabsContent
            value="levels"
            className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-1"
          >
            {levelLog.length ? (
              <ul className="divide-y divide-border rounded-lg border border-border bg-workspace-pane px-3">
                {levelLog.map((entry) => {
                  const edited = levelOverrides.find(
                    (row) => getHitPointLevelKey(row) === entry.key,
                  )
                  const label = `${entry.className} level ${entry.classLevel} (${entry.classSource})`
                  const value = edited?.dieResult ?? String(entry.dieResult)
                  const invalid =
                    !!edited &&
                    !validLevelOverrides.some((row) => getHitPointLevelKey(row) === entry.key)
                  return (
                    <li
                      key={entry.rowKey}
                      className="flex flex-wrap items-center justify-between gap-2 py-3"
                    >
                      <div>
                        <p className="text-sm font-semibold">{label}</p>
                        <p className="text-xs text-muted-foreground">
                          {entry.characterLevel && `Character level ${entry.characterLevel} · `}
                          {HP_METHOD_LABELS[edited?.method ?? entry.method]} · d{entry.hitDie} · +
                          {entry.hp} HP
                        </p>
                      </div>
                      {entry.canEdit ? (
                        <div className="flex items-center gap-1.5">
                          <Input
                            type="number"
                            aria-label={`Hit die result for ${label}`}
                            aria-invalid={invalid}
                            min={1}
                            max={entry.hitDie}
                            step={1}
                            value={value}
                            className="h-8 w-16"
                            onChange={(event) =>
                              setLevelResult(entry, event.target.value, 'manual')
                            }
                          />
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                size="icon"
                                variant="outline"
                                className="size-8"
                                aria-label={`Roll d${entry.hitDie} for ${label}`}
                                onClick={() =>
                                  setLevelResult(entry, String(rollDie(entry.hitDie)), 'rolled')
                                }
                              >
                                <DiceFive aria-hidden />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                              Roll a d{entry.hitDie} and replace this level’s hit die result.
                            </TooltipContent>
                          </Tooltip>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">Hit die unavailable</span>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No class levels yet.</p>
            )}
          </TabsContent>

          <TabsContent
            value="manual"
            className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-1"
          >
            <section className="space-y-2">
              <div>
                <h3 className="text-sm font-semibold">Add a manual HP change</h3>
                <p className="text-xs text-muted-foreground">
                  Use a positive number for a bonus or a negative number for a penalty.
                </p>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-end gap-2 min-[420px]:grid-cols-[minmax(0,1fr)_6.5rem_auto]">
                <div className="space-y-1.5">
                  <Label htmlFor={newLabelId}>What caused it?</Label>
                  <Input
                    id={newLabelId}
                    placeholder="Divine blessing"
                    value={newLabel}
                    onChange={(event) => setNewLabel(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={newAmountId}>HP change</Label>
                  <Input
                    id={newAmountId}
                    type="number"
                    placeholder="+5"
                    value={newAmount}
                    onChange={(event) => setNewAmount(event.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  className="col-span-2 justify-self-end min-[420px]:col-span-1"
                  onClick={addAdjustment}
                >
                  <Plus />
                  Add
                </Button>
              </div>

              <details className="text-xs text-muted-foreground">
                <summary className="w-fit cursor-pointer hover:text-foreground">
                  More options for this change
                </summary>
                <div className="mt-2 grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={newModeId}>How often does it apply?</Label>
                    <Select
                      value={newMode}
                      onValueChange={(value) =>
                        setNewMode(value === 'per-level' ? 'per-level' : 'flat')
                      }
                    >
                      <SelectTrigger id={newModeId} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="flat">Once</SelectItem>
                        <SelectItem value="per-level">At every character level</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${newModeId}-note`}>Note (optional)</Label>
                    <Input
                      id={`${newModeId}-note`}
                      placeholder="Gift from Amaunator"
                      value={newSource}
                      onChange={(event) => setNewSource(event.target.value)}
                    />
                  </div>
                </div>
              </details>
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Manual changes</h3>
              {adjustments.length === 0 ? (
                <p className="rounded-md border border-dashed border-border px-3 py-1.5 text-center text-sm text-muted-foreground">
                  None yet.
                </p>
              ) : (
                <div className="divide-y divide-border overflow-hidden rounded-md border border-border bg-workspace-pane">
                  {adjustments.map((adjustment) => {
                    const amount = parseInteger(adjustment.amount)
                    const total = adjustment.mode === 'per-level' ? amount * characterLevel : amount
                    return (
                      <div key={adjustment.id} className="flex items-center gap-3 px-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{adjustment.label}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {adjustment.mode === 'per-level'
                              ? `${formatSigned(amount)} at each level (${formatSigned(total)} now)`
                              : adjustment.sourceRef || 'Applies once'}
                          </p>
                        </div>
                        <span
                          className={cn(
                            'font-semibold tabular-nums',
                            total < 0 ? 'text-destructive' : 'text-primary',
                          )}
                        >
                          {formatSigned(total)} HP
                        </span>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          aria-label={`Remove ${adjustment.label}`}
                          onClick={() =>
                            setAdjustments((currentAdjustments) =>
                              currentAdjustments.filter((entry) => entry.id !== adjustment.id),
                            )
                          }
                        >
                          <Trash className="text-destructive" />
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>

            <details className="rounded-md border border-border bg-workspace-pane">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
                More HP options
              </summary>
              <div className="grid gap-3 border-t border-border px-3 py-2.5 sm:grid-cols-2">
                <section className="space-y-1.5">
                  <div>
                    <h4 className="text-sm font-medium">Set the maximum directly</h4>
                    <p className="text-xs text-muted-foreground">
                      Your maximum will still increase normally when you gain levels.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      id={desiredMaximumId}
                      aria-label="Set maximum HP directly"
                      type="number"
                      min={1}
                      className="min-w-0"
                      value={desiredMaximum}
                      onChange={(event) => setDesiredMaximum(event.target.value)}
                    />
                    <Button type="button" variant="outline" onClick={applyDesiredMaximum}>
                      Set maximum HP
                    </Button>
                  </div>
                </section>

                <section className="space-y-1.5 border-t border-border pt-2.5 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label htmlFor={overrideId}>Keep maximum HP fixed</Label>
                      <p className="text-xs text-muted-foreground">
                        A fixed maximum will not increase when you level up.
                      </p>
                    </div>
                    <Switch
                      id={overrideId}
                      checked={overrideEnabled}
                      onCheckedChange={setOverrideEnabled}
                    />
                  </div>
                  {overrideEnabled && (
                    <Input
                      type="number"
                      min={1}
                      aria-label="Fixed maximum HP"
                      value={overrideValue}
                      aria-invalid={!validOverride}
                      onChange={(event) => setOverrideValue(event.target.value)}
                    />
                  )}
                </section>
              </div>
            </details>
          </TabsContent>
        </Tabs>

        <DialogFooter className="shrink-0 flex-row justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSave}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
