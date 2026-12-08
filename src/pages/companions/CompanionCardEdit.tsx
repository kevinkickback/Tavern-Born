import { PencilSimple } from '@phosphor-icons/react'
import { type FormEvent, useId, useRef, useState } from 'react'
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
import { WorkspacePaneHeader } from '@/components/workspace/WorkspacePaneHeader'
import { updateCompanionCover } from '@/lib/character/companionDetails'
import { MANUAL_COMPANION_TYPES } from '@/lib/schema/customCompanionSchema'
import { useCharacterStore, validateCharacterData } from '@/store/characterStore'
import type { Character } from '@/types/character'
import { CompanionCoverOptions } from './CompanionCoverPicker'
import { CompanionCoverPreview } from './CompanionCoverPreview'
import { CompanionTypeField } from './CustomCompanionForms'
import {
  createCompanionCoverAssignment,
  DEFAULT_COMPANION_COVER_TRANSFORM,
  getDefaultCompanionCover,
  getManualCompanionCover,
  type RosterCompanion,
  readCompanionCoverAssignment,
} from './companionCovers'
import { useCompanionCoverDraft } from './useCompanionCoverDraft'

type EditSnapshot = { character: Character; companion: RosterCompanion; session: symbol }

export function CompanionCardEdit({
  character,
  companion,
}: {
  character: Character
  companion: RosterCompanion
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const [snapshot, setSnapshot] = useState<EditSnapshot>()

  return (
    <Dialog
      open={!!snapshot}
      onOpenChange={(open) =>
        setSnapshot(
          open
            ? { character, companion, session: useCharacterStore.getState().editSession }
            : undefined,
        )
      }
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={`Edit ${companion.name}`}
          className="companion-roster-tool"
        >
          <PencilSimple aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent className="companion-add-dialog" initialFocusRef={title}>
        <DialogHeader className="companion-add-header">
          <DialogTitle ref={title} tabIndex={-1} className="wrap-anywhere">
            Edit {companion.name}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {companion.kind === 'manual'
              ? 'Change the companion type or cover.'
              : 'Change the companion cover.'}
          </DialogDescription>
        </DialogHeader>
        {snapshot && <EditForm snapshot={snapshot} onClose={() => setSnapshot(undefined)} />}
      </DialogContent>
    </Dialog>
  )
}

function EditForm({
  snapshot: { character, companion, session },
  onClose,
}: {
  snapshot: EditSnapshot
  onClose: () => void
}) {
  const id = useId()
  const initialType = companion.kind === 'manual' ? companion.custom.companionType : undefined
  const initialCover = character.companionCovers?.[companion.id]
  const [type, setType] = useState(initialType)
  const [error, setError] = useState('')
  const { cover, transform, setTransform, selectCover, uploading, setUploading } =
    useCompanionCoverDraft(initialCover)
  const automatic =
    companion.kind === 'manual'
      ? getManualCompanionCover(type)
      : getDefaultCompanionCover(companion)
  const subtitle =
    companion.kind === 'manual'
      ? `${MANUAL_COMPANION_TYPES[type ?? 'custom']} · Manual`
      : [companion.label, companion.source].filter(Boolean).join(' · ')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (uploading) return
    const state = useCharacterStore.getState()
    if (state.activeCharacter !== character || state.editSession !== session) {
      setError('The character changed. Reopen this dialog and try again.')
      return
    }
    const updates: Partial<Character> = {}
    if (companion.kind === 'manual' && type !== initialType) {
      const rowId = companion.custom.id
      updates.customCompanions = character.customCompanions?.map((row) =>
        row.id === rowId ? { ...row, companionType: type } : row,
      )
    }
    const { cover: originalArt, transform: originalFrame = DEFAULT_COMPANION_COVER_TRANSFORM } =
      readCompanionCoverAssignment(initialCover)
    if (
      cover !== originalArt ||
      transform.zoom !== originalFrame.zoom ||
      transform.panX !== originalFrame.panX ||
      transform.panY !== originalFrame.panY ||
      transform.rotation !== originalFrame.rotation
    ) {
      updates.companionCovers = updateCompanionCover(
        character.companionCovers,
        companion.id,
        createCompanionCoverAssignment(cover, transform),
      )
    }
    if (Object.keys(updates).length) {
      const validation = validateCharacterData({ ...character, ...updates })
      if (validation) {
        setError(validation)
        return
      }
      state.updateCharacter(character.id, updates)
      if (useCharacterStore.getState().activeCharacter === character) {
        setError('The companion changes couldn’t be applied.')
        return
      }
    }
    onClose()
  }

  return (
    <form className="min-w-0" onSubmit={submit}>
      <div className="companion-add-layout">
        <div className="companion-add-main">
          {companion.kind === 'manual' && (
            <CompanionTypeField id={`${id}-type`} value={type} onChange={setType} />
          )}
          <section aria-label="Cover library" className="companion-add-library">
            <WorkspacePaneHeader title="Cover library" className="companion-add-pane-heading" />
            <CompanionCoverOptions
              automatic={automatic}
              selected={cover}
              onChange={(next) => selectCover(next, automatic)}
              onBusyChange={setUploading}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={cover === undefined || uploading}
              onClick={() => selectCover(undefined, automatic)}
            >
              Use default cover
            </Button>
          </section>
        </div>
        <CompanionCoverPreview
          name={companion.name}
          subtitle={subtitle}
          cover={cover}
          automatic={automatic}
          transform={transform}
          uploading={uploading}
          onTransformChange={setTransform}
        />
      </div>
      {error && (
        <p role="alert" className="companion-add-error">
          {error}
        </p>
      )}
      <DialogFooter className="companion-add-footer">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={uploading}>
          Done
        </Button>
      </DialogFooter>
    </form>
  )
}
