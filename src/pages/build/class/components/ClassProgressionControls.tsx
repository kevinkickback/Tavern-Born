import { Minus, Plus, Users } from '@phosphor-icons/react'
import { type ReactNode, useId, useRef, useState } from 'react'
import { ArcaneWarriorReplacementFields } from '@/components/character/ArcaneWarriorReplacementFields'
import { ClassToAddSelect } from '@/components/character/ClassToAddSelect'
import { FeatLevelUpReplacementFields } from '@/components/character/FeatLevelUpReplacementFields'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { resolveClassProgressionRules } from '@/lib/5etools/classData'
import { findClassReference } from '@/lib/5etools/classReference'
import { getPsionicKey } from '@/lib/5etools/psionics'
import {
  checkMulticlassRequirements,
  getAbilityModifier,
  getHitDiceFromClass,
  MAX_CHARACTER_LEVEL,
} from '@/lib/calculations/gameRules'
import { getArcaneWarriorReplacementOptions } from '@/lib/character/arcanaFeatCasting'
import { captureProgressionHistory } from '@/lib/character/characterProgressionHistory'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import { advanceClassLevel } from '@/lib/character/commands/advanceClassLevel'
import type { ArcaneWarriorReplacementRequest } from '@/lib/character/commands/arcaneWarriorReplacement'
import {
  applyLevelDown,
  applyLevelUp,
  type LevelUpHitPointChoice,
} from '@/lib/character/commands/classCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import type { FeatLevelUpReplacementRequest } from '@/lib/character/commands/featLevelUpReplacement'
import {
  getFeatLevelUpReplacementChoices,
  isFeatLevelUpReplacementComplete,
} from '@/lib/character/commands/featLevelUpReplacement'
import {
  getMysticDisciplineReplacementOptions,
  getMysticDisciplineSlotKey,
} from '@/lib/character/mysticDisciplineReplacement'
import { sameStartingReference } from '@/lib/character/startingEquipmentGrants'
import {
  getCharacterClassEntries,
  getEffectiveMaxHP,
  getMaxHitPointsOverride,
  getTotalCharacterLevel,
} from '@/lib/characterUtils'
import { normalizeKey } from '@/lib/provenance/normalization'
import { dismissConfirmation, isConfirmationDismissed } from '@/lib/storage/hints'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Class5e } from '@/types/5etools'
import type { CharacterClassEntry, MysticDisciplineReplacement } from '@/types/character'

type PendingLevelUp = {
  className: string
  classSource: string
  classLevel: number
  hitDie: number
} & ({ kind: 'existing' } | { kind: 'multiclass' })

type PendingDisciplineLevelUp = Extract<PendingLevelUp, { kind: 'existing' }>

const getClassOptionKey = (cls: Pick<Class5e, 'name' | 'source'>) =>
  `${cls.name}|${cls.source ?? ''}`
const EMPTY_CLASSES: Class5e[] = []
const REMOVE_LEVEL_CONFIRMATION = 'quick-actions-remove-level'

