import { PencilSimple, Plus, SlidersHorizontal, Trash } from '@phosphor-icons/react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useClassLookup } from '@/hooks/data/useGameData'
import { findClassReference } from '@/lib/5etools/classReference'
import { formatAbilityBonus } from '@/lib/calculations/abilityScoreDisplay'
import { getAbilityScoreCap } from '@/lib/calculations/gameRules'
import { EPIC_BOON_LEVEL } from '@/lib/character/epicBoonSlots'
import {
  type FeatClassSlot,
  formatFeatClassSlot,
  getFeatClassSlot,
} from '@/lib/character/featClassSlot'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import { dismissConfirmation, isConfirmationDismissed } from '@/lib/storage/hints'
import { AsiPickerDialog } from '@/pages/build/class/components/AsiPickerDialog'
import { useClassAsiFeatController } from '@/pages/build/class/hooks/useClassAsiFeatController'
import { isClassAsiFeatForSlot, resetClassAsiChoice } from '@/pages/build/class/model/asi'
import { getAsiFeatSlots } from '@/pages/build/class/model/pageUtils'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Class5e, Feat5e } from '@/types/5etools'
import type { AsiChoice, Character } from '@/types/character'

const CHANGE_IMPROVEMENT_CONFIRMATION = 'change-class-improvement'

interface ImprovementTarget {
  slot: FeatClassSlot
  character: Character
  catalog: ReturnType<typeof useGameDataStore.getState>['gameData']
  existing?: AsiChoice
}

function AbilityImprovementPicker({
  target,
  onClose,
}: {
  target: ImprovementTarget
  onClose: () => void
}) {
  const classLookup = useClassLookup()
  const { feats } = useFilteredGameData()
  const { character, slot } = target
  const controller = useClassAsiFeatController({
    character,
    viewingClass: slot.className,
    viewingClassSource: slot.classSource,
    initialAsiPickerLevel: slot.classLevel,
    classLookup,
    feats: feats as Feat5e[],
  })
  if (!controller.asiBefore) return null

  return (
    <AsiPickerDialog
      open
      level={slot.classLevel}
      classSlotLabel={formatFeatClassSlot(slot, character.classProgression)}
      baseScores={controller.asiBefore}
      scoreCap={getAbilityScoreCap(character.variantRules?.allowAbilityScoresAbove20)}
      existingChanges={target.existing?.abilityChanges}
      onClose={onClose}
      onApply={(changes) => {
        if (
          useCharacterStore.getState().activeCharacter !== character ||
          useGameDataStore.getState().gameData !== target.catalog
        ) {
          toast.info('This ASI slot changed. Reopen it to see the current scores.')
          onClose()
          return
        }
        const existing = target.existing?.abilityChanges
        if (
          existing &&
          Object.keys(existing).length === Object.keys(changes).length &&
          Object.entries(changes).every(([ability, value]) => existing[ability] === value)
        ) {
          onClose()
          return
        }
        controller.applyAsi(slot.classLevel, changes)
        if (useCharacterStore.getState().activeCharacter !== character) onClose()
      }}
    />
  )
}

