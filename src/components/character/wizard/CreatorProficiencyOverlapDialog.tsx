import type { ComponentProps } from 'react'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import {
  areCreatorReplacementsAvailable,
  type CreatorChoiceScope,
  type CreatorProficiencyOverlap,
  getAvailableCreatorReplacements,
} from './creatorChoiceGroups'

export interface CreatorProficiencyOverlapDraft {
  scope: CreatorChoiceScope
  overlaps: CreatorProficiencyOverlap[]
  replacementCount: number
  picks: Record<string, string>
  error?: string
}

const returnLabels = {
  race: 'Return to Races',
  class: 'Return to Classes',
  background: 'Return to Backgrounds',
}

function describeOverlaps(overlaps: CreatorProficiencyOverlap[]) {
  const groups = new Map<string, { grant: string; owner: string; names: string[] }>()
  for (const { grant, owner, previous } of overlaps) {
    const grantName =
      grant.sourceType === 'background' ? `${grant.sourceName} background` : grant.sourceName
    const key = JSON.stringify([grant.sourceType, grantName, owner])
    const group = groups.get(key) ?? { grant: grantName, owner, names: [] }
    group.names.push(formatProficiencyLabel(previous))
    groups.set(key, group)
  }
  return [...groups.values()]
    .map(({ grant, owner, names }) => {
      const namesText =
        names.length === 1
          ? names[0]
          : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
      return `Your ${grant} grants ${namesText}, which you already chose for ${owner}.`
    })
    .join(' ')
}

export function CreatorProficiencyOverlapDialog({
  draft,
  onPick,
  onReturn,
  onSave,
  onCloseAutoFocus,
}: {
  draft?: CreatorProficiencyOverlapDraft
  onPick: (id: string, name: string) => void
  onReturn: () => void
  onSave: () => void
  onCloseAutoFocus: ComponentProps<typeof AlertDialogContent>['onCloseAutoFocus']
}) {
  const fields =
    draft?.overlaps.map((overlap) => ({
      ...overlap,
      options: getAvailableCreatorReplacements(overlap, draft.overlaps, draft.picks),
    })) ?? []
  const filled =
    !!draft && fields.filter(({ id }) => draft.picks[id]).length === draft.replacementCount
  const complete = filled && areCreatorReplacementsAvailable(draft.overlaps, draft.picks)

  return (
    <AlertDialog
      open={!!draft}
      onOpenChange={(open) => {
        if (!open) onReturn()
      }}
    >
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>Replace overlapping proficiencies</AlertDialogTitle>
          <AlertDialogDescription>
            {draft && describeOverlaps(draft.overlaps)}{' '}
            {draft && draft.replacementCount < fields.length
              ? draft.replacementCount > 0
                ? `You can replace ${draft.replacementCount} of ${fields.length} picks. Your other grants still cover any picks you leave blank.`
                : 'There are no eligible replacements. Your other grants still cover these proficiencies.'
              : 'Choose replacement proficiencies to continue.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-3">
          {fields.map(({ id, owner, previous, options }) => {
            const label = `Replace ${formatProficiencyLabel(previous)} for ${owner}`
            const pick = draft?.picks[id]
            return (
              <div key={id} className="grid gap-1.5">
                <span className="text-sm font-medium">{label}</span>
                <Select
                  value={pick ? `pick:${pick}` : ''}
                  onValueChange={(value) => onPick(id, value === 'clear' ? '' : value.slice(5))}
                >
                  <SelectTrigger
                    aria-label={label}
                    className="w-full"
                    disabled={options.length === 0 && !pick}
                  >
                    <SelectValue
                      placeholder={options.length ? 'Choose a proficiency' : 'No options available'}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {pick && <SelectItem value="clear">Clear selection</SelectItem>}
                    {options.map((option) => (
                      <SelectItem key={option} value={`pick:${option}`}>
                        {formatProficiencyLabel(option)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )
          })}
          {draft?.error && (
            <p role="alert" className="text-sm text-destructive">
              {draft.error}
            </p>
          )}
          {filled && !complete && (
            <p role="alert" className="text-sm text-destructive">
              Change or clear a replacement to fit the available proficiency choices.
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{returnLabels[draft?.scope ?? 'background']}</AlertDialogCancel>
          <Button onClick={onSave} disabled={!complete}>
            Save &amp; Continue
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