export function ClassProgressionControls({
  entry,
  onSelectClass,
  onOpenMulticlass,
  children,
}: {
  entry?: CharacterClassEntry
  onSelectClass: (key: string) => void
  onOpenMulticlass?: () => void
  children: (controls: { levelControls?: ReactNode; multiclassControl?: ReactNode }) => ReactNode
}) {
  const character = useCharacterStore((s) => s.activeCharacter)
  const calculationContext = useCharacterCalculationContext(character)
  const updateCharacter = useCharacterStore((s) => s.updateCharacter)
  const filtered = useFilteredGameData()
  const { classes } = filtered
  const sourceData = useGameDataStore((state) => state.gameData)
  const rawClasses = sourceData?.classes ?? EMPTY_CLASSES
  const allClasses = rawClasses.length > 0 ? rawClasses : classes

  const [multiclassOpen, setMulticlassOpen] = useState(false)
  const [ignoreRestrictions, setIgnoreRestrictions] = useState(false)
  const [multiclassSelection, setMulticlassSelection] = useState('')
  const [removalTarget, setRemovalTarget] = useState<CharacterClassEntry | null>(null)
  const [pendingLevelUp, setPendingLevelUp] = useState<PendingLevelUp | null>(null)
  const [skipConfirmation, setSkipConfirmation] = useState(false)
  const [disciplineFrom, setDisciplineFrom] = useState('')
  const [disciplineTo, setDisciplineTo] = useState('')
  const [arcaneReplacement, setArcaneReplacement] = useState<ArcaneWarriorReplacementRequest>()
  const [featReplacements, setFeatReplacements] = useState<FeatLevelUpReplacementRequest[]>([])
  const controlsRef = useRef<HTMLFieldSetElement>(null)
  const dialogOpener = useRef<HTMLButtonElement>(null)
  const ignoreRestrictionsId = useId()
  const skipConfirmationId = useId()

  if (!character || !calculationContext || !entry) return children({})
  const cantripOptions = getArcaneWarriorReplacementOptions(
    character,
    calculationContext.lookups.primary,
  )
  const replacementsForGain = (pending: PendingLevelUp) =>
    getFeatLevelUpReplacementChoices(character, calculationContext.lookups.primary, pending)
  const featReplacementOptions = pendingLevelUp ? replacementsForGain(pendingLevelUp) : []

  const focusLevelControl = (opener: HTMLButtonElement | null) => {
    if (opener?.isConnected && !opener.disabled) opener.focus()
    else controlsRef.current?.focus()
  }

  const restoreDialogFocus = (event: Event) => {
    event.preventDefault()
    focusLevelControl(dialogOpener.current)
  }

  const effectiveAbilityScores = calculationContext.abilityScores.total

  const classProgression: CharacterClassEntry[] = getCharacterClassEntries(character)
  const classLabel = (entry: CharacterClassEntry) =>
    classProgression.some(
      (other) => other !== entry && normalizeKey(other.name) === normalizeKey(entry.name),
    )
      ? `${entry.name} (${entry.source || 'Unknown source'})`
      : entry.name

  const totalLevel = getTotalCharacterLevel(character)
  const isAtCap = totalLevel >= MAX_CHARACTER_LEVEL
  const canRemove = (entry: CharacterClassEntry) =>
    totalLevel > 1 &&
    (entry.levels > 1 ||
      !sameStartingReference(entry, character.initialClass ?? classProgression[0]))
  const commitProgression = (draft: typeof character) => {
    const current = useCharacterStore.getState().activeCharacter
    if (
      current !== character ||
      !hasCurrentCharacterSourceContext(
        current,
        character,
        useGameDataStore.getState().gameData,
        sourceData,
      )
    ) {
      throw new RangeError('The character or source rules changed. Try the action again.')
    }
    updateCharacter(character.id, draft, captureProgressionHistory(character, draft))
    if (useCharacterStore.getState().activeCharacter === character) {
      throw new RangeError('The level changes could not be applied.')
    }
  }

  const seenClassKeys = new Set<string>()
  const multiclassOptions = (classes as Class5e[])
    .filter((cls) => {
      if (cls.isSidekick) return false
      const key = getClassOptionKey(cls)
      if (seenClassKeys.has(key)) return false
      seenClassKeys.add(key)
      return true
    })
    .map((cls) => {
      const { meetsRequirements, requirementText } = checkMulticlassRequirements(
        cls,
        effectiveAbilityScores,
      )
      return {
        cls,
        meetsRequirements,
        requirementText,
        already: !!findClassReference(cls, classProgression),
      }
    })
  const multiclassOptionByKey = new Map(
    multiclassOptions.map((option) => [getClassOptionKey(option.cls), option.cls]),
  )

  const findClass = (name: string, source?: string) => {
    return (
      findClassReference({ name, source }, classes) ??
      findClassReference({ name, source }, allClasses)
    )
  }

  const resolvePendingClass = (pending: PendingLevelUp, liveClasses = allClasses) => {
    const selected = classProgression.find(
      (entry) => entry.name === pending.className && entry.source === pending.classSource,
    )
    return resolveClassProgressionRules(
      selected ?? { name: pending.className, source: pending.classSource },
      liveClasses,
    )
  }
  const commitLevelUp = (
    pending: PendingLevelUp,
    hpChoice: LevelUpHitPointChoice,
    replacement?: Omit<MysticDisciplineReplacement, 'classLevel'>,
    cantripReplacement?: ArcaneWarriorReplacementRequest,
    featReplacements: readonly FeatLevelUpReplacementRequest[] = [],
  ) => {
    if (
      !resolvePendingClass(pending, useGameDataStore.getState().gameData?.classes ?? allClasses)
    ) {
      toast.error('Restore the current class and subclass rules before adding a level.')
      return
    }
    if (
      featReplacements.length &&
      !hasCurrentCharacterSourceContext(
        useCharacterStore.getState().activeCharacter,
        character,
        useGameDataStore.getState().gameData,
        sourceData,
      )
    ) {
      toast.error('The character or spell sources changed. Review the choices before confirming.')
      return false
    }
    if (pending.kind === 'existing') {
      const targetIndex = classProgression.findIndex(
        (entry) => entry.name === pending.className && entry.source === pending.classSource,
      )
      if (targetIndex < 0) {
        toast.error('Could not find the class to level up.')
        return
      }
      const newProgression = classProgression.map((entry, index) =>
        index === targetIndex ? { ...entry, levels: pending.classLevel } : entry,
      )
      try {
        if (useCharacterStore.getState().activeCharacter !== character)
          throw new RangeError('The character changed. Review the level before confirming.')
        if (
          replacement &&
          !hasCurrentCharacterSourceContext(
            useCharacterStore.getState().activeCharacter,
            character,
            useGameDataStore.getState().gameData,
            sourceData,
          )
        )
          throw new RangeError(
            'The discipline source changed. Review the choices before confirming.',
          )
        const result = applyLevelUp(
          character,
          character.provenance,
          newProgression,
          hpChoice,
          calculationContext,
          replacement,
          cantripReplacement,
          featReplacements,
        )
        commitProgression(applyCharacterCommandResult(character, result))
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not add the level.', {
          history: { title: 'Could not add the level.' },
        })
        return
      }
      toast.success(`${pending.className} is now level ${pending.classLevel}.`, {
        history: { group: { key: `class-level-up:${character.id}`, title: 'Class level gains' } },
      })
      return true
    }

    const selectedClass = findClass(pending.className, pending.classSource)
    if (!selectedClass) return false
    try {
      const result = advanceClassLevel(
        character,
        selectedClass,
        hpChoice,
        calculationContext,
        undefined,
        cantripReplacement,
        featReplacements,
      )
      commitProgression(applyCharacterCommandResult(character, result))
      toast.success(`Added ${pending.className} (level 1).`, {
        history: { group: { key: `class-level-up:${character.id}`, title: 'Class level gains' } },
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add the class.', {
        history: { title: 'Could not add the class.' },
      })
      return false
    }

    setMulticlassSelection('')
    setMulticlassOpen(false)
    onSelectClass(getClassOptionKey(selectedClass))
    return true
  }

  const replacementOptions = (pending: PendingDisciplineLevelUp) =>
    getMysticDisciplineReplacementOptions(
      character,
      calculationContext.classChoices.catalogs,
      pending.className,
      pending.classSource,
      pending.classLevel,
    )
  const beginLevelUp = (pending: PendingLevelUp) => {
    if (
      !cantripOptions.length &&
      !replacementsForGain(pending).length &&
      (pending.kind !== 'existing' || !replacementOptions(pending))
    ) {
      const dieResult = Math.floor(pending.hitDie / 2) + 1
      commitLevelUp(pending, {
        className: pending.className,
        classSource: pending.classSource,
        classLevel: pending.classLevel,
        hitDie: pending.hitDie,
        dieResult,
        method: 'average',
      })
      return
    }
    setDisciplineFrom('')
    setDisciplineTo('')
    setArcaneReplacement(undefined)
    setFeatReplacements([])
    setPendingLevelUp(pending)
  }

  const handleAddLevel = () => {
    if (isAtCap) {
      toast.warning(`Character is already level ${MAX_CHARACTER_LEVEL}.`)
      return
    }
    const newClassLevel = entry.levels + 1
    const classEntity = resolveClassProgressionRules(entry, allClasses)
    if (!classEntity) return
    beginLevelUp({
      kind: 'existing',
      className: entry.name,
      classSource: entry.source,
      classLevel: newClassLevel,
      hitDie: getHitDiceFromClass(classEntity),
    })
  }

  const handleAddMulticlass = () => {
    if (!classProgression.length) return
    if (!multiclassSelection) {
      toast.warning('Please select a class.')
      return
    }
    if (isAtCap) {
      toast.warning(`Character is already level ${MAX_CHARACTER_LEVEL}.`)
      return
    }
    const selectedClass = multiclassOptionByKey.get(multiclassSelection)
    if (!selectedClass) {
      toast.error('Could not find the selected class.')
      return
    }
    const { meetsRequirements } = checkMulticlassRequirements(selectedClass, effectiveAbilityScores)
    if (!ignoreRestrictions && !meetsRequirements) {
      toast.warning(`You don't meet the ability score requirements for ${selectedClass.name}.`)
      return
    }
    beginLevelUp({
      kind: 'multiclass',
      className: selectedClass.name,
      classSource: selectedClass.source,
      classLevel: 1,
      hitDie: getHitDiceFromClass(selectedClass),
    })
  }

  const removeLevel = (target: CharacterClassEntry) => {
    if (!classProgression.includes(target) || !canRemove(target)) return false
    try {
      const result = applyLevelDown(character, character.provenance, calculationContext, target)
      commitProgression(applyCharacterCommandResult(character, result))
      if (target.levels === 1) {
        const firstRemaining = classProgression.find((candidate) => candidate !== target)
        if (firstRemaining) onSelectClass(getClassOptionKey(firstRemaining))
      }
      const { removedSpellCount } = result
      toast.success(
        `Removed a level from ${target.name}.`,
        removedSpellCount
          ? {
              description: `Removed ${removedSpellCount} ${removedSpellCount === 1 ? 'spell' : 'spells'} gained at that level.`,
            }
          : undefined,
      )
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove the level.', {
        history: { title: 'Could not remove the level.' },
      })
      return false
    }
  }

  const parsedHpDieResult = pendingLevelUp ? Math.floor(pendingLevelUp.hitDie / 2) + 1 : 0
  const availableReplacements =
    pendingLevelUp?.kind === 'existing' ? replacementOptions(pendingLevelUp) : undefined
  const outgoing = availableReplacements?.outgoing.find(
    (slot) => getMysticDisciplineSlotKey(slot) === disciplineFrom,
  )
  const incoming = availableReplacements?.incoming.find(
    (row) => getPsionicKey(row.name, row.source) === disciplineTo,
  )
  const replacementReady =
    (!disciplineFrom || (!!outgoing?.current.source && !!incoming)) &&
    (!arcaneReplacement || !!arcaneReplacement.to) &&
    featReplacements.every((request) =>
      isFeatLevelUpReplacementComplete(request, featReplacementOptions),
    )
  const validHpDieResult =
    pendingLevelUp != null &&
    !!resolvePendingClass(pendingLevelUp) &&
    Number.isInteger(parsedHpDieResult) &&
    parsedHpDieResult >= 1 &&
    parsedHpDieResult <= pendingLevelUp.hitDie
  const conModifier = getAbilityModifier(effectiveAbilityScores.constitution)
  const hpIncrease = validHpDieResult ? Math.max(1, parsedHpDieResult + conModifier) : null
  const maximumOverride = getMaxHitPointsOverride(character)
  const currentEffectiveMaxHp = getEffectiveMaxHP(
    character,
    calculationContext.classes,
    effectiveAbilityScores,
    calculationContext.effects.sourceDeclarations,
  )
  const projectedEffectiveMaxHp =
    pendingLevelUp && validHpDieResult
      ? (() => {
          const rules = resolvePendingClass(pendingLevelUp)
          if (!rules) return null
          try {
            const preview = advanceClassLevel(
              character,
              rules,
              {
                className: pendingLevelUp.className,
                classSource: pendingLevelUp.classSource,
                classLevel: pendingLevelUp.classLevel,
                hitDie: pendingLevelUp.hitDie,
                dieResult: parsedHpDieResult,
                method: 'average',
              },
              calculationContext,
            )
            return preview.characterPatch.hitPoints?.current ?? currentEffectiveMaxHp
          } catch {
            return null
          }
        })()
      : null

  const handleConfirmHitPoints = () => {
    if (!pendingLevelUp || projectedEffectiveMaxHp == null || !replacementReady) return
    const replacement =
      outgoing?.current.source && incoming
        ? {
            choiceId: outgoing.selection.choiceId,
            slotLevel: outgoing.original.slotLevel,
            from: { name: outgoing.current.name, source: outgoing.current.source },
            to: { name: incoming.name, source: incoming.source },
          }
        : undefined
    const committed = commitLevelUp(
      pendingLevelUp,
      {
        className: pendingLevelUp.className,
        classSource: pendingLevelUp.classSource,
        classLevel: pendingLevelUp.classLevel,
        hitDie: pendingLevelUp.hitDie,
        dieResult: parsedHpDieResult,
        method: 'average',
      },
      replacement,
      arcaneReplacement,
      featReplacements,
    )
    if (committed) setPendingLevelUp(null)
  }

  const canAddLevel = !!resolveClassProgressionRules(entry, allClasses)

  const levelControls = (
    <fieldset
      ref={controlsRef}
      aria-label="Class level controls"
      tabIndex={-1}
      className="ml-auto flex min-w-0 max-w-full shrink-0 flex-wrap items-center justify-end gap-1"
    >
      <Button
        key={getClassOptionKey(entry)}
        size="icon"
        variant="outline"
        className="size-8"
        aria-label={`Remove a level from ${classLabel(entry)}`}
        disabled={!canRemove(entry)}
        onClick={(event) => {
          dialogOpener.current = event.currentTarget
          if (isConfirmationDismissed(REMOVE_LEVEL_CONFIRMATION)) {
            if (removeLevel(entry)) {
              const opener = event.currentTarget
              requestAnimationFrame(() => {
                if (!opener.isConnected || opener.disabled) focusLevelControl(opener)
              })
            }
          } else {
            setSkipConfirmation(false)
            setRemovalTarget(entry)
          }
        }}
      >
        <Minus aria-hidden />
      </Button>
      <output
        aria-label="Class level"
        className="whitespace-nowrap px-1 text-center text-sm font-semibold tabular-nums"
      >
        Level {entry.levels}
      </output>
      <Button
        size="icon"
        className="size-8"
        aria-label={`Add a level to ${classLabel(entry)}`}
        disabled={isAtCap || !canAddLevel}
        onClick={(event) => {
          const opener = event.currentTarget
          dialogOpener.current = opener
          handleAddLevel()
          requestAnimationFrame(() => {
            if (!opener.isConnected || opener.disabled) focusLevelControl(opener)
          })
        }}
      >
        <Plus aria-hidden />
      </Button>
      {!canAddLevel && (
        <span className="basis-full text-right text-xs text-warning">
          Restore the original rules to add a level.
        </span>
      )}
    </fieldset>
  )
  const multiclassControl = (
    <Dialog
      open={multiclassOpen}
      onOpenChange={(open) => {
        if (open) onOpenMulticlass?.()
        setMulticlassOpen(open)
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 w-28 shrink-0 gap-1.5 px-2 text-xs"
          data-class-multiclass
          disabled={isAtCap}
        >
          <Users aria-hidden /> Multiclass
        </Button>
      </DialogTrigger>
      <DialogContent className="border-border bg-workspace-detail sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Multiclass</DialogTitle>
          <DialogDescription>Add a level in another class.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <div className="flex items-center gap-2">
            <Switch
              id={ignoreRestrictionsId}
              checked={ignoreRestrictions}
              onCheckedChange={setIgnoreRestrictions}
            />
            <Label
              htmlFor={ignoreRestrictionsId}
              className="cursor-pointer select-none text-xs text-muted-foreground"
            >
              Ignore requirements
            </Label>
          </div>
          <div className="flex gap-2">
            <ClassToAddSelect
              value={multiclassSelection}
              onValueChange={setMulticlassSelection}
              options={multiclassOptions.map(
                ({ cls, meetsRequirements, requirementText, already }) => {
                  const restricted = !ignoreRestrictions && !meetsRequirements
                  return {
                    value: getClassOptionKey(cls),
                    name: cls.name,
                    source: cls.source,
                    disabled: already || restricted,
                    note: already ? 'already taken' : restricted ? requirementText : undefined,
                  }
                },
              )}
            />
            <Button
              onClick={handleAddMulticlass}
              disabled={isAtCap || !multiclassSelection}
              className="h-9 shrink-0 gap-1.5"
            >
              <Plus className="size-3.5" />
              Add
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )

  return (
    <>
      {children({ levelControls, multiclassControl })}
      <Dialog
        open={pendingLevelUp != null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingLevelUp(null)
        }}
      >
        <DialogContent
          className="border-border bg-workspace-detail sm:max-w-md"
          onCloseAutoFocus={restoreDialogFocus}
        >
          <DialogHeader>
            <DialogTitle>Confirm level up</DialogTitle>
            <DialogDescription>
              {pendingLevelUp
                ? `${pendingLevelUp.className} level ${pendingLevelUp.classLevel} uses a d${pendingLevelUp.hitDie} hit die.`
                : 'Review the class level.'}
            </DialogDescription>
          </DialogHeader>

          {pendingLevelUp && (
            <div className="space-y-4">
              {(availableReplacements || disciplineFrom) && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold">Replace a known discipline</p>
                  <Select
                    value={disciplineFrom || 'keep'}
                    onValueChange={(value) => {
                      setDisciplineFrom(value === 'keep' ? '' : value)
                      setDisciplineTo('')
                    }}
                  >
                    <SelectTrigger aria-label="Discipline to replace">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="keep">Keep current disciplines</SelectItem>
                      {availableReplacements?.outgoing.map((slot) => (
                        <SelectItem
                          key={getMysticDisciplineSlotKey(slot)}
                          value={getMysticDisciplineSlotKey(slot)}
                        >
                          {slot.current.name} ({slot.current.source})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!!disciplineFrom && (
                    <Select
                      value={disciplineTo}
                      onValueChange={setDisciplineTo}
                      disabled={!outgoing}
                    >
                      <SelectTrigger aria-label="New discipline">
                        <SelectValue placeholder="Choose a new discipline" />
                      </SelectTrigger>
                      <SelectContent>
                        {availableReplacements?.incoming.map((row) => {
                          const key = getPsionicKey(row.name, row.source)
                          return (
                            <SelectItem key={key} value={key}>
                              {row.name} ({row.source})
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              )}
              {(cantripOptions.length > 0 || arcaneReplacement) && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold">Arcane Warrior cantrip</p>
                  <ArcaneWarriorReplacementFields
                    options={cantripOptions}
                    value={arcaneReplacement}
                    onChange={setArcaneReplacement}
                  />
                </div>
              )}
              {featReplacementOptions.length > 0 && (
                <FeatLevelUpReplacementFields
                  options={featReplacementOptions}
                  value={featReplacements}
                  onChange={setFeatReplacements}
                />
              )}

              <div className="rounded-md border border-border bg-workspace-pane p-4 text-center">
                {projectedEffectiveMaxHp != null && hpIncrease != null ? (
                  <>
                    <p className="text-sm text-muted-foreground">
                      Average
                      {parsedHpDieResult}
                      {' + '}
                      {conModifier >= 0 ? `+${conModifier}` : conModifier} CON
                    </p>
                    <p className="mt-1 text-xl font-bold text-primary">+{hpIncrease} HP</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Maximum HP: {currentEffectiveMaxHp} → {projectedEffectiveMaxHp}
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Review the class and its current level before advancing.
                  </p>
                )}
              </div>

              {maximumOverride != null && (
                <p className="text-xs text-warning-foreground">
                  This character has an exact maximum-HP override of {maximumOverride}. The average
                  will be saved, but that override remains authoritative.
                </p>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingLevelUp(null)}>
              Cancel
            </Button>
            <Button
              disabled={projectedEffectiveMaxHp == null || !replacementReady}
              onClick={handleConfirmHitPoints}
            >
              Confirm level up
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!removalTarget} onOpenChange={(open) => !open && setRemovalTarget(null)}>
        <AlertDialogContent onCloseAutoFocus={restoreDialogFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Level</AlertDialogTitle>
            <AlertDialogDescription>
              {removalTarget &&
                (removalTarget.levels === 1
                  ? `Remove ${classLabel(removalTarget)} and all choices and grants earned from that class?`
                  : `Remove a level from ${classLabel(removalTarget)} and discard the choices and grants earned at that level?`)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex items-center gap-2">
            <Checkbox
              id={skipConfirmationId}
              checked={skipConfirmation}
              onCheckedChange={(checked) => setSkipConfirmation(checked === true)}
            />
            <Label htmlFor={skipConfirmationId}>Don’t ask me again</Label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removalTarget && removeLevel(removalTarget) && skipConfirmation)
                  dismissConfirmation(REMOVE_LEVEL_CONFIRMATION)
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