export function ClassAbilityImprovements({
  character,
  classes,
}: {
  character: Character
  classes: readonly Class5e[]
}) {
  const context = useCharacterCalculationContext(character)
  const epicBoonSlots = context?.classChoices.epicBoonSlots
  const slots = getAsiFeatSlots(
    character,
    getCharacterClassEntries(character),
    classes,
    epicBoonSlots,
  )
  const available = slots.filter((slot) => slot.available)
  const applied = (character.asiChoices ?? []).flatMap((choice) => {
    const slot = getFeatClassSlot({ ...choice, classLevel: choice.level })
    if (
      !slot ||
      (slot.classLevel === EPIC_BOON_LEVEL &&
        epicBoonSlots?.some(({ owner }) =>
          findClassReference(owner, [{ name: slot.className, source: slot.classSource }]),
        ))
    )
      return []
    return [{ choice, slot }]
  })
  const [slotChooserFor, setSlotChooserFor] = useState<string | null>(null)
  const [picker, setPicker] = useState<ImprovementTarget | null>(null)
  const [warning, setWarning] = useState<{
    target: ImprovementTarget
    action: 'edit' | 'remove'
  } | null>(null)
  const [skipWarning, setSkipWarning] = useState(false)
  const headingId = useId()
  const warningId = useId()

  const targetFor = (slot: FeatClassSlot, existing?: AsiChoice): ImprovementTarget => ({
    slot,
    character,
    existing,
    catalog: useGameDataStore.getState().gameData,
  })
  const chooseSlot = (slot: FeatClassSlot) => {
    setSlotChooserFor(null)
    setPicker(targetFor(slot))
  }
  const runChange = ({ action, target }: NonNullable<typeof warning>) => {
    const current = useCharacterStore.getState().activeCharacter
    if (current !== target.character || useGameDataStore.getState().gameData !== target.catalog) {
      toast.info('This ASI slot changed. Reopen it to see the current scores.')
      return false
    }
    if (action === 'edit') {
      setPicker(target)
      return true
    }
    const { className, classSource, classLevel } = target.slot
    const asiChoices = resetClassAsiChoice({
      currentAsiChoices: current.asiChoices ?? [],
      className,
      classSource,
      level: classLevel,
    })
    if (!asiChoices) return false
    useCharacterStore.getState().updateCharacter(current.id, { asiChoices })
    return true
  }
  const requestChange = (action: 'edit' | 'remove', slot: FeatClassSlot, choice: AsiChoice) => {
    const change = { action, target: targetFor(slot, choice) }
    if (isConfirmationDismissed(CHANGE_IMPROVEMENT_CONFIRMATION)) runChange(change)
    else {
      setSkipWarning(false)
      setWarning(change)
    }
  }
  if (!slots.length && !applied.length) return null

  return (
    <section aria-labelledby={headingId} className="mt-4 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="flex items-center gap-2 text-sm font-semibold">
          <SlidersHorizontal className="size-4 text-primary" aria-hidden />
          Class Improvements
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {available.length
              ? `${available.length} ASI ${available.length === 1 ? 'slot' : 'slots'} available`
              : 'All earned ASI slots are in use.'}
          </span>
          <Button
            size="sm"
            disabled={!available.length}
            onClick={() => {
              if (available.length === 1) chooseSlot(available[0])
              else setSlotChooserFor(character.id)
            }}
          >
            <Plus aria-hidden />
            Add Improvement
          </Button>
        </div>
      </div>
      {applied.length > 0 && (
        <ul className="mt-2 divide-y divide-border">
          {applied.map(({ choice, slot }) => {
            const label = formatFeatClassSlot(slot, character.classProgression)
            const matches = (feat: Parameters<typeof isClassAsiFeatForSlot>[0]) =>
              isClassAsiFeatForSlot(feat, slot.className, slot.classSource, slot.classLevel)
            const canEdit = slots.some(matches) && !character.feats.some(matches)
            return (
              <li
                key={choice.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{label}</span>
                  {Object.entries(choice.abilityChanges).map(([ability, bonus]) => (
                    <Badge key={ability} variant="outline">
                      {formatAbilityBonus(ability, bonus)}
                    </Badge>
                  ))}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  {canEdit && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={`Edit ${label} improvement`}
                      title="Edit improvement"
                      onClick={() => requestChange('edit', slot, choice)}
                    >
                      <PencilSimple aria-hidden />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Remove ${label} improvement`}
                    title="Remove improvement"
                    onClick={() => requestChange('remove', slot, choice)}
                  >
                    <Trash aria-hidden />
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <Dialog
        open={slotChooserFor === character.id}
        onOpenChange={(open) => {
          if (!open) setSlotChooserFor(null)
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Choose an ASI Slot</DialogTitle>
            <DialogDescription>
              Choose the class and level that grant this increase.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-56 space-y-2 overflow-y-auto">
            {available.map((slot) => (
              <Button
                key={JSON.stringify([slot.className, slot.classSource, slot.classLevel])}
                variant="outline"
                className="w-full justify-start"
                onClick={() => chooseSlot(slot)}
              >
                {formatFeatClassSlot(slot)}
                <span className="ml-auto text-xs text-muted-foreground">{slot.classSource}</span>
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {picker?.character.id === character.id && (
        <AbilityImprovementPicker target={picker} onClose={() => setPicker(null)} />
      )}

      <AlertDialog
        open={warning?.target.character.id === character.id}
        onOpenChange={(open) => {
          if (!open) setWarning(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {warning?.action === 'remove'
                ? 'Remove Ability Score Improvement?'
                : 'Edit Ability Score Improvement?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {warning && (
                <>
                  {warning.action === 'remove'
                    ? 'This removes the ability bonuses and frees the ASI slot at '
                    : 'This replaces the ability bonuses from '}
                  {formatFeatClassSlot(
                    warning.target.slot,
                    warning.target.character.classProgression,
                  )}
                  . Changing these scores can affect modifiers and prerequisites.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex items-center gap-2">
            <Checkbox
              id={warningId}
              checked={skipWarning}
              onCheckedChange={(value) => setSkipWarning(value === true)}
            />
            <Label htmlFor={warningId}>Don’t warn me again</Label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={
                warning?.action === 'remove'
                  ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
                  : undefined
              }
              onClick={() => {
                if (warning && runChange(warning) && skipWarning)
                  dismissConfirmation(CHANGE_IMPROVEMENT_CONFIRMATION)
              }}
            >
              {warning?.action === 'remove' ? 'Remove Improvement' : 'Continue'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
