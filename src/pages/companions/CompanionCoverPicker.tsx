import { Images } from '@phosphor-icons/react'
import { useRef, useState } from 'react'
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
import { updateCompanionCover } from '@/lib/character/companionDetails'
import { COMPANION_COVER_IDS, type CompanionCoverId } from '@/lib/schema/companionCoverIds'
import { useCharacterStore } from '@/store/characterStore'
import type { Character } from '@/types/character'
import {
  COMPANION_COVER_LABELS,
  getCompanionCoverUrl,
  getDefaultCompanionCover,
  type RosterCompanion,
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
  const selected = character.companionCovers?.[companion.id]
  const automatic = getDefaultCompanionCover(companion)
  const current = selected ?? automatic

  function changeCover(cover?: CompanionCoverId) {
    const state = useCharacterStore.getState()
    if (state.editSession !== openedSession.current || state.activeCharacter !== character) {
      toast.error('The character changed. Reopen the cover picker to try again.')
    } else if (cover !== selected) {
      state.updateCharacter(character.id, {
        companionCovers: updateCompanionCover(character.companionCovers, companion.id, cover),
      })
      if (useCharacterStore.getState().activeCharacter === character) {
        toast.error('The companion cover couldn’t be changed.')
        return
      }
    }
    setOpen(false)
  }

  return (
    <section className="space-y-3 p-5">
      <h3 className="text-lg font-semibold">Cover image</h3>
      <div className="flex flex-wrap items-center gap-3">
        <img
          src={getCompanionCoverUrl(current)}
          alt=""
          className="size-12 rounded-md object-cover"
        />
        <span className="text-sm text-muted-foreground">
          {selected ? COMPANION_COVER_LABELS[current] : 'Automatic'}
        </span>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (next) openedSession.current = useCharacterStore.getState().editSession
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
            <div className="companion-cover-options">
              <CoverOption
                cover={automatic}
                label="Automatic"
                active={!selected}
                onClick={() => changeCover()}
              />
              {COMPANION_COVER_IDS.map((cover) => (
                <CoverOption
                  key={cover}
                  cover={cover}
                  label={COMPANION_COVER_LABELS[cover]}
                  active={selected === cover}
                  onClick={() => changeCover(cover)}
                />
              ))}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  )
}

function CoverOption({
  cover,
  label,
  active,
  onClick,
}: {
  cover: CompanionCoverId
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className="companion-cover-option"
      onClick={onClick}
    >
      <img src={getCompanionCoverUrl(cover)} alt="" loading="lazy" />
      <span>{label}</span>
    </button>
  )
}
