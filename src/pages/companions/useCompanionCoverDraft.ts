import { useState } from 'react'
import type { CompanionCover, CompanionCoverAssignment } from '@/lib/schema/companionCoverIds'
import { DEFAULT_COMPANION_COVER_TRANSFORM, readCompanionCoverAssignment } from './companionCovers'

export function useCompanionCoverDraft(initial?: CompanionCoverAssignment) {
  const [cover, setCover] = useState(() => readCompanionCoverAssignment(initial).cover)
  const [transform, setTransform] = useState(
    () => readCompanionCoverAssignment(initial).transform ?? DEFAULT_COMPANION_COVER_TRANSFORM,
  )
  const [uploading, setUploading] = useState(false)

  function selectCover(next: CompanionCover | undefined, automatic: CompanionCover) {
    if ((next ?? automatic) !== (cover ?? automatic)) {
      setTransform(DEFAULT_COMPANION_COVER_TRANSFORM)
    }
    setCover(next)
  }

  return { cover, transform, setTransform, selectCover, uploading, setUploading }
}
