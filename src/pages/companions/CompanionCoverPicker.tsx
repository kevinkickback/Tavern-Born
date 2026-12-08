import { useLayoutEffect, useRef, useState } from 'react'
import { ImageChoiceTile, ImageUploadTile } from '@/components/ui/ImagePickerTiles'
import { readCompanionCover } from '@/lib/characterImageUpload'
import {
  COMPANION_COVER_IDS,
  type CompanionCover,
  type CompanionCoverId,
} from '@/lib/schema/companionCoverIds'
import { COMPANION_COVER_LABELS, getCompanionCoverUrl } from './companionCovers'

export function CompanionCoverOptions({
  automatic,
  selected,
  onChange,
  onBusyChange,
}: {
  automatic?: CompanionCoverId
  selected?: CompanionCover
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
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="companion-cover-options">
        <ImageUploadTile
          accept="image/png,image/jpeg"
          inputLabel="Upload cover image"
          label={busy ? 'Uploading…' : 'Upload image'}
          className="companion-cover-upload"
          busy={busy}
          onFile={upload}
        />
        {COMPANION_COVER_IDS.map((cover) => (
          <ImageChoiceTile
            key={cover}
            src={getCompanionCoverUrl(cover)}
            imageLoading="lazy"
            aria-label={COMPANION_COVER_LABELS[cover]}
            aria-pressed={(selected ?? automatic) === cover}
            className="companion-cover-option"
            onClick={() => choose(cover === automatic && selected !== cover ? undefined : cover)}
          />
        ))}
      </div>
      {error && (
        <p role="alert" className="shrink-0 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
