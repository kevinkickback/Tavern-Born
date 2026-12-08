import { Images } from '@phosphor-icons/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { ImageChoiceTile, ImageUploadTile } from '@/components/ui/ImagePickerTiles'
import { updateCompanionCover } from '@/lib/character/companionDetails'
import { readCompanionCover } from '@/lib/characterImageUpload'
import {
  COMPANION_COVER_IDS,
  type CompanionCover,
  type CompanionCoverId,
} from '@/lib/schema/companionCoverIds'
import { useCharacterStore, validateCharacterData } from '@/store/characterStore'
import type { Character } from '@/types/character'
import {
  COMPANION_COVER_LABELS,
  getCompanionCoverLabel,
  getCompanionCoverUrl,
  getDefaultCompanionCover,
  type RosterCompanion,
  readCompanionCoverAssignment,
  showAutomaticCoverOnError,
} from './companionCovers'

export function CompanionCoverPicker({
  character,
  companion,
}: {
  character: Character
  companion: RosterCompanion
}) {
  const [open, setOpen] = useState(false)
  const openedSession = useRef<symbol>(null)
  const { cover: selected } = readCompanionCoverAssignment(
    character.companionCovers?.[companion.id],
  )
  const automatic = getDefaultCompanionCover(companion)
  const current = selected ?? automatic

  function changeCover(cover?: CompanionCover) {
    if (!openedSession.current) return
    const state = useCharacterStore.getState()
    if (state.editSession !== openedSession.current || state.activeCharacter !== character) {
      toast.error('The character changed. Reopen the cover picker to try again.')
    } else if (cover !== selected) {
      const companionCovers = updateCompanionCover(character.companionCovers, companion.id, cover)
      const error = validateCharacterData({ ...character, companionCovers })
      if (error) {
        toast.error(error)
        return
      }
      state.updateCharacter(character.id, { companionCovers })
      if (useCharacterStore.getState().activeCharacter === character) {
        toast.error('The companion cover couldn’t be changed.')
        return
      }
    }
    openedSession.current = null
    setOpen(false)
  }

  return (
    <section className="space-y-3 p-5">
      <h3 className="text-lg font-semibold">Cover image</h3>
      <div className="flex flex-wrap items-center gap-3">
        <img
          src={getCompanionCoverUrl(current)}
          alt=""
          onError={(event) => showAutomaticCoverOnError(event.currentTarget, automatic)}
          className="size-12 rounded-md object-cover"
        />
        <span className="text-sm text-muted-foreground">
          {selected ? getCompanionCoverLabel(current) : 'Automatic'}
        </span>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            openedSession.current = next ? useCharacterStore.getState().editSession : null
            setOpen(next)
          }}
        >
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm">
              <Images aria-hidden /> Change cover
            </Button>
          </DialogTrigger>
          <DialogContent className="companion-cover-dialog">
            <DialogHeader>
              <DialogTitle>Choose cover image</DialogTitle>
              <DialogDescription>
                Pick a cover for {companion.name} or use its automatic image.
              </DialogDescription>
            </DialogHeader>
            {open && (
              <CompanionCoverOptions
                automatic={automatic}
                selected={selected}
                onChange={changeCover}
              />
            )}
          </DialogContent>
        </Dialog>
      </div>
    </section>
  )
}

export function CompanionCoverOptions({
  automatic,
  selected,
  compact = false,
  onChange,
  onBusyChange,
}: {
  automatic: CompanionCoverId
  selected?: CompanionCover
  compact?: boolean
  onChange: (cover?: CompanionCover) => void
  onBusyChange?: (busy: boolean) => void
}) {
  const request = useRef(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(
    () => () => {
      request.current += 1
    },
    [],
  )

  function setUploading(next: boolean) {
    setBusy(next)
    onBusyChange?.(next)
  }

  function choose(cover?: CompanionCover) {
    request.current += 1
    setUploading(false)
    setError('')
    onChange(cover)
  }

  async function upload(file: File) {
    const version = ++request.current
    setUploading(true)
    setError('')
    try {
      const cover = await readCompanionCover(file)
      if (request.current === version) onChange(cover)
    } catch (error) {
      if (request.current === version) {
        setError(error instanceof Error ? error.message : 'The cover could not be uploaded.')
      }
    } finally {
      if (request.current === version) setUploading(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="companion-cover-options">
        <ImageUploadTile
          accept="image/png,image/jpeg"
          inputLabel="Upload cover image"
          label={busy ? 'Uploading…' : 'Upload image'}
          className="companion-cover-upload"
          busy={busy}
          onFile={upload}
        />
        {!compact && (
          <CoverOption
            cover={automatic}
            label="Automatic"
            active={!selected}
            onClick={() => choose()}
          />
        )}
        {COMPANION_COVER_IDS.map((cover) => (
          <CoverOption
            key={cover}
            cover={cover}
            label={COMPANION_COVER_LABELS[cover]}
            active={(selected ?? (compact ? automatic : undefined)) === cover}
            compact={compact}
            onClick={() => choose(compact && cover === automatic ? undefined : cover)}
          />
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function CoverOption({
  cover,
  label,
  active,
  compact,
  onClick,
}: {
  cover: CompanionCoverId
  label: string
  active: boolean
  compact?: boolean
  onClick: () => void
}) {
  return (
    <ImageChoiceTile
      src={getCompanionCoverUrl(cover)}
      imageLoading="lazy"
      aria-label={label}
      aria-pressed={active}
      className="companion-cover-option"
      onClick={onClick}
    >
      {!compact && <span>{label}</span>}
    </ImageChoiceTile>
  )
}
