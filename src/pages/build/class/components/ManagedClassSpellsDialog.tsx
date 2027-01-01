import { Check } from '@phosphor-icons/react'
import { type RefObject, useId, useMemo, useRef, useState } from 'react'
import { SpellSelectionModal } from '@/components/modals/SpellSelectionModal'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getClassLevelSpellReplacement } from '@/lib/5etools/classCastingRules'
import { getClassicSorcererReplacementRule } from '@/lib/5etools/classicSorcererBonusSpells'
import { getClericArcanaSpellRule } from '@/lib/5etools/clericArcanaSpells'
import { getSavantSpellbookGain } from '@/lib/5etools/savantSpellbookRules'
import {
  getInvocationRitualBookProducer,
  isInvocationRitualTranscriptionSlot,
  isSelectedInvocationRitualSlot,
} from '@/lib/5etools/selectedFeatureSpellIdentity'
import {
  formatSpellReference,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { formatSpellLevel, getOrdinalForm, getSchoolName } from '@/lib/calculations/spellUtils'
import {
  getManagedSpellEditConsequences,
  type ManagedClassSpellRequest,
  setManagedClassSpellChoicesCommand,
} from '@/lib/character/commands/managedClassSpellCommands'
import {
  allowsManagedSpellListBypass,
  getManagedClassSpellFeatureLabel,
  getManagedClassSpellOwnerEntry,
  getManagedSpellChoicesAtGain,
  managedClassSpellId,
  managedClassSpellUniquenessGroup,
} from '@/lib/character/managedClassSpellIdentity'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import {
  getManagedClassSpellPool,
  type ManagedClassSpellContext,
  type ManagedClassSpellStatus,
  projectManagedClassSpellState,
} from '@/lib/character/managedClassSpells'
import {
  getInvocationRitualTranscriptionOffers,
  getSelectedFeatureCantripSetups,
} from '@/lib/character/selectedFeatureSpells'
import { cn } from '@/lib/utils'
import { toast } from '@/store/notificationToast'
import type { Character, CharacterClassEntry } from '@/types/character'
import type {
  ClassSpellSelectionPolicy,
  ManagedClassSpellChoice,
  ManagedClassSpellSlot,
} from '@/types/classCasting'

interface Props {
  character: Character
  entry: CharacterClassEntry
  level: number
  context?: ManagedClassSpellContext
  statuses: readonly ManagedClassSpellStatus[]
  onOpenChange: (open: boolean) => void
  onFinish: (
    requests: readonly ManagedClassSpellRequest[],
    reviewedConsequences?: readonly string[],
  ) => void
  /** Slots that share an owner, pool and earned level, ready to be filled together. */
  acquisitionSlots?: readonly [ManagedClassSpellSlot, ...ManagedClassSpellSlot[]]
  editSlots?: readonly ManagedClassSpellSlot[]
  showReplacements?: boolean
  showSingleReplacementClear?: boolean
  finishLabel?: string
  returnFocusRef?: RefObject<HTMLElement | null>
}

const targetKey = (target?: ManagedClassSpellChoice['target']) =>
  target && getSpellReferenceKey(target.name, target.source)

export function ManagedClassSpellsDialog({
  character,
  entry,
  level,
  context,
  statuses,
  onOpenChange,
  onFinish,
  acquisitionSlots,
  editSlots,
  showReplacements = true,
  showSingleReplacementClear = true,
  finishLabel = 'Apply spell choices',
  returnFocusRef,
}: Props) {
  // The opening snapshot owns expected lifetimes until Finish or Cancel.
  const [opening] = useState(() => character)
  const bonusSpellId = useId()
  const bonusOutgoingSelect = useRef<HTMLButtonElement>(null)
  const outgoingSelects = useRef<Record<string, HTMLButtonElement | null>>({})
  const [finish] = useState(() => onFinish)
  const [draft, setDraft] = useState(() => {
    const offered = acquisitionSlots ?? editSlots
    const slots = offered ?? [
      ...new Map(
        [
          ...getManagedClassSpellSlots(entry, character, context?.catalogs, {
            effectiveAbilityScores: context?.abilityScores,
            effectiveSpellProfiles: context?.independentSpellProfiles,
          }),
          ...statuses
            .filter(
              ({ choice }) =>
                !choice.cleared && getManagedClassSpellOwnerEntry(choice.slot, [entry]),
            )
            .map(({ choice }) => choice.slot),
        ].map((slot) => [managedClassSpellId(slot), slot]),
      ).values(),
    ]
    const rows = slots
      .filter(
        (slot) =>
          slot[3] === level &&
          (showReplacements ||
            (slot[1] !== 'subclass-spell-replacement' &&
              slot[1] !== 'class-level-spell-replacement')),
      )
      .map((slot) => {
        const old = character.managedClassSpellChoices?.find(
          (choice) => managedClassSpellId(choice.slot) === managedClassSpellId(slot),
        )
        return {
          slot,
          old,
          target: old?.cleared ? undefined : old?.target,
          policy: old?.policy ?? ('default' as ClassSpellSelectionPolicy),
        }
      })
    return {
      rows,
      specialtySlots: rows
        .map((row) => row.slot)
        .filter((slot) => slot[1] === 'class-spellbook-specialty'),
      bookEdits: [] as ManagedClassSpellRequest[],
    }
  })
  const { rows, specialtySlots, bookEdits } = draft
  const levelReplacementRows = rows.filter(
    ({ slot }) => slot[1] === 'class-level-spell-replacement',
  )
  const levelReplacementGroups = new Map<string, typeof levelReplacementRows>()
  for (const row of levelReplacementRows) {
    const label = getManagedClassSpellFeatureLabel(row.slot) ?? 'Replace a spell'
    levelReplacementGroups.set(label, [...(levelReplacementGroups.get(label) ?? []), row])
  }
  const [outgoingSlots, setOutgoingSlots] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      levelReplacementRows.flatMap(({ slot, old }) =>
        old && !old.cleared
          ? [
              [
                getManagedClassSpellFeatureLabel(slot) ?? 'Replace a spell',
                managedClassSpellId(slot),
              ],
            ]
          : [],
      ),
    ),
  )
  const changeOutgoing = (label: string, id: string) => {
    setOutgoingSlots((current) => ({ ...current, [label]: id }))
    setDraft((current) => ({
      ...current,
      rows: current.rows.map((row) =>
        row.slot[1] === 'class-level-spell-replacement' &&
        getManagedClassSpellFeatureLabel(row.slot) === label &&
        managedClassSpellId(row.slot) !== id
          ? { ...row, target: undefined }
          : row,
      ),
    }))
  }
  const [replacementOrdinal, setReplacementOrdinal] = useState(
    () =>
      rows.find(
        (row) => row.slot[1] === 'subclass-spell-replacement' && row.old && !row.old.cleared,
      )?.slot[4],
  )
  const changeBonusOutgoing = (ordinal: number | undefined) => {
    setReplacementOrdinal(ordinal)
    setDraft((current) => ({
      ...current,
      rows: current.rows.map((row) =>
        row.slot[1] === 'subclass-spell-replacement' && row.slot[4] !== ordinal
          ? { ...row, target: undefined }
          : row,
      ),
    }))
  }
  const hasPendingReplacement = rows.some(({ slot, target }) => {
    if (target) return false
    if (slot[1] === 'subclass-spell-replacement') return slot[4] === replacementOrdinal
    return (
      slot[1] === 'class-level-spell-replacement' &&
      outgoingSlots[getManagedClassSpellFeatureLabel(slot) ?? 'Replace a spell'] ===
        managedClassSpellId(slot)
    )
  })
  const replacementOptions = rows.flatMap((row) => {
    const rule = getClassicSorcererReplacementRule(row.slot)
    if (!rule) return []
    const prior = statuses
      .filter(
        ({ choice, active }) =>
          active &&
          choice.slot[1] === 'subclass-spell-replacement' &&
          choice.slot[2] === row.slot[2] &&
          choice.slot[3] < row.slot[3] &&
          choice.slot[4] === row.slot[4],
      )
      .sort((a, b) => b.choice.slot[3] - a.choice.slot[3])[0]
    const original = Object.values(context?.spellsByKey ?? {}).find(
      (spell) => getSpellReferenceKey(spell.name, spell.source) === rule.original,
    )
    const label =
      prior?.choice.target.name ?? original?.name ?? parseSpellReference(rule.original).name
    return [{ ordinal: row.slot[4], name: label, feature: rule.name }]
  })
  const replacementGroupCount = levelReplacementGroups.size + Number(replacementOptions.length > 0)
  const showReplacementClear = showSingleReplacementClear || replacementGroupCount > 1
  const canKeepOriginalSpell =
    !showReplacementClear &&
    rows.some(
      ({ slot, old }) =>
        old &&
        !old.cleared &&
        (slot[1] === 'class-level-spell-replacement' || slot[1] === 'subclass-spell-replacement'),
    )
  const [pickerIndex, setPickerIndex] = useState<number | null>(acquisitionSlots ? 0 : null)
  const getRequest = (row: (typeof rows)[number]): ManagedClassSpellRequest => ({
    slot: row.slot,
    expected: row.old ?? null,
    expectedEmptyRevision: opening.managedClassSpellRevision ?? 0,
    target: row.target,
    policy: row.policy,
    // Preparation belongs to the previous spell, so a replacement starts unprepared.
    ...(row.old?.prepare && row.target && targetKey(row.target) !== targetKey(row.old.target)
      ? { prepare: false }
      : {}),
  })
  const pendingRequests = rows.map(getRequest)
  const consequences = (() => {
    try {
      return getManagedSpellEditConsequences(character, pendingRequests, statuses, context)
    } catch {
      return []
    }
  })()
  const bookPreview = useMemo(() => {
    if (!bookEdits.length) return
    try {
      // Preview eligible learned entries for spellbook-dependent choices.
      const preview = setManagedClassSpellChoicesCommand(
        character,
        character.provenance,
        bookEdits,
        context,
      )
      const draft = {
        ...character,
        ...preview.characterPatch,
        provenance: preview.provenanceUpdate,
      }
      return { draft, statuses: projectManagedClassSpellState(draft, context).statuses }
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Invalid draft spellbook choices.' }
    }
  }, [character, context, bookEdits])
  const specialtyPools = useMemo(
    () =>
      new Map(
        specialtySlots.map((slot) => [
          managedClassSpellId(slot),
          getManagedClassSpellPool(
            bookPreview?.draft ?? character,
            slot,
            context,
            bookPreview?.statuses ?? statuses,
          ),
        ]),
      ),
    [bookPreview, character, context, specialtySlots, statuses],
  )
  const featureSetups = useMemo(
    () =>
      getSelectedFeatureCantripSetups(character, context?.catalogs, {
        effectiveAbilityScores: context?.abilityScores,
        effectiveSpellProfiles: context?.independentSpellProfiles,
      }),
    [character, context],
  )
  const featureNames = new Map(featureSetups.map((setup) => [setup.producer, setup.name]))
  const transcriptionOffers = editSlots
    ? []
    : getInvocationRitualTranscriptionOffers(character, entry, featureSetups).filter(
        ({ slot }) => slot[3] === level,
      )
  const selected = pickerIndex === null ? undefined : rows[pickerIndex]
  const isBookSpecialty = selected?.slot[1] === 'class-spellbook-specialty'
  const isBonusReplacement = selected?.slot[1] === 'subclass-spell-replacement'
  const isClassLevelReplacement = selected?.slot[1] === 'class-level-spell-replacement'
  const savantGain = selected ? getSavantSpellbookGain(selected.slot) : undefined
  const selectedArcana = selected ? getClericArcanaSpellRule(selected.slot) : undefined
  const allowClassListBypass = !!selected && allowsManagedSpellListBypass(selected.slot)
  const pickerKind =
    selected && isInvocationRitualTranscriptionSlot(selected.slot)
      ? 'ritual to transcribe'
      : selected && isSelectedInvocationRitualSlot(selected.slot)
        ? 'ritual spell'
        : (selected &&
            (isBookSpecialty ||
              isBonusReplacement ||
              savantGain ||
              selected.slot[1] === 'feature-prepared') &&
            getManagedClassSpellFeatureLabel(selected.slot)) ||
          (selected?.slot[1] === 'class-cantrip' || selected?.slot[1] === 'feature-cantrip'
            ? 'cantrip'
            : 'spell')
  const pool = useMemo(
    () =>
      selected &&
      (isBookSpecialty
        ? specialtyPools.get(managedClassSpellId(selected.slot))
        : getManagedClassSpellPool(character, selected.slot, context, statuses)),
    [character, selected, context, isBookSpecialty, specialtyPools, statuses],
  )
  const transcription =
    selected && isInvocationRitualTranscriptionSlot(selected.slot)
      ? featureSetups.find(
          (setup) => setup.producer === getInvocationRitualBookProducer(selected.slot[2]),
        )?.transcription
      : undefined
  const savantHint =
    savantGain && pool?.schools
      ? `Add one ${pool.schools.map(getSchoolName).join(' or ')} spell of up to ${getOrdinalForm(savantGain.tier)} level from the Wizard spell list to your spellbook.`
      : undefined
  const scoped = new Set(rows.map((row) => managedClassSpellId(row.slot)))
  const peerChoices =
    selected && selected.slot[1] !== 'class-level-spell-replacement'
      ? getManagedSpellChoicesAtGain(opening.managedClassSpellChoices ?? [], selected.slot)
      : (opening.managedClassSpellChoices ?? [])
  const peers = new Set([
    ...peerChoices
      .filter(
        (choice) =>
          !scoped.has(managedClassSpellId(choice.slot)) &&
          choice.slot[0][1] === rows[0]?.slot[0][1] &&
          choice.slot[0][2] === rows[0]?.slot[0][2] &&
          (!selected ||
            managedClassSpellUniquenessGroup(choice.slot) ===
              managedClassSpellUniquenessGroup(selected.slot)),
      )
      .map((choice) => choice.target.name),
    ...rows.flatMap((row, index) =>
      index !== pickerIndex &&
      row.target &&
      (!selected ||
        managedClassSpellUniquenessGroup(row.slot) ===
          managedClassSpellUniquenessGroup(selected.slot))
        ? [row.target.name]
        : [],
    ),
  ])
  const update = (
    index: number,
    patch: {
      target?: ManagedClassSpellChoice['target']
      policy?: ClassSpellSelectionPolicy
    },
  ) =>
    setDraft((current) => {
      const before = current.rows[index]
      const after = { ...before, ...patch }
      const nextRows = current.rows.map((row, at) => (at === index ? after : row))
      if (
        !specialtySlots.length ||
        after.slot[1] !== 'class-spellbook' ||
        (targetKey(before.target) === targetKey(after.target) && before.policy === after.policy)
      ) {
        return { ...current, rows: nextRows }
      }
      // Only learned-spell changes invalidate the preview.
      const nextBookEdits = nextRows
        .filter(
          (row) =>
            row.slot[1] === 'class-spellbook' &&
            (targetKey(row.target) !== targetKey(row.old?.target) ||
              (row.target && row.policy !== (row.old?.policy ?? 'default'))),
        )
        .map(getRequest)
      return { ...current, rows: nextRows, bookEdits: nextBookEdits }
    })
  const openPicker = (index: number) => {
    if (rows[index].slot[1] === 'class-spellbook-specialty' && bookPreview?.error) {
      toast.error('Review the draft spellbook choices first.', {
        description: bookPreview.error,
      })
      return
    }
    setPickerIndex(index)
  }
  const transcribe = (slot: ManagedClassSpellSlot) => {
    const matching = rows.filter((row) => row.slot[2] === slot[2])
    const empty = matching.find((row) => !row.old && !row.target)
    if (empty) {
      setPickerIndex(rows.indexOf(empty))
      return
    }
    const ordinals = new Set(matching.map((row) => row.slot[4]))
    let ordinal = 0
    while (ordinals.has(ordinal)) ordinal++
    const next: (typeof rows)[number] = {
      slot: [slot[0], slot[1], slot[2], slot[3], ordinal],
      old: undefined,
      target: undefined,
      policy: 'default',
    }
    setDraft((current) => ({ ...current, rows: [...current.rows, next] }))
    setPickerIndex(rows.length)
  }
  const confirm = () => {
    try {
      finish(pendingRequests, consequences)
      onOpenChange(false)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'The spell choices could not be saved.',
        { history: { title: 'The spell choices could not be saved.' } },
      )
    }
  }
  const allowedLevels = new Set(
    pool?.allowedLevels?.map(String) ?? (selected?.slot[1] === 'feature-cantrip' ? ['0'] : []),
  )
  const pickLimit = acquisitionSlots ? rows.length : 1
  const pickLabel =
    selected?.slot[1] === 'class-cantrip' || selected?.slot[1] === 'feature-cantrip'
      ? 'cantrip'
      : 'spell'
  const schoolHint =
    pool?.schools && !pool.privileged && selected?.slot[1] !== 'class-cantrip'
      ? `Allowed schools: ${pool.schools.map(getSchoolName).join(', ')}.`
      : undefined
  const confirmAcquisition = (references: string[], policy: ClassSpellSelectionPolicy) => {
    if (!references.length) return
    try {
      if (references.length > rows.length) throw new RangeError('Too many spells selected.')
      const requests = references.map((reference, index) => {
        const { name, source } = parseSpellReference(reference)
        if (!source) throw new RangeError('Choose a spell from the current catalog.')
        return getRequest({ ...rows[index], target: { name, source }, policy })
      })
      finish(requests, [])
      onOpenChange(false)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'The spell choices could not be saved.',
        { history: { title: 'The spell choices could not be saved.' } },
      )
    }
  }
  return (
    <>
      <Dialog open={!acquisitionSlots && pickerIndex === null} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {entry.name} spells at level {level}
            </DialogTitle>
            <DialogDescription>
              Choose each spell, then apply your choices together.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-3 overflow-y-auto">
            {[...levelReplacementGroups].map(([label, options]) => (
              <div key={label} className="space-y-1 rounded-lg border p-3 text-sm font-medium">
                <span>{label}</span>
                <Select
                  value={outgoingSlots[label] || (canKeepOriginalSpell ? '__keep__' : '')}
                  onValueChange={(value) =>
                    changeOutgoing(label, value === '__keep__' ? '' : value)
                  }
                >
                  <SelectTrigger
                    aria-label={label}
                    className="w-full"
                    ref={(trigger) => {
                      outgoingSelects.current[label] = trigger
                    }}
                  >
                    <SelectValue placeholder="Select a spell" />
                  </SelectTrigger>
                  <SelectContent>
                    {canKeepOriginalSpell && (
                      <SelectItem value="__keep__">Keep original spell</SelectItem>
                    )}
                    {options.map(({ slot }) => {
                      const swap = getClassLevelSpellReplacement(slot)
                      if (!swap) return null
                      const { name, source } = parseSpellReference(swap.outgoing)
                      const printed = Object.values(context?.spellsByKey ?? {}).find(
                        (spell) => getSpellReferenceKey(spell.name, spell.source) === swap.outgoing,
                      )
                      const id = managedClassSpellId(slot)
                      return (
                        <SelectItem key={id} value={id}>
                          {printed?.name ?? name} ({source?.toUpperCase()})
                        </SelectItem>
                      )
                    })}
                  </SelectContent>
                </Select>
              </div>
            ))}
            {replacementOptions.length > 0 && (
              <div className="space-y-1 rounded-lg border p-3">
                <label className="block text-sm font-medium" htmlFor={bonusSpellId}>
                  {replacementOptions[0].feature} replacement
                </label>
                <Select
                  value={
                    replacementOrdinal === undefined
                      ? canKeepOriginalSpell
                        ? '__keep__'
                        : ''
                      : String(replacementOrdinal)
                  }
                  onValueChange={(value) =>
                    changeBonusOutgoing(value === '__keep__' ? undefined : Number(value))
                  }
                >
                  <SelectTrigger id={bonusSpellId} ref={bonusOutgoingSelect} className="w-full">
                    <SelectValue placeholder="Select a spell" />
                  </SelectTrigger>
                  <SelectContent>
                    {canKeepOriginalSpell && (
                      <SelectItem value="__keep__">Keep original spell</SelectItem>
                    )}
                    {replacementOptions.map(({ ordinal, name }) => (
                      <SelectItem key={ordinal} value={String(ordinal)}>
                        Replace {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {rows.map((row, index) => {
              const levelReplacement = row.slot[1] === 'class-level-spell-replacement'
              if (
                levelReplacement &&
                outgoingSlots[getManagedClassSpellFeatureLabel(row.slot) ?? 'Replace a spell'] !==
                  managedClassSpellId(row.slot)
              )
                return null
              const replacement = levelReplacement || row.slot[1] === 'subclass-spell-replacement'
              if (!levelReplacement && replacement && row.slot[4] !== replacementOrdinal)
                return null
              const canClear = !replacement || showReplacementClear
              const isSpecialty = row.slot[1] === 'class-spellbook-specialty'
              const specialtyPreview = isSpecialty ? bookPreview : undefined
              const slotId = managedClassSpellId(row.slot)
              const status = (specialtyPreview?.statuses ?? statuses).find(
                (item) => managedClassSpellId(item.choice.slot) === slotId,
              )
              const draftTarget = targetKey(row.target)
              const matchesSavedStatus =
                status &&
                row.old &&
                draftTarget &&
                status.choice.revision === row.old.revision &&
                targetKey(status.choice.target) === draftTarget &&
                status.choice.policy === row.policy
              const unavailable = matchesSavedStatus && !status?.active
              const lostInDraft =
                specialtyPreview?.draft &&
                unavailable &&
                statuses.some(
                  (item) => item.active && managedClassSpellId(item.choice.slot) === slotId,
                )
              const missingFromDraftBook =
                isSpecialty &&
                draftTarget &&
                (specialtyPreview?.error ||
                  ((!matchesSavedStatus || lostInDraft) &&
                    !specialtyPools.get(slotId)?.defaultReferences.has(draftTarget)))
              const chosen = !!row.target && !unavailable && !missingFromDraftBook
              const featureLabel = getManagedClassSpellFeatureLabel(row.slot)
              const arcana = getClericArcanaSpellRule(row.slot)
              const transcription = isInvocationRitualTranscriptionSlot(row.slot)
              const kind = transcription
                ? 'Transcribed Ritual'
                : isSelectedInvocationRitualSlot(row.slot)
                  ? 'Ritual Spell'
                  : row.slot[1] === 'class-arcanum'
                    ? 'Mystic Arcanum'
                    : row.slot[1] === 'class-cantrip' || row.slot[1] === 'feature-cantrip'
                      ? 'Cantrip'
                      : (featureLabel ?? 'Spell')
              const position = replacement
                ? ''
                : arcana
                  ? `Level ${arcana.rank}, choice ${row.slot[4] + 1}`
                  : row.slot[4] + 1
              return (
                <fieldset
                  key={managedClassSpellId(row.slot)}
                  className={cn('rounded-lg border p-3', chosen && 'border-success/60')}
                  aria-label={`${kind} ${position}`}
                >
                  <div
                    className={cn(
                      'flex items-start justify-between gap-3',
                      replacement && 'flex-wrap',
                    )}
                  >
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">
                        {featureNames.get(row.slot[2]) ?? featureLabel ?? kind} {position}
                      </p>
                      <p className="font-medium">
                        {row.target ? `${row.target.name} (${row.target.source})` : 'Not chosen'}
                      </p>
                      {chosen && (
                        <p className="flex items-center gap-1 text-xs font-medium text-success">
                          <Check className="size-3" weight="bold" aria-hidden />
                          Chosen
                        </p>
                      )}
                      {missingFromDraftBook ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Restore this spell in the draft spellbook or change this choice.
                        </p>
                      ) : (
                        unavailable && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {status?.reason} The choice is saved until you change
                            {canClear ? ' or clear it.' : ' it.'}
                          </p>
                        )
                      )}
                      {row.policy === 'ignore-class-list' && (
                        <p className="text-xs text-muted-foreground">
                          Class list restriction ignored
                        </p>
                      )}
                    </div>
                    <div
                      className={cn(
                        'flex gap-2',
                        replacement ? 'max-w-full flex-wrap' : 'shrink-0',
                      )}
                    >
                      {((!transcription && !levelReplacement) || row.slot[3] === entry.levels) && (
                        <Button size="sm" variant="outline" onClick={() => openPicker(index)}>
                          {row.target ? 'Change' : 'Choose'}
                          {replacement && ' spell'}
                        </Button>
                      )}
                      {canClear && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!replacement && !row.target}
                          onClick={() => {
                            if (levelReplacement) {
                              outgoingSelects.current[kind]?.focus()
                              changeOutgoing(kind, '')
                            } else if (replacement) {
                              bonusOutgoingSelect.current?.focus()
                              changeBonusOutgoing(undefined)
                            } else {
                              update(index, { target: undefined })
                            }
                          }}
                        >
                          Clear
                        </Button>
                      )}
                    </div>
                  </div>
                </fieldset>
              )
            })}
          </div>
          {consequences.length > 0 && (
            <p role="status" className="text-sm text-muted-foreground">
              {consequences.join(' ')}
            </p>
          )}
          <DialogFooter>
            {transcriptionOffers.map(({ name, slot }) => (
              <Button key={slot[2]} variant="outline" onClick={() => transcribe(slot)} title={name}>
                Transcribe a ritual
              </Button>
            ))}
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={hasPendingReplacement} onClick={confirm}>
              {finishLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {pickerIndex !== null && selected && pool && (
        <SpellSelectionModal
          open
          returnFocusRef={returnFocusRef}
          closeOnConfirm={!acquisitionSlots}
          onOpenChange={(open) => {
            if (open) return
            if (acquisitionSlots) onOpenChange(false)
            else setPickerIndex(null)
          }}
          title={
            pickLimit > 1
              ? `Choose up to ${pickLimit} ${pickLabel}s`
              : isBonusReplacement || isClassLevelReplacement
                ? 'Choose a replacement spell'
                : selectedArcana
                  ? `Choose level ${selectedArcana.rank} spell ${selected.slot[4] + 1}`
                  : `Choose ${pickerKind} ${selected.slot[4] + 1}`
          }
          spells={pool.spells}
          className={entry.name}
          classSource={entry.source}
          classListReferences={pool.defaultReferences}
          allowClassListBypass={allowClassListBypass}
          allowedSpellReferences={
            new Set(pool.spells.map((spell) => getSpellReferenceKey(spell.name, spell.source)))
          }
          allowedLevels={allowedLevels}
          initialFilters={{
            visibility: new Set(
              allowClassListBypass && selected.policy === 'ignore-class-list'
                ? ['ignore-class-list']
                : [],
            ),
          }}
          initialSelectedNames={
            selected.target
              ? [formatSpellReference(selected.target.name, selected.target.source)]
              : []
          }
          replaceSelectedSpell={!acquisitionSlots && !!selected.target}
          characterSpellNames={peers}
          categories={[{ key: 'spell', label: pickLabel, max: pickLimit, test: () => true }]}
          selectionHint={
            pool.reason ??
            savantHint ??
            (transcription
              ? `Transcribing a ritual you found takes ${transcription.hoursPerLevel} hours and costs ${transcription.goldPerLevel} gp per spell level.`
              : undefined) ??
            (isBookSpecialty
              ? `Choose a ${pool.allowedLevels?.map(formatSpellLevel).join(' or ')} spell from your Wizard spellbook.`
              : pickLimit > 1
                ? [`${entry.name} · Class level ${level}.`, schoolHint].filter(Boolean).join(' ')
                : (schoolHint ??
                  (pool.privileged ? 'This choice allows any school.' : 'Choose one spell.')))
          }
          onConfirm={(references, policy) => {
            if (acquisitionSlots) {
              confirmAcquisition(references, allowClassListBypass ? policy : 'default')
              return
            }
            const reference = references[0] ? parseSpellReference(references[0]) : undefined
            const patch = {
              target: reference?.source
                ? { name: reference.name, source: reference.source }
                : undefined,
              policy: allowClassListBypass ? policy : ('default' as const),
            }
            update(pickerIndex, patch)
            setPickerIndex(null)
          }}
        />
      )}
    </>
  )
}
